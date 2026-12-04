// ============================================================================
// IQ-SDF SUPREME ENGINE — Live GLSL Master Shader Compiler & Presets
// Builds the complete Raymarching shader based on the user's base structure
// ============================================================================

window.ShaderGenerator = (function () {
  const { GLSL_HELPERS, PRIMITIVES, fmt, createNode, resolveHelpers } = window.SDFLibrary;

  // Helpers the master template always uses (CSG ops in de() + rotate2d for transforms/camera)
  const CORE_HELPERS = ['opSmoothUnion', 'opSmoothSubtraction', 'opSmoothIntersection', 'rotate2d'];

  function hexToVec3(hex) {
    const clean = (hex || '#ffffff').replace('#', '');
    const num = parseInt(clean, 16);
    const r = ((num >> 16) & 255) / 255;
    const g = ((num >> 8) & 255) / 255;
    const b = (num & 255) / 255;
    return `vec3(${fmt(r)}, ${fmt(g)}, ${fmt(b)})`;
  }

  // --------------------------------------------------------------------------
  // Mallas importadas (nodos type === 'mesh', con node.meshId)
  // El SDF vive en una textura 3D (uniform uMeshSdf_<meshId>) que sube el renderer.
  // El espacio local de la malla está centrado en el centro de su bounding box.
  // --------------------------------------------------------------------------
  function isValidMeshId(id) {
    return typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_]*$/.test(id) && !id.includes('__');
  }

  // Floats con más precisión que fmt() (mallas chicas o muy grandes), siempre como literal GLSL válido.
  function fmtPrecise(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return '0.0';
    let s = num.toPrecision(7);
    if (!/[.e]/.test(s)) s += '.0';
    return s;
  }

  function vec3Precise(v) {
    return `vec3(${fmtPrecise(v.x)}, ${fmtPrecise(v.y)}, ${fmtPrecise(v.z)})`;
  }

  // Lado mayor del bbox de la malla, en unidades del editor (1 si la malla no está).
  function meshMaxDim(info) {
    const h = info?.halfSize;
    const m = h ? 2 * Math.max(h.x, h.y, h.z) : 0;
    return m > 0 ? m : 1;
  }

  /**
   * Parámetros de un nodo malla (todos opcionales):
   *   size        lado mayor en unidades del mundo (por defecto el de la malla original)
   *   sx, sy, sz  escala por eje (por defecto 1)
   * Escala no uniforme: sdMesh(p / S) * min(S) es una cota inferior de la distancia real
   * (conservadora), así el raymarcher nunca atraviesa la superficie.
   * Con Modulación de Tamaño, spsize reemplaza a 'size'.
   */
  // Rótulo del comentario de cada nodo malla: dice cómo va de verdad en este shader
  function meshLabel(info, mode) {
    const rep = meshRepresentation(info, mode);
    if (rep === 'missing') return 'Mesh SDF (malla faltante)';
    if (rep === 'neural') return 'Mesh SDF (red neuronal, aproximada)';
    if (rep === 'exact') return 'Mesh SDF (exacta: BVH en textura + grilla)';
    if (rep === 'triangles') {
      if (!usesClusters(info)) return 'Mesh SDF (triángulos exactos, winding number)';
      return info.symmetry ? 'Mesh SDF (triángulos en clusters, plegada por simetría)' : 'Mesh SDF (triángulos exactos en clusters)';
    }
    return info.status === 'ready' && info.grid ? 'Mesh SDF (grilla 3D)' : 'Mesh SDF (caja del bbox: SDF sin generar)';
  }

  function meshPrimitive(node, info, mode = 'grid') {
    const params = node.params || {};
    const maxDim = meshMaxDim(info);
    const num = (v, def, lo) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.max(lo, n) : def;
    };
    const size = num(params.size, maxDim, 1e-4);
    const s = { x: num(params.sx, 1, 0.01), y: num(params.sy, 1, 0.01), z: num(params.sz, 1, 0.01) };
    const isOne = v => Math.abs(v - 1) < 1e-6;
    const uniform = isOne(s.x / s.y) && isOne(s.y / s.z);
    const fn = `sdMesh_${node.meshId}`;

    return {
      iqName: meshLabel(info, mode),
      funcName: 'sdMesh',
      sizeable: true,
      sizeBase: () => size,
      call: (pVar, _params, sizeExpr) => {
        if (sizeExpr) {
          // Factor dinámico: k = spsize / maxDim
          const v = { x: s.x / maxDim, y: s.y / maxDim, z: s.z / maxDim };
          if (uniform) {
            const k = `(${sizeExpr} * ${fmtPrecise(v.x)})`;
            return `${fn}(${pVar} / ${k}) * ${k}`;
          }
          return `${fn}(${pVar} / (${sizeExpr} * ${vec3Precise(v)})) * (${sizeExpr} * ${fmtPrecise(Math.min(v.x, v.y, v.z))})`;
        }
        const k = size / maxDim;
        const S = { x: k * s.x, y: k * s.y, z: k * s.z };
        if (uniform) {
          if (isOne(S.x)) return `${fn}(${pVar})`;
          return `${fn}(${pVar} / ${fmtPrecise(S.x)}) * ${fmtPrecise(S.x)}`;
        }
        return `${fn}(${pVar} / ${vec3Precise(S)}) * ${fmtPrecise(Math.min(S.x, S.y, S.z))}`;
      }
    };
  }

  // --------------------------------------------------------------------------
  // Modo triángulos ("GLSL completo"): la malla va dentro del código como triángulos.
  // GLSL ES 1.00 puro (sin texturas ni arrays): distancia exacta (udTriangle de iq, al cuadrado)
  // y signo por winding number (suma de ángulos sólidos, Van Oosterom–Strackee): ±4π adentro, 0 afuera.
  //
  // Pensado para compilar rápido también en Windows (ANGLE -> Direct3D), que copia cada función
  // en cada llamada y desenrolla los bucles de largo conocido:
  //  - meshTri aparece UNA sola vez, dentro de un bucle; los vértices del triángulo i salen de un
  //    árbol binario de ifs (meshTriData_<id>), que son solo asignaciones;
  //  - los bucles cortan con un 'break' que depende de 'time' (siempre n = N en la práctica),
  //    así el compilador no los desenrolla;
  //  - normal() usa el tetraedro en un bucle (de() aparece una vez, no cuatro);
  //  - atan aproximado (error ~0.01 rad): el signo solo compara la suma con 2π (adentro ≈ 4π, afuera ≈ 0).
  // Medido en Chrome/D3D11: 80 triángulos compilan en ~0.4 s (escritos uno por línea: 2.2 s y creciendo).
  // --------------------------------------------------------------------------
  const MESH_TRI_HELPER = `// atan2 aproximado (error ~0.01 rad), suficiente para el winding number
float meshAtan2(float y, float x)
{
    float ax = abs(x), ay = abs(y);
    float a = min(ax, ay) / max(max(ax, ay), 1e-20);
    float s = a * a;
    float r = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a;
    r = ay > ax ? 1.57079637 - r : r;
    r = x < 0.0 ? 3.14159274 - r : r;
    return y < 0.0 ? -r : r;
}

// Triángulo de malla: acumula distancia^2 mínima (iq udTriangle) y ángulo sólido (winding number)
void meshTri(vec3 p, vec3 a, vec3 b, vec3 c, inout float d2, inout float w)
{
    vec3 ba = b - a; vec3 pa = p - a;
    vec3 cb = c - b; vec3 pb = p - b;
    vec3 ac = a - c; vec3 pc = p - c;
    vec3 nor = cross(ba, ac);
    float t;
    if (sign(dot(cross(ba, nor), pa)) + sign(dot(cross(cb, nor), pb)) + sign(dot(cross(ac, nor), pc)) < 2.0)
    {
        vec3 e1 = ba * clamp(dot(ba, pa) / dot(ba, ba), 0.0, 1.0) - pa;
        vec3 e2 = cb * clamp(dot(cb, pb) / dot(cb, cb), 0.0, 1.0) - pb;
        vec3 e3 = ac * clamp(dot(ac, pc) / dot(ac, ac), 0.0, 1.0) - pc;
        t = min(min(dot(e1, e1), dot(e2, e2)), dot(e3, e3));
    }
    else
    {
        float h = dot(nor, pa);
        t = h * h / dot(nor, nor);
    }
    d2 = min(d2, t);
    float la = length(pa), lb = length(pb), lc = length(pc);
    w += 2.0 * meshAtan2(dot(pa, cross(pb, pc)), la * lb * lc + dot(pa, pb) * lc + dot(pa, pc) * lb + dot(pb, pc) * la);
}`;

  // normal() del modo triángulos: tetraedro en un bucle, de() aparece una sola vez en el código.
  const NORMAL_LOOP = `vec3 normal(vec3 p)
{
    vec3 n = vec3(0.0);
    int n4 = 4 + int(min(time, 0.0)); // siempre 4: evita que el compilador desenrolle el bucle
    for (int i = 0; i < 4; i++)
    {
        if (i >= n4) break;
        vec3 e = (i == 0) ? vec3(1.0, -1.0, -1.0) : (i == 1) ? vec3(-1.0, -1.0, 1.0) : (i == 2) ? vec3(-1.0, 1.0, -1.0) : vec3(1.0, 1.0, 1.0);
        n += e * de(p + e * det);
    }
    return normalize(n);
}`;

  // --------------------------------------------------------------------------
  // Sombreado suave de mallas ("plano congelado"). La distancia NO cambia: solo la normal.
  // normal() evalúa de() 5 veces en un bucle (de() sigue apareciendo una sola vez en el código):
  //  - vuelta 0, en p (meshNrmMode 1): cada malla suave anota p0 (su punto local), d0 (su distancia
  //    exacta) y N (normales de vértice interpoladas con baricéntricas en el punto más cercano);
  //  - vueltas 1..4, el tetraedro (meshNrmMode 2): esas mallas devuelven d0 + dot(q - p0, N), un
  //    plano. Su gradiente es N, y como de() le aplica las mismas transformaciones del nodo (rotar,
  //    escalar, plegar, CSG, smooth), las diferencias finitas dan N llevada al mundo sin código extra.
  // Además ahorra búsquedas: antes la malla se buscaba 4 veces por normal, ahora 1.
  // --------------------------------------------------------------------------
  const NORMAL_LOOP_SMOOTH = `vec3 normal(vec3 p)
{
    // Vuelta 0: las mallas con sombreado suave anotan su normal interpolada en p (meshNrmMode 1).
    // Vueltas 1..4: tetraedro; esas mallas devuelven su plano congelado (meshNrmMode 2).
    vec3 n = vec3(0.0);
    int n5 = 5 + int(min(time, 0.0)); // siempre 5: evita que el compilador desenrolle el bucle
    for (int i = 0; i < 5; i++)
    {
        if (i >= n5) break;
        meshNrmMode = i == 0 ? 1 : 2;
        vec3 e = (i == 0) ? vec3(0.0) : (i == 1) ? vec3(1.0, -1.0, -1.0) : (i == 2) ? vec3(-1.0, -1.0, 1.0) : (i == 3) ? vec3(-1.0, 1.0, -1.0) : vec3(1.0, 1.0, 1.0);
        n += e * de(p + e * det);
    }
    meshNrmMode = 0;
    return normalize(n);
}`;

  const MESH_SMOOTH_HELPER = `// Sombreado suave y colores de mallas: 0 = normal, 1 = anotar (centro de normal()), 2 = plano congelado
int meshNrmMode = 0;

// Normal suave en cp, punto del triángulo (a, b, c): normales de vértice interpoladas con
// baricéntricas. Una esquina cuya normal se aparta de la cara más que acos(cosMax) usa la de la
// cara (arista viva, como "Smooth by Angle" de Blender); cosMax < -1: siempre suave.
// Pesos baricéntricos de cp (punto del triángulo a, b, c), recortados al triángulo
vec3 meshBary(vec3 cp, vec3 a, vec3 b, vec3 c)
{
    vec3 v0 = b - a, v1 = c - a, v2 = cp - a;
    float d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1);
    float d20 = dot(v2, v0), d21 = dot(v2, v1);
    float den = max(d00 * d11 - d01 * d01, 1e-30);
    float v = clamp((d11 * d20 - d01 * d21) / den, 0.0, 1.0);
    float w = clamp((d00 * d21 - d01 * d20) / den, 0.0, 1.0 - v);
    return vec3(1.0 - v - w, v, w);
}

vec3 meshSmoothN(vec3 cp, vec3 a, vec3 b, vec3 c, vec3 na, vec3 nb, vec3 nc, float cosMax)
{
    vec3 fn = normalize(cross(b - a, c - a));
    na = dot(na, fn) >= cosMax ? na : fn;
    nb = dot(nb, fn) >= cosMax ? nb : fn;
    nc = dot(nc, fn) >= cosMax ? nc : fn;
    vec3 bw = meshBary(cp, a, b, c);
    vec3 n = bw.x * na + bw.y * nb + bw.z * nc;
    return dot(n, n) > 1e-12 ? normalize(n) : fn;
}

// La normal suave solo vale SOBRE la superficie de la malla. Más lejos (p. ej. la pared de una resta
// que corta la malla por adentro) se usa el gradiente exacto, (p - cp) con el signo de la distancia,
// con transición suave entre 4·det y 16·det.
vec3 meshNrmBlend(vec3 p, vec3 cp, float dist, vec3 sn)
{
    vec3 w = p - cp;
    if (dot(w, w) < 1e-24) return sn;
    vec3 g = (dist >= 0.0 ? 1.0 : -1.0) * normalize(w);
    vec3 n = mix(sn, g, smoothstep(4.0 * det, 16.0 * det, abs(dist)));
    return dot(n, n) > 1e-12 ? normalize(n) : g;
}`;

  // cos del ángulo de arista viva para cada modo de sombreado
  // 'file': las normales del archivo (vértices ya partidos en las aristas duras), siempre interpoladas
  const SMOOTH_COS = { auto: Math.cos(Math.PI / 6), smooth: -2, file: -2 };

  // Tabla de datos de GLSL ES 1.00 (sin arrays con valores iniciales ni texturas en el "GLSL completo"):
  // búsqueda binaria por i, ~log2(N) comparaciones por consulta y solo asignaciones en las hojas. Sin
  // indentación (en tablas de miles de hojas era el 73 % del archivo) y con "} else {" en una línea.
  // leaf(k) -> sentencias de la hoja k.
  function lookupTree(lo, hi, leaf) {
    if (lo === hi) return leaf(lo);
    const mid = (lo + hi) >> 1;
    return `if (i <= ${mid}) {\n${lookupTree(lo, mid, leaf)}\n} else {\n${lookupTree(mid + 1, hi, leaf)}\n}`;
  }

  // Comentario de una tabla generada con lookupTree (el lector ve por qué hay tantos if)
  const LOOKUP_NOTE = '// Tabla de datos: búsqueda binaria por i (GLSL ES 1.00 no tiene arrays con valores iniciales)';

  // Componente de un color 0..1: 3 decimales (más fino que 1/255), literal GLSL válido.
  function fmtColor(c) {
    let s = String(Number(Math.min(1, Math.max(0, Number(c) || 0)).toFixed(3)));
    if (!/[.e]/.test(s)) s += '.0';
    return s;
  }

  // Componente de una normal de sombreado: 4 cifras (error angular < 0,01°), literal GLSL válido.
  function fmtShade(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || Math.abs(num) < 5e-5) return '0.0';
    let s = String(Number(num.toPrecision(4)));
    if (!/[.e]/.test(s)) s += '.0';
    return s;
  }

  // Número corto pero preciso (6 cifras significativas) como literal GLSL válido.
  function fmtCompact(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || Math.abs(num) < 1e-9) return '0.0';
    let s = String(Number(num.toPrecision(6)));
    if (!/[.e]/.test(s)) s += '.0';
    return s;
  }

  // El decimal más corto que vuelve al mismo float32 (sin pérdida; a lo sumo 9 dígitos)
  function fmtExact(n) {
    const num = Math.fround(Number(n));
    if (!Number.isFinite(num) || num === 0) return '0.0';
    let s;
    for (let p = 6; p <= 9; p++) {
      s = String(Number(num.toPrecision(p)));
      if (Math.fround(Number(s)) === num) break;
    }
    if (!/[.e]/.test(s)) s += '.0';
    return s;
  }

  /** Cantidad de triángulos útiles (no degenerados) de un Float32Array de posiciones. */
  function countMeshTriangles(tris) {
    return listMeshTriangles(tris).length;
  }

  function listMeshTriangles(tris) {
    const out = [];
    for (let i = 0; i + 8 < tris.length; i += 9) {
      const a = [tris[i], tris[i + 1], tris[i + 2]];
      const b = [tris[i + 3], tris[i + 4], tris[i + 5]];
      const c = [tris[i + 6], tris[i + 7], tris[i + 8]];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const cx = u[1] * v[2] - u[2] * v[1], cy = u[2] * v[0] - u[0] * v[2], cz = u[0] * v[1] - u[1] * v[0];
      if (Math.hypot(cx, cy, cz) > 1e-12) out.push([a, b, c]); // descartar degenerados (división por cero en GLSL)
    }
    return out;
  }

  function generateMeshTrianglesFunction(meshId, info) {
    const fn = `sdMesh_${meshId}`;
    const dataFn = `meshTriData_${meshId}`;
    const label = String(info.name || meshId).replace(/[\r\n]+/g, ' ');
    const tris = listMeshTriangles(info.triangles);
    const N = tris.length;
    if (N === 0) {
      return `float ${fn}(vec3 p)
{
    // Malla '${label}': sin triángulos válidos
    return 1000.0;
}`;
    }
    const v3 = p => `vec3(${fmtCompact(p[0])}, ${fmtCompact(p[1])}, ${fmtCompact(p[2])})`;
    // Árbol binario (lookupTree): log2(N) comparaciones por triángulo y solo asignaciones (barato de compilar)
    const triLeaf = k => { const [a, b, c] = tris[k]; return `a = ${v3(a)}; b = ${v3(b)}; c = ${v3(c)};`; };
    const h = info.halfSize;
    const margin = 0.1 * 2 * Math.max(h.x, h.y, h.z);
    return `// Malla '${label}': triángulo i (0..${N - 1}) en espacio local (origen = centro del bounding box)
${LOOKUP_NOTE}
void ${dataFn}(int i, out vec3 a, out vec3 b, out vec3 c)
{
${lookupTree(0, N - 1, triLeaf)}
}

float ${fn}(vec3 p)
{
    // Malla '${label}': ${N} triángulos exactos (sin textura)
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
    vec3 bq = abs(p) - ${vec3Precise(h)};
    float bd = length(max(bq, 0.0));
    if (bd > ${fmtCompact(margin)}) return bd;
    float d2 = 1e10;
    float w = 0.0;
    vec3 a, b, c;
    int n = ${N} + int(min(time, 0.0)); // siempre ${N}: evita que el compilador desenrolle el bucle
    for (int i = 0; i < ${N}; i++)
    {
        if (i >= n) break;
        ${dataFn}(i, a, b, c);
        meshTri(p, a, b, c, d2, w);
    }
    // Winding number = w / 4π: ~1 adentro, ~0 afuera
    return (abs(w) > 6.2831853 ? -1.0 : 1.0) * sqrt(d2);
}`;
  }

  // --------------------------------------------------------------------------
  // Modo triángulos por clusters ("GLSL completo", mallas cerradas): misma distancia exacta que
  // la vista exacta del editor, sin texturas ni arrays (GLSL ES 1.00).
  //  - Vértices únicos (posición + pseudo-normal), índices por triángulo y clusters de <= 16
  //    triángulos (hojas del BVH de js/mesh-exact-data.js, buildClusteredMesh) en árboles de if.
  //  - Un solo bucle: cada vuelta lee la cabecera de un cluster o evalúa un triángulo. Un
  //    cluster con la caja más lejos que la mejor distancia se saltea entero (mismo resultado):
  //    se evalúan ~40-50 triángulos en vez de todos. Un bucle (y no clusters -> triángulos
  //    anidados) compila ~30 % más rápido en Chrome/D3D11 (tools/compile-bench.html).
  //  - Signo por pseudo-normal: de vértice (guardada) o de cara. En una arista empatan las dos
  //    caras vecinas y signo(n1·v + n2·v) = signo del término de mayor módulo: se queda ese.
  //  - Cada función de datos aparece una sola vez (D3D las copia en cada llamada) y los bucles
  //    cortan con 'time' para que no se desenrollen. Coordenadas con fmtExact (float32 exacto).
  // tools/test-exact-sdf.js prueba una réplica en JS (clusterSdf) contra fuerza bruta.
  // --------------------------------------------------------------------------
  // smoothCos: null = sombreado plano; si no, cos del ángulo de arista viva (ver MESH_SMOOTH_HELPER)
  // colorOn: usar los colores del archivo (M.vertexColors) como color del nodo
  function generateMeshClusterFunction(meshId, info, smoothCos = null, colorOn = false) {
    const fn = `sdMesh_${meshId}`;
    const label = String(info.name || meshId).replace(/[\r\n]+/g, ' ');
    const M = info.clusterMesh;
    // Simetría (info.symmetry, de buildSymmetricClusterMesh): M es solo la cuña y el punto se pliega
    // hacia ella antes de buscar (gemelo de foldSymmetry en mesh-exact-data.js)
    const S = info.symmetry;
    let symFold = '', symNote = '';
    if (S) {
      const [u, v] = { y: ['x', 'z'], x: ['y', 'z'], z: ['x', 'y'] }[S.axis];
      const w = 2 * Math.PI / S.n;
      const fold = S.mirror
        ? `        a = mod(a, ${fmtPrecise(w)});
        if (a > ${fmtPrecise(w / 2)}) a = ${fmtPrecise(w)} - a; // espejo`
        : `        a -= ${fmtPrecise(w)} * floor(a / ${fmtPrecise(w)} + 0.5);`;
      symFold = `    // Simetría: ${S.n === 1 ? 'espejo por el eje ' + S.axis.toUpperCase() : `${S.n} pliegues alrededor de ${S.axis.toUpperCase()}${S.mirror ? ' con espejo' : ''}`}: se pliega p hacia la cuña guardada
    float sr = length(p.${u}${v});
    if (sr > 1e-12)
    {
        float a = atan(p.${v}, p.${u}) - ${fmtPrecise(S.phi0)};
${fold}
        a += ${fmtPrecise(S.phi0)};
        p.${u} = sr * cos(a);
        p.${v} = sr * sin(a);
    }`;
      symNote = ` · plegada por simetría (${S.keptTriangles} de ${S.totalTriangles} triángulos)`;
    }
    const V = M.vertices.length / 3, N = M.triangles.length / 3, K = M.clusters.length / 8;
    // Piezas cerradas que se cruzan (buildClusteredMesh): después de la pasada por todos los clusters,
    // una pasada por los clusters de cada otra pieza que contenga a p (adentro de alguna = adentro)
    const PC = M.pieces, NP = PC ? PC.length / 8 : 0;
    const itMax = NP ? 2 * (N + K) + NP + 2 : N + K; // las piezas son subconjuntos disjuntos
    const v3 = (a, o) => `vec3(${fmtExact(a[o])}, ${fmtExact(a[o + 1])}, ${fmtExact(a[o + 2])})`;
    const n3 = (a, o) => `vec3(${fmtCompact(a[o])}, ${fmtCompact(a[o + 1])}, ${fmtCompact(a[o + 2])})`; // normales: solo dan el signo
    const T = M.triangles, C = M.clusters;
    const G = M.startGrid;
    const SM = M.startMin;
    const SI = M.startMax.map((v, k) => (v > SM[k] ? G / (v - SM[k]) : 0)); // eje sin espesor: celda 0
    const h = info.halfSize;
    const margin = 0.1 * 2 * Math.max(h.x, h.y, h.z);
    const brk = '+ int(min(time, 0.0))'; // siempre 0: evita que el compilador desenrolle
    const sm = smoothCos !== null;
    // "Del archivo": cada vértice trae además su normal de sombreado (M.shadeNormals, vértices partidos
    // por normal). 4 cifras alcanzan para sombrear (error < 0,01°) y ahorran código.
    const fileN = sm && !!M.shadeNormals;
    const s3 = (a, o) => `vec3(${[0, 1, 2].map(k => fmtShade(a[o + k])).join(', ')})`;
    // Colores del archivo: cada vértice trae su color sRGB (vértices partidos por color); se anota en el
    // centro de normal() como la normal suave. Lejos de la superficie: el color medio de la malla.
    const colOn = colorOn && !!M.vertexColors;
    const keep = sm || colOn; // guardar el triángulo más cercano
    const c3 = (a, o) => `vec3(${[0, 1, 2].map(k => fmtColor(a[o + k])).join(', ')})`;
    const meanCol = `vec3(${(info.meanColor || [0.8, 0.8, 0.8]).map(fmtColor).join(', ')})`;
    const colGlobals = colOn ? `// Color de '${label}' en el punto anotado (centro de normal())
vec3 meshCol_${meshId} = ${meanCol};

` : '';
    const vertOut = (fileN ? ', vs' : '') + (colOn ? ', vc' : '');
    const smGlobals = sm ? `// Sombreado suave de '${label}': lo anotado en el centro de normal() (espacio local, ya plegado)
vec3 meshP0_${meshId};
vec3 meshN_${meshId};
float meshD0_${meshId};

` : '';
    return `${smGlobals}${colGlobals}// Malla '${label}': ${V} vértices (posición + pseudo-normal${fileN ? ' + normal del archivo' : ''}${colOn ? ' + color' : ''}), espacio local (origen = centro del bounding box)
${LOOKUP_NOTE}
void meshVert_${meshId}(int i, out vec3 v, out vec3 n${fileN ? ', out vec3 vs' : ''}${colOn ? ', out vec3 vc' : ''})
{
${lookupTree(0, V - 1, k => `v = ${v3(M.vertices, 3 * k)}; n = ${n3(M.vertexNormals, 3 * k)};${fileN ? ` vs = ${s3(M.shadeNormals, 3 * k)};` : ''}${colOn ? ` vc = ${c3(M.vertexColors, 3 * k)};` : ''}`)}
}

// Malla '${label}': ${N} triángulos (índices de vértice), ordenados por cluster
void meshTriIdx_${meshId}(int i, out int a, out int b, out int c)
{
${lookupTree(0, N - 1, k => `a = ${T[3 * k]}; b = ${T[3 * k + 1]}; c = ${T[3 * k + 2]};`)}
}

// Malla '${label}': ${K} clusters (caja, primer triángulo, cantidad)
void meshClus_${meshId}(int i, out vec3 mn, out vec3 mx, out int s, out int n${NP ? ', out int pc' : ''})
{
${lookupTree(0, K - 1, k => `mn = ${v3(C, 8 * k)}; mx = ${v3(C, 8 * k + 4)}; s = ${Math.round(C[8 * k + 3])}; n = ${Math.round(C[8 * k + 7])};${NP ? ` pc = ${M.clusterSlots[k]};` : ''}`)}
}
${NP ? `
// Malla '${label}': ${NP} piezas cerradas que se cruzan (caja, primer cluster, cantidad de clusters)
void meshPiece_${meshId}(int i, out vec3 mn, out vec3 mx, out int c0, out int n)
{
${lookupTree(0, NP - 1, k => `mn = ${v3(PC, 8 * k)}; mx = ${v3(PC, 8 * k + 4)}; c0 = ${Math.round(PC[8 * k + 3])}; n = ${Math.round(PC[8 * k + 7])};`)}
}
` : ''}
// Malla '${label}': cluster por donde arrancar en cada celda de ${G}x${G}x${G} del bounding box
int meshStart_${meshId}(int i)
{
${lookupTree(0, G * G * G - 1, k => `return ${M.startCluster[k]};`)}
    return 0;
}

float ${fn}(vec3 p)
{
    // Malla '${label}': ${N} triángulos exactos en ${K} clusters (sin textura)${symNote}
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
${sm ? `    if (meshNrmMode == 1) { meshN_${meshId} = vec3(0.0); meshD0_${meshId} = 1e20; }
` : ''}${colOn ? `    if (meshNrmMode == 1) meshCol_${meshId} = ${meanCol};
` : ''}    vec3 bq = abs(p) - ${vec3Precise(h)};
    float bd = length(max(bq, 0.0));
    if (bd > ${fmtCompact(margin)}) return bd;
${symFold}
${sm ? `    // Normal suave (tetraedro de normal()): plano congelado, sin buscar
    if (meshNrmMode == 2) return meshD0_${meshId} + dot(p - meshP0_${meshId}, meshN_${meshId});
` : ''}    vec3 mn, mx;
    int cs, cn;
    float best = 1e20;
    float bestS = 0.0;
    vec3 a, b, cc, na, nb, nc, v, n;
${fileN ? `    vec3 vs, sa, sb, sc; // normales del archivo (sombreado)
` : ''}${colOn ? `    vec3 vc, ca, cb, ccl, bca, bcb, bcc; // colores del archivo
` : ''}${keep ? `    vec3 ba, bb, bc, bcp${sm ? ', bna, bnb, bnc' : ''}; // el triángulo más cercano (normal suave / color)
` : ''}    int ia, ib, ic;
    int n3 = 3 ${brk};
    int nIt = ${itMax} ${brk};
    // Arrancar por el cluster del triángulo más cercano a la celda de p (tabla ${G}³) y seguir en
    // forma cíclica: la primera distancia ya es chica y casi todos los demás clusters se podan
    vec3 g = clamp(floor((p - ${v3(SM, 0)}) * ${v3(SI, 0)}), 0.0, ${fmtCompact(G - 1)});
    int c = meshStart_${meshId}(int(g.x + ${fmtCompact(G)} * (g.y + ${fmtCompact(G)} * g.z)));  // próximo cluster
    int done = 0;  // clusters ya vistos
    int t = 0;     // próximo triángulo
    int tEnd = 0;  // fin del cluster actual
${NP ? `    int pass = 0;        // 0 = todos los clusters; q = los de la pieza q
    int passLen = ${K};  // clusters de la pasada
    int curSlot = 0;     // pieza del cluster actual (0 = no se cruza con nadie)
    int bestSlot = 0;
    int pSlot = 0;       // pieza del triángulo más cercano de la pasada 0
    bool inside = false;
    float mag = 0.0;
` : ''}    // Cada vuelta: la cabecera de un cluster (si se terminó el actual) o un triángulo
    for (int it = 0; it < ${itMax}; it++)
    {
        if (it >= nIt) break;
        if (t >= tEnd)
        {
${NP ? `            if (done >= passLen)
            {
                // Fin de una pasada. La 0 da la distancia y el signo de su pieza; si esa pieza se cruza
                // con otras, cada otra que contenga a p se recorre sola: adentro de alguna = adentro,
                // con la mayor profundidad como módulo (cota inferior de la distancia real)
                if (pass == 0) { mag = sqrt(best); inside = bestS < 0.0; pSlot = bestSlot; if (pSlot == 0) break; }
                else if (passLen > 0 && bestS < 0.0) { inside = true; mag = max(mag, sqrt(best)); }
                pass++;
                if (pass > ${NP}) break;
                meshPiece_${meshId}(pass - 1, mn, mx, c, passLen);
                if (pass == pSlot || any(lessThan(p, mn)) || any(greaterThan(p, mx))) passLen = 0;
                done = 0;
                best = 1e20;
                bestS = 0.0;
                continue;
            }
` : `            if (done >= ${K}) break;
`}            meshClus_${meshId}(c, mn, mx, cs, cn${NP ? ', curSlot' : ''});
            done++;
            c++;
            if (c >= ${K}) c = 0;
            vec3 q = max(max(mn - p, 0.0), p - mx);
            // Caja más lejos que la mejor distancia: ningún triángulo de adentro puede mejorar
            if (dot(q, q) > best * 1.0001 + 1e-12) { t = 0; tEnd = 0; } else { t = cs; tEnd = cs + cn; }
            continue;
        }
        meshTriIdx_${meshId}(t, ia, ib, ic);
        t++;
        for (int k = 0; k < 3; k++)
        {
            if (k >= n3) break;
            meshVert_${meshId}(k == 0 ? ia : (k == 1 ? ib : ic), v, n${vertOut});
            if (k == 0) { a = v; na = n;${fileN ? ' sa = vs;' : ''}${colOn ? ' ca = vc;' : ''} } else if (k == 1) { b = v; nb = n;${fileN ? ' sb = vs;' : ''}${colOn ? ' cb = vc;' : ''} } else { cc = v; nc = n;${fileN ? ' sc = vs;' : ''}${colOn ? ' ccl = vc;' : ''} }
        }
        int feat;
        vec3 cp = meshClosestPt(p, a, b, cc, feat);
        vec3 w = p - cp;
        float d2 = dot(w, w);
        vec3 sn = feat == 1 ? na : (feat == 2 ? nb : (feat == 3 ? nc : normalize(cross(b - a, cc - a))));
        float s = dot(w, sn);
        float tol = best * 1e-4 + 1e-12;
        if (d2 < best - tol) { best = d2; bestS = s;${NP ? ' bestSlot = curSlot;' : ''}${keep ? `${NP ? ' if (pass == 0) {' : ''} ba = a; bb = b; bc = cc; bcp = cp;${sm ? (fileN ? ' bna = sa; bnb = sb; bnc = sc;' : ' bna = na; bnb = nb; bnc = nc;') : ''}${colOn ? ' bca = ca; bcb = cb; bcc = ccl;' : ''}${NP ? ' }' : ''}` : ''} }
        else if (d2 <= best + tol) { if (${NP ? 'curSlot == bestSlot && ' : ''}abs(s) > abs(bestS)) bestS = s; best = min(best, d2); }
    }
${keep ? `    float dist = ${NP ? 'inside ? -mag : mag' : '(bestS >= 0.0 ? 1.0 : -1.0) * sqrt(best)'};
    if (meshNrmMode == 1)
    {
${sm ? `        meshP0_${meshId} = p;
        meshD0_${meshId} = dist;
        meshN_${meshId} = meshNrmBlend(p, bcp, dist, meshSmoothN(bcp, ba, bb, bc, bna, bnb, bnc, ${fmtCompact(smoothCos)}));
` : ''}${colOn ? `        vec3 bw = meshBary(bcp, ba, bb, bc);
        meshCol_${meshId} = bw.x * bca + bw.y * bcb + bw.z * bcc;
` : ''}    }
    return dist;` : NP ? '    return inside ? -mag : mag;' : '    return (bestS >= 0.0 ? 1.0 : -1.0) * sqrt(best);'}
}`;
  }

  // --------------------------------------------------------------------------
  // Modo red neuronal: SIREN entrenada en js/neural-sdf-worker.js, escrita como GLSL ES 1.00 puro.
  // Cada capa es sin(W x + b) en bloques de 4 neuronas (mat4 * vec4); los pesos van como literales,
  // así que no hay texturas ni arrays. Compila rápido (código lineal, sin bucles ni datos que buscar).
  // La salida solo es confiable dentro de ±band y su pendiente puede pasar de 1: se recorta y se
  // divide por la pendiente medida (lipschitz) para que el raymarching nunca atraviese la superficie.
  // --------------------------------------------------------------------------
  function generateMeshNeuralFunction(meshId, info) {
    const fn = `sdMesh_${meshId}`;
    const label = String(info.name || meshId).replace(/[\r\n]+/g, ' ');
    const net = info.neural;
    const L = net.layers;
    const num = v => fmtCompact(v);
    const blocks = n => Math.ceil(n / 4);
    // W[o * nin + i]; fuera de rango (relleno a múltiplo de 4) vale 0
    const w = (layer, o, i) => (o < layer.nout && i < layer.nin ? layer.W[o * layer.nin + i] : 0);
    const bias = (layer, o) => (o < layer.nout ? layer.b[o] : 0);
    // mat4 en orden de columnas: columna j = entrada (4*bi + j), fila r = salida (4*bo + r)
    const mat = (layer, bo, bi, biasColumn) => {
      const v = [];
      for (let j = 0; j < 4; j++) {
        for (let r = 0; r < 4; r++) {
          const o = 4 * bo + r;
          v.push(biasColumn && j === 3 ? bias(layer, o) : w(layer, o, 4 * bi + j));
        }
      }
      return `mat4(${v.map(num).join(', ')})`;
    };
    const lines = [];
    // Capa de entrada (3 -> H): el bias va en la 4ª columna, con q.w = 1
    const first = L[0];
    for (let bo = 0; bo < blocks(first.nout); bo++) lines.push(`    vec4 a0_${bo} = sin(${mat(first, bo, 0, true)} * q);`);
    // Capas ocultas (H -> H)
    for (let l = 1; l < L.length - 1; l++) {
      const layer = L[l];
      for (let bo = 0; bo < blocks(layer.nout); bo++) {
        const terms = [];
        for (let bi = 0; bi < blocks(layer.nin); bi++) terms.push(`${mat(layer, bo, bi, false)} * a${l - 1}_${bi}`);
        const b = [0, 1, 2, 3].map(r => num(bias(layer, 4 * bo + r))).join(', ');
        lines.push(`    vec4 a${l}_${bo} = sin(${terms.join('\n        + ')}\n        + vec4(${b}));`);
      }
    }
    // Salida lineal (H -> 1)
    const out = L[L.length - 1];
    const lastIdx = L.length - 2;
    const dots = [];
    for (let bi = 0; bi < blocks(out.nin); bi++) {
      const v = [0, 1, 2, 3].map(j => num(w(out, 0, 4 * bi + j))).join(', ');
      dots.push(`dot(vec4(${v}), a${lastIdx}_${bi})`);
    }
    lines.push(`    float y = ${dots.join('\n        + ')}\n        + ${num(out.b[0])};`);

    const h = info.halfSize;
    const margin = 0.1 * 2 * Math.max(h.x, h.y, h.z);
    const m = net.metrics || {};
    return `float ${fn}(vec3 p)
{
    // Malla '${label}': red neuronal ${net.arch || ''} (SIREN), aproximación del SDF sin textura
    // Error medio cerca de la superficie: ${num(m.meanErr || 0)} · signo equivocado: ${(m.signErrPct || 0).toFixed(2)} %
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
    vec3 bq = abs(p) - ${vec3Precise(h)};
    float bd = length(max(bq, 0.0));
    if (bd > ${num(margin)}) return bd;
    vec4 q = vec4(p * ${num(1 / net.scale)}, 1.0);
${lines.join('\n')}
    // Salida recortada a la banda entrenada y dividida por la pendiente medida
    return clamp(y, -${num(net.band)}, ${num(net.band)}) * ${num(net.scale / net.lipschitz)};
}`;
  }

  // --------------------------------------------------------------------------
  // Modo exacto (editor, GLSL ES 3.00): distancia EXACTA a los triángulos, leída de una
  // textura RGBA32F con un BVH (js/mesh-exact-data.js arma el layout). El signo sale de la
  // pseudo-normal del elemento más cercano (cara, arista o vértice): exacto en mallas cerradas.
  // Compila igual de rápido con cualquier cantidad de triángulos: los datos no van en el código.
  // La grilla acelera de lejos: si |grilla| > 2·holgura, devuelve la grilla acotada (nunca se
  // pasa de la superficie); cerca de la superficie, siempre la distancia exacta.
  // tools/test-exact-sdf.js prueba una réplica en JS de este recorrido contra fuerza bruta.
  // --------------------------------------------------------------------------
  const MESH_EXACT_HELPER = `// Punto más cercano de un triángulo (Ericson, Real-Time Collision Detection 5.1.5)
// feat: 0 cara, 1..3 vértice A/B/C, 4..6 arista AB/BC/CA
vec3 meshClosestPt(vec3 p, vec3 a, vec3 b, vec3 c, out int feat)
{
    vec3 ab = b - a, ac = c - a, ap = p - a;
    float d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0.0 && d2 <= 0.0) { feat = 1; return a; }
    vec3 bp = p - b;
    float d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0.0 && d4 <= d3) { feat = 2; return b; }
    float vc = d1 * d4 - d3 * d2;
    if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) { feat = 4; return a + ab * (d1 / (d1 - d3)); }
    vec3 cp = p - c;
    float d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0.0 && d5 <= d6) { feat = 3; return c; }
    float vb = d5 * d2 - d1 * d6;
    if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) { feat = 6; return a + ac * (d2 / (d2 - d6)); }
    float va = d3 * d6 - d5 * d4;
    if (va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0) { feat = 5; return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6))); }
    float denom = 1.0 / (va + vb + vc);
    feat = 0;
    return a + ab * (vb * denom) + ac * (vc * denom);
}`;

  const MESH_DATA_WIDTH_LOG2 = 10; // 1024 texels de ancho por defecto (MESH_DATA_WIDTH en mesh-exact-data.js)
  const MESH_LEAF_SIZE = 4;        // MESH_LEAF_SIZE en mesh-exact-data.js
  const MESH_STACK_SIZE = 48;      // MESH_STACK_SIZE en mesh-exact-data.js

  // smoothCos: null = sombreado plano; si no, cos del ángulo de arista viva (ver MESH_SMOOTH_HELPER)
  // colorOn: usar los colores del archivo (texels colorBase..+2 del triángulo) como color del nodo
  function generateMeshExactFunction(meshId, info, smoothCos = null, colorOn = false) {
    const sm = smoothCos !== null;
    const colOn = colorOn && !!info.exact.hasColors;
    // Textura de color (solo el editor): UV en los texels uvBase..uvBase+1, imagen en uMeshTex_<id>
    const texOn = colOn && !!info.exact.uvBase && !!info.texture;
    const keep = sm || colOn;
    const meanCol = `vec3(${(info.meanColor || [0.8, 0.8, 0.8]).map(fmtColor).join(', ')})`;
    // Con sombreado suave o colores, sdMesh_<id> envuelve a la búsqueda (sdMeshBase_<id>) para anotar o usar el plano
    const fn = keep ? `sdMeshBase_${meshId}` : `sdMesh_${meshId}`;
    const label = String(info.name || meshId).replace(/[\r\n]+/g, ' ');
    const { min, size, dims } = info.grid;
    const ex = info.exact;
    // Formato indexado (buildExactData): vértices en vertBase (posición, pseudo-normal), triángulos de
    // triStride texels (índices, normales de arista y los datos opcionales en shadeBase/colorBase/uvBase)
    const stride = ex.triStride;
    const vb = ex.vertBase;
    const fileShade = sm && info.shading === 'file' && ex.shadeBase > 0; // normales del archivo
    const tex = `uMeshData_${meshId}`;
    const data = `meshData_${meshId}`;
    // Ancho de la textura exacta (1024, o más en mallas enormes: ver buildExactData)
    const widthLog2 = ex.widthLog2 || MESH_DATA_WIDTH_LOG2;
    // |grilla - exacta| <= √3·vóxel (interpolación trilineal de una función 1-Lipschitz)
    const slack = 1.7321 * ex.voxel;
    const h = info.halfSize;
    const maxIt = ex.nodeCount + 1; // cada nodo sale de la pila a lo sumo una vez
    const pieces = ex.pieceCount || 0; // piezas cerradas que se cruzan (buildExactData)
    return {
      uniform: `uniform highp sampler3D uMeshSdf_${meshId};\nuniform highp sampler2D ${tex};${texOn ? `\nuniform highp sampler2DArray uMeshTex_${meshId};` : ''}`,
      glsl: `${sm ? `// Sombreado suave de '${label}': lo anotado en el centro de normal() (coordenadas locales)
vec3 meshP0_${meshId};
vec3 meshN_${meshId};
float meshD0_${meshId};

` : ''}${colOn ? `// Color de '${label}' en el punto anotado (centro de normal())
vec3 meshCol_${meshId} = ${meanCol};

` : ''}vec4 ${data}(int k)
{
    return texelFetch(${tex}, ivec2(k & ${(1 << widthLog2) - 1}, k >> ${widthLog2}), 0);
}

float meshBoxD2_${meshId}(vec3 p, int ni)
{
    vec3 q = max(max(${data}(2 * ni).xyz - p, 0.0), p - ${data}(2 * ni + 1).xyz);
    return dot(q, q);
}

// Texel de la posición del vértice idx (el siguiente tiene su pseudo-normal)
int meshV_${meshId}(float idx)
{
    return ${vb} + 2 * int(idx + 0.5);
}

// Malla '${label}': triángulo más cercano debajo del nodo root del BVH (0 = toda la malla)
// Devuelve la distancia al cuadrado; bestCp, bestTri y bestFeat dicen dónde
float meshNearest_${meshId}(vec3 p, int root, out vec3 bestCp, out int bestTri, out int bestFeat)
{
    int stack[${MESH_STACK_SIZE}];
    int sp = 1;
    stack[0] = root;
    float best = 1e20;
    bestCp = p;
    bestTri = 0;
    bestFeat = 0;
    int itMax = ${maxIt} + int(min(time, 0.0)); // evita que el compilador desenrolle el bucle
    int leafMax = ${MESH_LEAF_SIZE} + int(min(time, 0.0));
    for (int it = 0; it < ${maxIt}; it++)
    {
        if (it >= itMax || sp == 0) break;
        sp--;
        int ni = stack[sp];
        vec4 n0 = ${data}(2 * ni);
        vec4 n1 = ${data}(2 * ni + 1);
        vec3 q = max(max(n0.xyz - p, 0.0), p - n1.xyz);
        if (dot(q, q) >= best) continue;
        int count = int(n1.w + 0.5);
        if (count > 0)
        {
            int start = int(n0.w + 0.5);
            for (int j = 0; j < ${MESH_LEAF_SIZE}; j++)
            {
                if (j >= count || j >= leafMax) break;
                vec4 ti = ${data}(${ex.triBase} + ${stride} * (start + j));
                int feat;
                vec3 cp = meshClosestPt(p, ${data}(meshV_${meshId}(ti.x)).xyz, ${data}(meshV_${meshId}(ti.y)).xyz, ${data}(meshV_${meshId}(ti.z)).xyz, feat);
                vec3 d = p - cp;
                float d2 = dot(d, d);
                if (d2 < best) { best = d2; bestCp = cp; bestTri = start + j; bestFeat = feat; }
            }
        }
        else
        {
            // Primero el hijo más cercano (se apila último)
            int l = ni + 1;
            int r = int(n0.w + 0.5);
            bool leftFirst = meshBoxD2_${meshId}(p, l) < meshBoxD2_${meshId}(p, r);
            stack[sp] = leftFirst ? r : l;
            stack[sp + 1] = leftFirst ? l : r;
            sp += 2;
        }
    }
    return best;
}

// Lado del punto según la pseudo-normal del elemento más cercano (>= 0: afuera)
// (vértice: texel siguiente a su posición; arista: texels 1..3 del triángulo)
float meshSide_${meshId}(vec3 p, vec3 cp, int tri, int feat)
{
    int k = ${ex.triBase} + ${stride} * tri;
    vec4 ti = ${data}(k);
    int ia = meshV_${meshId}(ti.x), ib = meshV_${meshId}(ti.y), ic = meshV_${meshId}(ti.z);
    vec3 a = ${data}(ia).xyz;
    vec3 n = feat == 0 ? cross(${data}(ib).xyz - a, ${data}(ic).xyz - a)
           : feat <= 3 ? ${data}((feat == 1 ? ia : feat == 2 ? ib : ic) + 1).xyz
           : ${data}(k + feat - 3).xyz;
    return dot(p - cp, n);
}

// Malla '${label}': distancia exacta a ${ex.triCount} triángulos (BVH de ${ex.nodeCount} nodos en textura)
// p en coordenadas del editor
float meshExact_${meshId}(vec3 p)
{
    vec3 bestCp;
    int bestTri, bestFeat;
    float best = meshNearest_${meshId}(p, 0, bestCp, bestTri, bestFeat);
    int k = ${ex.triBase} + ${stride} * bestTri;
    vec4 ti = ${data}(k);
    int ia = meshV_${meshId}(ti.x), ib = meshV_${meshId}(ti.y), ic = meshV_${meshId}(ti.z);
    vec3 a = ${data}(ia).xyz;
    vec3 b = ${data}(ib).xyz;
    vec3 c = ${data}(ic).xyz;
    float dist = (meshSide_${meshId}(p, bestCp, bestTri, bestFeat) >= 0.0 ? 1.0 : -1.0) * sqrt(best);
${pieces > 0 ? `    // ${pieces} piezas cerradas que se cruzan (tabla en el texel ${ex.pieceBase}): si la del triángulo más
    // cercano es una (ti.w = su número), p puede estar adentro de otra aunque su cara diga "afuera"
    // (cara enterrada). Adentro de cualquiera = adentro; módulo: la mayor profundidad (cota inferior)
    int slot = int(ti.w + 0.5);
    if (slot > 0)
    {
        bool inside = dist < 0.0;
        float mag = abs(dist);
        int nq = ${pieces} + int(min(time, 0.0));
        for (int q = 0; q < ${pieces}; q++)
        {
            if (q >= nq) break;
            if (q + 1 == slot) continue;
            vec4 e0 = ${data}(${ex.pieceBase} + 2 * q);
            vec4 e1 = ${data}(${ex.pieceBase} + 2 * q + 1);
            if (any(lessThan(p, e0.xyz)) || any(greaterThan(p, e1.xyz))) continue;
            vec3 qCp;
            int qTri, qFeat;
            float qd2 = meshNearest_${meshId}(p, int(e0.w + 0.5), qCp, qTri, qFeat);
            if (meshSide_${meshId}(p, qCp, qTri, qFeat) < 0.0) { inside = true; mag = max(mag, sqrt(qd2)); }
        }
        dist = inside ? -mag : mag;
    }
` : ''}${keep ? `${sm ? (fileShade ? `    // Centro de normal(): normales del archivo (texels ${ex.shadeBase}..${ex.shadeBase + 2} del triángulo) interpoladas en el punto más cercano
    if (meshNrmMode == 1) meshN_${meshId} = meshNrmBlend(p, bestCp, dist, meshSmoothN(bestCp, a, b, c, ${data}(k + ${ex.shadeBase}).xyz, ${data}(k + ${ex.shadeBase + 1}).xyz, ${data}(k + ${ex.shadeBase + 2}).xyz, ${fmtCompact(smoothCos)}));
` : `    // Centro de normal(): pseudo-normales de los vértices interpoladas en el punto más cercano
    if (meshNrmMode == 1) meshN_${meshId} = meshNrmBlend(p, bestCp, dist, meshSmoothN(bestCp, a, b, c, ${data}(ia + 1).xyz, ${data}(ib + 1).xyz, ${data}(ic + 1).xyz, ${fmtCompact(smoothCos)}));
`) : ''}${colOn ? `    // Color del archivo: sRGB por esquina (texels ${ex.colorBase}..${ex.colorBase + 2} del triángulo)
    if (meshNrmMode == 1)
    {
        vec3 bw = meshBary(bestCp, a, b, c);
        vec3 col = vec3(0.0);
        for (int i = 0; i < 3; i++) col += bw[i] * ${data}(k + ${ex.colorBase} + i).rgb;
${texOn ? `        // Textura: UV interpoladas (texels ${info.exact.uvBase}..${info.exact.uvBase + 1}: uA vA uB vB, uC vC capa densidad)
        vec4 t0 = ${data}(k + ${info.exact.uvBase});
        vec4 t1 = ${data}(k + ${info.exact.uvBase + 1});
        if (t1.z >= 0.0)
        {
            vec2 uv = bw.x * t0.xy + bw.y * t0.zw + bw.z * t1.xy;
            // Mipmap a mano (adentro de normal() no hay derivadas): texels por píxel = tamaño del
            // píxel en el mundo × UV por unidad del triángulo × lado de la textura
            float lod = log2(max(meshPix * t1.w * ${fmtCompact(info.texture.size)}, 1.0));
            col *= textureLod(uMeshTex_${meshId}, vec3(uv, t1.z), lod).rgb; // sRGB × sRGB = lineal × lineal (gamma 2,2)
        }
` : ''}        meshCol_${meshId} = col;
    }
` : ''}    return dist;` : `    return dist;`}
}

float ${fn}(vec3 p)
{
    // Malla '${label}': exacta cerca de la superficie, grilla ${dims[0]}x${dims[1]}x${dims[2]} (R32F) de lejos
    const vec3 gmin = ${vec3Precise(min)};
    const vec3 gsize = ${vec3Precise(size)};
    const vec3 res = vec3(${fmt(dims[0])}, ${fmt(dims[1])}, ${fmt(dims[2])});
    vec3 q = clamp(p, gmin, gmin + gsize);
    // Fuera de la grilla: distancia a la caja de la malla (cota inferior; la malla está adentro)
    if (q != p) return length(max(abs(p) - ${vec3Precise(h)}, 0.0));
    vec3 g = (q - gmin) / gsize * (res - 1.0);
    ivec3 i = ivec3(min(floor(g), res - 2.0));
    vec3 f = g - vec3(i);
    float c000 = texelFetch(uMeshSdf_${meshId}, i, 0).r;
    float c100 = texelFetch(uMeshSdf_${meshId}, i + ivec3(1, 0, 0), 0).r;
    float c010 = texelFetch(uMeshSdf_${meshId}, i + ivec3(0, 1, 0), 0).r;
    float c110 = texelFetch(uMeshSdf_${meshId}, i + ivec3(1, 1, 0), 0).r;
    float c001 = texelFetch(uMeshSdf_${meshId}, i + ivec3(0, 0, 1), 0).r;
    float c101 = texelFetch(uMeshSdf_${meshId}, i + ivec3(1, 0, 1), 0).r;
    float c011 = texelFetch(uMeshSdf_${meshId}, i + ivec3(0, 1, 1), 0).r;
    float c111 = texelFetch(uMeshSdf_${meshId}, i + ivec3(1, 1, 1), 0).r;
    float d = mix(mix(mix(c000, c100, f.x), mix(c010, c110, f.x), f.y),
                  mix(mix(c001, c101, f.x), mix(c011, c111, f.x), f.y), f.z);
    // Lejos de la superficie la grilla alcanza: se acerca a cero por la holgura (√3·vóxel)
    const float slack = ${fmtPrecise(slack)};
    if (abs(d) > 2.0 * slack) return d - sign(d) * slack;
    return meshExact_${meshId}(p + ${vec3Precise(ex.center)});
}${keep ? `

float sdMesh_${meshId}(vec3 p)
{
${sm ? `    // Tetraedro de normal(): plano congelado (gradiente = normal suave), sin buscar
    if (meshNrmMode == 2) return meshD0_${meshId} + dot(p - meshP0_${meshId}, meshN_${meshId});
    if (meshNrmMode == 1) meshN_${meshId} = vec3(0.0); // lejos de la superficie no se busca: sin normal
` : ''}${colOn ? `    if (meshNrmMode == 1) meshCol_${meshId} = ${meanCol}; // lejos: color medio
` : ''}    float d = sdMeshBase_${meshId}(p);
${sm ? `    if (meshNrmMode == 1) { meshP0_${meshId} = p; meshD0_${meshId} = d; }
` : ''}    return d;
}` : ''}`
    };
  }

  /**
   * info = { name, status: 'ready' | 'baking' | 'error', halfSize: {x,y,z},
   *          grid?: { min: {x,y,z} (local), size: {x,y,z}, dims: [nx, ny, nz] },
   *          triangles?: Float32Array (local, para exportar),
   *          neural?: { layers, scale, band, lipschitz, metrics, arch } (red entrenada),
   *          exact?: { center: {x,y,z} (editor), voxel, nodeCount, triBase, triCount } (datos exactos en textura),
   *          view?: 'exact' | 'grid' | 'neural' (qué dibuja el editor) }
   * mode: 'grid' (editor) | 'export' (GLSL completo: red si hay, si no triángulos; sin texturas)
   */
  function meshRepresentation(info, mode) {
    if (!info) return 'missing';
    // export: quien llama elige (app.js: triángulos exactos si entran, si no la red)
    if (mode === 'export') return info.triangles || info.clusterMesh ? 'triangles' : info.neural ? 'neural' : 'grid';
    if (info.view === 'neural' && info.neural) return 'neural';
    if (info.view !== 'grid' && info.exact && info.status === 'ready' && info.grid) return 'exact';
    return 'grid';
  }

  // El modo clusters necesita una malla cerrada (el signo por pseudo-normal lo supone)
  function usesClusters(info) {
    const M = info && info.clusterMesh;
    return !!(M && M.triangles.length && !M.openEdges && !M.nonManifoldEdges);
  }

  /** Devuelve { uniform, glsl }. */
  function generateMeshFunction(meshId, info, mode = 'grid', smoothCos = null, colorOn = false) {
    const fn = `sdMesh_${meshId}`;
    const label = String(info?.name || meshId).replace(/[\r\n]+/g, ' ');
    const rep = meshRepresentation(info, mode);
    if (rep === 'neural') return { uniform: null, glsl: generateMeshNeuralFunction(meshId, info) };
    if (rep === 'exact') return generateMeshExactFunction(meshId, info, smoothCos, colorOn);
    if (rep === 'triangles') {
      // Malla cerrada: clusters + pseudo-normales (exacto y rápido). Abierta: winding number sobre todos.
      return { uniform: null, glsl: usesClusters(info) ? generateMeshClusterFunction(meshId, info, smoothCos, colorOn) : generateMeshTrianglesFunction(meshId, info) };
    }
    if (!info) {
      return {
        uniform: null,
        glsl: `float ${fn}(vec3 p)
{
    // Malla '${label}' no encontrada (¿se quitó?): no aporta geometría
    return 1000.0;
}`
      };
    }
    if (info.status === 'ready' && info.grid) {
      const { min, size, dims } = info.grid;
      return {
        uniform: `uniform highp sampler3D uMeshSdf_${meshId};`,
        glsl: `float ${fn}(vec3 p)
{
    // Malla '${label}': SDF en grilla ${dims[0]}x${dims[1]}x${dims[2]} (textura 3D R32F)
    const vec3 gmin = ${vec3Precise(min)};
    const vec3 gsize = ${vec3Precise(size)};
    const vec3 res = vec3(${fmt(dims[0])}, ${fmt(dims[1])}, ${fmt(dims[2])});
    vec3 q = clamp(p, gmin, gmin + gsize);
    // Trilineal manual con texelFetch: el filtrado por hardware interpola con pesos de ~8 bits
    // y las normales (diferencias finitas de 'det') salen granuladas.
    vec3 g = (q - gmin) / gsize * (res - 1.0);
    ivec3 i = ivec3(min(floor(g), res - 2.0));
    vec3 f = g - vec3(i);
    float c000 = texelFetch(uMeshSdf_${meshId}, i, 0).r;
    float c100 = texelFetch(uMeshSdf_${meshId}, i + ivec3(1, 0, 0), 0).r;
    float c010 = texelFetch(uMeshSdf_${meshId}, i + ivec3(0, 1, 0), 0).r;
    float c110 = texelFetch(uMeshSdf_${meshId}, i + ivec3(1, 1, 0), 0).r;
    float c001 = texelFetch(uMeshSdf_${meshId}, i + ivec3(0, 0, 1), 0).r;
    float c101 = texelFetch(uMeshSdf_${meshId}, i + ivec3(1, 0, 1), 0).r;
    float c011 = texelFetch(uMeshSdf_${meshId}, i + ivec3(0, 1, 1), 0).r;
    float c111 = texelFetch(uMeshSdf_${meshId}, i + ivec3(1, 1, 1), 0).r;
    float d = mix(mix(mix(c000, c100, f.x), mix(c010, c110, f.x), f.y),
                  mix(mix(c001, c101, f.x), mix(c011, c111, f.x), f.y), f.z);
    // Fuera de la grilla: distancia a la grilla + valor muestreado en el borde
    return d + length(p - q);
}`
      };
    }
    // Generando (o falló): la caja del bounding box como marcador
    return {
      uniform: null,
      glsl: `float ${fn}(vec3 p)
{
    // Malla '${label}': SDF ${info.status === 'error' ? 'con error' : 'en generación'}, se usa su bounding box
    vec3 q = abs(p) - ${vec3Precise(info.halfSize)};
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}`
    };
  }

  // coloredMeshIds: mallas cuyo color sale del archivo (meshCol_<id>, anotado en el centro de normal())
  function generateNodeCode(node, idx, meshInfos = {}, meshMode = 'grid', coloredMeshIds = null) {
    const n = idx + 1;
    const pVar = `p${n}`;
    const dVar = `geo${n}`;
    const colVar = `col${n}`;
    const prim = node.type === 'mesh' ? meshPrimitive(node, meshInfos[node.meshId], meshMode) : (PRIMITIVES[node.type] || PRIMITIVES.sphere);
    const lines = [];

    lines.push(`    // --- [SDF #${n}: ${node.name} (${prim.iqName})] ---`);
    lines.push(`    vec3 ${pVar} = p;`);

    // 1. Translation (Position - note: subtracting position moves the shape to +position in world space)
    const px = Number(node.position.x) || 0;
    const py = Number(node.position.y) || 0;
    const pz = Number(node.position.z) || 0;
    if (px !== 0 || py !== 0 || pz !== 0) {
      lines.push(`    ${pVar} -= vec3(${fmt(px)}, ${fmt(py)}, ${fmt(pz)});`);
    }

    // 2. Time linear translation (like p.z += time*10.0; p.x += time; p.y += time;)
    const vx = Number(node.linearVel.x) || 0;
    const vy = Number(node.linearVel.y) || 0;
    const vz = Number(node.linearVel.z) || 0;
    if (vx !== 0) lines.push(`    ${pVar}.x += time * ${fmt(vx)};`);
    if (vy !== 0) lines.push(`    ${pVar}.y += time * ${fmt(vy)};`);
    if (vz !== 0) lines.push(`    ${pVar}.z += time * ${fmt(vz)};`);

    // 3. Rotation (static + animated with time via rotate2d)
    const rx = Number(node.rot.x) || 0;
    const ry = Number(node.rot.y) || 0;
    const rz = Number(node.rot.z) || 0;
    const rsx = Number(node.rotSpeed.x) || 0;
    const rsy = Number(node.rotSpeed.y) || 0;
    const rsz = Number(node.rotSpeed.z) || 0;

    if (ry !== 0 || rsy !== 0) {
      const expr = (ry !== 0 && rsy !== 0) ? `${fmt(ry)} + time * ${fmt(rsy)}` : (rsy !== 0 ? `time * ${fmt(rsy)}` : fmt(ry));
      lines.push(`    ${pVar}.xz *= rotate2d(${expr});`);
    }
    if (rx !== 0 || rsx !== 0) {
      const expr = (rx !== 0 && rsx !== 0) ? `${fmt(rx)} + time * ${fmt(rsx)}` : (rsx !== 0 ? `time * ${fmt(rsx)}` : fmt(rx));
      lines.push(`    ${pVar}.yz *= rotate2d(${expr});`);
    }
    if (rz !== 0 || rsz !== 0) {
      const expr = (rz !== 0 && rsz !== 0) ? `${fmt(rz)} + time * ${fmt(rsz)}` : (rsz !== 0 ? `time * ${fmt(rsz)}` : fmt(rz));
      lines.push(`    ${pVar}.xy *= rotate2d(${expr});`);
    }

    // 4. Domain Symmetry / Mirror (opSymX, opSymY, opSymZ)
    const dom = node.domain || {};
    if (dom.symX || dom.symY || dom.symZ) {
      if (dom.symX) lines.push(`    ${pVar}.x = abs(${pVar}.x) - ${fmt(dom.symOffset?.x || 0)};`);
      if (dom.symY) lines.push(`    ${pVar}.y = abs(${pVar}.y) - ${fmt(dom.symOffset?.y || 0)};`);
      if (dom.symZ) lines.push(`    ${pVar}.z = abs(${pVar}.z) - ${fmt(dom.symOffset?.z || 0)};`);
    }

    // 5. Domain Subdivision / Repetition (Infinite, Finite, Polar)
    let hasIndexVars = false;
    const idxX = `indexx_${n}`;
    const idxY = `indexy_${n}`;
    const idxZ = `indexz_${n}`;

    if (dom.repMode === 'infinite') {
      hasIndexVars = true;
      const msx = Math.max(0.1, Number(dom.ms?.x) || 10.0);
      const msy = Math.max(0.1, Number(dom.ms?.y) || 10.0);
      const msz = Math.max(0.1, Number(dom.ms?.z) || 5.0);

      lines.push(`    // Subdivisión de Dominio Infinita + Índices Espaciales`);
      lines.push(`    float ${idxX} = floor(${pVar}.x / ${fmt(msx)});`);
      lines.push(`    float ${idxY} = floor(${pVar}.y / ${fmt(msy)});`);
      lines.push(`    float ${idxZ} = floor(${pVar}.z / ${fmt(msz)});`);

      if (dom.repAxes?.x !== false) lines.push(`    ${pVar}.x = mod(${pVar}.x, ${fmt(msx)}) - ${fmt(msx)} / 2.0;`);
      if (dom.repAxes?.y !== false) lines.push(`    ${pVar}.y = mod(${pVar}.y, ${fmt(msy)}) - ${fmt(msy)} / 2.0;`);
      if (dom.repAxes?.z !== false) lines.push(`    ${pVar}.z = mod(${pVar}.z, ${fmt(msz)}) - ${fmt(msz)} / 2.0;`);

      if (dom.indexWaveEnabled) {
        const tAxis = dom.indexWaveTargetAxis || 'x';
        const sAxis = dom.indexWaveSourceAxis || 'z';
        const sIdx = sAxis === 'x' ? idxX : (sAxis === 'y' ? idxY : idxZ);
        lines.push(`    ${pVar}.${tAxis} += sin(${sIdx} * ${fmt(dom.indexWaveFreq)} + time * ${fmt(dom.indexWaveSpeed)}) * ${fmt(dom.indexWaveAmp)};`);
      }
    } else if (dom.repMode === 'finite') {
      const sx = Math.max(0.1, Number(dom.limPeriod?.x) || 3.0);
      const sy = Math.max(0.1, Number(dom.limPeriod?.y) || 3.0);
      const sz = Math.max(0.1, Number(dom.limPeriod?.z) || 3.0);
      const lmin = `vec3(${fmt(dom.limMin?.x || 0)}, ${fmt(dom.limMin?.y || 0)}, ${fmt(dom.limMin?.z || 0)})`;
      const lmax = `vec3(${fmt(dom.limMax?.x || 0)}, ${fmt(dom.limMax?.y || 0)}, ${fmt(dom.limMax?.z || 0)})`;
      lines.push(`    // Subdivisión de Dominio Finita (opRepLim)`);
      lines.push(`    vec3 s_${n} = vec3(${fmt(sx)}, ${fmt(sy)}, ${fmt(sz)});`);
      lines.push(`    ${pVar} = ${pVar} - s_${n} * clamp(round3(${pVar} / s_${n}), -${lmin}, ${lmax});`);
    } else if (dom.repMode === 'polar') {
      const count = Math.max(1.0, Number(dom.polarCount) || 6.0);
      const plane = dom.polarPlane || 'xz';
      const rOff = Number(dom.polarRadiusOffset) || 0.0;
      lines.push(`    // Subdivisión Polar de Dominio (opRepPolar)`);
      lines.push(`    ${pVar}.${plane} = opRepPolar(${pVar}.${plane}, ${fmt(count)});`);
      if (rOff !== 0) {
        const firstAxis = plane[0];
        lines.push(`    ${pVar}.${firstAxis} -= ${fmt(rOff)};`);
      }
    }

    // 6. Space Deformations: Twist (opTwist) & Cheap Bend (opBend)
    const mod = node.modifiers || {};
    if (mod.twistEnabled) {
      const k = Number(mod.twistAmount) || 1.0;
      const ax = mod.twistAxis || 'y';
      if (ax === 'y') {
        lines.push(`    ${pVar}.xz *= rotate2d(${pVar}.y * ${fmt(k)});`);
      } else if (ax === 'x') {
        lines.push(`    ${pVar}.yz *= rotate2d(${pVar}.x * ${fmt(k)});`);
      } else {
        lines.push(`    ${pVar}.xy *= rotate2d(${pVar}.z * ${fmt(k)});`);
      }
    }

    if (mod.bendEnabled) {
      const k = Number(mod.bendAmount) || 0.5;
      const ax = mod.bendAxis || 'x';
      if (ax === 'x') {
        lines.push(`    ${pVar}.xy *= rotate2d(${pVar}.x * ${fmt(k)});`);
      } else if (ax === 'y') {
        lines.push(`    ${pVar}.yz *= rotate2d(${pVar}.y * ${fmt(k)});`);
      } else {
        lines.push(`    ${pVar}.xz *= rotate2d(${pVar}.z * ${fmt(k)});`);
      }
    }

    // 7. Elongation (opElongate)
    let elongateCorrection = '';
    if (mod.elongateEnabled) {
      const hx = Math.max(0, Number(mod.elongate?.x) || 0);
      const hy = Math.max(0, Number(mod.elongate?.y) || 0);
      const hz = Math.max(0, Number(mod.elongate?.z) || 0);
      lines.push(`    // Elongación Exacta (opElongate)`);
      lines.push(`    vec3 q_el_${n} = abs(${pVar}) - vec3(${fmt(hx)}, ${fmt(hy)}, ${fmt(hz)});`);
      lines.push(`    ${pVar} = max(q_el_${n}, 0.0);`);
      elongateCorrection = ` + min(max(q_el_${n}.x, max(q_el_${n}.y, q_el_${n}.z)), 0.0)`;
    }

    // 8. Uniform Scale (opScale: s * primitive(p/s))
    const scale = Math.max(0.05, Number(node.scale) || 1.0);
    if (scale !== 1.0) {
      lines.push(`    ${pVar} /= ${fmt(scale)};`);
    }

    // 9. Optional Dynamic Size Modulation (e.g. spsize = 1.5 + sin(indexz*10. + time)*0.6)
    // Only primitives that declare an Arg.size(...) argument support it.
    let sizeExpr = null;
    if (node.sizeModEnabled && prim.sizeable) {
      const baseSize = prim.sizeBase(node.params);
      const ax = node.sizeModAxis || 'z';
      const idxRef = hasIndexVars
        ? (ax === 'x' ? idxX : (ax === 'y' ? idxY : idxZ))
        : `${pVar}.${ax}`;
      const sizeVar = `spsize_${n}`;
      lines.push(`    float ${sizeVar} = ${fmt(baseSize)} + sin(${idxRef} * ${fmt(node.sizeModFreq)} + time * ${fmt(node.sizeModSpeed)}) * ${fmt(node.sizeModAmp)};`);
      sizeExpr = sizeVar;
    }

    // 10. Evaluate Primitive SDF
    const callExpr = prim.call(pVar, node.params, sizeExpr);
    if (scale !== 1.0) {
      lines.push(`    float ${dVar} = (${callExpr}${elongateCorrection}) * ${fmt(scale)};`);
    } else {
      lines.push(`    float ${dVar} = ${callExpr}${elongateCorrection};`);
    }

    // 11. Distance Metric Alterations: Rounding (opRound), Onioning (opOnion), Sine Displacement (opDisplace)
    if (mod.roundEnabled && Number(mod.roundRad) !== 0) {
      lines.push(`    ${dVar} -= ${fmt(mod.roundRad)}; // opRound`);
    }

    if (mod.onionEnabled) {
      const layers = Math.max(1, Math.min(5, parseInt(mod.onionLayers) || 1));
      let th = Math.max(0.005, Number(mod.onionThickness) || 0.1);
      for (let l = 0; l < layers; l++) {
        lines.push(`    ${dVar} = abs(${dVar}) - ${fmt(th)}; // opOnion capa ${l + 1}`);
        th *= 0.5;
      }
    }

    if (mod.displaceEnabled) {
      const freq = Number(mod.displaceFreq) || 5.0;
      const amp = Number(mod.displaceAmp) || 0.08;
      const spd = Number(mod.displaceSpeed) || 0.0;
      const tTerm = spd !== 0 ? ` + time * ${fmt(spd)}` : '';
      lines.push(`    ${dVar} += sin(${fmt(freq)} * ${pVar}.x${tTerm}) * sin(${fmt(freq)} * ${pVar}.y${tTerm}) * sin(${fmt(freq)} * ${pVar}.z${tTerm}) * ${fmt(amp)};`);
    }

    // 12. Node Color Expression
    const cc = node.colorConfig || {};
    const c1 = hexToVec3(cc.color1 || '#ff3366');
    const c2 = hexToVec3(cc.color2 || '#00ffff');

    if (node.type === 'mesh' && coloredMeshIds && coloredMeshIds.has(node.meshId)) {
      lines.push(`    vec3 ${colVar} = meshCol_${node.meshId}; // colores del archivo`);
    } else if (cc.mode === 'indexWave') {
      const ax = cc.waveIndexAxis || 'x';
      const idxRef = hasIndexVars
        ? (ax === 'x' ? idxX : (ax === 'y' ? idxY : idxZ))
        : `floor(${pVar}.${ax})`;
      lines.push(`    vec3 ${colVar} = mix(${c1}, ${c2}, sin(${idxRef} * ${fmt(cc.waveFreq)} + time * ${fmt(cc.waveSpeed)}) * 0.5 + 0.5);`);
    } else if (cc.mode === 'normalGrad') {
      lines.push(`    vec3 ${colVar} = mix(${c1}, ${c2}, clamp(${pVar}.y * 0.5 + 0.5, 0.0, 1.0));`);
    } else if (cc.mode === 'distanceMix') {
      lines.push(`    vec3 ${colVar} = mix(${c1}, ${c2}, clamp(${dVar}, 0.0, 1.0));`);
    } else {
      lines.push(`    vec3 ${colVar} = ${c1};`);
    }

    return {
      lines,
      dVar,
      colVar,
      node
    };
  }

  /**
   * scene -> código GLSL ES 3.00 completo.
   * options.meshes: { [meshId]: info } para los nodos de tipo 'mesh' (ver generateMeshFunction).
   * Se pasa como parámetro para que el generador siga siendo puro (sin leer SDFMeshStore).
   */
  function generateMasterShader(scene, options = {}) {
    const g = scene.globals;
    const meshInfos = options.meshes || {};
    // Un nodo malla con id inválido se descarta (el id termina en un identificador GLSL).
    const enabledNodes = scene.nodes.filter(n => n.enabled && (n.type !== 'mesh' || isValidMeshId(n.meshId)));

    // Determine which helpers and primitives are used.
    // usedHelpers = helpers that must be emitted BEFORE the primitives (primitive deps + domain ops).
    const usedHelpers = new Set();
    const usedPrimitives = new Set(['sphere', 'box']); // Always include sphere & sdBox from base shader

    enabledNodes.forEach(node => {
      usedPrimitives.add(node.type);
      const prim = PRIMITIVES[node.type];
      if (prim && prim.dependencies) {
        prim.dependencies.forEach(dep => usedHelpers.add(dep));
      }
      if (node.operation === 'xor') usedHelpers.add('opXor');
      if (node.domain?.repMode === 'finite') usedHelpers.add('sdRound3');
      if (node.domain?.repMode === 'polar') usedHelpers.add('opRepPolar');
    });
    if (g.globalDomain?.repMode === 'polar') usedHelpers.add('opRepPolar');
    if (g.globalDomain?.repMode === 'finite') usedHelpers.add('sdRound3');

    // Assemble primitive & helper definitions block
    const funcBlocks = [];

    // Helpers needed before primitives (resolved with their own dependencies)
    for (const usedPrimitive of usedPrimitives) {
      PRIMITIVES[usedPrimitive]?.dependencies.forEach(dep => usedHelpers.add(dep));
    }
    const preHelpers = resolveHelpers([...usedHelpers]);
    preHelpers.forEach(h => funcBlocks.push(GLSL_HELPERS[h]));

    // Primitives
    usedPrimitives.forEach(pKey => {
      if (PRIMITIVES[pKey]) {
        funcBlocks.push(PRIMITIVES[pKey].glsl);
      }
    });

    // Imported meshes (one function + optional sampler3D uniform per referenced mesh)
    // options.meshMode: 'grid' (editor: textura 3D, o la red si la malla tiene view 'neural')
    //                 | 'export' (GLSL completo, sin texturas: red neuronal si hay, si no triángulos)
    const meshMode = options.meshMode === 'export' || options.meshMode === 'triangles' ? 'export' : 'grid';
    const meshUniforms = [];
    const usedMeshIds = [...new Set(enabledNodes.filter(n => n.type === 'mesh').map(n => n.meshId))];
    const meshReps = usedMeshIds.map(id => meshRepresentation(meshInfos[id], meshMode));
    const triIds = usedMeshIds.filter((id, i) => meshReps[i] === 'triangles');
    if (triIds.some(id => !usesClusters(meshInfos[id]))) funcBlocks.push(MESH_TRI_HELPER);
    if (meshReps.includes('exact') || triIds.some(id => usesClusters(meshInfos[id]))) funcBlocks.push(MESH_EXACT_HELPER);
    // Red, triángulos o exacta: normal() en bucle para que de() aparezca una sola vez (compila mucho más rápido)
    const triangleMeshes = meshReps.includes('triangles') || meshReps.includes('neural') || meshReps.includes('exact');
    // Sombreado suave (plano congelado en normal()): vista exacta o clusters, y la malla en UN solo
    // nodo (lo anotado es uno por malla; con dos nodos se pisarían). Si no, normal plana como antes.
    const smoothCosById = {};
    const coloredMeshIds = new Set();
    usedMeshIds.forEach((id, i) => {
      const info = meshInfos[id];
      const shading = info && info.shading;
      const exactRep = meshReps[i] === 'exact' || (meshReps[i] === 'triangles' && usesClusters(info));
      const nodesUsing = enabledNodes.filter(n => n.type === 'mesh' && n.meshId === id).length;
      if (exactRep && nodesUsing === 1 && shading in SMOOTH_COS) smoothCosById[id] = SMOOTH_COS[shading];
      // Colores del archivo: mismas condiciones (lo anotado también es uno por malla) y datos con color
      const hasColorData = meshReps[i] === 'exact' ? !!(info.exact && info.exact.hasColors) : !!(info && info.clusterMesh && info.clusterMesh.vertexColors);
      if (exactRep && nodesUsing === 1 && info.colorMode === 'file' && hasColorData) coloredMeshIds.add(id);
    });
    // Las mallas con color también usan el bucle de normal() con anotación (vuelta 0) y su helper
    const smoothMeshes = Object.keys(smoothCosById).length > 0 || coloredMeshIds.size > 0;
    if (smoothMeshes) funcBlocks.push(MESH_SMOOTH_HELPER);
    if (meshMode !== 'export' && [...coloredMeshIds].some(id => meshInfos[id].texture && meshInfos[id].exact && meshInfos[id].exact.uvBase)) {
      funcBlocks.push('// Tamaño de un píxel en el mundo en el punto que se sombrea (lo anota march(); mipmap de las texturas)\nfloat meshPix = 0.0;');
    }
    usedMeshIds.forEach(meshId => {
      const smoothCos = meshId in smoothCosById ? smoothCosById[meshId] : null;
      const { uniform, glsl } = generateMeshFunction(meshId, meshInfos[meshId], meshMode, smoothCos, coloredMeshIds.has(meshId));
      if (uniform) meshUniforms.push(uniform);
      funcBlocks.push(glsl);
    });
    const meshUniformBlock = meshUniforms.length ? '\n' + meshUniforms.join('\n') : '';
    // Mallas con textura: march() anota el tamaño de un píxel en el punto de impacto (para el mipmap)
    const texturedMeshes = meshUniforms.some(u => u.includes('uMeshTex_'));

    // Standard combination & rotation functions from user's base template (always emitted,
    // unless a primitive already pulled them in above)
    resolveHelpers(CORE_HELPERS)
      .filter(h => !preHelpers.includes(h))
      .forEach(h => funcBlocks.push(GLSL_HELPERS[h]));

    // Build de(vec3 p) body
    const deLines = [];

    // Optional Global Domain Transformation
    const gd = g.globalDomain || {};
    if (gd.rotateWithTime) {
      deLines.push(`    // Rotación Global del Dominio`);
      if (gd.rotSpeedXZ) deLines.push(`    p.xz *= rotate2d(time * ${fmt(gd.rotSpeedXZ)});`);
      if (gd.rotSpeedXY) deLines.push(`    p.xy *= rotate2d(time * ${fmt(gd.rotSpeedXY)});`);
    }
    if (gd.symX) deLines.push(`    p.x = abs(p.x);`);
    if (gd.symY) deLines.push(`    p.y = abs(p.y);`);
    if (gd.symZ) deLines.push(`    p.z = abs(p.z);`);

    if (gd.repMode === 'infinite') {
      const gmsx = Math.max(0.5, Number(gd.ms?.x) || 12.0);
      const gmsy = Math.max(0.5, Number(gd.ms?.y) || 12.0);
      const gmsz = Math.max(0.5, Number(gd.ms?.z) || 12.0);
      deLines.push(`    // Repetición Espacial Global del Dominio`);
      if (gd.repAxes?.x) deLines.push(`    p.x = mod(p.x + ${fmt(gmsx * 0.5)}, ${fmt(gmsx)}) - ${fmt(gmsx * 0.5)};`);
      if (gd.repAxes?.y) deLines.push(`    p.y = mod(p.y + ${fmt(gmsy * 0.5)}, ${fmt(gmsy)}) - ${fmt(gmsy * 0.5)};`);
      if (gd.repAxes?.z) deLines.push(`    p.z = mod(p.z + ${fmt(gmsz * 0.5)}, ${fmt(gmsz)}) - ${fmt(gmsz * 0.5)};`);
    } else if (gd.repMode === 'polar') {
      deLines.push(`    // Repetición Polar Global del Dominio`);
      deLines.push(`    p.xz = opRepPolar(p.xz, ${fmt(gd.polarCount || 6.0)});`);
    }

    if (enabledNodes.length === 0) {
      deLines.push(`    float d = 100.0;`);
      deLines.push(`    objcol = vec3(0.2);`);
    } else {
      enabledNodes.forEach((node, idx) => {
        const compiled = generateNodeCode(node, idx, meshInfos, meshMode, coloredMeshIds);
        deLines.push(...compiled.lines);

        const dVar = compiled.dVar;
        const colVar = compiled.colVar;
        const k = fmt(Math.max(0.001, Number(node.smoothK) || 0.25));
        const blendStyle = node.colorConfig?.blendStyle || 'auto';

        if (idx === 0) {
          deLines.push(`    float d = ${dVar};`);
          deLines.push(`    objcol = ${colVar};`);
        } else {
          const op = node.operation || 'smoothUnion';
          const prevD = `d_prev_${idx}`;
          deLines.push(`    float ${prevD} = d;`);

          if (op === 'union') {
            deLines.push(`    d = min(d, ${dVar});`);
            if (blendStyle === 'auto') {
              deLines.push(`    objcol = (${dVar} < ${prevD}) ? ${colVar} : objcol;`);
            }
          } else if (op === 'subtraction') {
            if (node.swapOrder) {
              deLines.push(`    d = max(-${prevD}, ${dVar});`);
            } else {
              deLines.push(`    d = max(${prevD}, -${dVar});`);
            }
            if (blendStyle === 'auto') {
              deLines.push(`    objcol = (abs(${dVar}) < abs(${prevD})) ? ${colVar} : objcol;`);
            }
          } else if (op === 'intersection') {
            deLines.push(`    d = max(d, ${dVar});`);
            if (blendStyle === 'auto') {
              deLines.push(`    objcol = (${dVar} > ${prevD}) ? ${colVar} : objcol;`);
            }
          } else if (op === 'xor') {
            deLines.push(`    d = opXor(d, ${dVar});`);
            if (blendStyle === 'auto') {
              deLines.push(`    objcol = (${dVar} < ${prevD}) ? ${colVar} : objcol;`);
            }
          } else if (op === 'smoothUnion') {
            deLines.push(`    float h_${idx} = clamp(0.5 + 0.5 * (${prevD} - ${dVar}) / (${k} * 4.0), 0.0, 1.0);`);
            deLines.push(`    d = opSmoothUnion(d, ${dVar}, ${k});`);
            if (blendStyle === 'auto') {
              deLines.push(`    objcol = mix(objcol, ${colVar}, h_${idx});`);
            }
          } else if (op === 'smoothSubtraction') {
            if (node.swapOrder) {
              deLines.push(`    d = opSmoothSubtraction(${prevD}, ${dVar}, ${k});`);
            } else {
              deLines.push(`    d = opSmoothSubtraction(${dVar}, ${prevD}, ${k});`);
            }
            if (blendStyle === 'auto') {
              deLines.push(`    float h_${idx} = clamp(0.5 - 0.5 * (${prevD} + ${dVar}) / (${k} * 4.0), 0.0, 1.0);`);
              deLines.push(`    objcol = mix(objcol, ${colVar}, h_${idx});`);
            }
          } else if (op === 'smoothIntersection') {
            deLines.push(`    d = opSmoothIntersection(d, ${dVar}, ${k});`);
            if (blendStyle === 'auto') {
              deLines.push(`    float h_${idx} = clamp(0.5 - 0.5 * (${prevD} - ${dVar}) / (${k} * 4.0), 0.0, 1.0);`);
              deLines.push(`    objcol = mix(objcol, ${colVar}, h_${idx});`);
            }
          }

          if (blendStyle === 'rawDistanceMix') {
            deLines.push(`    objcol = mix(objcol, vec3(1.0, 0.0, 0.0), ${dVar});`);
            deLines.push(`    objcol = ${colVar};`);
          } else if (blendStyle === 'override') {
            deLines.push(`    objcol = ${colVar};`);
          }
        }
        deLines.push(``);
      });
    }

    // Escena de solo mallas con distancia exacta: el paso completo (1.0) es seguro y el factor
    // del usuario solo agregaría pasos (y huecos en la silueta cuando se acaban: medido en chef_hat,
    // 5 huecos con 0.6 y ninguno con 1.0, con 40 % menos pasos).
    const userStep = Number(g.stepFactor) || 1.0;
    const exactMeshScene = userStep < 1.0 && isExactMeshScene(enabledNodes, meshInfos, meshMode, gd);
    const stepFactor = exactMeshScene ? 1.0 : userStep;
    if (exactMeshScene) deLines.push(`    // Factor de paso 1.0 (no ${fmt(userStep)}): la escena es solo mallas con distancia exacta`);
    const returnExpr = stepFactor === 1.0 ? `d` : `d * ${fmt(stepFactor)}`;
    deLines.push(`    return ${returnExpr};`);

    // Lighting & Background configuration
    const lx = fmt(g.lightDir?.x ?? 1.5);
    const ly = fmt(g.lightDir?.y ?? 1.0);
    const lz = fmt(g.lightDir?.z ?? -1.0);
    const amb = fmt(g.ambient ?? 0.1);
    const specPow = fmt(g.specPower ?? 20.0);
    const specInt = fmt(g.specIntensity ?? 0.7);
    const srgb = !!g.srgbOutput; // iluminación en lineal y salida sRGB (por defecto no: shader idéntico al de antes)
    const bgCol = hexToVec3(g.bgColor || '#000000');

    let bgBranch = `        col = ${bgCol};`;
    if (g.bgStyle === 'scanlines') {
      bgBranch = `        col = mod(gl_FragCoord.y, 10.0) * ${bgCol} * 0.15;`;
    } else if (g.bgStyle === 'gradient') {
      bgBranch = `        col = mix(${bgCol}, ${bgCol} * 2.5 + vec3(0.05, 0.08, 0.14), gl_FragCoord.y / resolution.y);`;
    }

    // Camera setup in main(void)
    const cam = g.camera || { pos: { x: 0, y: 0, z: -10 }, yaw: 0, pitch: 0, fov: 1.0 };
    const camPosStr = `vec3(${fmt(cam.pos.x)}, ${fmt(cam.pos.y)}, ${fmt(cam.pos.z)})`;
    const yaw = Number(cam.yaw) || 0;
    const pitch = Number(cam.pitch) || 0;
    // options.cameraUniforms (solo la vista del editor): la cámara va en uniforms (uCamPos, uCamRot =
    // (yaw, pitch), uCamFov) y moverla no recompila. El código que se muestra, copia y exporta la lleva
    // como literales, así se puede pegar en otros editores.
    const camUniforms = !!options.cameraUniforms;
    const fov = camUniforms ? 'uCamFov' : fmt(Number(cam.fov) || 1.0);

    const camRotLines = [];
    if (Math.abs(pitch) > 0.0001) {
      camRotLines.push(`    dir.yz *= rotate2d(${fmt(pitch)});`);
    }
    if (Math.abs(yaw) > 0.0001) {
      camRotLines.push(`    dir.xz *= rotate2d(${fmt(yaw)});`);
    }
    const camRotBlock = camUniforms
      ? '\n    dir.yz *= rotate2d(uCamRot.y);\n    dir.xz *= rotate2d(uCamRot.x);'
      : camRotLines.length > 0 ? '\n' + camRotLines.join('\n') : '';

    // GLSL ES 3.00 solo si hace falta (sampler3D/texelFetch de una malla lista). Si no, GLSL ES 1.00
    // como siempre: así el código pegado en editores WebGL1 (que anteponen su propio encabezado) sigue andando.
    const glsl300 = meshUniforms.length > 0;
    const header = glsl300
      ? `#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;`
      : triangleMeshes
        // Mallas en GLSL ES 1.00 (triángulos, red): distancias exactas necesitan highp si existe
        ? `#ifdef GL_ES
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
precision highp int;
#else
precision mediump float;
#endif
#endif`
        : `#ifdef GL_ES
precision mediump float;
#endif`;
    const fragOut = glsl300 ? 'fragColor' : 'gl_FragColor';

    // "GLSL completo": sin las funciones y uniforms de la plantilla que la escena no usa (sin pérdida).
    // En el editor se emiten siempre, para que "Editar Manual" las tenga a mano.
    if (meshMode === 'export') {
      const FUNCS = '\u0000FUNCS\u0000';
      return pruneUnusedGLSL(buildShader(FUNCS), funcBlocks, FUNCS);
    }
    return buildShader(funcBlocks.join('\n\n'));

    function buildShader(funcsText) {
    return `${header}

uniform float time;
uniform vec2 resolution;
uniform sampler2D backbuffer;${meshUniformBlock}${glsl300 ? '\nout vec4 fragColor;' : ''}

// ============================================================================
// IQ-SDF SUPREME ENGINE - SHADER MAESTRO
// Basado en: https://iquilezles.org/articles/distfunctions/
// ============================================================================

// VARIABLES GLOBALES
float det = ${fmt(g.det || 0.001)};
float maxdist = ${fmt(g.maxdist || 100.0)};
const int maxsteps = ${Math.max(10, Math.min(500, parseInt(g.maxsteps) || 100))};

vec3 objcol = vec3(0.0);${camUniforms ? `

// Cámara del editor (uniforms: moverla no recompila el shader)
uniform vec3 uCamPos;
uniform vec2 uCamRot; // (yaw, pitch)
uniform float uCamFov;` : ''}

// FUNCIONES DE DISTANCIA PRIMITIVAS Y OPERADORES IQ
${funcsText}

// FUNCION DE ESTIMACION DE DISTANCIA
float de(vec3 p) 
{
${deLines.join('\n')}
}

// FUNCION NORMAL
${smoothMeshes ? NORMAL_LOOP_SMOOTH : triangleMeshes ? NORMAL_LOOP : `vec3 normal(vec3 p) 
{   
    vec2 d = vec2(0.0, det);
    return normalize(vec3(de(p + d.yxx), de(p + d.xyx), de(p + d.xxy)) - de(p));
}`}

// FUNCION SHADE
vec3 shade(vec3 p, vec3 dir) {
    vec3 lightdir = normalize(vec3(${lx}, ${ly}, ${lz})); 
${coloredMeshIds.size ? `    vec3 n = normal(p); // primero: anota el color de las mallas con colores del archivo
    vec3 col = ${srgb ? 'pow(objcol, vec3(2.2)); // color elegido (sRGB) -> lineal' : 'objcol;'}` : `    vec3 col = ${srgb ? 'pow(objcol, vec3(2.2)); // color elegido (sRGB) -> lineal' : 'objcol;'}
    vec3 n = normal(p);`}
    float diff = max(0.0, dot(lightdir, n));
    vec3 refl = reflect(dir, n);
    float spec = pow(max(0.0, dot(lightdir, refl)), ${specPow});
    float amb = ${amb};
    ${srgb ? `vec3 lit = col*(amb + diff) + spec * ${specInt};
    return pow(max(lit, 0.0), vec3(1.0 / 2.2)); // lineal -> sRGB, como muestra Blender` : `return col*(amb + diff) + spec * ${specInt};`}
}

// FUNCION DE RAYMARCHING
vec3 march(vec3 from, vec3 dir) 
{
    float d, td=0.0;
    vec3 p, col;

    for (int i=0; i<maxsteps; i++) 
    {
        p = from + td * dir;
        d = de(p);
        if (d < det || td > maxdist) break;
        td += d;
    }

    if (d < det)
    {
        p -= dir * det;${texturedMeshes ? `
        meshPix = td / (resolution.y * ${fov});` : ''}
        col = shade(p, dir);
    }
    else
    {
${bgBranch}
    }
    return col;    
}

// MAIN
void main(void)
{
    vec2 uv = gl_FragCoord.xy/resolution.xy - 0.5; 
    uv.x *= resolution.x / resolution.y; 
    vec3 from = ${camUniforms ? 'uCamPos' : camPosStr};
    vec3 dir = normalize(vec3(uv, ${fov}));${camRotBlock}
    vec3 col = march(from, dir);
    ${fragOut} = vec4(col, 1.0);
}`;
    }
  }

  // ¿La distancia de la escena nunca pasa de la real? Así el raymarching puede dar el paso completo.
  // Sí, si todos los nodos son mallas con distancia exacta (vista exacta o triángulos; la grilla
  // interpola y la red es aproximada) y nada deforma el espacio de forma no isométrica: twist, bend,
  // displace, tamaño modulado, ondas por índice, repeticiones y simetrías quedan afuera (una pieza
  // que pasa del borde de la celda o del plano espejo devuelve una distancia de más). Uniones,
  // restas, smooth, round, onion, elongate, escala y rotaciones no alargan la distancia.
  function isExactMeshScene(nodes, meshInfos, meshMode, gd) {
    const folds = d => d.symX || d.symY || d.symZ || (d.repMode && d.repMode !== 'none');
    if (!nodes.length || folds(gd)) return false;
    return nodes.every(node => {
      if (node.type !== 'mesh') return false;
      const rep = meshRepresentation(meshInfos[node.meshId], meshMode);
      if (rep !== 'exact' && rep !== 'triangles') return false;
      const mod = node.modifiers || {}, dom = node.domain || {};
      return !mod.twistEnabled && !mod.bendEnabled && !mod.displaceEnabled && !node.sizeModEnabled &&
        !dom.indexWaveEnabled && !folds(dom);
    });
  }

  // Quita (sin cambiar el resultado) los bloques de funciones que nadie llama y los uniforms que
  // nadie lee. 'code' tiene 'marker' donde van los bloques; un bloque se queda si alguna de sus
  // funciones aparece fuera de él (en el resto del shader o en otro bloque que se queda). Se repite
  // hasta que no cambia, porque quitar un bloque puede dejar sin uso a otro (opSmoothSubtraction
  // llama a opSmoothUnion). Control equivalente sobre cualquier .frag: tools/glsl-dead-code.js.
  function pruneUnusedGLSL(code, blocks, marker) {
    // Definiciones de función: empiezan en la columna 0 ('return f(' adentro de un cuerpo no cuenta)
    const defined = b => [...b.matchAll(/^(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+)\s*\(/gm)]
      .filter(m => !/^(?:return|else)$/.test(m[1])).map(m => m[2]);
    const uses = (text, name) => new RegExp(`\\b${name}\\b`).test(text);
    let kept = blocks.slice();
    for (let changed = true; changed;) {
      changed = false;
      for (const b of kept) {
        const names = defined(b);
        if (!names.length) continue;
        const outside = code + '\n' + kept.filter(o => o !== b).join('\n');
        if (!names.some(n => uses(outside, n))) {
          kept = kept.filter(o => o !== b);
          changed = true;
        }
      }
    }
    let out = code.replace(marker, kept.join('\n\n'));
    // Uniforms sin leer (p. ej. backbuffer): la declaración sola no aporta nada
    out = out.replace(/^uniform\s+(?:\w+\s+)?\w+\s+(\w+);\n/gm, (line, name) =>
      uses(out.replace(line, ''), name) ? line : '');
    return out;
  }

  // Preset scenes showcasing the user's base shader + IQ's 3D SDF capabilities
  function getPresets() {
    return {
      base_user: {
        name: '1. Tu Shader Base Original (Esferas Repetidas + Máscara)',
        globals: {
          det: 0.001,
          maxdist: 100.0,
          maxsteps: 100,
          stepFactor: 0.6,
          lightDir: { x: 1.5, y: 1.0, z: -1.0 },
          ambient: 0.1,
          specPower: 20.0,
          specIntensity: 0.7,
          bgColor: '#000000',
          bgStyle: 'solid',
          camera: { pos: { x: 0.0, y: 0.0, z: -10.0 }, yaw: 0.0, pitch: 0.0, fov: 1.0 },
          globalDomain: { rotateWithTime: false, rotSpeedXZ: 0.2, rotSpeedXY: 0.2, symX: false, symY: false, symZ: false, repMode: 'none', ms: { x: 12, y: 12, z: 12 }, repAxes: { x: true, y: true, z: true }, polarCount: 6 }
        },
        nodes: [
          createNode('sphere', {
            id: 'geo1_mask',
            name: 'Máscara Esfera (geo1)',
            params: { rad: 1.0 },
            position: { x: 0.0, y: 0.0, z: -10.5 },
            operation: 'union',
            colorConfig: { mode: 'solid', color1: '#ff0000', color2: '#00ffff', blendStyle: 'auto' }
          }),
          createNode('sphere', {
            id: 'geo2_rep',
            name: 'Esferas Repetidas (geo2)',
            params: { rad: 1.0 },
            position: { x: 0.0, y: 0.0, z: 0.0 },
            linearVel: { x: 1.0, y: 1.0, z: 10.0 },
            operation: 'smoothSubtraction',
            smoothK: 3.3,
            swapOrder: true,
            domain: {
              symX: false, symY: false, symZ: false, symOffset: { x: 0, y: 0, z: 0 },
              repMode: 'infinite',
              repAxes: { x: true, y: true, z: true },
              ms: { x: 10.0, y: 10.0, z: 5.0 },
              indexWaveEnabled: false,
              indexWaveTargetAxis: 'x',
              indexWaveSourceAxis: 'z',
              indexWaveFreq: 1.0,
              indexWaveSpeed: 1.0,
              indexWaveAmp: 1.0
            },
            colorConfig: {
              mode: 'indexWave',
              color1: '#ff0000',
              color2: '#00ffff',
              waveIndexAxis: 'x',
              waveFreq: 1.0,
              waveSpeed: 2.0,
              blendStyle: 'rawDistanceMix'
            }
          })
        ]
      },

      iq_showcase: {
        name: '2. Laboratorio Supremo IQ (CSG + Polar + Smooth Blend)',
        globals: {
          det: 0.001,
          maxdist: 100.0,
          maxsteps: 120,
          stepFactor: 0.85,
          lightDir: { x: 1.5, y: 1.4, z: -1.2 },
          ambient: 0.15,
          specPower: 28.0,
          specIntensity: 0.75,
          bgColor: '#070b14',
          bgStyle: 'gradient',
          camera: { pos: { x: 0.0, y: 1.4, z: -7.5 }, yaw: 0.0, pitch: 0.15, fov: 1.0 },
          globalDomain: { rotateWithTime: false, rotSpeedXZ: 0.15, rotSpeedXY: 0.0, symX: false, symY: false, symZ: false, repMode: 'none', ms: { x: 12, y: 12, z: 12 }, repAxes: { x: true, y: true, z: true }, polarCount: 6 }
        },
        nodes: [
          createNode('roundBox', {
            name: 'Núcleo Caja Redondeada',
            params: { bx: 1.25, by: 1.25, bz: 1.25, r: 0.28 },
            rotSpeed: { x: 0.0, y: 0.35, z: 0.0 },
            operation: 'union',
            colorConfig: { mode: 'solid', color1: '#ff2a6d', color2: '#05d9e8', blendStyle: 'auto' }
          }),
          createNode('sphere', {
            name: 'Cavidad Esférica (Sustracción)',
            params: { rad: 1.62 },
            operation: 'smoothSubtraction',
            smoothK: 0.12,
            colorConfig: { mode: 'solid', color1: '#ffbe0b', color2: '#fb5607', blendStyle: 'auto' }
          }),
          createNode('torus', {
            name: 'Anillo Toroidal Giratorio',
            params: { tx: 2.35, ty: 0.24 },
            rot: { x: 0.45, y: 0.0, z: 0.2 },
            rotSpeed: { x: 0.4, y: -0.5, z: 0.0 },
            operation: 'smoothUnion',
            smoothK: 0.28,
            colorConfig: { mode: 'solid', color1: '#05d9e8', color2: '#ffffff', blendStyle: 'auto' }
          }),
          createNode('octahedron', {
            name: 'Satélites Octaedros (Dominio Polar)',
            params: { s: 0.55 },
            rotSpeed: { x: 0.0, y: 0.6, z: 0.0 },
            operation: 'smoothUnion',
            smoothK: 0.22,
            domain: {
              symX: false, symY: false, symZ: false, symOffset: { x: 0, y: 0, z: 0 },
              repMode: 'polar',
              polarCount: 8.0,
              polarPlane: 'xz',
              polarRadiusOffset: 2.95
            },
            colorConfig: { mode: 'normalGrad', color1: '#7209b7', color2: '#4cc9f0', blendStyle: 'auto' }
          })
        ]
      },

      fractal_temple: {
        name: '3. Templo de Subdivisión Infinita y BoxFrames',
        globals: {
          det: 0.001,
          maxdist: 90.0,
          maxsteps: 110,
          stepFactor: 0.75,
          lightDir: { x: 1.2, y: 1.8, z: -1.0 },
          ambient: 0.14,
          specPower: 24.0,
          specIntensity: 0.65,
          bgColor: '#090414',
          bgStyle: 'gradient',
          camera: { pos: { x: 0.0, y: 0.5, z: -8.0 }, yaw: 0.0, pitch: 0.05, fov: 0.9 },
          globalDomain: { rotateWithTime: false, rotSpeedXZ: 0.1, rotSpeedXY: 0.0, symX: false, symY: false, symZ: false, repMode: 'none', ms: { x: 10, y: 10, z: 10 }, repAxes: { x: true, y: true, z: true }, polarCount: 6 }
        },
        nodes: [
          createNode('boxFrame', {
            name: 'Marcos Repetidos (BoxFrame)',
            params: { bx: 1.5, by: 1.5, bz: 1.5, e: 0.16 },
            linearVel: { x: 0.0, y: 0.0, z: 2.5 },
            operation: 'union',
            domain: {
              symX: false, symY: false, symZ: false, symOffset: { x: 0, y: 0, z: 0 },
              repMode: 'infinite',
              repAxes: { x: true, y: true, z: true },
              ms: { x: 6.5, y: 6.5, z: 6.5 },
              indexWaveEnabled: false
            },
            colorConfig: { mode: 'indexWave', color1: '#f72585', color2: '#4cc9f0', waveIndexAxis: 'z', waveFreq: 0.8, waveSpeed: 1.5, blendStyle: 'auto' }
          }),
          createNode('deathStar', {
            name: 'Estrella Central (DeathStar)',
            params: { ra: 1.6, rb: 1.15, d: 1.85 },
            position: { x: 0.0, y: 0.0, z: -2.0 },
            rotSpeed: { x: 0.25, y: 0.6, z: 0.15 },
            operation: 'smoothUnion',
            smoothK: 0.35,
            colorConfig: { mode: 'solid', color1: '#ffbe0b', color2: '#ffffff', blendStyle: 'auto' }
          })
        ]
      },

      organic_twist: {
        name: '4. Escultura Orgánica (Twist + Onion + RepLim)',
        globals: {
          det: 0.001,
          maxdist: 80.0,
          maxsteps: 120,
          stepFactor: 0.7,
          lightDir: { x: 1.5, y: 1.2, z: -1.4 },
          ambient: 0.16,
          specPower: 32.0,
          specIntensity: 0.85,
          bgColor: '#051014',
          bgStyle: 'gradient',
          camera: { pos: { x: 0.0, y: 0.8, z: -7.0 }, yaw: 0.0, pitch: 0.1, fov: 1.0 },
          globalDomain: { rotateWithTime: false, rotSpeedXZ: 0.2, rotSpeedXY: 0.0, symX: false, symY: false, symZ: false, repMode: 'none', ms: { x: 12, y: 12, z: 12 }, repAxes: { x: true, y: true, z: true }, polarCount: 6 }
        },
        nodes: [
          createNode('hexPrism', {
            name: 'Columna Hexagonal Retorcida (opTwist)',
            params: { hx: 1.1, hy: 1.8 },
            rot: { x: 1.5708, y: 0.0, z: 0.0 },
            rotSpeed: { x: 0.0, y: 0.4, z: 0.0 },
             modifiers: {
              elongateEnabled: false, elongate: { x: 0, y: 0, z: 0 },
              roundEnabled: true, roundRad: 0.08,
              onionEnabled: false, onionThickness: 0.08, onionLayers: 1,
              twistEnabled: true, twistAxis: 'y', twistAmount: 1.35,
              bendEnabled: false, bendAxis: 'x', bendAmount: 0.3,
              displaceEnabled: false, displaceFreq: 5.0, displaceAmp: 0.06, displaceSpeed: 1.0
            },
            colorConfig: { mode: 'normalGrad', color1: '#00f5d4', color2: '#7b2cbf', blendStyle: 'auto' }
          }),
          createNode('cutHollowSphere', {
            name: 'Cuenco Esférico Hueco (CutHollowSphere)',
            params: { r: 2.1, h: 0.25, t: 0.12 },
            position: { x: 0.0, y: -0.4, z: 0.0 },
            rotSpeed: { x: 0.25, y: -0.35, z: 0.0 },
            operation: 'smoothUnion',
            smoothK: 0.25,
            colorConfig: { mode: 'solid', color1: '#ff007f', color2: '#00f5d4', blendStyle: 'auto' }
          }),
          createNode('link', {
            name: 'Eslabones Finitos (opRepLim)',
            params: { le: 0.35, r1: 0.45, r2: 0.14 },
            position: { x: 0.0, y: 0.0, z: 0.0 },
            operation: 'smoothUnion',
            smoothK: 0.18,
            domain: {
              symX: false, symY: false, symZ: false, symOffset: { x: 0, y: 0, z: 0 },
              repMode: 'finite',
              limPeriod: { x: 2.6, y: 2.0, z: 2.6 },
              limMin: { x: 1, y: 0, z: 0 },
              limMax: { x: 1, y: 0, z: 0 }
            },
            colorConfig: { mode: 'solid', color1: '#fee440', color2: '#00bbf9', blendStyle: 'auto' }
          })
        ]
      }
    };
  }

  return {
    hexToVec3,
    generateMasterShader,
    getPresets,
    countMeshTriangles
  };
})();
