// ============================================================================
// Prueba (Node, sin dependencias) de la distancia exacta por BVH + pseudo-normales.
//   node tools/test-exact-sdf.js [--rapido] [samples/archivo.obj ...]
// --rapido (~10 s en vez de ~65 s): saltea la prueba de la textura ancha, que arma 3 veces los datos de
// 96 copias del blob (490 k triángulos) y se lleva casi todo el tiempo. Para ir probando mientras se
// trabaja; antes de un commit que toque mesh-exact-data.js, el modo completo.
// Compara contra la verdad por fuerza bruta: distancia a TODOS los triángulos y
// signo por winding number. El recorrido en JS (exactSdf) replica el GLSL de
// shader-generator.js línea por línea: si este test pasa, el algoritmo es correcto.
// ============================================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Cargar el módulo ES como script (sin 'export')
const src = fs.readFileSync(path.join(__dirname, '../js/mesh-exact-data.js'), 'utf8').replace(/^export /gm, '');
const ctx = {};
vm.runInNewContext(src + '\nthis.buildExactData = buildExactData; this.createSignedDistance = createSignedDistance; this.buildClusteredMesh = buildClusteredMesh; this.buildSymmetricClusterMesh = buildSymmetricClusterMesh; this.buildInstancedClusterMesh = buildInstancedClusterMesh; this.foldSymmetry = foldSymmetry; this.exactVertTexel = exactVertTexel; this.W = MESH_DATA_WIDTH; this.STACK = MESH_STACK_SIZE;', ctx);

function parseObj(text) {
  const V = [], out = [];
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim().split(/\s+/);
    if (s[0] === 'v') V.push(s.slice(1, 4).map(Number));
    else if (s[0] === 'f') {
      const idx = s.slice(1).map(x => { const i = parseInt(x, 10); return i < 0 ? V.length + i : i - 1; });
      for (let k = 1; k + 1 < idx.length; k++) out.push(...V[idx[0]], ...V[idx[k]], ...V[idx[k + 1]]);
    }
  }
  return new Float32Array(out);
}

// ---------- vectores ----------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const f32 = Math.fround;

// ---------- réplica del GLSL ----------
// Punto más cercano de un triángulo (Ericson, Real-Time Collision Detection 5.1.5).
// feat: 0 cara, 1..3 vértice A/B/C, 4..6 arista AB/BC/CA
function closestPtTri(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return [a, 1];
  const bp = sub(p, b);
  const d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return [b, 2];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return [add(a, mul(ab, d1 / (d1 - d3))), 4];
  const cp = sub(p, c);
  const d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return [c, 3];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return [add(a, mul(ac, d2 / (d2 - d6))), 6];
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) return [add(b, mul(sub(c, b), (d4 - d3) / ((d4 - d3) + (d5 - d6)))), 5];
  const denom = 1 / (va + vb + vc);
  return [add(a, add(mul(ab, vb * denom), mul(ac, vc * denom))), 0];
}

// Réplica de meshExact_<id>: recorrido desde la raíz y, si la pieza más cercana se cruza con otras,
// el mismo recorrido desde la raíz de cada una que contenga a p (adentro de alguna = adentro)
function exactSdf(E, p) {
  const tex = k => [E.data[4 * k], E.data[4 * k + 1], E.data[4 * k + 2], E.data[4 * k + 3]];
  const r0 = exactNearest(E, p, 0);
  const d = Math.sqrt(r0.best);
  let visits = r0.visits;
  if (r0.slot === 0) return { d: r0.side >= 0 ? d : -d, visits };
  let inside = r0.side < 0, mag = d;
  for (let q = 0; q < E.pieceCount; q++) {
    if (q + 1 === r0.slot) continue;
    const e0 = tex(E.pieceBase + 2 * q), e1 = tex(E.pieceBase + 2 * q + 1);
    if ([0, 1, 2].some(i => p[i] < e0[i] || p[i] > e1[i])) continue;
    const rq = exactNearest(E, p, Math.round(e0[3]));
    visits += rq.visits;
    if (rq.side < 0) { inside = true; mag = Math.max(mag, Math.sqrt(rq.best)); }
  }
  return { d: inside ? -mag : mag, visits };
}

function exactNearest(E, p, root) {
  const tex = k => [E.data[4 * k], E.data[4 * k + 1], E.data[4 * k + 2], E.data[4 * k + 3]];
  const boxD2 = (k) => {
    const mn = tex(k), mx = tex(k + 1);
    const q = [0, 1, 2].map(i => Math.max(mn[i] - p[i], 0, p[i] - mx[i]));
    return dot(q, q);
  };
  const stack = [root];
  let best = 1e20, bestCp = null, bestTri = 0, bestFeat = 0;
  let visits = 0;
  while (stack.length) {
    if (stack.length > ctx.STACK) throw new Error('pila desbordada');
    const ni = stack.pop();
    visits++;
    if (boxD2(2 * ni) >= best) continue;
    const n0 = tex(2 * ni), n1 = tex(2 * ni + 1);
    const count = Math.round(n1[3]);
    if (count > 0) {
      const start = Math.round(n0[3]);
      for (let j = 0; j < count; j++) {
        const ti = tex(E.triBase + E.triStride * (start + j));
        const v = i => E.vertBase + 2 * Math.round(ti[i]);
        const a = tex(v(0)).slice(0, 3), b = tex(v(1)).slice(0, 3), c = tex(v(2)).slice(0, 3);
        const [cp, feat] = closestPtTri(p, a, b, c);
        const d = sub(p, cp), d2 = dot(d, d);
        if (d2 < best) { best = d2; bestCp = cp; bestTri = start + j; bestFeat = feat; }
      }
    } else {
      const L = ni + 1, R = Math.round(n0[3]);
      const dl = boxD2(2 * L), dr = boxD2(2 * R);
      // primero el más cercano: se apila último
      if (dl < dr) { stack.push(R, L); } else { stack.push(L, R); }
    }
  }
  const k = E.triBase + E.triStride * bestTri;
  const ti = tex(k), vi = [0, 1, 2].map(i => E.vertBase + 2 * Math.round(ti[i]));
  let n;
  if (bestFeat === 0) {
    const a = tex(vi[0]).slice(0, 3), b = tex(vi[1]).slice(0, 3), c = tex(vi[2]).slice(0, 3);
    n = cross(sub(b, a), sub(c, a));
  } else if (bestFeat <= 3) n = tex(vi[bestFeat - 1] + 1).slice(0, 3); // pseudo-normal del vértice
  else n = tex(k + bestFeat - 3).slice(0, 3);                           // aristas: texels 1..3
  return { best, side: dot(sub(p, bestCp), n), slot: Math.round(ti[3]), visits };
}

// ---------- verdad por fuerza bruta ----------
function bruteSdf(pos, p) {
  let best = 1e20, w = 0;
  for (let o = 0; o + 8 < pos.length; o += 9) {
    const a = [pos[o], pos[o + 1], pos[o + 2]], b = [pos[o + 3], pos[o + 4], pos[o + 5]], c = [pos[o + 6], pos[o + 7], pos[o + 8]];
    if (dot(cross(sub(b, a), sub(c, a)), cross(sub(b, a), sub(c, a))) < 1e-40) continue;
    const [cp] = closestPtTri(p, a, b, c);
    const d = sub(p, cp);
    best = Math.min(best, dot(d, d));
    const A = sub(a, p), B = sub(b, p), C = sub(c, p);
    const la = Math.hypot(...A), lb = Math.hypot(...B), lc = Math.hypot(...C);
    w += 2 * Math.atan2(dot(A, cross(B, C)), la * lb * lc + dot(A, B) * lc + dot(A, C) * lb + dot(B, C) * la);
  }
  return (Math.abs(w) > 2 * Math.PI ? -1 : 1) * Math.sqrt(best);
}

// ---------- réplica del GLSL del "GLSL completo" por clusters (generateMeshClusterFunction) ----------
// Sin normales de arista: si el punto más cercano cae en una arista, las dos caras vecinas empatan
// en distancia y signo(n1·v + n2·v) = signo del término de mayor módulo -> se queda el |s| mayor.
const tieTol = best => best * 1e-4 + 1e-12;
function clusterSdf(M, p) {
  const K = M.clusters.length / 8;
  const C = M.clusters, Vv = M.vertices, Nn = M.vertexNormals, T = M.triangles;
  const boxD2 = c => {
    const o = 8 * c;
    const q = [0, 1, 2].map(i => Math.max(C[o + i] - p[i], 0, p[i] - C[o + 4 + i]));
    return dot(q, q);
  };
  // Celda de la tabla de arranque y recorrido cíclico, como el GLSL
  const G = M.startGrid;
  const g = [0, 1, 2].map(k => {
    const inv = M.startMax[k] > M.startMin[k] ? G / (M.startMax[k] - M.startMin[k]) : 0;
    return Math.min(G - 1, Math.max(0, Math.floor((p[k] - M.startMin[k]) * inv)));
  });
  const startC = M.startCluster[g[0] + G * (g[1] + G * g[2])];
  let tris = 0;
  const slots = M.clusterSlots;
  // Una pasada: clusters [first, first + len) recorridos en forma cíclica desde `from`
  const sweep = (from, first, len) => {
    let best = 1e20, bestS = 0, bestSlot = 0;
    for (let j = 0; j < len; j++) {
      const c = first + (from - first + j) % len;
      if (boxD2(c) > best * 1.0001 + 1e-12) continue; // igual que el GLSL
      const slot = slots ? slots[c] : 0;
      const start = Math.round(C[8 * c + 3]), count = Math.round(C[8 * c + 7]);
      for (let t = 0; t < count; t++) {
        tris++;
        const id = [T[3 * (start + t)], T[3 * (start + t) + 1], T[3 * (start + t) + 2]];
        const P = id.map(i => [Vv[3 * i], Vv[3 * i + 1], Vv[3 * i + 2]]);
        const [cp, feat] = closestPtTri(p, P[0], P[1], P[2]);
        const v = sub(p, cp), d2 = dot(v, v);
        let n;
        if (feat >= 1 && feat <= 3) { const i = id[feat - 1]; n = [Nn[3 * i], Nn[3 * i + 1], Nn[3 * i + 2]]; }
        else { n = cross(sub(P[1], P[0]), sub(P[2], P[0])); const l = Math.hypot(...n); n = mul(n, 1 / l); }
        const s = dot(v, n);
        // Empate con otra pieza: su signo no vale para la pieza anotada (solo baja la distancia)
        if (d2 < best - tieTol(best)) { best = d2; bestS = s; bestSlot = slot; }
        else if (d2 <= best + tieTol(best)) { if (slot === bestSlot && Math.abs(s) > Math.abs(bestS)) bestS = s; best = Math.min(best, d2); }
      }
    }
    return { best, bestS, bestSlot };
  };
  const r0 = sweep(startC, 0, K);
  const d = Math.sqrt(r0.best);
  if (!M.pieces || r0.bestSlot === 0) return { d: (r0.bestS >= 0 ? 1 : -1) * d, tris };
  // Piezas que se cruzan: adentro de alguna que contenga a p = adentro (como meshExact_<id>)
  let inside = r0.bestS < 0, mag = d;
  for (let q = 0; q < M.pieces.length / 8; q++) {
    const e = M.pieces.subarray(8 * q, 8 * q + 8);
    if (q + 1 === r0.bestSlot || [0, 1, 2].some(i => p[i] < e[i] || p[i] > e[4 + i])) continue;
    const rq = sweep(e[3], e[3], e[7]);
    if (rq.bestS < 0) { inside = true; mag = Math.max(mag, Math.sqrt(rq.best)); }
  }
  return { d: inside ? -mag : mag, tris };
}

// ---------- prueba ----------
let rng = 12345;
const rand = () => ((rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

// file: ruta de un .obj, o { name, pos } con los triángulos ya armados
function testFile(file, samples = 3000, flip = false) {
  const pos = typeof file === 'string' ? parseObj(fs.readFileSync(file, 'utf8')) : file.pos;
  const label = typeof file === 'string' ? path.basename(file) : file.name;
  // flip: mismo archivo con el orden de vértices invertido (normales hacia adentro)
  if (flip) for (let i = 0; i < pos.length; i += 9) for (let c = 0; c < 3; c++) { const t = pos[i + 3 + c]; pos[i + 3 + c] = pos[i + 6 + c]; pos[i + 6 + c] = t; }
  const t0 = Date.now();
  const E = ctx.buildExactData(pos);
  const ms = Date.now() - t0;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], pos[i + c]); mx[c] = Math.max(mx[c], pos[i + c]); }
  const size = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]);
  const sd = ctx.createSignedDistance(E);
  const M = ctx.buildClusteredMesh(pos, 16);
  let maxErr = 0, signErr = 0, visitSum = 0, nearCount = 0, moduleDiff = 0;
  let cMaxErr = 0, cSignErr = 0, cTris = 0;
  for (let i = 0; i < samples; i++) {
    let p;
    if (i % 3 === 0) {
      p = [0, 1, 2].map(c => mn[c] - 0.1 * size + rand() * (mx[c] - mn[c] + 0.2 * size));
    } else if (i % 3 === 1) { // cerca de la superficie: un vértice al azar + ruido
      const o = 9 * Math.floor(rand() * (pos.length / 9)) + 3 * Math.floor(rand() * 3);
      p = [0, 1, 2].map(c => pos[o + c] + (rand() - 0.5) * 0.04 * size);
      nearCount++;
    } else { // muy cerca de una arista (el caso del empate entre caras vecinas)
      const o = 9 * Math.floor(rand() * (pos.length / 9)), k = Math.floor(rand() * 3), t = rand();
      const a = [pos[o + 3 * k], pos[o + 3 * k + 1], pos[o + 3 * k + 2]];
      const b = [pos[o + 3 * ((k + 1) % 3)], pos[o + 3 * ((k + 1) % 3) + 1], pos[o + 3 * ((k + 1) % 3) + 2]];
      p = [0, 1, 2].map(c => a[c] + t * (b[c] - a[c]) + (rand() - 0.5) * 0.004 * size);
      nearCount++;
    }
    p = p.map(f32);
    const g = exactSdf(E, p), t = bruteSdf(pos, p), cl = clusterSdf(M, p);
    visitSum += g.visits;
    cTris += cl.tris;
    moduleDiff = Math.max(moduleDiff, Math.abs(sd(p[0], p[1], p[2]) - g.d));
    // Piezas que se cruzan: la fuerza bruta mide hasta las caras enterradas. Afuera tiene que dar igual;
    // adentro el resultado puede ser mayor (más cerca del borde real de la unión), nunca menor
    if (E.pieceCount > 0 && t < 0) maxErr = Math.max(maxErr, Math.max(0, Math.abs(t) - Math.abs(g.d)));
    else maxErr = Math.max(maxErr, Math.abs(Math.abs(g.d) - Math.abs(t)));
    if (Math.sign(g.d) !== Math.sign(t) && Math.abs(t) > 1e-6 * size) signErr++;
    if (E.pieceCount > 0 && t < 0) cMaxErr = Math.max(cMaxErr, Math.max(0, Math.abs(t) - Math.abs(cl.d)), Math.abs(cl.d - g.d));
    else cMaxErr = Math.max(cMaxErr, Math.abs(Math.abs(cl.d) - Math.abs(t)));
    if (Math.sign(cl.d) !== Math.sign(t) && Math.abs(t) > 1e-6 * size) cSignErr++;
  }
  // 1-Lipschitz (lo que hace seguro al raymarching): |f(a) - f(b)| <= |a - b| en pares cercanos
  let lipWorst = 0;
  if (E.pieceCount > 0) {
    for (let i = 0; i < 4000; i++) {
      const a = [0, 1, 2].map(c => f32(mn[c] + rand() * (mx[c] - mn[c])));
      const b = a.map(v => f32(v + (rand() - 0.5) * 0.02 * size));
      const dab = Math.hypot(...sub(a, b));
      if (dab > 0) lipWorst = Math.max(lipWorst, Math.abs(sd(...a) - sd(...b)) / dab);
    }
  }
  console.log(`${label}${flip ? ' (invertida, flipped=' + E.flipped + ')' : ''}${E.parts > 1 ? ` (${E.parts} piezas, ${E.flippedParts} dadas vuelta${E.pieceCount ? `, ${E.pieceCount} se cruzan, pendiente máx. ${lipWorst.toFixed(4)}` : ''})` : ''}: ${E.triCount} tris, ${E.vertexCount} vértices, ${E.nodeCount} nodos, profundidad ${E.depth}, textura ${E.width}x${E.height}, ` +
    `aristas abiertas ${E.openEdges}, no-manifold ${E.nonManifoldEdges}, armado ${ms} ms`);
  console.log(`   ${samples} puntos (${nearCount} cerca de la superficie): error máx |d| ${(maxErr / size).toExponential(2)} del tamaño, ` +
    `signos distintos ${signErr}, nodos visitados en promedio ${(visitSum / samples).toFixed(1)}, módulo vs réplica GLSL ${moduleDiff.toExponential(1)}`);
  console.log(`   GLSL completo por clusters: ${M.clusters.length / 8} clusters, ${M.vertices.length / 3} vértices, ` +
    `error máx ${(cMaxErr / size).toExponential(2)}, signos distintos ${cSignErr}, triángulos evaluados en promedio ${(cTris / samples).toFixed(0)} de ${E.triCount}`);
  return signErr === 0 && maxErr / size < 1e-5 && moduleDiff < 1e-9 * size && cSignErr === 0 && cMaxErr / size < 1e-5 && lipWorst <= 1 + 1e-4;
}

const RAPIDO = process.argv.includes('--rapido');
const files = process.argv.slice(2).filter(a => a !== '--rapido');
const list = files.length ? files : ['samples/chef_hat.obj', 'samples/blob-organic.obj', 'samples/torus-lowpoly.obj', 'samples/l-shape.obj', 'samples/piezas-cruzadas.obj'];
let ok = true;
for (const f of list) ok = testFile(path.resolve(f)) && ok;
if (!files.length) ok = testFile(path.resolve('samples/chef_hat.obj'), 3000, true) && ok;
// Varias piezas con orientaciones distintas: la L y una copia espejada en X SIN reordenar los
// vértices (lo que deja un espejo de escala negativa si nadie lo corrige). La orientación es por
// pieza: el volumen total da ~0 y antes el 52 % de los puntos salía con el signo mal.
if (!files.length) {
  const L = parseObj(fs.readFileSync(path.resolve('samples/l-shape.obj'), 'utf8'));
  const both = new Float32Array(2 * L.length);
  both.set(L);
  for (let i = 0; i < L.length; i += 3) { both[L.length + i] = -L[i] - 0.5; both[L.length + i + 1] = L[i + 1]; both[L.length + i + 2] = L[i + 2]; }
  ok = testFile({ name: 'l-shape + espejo sin reordenar', pos: both }) && ok;
}
// ---------- normales del archivo (sombreado "Del archivo") ----------
// Con cornerNormals la distancia y el signo tienen que ser IDÉNTICOS (solo cambia el sombreado), cada
// esquina tiene que llevar su normal del archivo (texels 9..11, aunque el BVH reordene) y el cluster
// partido por normal tiene que dar la misma distancia.
function parseObjWithNormals(text) {
  const V = [], VN = [], pos = [], nrm = [];
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim().split(/\s+/);
    if (s[0] === 'v') V.push(s.slice(1, 4).map(Number));
    else if (s[0] === 'vn') VN.push(s.slice(1, 4).map(Number));
    else if (s[0] === 'f') {
      const c = s.slice(1).map(x => x.split('/').map(n => parseInt(n, 10) - 1));
      for (let k = 1; k + 1 < c.length; k++) for (const q of [c[0], c[k], c[k + 1]]) { pos.push(...V[q[0]]); nrm.push(...(VN[q[2]] || [0, 0, 0])); }
    }
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm) };
}
function testFileNormals(file) {
  const { pos, nrm } = parseObjWithNormals(fs.readFileSync(file, 'utf8'));
  const E0 = ctx.buildExactData(pos), E1 = ctx.buildExactData(pos, undefined, { cornerNormals: nrm });
  const sd0 = ctx.createSignedDistance(E0), sd1 = ctx.createSignedDistance(E1);
  const M1 = ctx.buildClusteredMesh(pos, 16, { cornerNormals: nrm });
  // normal del archivo de cada esquina, por posición de las 3 esquinas del triángulo
  const want = new Map();
  for (let t = 0; t < pos.length / 9; t++) {
    const key = [0, 1, 2].map(c => [pos[9 * t + 3 * c], pos[9 * t + 3 * c + 1], pos[9 * t + 3 * c + 2]].map(f32).join(',')).sort().join('|');
    want.set(key, [0, 1, 2].map(c => ({ p: [0, 1, 2].map(k => f32(pos[9 * t + 3 * c + k])).join(','), n: [0, 1, 2].map(k => nrm[9 * t + 3 * c + k]) })));
  }
  let badN = 0, worst = 0;
  for (let j = 0; j < E1.triCount; j++) {
    const k = 4 * (E1.triBase + E1.triStride * j + E1.shadeBase);
    const ps = [0, 1, 2].map(c => [0, 1, 2].map(i => E1.data[4 * ctx.exactVertTexel(E1, j, c) + i]).join(','));
    const w = want.get([...ps].sort().join('|'));
    for (let c = 0; c < 3; c++) {
      const n = [0, 1, 2].map(i => E1.data[k + 4 * c + i]);
      const ref = w.find(e => e.p === ps[c]).n;
      const l = Math.hypot(...ref);
      const ang = Math.acos(Math.min(1, Math.max(-1, dot(n, ref) / l))) * 180 / Math.PI;
      worst = Math.max(worst, ang);
      if (ang > 0.05) badN++; // el archivo escribe las normales con 4 decimales y se renormalizan: ~0.02°
    }
  }
  let diff = 0, cdiff = 0;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], pos[i + c]); mx[c] = Math.max(mx[c], pos[i + c]); }
  for (let i = 0; i < 2000; i++) {
    const p = [0, 1, 2].map(c => f32(mn[c] - 0.1 + rand() * (mx[c] - mn[c] + 0.2)));
    const d = sd0(p[0], p[1], p[2]);
    diff = Math.max(diff, Math.abs(sd1(p[0], p[1], p[2]) - d));
    cdiff = Math.max(cdiff, Math.abs(clusterSdf(M1, p).d - d));
  }
  console.log(`${path.basename(file)} con normales del archivo: triStride ${E1.triStride}, esquinas con otra normal ${badN} (peor ${worst.toFixed(3)}°), ` +
    `distancia vs sin normales ${diff.toExponential(1)}, cluster partido ${M1.vertices.length / 3} vértices (sin partir ${ctx.buildClusteredMesh(pos, 16).vertices.length / 3}) vs exacta ${cdiff.toExponential(1)}`);
  return E1.shadeBase > 0 && badN === 0 && diff === 0 && cdiff < 1e-5 && M1.shadeNormals && M1.shadeNormals.length === M1.vertices.length;
}
if (!files.length) ok = testFileNormals(path.resolve('samples/chef_hat.obj')) && ok;

// ---------- colores del archivo ----------
// Color por esquina = función de la posición (así se puede verificar después del reordenamiento y de
// darse vuelta): en buildExactData va en el .w de los texels (rojo 0..2, verde 3..5, azul 6..8), la
// distancia no cambia, el cluster con colores parte vértices y la simetría mide si los colores la respetan.
function testColors(name, pos, colorOf) {
  const col = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) col.set(colorOf(pos[i], pos[i + 1], pos[i + 2]), i);
  const E0 = ctx.buildExactData(pos), E1 = ctx.buildExactData(pos, undefined, { cornerColors: col });
  let bad = 0;
  for (let j = 0; j < E1.triCount; j++) {
    const k = 4 * (E1.triBase + E1.triStride * j + E1.colorBase);
    for (let c = 0; c < 3; c++) {
      const p = [0, 1, 2].map(i => E1.data[4 * ctx.exactVertTexel(E1, j, c) + i]);
      const got = [0, 1, 2].map(i => E1.data[k + 4 * c + i]);
      const want = colorOf(...p).map(f32);
      if (got.some((g, i) => Math.abs(g - want[i]) > 1e-6)) bad++;
    }
  }
  const sd0 = ctx.createSignedDistance(E0), sd1 = ctx.createSignedDistance(E1);
  let diff = 0;
  for (let i = 0; i < 1000; i++) {
    const p = [0, 1, 2].map(() => f32((rand() - 0.5) * 4));
    diff = Math.max(diff, Math.abs(sd1(...p) - sd0(...p)));
  }
  const M = ctx.buildClusteredMesh(pos, 16, { cornerColors: col });
  let vbad = 0;
  for (let v = 0; v < M.vertices.length / 3; v++) {
    const want = colorOf(M.vertices[3 * v], M.vertices[3 * v + 1], M.vertices[3 * v + 2]).map(f32);
    if (want.some((w, i) => Math.abs(M.vertexColors[3 * v + i] - w) > 1e-6)) vbad++;
  }
  const sym = ctx.buildSymmetricClusterMesh(pos, 16, { cornerColors: col });
  const se = sym ? sym.symmetry.colorErr : null;
  console.log(`${name} con colores: esquinas con otro color ${bad}, vértices del cluster con otro color ${vbad} (${M.vertices.length / 3} vértices), ` +
    `distancia vs sin colores ${diff.toExponential(1)}, error de color de la simetría ${se === null ? '-' : se.toFixed(4)}`);
  return { ok: bad === 0 && vbad === 0 && diff === 0 && !!M.vertexColors, symColorErr: se };
}
// ---------- textura: UV por esquina, capa y densidad (2 texels desde uvBase) ----------
// UV = función de la posición (planar) para verificar después del reordenamiento y de darse vuelta;
// capa = 1 en la mitad x > 0, -1 en el resto; densidad = UV por unidad (planar 1:1 con escala s -> s).
function testUVs(name, pos, withNormals) {
  const s = 0.5, uvOf = (x, y) => [s * x, s * y];
  const uvs = new Float32Array(pos.length / 9 * 6), layers = new Int16Array(pos.length / 9);
  for (let t = 0; t < pos.length / 9; t++) {
    for (let c = 0; c < 3; c++) uvs.set(uvOf(pos[9 * t + 3 * c], pos[9 * t + 3 * c + 1]), 6 * t + 2 * c);
    layers[t] = pos[9 * t] > 0 ? 1 : -1;
  }
  const nrm = withNormals ? new Float32Array(pos.length).fill(0) : null;
  const E = ctx.buildExactData(pos, undefined, { cornerUVs: uvs, triLayers: layers, cornerNormals: nrm });
  let bad = 0, badDensity = 0;
  for (let j = 0; j < E.triCount; j++) {
    const k = 4 * (E.triBase + E.triStride * j);
    const P = [0, 1, 2].map(c => [0, 1, 2].map(i => E.data[4 * ctx.exactVertTexel(E, j, c) + i]));
    const t0 = [0, 1, 2, 3].map(i => E.data[k + 4 * E.uvBase + i]), t1 = [0, 1, 2, 3].map(i => E.data[k + 4 * (E.uvBase + 1) + i]);
    const got = [[t0[0], t0[1]], [t0[2], t0[3]], [t1[0], t1[1]]];
    for (let c = 0; c < 3; c++) { const w = uvOf(P[c][0], P[c][1]).map(f32); if (Math.abs(got[c][0] - w[0]) > 1e-6 || Math.abs(got[c][1] - w[1]) > 1e-6) bad++; }
    if (t1[2] !== (P[0][0] > 0 ? 1 : -1)) bad++;
    // densidad planar: sqrt(área UV / área) = s · sqrt(|cos| de la normal con Z); en caras paralelas a XY es s
    const n = cross(sub(P[1], P[0]), sub(P[2], P[0])), cz = Math.abs(n[2]) / Math.hypot(...n);
    if (Math.abs(t1[3] - s * Math.sqrt(cz)) > 1e-5) badDensity++;
  }
  console.log(`${name} con UV${withNormals ? ' + normales' : ''}: triStride ${E.triStride}, uvBase ${E.uvBase}, esquinas/capas mal ${bad}, densidad mal ${badDensity}`);
  return bad === 0 && badDensity === 0 && E.uvBase === (withNormals ? 7 : 4) && E.triStride === E.uvBase + 2;
}
if (!files.length) {
  const L = parseObj(fs.readFileSync(path.resolve('samples/l-shape.obj'), 'utf8'));
  ok = testUVs('l-shape.obj', L, false) && ok;
  // con el orden invertido (se da vuelta: las UV tienen que seguir a sus esquinas) y normales del archivo
  const Lrev = new Float32Array(L.length);
  for (let t = 0; t < L.length; t += 9) { Lrev.set(L.subarray(t, t + 3), t); Lrev.set(L.subarray(t + 6, t + 9), t + 3); Lrev.set(L.subarray(t + 3, t + 6), t + 6); }
  ok = testUVs('l-shape.obj invertida', Lrev, true) && ok;
}

if (!files.length) {
  const torus = parseObj(fs.readFileSync(path.resolve('samples/torus-lowpoly.obj'), 'utf8'));
  // Simétrico (depende de la altura y del radio): la simetría del toro tiene que dar error de color 0
  const a = testColors('torus-lowpoly.obj (colores simétricos)', torus, (x, y, z) => [0.5 + y, Math.hypot(x, z) / 2, 0.25]);
  // Asimétrico (depende de x): la simetría tiene que detectarlo
  const b = testColors('torus-lowpoly.obj (colores asimétricos)', torus, (x, y, z) => [x > 0.5 ? 1 : 0, 0.5, 0.5]);
  ok = a.ok && b.ok && a.symColorErr !== null && a.symColorErr < 1e-4 && b.symColorErr > 0.5 && ok;
}

// ---------- simetría: plegar + cuña (réplica del GLSL) contra fuerza bruta de la malla completa ----------
// En mallas simétricas de verdad debe dar lo mismo; en chef_hat (casi simétrico) solo se informa el error.
function testSymmetry(file, mustBeExact) {
  const pos = parseObj(fs.readFileSync(file, 'utf8'));
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], pos[i + c]); mx[c] = Math.max(mx[c], pos[i + c]); }
  for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) pos[i + c] -= (mn[c] + mx[c]) / 2;
  const r = ctx.buildSymmetricClusterMesh(pos);
  if (!r) { console.log(`${path.basename(file)} simetría: ninguna`); return !mustBeExact; }
  const S = r.symmetry, size = S.size;
  let maxErr = 0, signErr = 0;
  const q = [0, 0, 0];
  for (let i = 0; i < 2000; i++) {
    const o = 9 * Math.floor(rand() * (pos.length / 9));
    const p = i % 2 ? [0, 1, 2].map(c => pos[o + c] + (rand() - 0.5) * 0.04 * size) : [0, 1, 2].map(c => -0.6 * size + rand() * 1.2 * size);
    ctx.foldSymmetry(S, p[0], p[1], p[2], q);
    const d = clusterSdf(r.cluster, q.slice()).d, t = bruteSdf(pos, p);
    maxErr = Math.max(maxErr, Math.abs(d - t));
    if (Math.sign(d) !== Math.sign(t) && Math.abs(t) > 1e-6 * size) signErr++;
  }
  console.log(`${path.basename(file)} simetría: ${S.n} pliegues ${S.axis}${S.mirror ? ' + espejo' : ''}, ${S.keptTriangles} de ${S.totalTriangles} triángulos, ` +
    `error máx ${(maxErr / size).toExponential(2)} del tamaño (módulo: ${(S.maxErr / size).toExponential(2)}), signos distintos ${signErr}`);
  return !mustBeExact || (maxErr / size < 1e-5 && signErr === 0);
}
// ---------- textura más ancha (mallas que no entran con 1024 de ancho) ----------
// Con un límite de GPU chico el ancho se duplica hasta que el alto entra; el orden lineal de los texels
// no cambia (el GLSL lee ivec2(k & (ancho - 1), k >> log2(ancho))), así que los datos tienen que ser
// los mismos que con 1024 de ancho. Sin lugar ni con el ancho máximo: fits = false.
function testWideTexture(file) {
  // 96 copias separadas de la malla: > 2 M texels, no entran en 1024 × 2048
  const one = parseObj(fs.readFileSync(file, 'utf8'));
  const pos = new Float32Array(one.length * 96);
  for (let c = 0; c < 96; c++) for (let i = 0; i < one.length; i++) pos[c * one.length + i] = one[i] + (i % 3 === 0 ? 3 * c : 0);
  const A = ctx.buildExactData(pos);
  const max = 2048; // con 1024 de ancho no entra en 2048 de alto: tiene que crecer
  const B = ctx.buildExactData(pos, undefined, { maxTextureSize: max });
  // el ancho mínimo (potencia de 2) que deja el alto dentro del límite
  let same = B.fits && B.width === 1 << B.widthLog2 && B.height <= max && B.width > A.width && (B.width / 2) * max < A.texels;
  for (let i = 0; same && i < 4 * A.texels; i++) if (A.data[i] !== B.data[i]) same = false;
  const C = ctx.buildExactData(pos, undefined, { maxTextureSize: 16 });
  console.log(`${path.basename(file)} textura ancha: ${A.width}x${A.height} -> ${B.width}x${B.height} con máximo ${max}, mismos datos: ${same}; con máximo 16 fits = ${C.fits}`);
  return same && !C.fits;
}
// ---------- cerrar agujeros ----------
// caja-abierta.obj: caja 3 × 1,5 × 3 sin el anillo de arriba (agujero con una isla adentro) y sin el centro
// de abajo. Con closeHoles tiene que quedar cerrada y dar la distancia de la caja analítica; sin
// closeHoles el signo falla. También el "GLSL completo" (clusters) con los agujeros rellenos.
function testHoles(file) {
  const pos = parseObj(fs.readFileSync(file, 'utf8'));
  const box = p => {
    const q = [0, 1, 2].map(c => Math.abs(p[c] - [1.5, 0.75, 1.5][c]) - [1.5, 0.75, 1.5][c]);
    return Math.hypot(...q.map(x => Math.max(x, 0))) + Math.min(Math.max(...q), 0);
  };
  const E0 = ctx.buildExactData(pos), E1 = ctx.buildExactData(pos, undefined, { closeHoles: true });
  const M = ctx.buildClusteredMesh(pos, 16, { closeHoles: true });
  let err = 0, signs = 0, signs0 = 0, cerr = 0;
  for (let i = 0; i < 3000; i++) {
    const p = [0, 1, 2].map(c => f32(-0.5 + rand() * [4, 2.5, 4][c]));
    const t = box(p), d = exactSdf(E1, p).d, d0 = exactSdf(E0, p).d;
    err = Math.max(err, Math.abs(d - t));
    if (Math.abs(t) > 1e-6 && Math.sign(d) !== Math.sign(t)) signs++;
    if (Math.abs(t) > 1e-6 && Math.sign(d0) !== Math.sign(t)) signs0++;
    cerr = Math.max(cerr, Math.abs(clusterSdf(M, p).d - t));
  }
  const H = E1.holes;
  console.log(`${path.basename(file)} cerrar agujeros: ${H.filled} bucles (${H.triangles} triángulos, quedan ${H.left}), aristas abiertas ${E0.openEdges} -> ${E1.openEdges}, ` +
    `error máx ${err.toExponential(1)}, signos distintos ${signs} (sin cerrar: ${signs0}), clusters ${cerr.toExponential(1)}`);
  return H.filled === 3 && H.left === 0 && E1.openEdges === 0 && E1.nonManifoldEdges === 0 && err < 1e-5 && signs === 0 && signs0 > 0 && cerr < 1e-5 && M.openEdges === 0;
}
// tapa-torcida.obj: vaso con el borde a 1,5 + 0,15·sin(3θ). La tapa ideal es la membrana
// y = 1,5 + 0,15·(3x²z − z³). Se mide la altura y la normal de la tapa en una grilla de puntos
// (bisección de la distancia en vertical), con los puntos interiores (por defecto) y sin ellos
// (refineHoles: false, el corte de orejas solo). También: cerrada, signo y pendiente <= 1.
function testWavyLid(file) {
  const pos = parseObj(fs.readFileSync(file, 'utf8'));
  const lid = (x, z) => 1.5 + 0.15 * (3 * x * x * z - z * z * z);
  const lidN = (x, z) => { const n = [-0.9 * x * z, 1, -0.45 * (x * x - z * z)], l = Math.hypot(...n); return n.map(c => c / l); };
  const measure = E => {
    let hMax = 0, aMax = 0, aSum = 0, n = 0;
    for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) {
      const x = i * 0.1, z = j * 0.1;
      if (Math.hypot(x, z) > 0.85) continue;
      let lo = 0.9, hi = 2.0;
      for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (exactSdf(E, [x, m, z]).d < 0) lo = m; else hi = m; }
      const y = (lo + hi) / 2, e = 1e-3;
      const g = [0, 1, 2].map(c => { const a = [x, y, z], b = [x, y, z]; a[c] += e; b[c] -= e; return exactSdf(E, a).d - exactSdf(E, b).d; });
      const gl = Math.hypot(...g), t = lidN(x, z);
      const ang = Math.acos(Math.min(1, Math.max(-1, (g[0] * t[0] + g[1] * t[1] + g[2] * t[2]) / gl))) * 180 / Math.PI;
      hMax = Math.max(hMax, Math.abs(y - lid(x, z))); aMax = Math.max(aMax, ang); aSum += ang; n++;
    }
    return { hMax, aMax, aMean: aSum / n };
  };
  const t0 = Date.now();
  const E = ctx.buildExactData(pos, undefined, { closeHoles: true });
  const ms = Date.now() - t0;
  const E0 = ctx.buildExactData(pos, undefined, { closeHoles: true, refineHoles: false });
  const m = measure(E), m0 = measure(E0);
  // Signo lejos de la tapa y pendiente en pares cercanos
  let signs = 0, slope = 0;
  for (let i = 0; i < 3000; i++) {
    const p = [-1.3 + 2.6 * rand(), -0.3 + 2.3 * rand(), -1.3 + 2.6 * rand()];
    const r = Math.hypot(p[0], p[2]), top = lid(p[0], p[2]);
    const inside = r < 1 && p[1] > 0 && p[1] < top;
    const margin = Math.min(Math.abs(r - 1), Math.abs(p[1]), Math.abs(p[1] - top));
    const d = exactSdf(E, p).d;
    if (margin > 0.03 && (d < 0) !== inside) signs++;
    const q = p.map(c => c + (rand() - 0.5) * 0.02);
    slope = Math.max(slope, Math.abs(d - exactSdf(E, q).d) / Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
  }
  const H = E.holes;
  const f = v => v.toFixed(4), g = v => v.toFixed(1);
  console.log(`${path.basename(file)} tapa torcida: ${H.steiner} puntos interiores en ${H.refined} agujero(s), ${E.triCount} triángulos (sin puntos ${E0.triCount}), ${ms} ms; ` +
    `altura vs membrana máx ${f(m.hMax)} (sin puntos ${f(m0.hMax)}), normal máx ${g(m.aMax)}° media ${g(m.aMean)}° (sin puntos ${g(m0.aMax)}° / ${g(m0.aMean)}°), ` +
    `aristas abiertas ${E.openEdges}, no-manifold ${E.nonManifoldEdges}, signos distintos ${signs}, pendiente máx ${slope.toFixed(4)}`);
  return H.refined === 1 && H.steiner > 0 && E.openEdges === 0 && E.nonManifoldEdges === 0 && signs === 0 && slope < 1.0001 &&
    m.hMax < 0.015 && m.aMax < 15 && m.aMax < m0.aMax / 2 && m.aMean < m0.aMean / 3 && m.hMax < m0.hMax / 5;
}
if (!files.length) {
  ok = testHoles(path.resolve('samples/caja-abierta.obj')) && ok;
  ok = testWavyLid(path.resolve('samples/tapa-torcida.obj')) && ok;
  // No se puede achicar: el ancho arranca en min(1024, máximo) y no pasa el máximo, así que solo crece
  // con un máximo > 1024 y más de 2 M texels
  if (RAPIDO) console.log('blob-organic.obj textura ancha: salteada (--rapido)');
  else ok = testWideTexture(path.resolve('samples/blob-organic.obj')) && ok;
  ok = testSymmetry(path.resolve('samples/torus-lowpoly.obj'), true) && ok;
  ok = testSymmetry(path.resolve('samples/l-shape.obj'), true) && ok;
  ok = testSymmetry(path.resolve('samples/chef_hat.obj'), false) && ok;
}

// ---------- instancias (generateMeshClusterFunction con info.instances) ----------
// Réplica del GLSL: copias en forma cíclica desde la de la celda de p; cada una, si su caja puede
// mejorar el resultado, lleva p a su marco (Rᵀ (p - t)) y barre los clusters de su prototipo.
// Resultado = mínimo de las distancias con signo de las copias (unión).
function instancedSdf(I, p) {
  const M = I.cluster, L = I.instances.list, NI = L.length;
  const G = M.startGrid;
  const g = [0, 1, 2].map(k => {
    const inv = M.startMax[k] > M.startMin[k] ? G / (M.startMax[k] - M.startMin[k]) : 0;
    return Math.min(G - 1, Math.max(0, Math.floor((p[k] - M.startMin[k]) * inv)));
  });
  const s0 = I.instances.startInstance[g[0] + G * (g[1] + G * g[2])];
  let res = 1e20, tris = 0;
  for (let j = 0; j < NI; j++) {
    const it = L[(s0 + j) % NI];
    const q = [0, 1, 2].map(c => Math.max(it.min[c] - p[c], 0, p[c] - it.max[c]));
    const bd2 = dot(q, q);
    if (bd2 > 0 && (res <= 0 || bd2 > res * res)) continue;
    const d = sub(p, it.t);
    const pl = [0, 1, 2].map(c => it.R[c] * d[0] + it.R[3 + c] * d[1] + it.R[6 + c] * d[2]); // Rᵀ d
    const r = clusterSweep(M, pl, it.c0, it.c0, it.cn);
    tris += r.tris;
    res = Math.min(res, (r.bestS >= 0 ? 1 : -1) * Math.sqrt(r.best));
  }
  return { d: res, tris };
}
function clusterSweep(M, p, from, first, len) {
  const C = M.clusters, Vv = M.vertices, Nn = M.vertexNormals, T = M.triangles;
  let best = 1e20, bestS = 0, tris = 0;
  for (let j = 0; j < len; j++) {
    const c = first + (from - first + j) % len;
    const o = 8 * c;
    const q = [0, 1, 2].map(i => Math.max(C[o + i] - p[i], 0, p[i] - C[o + 4 + i]));
    if (dot(q, q) > best * 1.0001 + 1e-12) continue;
    const start = Math.round(C[o + 3]), count = Math.round(C[o + 7]);
    for (let t = 0; t < count; t++) {
      tris++;
      const id = [T[3 * (start + t)], T[3 * (start + t) + 1], T[3 * (start + t) + 2]];
      const P = id.map(i => [Vv[3 * i], Vv[3 * i + 1], Vv[3 * i + 2]]);
      const [cp, feat] = closestPtTri(p, P[0], P[1], P[2]);
      const v = sub(p, cp), d2 = dot(v, v);
      let n;
      if (feat >= 1 && feat <= 3) { const i = id[feat - 1]; n = [Nn[3 * i], Nn[3 * i + 1], Nn[3 * i + 2]]; }
      else { n = cross(sub(P[1], P[0]), sub(P[2], P[0])); n = mul(n, 1 / Math.hypot(...n)); }
      const sv = dot(v, n);
      if (d2 < best - tieTol(best)) { best = d2; bestS = sv; }
      else if (d2 <= best + tieTol(best)) { if (Math.abs(sv) > Math.abs(bestS)) bestS = sv; best = Math.min(best, d2); }
    }
  }
  return { best, bestS, tris };
}
function testInstances(file) {
  const pos = parseObj(fs.readFileSync(file, 'utf8'));
  const t0 = Date.now();
  const I = ctx.buildInstancedClusterMesh(pos, 16);
  const ms = Date.now() - t0;
  if (!I) { console.log(path.basename(file) + ' instancias: no se detectaron'); return false; }
  const S = I.instances;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], pos[i + c]); mx[c] = Math.max(mx[c], pos[i + c]); }
  const size = S.size;
  let maxOut = 0, inLow = 0, signs = 0, tris = 0, lip = 0;
  const N = 3000;
  const pts = [];
  for (let i = 0; i < N; i++) {
    let p;
    if (i % 2) { const o = 9 * Math.floor(rand() * (pos.length / 9)); p = [0, 1, 2].map(c => pos[o + c] + (rand() - 0.5) * 0.04 * size); }
    else p = [0, 1, 2].map(c => mn[c] - 0.05 * size + rand() * (mx[c] - mn[c] + 0.1 * size));
    p = p.map(f32);
    const r = instancedSdf(I, p), t = bruteSdf(pos, p);
    tris += r.tris;
    pts.push([p, r.d]);
    if (Math.sign(r.d) !== Math.sign(t) && Math.abs(t) > 1e-5 * size) signs++;
    if (t > 0) maxOut = Math.max(maxOut, Math.abs(r.d - t));
    else inLow = Math.max(inLow, Math.abs(t) - Math.abs(r.d)); // adentro: nunca menor que la fuerza bruta
  }
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const [a, da] = pts[i], b = a.map(v => f32(v + (rand() - 0.5) * 0.02 * size));
    const db = instancedSdf(I, b).d, dab = Math.hypot(...sub(a, b));
    if (dab > 0) lip = Math.max(lip, Math.abs(da - db) / dab);
  }
  console.log(`${path.basename(file)} instancias: ${S.list.length} copias de ${S.prototypes} piezas, ${S.uniqueTriangles} de ${S.totalTriangles} triángulos, ajuste máx. ${(S.maxErr / size).toExponential(1)} del tamaño, armado ${ms} ms`);
  console.log(`   ${N} puntos: error afuera ${(maxOut / size).toExponential(1)}, adentro menor que la fuerza bruta ${(inLow / size).toExponential(1)}, signos distintos ${signs}, pendiente máx. ${lip.toFixed(4)}, triángulos evaluados en promedio ${(tris / N).toFixed(0)}`);
  // ajuste de 1e-6 del tamaño: la geometría de las copias se mueve a lo sumo eso
  return signs === 0 && maxOut / size < 1e-5 && inLow / size < 1e-5 && lip <= 1 + 1e-3;
}
if (!files.length) {
  ok = testInstances(path.resolve('samples/instancias.obj')) && ok;
  // Sin copias: no tiene que proponer instancias
  const none = ['samples/chef_hat.obj', 'samples/piezas-cruzadas.obj'].filter(f => ctx.buildInstancedClusterMesh(parseObj(fs.readFileSync(path.resolve(f), 'utf8')), 16));
  console.log('sin instancias donde no hay copias: ' + (none.length ? 'FALLÓ en ' + none.join(', ') : 'ok'));
  ok = !none.length && ok;
}
console.log(ok ? 'OK' : 'FALLÓ');
process.exit(ok ? 0 : 1);
