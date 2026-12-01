// ============================================================================
// Prueba (Node, sin dependencias) de la distancia exacta por BVH + pseudo-normales.
//   node tools/test-exact-sdf.js [samples/archivo.obj ...]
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
vm.runInNewContext(src + '\nthis.buildExactData = buildExactData; this.createSignedDistance = createSignedDistance; this.buildClusteredMesh = buildClusteredMesh; this.buildSymmetricClusterMesh = buildSymmetricClusterMesh; this.foldSymmetry = foldSymmetry; this.W = MESH_DATA_WIDTH; this.STACK = MESH_STACK_SIZE;', ctx);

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

function exactSdf(E, p) {
  const tex = k => [E.data[4 * k], E.data[4 * k + 1], E.data[4 * k + 2], E.data[4 * k + 3]];
  const boxD2 = (k) => {
    const mn = tex(k), mx = tex(k + 1);
    const q = [0, 1, 2].map(i => Math.max(mn[i] - p[i], 0, p[i] - mx[i]));
    return dot(q, q);
  };
  const stack = [0];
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
        const k = E.triBase + 9 * (start + j);
        const a = tex(k).slice(0, 3), b = tex(k + 1).slice(0, 3), c = tex(k + 2).slice(0, 3);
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
  const k = E.triBase + 9 * bestTri;
  let n;
  if (bestFeat === 0) {
    const a = tex(k).slice(0, 3), b = tex(k + 1).slice(0, 3), c = tex(k + 2).slice(0, 3);
    n = cross(sub(b, a), sub(c, a));
  } else if (bestFeat <= 3) n = tex(k + 2 + bestFeat).slice(0, 3);   // 3..5
  else n = tex(k + 2 + bestFeat).slice(0, 3);                          // 6..8
  const s = dot(sub(p, bestCp), n) >= 0 ? 1 : -1;
  return { d: s * Math.sqrt(best), visits };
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
  let best = 1e20, bestS = 0, tris = 0;
  for (let j = 0; j < K; j++) {
    const c = (startC + j) % K;
    if (boxD2(c) > best * 1.0001 + 1e-12) continue; // igual que el GLSL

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
      if (d2 < best - tieTol(best)) { best = d2; bestS = s; }
      else if (d2 <= best + tieTol(best)) { if (Math.abs(s) > Math.abs(bestS)) bestS = s; best = Math.min(best, d2); }
    }
  }
  return { d: (bestS >= 0 ? 1 : -1) * Math.sqrt(best), tris };
}

// ---------- prueba ----------
let rng = 12345;
const rand = () => ((rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

function testFile(file, samples = 3000, flip = false) {
  const pos = parseObj(fs.readFileSync(file, 'utf8'));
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
    maxErr = Math.max(maxErr, Math.abs(Math.abs(g.d) - Math.abs(t)));
    if (Math.sign(g.d) !== Math.sign(t) && Math.abs(t) > 1e-6 * size) signErr++;
    cMaxErr = Math.max(cMaxErr, Math.abs(Math.abs(cl.d) - Math.abs(t)));
    if (Math.sign(cl.d) !== Math.sign(t) && Math.abs(t) > 1e-6 * size) cSignErr++;
  }
  console.log(`${path.basename(file)}${flip ? ' (invertida, flipped=' + E.flipped + ')' : ''}: ${E.triCount} tris, ${E.vertexCount} vértices, ${E.nodeCount} nodos, profundidad ${E.depth}, textura ${E.width}x${E.height}, ` +
    `aristas abiertas ${E.openEdges}, no-manifold ${E.nonManifoldEdges}, armado ${ms} ms`);
  console.log(`   ${samples} puntos (${nearCount} cerca de la superficie): error máx |d| ${(maxErr / size).toExponential(2)} del tamaño, ` +
    `signos distintos ${signErr}, nodos visitados en promedio ${(visitSum / samples).toFixed(1)}, módulo vs réplica GLSL ${moduleDiff.toExponential(1)}`);
  console.log(`   GLSL completo por clusters: ${M.clusters.length / 8} clusters, ${M.vertices.length / 3} vértices, ` +
    `error máx ${(cMaxErr / size).toExponential(2)}, signos distintos ${cSignErr}, triángulos evaluados en promedio ${(cTris / samples).toFixed(0)} de ${E.triCount}`);
  return signErr === 0 && maxErr / size < 1e-5 && moduleDiff < 1e-9 * size && cSignErr === 0 && cMaxErr / size < 1e-5;
}

const files = process.argv.slice(2);
const list = files.length ? files : ['samples/chef_hat.obj', 'samples/blob-organic.obj', 'samples/torus-lowpoly.obj', 'samples/l-shape.obj'];
let ok = true;
for (const f of list) ok = testFile(path.resolve(f)) && ok;
if (!files.length) ok = testFile(path.resolve('samples/chef_hat.obj'), 3000, true) && ok;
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
if (!files.length) {
  ok = testSymmetry(path.resolve('samples/torus-lowpoly.obj'), true) && ok;
  ok = testSymmetry(path.resolve('samples/l-shape.obj'), true) && ok;
  ok = testSymmetry(path.resolve('samples/chef_hat.obj'), false) && ok;
}
console.log(ok ? 'OK' : 'FALLÓ');
process.exit(ok ? 0 : 1);
