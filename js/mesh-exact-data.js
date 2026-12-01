// ============================================================================
// IQ-SDF SUPREME ENGINE — Datos para la distancia EXACTA a una malla en GPU
// (ES module, lo importa sdf-bake-worker.js; sin dependencias).
//
// Empaqueta en una sola textura RGBA32F de MESH_DATA_WIDTH texels de ancho:
//   - un BVH (nodos de 2 texels), recorrido en el shader con una pila;
//   - los triángulos reordenados por hoja (9 texels cada uno): vértices + pseudo-normales.
// El signo sale de la pseudo-normal ponderada por ángulo del elemento más cercano
// (cara, arista o vértice; Bærentzen y Aanæs 2005): es exacto en mallas cerradas.
//
// Layout (k = índice de texel; en GLSL: ivec2(k & 1023, k >> 10)):
//   nodo i:   k = 2i     -> (min.xyz, a)       a = primer triángulo (hoja) | hijo derecho (interno)
//             k = 2i + 1 -> (max.xyz, n)       n = cantidad de triángulos (hoja) | 0 (interno; hijo izquierdo = i + 1)
//   tri j:    k = triBase + 9j + 0..2 -> vértices A, B, C
//                               + 3..5 -> pseudo-normales de los vértices A, B, C
//                               + 6..8 -> pseudo-normales de las aristas AB, BC, CA
// Coordenadas del editor (las mismas que la grilla).
// ============================================================================

export const MESH_DATA_WIDTH = 1024;
export const MESH_LEAF_SIZE = 4;
export const MESH_STACK_SIZE = 48;
const START_GRID = 4; // celdas por eje de la tabla de arranque de buildClusteredMesh

/** positions: Float32Array de triángulos sin indexar (coordenadas del editor). */
export function buildExactData(positions, leafSize = MESH_LEAF_SIZE, { orient = true } = {}) {
  // 1. Soldar vértices idénticos (los loaders repiten las mismas coordenadas en cada cara)
  const vertIndex = new Map();
  const verts = [];
  const weld = o => {
    const key = positions[o] + ',' + positions[o + 1] + ',' + positions[o + 2];
    let i = vertIndex.get(key);
    if (i === undefined) {
      i = verts.length / 3;
      vertIndex.set(key, i);
      verts.push(positions[o], positions[o + 1], positions[o + 2]);
    }
    return i;
  };

  // 2. Triángulos válidos (los degenerados no aportan superficie y darían normales nulas)
  const tris = [];
  const faceN = [];
  for (let o = 0; o + 8 < positions.length; o += 9) {
    const ia = weld(o), ib = weld(o + 3), ic = weld(o + 6);
    if (ia === ib || ib === ic || ia === ic) continue;
    const n = cross(sub(V(verts, ib), V(verts, ia)), sub(V(verts, ic), V(verts, ia)));
    const len = Math.hypot(n[0], n[1], n[2]);
    if (!(len > 1e-20)) continue;
    tris.push(ia, ib, ic);
    faceN.push(n[0] / len, n[1] / len, n[2] / len);
  }
  const triCount = tris.length / 3;
  if (triCount === 0) throw new Error('La malla no tiene triángulos válidos.');

  // 2b. Orientación: el signo por pseudo-normal supone normales hacia afuera. Si el volumen con
  // signo da negativo (archivo con el orden de vértices invertido), dar vuelta todos los triángulos.
  let volume = 0;
  for (let t = 0; t < triCount; t++) {
    const a = V(verts, tris[3 * t]), b = V(verts, tris[3 * t + 1]), c = V(verts, tris[3 * t + 2]);
    volume += dot(a, cross(b, c));
  }
  const flipped = orient && volume < 0; // orient: false para un pedazo abierto ya orientado (simetría)
  if (flipped) {
    for (let t = 0; t < triCount; t++) {
      const tmp = tris[3 * t + 1]; tris[3 * t + 1] = tris[3 * t + 2]; tris[3 * t + 2] = tmp;
      for (let c = 0; c < 3; c++) faceN[3 * t + c] = -faceN[3 * t + c];
    }
  }

  // 3. Pseudo-normales: vértice = suma de normales de cara × ángulo; arista = suma de las 2 caras
  const vertN = new Float64Array(verts.length);
  const edges = new Map(); // "min,max" -> { n: [x,y,z], count }
  for (let t = 0; t < triCount; t++) {
    const id = [tris[3 * t], tris[3 * t + 1], tris[3 * t + 2]];
    const fn = [faceN[3 * t], faceN[3 * t + 1], faceN[3 * t + 2]];
    for (let k = 0; k < 3; k++) {
      const v = V(verts, id[k]), v1 = V(verts, id[(k + 1) % 3]), v2 = V(verts, id[(k + 2) % 3]);
      const ang = angleBetween(sub(v1, v), sub(v2, v));
      for (let c = 0; c < 3; c++) vertN[3 * id[k] + c] += ang * fn[c];
      const a = id[k], b = id[(k + 1) % 3];
      const key = a < b ? a + ',' + b : b + ',' + a;
      let e = edges.get(key);
      if (!e) edges.set(key, e = { n: [0, 0, 0], count: 0 });
      e.n[0] += fn[0]; e.n[1] += fn[1]; e.n[2] += fn[2];
      e.count++;
    }
  }
  let openEdges = 0, nonManifoldEdges = 0;
  for (const e of edges.values()) {
    if (e.count === 1) openEdges++;
    else if (e.count > 2) nonManifoldEdges++;
  }

  // 4. BVH: partición por la mediana del eje más largo de los centroides (hojas de <= leafSize)
  const bmin = new Float64Array(triCount * 3), bmax = new Float64Array(triCount * 3), cen = new Float64Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    for (let c = 0; c < 3; c++) {
      const a = verts[3 * tris[3 * t] + c], b = verts[3 * tris[3 * t + 1] + c], d = verts[3 * tris[3 * t + 2] + c];
      bmin[3 * t + c] = Math.min(a, b, d);
      bmax[3 * t + c] = Math.max(a, b, d);
      cen[3 * t + c] = (a + b + d) / 3;
    }
  }
  const order = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) order[i] = i;
  const nodes = []; // { min, max, a, n }
  let depth = 0;

  function build(start, end, level) {
    depth = Math.max(depth, level);
    const node = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], a: 0, n: 0 };
    const cmin = [Infinity, Infinity, Infinity], cmax = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) {
      const t = order[i];
      for (let c = 0; c < 3; c++) {
        node.min[c] = Math.min(node.min[c], bmin[3 * t + c]);
        node.max[c] = Math.max(node.max[c], bmax[3 * t + c]);
        cmin[c] = Math.min(cmin[c], cen[3 * t + c]);
        cmax[c] = Math.max(cmax[c], cen[3 * t + c]);
      }
    }
    const index = nodes.length;
    nodes.push(node);
    if (end - start <= leafSize) {
      node.a = start;
      node.n = end - start;
      return index;
    }
    const ext = [cmax[0] - cmin[0], cmax[1] - cmin[1], cmax[2] - cmin[2]];
    const axis = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
    order.subarray(start, end).sort((p, q) => cen[3 * p + axis] - cen[3 * q + axis]);
    const mid = (start + end) >> 1;
    build(start, mid, level + 1);            // hijo izquierdo = index + 1
    node.a = build(mid, end, level + 1);     // hijo derecho
    node.n = 0;
    return index;
  }
  build(0, triCount, 1);
  if (depth + 2 > MESH_STACK_SIZE) throw new Error(`El BVH quedó demasiado profundo (${depth} niveles).`);

  // 5. Empaquetar en RGBA32F
  const nodeCount = nodes.length;
  const triBase = 2 * nodeCount;
  const texels = triBase + 9 * triCount;
  const width = MESH_DATA_WIDTH;
  const height = Math.ceil(texels / width);
  const data = new Float32Array(width * height * 4);
  const put = (k, x, y, z, w = 0) => { data[4 * k] = x; data[4 * k + 1] = y; data[4 * k + 2] = z; data[4 * k + 3] = w; };
  const unit = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

  nodes.forEach((nd, i) => {
    put(2 * i, nd.min[0], nd.min[1], nd.min[2], nd.a);
    put(2 * i + 1, nd.max[0], nd.max[1], nd.max[2], nd.n);
  });
  for (let j = 0; j < triCount; j++) {
    const t = order[j];
    const id = [tris[3 * t], tris[3 * t + 1], tris[3 * t + 2]];
    const k = triBase + 9 * j;
    for (let c = 0; c < 3; c++) {
      const v = V(verts, id[c]);
      put(k + c, v[0], v[1], v[2]);
      put(k + 3 + c, ...unit([vertN[3 * id[c]], vertN[3 * id[c] + 1], vertN[3 * id[c] + 2]]));
      const a = id[c], b = id[(c + 1) % 3];
      put(k + 6 + c, ...unit(edges.get(a < b ? a + ',' + b : b + ',' + a).n));
    }
  }

  return { data, width, height, nodeCount, triBase, triCount, vertexCount: verts.length / 3, openEdges, nonManifoldEdges, depth, flipped };
}

/**
 * Malla indexada y agrupada en clusters para el "GLSL completo" (datos escritos en el código).
 * positions: triángulos sin indexar; clusterSize: triángulos por cluster (hojas del BVH).
 * Devuelve { vertices: Float32Array V*3, vertexNormals: Float32Array V*3 (pseudo-normales
 *   unitarias), triangles: Int32Array N*3 (índices de vértice, ordenados por cluster),
 *   clusters: Float32Array K*8 (min.xyz, start, max.xyz, count), startGrid, startMin, startMax,
 *   startCluster: Int32Array startGrid³ (cluster por donde arrancar en cada celda), openEdges, nonManifoldEdges }.
 * Las aristas no guardan normal: el shader resuelve ese caso con las dos caras vecinas.
 */
export function buildClusteredMesh(positions, clusterSize = 16, { keepOrientation = false, vertexNormals = null } = {}) {
  const E = buildExactData(positions, clusterSize, { orient: !keepOrientation });
  const D = E.data;
  // Vértices únicos en el orden en que aparecen en los triángulos ya ordenados
  const map = new Map(), verts = [], normals = [], tris = new Int32Array(3 * E.triCount);
  for (let j = 0; j < E.triCount; j++) {
    const o = 4 * (E.triBase + 9 * j);
    for (let c = 0; c < 3; c++) {
      const op = o + 4 * c, on = o + 4 * (3 + c);
      const key = D[op] + ',' + D[op + 1] + ',' + D[op + 2];
      let i = map.get(key);
      if (i === undefined) {
        i = verts.length / 3;
        map.set(key, i);
        verts.push(D[op], D[op + 1], D[op + 2]);
        normals.push(...(vertexNormals ? vertexNormals.get(key) : [D[on], D[on + 1], D[on + 2]]));
      }
      tris[3 * j + c] = i;
    }
  }
  const clusters = [];
  for (let i = 0; i < E.nodeCount; i++) {
    const o = 8 * i;
    if (Math.round(D[o + 7]) > 0) clusters.push(D[o], D[o + 1], D[o + 2], D[o + 3], D[o + 4], D[o + 5], D[o + 6], D[o + 7]);
  }
  // Tabla de arranque: el bbox en START_GRID³ celdas; cada celda guarda el cluster del triángulo
  // más cercano a su centro. El shader recorre los clusters en forma cíclica desde ahí: arranca
  // con una distancia chica y poda casi todo el resto (solo cambia la velocidad, no el resultado).
  const G = START_GRID;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < verts.length; i += 3) {
    for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], verts[i + c]); hi[c] = Math.max(hi[c], verts[i + c]); }
  }
  const triCluster = new Int32Array(E.triCount);
  const clusterCount = clusters.length / 8;
  for (let c = 0; c < clusterCount; c++) {
    const s = Math.round(clusters[8 * c + 3]), n = Math.round(clusters[8 * c + 7]);
    for (let t = s; t < s + n; t++) triCluster[t] = c;
  }
  const startCluster = new Int32Array(G * G * G);
  const cp = [0, 0, 0];
  for (let z = 0; z < G; z++) for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const q = [x, y, z].map((v, c) => lo[c] + (v + 0.5) / G * (hi[c] - lo[c]));
    let best = Infinity, bestT = 0;
    for (let t = 0; t < E.triCount; t++) {
      const a = 3 * tris[3 * t], b = 3 * tris[3 * t + 1], d = 3 * tris[3 * t + 2];
      closestPtTri(q[0], q[1], q[2], verts[a], verts[a + 1], verts[a + 2], verts[b], verts[b + 1], verts[b + 2], verts[d], verts[d + 1], verts[d + 2], cp);
      const d2 = (q[0] - cp[0]) ** 2 + (q[1] - cp[1]) ** 2 + (q[2] - cp[2]) ** 2;
      if (d2 < best) { best = d2; bestT = t; }
    }
    startCluster[x + G * (y + G * z)] = triCluster[bestT];
  }

  return {
    vertices: new Float32Array(verts),
    vertexNormals: new Float32Array(normals),
    triangles: tris,
    clusters: new Float32Array(clusters),
    startGrid: G,
    startMin: lo,
    startMax: hi,
    startCluster,
    openEdges: E.openEdges,
    nonManifoldEdges: E.nonManifoldEdges
  };
}

// ---------------------------------------------------------------------------
// Simetría (para achicar el "GLSL completo"): la malla se repite n veces alrededor de un eje
// que pasa por el centro del bbox, con o sin espejo. Se guarda solo una cuña y el shader pliega
// el punto hacia ella. Con una malla perfectamente simétrica el resultado es idéntico; si no,
// el error medido (maxErr) es el desvío de la malla respecto de la simetría.
// ---------------------------------------------------------------------------
const SYM_AXES = { y: [0, 2, 1], x: [1, 2, 0], z: [0, 1, 2] }; // [u, v, altura]: ángulo = atan2(v, u)
const SYM_MAX_N = 64;
const SYM_TOL = 0.005; // desvío máximo de un vértice, en fracción del lado mayor del bbox

/** Pliega (x, y, z) hacia la cuña fundamental de sym; out = [x, y, z]. Gemelo del GLSL. */
export function foldSymmetry(sym, x, y, z, out) {
  const [iu, iv] = SYM_AXES[sym.axis];
  const p = [x, y, z];
  const u = p[iu], v = p[iv];
  const r = Math.hypot(u, v);
  if (r > 1e-12) {
    const w = 2 * Math.PI / sym.n;
    let a = Math.atan2(v, u) - sym.phi0;
    if (sym.mirror) {
      a -= w * Math.floor(a / w);       // [0, w)
      if (a > w * 0.5) a = w - a;       // espejo: [0, w/2]
    } else {
      a -= w * Math.floor(a / w + 0.5); // [-w/2, w/2]
    }
    p[iu] = r * Math.cos(a + sym.phi0);
    p[iv] = r * Math.sin(a + sym.phi0);
  }
  out[0] = p[0]; out[1] = p[1]; out[2] = p[2];
  return out;
}

// Grilla hash de vértices para "¿hay un vértice a menos de tol de q?"
function makeVertexHash(verts, cell) {
  const map = new Map();
  const k = (i, j, l) => i + ',' + j + ',' + l;
  for (let o = 0; o < verts.length; o += 3) {
    const key = k(Math.floor(verts[o] / cell), Math.floor(verts[o + 1] / cell), Math.floor(verts[o + 2] / cell));
    let b = map.get(key);
    if (!b) map.set(key, b = []);
    b.push(o);
  }
  // Distancia al vértice más cercano dentro de 1 celda (Infinity si no hay)
  return (x, y, z) => {
    const ci = Math.floor(x / cell), cj = Math.floor(y / cell), cl = Math.floor(z / cell);
    let best = Infinity;
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (let l = cl - 1; l <= cl + 1; l++) {
      const b = map.get(k(i, j, l));
      if (b) for (const o of b) best = Math.min(best, Math.hypot(verts[o] - x, verts[o + 1] - y, verts[o + 2] - z));
    }
    return best;
  };
}

function detectSymmetry(verts, size) {
  const tol = SYM_TOL * size;
  const nearest = makeVertexHash(verts, tol);
  // Mayor desvío de un vértice transformado (corta apenas pasa la tolerancia)
  const maxDev = f => {
    let m = 0;
    const q = [0, 0, 0];
    for (let o = 0; o < verts.length; o += 3) {
      f(verts[o], verts[o + 1], verts[o + 2], q);
      m = Math.max(m, nearest(q[0], q[1], q[2]));
      if (m > tol) return Infinity;
    }
    return m;
  };
  let best = null;
  for (const axis of ['y', 'x', 'z']) {
    const [iu, iv] = SYM_AXES[axis];
    const rot = (ang, mirrorAt) => (x, y, z, out) => {
      const p = [x, y, z];
      const u = p[iu], v = p[iv];
      if (mirrorAt !== undefined) { // espejo en el plano que contiene el eje a ángulo mirrorAt
        const c = Math.cos(2 * mirrorAt), s = Math.sin(2 * mirrorAt);
        p[iu] = c * u + s * v; p[iv] = s * u - c * v;
      } else {
        const c = Math.cos(ang), s = Math.sin(ang);
        p[iu] = c * u - s * v; p[iv] = s * u + c * v;
      }
      out[0] = p[0]; out[1] = p[1]; out[2] = p[2];
    };
    // Rotación: el mayor n que cumple
    let n = 1, rotDev = 0;
    for (let k = SYM_MAX_N; k >= 2; k--) {
      const d = maxDev(rot(2 * Math.PI / k));
      if (d <= tol) { n = k; rotDev = d; break; }
    }
    // Espejo: el plano de un vértice lejano del eje y su imagen
    let far = -1, farR = 0;
    for (let o = 0; o < verts.length; o += 3) {
      const r = Math.hypot(verts[o + iu], verts[o + iv]);
      if (r > farR) { farR = r; far = o; }
    }
    let mirror = null;
    if (far >= 0 && farR > tol) {
      const th0 = Math.atan2(verts[far + iv], verts[far + iu]);
      const tried = new Set();
      for (let o = 0; o < verts.length; o += 3) {
        const r = Math.hypot(verts[o + iu], verts[o + iv]);
        if (Math.abs(r - farR) > tol || Math.abs(verts[o + SYM_AXES[axis][2]] - verts[far + SYM_AXES[axis][2]]) > tol) continue;
        let phi = (th0 + Math.atan2(verts[o + iv], verts[o + iu])) / 2;
        const per = Math.PI / n; // los espejos se repiten cada π/n
        phi -= per * Math.floor(phi / per);
        const key = phi.toFixed(6);
        if (tried.has(key)) continue;
        tried.add(key);
        const d = maxDev(rot(0, phi));
        if (d <= tol && (!mirror || d < mirror.dev)) mirror = { phi, dev: d };
      }
    }
    // Cuántas copias evita: n con espejo da 2n, sin espejo n (rotación sola desde n >= 6, ver keptTriangles)
    const copies = mirror ? 2 * n : n >= 6 ? n : 1;
    if (copies > 1 && (!best || copies > best.copies)) {
      best = { axis, n, mirror: !!mirror, phi0: mirror ? mirror.phi : 0, vertexDev: Math.max(rotDev, mirror ? mirror.dev : 0), copies };
    }
  }
  return best;
}

// ¿El triángulo toca la cuña (intersección de semiplanos por el eje)? Recorte de Sutherland-Hodgman.
function triangleTouchesWedge(tri, iu, iv, planes) {
  let poly = tri.map(p => [p[iu], p[iv]]);
  for (const [nx, ny] of planes) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const da = nx * a[0] + ny * a[1], db = nx * b[0] + ny * b[1];
      const eps = 1e-9;
      if (da >= -eps) out.push(a);
      if ((da >= -eps) !== (db >= -eps)) { const t = da / (da - db); out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }
    }
    poly = out;
    if (!poly.length) return false;
  }
  return true;
}

/**
 * positions: triángulos sin indexar en espacio local (origen = centro del bbox), malla cerrada.
 * Devuelve null si no hay simetría útil; si no { cluster (como buildClusteredMesh, solo la cuña,
 * con las pseudo-normales de la malla completa), symmetry: { axis, n, mirror, phi0, copies,
 * vertexDev, keptTriangles, totalTriangles, maxErr, meanErr, size } }.
 */
export function buildSymmetricClusterMesh(positions, clusterSize = 16) {
  const E = buildExactData(positions);
  if (E.openEdges || E.nonManifoldEdges) return null;
  const D = E.data;
  // Vértices únicos y pseudo-normales de la malla completa (ya orientada)
  const normals = new Map(), uniq = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let j = 0; j < E.triCount; j++) {
    for (let c = 0; c < 3; c++) {
      const op = 4 * (E.triBase + 9 * j + c), on = 4 * (E.triBase + 9 * j + 3 + c);
      const key = D[op] + ',' + D[op + 1] + ',' + D[op + 2];
      if (!normals.has(key)) {
        normals.set(key, [D[on], D[on + 1], D[on + 2]]);
        uniq.push(D[op], D[op + 1], D[op + 2]);
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], D[op + k]); hi[k] = Math.max(hi[k], D[op + k]); }
      }
    }
  }
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const sym = detectSymmetry(uniq, size);
  if (!sym) return null;

  // Cuña: con espejo [phi0, phi0 + π/n] (el punto más cercano de un punto de la cuña está en la
  // cuña: grupo generado por espejos). Sin espejo, el sector y sus dos vecinos (requiere n >= 6
  // para que la cuña sea convexa); el error medido abajo confirma que alcanza.
  const [iu, iv] = SYM_AXES[sym.axis];
  const w = 2 * Math.PI / sym.n;
  const a0 = sym.mirror ? sym.phi0 : sym.phi0 - 1.5 * w;
  const a1 = sym.mirror ? sym.phi0 + w / 2 : sym.phi0 + 1.5 * w;
  const planes = [[-Math.sin(a0), Math.cos(a0)], [Math.sin(a1), -Math.cos(a1)]];
  const kept = [];
  for (let j = 0; j < E.triCount; j++) {
    const tri = [0, 1, 2].map(c => { const o = 4 * (E.triBase + 9 * j + c); return [D[o], D[o + 1], D[o + 2]]; });
    if (triangleTouchesWedge(tri, iu, iv, planes)) kept.push(...tri[0], ...tri[1], ...tri[2]);
  }
  const cluster = buildClusteredMesh(new Float32Array(kept), clusterSize, { keepOrientation: true, vertexNormals: normals });
  cluster.openEdges = 0; // la cuña es abierta, la malla completa no
  cluster.nonManifoldEdges = 0;

  // Error real: malla completa exacta vs. cuña plegada, en puntos cerca de la superficie y en la caja
  const full = createSignedDistance(E);
  const T = cluster.triangles, Vt = cluster.vertices, Nt = cluster.vertexNormals;
  const cp = [0, 0, 0], q = [0, 0, 0];
  const wedgeSd = (x, y, z) => {
    foldSymmetry(sym, x, y, z, q);
    let best = Infinity, bestS = 0;
    for (let t = 0; t < T.length; t += 3) {
      const A = 3 * T[t], B = 3 * T[t + 1], C = 3 * T[t + 2];
      const feat = closestPtTri(q[0], q[1], q[2], Vt[A], Vt[A + 1], Vt[A + 2], Vt[B], Vt[B + 1], Vt[B + 2], Vt[C], Vt[C + 1], Vt[C + 2], cp);
      const wx = q[0] - cp[0], wy = q[1] - cp[1], wz = q[2] - cp[2];
      const d2 = wx * wx + wy * wy + wz * wz;
      let n;
      if (feat >= 1 && feat <= 3) { const o = 3 * T[t + feat - 1]; n = [Nt[o], Nt[o + 1], Nt[o + 2]]; }
      else n = cross(sub([Vt[B], Vt[B + 1], Vt[B + 2]], [Vt[A], Vt[A + 1], Vt[A + 2]]), sub([Vt[C], Vt[C + 1], Vt[C + 2]], [Vt[A], Vt[A + 1], Vt[A + 2]]));
      const s = wx * n[0] + wy * n[1] + wz * n[2];
      const tol = best * 1e-4 + 1e-12;
      if (d2 < best - tol) { best = d2; bestS = s; }
      else if (d2 <= best + tol) { if (Math.abs(s) > Math.abs(bestS)) bestS = s; best = Math.min(best, d2); }
    }
    return (bestS >= 0 ? 1 : -1) * Math.sqrt(best);
  };
  let seed = 7;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
  let maxErr = 0, sumErr = 0, count = 0;
  for (let i = 0; i < 3000; i++) {
    let x, y, z;
    if (i % 2) { // cerca de la superficie
      const o = 3 * Math.floor(rnd() * (uniq.length / 3));
      x = uniq[o] + (rnd() - 0.5) * 0.05 * size; y = uniq[o + 1] + (rnd() - 0.5) * 0.05 * size; z = uniq[o + 2] + (rnd() - 0.5) * 0.05 * size;
    } else {
      x = lo[0] + rnd() * (hi[0] - lo[0]); y = lo[1] + rnd() * (hi[1] - lo[1]); z = lo[2] + rnd() * (hi[2] - lo[2]);
    }
    const e = Math.abs(wedgeSd(x, y, z) - full(x, y, z));
    maxErr = Math.max(maxErr, e); sumErr += e; count++;
  }
  return {
    cluster,
    symmetry: { axis: sym.axis, n: sym.n, mirror: sym.mirror, phi0: sym.phi0, copies: sym.copies, vertexDev: sym.vertexDev,
      keptTriangles: kept.length / 9, totalTriangles: E.triCount, maxErr, meanErr: sumErr / count, size }
  };
}

/**
 * Distancia con signo exacta en (px, py, pz), con el mismo recorrido que el GLSL
 * (generateMeshExactFunction en shader-generator.js). E = resultado de buildExactData.
 * Sin reservar memoria por llamada: sirve para hornear grillas grandes.
 */
export function createSignedDistance(E) {
  const D = E.data, triBase = E.triBase;
  const stack = new Int32Array(MESH_STACK_SIZE);
  const cp = new Float64Array(3);
  const boxD2 = (k, px, py, pz) => {
    const o = 4 * k;
    const qx = Math.max(D[o] - px, 0, px - D[o + 4]);
    const qy = Math.max(D[o + 1] - py, 0, py - D[o + 5]);
    const qz = Math.max(D[o + 2] - pz, 0, pz - D[o + 6]);
    return qx * qx + qy * qy + qz * qz;
  };
  // maxDist (opcional): cota superior conocida de |distancia| (p. ej. |vecino| + paso, porque el
  // SDF es 1-Lipschitz). Poda casi todo el BVH sin cambiar el resultado; si la cota estaba mal y
  // no aparece ningún triángulo, se repite sin cota.
  return function signedDistance(px, py, pz, maxDist = Infinity) {
    let sp = 1;
    stack[0] = 0;
    let best = maxDist < Infinity ? (maxDist * 1.0001 + 1e-9) ** 2 : Infinity;
    let found = false, bx = 0, by = 0, bz = 0, bestTri = 0, bestFeat = 0;
    while (sp > 0) {
      const ni = stack[--sp];
      if (boxD2(2 * ni, px, py, pz) >= best) continue;
      const o0 = 8 * ni;
      const count = Math.round(D[o0 + 7]);
      if (count > 0) {
        const start = Math.round(D[o0 + 3]);
        for (let j = 0; j < count; j++) {
          const o = 4 * (triBase + 9 * (start + j));
          const feat = closestPtTri(px, py, pz, D[o], D[o + 1], D[o + 2], D[o + 4], D[o + 5], D[o + 6], D[o + 8], D[o + 9], D[o + 10], cp);
          const dx = px - cp[0], dy = py - cp[1], dz = pz - cp[2];
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 < best) { best = d2; found = true; bx = cp[0]; by = cp[1]; bz = cp[2]; bestTri = start + j; bestFeat = feat; }
        }
      } else {
        const L = ni + 1, R = Math.round(D[o0 + 3]);
        if (boxD2(2 * L, px, py, pz) < boxD2(2 * R, px, py, pz)) { stack[sp++] = R; stack[sp++] = L; }
        else { stack[sp++] = L; stack[sp++] = R; }
      }
    }
    if (!found) return signedDistance(px, py, pz);
    const o = 4 * (triBase + 9 * bestTri);
    let nx, ny, nz;
    if (bestFeat === 0) {
      const ux = D[o + 4] - D[o], uy = D[o + 5] - D[o + 1], uz = D[o + 6] - D[o + 2];
      const vx = D[o + 8] - D[o], vy = D[o + 9] - D[o + 1], vz = D[o + 10] - D[o + 2];
      nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
    } else {
      const on = o + 4 * (2 + bestFeat); // vértices A/B/C -> texels 3..5, aristas AB/BC/CA -> 6..8
      nx = D[on]; ny = D[on + 1]; nz = D[on + 2];
    }
    const s = (px - bx) * nx + (py - by) * ny + (pz - bz) * nz >= 0 ? 1 : -1;
    return s * Math.sqrt(best);
  };
}

// Punto más cercano de un triángulo (Ericson, Real-Time Collision Detection 5.1.5), en `out`.
// Devuelve el elemento: 0 cara, 1..3 vértice A/B/C, 4..6 arista AB/BC/CA.
function closestPtTri(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz, out) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out[0] = ax; out[1] = ay; out[2] = az; return 1; }
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out[0] = bx; out[1] = by; out[2] = bz; return 2; }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    out[0] = ax + v * abx; out[1] = ay + v * aby; out[2] = az + v * abz; return 4;
  }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out[0] = cx; out[1] = cy; out[2] = cz; return 3; }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    out[0] = ax + w * acx; out[1] = ay + w * acy; out[2] = az + w * acz; return 6;
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    out[0] = bx + w * (cx - bx); out[1] = by + w * (cy - by); out[2] = bz + w * (cz - bz); return 5;
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  out[0] = ax + abx * v + acx * w; out[1] = ay + aby * v + acy * w; out[2] = az + abz * v + acz * w;
  return 0;
}

function V(arr, i) { return [arr[3 * i], arr[3 * i + 1], arr[3 * i + 2]]; }
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function angleBetween(a, b) {
  const la = Math.hypot(a[0], a[1], a[2]), lb = Math.hypot(b[0], b[1], b[2]);
  if (!(la > 0 && lb > 0)) return 0;
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
  return Math.acos(Math.max(-1, Math.min(1, c)));
}
