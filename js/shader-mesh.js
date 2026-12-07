// ============================================================================
// Mallas importadas en el shader: sdMesh_<id> en cada representación (grilla, vista exacta con BVH,
// "GLSL completo" en clusters / con simetría / con copias / winding number, red neuronal) y los
// helpers GLSL que usan. Sin DOM ni estado: recibe la info de cada malla (getMeshShaderInfos de app.js).
// Lo usa shader-generator.js (window.ShaderMesh): cargar antes que él.
// ============================================================================

window.ShaderMesh = (function () {
  const { fmt } = window.SDFLibrary;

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

  // fnName: la función a llamar (por defecto sdMesh_<id>; con la malla en varios nodos, la envoltura del nodo)
  function meshPrimitive(node, info, mode = 'grid', fnName = null) {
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
    const fn = fnName || `sdMesh_${node.meshId}`;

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
  // Lo mismo en GLSL ES 3.00 cuando la malla no entró en el tope de arrays (ARRAY_BUDGET)
  const LOOKUP_NOTE_300 = '// Tabla de datos: búsqueda binaria por i (la escena pasa el tope de arrays const que compila bien en Windows)';

  // --------------------------------------------------------------------------
  // GLSL ES 3.00 ("GLSL completo" para Shadertoy): las tablas van como arrays const empaquetados de a
  // 4 (vec4 / uvec4 / ivec4) y se leen por índice, sin árboles de if. Los números son los mismos
  // literales que en GLSL ES 1.00 (posiciones float32 exactas, etc.): misma distancia y mismo signo.
  // En Windows (ANGLE -> D3D11) los arrays const van a un buffer de constantes de 4096 ranuras de
  // 16 bytes: un array de 5000 escalares (una ranura por número) colgó la GPU, y empaquetados de a 4
  // (tools/array-bench.html, 2026-12-07) 1024 elementos compilan en 0,5 s, 3072 en 2 s y 4000 en
  // 3 s, y dibujan bien. Por eso nada va suelto y la escena entera tiene un tope: las mallas que no
  // entran usan los árboles de if (generateMasterShader decide).
  // --------------------------------------------------------------------------
  const ARRAY_BUDGET = 4000;
  const SWIZZLE = 'xyzw';

  // const <type> <name>[n] = <type>[](...), perLine elementos por línea
  function constArray(type, name, items, perLine = 1) {
    const lines = [];
    for (let i = 0; i < items.length; i += perLine) lines.push(items.slice(i, i + perLine).join(', '));
    return `const ${type} ${name}[${items.length}] = ${type}[](\n${lines.join(',\n')}\n);`;
  }

  // Entero guardado en un float (exacto hasta 2^24)
  const fmtIntF = n => `${Math.round(n)}.0`;

  // Componentes o..o+len-1 de un registro leído en d0, d1, ... (vec4 consecutivos)
  function recordField(o, len) {
    const parts = [];
    for (let k = o; k < o + len;) {
      const r = k >> 2;
      let s = '';
      for (; k < o + len && (k >> 2) === r; k++) s += SWIZZLE[k & 3];
      parts.push(s === 'xyzw' ? `d${r}` : `d${r}.${s}`);
    }
    return parts.length === 1 ? parts[0] : `vec${len}(${parts.join(', ')})`;
  }

  // Tabla de registros de floats: cada registro ocupa ceil(F/4) vec4 consecutivos (uno por línea).
  // fields: [{ len, get: k -> [literales], assign: expr -> sentencia }]. Devuelve el array, el cuerpo
  // de la función que lee el registro i y cuántos vec4 ocupa.
  function vec4Records(arrName, count, fields) {
    const F = fields.reduce((s, f) => s + f.len, 0), R = Math.ceil(F / 4);
    if (F === 6) {
      // 6 floats (posición + normal): de a pares, 2 registros en 3 vec4 sin huecos (2 en vez de 4 ceros)
      const flat = [];
      for (let k = 0; k < count; k++) flat.push(...fields.flatMap(f => f.get(k)));
      while (flat.length % 4) flat.push('0.0');
      const items = [];
      for (let k = 0; k < flat.length; k += 4) items.push(`vec4(${flat.slice(k, k + 4).join(', ')})`);
      let o = 0;
      const assigns = fields.map(f => { const e = recordField(o, f.len); o += f.len; return f.assign(e); });
      const body = `    // 2 registros cada 3 vec4: el impar empieza en la mitad de un vec4 y se corre
    int k = 3 * (i >> 1) + (i & 1);
    vec4 d0 = ${arrName}[k], d1 = ${arrName}[k + 1];
    if ((i & 1) == 1) { d0 = vec4(d0.zw, d1.xy); d1.xy = d1.zw; }
${assigns.map(a => '    ' + a).join('\n')}`;
      return { decl: constArray('vec4', arrName, items, 3), body, cost: items.length };
    }
    const items = [];
    for (let k = 0; k < count; k++) {
      const rec = fields.flatMap(f => f.get(k));
      for (let j = 0; j < R; j++) {
        const c = rec.slice(4 * j, 4 * j + 4);
        while (c.length < 4) c.push('0.0');
        items.push(`vec4(${c.join(', ')})`);
      }
    }
    let o = 0;
    const assigns = fields.map(f => { const e = recordField(o, f.len); o += f.len; return f.assign(e); });
    const reads = Array.from({ length: R }, (_, r) => `d${r} = ${arrName}[${R === 1 ? 'i' : r ? `k + ${r}` : 'k'}]`);
    const body = `${R > 1 ? `    int k = ${R} * i;\n` : ''}    vec4 ${reads.join(', ')};\n${assigns.map(a => '    ' + a).join('\n')}`;
    return { decl: constArray('vec4', arrName, items, R), body, cost: items.length };
  }

  // Enteros de 0..2^31 de a 4 por ivec4: valor i = arr[i >> 2][i & 3]
  function ivec4Table(arrName, values) {
    const items = [];
    for (let k = 0; k < values.length; k += 4) {
      const c = values.slice(k, k + 4).map(v => String(Math.round(v)));
      while (c.length < 4) c.push('0');
      items.push(`ivec4(${c.join(', ')})`);
    }
    return { decl: constArray('ivec4', arrName, items, 4), cost: items.length };
  }

  // uint de a 4 por uvec4: valor i = arr[i >> 2][i & 3]
  function uvec4Table(arrName, values, perLine = 4) {
    const items = [];
    for (let k = 0; k < values.length; k += 4) {
      const c = Array.from({ length: 4 }, (_, j) => `${k + j < values.length ? values[k + j] >>> 0 : 0}u`);
      items.push(`uvec4(${c.join(', ')})`);
    }
    return { decl: constArray('uvec4', arrName, items, perLine), cost: items.length };
  }

  // Índices de vértice de los triángulos (T plano, 3 por triángulo) para meshTriIdx_<id>(i, a, b, c).
  // Hasta 1024 vértices: los 3 índices en un uint (10 bits cada uno), 4 triángulos por uvec4.
  // Si no: índices de 16 bits, 8 por uvec4.
  function triIndexTable(meshId, T, V, label, N) {
    const arr = `meshTriData_${meshId}`;
    if (V <= 1024) {
      const vals = [];
      for (let k = 0; k < N; k++) vals.push((T[3 * k] | (T[3 * k + 1] << 10) | (T[3 * k + 2] << 20)) >>> 0);
      const t = uvec4Table(arr, vals);
      return { cost: t.cost, glsl: `// Malla '${label}': ${N} triángulos (índices de vértice), ordenados por cluster: 3 índices de 10 bits por uint
${t.decl}

void meshTriIdx_${meshId}(int i, out int a, out int b, out int c)
{
    uvec4 q = ${arr}[i >> 2];
    int j = i & 3;
    uint t = ${pick('q', 'j')};
    a = int(t & 1023u);
    b = int((t >> 10) & 1023u);
    c = int(t >> 20);
}` };
    }
    const vals = [];
    for (let k = 0; k < 3 * N; k += 2) vals.push(((T[k] & 65535) | (k + 1 < 3 * N ? (T[k + 1] & 65535) << 16 : 0)) >>> 0);
    const t = uvec4Table(arr, vals);
    return { cost: t.cost, glsl: `// Malla '${label}': ${N} triángulos (índices de vértice), ordenados por cluster: índices de 16 bits, 8 por uvec4
${t.decl}

int meshIdx_${meshId}(int j)
{
    uvec4 q = ${arr}[j >> 3];
    int k = (j >> 1) & 3;
    uint w = ${pick('q', 'k')};
    return int((w >> (16 * (j & 1))) & 65535u);
}

void meshTriIdx_${meshId}(int i, out int a, out int b, out int c)
{
    a = meshIdx_${meshId}(3 * i);
    b = meshIdx_${meshId}(3 * i + 1);
    c = meshIdx_${meshId}(3 * i + 2);
}` };
  }

  // Cuántos vec4/uvec4/ivec4 ocupan las tablas de una malla en clusters (M, de buildClusteredMesh) como
  // arrays const, igual que generateMeshClusterFunction / generateMeshInstancedFunction: vértices,
  // índices, clusters, piezas, celdas de arranque, más la textura (texels) y las copias (instances).
  // Sirve para decidir antes de generar si una malla entra en ARRAY_BUDGET.
  function clusterArrayCost(M, { texels = 0, instances = 0 } = {}) {
    const V = M.vertices.length / 3, N = M.triangles.length / 3, K = M.clusters.length / 8;
    const NP = M.pieces ? M.pieces.length / 8 : 0;
    const F = 6 + (M.shadeNormals ? 3 : 0) + (M.vertexColors ? 3 : 0) + (texels && M.vertexUVs ? 3 : 0);
    const verts = F === 6 ? Math.ceil(6 * V / 4) : V * Math.ceil(F / 4);
    const tris = V <= 1024 ? Math.ceil(N / 4) : Math.ceil(Math.ceil(3 * N / 2) / 4);
    const start = Math.ceil((instances ? Math.pow(M.startGrid, 3) : M.startCluster.length) / 4);
    return verts + tris + 2 * K + 2 * NP + start + Math.ceil(texels / 4) + 5 * instances;
  }

  // Componente j (0..3) de un vector: selección explícita. Indexar un componente con una variable
  // (v[j]) ANGLE lo emula con una función aparte y avisa que es lento.
  const pick = (v, j) => `${j} == 0 ? ${v}.x : (${j} == 1 ? ${v}.y : (${j} == 2 ? ${v}.z : ${v}.w))`;

  // Color 0..1 en 10 bits por canal (paso 1/1023, más fino que los 3 decimales de fmtColor)
  const rgb10 = (a, o) => {
    const q = c => Math.round(Math.min(1, Math.max(0, Number(a[o + c]) || 0)) * 1023);
    return (q(0) | (q(1) << 10) | (q(2) << 20)) >>> 0;
  };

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

  // tab: como en generateMeshClusterFunction
  function generateMeshTrianglesFunction(meshId, info, tab = null) {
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
    const arr = !!(tab && tab.arrays);
    let dataFns;
    if (!arr) {
      dataFns = `${tab ? LOOKUP_NOTE_300 : LOOKUP_NOTE}
void ${dataFn}(int i, out vec3 a, out vec3 b, out vec3 c)
{
${lookupTree(0, N - 1, triLeaf)}
}`;
    } else {
      // 9 floats por triángulo = 3 vec4 (sobran 3)
      const fc = p => p.map(fmtCompact);
      const t = vec4Records(`meshTris_${meshId}`, N, [
        { len: 3, get: k => fc(tris[k][0]), assign: e => `a = ${e};` },
        { len: 3, get: k => fc(tris[k][1]), assign: e => `b = ${e};` },
        { len: 3, get: k => fc(tris[k][2]), assign: e => `c = ${e};` }
      ]);
      if (tab) tab.cost = t.cost;
      dataFns = `${t.decl}

void ${dataFn}(int i, out vec3 a, out vec3 b, out vec3 c)
{
${t.body}
}`;
    }
    const h = info.halfSize;
    const margin = 0.1 * 2 * Math.max(h.x, h.y, h.z);
    return `// Malla '${label}': triángulo i (0..${N - 1}) en espacio local (origen = centro del bounding box)
${dataFns}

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
  // tab: null (GLSL ES 1.00) | { arrays } (GLSL ES 3.00: tablas como arrays const si arrays, si no árboles);
  // con tab, tab.cost recibe cuántos vec4/uvec4/ivec4 ocupan los arrays
  function generateMeshClusterFunction(meshId, info, smoothCos = null, colorOn = false, tab = null) {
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
    // Textura reducida dentro del GLSL (info.exportTexture, de app.js): cada vértice trae además su UV
    // y la capa (M.vertexUVs, -1 = sin textura); el color es color base × textura (bilineal, REPEAT),
    // como en la vista del editor. La textura es una tabla más (meshTex_), leída en un bucle de 4.
    const TX = colOn && M.vertexUVs && info.exportTexture ? info.exportTexture : null;
    const t3 = (a, o) => `vec3(${fmtShade(a[o])}, ${fmtShade(a[o + 1])}, ${fmtCompact(a[o + 2])})`;
    const arr = !!(tab && tab.arrays);
    const note = tab ? LOOKUP_NOTE_300 : LOOKUP_NOTE;
    let cost = 0;
    const texTable = () => {
      const NT = TX.size * TX.size * TX.layers;
      const head = `// Malla '${label}': textura reducida a ${TX.size}x${TX.size} (${TX.layers} capa${TX.layers > 1 ? 's' : ''}), color sRGB por texel`;
      if (!arr) return `${head}
${note}
vec3 meshTex_${meshId}(int i)
{
${lookupTree(0, NT - 1, k => `return ${c3(TX.texels, 3 * k)};`)}
    return vec3(1.0);
}`;
      const t = uvec4Table(`meshTexData_${meshId}`, Array.from({ length: NT }, (_, k) => rgb10(TX.texels, 3 * k)));
      cost += t.cost;
      return `${head} (RGB de 10 bits en un uint, 4 texels por uvec4)
${t.decl}

vec3 meshTex_${meshId}(int i)
{
    uvec4 q = meshTexData_${meshId}[i >> 2];
    int j = i & 3;
    uint t = ${pick('q', 'j')};
    return vec3((uvec3(t) >> uvec3(0u, 10u, 20u)) & 1023u) / 1023.0;
}`;
    };
    const texFns = TX ? `${texTable()}

// Malla '${label}': textura en uvl = (u, v, capa), bilineal y repetida (REPEAT) como en el editor
vec3 meshTexSample_${meshId}(vec3 uvl)
{
    vec2 f = uvl.xy * ${fmtCompact(TX.size)} - 0.5;
    vec2 i0 = floor(f);
    vec2 w = f - i0;
    float base = floor(uvl.z + 0.5) * ${fmtCompact(TX.size * TX.size)};
    vec3 col = vec3(0.0);
    int n4 = 4 ${brk};
    for (int k = 0; k < 4; k++)
    {
        if (k >= n4) break;
        vec2 o = vec2(k == 1 || k == 3 ? 1.0 : 0.0, k >= 2 ? 1.0 : 0.0);
        vec2 c = mod(i0 + o, ${fmtCompact(TX.size)});
        vec2 wt = mix(1.0 - w, w, o);
        col += wt.x * wt.y * meshTex_${meshId}(int(c.x + ${fmtCompact(TX.size)} * c.y + base));
    }
    return col;
}

` : '';
    const vertOut = (fileN ? ', vs' : '') + (colOn ? ', vc' : '') + (TX ? ', vt' : '');
    const smGlobals = sm ? `// Sombreado suave de '${label}': lo anotado en el centro de normal() (espacio local, ya plegado)
vec3 meshP0_${meshId};
vec3 meshN_${meshId};
float meshD0_${meshId};

` : '';
    const vertHead = `// Malla '${label}': ${V} vértices (posición + pseudo-normal${fileN ? ' + normal del archivo' : ''}${colOn ? ' + color' : ''}${TX ? ' + UV y capa' : ''}), espacio local (origen = centro del bounding box)`;
    const dataTrees = () => `${vertHead}
${note}
void meshVert_${meshId}(int i, out vec3 v, out vec3 n${fileN ? ', out vec3 vs' : ''}${colOn ? ', out vec3 vc' : ''}${TX ? ', out vec3 vt' : ''})
{
${lookupTree(0, V - 1, k => `v = ${v3(M.vertices, 3 * k)}; n = ${n3(M.vertexNormals, 3 * k)};${fileN ? ` vs = ${s3(M.shadeNormals, 3 * k)};` : ''}${colOn ? ` vc = ${c3(M.vertexColors, 3 * k)};` : ''}${TX ? ` vt = ${t3(M.vertexUVs, 3 * k)};` : ''}`)}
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

`;
    const dataArrays = () => {
      const fx = (a, o, f3) => [0, 1, 2].map(c => f3(a[o + c]));
      const vf = [
        { len: 3, get: k => fx(M.vertices, 3 * k, fmtExact), assign: e => `v = ${e};` },
        { len: 3, get: k => fx(M.vertexNormals, 3 * k, fmtCompact), assign: e => `n = ${e};` }
      ];
      if (fileN) vf.push({ len: 3, get: k => fx(M.shadeNormals, 3 * k, fmtShade), assign: e => `vs = ${e};` });
      if (colOn) vf.push({ len: 3, get: k => fx(M.vertexColors, 3 * k, fmtColor), assign: e => `vc = ${e};` });
      if (TX) vf.push({ len: 3, get: k => [fmtShade(M.vertexUVs[3 * k]), fmtShade(M.vertexUVs[3 * k + 1]), fmtCompact(M.vertexUVs[3 * k + 2])], assign: e => `vt = ${e};` });
      const vt = vec4Records(`meshVertData_${meshId}`, V, vf);
      const tri = triIndexTable(meshId, T, V, label, N);
      for (let k = 0; k < K; k++) if (C[8 * k + 7] > 1023) throw new Error('cluster de más de 1023 triángulos');
      const ct = vec4Records(`meshClusData_${meshId}`, K, [
        { len: 3, get: k => fx(C, 8 * k, fmtExact), assign: e => `mn = ${e};` },
        { len: 1, get: k => [fmtIntF(C[8 * k + 3])], assign: e => `s = int(${e});` },
        { len: 3, get: k => fx(C, 8 * k + 4, fmtExact), assign: e => `mx = ${e};` },
        NP ? { len: 1, get: k => [fmtIntF(C[8 * k + 7] + 1024 * M.clusterSlots[k])], assign: e => `int w = int(${e});\n    n = w & 1023; // triángulos\n    pc = w >> 10; // pieza` }
          : { len: 1, get: k => [fmtIntF(C[8 * k + 7])], assign: e => `n = int(${e});` }
      ]);
      const pt = NP ? vec4Records(`meshPieceData_${meshId}`, NP, [
        { len: 3, get: k => fx(PC, 8 * k, fmtExact), assign: e => `mn = ${e};` },
        { len: 1, get: k => [fmtIntF(PC[8 * k + 3])], assign: e => `c0 = int(${e});` },
        { len: 3, get: k => fx(PC, 8 * k + 4, fmtExact), assign: e => `mx = ${e};` },
        { len: 1, get: k => [fmtIntF(PC[8 * k + 7])], assign: e => `n = int(${e});` }
      ]) : null;
      const st = ivec4Table(`meshStartData_${meshId}`, Array.from(M.startCluster));
      cost += vt.cost + tri.cost + ct.cost + (pt ? pt.cost : 0) + st.cost;
      return `${vertHead}
${vt.decl}

void meshVert_${meshId}(int i, out vec3 v, out vec3 n${fileN ? ', out vec3 vs' : ''}${colOn ? ', out vec3 vc' : ''}${TX ? ', out vec3 vt' : ''})
{
${vt.body}
}

${tri.glsl}

// Malla '${label}': ${K} clusters (caja, primer triángulo, cantidad${NP ? ' y pieza' : ''})
${ct.decl}

void meshClus_${meshId}(int i, out vec3 mn, out vec3 mx, out int s, out int n${NP ? ', out int pc' : ''})
{
${ct.body}
}
${NP ? `
// Malla '${label}': ${NP} piezas cerradas que se cruzan (caja, primer cluster, cantidad de clusters)
${pt.decl}

void meshPiece_${meshId}(int i, out vec3 mn, out vec3 mx, out int c0, out int n)
{
${pt.body}
}
` : ''}
// Malla '${label}': cluster por donde arrancar en cada celda de ${G}x${G}x${G} del bounding box
${st.decl}

int meshStart_${meshId}(int i)
{
    ivec4 q = meshStartData_${meshId}[i >> 2];
    int j = i & 3;
    return ${pick('q', 'j')};
}

`;
    };
    const dataFns = arr ? dataArrays() : dataTrees();
    if (tab) tab.cost = cost;
    return `${smGlobals}${colGlobals}${texFns}${dataFns}float ${fn}(vec3 p)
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
` : ''}${TX ? `    vec3 vt, ta, tb, tcl, bta, btb, btc; // UV y capa de la textura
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
            if (k == 0) { a = v; na = n;${fileN ? ' sa = vs;' : ''}${colOn ? ' ca = vc;' : ''}${TX ? ' ta = vt;' : ''} } else if (k == 1) { b = v; nb = n;${fileN ? ' sb = vs;' : ''}${colOn ? ' cb = vc;' : ''}${TX ? ' tb = vt;' : ''} } else { cc = v; nc = n;${fileN ? ' sc = vs;' : ''}${colOn ? ' ccl = vc;' : ''}${TX ? ' tcl = vt;' : ''} }
        }
        int feat;
        vec3 cp = meshClosestPt(p, a, b, cc, feat);
        vec3 w = p - cp;
        float d2 = dot(w, w);
        vec3 sn = feat == 1 ? na : (feat == 2 ? nb : (feat == 3 ? nc : normalize(cross(b - a, cc - a))));
        float s = dot(w, sn);
        float tol = best * 1e-4 + 1e-12;
        if (d2 < best - tol) { best = d2; bestS = s;${NP ? ' bestSlot = curSlot;' : ''}${keep ? `${NP ? ' if (pass == 0) {' : ''} ba = a; bb = b; bc = cc; bcp = cp;${sm ? (fileN ? ' bna = sa; bnb = sb; bnc = sc;' : ' bna = na; bnb = nb; bnc = nc;') : ''}${colOn ? ' bca = ca; bcb = cb; bcc = ccl;' : ''}${TX ? ' bta = ta; btb = tb; btc = tcl;' : ''}${NP ? ' }' : ''}` : ''} }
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
${TX ? `        vec3 uvl = bw.x * bta + bw.y * btb + bw.z * btc;
        if (uvl.z > -0.5) meshCol_${meshId} *= meshTexSample_${meshId}(uvl); // color base × textura
` : ''}` : ''}    }
    return dist;` : NP ? '    return inside ? -mag : mag;' : '    return (bestS >= 0.0 ? 1.0 : -1.0) * sqrt(best);'}
}`;
  }

  // --------------------------------------------------------------------------
  // "GLSL completo" con instancias (info.instances, de buildInstancedClusterMesh): cada pieza distinta
  // (prototipo) va una vez, en clusters como generateMeshClusterFunction; cada copia es una rotación +
  // traslación. Un solo bucle (misma regla de compilación: cada función de datos en un solo lugar):
  // al terminar una copia se pasa a la siguiente, empezando por la de la celda de p y en forma cíclica.
  // Una copia cuya caja no puede mejorar el resultado se salta en una vuelta. Resultado: el mínimo de
  // las distancias con signo de las copias (unión: exacta afuera, cota inferior adentro).
  // tools/test-exact-sdf.js (instancedSdf) prueba una réplica en JS contra fuerza bruta.
  // Sin colores ni normales del archivo (app.js usa entonces los clusters de siempre).
  // --------------------------------------------------------------------------
  // tab: como en generateMeshClusterFunction
  function generateMeshInstancedFunction(meshId, info, smoothCos = null, tab = null) {
    const fn = `sdMesh_${meshId}`;
    const label = String(info.name || meshId).replace(/[\r\n]+/g, ' ');
    const M = info.clusterMesh, I = info.instances, L = I.list;
    const V = M.vertices.length / 3, N = M.triangles.length / 3, K = M.clusters.length / 8, NI = L.length;
    const v3 = (a, o) => `vec3(${fmtExact(a[o])}, ${fmtExact(a[o + 1])}, ${fmtExact(a[o + 2])})`;
    const n3 = (a, o) => `vec3(${fmtCompact(a[o])}, ${fmtCompact(a[o + 1])}, ${fmtCompact(a[o + 2])})`;
    const T = M.triangles, C = M.clusters;
    const G = M.startGrid, SM = M.startMin;
    const SI = M.startMax.map((v, k) => (v > SM[k] ? G / (v - SM[k]) : 0));
    const h = info.halfSize;
    const margin = 0.1 * 2 * Math.max(h.x, h.y, h.z);
    const brk = '+ int(min(time, 0.0))';
    const sm = smoothCos !== null;
    // Cada copia recorre los clusters de su prototipo una vez, más una vuelta por copia
    const itMax = L.reduce((s, it) => s + it.cn + M.clusters.filter((_, j) => j % 8 === 7 && j / 8 >= it.c0 && j / 8 < it.c0 + it.cn).reduce((a, x) => a + x, 0), 0) + NI + 2;
    const mat = R => `mat3(${R.map(fmtExact).join(', ')})`; // por columnas = filas de R: m * d = Rᵀ d
    const arr = !!(tab && tab.arrays);
    const note = tab ? LOOKUP_NOTE_300 : LOOKUP_NOTE;
    let dataFns;
    if (!arr) {
      dataFns = `// Malla '${label}': ${V} vértices de ${I.prototypes} piezas distintas, cada una en su propio marco
${note}
void meshVert_${meshId}(int i, out vec3 v, out vec3 n)
{
${lookupTree(0, V - 1, k => `v = ${v3(M.vertices, 3 * k)}; n = ${n3(M.vertexNormals, 3 * k)};`)}
}

// Malla '${label}': ${N} triángulos (índices de vértice), ordenados por cluster
void meshTriIdx_${meshId}(int i, out int a, out int b, out int c)
{
${lookupTree(0, N - 1, k => `a = ${T[3 * k]}; b = ${T[3 * k + 1]}; c = ${T[3 * k + 2]};`)}
}

// Malla '${label}': ${K} clusters (caja en el marco de su pieza, primer triángulo, cantidad)
void meshClus_${meshId}(int i, out vec3 mn, out vec3 mx, out int s, out int n)
{
${lookupTree(0, K - 1, k => `mn = ${v3(C, 8 * k)}; mx = ${v3(C, 8 * k + 4)}; s = ${Math.round(C[8 * k + 3])}; n = ${Math.round(C[8 * k + 7])};`)}
}

// Malla '${label}': ${NI} copias (p en el marco de la pieza = m * (p - t); clusters de la pieza; caja de la copia)
void meshInst_${meshId}(int i, out mat3 m, out vec3 t, out int c0, out int cn, out vec3 mn, out vec3 mx)
{
${lookupTree(0, NI - 1, k => `m = ${mat(L[k].R)}; t = ${v3(L[k].t, 0)}; c0 = ${L[k].c0}; cn = ${L[k].cn}; mn = ${v3(L[k].min, 0)}; mx = ${v3(L[k].max, 0)};`)}
}

// Malla '${label}': copia por donde arrancar en cada celda de ${G}x${G}x${G} del bounding box
int meshStart_${meshId}(int i)
{
${lookupTree(0, G * G * G - 1, k => `return ${I.startInstance[k]};`)}
    return 0;
}

`;
    } else {
      const fx = (a, o, f3) => [0, 1, 2].map(c => f3(a[o + c]));
      const vt = vec4Records(`meshVertData_${meshId}`, V, [
        { len: 3, get: k => fx(M.vertices, 3 * k, fmtExact), assign: e => `v = ${e};` },
        { len: 3, get: k => fx(M.vertexNormals, 3 * k, fmtCompact), assign: e => `n = ${e};` }
      ]);
      const tri = triIndexTable(meshId, T, V, label, N);
      const ct = vec4Records(`meshClusData_${meshId}`, K, [
        { len: 3, get: k => fx(C, 8 * k, fmtExact), assign: e => `mn = ${e};` },
        { len: 1, get: k => [fmtIntF(C[8 * k + 3])], assign: e => `s = int(${e});` },
        { len: 3, get: k => fx(C, 8 * k + 4, fmtExact), assign: e => `mx = ${e};` },
        { len: 1, get: k => [fmtIntF(C[8 * k + 7])], assign: e => `n = int(${e});` }
      ]);
      // Copia: m (mat3 por columnas), t, primer cluster y cantidad, caja: 20 floats = 5 vec4
      const it = vec4Records(`meshInstData_${meshId}`, NI, [
        { len: 9, get: k => L[k].R.map(fmtExact), assign: e => `m = mat3(${e.replace(/^vec9\((.*)\)$/, '$1')});` },
        { len: 3, get: k => fx(L[k].t, 0, fmtExact), assign: e => `t = ${e};` },
        { len: 1, get: k => [fmtIntF(L[k].c0)], assign: e => `c0 = int(${e});` },
        { len: 1, get: k => [fmtIntF(L[k].cn)], assign: e => `cn = int(${e});` },
        { len: 3, get: k => fx(L[k].min, 0, fmtExact), assign: e => `mn = ${e};` },
        { len: 3, get: k => fx(L[k].max, 0, fmtExact), assign: e => `mx = ${e};` }
      ]);
      const st = ivec4Table(`meshStartData_${meshId}`, Array.from(I.startInstance));
      if (tab) tab.cost = vt.cost + tri.cost + ct.cost + it.cost + st.cost;
      dataFns = `// Malla '${label}': ${V} vértices de ${I.prototypes} piezas distintas, cada una en su propio marco
${vt.decl}

void meshVert_${meshId}(int i, out vec3 v, out vec3 n)
{
${vt.body}
}

${tri.glsl}

// Malla '${label}': ${K} clusters (caja en el marco de su pieza, primer triángulo, cantidad)
${ct.decl}

void meshClus_${meshId}(int i, out vec3 mn, out vec3 mx, out int s, out int n)
{
${ct.body}
}

// Malla '${label}': ${NI} copias (p en el marco de la pieza = m * (p - t); clusters de la pieza; caja de la copia)
${it.decl}

void meshInst_${meshId}(int i, out mat3 m, out vec3 t, out int c0, out int cn, out vec3 mn, out vec3 mx)
{
${it.body}
}

// Malla '${label}': copia por donde arrancar en cada celda de ${G}x${G}x${G} del bounding box
${st.decl}

int meshStart_${meshId}(int i)
{
    ivec4 q = meshStartData_${meshId}[i >> 2];
    int j = i & 3;
    return ${pick('q', 'j')};
}

`;
    }
    return `${sm ? `// Sombreado suave de '${label}': lo anotado en el centro de normal() (espacio de la malla)
vec3 meshP0_${meshId};
vec3 meshN_${meshId};
float meshD0_${meshId};

` : ''}${dataFns}float ${fn}(vec3 p)
{
    // Malla '${label}': ${I.totalTriangles} triángulos exactos como ${NI} copias de ${I.prototypes} piezas (${N} triángulos en el código)
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
${sm ? `    if (meshNrmMode == 1) { meshN_${meshId} = vec3(0.0); meshD0_${meshId} = 1e20; }
` : ''}    vec3 bq = abs(p) - ${vec3Precise(h)};
    float bd = length(max(bq, 0.0));
    if (bd > ${fmtCompact(margin)}) return bd;
${sm ? `    // Normal suave (tetraedro de normal()): plano congelado, sin buscar
    if (meshNrmMode == 2) return meshD0_${meshId} + dot(p - meshP0_${meshId}, meshN_${meshId});
` : ''}    vec3 mn, mx, it3;
    mat3 im;
    vec3 pl = p;   // p en el marco de la pieza de la copia actual
    int cs, cn;
    float best = 1e20;
    float bestS = 0.0;
    float res = 1e20; // mínimo de las distancias con signo de las copias vistas
    vec3 a, b, cc, na, nb, nc, v, n;
${sm ? `    vec3 ba, bb, bc, bcp, bna, bnb, bnc;    // el triángulo más cercano de la copia actual
    vec3 ka, kb, kc, kcp, kna, knb, knc, kpl; // y el de la copia ganadora
    mat3 km = mat3(1.0);
` : ''}    int ia, ib, ic;
    int n3 = 3 ${brk};
    int nIt = ${itMax} ${brk};
    vec3 g = clamp(floor((p - ${v3(SM, 0)}) * ${v3(SI, 0)}), 0.0, ${fmtCompact(G - 1)});
    int inst = meshStart_${meshId}(int(g.x + ${fmtCompact(G)} * (g.y + ${fmtCompact(G)} * g.z))) - 1; // copia actual
    int seen = -1;    // copias ya vistas (la primera vuelta arma la primera)
    int c = 0;        // próximo cluster
    int passLen = 0;  // clusters de la copia actual
    int done = 0;     // clusters ya vistos de la copia actual
    int t = 0;        // próximo triángulo
    int tEnd = 0;     // fin del cluster actual
    // Cada vuelta: pasar a la copia siguiente, la cabecera de un cluster o un triángulo
    for (int it = 0; it < ${itMax}; it++)
    {
        if (it >= nIt) break;
        if (t >= tEnd)
        {
            if (done >= passLen)
            {
                // Fin de una copia: su distancia con signo entra en el mínimo
                if (passLen > 0)
                {
                    float sd = (bestS >= 0.0 ? 1.0 : -1.0) * sqrt(best);
                    if (sd < res) { res = sd;${sm ? ' ka = ba; kb = bb; kc = bc; kcp = bcp; kna = bna; knb = bnb; knc = bnc; kpl = pl; km = im;' : ''} }
                }
                seen++;
                if (seen >= ${NI}) break;
                inst++;
                if (inst >= ${NI}) inst = 0;
                meshInst_${meshId}(inst, im, it3, c, passLen, mn, mx);
                // Caja de la copia: si p está afuera y no puede bajar el resultado, se salta
                vec3 q = max(max(mn - p, 0.0), p - mx);
                float bd2 = dot(q, q);
                if (bd2 > 0.0 && (res <= 0.0 || bd2 > res * res)) passLen = 0;
                pl = im * (p - it3);
                done = 0;
                best = 1e20;
                bestS = 0.0;
                continue;
            }
            meshClus_${meshId}(c, mn, mx, cs, cn);
            done++;
            c++;
            vec3 q = max(max(mn - pl, 0.0), pl - mx);
            // Caja más lejos que la mejor distancia: ningún triángulo de adentro puede mejorar
            if (dot(q, q) > best * 1.0001 + 1e-12) { t = 0; tEnd = 0; } else { t = cs; tEnd = cs + cn; }
            continue;
        }
        meshTriIdx_${meshId}(t, ia, ib, ic);
        t++;
        for (int k = 0; k < 3; k++)
        {
            if (k >= n3) break;
            meshVert_${meshId}(k == 0 ? ia : (k == 1 ? ib : ic), v, n);
            if (k == 0) { a = v; na = n; } else if (k == 1) { b = v; nb = n; } else { cc = v; nc = n; }
        }
        int feat;
        vec3 cp = meshClosestPt(pl, a, b, cc, feat);
        vec3 w = pl - cp;
        float d2 = dot(w, w);
        vec3 sn = feat == 1 ? na : (feat == 2 ? nb : (feat == 3 ? nc : normalize(cross(b - a, cc - a))));
        float s = dot(w, sn);
        float tol = best * 1e-4 + 1e-12;
        if (d2 < best - tol) { best = d2; bestS = s;${sm ? ' ba = a; bb = b; bc = cc; bcp = cp; bna = na; bnb = nb; bnc = nc;' : ''} }
        else if (d2 <= best + tol) { if (abs(s) > abs(bestS)) bestS = s; best = min(best, d2); }
    }
${sm ? `    if (meshNrmMode == 1)
    {
        // Normal suave en el marco de la pieza ganadora, llevada de vuelta: n * m = Rᵀᵀ n = R n
        meshP0_${meshId} = p;
        meshD0_${meshId} = res;
        meshN_${meshId} = meshNrmBlend(kpl, kcp, res, meshSmoothN(kcp, ka, kb, kc, kna, knb, knc, ${fmtCompact(smoothCos)})) * km;
    }
` : ''}    return res;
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
  function generateMeshExactFunction(meshId, info, smoothCos = null, colorOn = false, blend = 0) {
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
${blend > 0 ? `    // Mezcla suave de radio ${fmtCompact(blend)} (unidades de la malla): exacta también dentro de ese radio,
    // para que la mezcla no tome el gradiente facetado de la grilla
    if (abs(d) > 2.0 * slack + ${fmtPrecise(blend)}) return d - sign(d) * slack;` : `    if (abs(d) > 2.0 * slack) return d - sign(d) * slack;`}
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
  // blend: ancho extra (unidades locales) de la banda exacta, por mezclas suaves (vista exacta)
  // tab ("GLSL completo" en GLSL ES 3.00): { arrays } tablas como arrays const o árboles; recibe tab.cost
  function generateMeshFunction(meshId, info, mode = 'grid', smoothCos = null, colorOn = false, blend = 0, tab = null) {
    const fn = `sdMesh_${meshId}`;
    const label = String(info?.name || meshId).replace(/[\r\n]+/g, ' ');
    const rep = meshRepresentation(info, mode);
    if (rep === 'neural') return { uniform: null, glsl: generateMeshNeuralFunction(meshId, info) };
    if (rep === 'exact') return generateMeshExactFunction(meshId, info, smoothCos, colorOn, blend);
    if (rep === 'triangles') {
      // Malla cerrada: clusters + pseudo-normales (exacto y rápido). Abierta: winding number sobre todos.
      // Con copias (info.instances): cada pieza distinta una vez + rotación y traslación por copia
      if (info.instances && usesClusters(info)) return { uniform: null, glsl: generateMeshInstancedFunction(meshId, info, smoothCos, tab) };
      return { uniform: null, glsl: usesClusters(info) ? generateMeshClusterFunction(meshId, info, smoothCos, colorOn, tab) : generateMeshTrianglesFunction(meshId, info, tab) };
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

  return {
    isValidMeshId,
    meshMaxDim,
    meshPrimitive,
    MESH_TRI_HELPER,
    NORMAL_LOOP,
    NORMAL_LOOP_SMOOTH,
    MESH_SMOOTH_HELPER,
    SMOOTH_COS,
    fmtColor,
    countMeshTriangles,
    MESH_EXACT_HELPER,
    ARRAY_BUDGET,
    clusterArrayCost,
    meshRepresentation,
    usesClusters,
    generateMeshFunction
  };
})();
