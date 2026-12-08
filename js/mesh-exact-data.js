// ============================================================================
// IQ-SDF SUPREME ENGINE — Datos para la distancia EXACTA a una malla en GPU
// (ES module, lo importa sdf-bake-worker.js; sin dependencias).
//
// Empaqueta en una sola textura RGBA32F de MESH_DATA_WIDTH texels de ancho (o más: se duplica hasta
// que el alto entre en maxTextureSize; mallas de millones de triángulos):
//   - un BVH (nodos de 2 texels), recorrido en el shader con una pila;
//   - los vértices (soldados) una sola vez: posición + pseudo-normal (2 texels cada uno);
//   - los triángulos reordenados por hoja (4 texels o más): índices de vértice + pseudo-normales de arista.
// El signo sale de la pseudo-normal ponderada por ángulo del elemento más cercano
// (cara, arista o vértice; Bærentzen y Aanæs 2005): es exacto en mallas cerradas.
//
// Layout (k = índice de texel; en GLSL: ivec2(k & (width - 1), k >> widthLog2)):
//   nodo i:   k = 2i     -> (min.xyz, a)       a = primer triángulo (hoja) | hijo derecho (interno)
//             k = 2i + 1 -> (max.xyz, n)       n = cantidad de triángulos (hoja) | 0 (interno; hijo izquierdo = i + 1)
//   vért. i:  k = vertBase + 2i     -> (posición.xyz, 0)
//             k = vertBase + 2i + 1 -> (pseudo-normal.xyz, 0)
//   tri j:    k = triBase + triStride·j + 0    -> (índice de A, de B, de C, slot) (floats: exactos hasta 2^24;
//                                                 slot = pieza que se cruza con otra, 1..pieceCount, o 0)
//                                         + 1..3 -> pseudo-normales de las aristas AB, BC, CA
//                    + shadeBase..+2 (solo con cornerNormals): normales del archivo en A, B, C (sombreado)
//                    + colorBase..+2 (solo con cornerColors): color sRGB de la esquina A, B, C (.rgb)
//                    + uvBase..uvBase+1 (solo con cornerUVs):
//                      (uA, vA, uB, vB), (uC, vC, capa de textura o -1, densidad de UV = UV por unidad)
//                    Las bases opcionales valen 0 cuando no están; triStride = 4 + 3 + 3 + 2 como mucho.
//   pieza q:  k = pieceBase + 2q     -> (min.xyz, nodo raíz de su subárbol)
//             k = pieceBase + 2q + 1 -> (max.xyz, 0)
//             Piezas cerradas que se cruzan, se tocan o se contienen (detectOverlaps). Cada una es un
//             subárbol del BVH; el signo se toma de la unión (createSignedDistance).
// Antes cada triángulo repetía sus 3 vértices y sus 3 normales de vértice (9 texels): con millones de
// triángulos (escaneos) el formato indexado ocupa ~40 % menos y la distancia es la misma.
// Coordenadas del editor (las mismas que la grilla).
// ============================================================================

export const MESH_DATA_WIDTH = 1024;          // ancho mínimo (potencia de 2)
export const MESH_DATA_MAX_TEXTURE_SIZE = 16384; // si quien llama no pasa el de su GPU
export const MESH_LEAF_SIZE = 4;
export const MESH_STACK_SIZE = 48;
const START_GRID = 4; // celdas por eje de la tabla de arranque de buildClusteredMesh

/**
 * positions: Float32Array de triángulos sin indexar (coordenadas del editor).
 * cornerNormals: normales del archivo, una por esquina (mismo orden que positions), o null. Solo
 *   sirven para sombrear: el signo sigue saliendo de las pseudo-normales. Una esquina sin normal
 *   (0, 0, 0) usa la de la cara; siguen al triángulo si se da vuelta o se reordena.
 * cornerColors: color sRGB por esquina (mismo orden), o null. Agrega 3 texels por triángulo
 *   (colorBase) y devuelve hasColors = true.
 * cornerUVs (2 por esquina) + triLayers (capa por triángulo, -1 = sin textura): textura de color.
 *   Agrega 2 texels por triángulo y devuelve uvBase (o 0 sin textura).
 * closeHoles: rellena los agujeros (bordes abiertos) antes de todo (ver fillHoles); devuelve holes =
 *   { filled, triangles, left }. Los triángulos agregados no tienen textura (capa -1).
 * Para leer los datos desde JS: exactVertTexel(E, j, c) (vértice de una esquina).
 */
export function buildExactData(positions, leafSize = MESH_LEAF_SIZE, { orient = true, cornerNormals = null, cornerColors = null, cornerUVs = null, triLayers = null, maxTextureSize = MESH_DATA_MAX_TEXTURE_SIZE, closeHoles = false, refineHoles = true } = {}) {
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
  const cornerN = cornerNormals ? [] : null; // 9 por triángulo válido
  const cornerC = cornerColors ? [] : null;
  const cornerT = cornerUVs && triLayers ? [] : null; // 7 por triángulo: 6 UV + capa
  for (let o = 0; o + 8 < positions.length; o += 9) {
    const ia = weld(o), ib = weld(o + 3), ic = weld(o + 6);
    if (ia === ib || ib === ic || ia === ic) continue;
    const n = cross(sub(V(verts, ib), V(verts, ia)), sub(V(verts, ic), V(verts, ia)));
    const len = Math.hypot(n[0], n[1], n[2]);
    if (!(len > 1e-20)) continue;
    tris.push(ia, ib, ic);
    faceN.push(n[0] / len, n[1] / len, n[2] / len);
    if (cornerC) for (let c = 0; c < 9; c++) cornerC.push(cornerColors[o + c]);
    if (cornerT) { for (let c = 0; c < 6; c++) cornerT.push(cornerUVs[o / 9 * 6 + c]); cornerT.push(triLayers[o / 9]); }
    if (cornerN) {
      for (let c = 0; c < 3; c++) {
        const q = o + 3 * c, l = Math.hypot(cornerNormals[q], cornerNormals[q + 1], cornerNormals[q + 2]);
        if (l > 1e-6) cornerN.push(cornerNormals[q] / l, cornerNormals[q + 1] / l, cornerNormals[q + 2] / l);
        else cornerN.push(n[0] / len, n[1] / len, n[2] / len);
      }
    }
  }
  if (tris.length === 0) throw new Error('La malla no tiene triángulos válidos.');
  const holes = closeHoles ? fillHoles(verts, tris, faceN, cornerN, cornerC, cornerT, refineHoles) : null;
  const triCount = tris.length / 3;

  // 2b. Orientación: el signo por pseudo-normal supone normales hacia afuera. Se decide POR PIEZA
  // (componente conexa): un archivo puede traer piezas bien orientadas junto a otras invertidas
  // (p. ej. un espejo con escala negativa), y el volumen total no alcanza para verlo.
  //  - pieza cerrada (cada arista en 2 triángulos): volumen con signo negativo -> se da vuelta;
  //  - pieza abierta: su volumen no significa nada; sigue al volumen total (criterio anterior).
  // Con una sola pieza da lo mismo que antes. orient: false para un pedazo abierto ya orientado (simetría).
  const parent = new Int32Array(verts.length / 3);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (let t = 0; t < triCount; t++) {
    const r = find(tris[3 * t]);
    parent[find(tris[3 * t + 1])] = r;
    parent[find(tris[3 * t + 2])] = find(r);
  }
  const edgeUse = new Map();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const a = tris[3 * t + k], b = tris[3 * t + (k + 1) % 3];
      const key = a < b ? a + ',' + b : b + ',' + a;
      edgeUse.set(key, (edgeUse.get(key) || 0) + 1);
    }
  }
  const parts = new Map(); // raíz -> { volume, open }
  let volume = 0;
  for (let t = 0; t < triCount; t++) {
    const a = V(verts, tris[3 * t]), b = V(verts, tris[3 * t + 1]), c = V(verts, tris[3 * t + 2]);
    const v = dot(a, cross(b, c));
    volume += v;
    const root = find(tris[3 * t]);
    let part = parts.get(root);
    if (!part) parts.set(root, part = { volume: 0, open: false });
    part.volume += v;
  }
  for (const [key, n] of edgeUse) {
    if (n !== 2) parts.get(find(+key.slice(0, key.indexOf(',')))).open = true;
  }
  let flippedParts = 0;
  for (const part of parts.values()) {
    part.flip = orient && (part.open ? volume < 0 : part.volume < 0);
    if (part.flip) flippedParts++;
  }
  const flipped = flippedParts > 0;
  if (flipped) {
    for (let t = 0; t < triCount; t++) {
      if (!parts.get(find(tris[3 * t])).flip) continue;
      const tmp = tris[3 * t + 1]; tris[3 * t + 1] = tris[3 * t + 2]; tris[3 * t + 2] = tmp;
      for (let c = 0; c < 3; c++) faceN[3 * t + c] = -faceN[3 * t + c];
      if (cornerN) for (let c = 0; c < 3; c++) { const x = cornerN[9 * t + 3 + c]; cornerN[9 * t + 3 + c] = cornerN[9 * t + 6 + c]; cornerN[9 * t + 6 + c] = x; }
      if (cornerC) for (let c = 0; c < 3; c++) { const x = cornerC[9 * t + 3 + c]; cornerC[9 * t + 3 + c] = cornerC[9 * t + 6 + c]; cornerC[9 * t + 6 + c] = x; }
      if (cornerT) for (let c = 0; c < 2; c++) { const x = cornerT[7 * t + 2 + c]; cornerT[7 * t + 2 + c] = cornerT[7 * t + 4 + c]; cornerT[7 * t + 4 + c] = x; }
    }
  }
  // Normales del archivo que apuntan hacia adentro de su pieza (en promedio): se invierten
  if (cornerN) {
    const agree = new Map();
    for (let t = 0; t < triCount; t++) {
      const root = find(tris[3 * t]);
      let s = agree.get(root) || 0;
      for (let c = 0; c < 3; c++) s += cornerN[9 * t + 3 * c] * faceN[3 * t] + cornerN[9 * t + 3 * c + 1] * faceN[3 * t + 1] + cornerN[9 * t + 3 * c + 2] * faceN[3 * t + 2];
      agree.set(root, s);
    }
    for (let t = 0; t < triCount; t++) if (agree.get(find(tris[3 * t])) < 0) for (let c = 0; c < 9; c++) cornerN[9 * t + c] = -cornerN[9 * t + c];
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
  // 4a. Piezas cerradas que PUEDEN cruzarse con otra (cajas superpuestas, o tocándose): cada una va en
  // su propio subárbol del BVH, para poder recorrerla sola (ver detectOverlaps y createSignedDistance).
  // El resto de los triángulos va en un último grupo. Sin candidatas el BVH es el de siempre.
  const pieceRoot = [...parts.keys()];
  const pieceIdx = new Map(pieceRoot.map((r, i) => [r, i]));
  const triPiece = new Int32Array(triCount);
  const pmin = pieceRoot.map(() => [Infinity, Infinity, Infinity]), pmax = pieceRoot.map(() => [-Infinity, -Infinity, -Infinity]);
  const gmin = [Infinity, Infinity, Infinity], gmax = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < triCount; t++) {
    const pi = triPiece[t] = pieceIdx.get(find(tris[3 * t]));
    for (let c = 0; c < 3; c++) {
      pmin[pi][c] = Math.min(pmin[pi][c], bmin[3 * t + c]); pmax[pi][c] = Math.max(pmax[pi][c], bmax[3 * t + c]);
      gmin[c] = Math.min(gmin[c], bmin[3 * t + c]); gmax[c] = Math.max(gmax[c], bmax[3 * t + c]);
    }
  }
  const touchTol = 1e-6 * Math.max(gmax[0] - gmin[0], gmax[1] - gmin[1], gmax[2] - gmin[2]);
  const boxesMeet = (i, j) => [0, 1, 2].every(c => pmin[i][c] <= pmax[j][c] + touchTol && pmin[j][c] <= pmax[i][c] + touchTol);
  const closedPieces = pieceRoot.map((r, i) => i).filter(i => !parts.get(pieceRoot[i]).open);
  const candPairs = [];
  const isCand = new Uint8Array(pieceRoot.length);
  // Pares por barrido en X (con miles de piezas, todos contra todos sería cuadrático en las cajas)
  const byX = closedPieces.slice().sort((i, j) => pmin[i][0] - pmin[j][0]);
  for (let a = 0; a < byX.length; a++) {
    for (let b = a + 1; b < byX.length && pmin[byX[b]][0] <= pmax[byX[a]][0] + touchTol; b++) {
      if (boxesMeet(byX[a], byX[b])) { candPairs.push([byX[a], byX[b]]); isCand[byX[a]] = isCand[byX[b]] = 1; }
    }
  }
  const groupOfPiece = new Int32Array(pieceRoot.length).fill(-1);
  const groups = []; // { piece (-1 = resto), start, end, root, nodeEnd }
  for (let i = 0; i < pieceRoot.length; i++) if (isCand[i]) { groupOfPiece[i] = groups.length; groups.push({ piece: i }); }
  const restGroup = groups.length;
  const order = new Int32Array(triCount);
  {
    const gcount = new Int32Array(restGroup + 1);
    const gOf = t => (groupOfPiece[triPiece[t]] >= 0 ? groupOfPiece[triPiece[t]] : restGroup);
    for (let t = 0; t < triCount; t++) gcount[gOf(t)]++;
    const gpos = new Int32Array(restGroup + 2);
    for (let g = 0; g <= restGroup; g++) gpos[g + 1] = gpos[g] + gcount[g];
    for (let g = 0; g < restGroup; g++) { groups[g].start = gpos[g]; groups[g].end = gpos[g + 1]; }
    if (gcount[restGroup] > 0) groups.push({ piece: -1, start: gpos[restGroup], end: gpos[restGroup + 1] });
    const fill = gpos.slice(0, restGroup + 1);
    for (let t = 0; t < triCount; t++) order[fill[gOf(t)]++] = t;
  }
  const nodes = []; // { min, max, a, n }
  let depth = 0;

  function build(start, end, level, groupLo = -1, groupHi = -1) {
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
    // Varios grupos: se parten por grupos enteros (cada pieza candidata queda en un subárbol)
    if (groupHi - groupLo > 1) {
      const gm = (groupLo + groupHi) >> 1;
      build(start, groups[gm].start, level + 1, groupLo, gm);
      node.a = build(groups[gm].start, end, level + 1, gm, groupHi);
      node.n = 0;
      return index;
    }
    if (groupHi - groupLo === 1) { groups[groupLo].root = index; groups[groupLo].level = level; }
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
  build(0, triCount, 1, 0, groups.length);
  // Cada subárbol de grupo ocupa nodos consecutivos [root, nodeEnd) (preorden: el hijo izquierdo es
  // root + 1); nodeEnd = 1 + el mayor índice debajo de root. Sus hojas (los clusters) también son consecutivas.
  for (const g of groups) {
    let end = g.root + 1;
    const st = [g.root];
    while (st.length) { const ni = st.pop(); end = Math.max(end, ni + 1); if (nodes[ni].n === 0) st.push(ni + 1, nodes[ni].a); }
    g.nodeEnd = end;
  }
  if (depth + 2 > MESH_STACK_SIZE) throw new Error(`El BVH quedó demasiado profundo (${depth} niveles).`);

  // 5. Empaquetar en RGBA32F
  const nodeCount = nodes.length;
  const vertCount = verts.length / 3;
  if (vertCount > 16777216) throw new Error(`La malla tiene demasiados vértices (${vertCount}; máximo 16 777 216).`);
  const vertBase = 2 * nodeCount;
  const triBase = vertBase + 2 * vertCount;
  let triStride = 4;
  const shadeBase = cornerN ? triStride : 0; if (cornerN) triStride += 3;
  const colorBase = cornerC ? triStride : 0; if (cornerC) triStride += 3;
  const uvBase = cornerT ? triStride : 0; if (cornerT) triStride += 2;
  // Tabla de piezas que se cruzan (lugar para todas las candidatas; se usan las primeras pieceCount)
  const candGroups = groups.filter(g => g.piece >= 0);
  const pieceBase = triBase + triStride * triCount;
  const texels = pieceBase + 2 * candGroups.length;
  // Ancho: el mínimo que deja el alto dentro del límite de la GPU (maxTextureSize). Si ni con el ancho
  // máximo entra, fits = false: los datos sirven en la CPU (hornear la grilla) pero no como textura.
  let width = Math.min(MESH_DATA_WIDTH, maxTextureSize);
  while (Math.ceil(texels / width) > maxTextureSize && width < maxTextureSize) width *= 2;
  const height = Math.ceil(texels / width);
  const fits = height <= maxTextureSize && width <= maxTextureSize;
  const data = new Float32Array(width * height * 4);
  const put = (k, x, y, z, w = 0) => { data[4 * k] = x; data[4 * k + 1] = y; data[4 * k + 2] = z; data[4 * k + 3] = w; };
  const unit = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

  nodes.forEach((nd, i) => {
    put(2 * i, nd.min[0], nd.min[1], nd.min[2], nd.a);
    put(2 * i + 1, nd.max[0], nd.max[1], nd.max[2], nd.n);
  });
  for (let i = 0; i < vertCount; i++) {
    put(vertBase + 2 * i, verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]);
    put(vertBase + 2 * i + 1, ...unit([vertN[3 * i], vertN[3 * i + 1], vertN[3 * i + 2]]));
  }
  for (let j = 0; j < triCount; j++) {
    const t = order[j];
    const id = [tris[3 * t], tris[3 * t + 1], tris[3 * t + 2]];
    const k = triBase + triStride * j;
    put(k, id[0], id[1], id[2]);
    for (let c = 0; c < 3; c++) {
      const a = id[c], b = id[(c + 1) % 3];
      put(k + 1 + c, ...unit(edges.get(a < b ? a + ',' + b : b + ',' + a).n));
      if (cornerN) put(k + shadeBase + c, cornerN[9 * t + 3 * c], cornerN[9 * t + 3 * c + 1], cornerN[9 * t + 3 * c + 2]);
      if (cornerC) put(k + colorBase + c, cornerC[9 * t + 3 * c], cornerC[9 * t + 3 * c + 1], cornerC[9 * t + 3 * c + 2]);
    }
    if (cornerT) {
      const T7 = cornerT.slice(7 * t, 7 * t + 7);
      // Densidad: raíz del área en UV sobre el área en el espacio (para elegir el mipmap en el shader)
      const pa = V(verts, id[0]), pb = V(verts, id[1]), pc = V(verts, id[2]);
      const aw = Math.hypot(...cross(sub(pb, pa), sub(pc, pa)));
      const auv = Math.abs((T7[2] - T7[0]) * (T7[5] - T7[1]) - (T7[4] - T7[0]) * (T7[3] - T7[1]));
      put(k + uvBase, T7[0], T7[1], T7[2], T7[3]);
      put(k + uvBase + 1, T7[4], T7[5], T7[6], aw > 0 ? Math.sqrt(auv / aw) : 0);
    }
  }

  const E = { data, width, widthLog2: Math.round(Math.log2(width)), height, fits, texels, nodeCount, vertBase, triBase, triStride, shadeBase, colorBase, uvBase, hasColors: !!cornerC, triCount, vertexCount: vertCount, holes, openEdges, nonManifoldEdges, depth, flipped, parts: parts.size, flippedParts,
    pieceBase, pieceCount: 0, pieces: [] };

  // 6. ¿Qué candidatas se cruzan (o se tocan, o una encierra a la otra) de verdad? Esas reciben un
  // número (slot 1..pieceCount) en el .w del texel 0 de cada triángulo y una entrada en la tabla:
  //   pieza q: k = pieceBase + 2q -> (min.xyz, nodo raíz), k + 1 -> (max.xyz, 0)
  if (candPairs.length) {
    const groupOfCand = new Map(candGroups.map(g => [g.piece, g]));
    const hit = detectOverlaps(E, candPairs.map(([a, b]) => [groupOfCand.get(a), groupOfCand.get(b)]), touchTol);
    let q = 0;
    for (const g of candGroups) {
      if (!hit.has(g)) continue;
      const slot = ++q;
      for (let j = g.start; j < g.end; j++) data[4 * (triBase + triStride * j) + 3] = slot;
      const nd = nodes[g.root];
      put(pieceBase + 2 * (slot - 1), nd.min[0], nd.min[1], nd.min[2], g.root);
      put(pieceBase + 2 * (slot - 1) + 1, nd.max[0], nd.max[1], nd.max[2], 0);
      E.pieces.push({ slot, root: g.root, nodeEnd: g.nodeEnd, start: g.start, end: g.end, min: nd.min.slice(), max: nd.max.slice() });
    }
    E.pieceCount = q;
  }
  return E;
}

// Piezas cerradas cuyos volúmenes se cortan, se tocan o se contienen: un vértice de una adentro de
// (o sobre) la otra, o una arista de una que atraviesa un triángulo de la otra (dos barras en cruz no
// tienen ningún vértice adentro de la otra). pairs: [[grupoA, grupoB]] con root y [start, end) de
// triángulos ya empaquetados. Devuelve el Set de grupos que se cruzan con alguno.
function detectOverlaps(E, pairs, tol) {
  const D = E.data, S = E.triStride, triBase = E.triBase;
  const nearest = createNearest(E);
  const r = { d2: 0, side: 0, slot: 0 };
  const vtx = (j, c) => { const o = 4 * (E.vertBase + 2 * D[4 * (triBase + S * j) + c]); return [D[o], D[o + 1], D[o + 2]]; };
  const tol2 = tol * tol;
  // ¿Algún vértice de `from` adentro de la pieza `into` (o a menos de tol de su superficie)?
  const vertexInside = (from, into) => {
    const seen = new Set();
    const lo = D.subarray(8 * into.root, 8 * into.root + 3), hi = D.subarray(8 * into.root + 4, 8 * into.root + 7);
    for (let j = from.start; j < from.end; j++) {
      for (let c = 0; c < 3; c++) {
        const vi = D[4 * (triBase + S * j) + c];
        if (seen.has(vi)) continue;
        seen.add(vi);
        const [x, y, z] = vtx(j, c);
        if (x < lo[0] - tol || y < lo[1] - tol || z < lo[2] - tol || x > hi[0] + tol || y > hi[1] + tol || z > hi[2] + tol) continue;
        nearest(x, y, z, into.root, Infinity, r);
        if (r.side < 0 || r.d2 <= tol2) return true;
      }
    }
    return false;
  };
  // ¿Alguna arista de `from` atraviesa un triángulo de `into`? (BVH de `into` podado por la caja del segmento)
  const edgeCrosses = (from, into) => {
    const st = [];
    for (let j = from.start; j < from.end; j++) {
      for (let c = 0; c < 3; c++) {
        const a = vtx(j, c), b = vtx(j, (c + 1) % 3);
        const lo = [0, 1, 2].map(k => Math.min(a[k], b[k]) - tol), hi = [0, 1, 2].map(k => Math.max(a[k], b[k]) + tol);
        st.length = 0;
        st.push(into.root);
        while (st.length) {
          const ni = st.pop(), o = 8 * ni;
          if (D[o] > hi[0] || D[o + 1] > hi[1] || D[o + 2] > hi[2] || D[o + 4] < lo[0] || D[o + 5] < lo[1] || D[o + 6] < lo[2]) continue;
          const count = Math.round(D[o + 7]);
          if (count === 0) { st.push(ni + 1, Math.round(D[o + 3])); continue; }
          const s0 = Math.round(D[o + 3]);
          for (let t = s0; t < s0 + count; t++) {
            if (segmentHitsTriangle(a, b, vtx(t, 0), vtx(t, 1), vtx(t, 2))) return true;
          }
        }
      }
    }
    return false;
  };
  const hit = new Set();
  for (const [A, B] of pairs) {
    if (hit.has(A) && hit.has(B)) continue;
    if (vertexInside(A, B) || vertexInside(B, A) || edgeCrosses(A, B) || edgeCrosses(B, A)) { hit.add(A); hit.add(B); }
  }
  return hit;
}

// Segmento ab contra el triángulo (p0, p1, p2), incluidos los bordes (Möller–Trumbore)
function segmentHitsTriangle(a, b, p0, p1, p2) {
  const d = sub(b, a), e1 = sub(p1, p0), e2 = sub(p2, p0);
  const h = cross(d, e2), det = dot(e1, h);
  if (Math.abs(det) < 1e-30) return false; // paralelo: si se apoyan, lo ve vertexInside
  const f = 1 / det, s = sub(a, p0);
  const u = f * dot(s, h);
  if (u < 0 || u > 1) return false;
  const q = cross(s, e1);
  const v = f * dot(d, q);
  if (v < 0 || u + v > 1) return false;
  const t = f * dot(e2, q);
  return t >= 0 && t <= 1;
}

// ---------------------------------------------------------------------------
// Cerrar agujeros (closeHoles): escaneos y modelos con caras faltantes
// ---------------------------------------------------------------------------
// El signo por pseudo-normal supone una malla cerrada; cerca de un agujero falla (p. ej. la base de un
// escaneo sin su cara de atrás se ve como una caja hueca con manchones). Cada borde abierto que forma un
// bucle se rellena con triángulos en el plano que mejor lo ajusta (normal de Newell). Los bucles chicos
// casi coplanares que caen adentro de uno grande y giran al revés son islas (parches de superficie que
// sí están): se respetan como agujeros del polígono (puente de Eberly + corte de orejas). Si el corte
// de orejas falla (bucle muy torcido), abanico desde el centro del bucle.
// Con refine (por defecto), un bucle que no es plano lleva puntos interiores (refineFill + liftFill).
// Muta verts / tris / faceN / corner*; devuelve { filled, triangles, left, refined, steiner }.
function fillHoles(verts, tris, faceN, cornerN, cornerC, cornerT, refine = true) {
  const T = tris.length / 3, NV = verts.length / 3;
  const key = (a, b) => a * NV + b;
  const directed = new Map();
  for (let i = 0; i < 3 * T; i++) {
    const t = (i / 3) | 0, k = i % 3;
    const e = key(tris[i], tris[3 * t + (k + 1) % 3]);
    directed.set(e, (directed.get(e) || 0) + 1);
  }
  // Arista de borde a -> b (en el sentido de su triángulo): sin la opuesta y usada una sola vez
  const next = new Map(), branching = new Set(), bcol = cornerC ? new Map() : null;
  for (let i = 0; i < 3 * T; i++) {
    const t = (i / 3) | 0, k = i % 3, a = tris[i], b = tris[3 * t + (k + 1) % 3];
    if (directed.has(key(b, a)) || directed.get(key(a, b)) !== 1) continue;
    if (next.has(a)) branching.add(a);
    next.set(a, b);
    if (bcol) bcol.set(a, [cornerC[9 * t + 3 * k], cornerC[9 * t + 3 * k + 1], cornerC[9 * t + 3 * k + 2]]);
  }
  directed.clear();
  if (!next.size) return { filled: 0, triangles: 0, left: 0, refined: 0, steiner: 0 };
  // Bucles cerrados que no pasan por un vértice con dos bordes (esos quedan abiertos)
  const seen = new Set(), loops = [];
  let left = 0;
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop = [];
    let v = s, ok = true;
    while (v !== undefined && !seen.has(v)) { seen.add(v); if (branching.has(v)) ok = false; loop.push(v); v = next.get(v); }
    if (ok && v === s && loop.length >= 3) loops.push(loop.reverse()); // al revés: así lo recorre el relleno
    else left++;
  }
  const P = i => [verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]];
  const info = loops.map(F => {
    const n = [0, 0, 0], c = [0, 0, 0];
    for (let i = 0; i < F.length; i++) {
      const a = P(F[i]), b = P(F[(i + 1) % F.length]);
      n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]);
      c[0] += a[0]; c[1] += a[1]; c[2] += a[2];
    }
    const len = Math.hypot(n[0], n[1], n[2]);
    return { F, n: len > 0 ? n.map(x => x / len) : [0, 0, 1], area: len / 2, c: c.map(x => x / F.length) };
  });
  const order = info.map((_, i) => i).sort((a, b) => info[b].area - info[a].area);
  const used = new Uint8Array(info.length);
  let filled = 0, added = 0, refined = 0, steiner = 0;
  const emit = (a, b, c) => {
    const pa = P(a), pb = P(b), pc = P(c);
    const n = cross(sub(pb, pa), sub(pc, pa)), len = Math.hypot(n[0], n[1], n[2]);
    if (!(len > 1e-20)) return;
    tris.push(a, b, c);
    faceN.push(n[0] / len, n[1] / len, n[2] / len);
    if (cornerN) for (let k = 0; k < 3; k++) cornerN.push(n[0] / len, n[1] / len, n[2] / len);
    if (cornerC) for (const id of [a, b, c]) cornerC.push(...(bcol.get(id) || [1, 1, 1]));
    if (cornerT) cornerT.push(0, 0, 0, 0, 0, 0, -1);
    added++;
  };
  for (const i of order) {
    if (used[i]) continue;
    used[i] = 1;
    const O = info[i], nU = O.n;
    // Base del plano: (u, v, n) a derechas; el relleno de O queda antihorario
    const u = unit3(Math.abs(nU[0]) < 0.9 ? cross(nU, [1, 0, 0]) : cross(nU, [0, 1, 0])), v = cross(nU, u);
    const to2 = id => { const p = sub(P(id), O.c); return [dot(p, u), dot(p, v)]; };
    let dev = 0;
    for (const id of O.F) dev = Math.max(dev, Math.abs(dot(sub(P(id), O.c), nU)));
    const tol = Math.max(2 * dev, 0.01 * Math.sqrt(O.area));
    const outer2 = O.F.map(to2);
    const holes = [];
    for (const j of order) {
      if (used[j] || info[j].area >= O.area) continue;
      const H = info[j];
      if (dot(H.n, nU) > -0.9) continue; // una isla gira al revés que el borde de afuera
      if (H.F.some(id => Math.abs(dot(sub(P(id), O.c), nU)) > tol)) continue;
      if (!pointInPoly(to2(H.F[0]), outer2)) continue;
      used[j] = 1;
      holes.push(H.F);
    }
    // Polígono con agujeros -> un solo polígono (puentes), después corte de orejas
    let poly = O.F.slice();
    const pts = new Map();
    const pt = id => { let q = pts.get(id); if (!q) pts.set(id, q = to2(id)); return q; };
    holes.sort((a, b) => Math.max(...b.map(id => pt(id)[0])) - Math.max(...a.map(id => pt(id)[0])));
    for (const H of holes) poly = bridgeHole(poly, H, pt) || poly;
    // Un triángulo "colgante" del archivo en el borde (dos de sus aristas son borde) queda duplicado al
    // revés por el relleno: esa arista queda no-manifold. Pasa poco (5 de 3 millones en Skeleton_Hand).
    let tri = earClip(poly, pt);
    // Borde torcido (escaneos): el corte de orejas deja triángulos largos que cruzan el agujero, cada
    // uno inclinado distinto, y al iluminar se ven rayas. Se agregan puntos adentro (Delaunay
    // restringido) y se levantan como una membrana tensada sobre el borde. Un agujero plano queda igual.
    if (tri && refine && dev > 1e-3 * Math.sqrt(O.area)) {
      const meanCol = bcol ? meanRimColor(O.F, bcol) : null;
      const fresh = [];
      const r = refineFill(tri, poly, pt, q => {
        const id = verts.length / 3;
        verts.push(0, 0, 0); // la altura se calcula después (liftFill)
        pts.set(id, q);
        fresh.push(id);
        if (bcol) bcol.set(id, meanCol);
        return id;
      });
      if (r) {
        const lifted = liftFill(r, fresh, pt, id => dot(sub(P(id), O.c), nU), Math.sqrt(O.area));
        for (const id of fresh) {
          const [x, y] = pts.get(id), h = lifted.get(id);
          for (let c = 0; c < 3; c++) verts[3 * id + c] = O.c[c] + x * u[c] + y * v[c] + h * nU[c];
        }
        tri = r;
        steiner += fresh.length;
        refined++;
      } else {
        verts.length -= 3 * fresh.length; // se descartan los puntos (quedan los triángulos del corte de orejas)
        for (const id of fresh) { pts.delete(id); if (bcol) bcol.delete(id); }
      }
    }
    if (tri) for (let k = 0; k < tri.length; k += 3) emit(tri[k], tri[k + 1], tri[k + 2]);
    else {
      // Abanico desde un vértice nuevo en el centro (bucle muy torcido)
      const ci = verts.length / 3;
      verts.push(...O.c);
      if (bcol) { const m = [0, 0, 0]; for (const id of O.F) { const c = bcol.get(id) || [1, 1, 1]; m[0] += c[0] / O.F.length; m[1] += c[1] / O.F.length; m[2] += c[2] / O.F.length; } bcol.set(ci, m); }
      for (let k = 0; k < poly.length; k++) emit(ci, poly[k], poly[(k + 1) % poly.length]);
    }
    filled += 1 + holes.length;
  }
  return { filled, triangles: added, left, refined, steiner };
}

function unit3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

function pointInPoly(q, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < (b[0] - a[0]) * (q[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

function inTri2(q, a, b, c) {
  return cross2(a, b, q) >= 0 && cross2(b, c, q) >= 0 && cross2(c, a, q) >= 0;
}

// Une un agujero (horario) al polígono (antihorario) con un puente doble desde su vértice de más a la
// derecha hasta un vértice visible del polígono (Eberly, "Triangulation by Ear Clipping"). null si no se pudo.
function bridgeHole(poly, hole, pt) {
  let mi = 0;
  for (let i = 1; i < hole.length; i++) if (pt(hole[i])[0] > pt(hole[mi])[0]) mi = i;
  const M = pt(hole[mi]);
  let bestX = Infinity, bi = -1;
  for (let i = 0; i < poly.length; i++) {
    const a = pt(poly[i]), b = pt(poly[(i + 1) % poly.length]);
    if (a[1] === b[1] || (a[1] - M[1]) * (b[1] - M[1]) > 0) continue;
    const x = a[0] + (M[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
    if (x >= M[0] && x < bestX) { bestX = x; bi = i; }
  }
  if (bi < 0) return null;
  const I = [bestX, M[1]];
  let pi = pt(poly[bi])[0] > pt(poly[(bi + 1) % poly.length])[0] ? bi : (bi + 1) % poly.length;
  // Un vértice del polígono adentro del triángulo (M, I, P) taparía el puente: el de menor ángulo
  const Pp = pt(poly[pi]);
  // Si el rayo cae justo en P (triángulo degenerado), P se ve directo
  if (cross2(M, I, Pp) === 0) return splice(poly, pi, hole, mi);
  const tri = cross2(M, I, Pp) > 0 ? [M, I, Pp] : [M, Pp, I];
  let bestAng = Math.abs(Math.atan2(Pp[1] - M[1], Pp[0] - M[0]));
  for (let k = 0; k < poly.length; k++) {
    const q = pt(poly[k]);
    if (k === pi || (q[0] === Pp[0] && q[1] === Pp[1]) || !inTri2(q, ...tri)) continue;
    const ang = Math.abs(Math.atan2(q[1] - M[1], q[0] - M[0]));
    if (ang < bestAng || (ang === bestAng && q[0] < pt(poly[pi])[0])) { bestAng = ang; pi = k; }
  }
  return splice(poly, pi, hole, mi);
}

// poly[..pi], el agujero desde mi dando la vuelta hasta mi otra vez, poly[pi..] (puente de ida y vuelta)
function splice(poly, pi, hole, mi) {
  const ring = [];
  for (let k = 0; k <= hole.length; k++) ring.push(hole[(mi + k) % hole.length]);
  return [...poly.slice(0, pi + 1), ...ring, ...poly.slice(pi)];
}

// Corte de orejas de un polígono antihorario (puede repetir vértices por los puentes). Devuelve los
// triángulos (ids de a 3) o null si se traba (polígono que se cruza a sí mismo).
function earClip(ids, pt) {
  const n = ids.length;
  if (n < 3) return [];
  const prev = new Int32Array(n), next = new Int32Array(n);
  for (let i = 0; i < n; i++) { prev[i] = (i + n - 1) % n; next[i] = (i + 1) % n; }
  const out = [];
  let remaining = n, cur = 0, stall = 0;
  const same = (p, q) => p[0] === q[0] && p[1] === q[1];
  while (remaining > 3) {
    const p = prev[cur], nx = next[cur];
    const a = pt(ids[p]), b = pt(ids[cur]), c = pt(ids[nx]);
    let ear = cross2(a, b, c) > 0;
    if (ear) {
      for (let k = next[nx]; k !== p; k = next[k]) {
        const q = pt(ids[k]);
        if (same(q, a) || same(q, b) || same(q, c)) continue;
        if (inTri2(q, a, b, c)) { ear = false; break; }
      }
    }
    if (ear) {
      out.push(ids[p], ids[cur], ids[nx]);
      next[p] = nx; prev[nx] = p;
      remaining--;
      cur = nx;
      stall = 0;
    } else {
      cur = nx;
      if (++stall > remaining) return null;
    }
  }
  out.push(ids[prev[cur]], ids[cur], ids[next[cur]]);
  return out;
}

// Puntos interiores máximos por agujero (la mano escaneada: una tapa de 113 × 75 mm)
const FILL_MAX_POINTS = 4096;

function meanRimColor(F, bcol) {
  const m = [0, 0, 0];
  for (const id of F) { const c = bcol.get(id) || [1, 1, 1]; m[0] += c[0] / F.length; m[1] += c[1] / F.length; m[2] += c[2] / F.length; }
  return m;
}

// > 0 si d está adentro del círculo que pasa por a, b, c (antihorario)
function inCircle(a, b, c, d) {
  const ax = a[0] - d[0], ay = a[1] - d[1], bx = b[0] - d[0], by = b[1] - d[1], cx = c[0] - d[0], cy = c[1] - d[1];
  return (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay);
}

function segDist2(q, a, b) {
  const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * ex + (q[1] - a[1]) * ey) / l2)) : 0;
  const dx = a[0] + t * ex - q[0], dy = a[1] + t * ey - q[1];
  return dx * dx + dy * dy;
}

// Agrega puntos interiores a la triangulación del corte de orejas y la vuelve Delaunay restringida:
// las aristas del polígono (borde y puentes a las islas) quedan fijas; las demás se dan vuelta (Lawson)
// mientras formen triángulos finos. Puntos en una grilla triangular con el lado medio del borde (más
// separados si pasarían de FILL_MAX_POINTS) y a más de medio lado del borde. tri: ids de a 3,
// antihorarios en el plano; pt(id) -> [x, y]; addPoint([x, y]) -> id nuevo. Devuelve los triángulos
// (ids de a 3) o null si la triangulación no se pudo recorrer (el que llama se queda con tri).
function refineFill(tri, poly, pt, addPoint) {
  const SH = 67108864; // 2^26: ids de vértice menores (claves numéricas exactas)
  const dk = (a, b) => a * SH + b;
  const uk = (a, b) => a < b ? a * SH + b : b * SH + a;
  const T = [], E = new Map();
  const setTri = (i, a, b, c) => {
    T[i] = [a, b, c];
    for (const [x, y] of [[a, b], [b, c], [c, a]]) E.set(dk(x, y), i);
  };
  const replaceTri = (i, a, b, c) => {
    const [x, y, z] = T[i];
    for (const [p, q] of [[x, y], [y, z], [z, x]]) if (E.get(dk(p, q)) === i) E.delete(dk(p, q));
    setTri(i, a, b, c);
  };
  for (let k = 0; k < tri.length; k += 3) {
    // Una arista dirigida en dos triángulos (vértices repetidos por los puentes): no se refina
    for (const [x, y] of [[tri[k], tri[k + 1]], [tri[k + 1], tri[k + 2]], [tri[k + 2], tri[k]]]) if (E.has(dk(x, y))) return null;
    setTri(T.length, tri[k], tri[k + 1], tri[k + 2]);
  }
  const fixed = new Set();
  let perim = 0, nEdges = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    fixed.add(uk(a, b));
    const l = Math.hypot(pt(a)[0] - pt(b)[0], pt(a)[1] - pt(b)[1]);
    if (l > 0) { perim += l; nEdges++; }
  }
  // Delaunay: se da vuelta la arista u-v (no fija) si el vértice de enfrente cae en el círculo del otro
  let budget = 64 * T.length + 4 * FILL_MAX_POINTS * 64;
  const legalize = stack => {
    while (stack.length) {
      const [u, v] = stack.pop();
      if (fixed.has(uk(u, v))) continue;
      const t1 = E.get(dk(u, v)), t2 = E.get(dk(v, u));
      if (t1 === undefined || t2 === undefined) continue;
      const x = T[t1].find(id => id !== u && id !== v), w = T[t2].find(id => id !== u && id !== v);
      const U = pt(u), Vv = pt(v), X = pt(x), W = pt(w);
      if (!(inCircle(U, Vv, X, W) > 0) || !(cross2(U, W, X) > 0) || !(cross2(W, Vv, X) > 0)) continue;
      if (--budget < 0) return false;
      replaceTri(t1, u, w, x);
      replaceTri(t2, w, v, x);
      stack.push([u, w], [w, v], [v, x], [x, u]);
    }
    return true;
  };
  // Grilla de puntos
  const outer = poly.map(pt);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, area2 = 0;
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i], b = outer[(i + 1) % outer.length];
    x0 = Math.min(x0, a[0]); x1 = Math.max(x1, a[0]); y0 = Math.min(y0, a[1]); y1 = Math.max(y1, a[1]);
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  let h = nEdges ? perim / nEdges : 0;
  if (!(h > 0)) return null;
  const est = Math.abs(area2 / 2) / (0.866 * h * h);
  if (est > FILL_MAX_POINTS) h *= Math.sqrt(est / FILL_MAX_POINTS);
  const minD2 = (0.5 * h) ** 2, dy = 0.866 * h;
  // Celdas para buscar las aristas del borde cerca de cada punto
  const cell = h, cols = Math.max(1, Math.ceil((x1 - x0) / cell) + 1), rows = Math.max(1, Math.ceil((y1 - y0) / cell) + 1);
  const bins = new Map();
  for (let i = 0; i < outer.length; i++) {
    const a = outer[i], b = outer[(i + 1) % outer.length];
    const cx0 = Math.floor((Math.min(a[0], b[0]) - x0) / cell) - 1, cx1 = Math.floor((Math.max(a[0], b[0]) - x0) / cell) + 1;
    const cy0 = Math.floor((Math.min(a[1], b[1]) - y0) / cell) - 1, cy1 = Math.floor((Math.max(a[1], b[1]) - y0) / cell) + 1;
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
      const key = cy * (cols + 2) + cx;
      let list = bins.get(key); if (!list) bins.set(key, list = []); list.push(i);
    }
  }
  const nearRim = q => {
    const list = bins.get(Math.floor((q[1] - y0) / cell) * (cols + 2) + Math.floor((q[0] - x0) / cell));
    if (list) for (const i of list) if (segDist2(q, outer[i], outer[(i + 1) % outer.length]) < minD2) return true;
    return false;
  };
  const locate = (q, start) => {
    let t = start;
    for (let steps = 0; t !== undefined && steps < T.length + 8; steps++) {
      const [a, b, c] = T[t], A = pt(a), B = pt(b), C = pt(c);
      if (cross2(A, B, q) < 0) t = E.get(dk(b, a));
      else if (cross2(B, C, q) < 0) t = E.get(dk(c, b));
      else if (cross2(C, A, q) < 0) t = E.get(dk(a, c));
      else return t;
    }
    // La caminata se cortó (borde o vuelta en círculo): búsqueda en todos
    return T.findIndex(([a, b, c]) => inTri2(q, pt(a), pt(b), pt(c)));
  };
  let last = 0;
  for (let r = 0; r <= rows / 0.866 + 1; r++) {
    // Corrimiento chico y fijo: que ningún punto caiga justo sobre una diagonal
    const y = y0 + (r + 0.5) * dy + 0.0071 * h;
    if (y > y1) break;
    for (let x = x0 + (r % 2 ? h : h / 2) + 0.0137 * h; x < x1; x += h) {
      const q = [x, y];
      if (!pointInPoly(q, outer) || nearRim(q)) continue;
      const t = locate(q, last);
      if (t < 0) continue;
      const [a, b, c] = T[t], A = pt(a), B = pt(b), C = pt(c);
      // Muy cerca de una arista de la triangulación: daría un triángulo casi sin área
      const tooClose = (P1, P2) => cross2(P1, P2, q) < 0.05 * h * Math.hypot(P2[0] - P1[0], P2[1] - P1[1]);
      if (tooClose(A, B) || tooClose(B, C) || tooClose(C, A)) continue;
      const p = addPoint(q);
      replaceTri(t, a, b, p);
      setTri(T.length, b, c, p);
      setTri(T.length, c, a, p);
      last = t;
      if (!legalize([[a, b], [b, c], [c, a]])) return null;
    }
  }
  // Una pasada por todas las aristas: arregla también los triángulos finos lejos de los puntos nuevos
  const all = [];
  for (const [a, b, c] of T) all.push([a, b], [b, c], [c, a]);
  if (!legalize(all)) return null;
  const out = [];
  for (const t of T) out.push(t[0], t[1], t[2]);
  return out;
}

// Altura (sobre el plano del agujero) de cada punto interior, con el borde fijo: una membrana tensada
// (función armónica). Laplaciano de cotangentes en el plano: reproduce exacto una tapa plana o inclinada
// y no se tuerce cerca del borde, donde los vecinos no rodean parejo al punto (el promedio simple de
// los vecinos se corría hasta un 20 % de la onda del borde). En una triangulación Delaunay los pesos
// cot α + cot β no son negativos, así que Gauss-Seidel con sobrerrelajación converge. Map id -> altura.
function liftFill(tri, fresh, pt, rimHeight, scale) {
  const inner = new Set(fresh), w = new Map(), h = new Map();
  for (const id of fresh) w.set(id, new Map());
  const cot = (o, a, b) => { // cotangente del ángulo en o del triángulo (o, a, b)
    const A = pt(o), B = pt(a), C = pt(b);
    const ux = B[0] - A[0], uy = B[1] - A[1], vx = C[0] - A[0], vy = C[1] - A[1];
    return (ux * vx + uy * vy) / Math.max(Math.abs(ux * vy - uy * vx), 1e-30);
  };
  const addW = (i, j, c) => { if (inner.has(i)) { const m = w.get(i); m.set(j, (m.get(j) || 0) + c); } };
  for (let k = 0; k < tri.length; k += 3) {
    for (let e = 0; e < 3; e++) {
      const o = tri[k + e], a = tri[k + (e + 1) % 3], b = tri[k + (e + 2) % 3];
      const c = 0.5 * cot(o, a, b); // el ángulo en o pesa la arista de enfrente, a-b
      addW(a, b, c);
      addW(b, a, c);
    }
  }
  const height = id => { let v = h.get(id); if (v === undefined) h.set(id, v = inner.has(id) ? 0 : rimHeight(id)); return v; };
  let mean = 0, n = 0;
  for (const id of fresh) for (const j of w.get(id).keys()) if (!inner.has(j)) { mean += height(j); n++; }
  for (const id of fresh) h.set(id, n ? mean / n : 0);
  const list = fresh.map(id => {
    const ws = [...w.get(id)].map(([j, c]) => [j, Math.max(c, 0)]); // por las dudas (casi Delaunay)
    return [id, ws, ws.reduce((s, x) => s + x[1], 0)];
  });
  for (let it = 0; it < 4000; it++) {
    let change = 0;
    for (const [id, ws, sum] of list) {
      if (!(sum > 0)) continue;
      let s = 0;
      for (const [j, c] of ws) s += c * height(j);
      const cur = h.get(id), nv = cur + 1.8 * (s / sum - cur);
      change = Math.max(change, Math.abs(nv - cur));
      h.set(id, nv);
    }
    if (change < 1e-9 * scale) break;
  }
  return h;
}

/** Texel de la posición del vértice de la esquina c (0..2) del triángulo j (+1 = su pseudo-normal). */
export function exactVertTexel(E, j, c) {
  return E.vertBase + 2 * E.data[4 * (E.triBase + E.triStride * j) + c];
}

/**
 * Malla indexada y agrupada en clusters para el "GLSL completo" (datos escritos en el código).
 * positions: triángulos sin indexar; clusterSize: triángulos por cluster (hojas del BVH).
 * Devuelve { vertices: Float32Array V*3, vertexNormals: Float32Array V*3 (pseudo-normales
 *   unitarias), triangles: Int32Array N*3 (índices de vértice, ordenados por cluster),
 *   clusters: Float32Array K*8 (min.xyz, start, max.xyz, count), startGrid, startMin, startMax,
 *   startCluster: Int32Array startGrid³ (cluster por donde arrancar en cada celda), openEdges, nonManifoldEdges }.
 * Las aristas no guardan normal: el shader resuelve ese caso con las dos caras vecinas.
 * Con cornerNormals (normales del archivo por esquina) un vértice es una posición Y una normal: los
 *   vértices de una arista dura se parten, y devuelve además shadeNormals (V*3, para sombrear).
 * Con cornerColors (sRGB por esquina) el color también es parte del vértice: devuelve vertexColors (V*3).
 */
/**
 * Variantes de buildClusteredMesh con los datos del archivo, para el "GLSL completo": clave 'n' (normales
 * del archivo), 'c' (colores) y 'nc' (ambos), solo las que se pueden armar. Cada una parte más vértices
 * (una posición con otra normal o color es otro vértice); la distancia es la misma que sin ellas.
 * Con textura (texture: { cornerUVs, triLayers, baseColors }): 't' y 'nt', con el color base (sin la
 * textura) y la UV + capa por vértice, para muestrear la textura reducida dentro del GLSL.
 */
export function buildClusterVariants(positions, clusterSize = 16, { cornerNormals = null, cornerColors = null, texture = null, ...opts } = {}) {
  const out = {};
  if (cornerNormals) out.n = buildClusteredMesh(positions, clusterSize, { ...opts, cornerNormals });
  if (cornerColors) out.c = buildClusteredMesh(positions, clusterSize, { ...opts, cornerColors });
  if (cornerNormals && cornerColors) out.nc = buildClusteredMesh(positions, clusterSize, { ...opts, cornerNormals, cornerColors });
  if (texture) {
    const t = { ...opts, cornerColors: texture.baseColors, cornerUVs: texture.cornerUVs, triLayers: texture.triLayers };
    out.t = buildClusteredMesh(positions, clusterSize, t);
    if (cornerNormals) out.nt = buildClusteredMesh(positions, clusterSize, { ...t, cornerNormals });
  }
  return out;
}

/** Clave de buildClusterVariants según lo que pide la malla (o '' = la versión sin datos del archivo). */
export function clusterVariantKey(fileNormals, fileColors, texture = false) {
  return (fileNormals ? 'n' : '') + (texture ? 't' : fileColors ? 'c' : '');
}

export function buildClusteredMesh(positions, clusterSize = 16, { keepOrientation = false, vertexNormals = null, cornerNormals = null, cornerColors = null, cornerUVs = null, triLayers = null, closeHoles = false } = {}) {
  const E = buildExactData(positions, clusterSize, { orient: !keepOrientation, cornerNormals, cornerColors, cornerUVs, triLayers, closeHoles });
  const S = E.triStride, withShade = E.shadeBase > 0, withColor = E.hasColors, withUV = E.uvBase > 0;
  const D = E.data;
  // Vértices únicos en el orden en que aparecen en los triángulos ya ordenados
  const map = new Map(), verts = [], normals = [], shade = [], cols = [], uvl = [], tris = new Int32Array(3 * E.triCount);
  for (let j = 0; j < E.triCount; j++) {
    const o = 4 * (E.triBase + S * j);
    for (let c = 0; c < 3; c++) {
      const op = 4 * exactVertTexel(E, j, c), on = op + 4, os = o + 4 * (E.shadeBase + c), oc = o + 4 * (E.colorBase + c);
      const pkey = D[op] + ',' + D[op + 1] + ',' + D[op + 2];
      const col = withColor ? [D[oc], D[oc + 1], D[oc + 2]] : null;
      // UV de la esquina y capa del triángulo (-1 = sin textura); los texels de uvBase: (uA, vA, uB, vB), (uC, vC, capa, densidad)
      const ou = o + 4 * E.uvBase;
      const uv = withUV ? [D[ou + 2 * c], D[ou + 2 * c + 1], D[ou + 6]] : null;
      const key = (withShade ? pkey + '|' + D[os] + ',' + D[os + 1] + ',' + D[os + 2] : pkey) + (col ? '#' + col.join(',') : '') + (uv ? '@' + uv.join(',') : '');
      let i = map.get(key);
      if (i === undefined) {
        i = verts.length / 3;
        map.set(key, i);
        verts.push(D[op], D[op + 1], D[op + 2]);
        normals.push(...(vertexNormals ? vertexNormals.get(pkey) : [D[on], D[on + 1], D[on + 2]]));
        if (withShade) shade.push(D[os], D[os + 1], D[os + 2]);
        if (col) cols.push(...col);
        if (uv) uvl.push(...uv);
      }
      tris[3 * j + c] = i;
    }
  }
  const clusters = [];
  const clusterOfNode = new Int32Array(E.nodeCount).fill(-1);
  for (let i = 0; i < E.nodeCount; i++) {
    const o = 8 * i;
    if (Math.round(D[o + 7]) > 0) {
      clusterOfNode[i] = clusters.length / 8;
      clusters.push(D[o], D[o + 1], D[o + 2], D[o + 3], D[o + 4], D[o + 5], D[o + 6], D[o + 7]);
    }
  }
  // Piezas que se cruzan (buildExactData): cada una es un subárbol, así que sus clusters (hojas en
  // preorden) son consecutivos. pieces: 8 por pieza (min.xyz, primer cluster, max.xyz, cantidad);
  // clusterSlots: la pieza de cada cluster (0 = una que no se cruza con nadie).
  let pieces = null, clusterSlots = null;
  if (E.pieceCount > 0) {
    pieces = new Float32Array(8 * E.pieceCount);
    clusterSlots = new Int32Array(clusters.length / 8);
    for (const pc of E.pieces) {
      let c0 = Infinity, c1 = -1;
      for (let i = pc.root; i < pc.nodeEnd; i++) if (clusterOfNode[i] >= 0) { c0 = Math.min(c0, clusterOfNode[i]); c1 = Math.max(c1, clusterOfNode[i]); }
      for (let c = c0; c <= c1; c++) clusterSlots[c] = pc.slot;
      pieces.set([pc.min[0], pc.min[1], pc.min[2], c0, pc.max[0], pc.max[1], pc.max[2], c1 - c0 + 1], 8 * (pc.slot - 1));
    }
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
    shadeNormals: withShade ? new Float32Array(shade) : null,
    vertexColors: withColor ? new Float32Array(cols) : null,
    vertexUVs: withUV ? new Float32Array(uvl) : null, // V*3: u, v, capa (-1 = sin textura)
    triangles: tris,
    clusters: new Float32Array(clusters),
    startGrid: G,
    startMin: lo,
    startMax: hi,
    startCluster,
    pieces,
    clusterSlots,
    openEdges: E.openEdges,
    nonManifoldEdges: E.nonManifoldEdges
  };
}

// ---------------------------------------------------------------------------
// Instancias (para achicar el "GLSL completo"): piezas cerradas repetidas (duplicados de Blender,
// modificador Array, instancias de un GLB) van UNA vez al GLSL y cada copia se dibuja llevando p al
// marco de la pieza original. La unión es el mínimo de las distancias de cada copia: exacto afuera,
// cota inferior adentro (1-Lipschitz), y el signo es el de la unión aunque las copias se crucen.
// Dos piezas se corresponden si tienen la misma topología en el mismo orden (así salen las copias de
// los modeladores); la transformación rígida (rotación + traslación, Horn) se VERIFICA vértice por
// vértice: hasta 1e-6 del tamaño. Copias espejadas (escala negativa) no se reconocen: van como pieza propia.
// Devuelve null si no conviene (las piezas distintas suman más del 80 % de los triángulos) o si
// alguna pieza no es cerrada.
// ---------------------------------------------------------------------------
export const INSTANCE_TOL = 1e-6;
export const INSTANCE_MIN_SAVING = 0.8;

export function buildInstancedClusterMesh(positions, clusterSize = 16) {
  // 1. Soldar vértices y separar piezas (componentes conexas), en el orden de los triángulos
  const vertIndex = new Map(), verts = [];
  const tri = [];
  for (let o = 0; o + 8 < positions.length; o += 9) {
    const id = [0, 3, 6].map(k => {
      const key = positions[o + k] + ',' + positions[o + k + 1] + ',' + positions[o + k + 2];
      let i = vertIndex.get(key);
      if (i === undefined) { i = verts.length / 3; vertIndex.set(key, i); verts.push(positions[o + k], positions[o + k + 1], positions[o + k + 2]); }
      return i;
    });
    if (id[0] === id[1] || id[1] === id[2] || id[0] === id[2]) continue;
    tri.push(id);
  }
  const parent = new Int32Array(verts.length / 3).map((_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  for (const [a, b, c] of tri) { parent[find(b)] = find(a); parent[find(c)] = find(a); }
  const pieceOf = new Map(), pieces = [];
  for (const t of tri) {
    const r = find(t[0]);
    let p = pieceOf.get(r);
    if (!p) { pieceOf.set(r, p = { tris: [], local: new Map(), verts: [] }); pieces.push(p); }
    // índices locales en orden de aparición: dos copias de un modelador quedan con el mismo orden
    p.tris.push(t.map(v => {
      let li = p.local.get(v);
      if (li === undefined) { li = p.verts.length; p.local.set(v, li); p.verts.push(v); }
      return li;
    }));
  }
  if (pieces.length < 2) return null;
  // Tamaño (tolerancia)
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < verts.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], verts[i + c]); hi[c] = Math.max(hi[c], verts[i + c]); }
  const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const tol = INSTANCE_TOL * size;
  // Cada pieza tiene que ser cerrada (el signo por pseudo-normal de cada prototipo lo supone)
  for (const p of pieces) {
    const edges = new Map();
    for (const t of p.tris) for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3], key = a < b ? a + ',' + b : b + ',' + a;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
    for (const n of edges.values()) if (n !== 2) return null;
  }
  const P = (p, i) => [verts[3 * p.verts[i]], verts[3 * p.verts[i] + 1], verts[3 * p.verts[i] + 2]];
  const sameTopology = (a, b) => a.tris.length === b.tris.length && a.verts.length === b.verts.length &&
    a.tris.every((t, j) => t[0] === b.tris[j][0] && t[1] === b.tris[j][1] && t[2] === b.tris[j][2]);

  // 2. Agrupar: cada pieza es copia de un prototipo anterior, o un prototipo nuevo
  const protos = [];   // { piece, instances: [{ R (3x3, por filas), t, piece }] }
  for (const p of pieces) {
    let found = null;
    for (const pr of protos) {
      if (!sameTopology(pr.piece, p)) continue;
      const T = rigidFit(pr.piece.verts.map((_, i) => P(pr.piece, i)), p.verts.map((_, i) => P(p, i)));
      if (T && T.maxErr <= tol) { found = { proto: pr, T }; break; }
    }
    if (found) found.proto.instances.push({ R: found.T.R, t: found.T.t, piece: p, err: found.T.maxErr });
    else protos.push({ piece: p, instances: [{ R: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0], piece: p, err: 0 }] });
  }
  const totalTris = tri.length;
  const protoTris = protos.reduce((s, pr) => s + pr.piece.tris.length, 0);
  if (protoTris > INSTANCE_MIN_SAVING * totalTris) return null;

  // 3. Clusters de cada prototipo (en su propio marco = el de su primera aparición), unidos en un
  // solo juego de datos; cada prototipo ocupa un rango de clusters
  const allV = [], allN = [], allT = [], allC = [];
  const protoRange = [];
  for (const pr of protos) {
    const pos = new Float32Array(9 * pr.piece.tris.length);
    pr.piece.tris.forEach((t, j) => t.forEach((li, k) => pos.set(P(pr.piece, li), 9 * j + 3 * k)));
    const M = buildClusteredMesh(pos, clusterSize);
    const v0 = allV.length / 3, t0 = allT.length / 3, c0 = allC.length / 8;
    allV.push(...M.vertices); allN.push(...M.vertexNormals);
    for (const x of M.triangles) allT.push(x + v0);
    for (let c = 0; c < M.clusters.length; c += 8) {
      allC.push(M.clusters[c], M.clusters[c + 1], M.clusters[c + 2], M.clusters[c + 3] + t0, M.clusters[c + 4], M.clusters[c + 5], M.clusters[c + 6], M.clusters[c + 7]);
    }
    protoRange.push({ c0, cn: M.clusters.length / 8, box: [M.startMin, M.startMax] });
  }

  // 4. Instancias: p local = Rᵀ (p - t) (R ortogonal). Caja de cada copia en el espacio de la malla
  const inst = [];
  protos.forEach((pr, j) => pr.instances.forEach(I => {
    const [mn, mx] = protoRange[j].box;
    const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 8; k++) {
      const v = [k & 1 ? mx[0] : mn[0], k & 2 ? mx[1] : mn[1], k & 4 ? mx[2] : mn[2]];
      for (let r = 0; r < 3; r++) {
        const w = I.R[3 * r] * v[0] + I.R[3 * r + 1] * v[1] + I.R[3 * r + 2] * v[2] + I.t[r];
        bmin[r] = Math.min(bmin[r], w); bmax[r] = Math.max(bmax[r], w);
      }
    }
    inst.push({ proto: j, R: I.R, t: I.t, min: bmin, max: bmax, err: I.err });
  }));
  // Tabla de arranque: en cada celda de START_GRID³ del bbox, la copia más cercana a su centro (por caja)
  const G = START_GRID;
  const startInstance = new Int32Array(G * G * G);
  for (let z = 0; z < G; z++) for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    const q = [x, y, z].map((v, c) => lo[c] + (v + 0.5) / G * (hi[c] - lo[c]));
    let best = Infinity, bi = 0;
    inst.forEach((I, i) => {
      const d = [0, 1, 2].reduce((s, c) => s + Math.max(I.min[c] - q[c], 0, q[c] - I.max[c]) ** 2, 0);
      if (d < best) { best = d; bi = i; }
    });
    startInstance[x + G * (y + G * z)] = bi;
  }
  return {
    cluster: {
      vertices: new Float32Array(allV), vertexNormals: new Float32Array(allN), shadeNormals: null, vertexColors: null,
      triangles: new Int32Array(allT), clusters: new Float32Array(allC), pieces: null, clusterSlots: null,
      startGrid: G, startMin: lo, startMax: hi, startCluster: new Int32Array(G * G * G), openEdges: 0, nonManifoldEdges: 0
    },
    instances: {
      // 16 por copia: R por filas (9), t (3), primer cluster, cantidad de clusters, prototipo, 0
      list: inst.map(I => ({ R: I.R, t: I.t, c0: protoRange[I.proto].c0, cn: protoRange[I.proto].cn, proto: I.proto, min: I.min, max: I.max })),
      startInstance,
      prototypes: protos.length,
      uniqueTriangles: protoTris,
      totalTriangles: totalTris,
      maxErr: Math.max(...inst.map(I => I.err)),
      size
    }
  };
}

// Transformación rígida B ≈ R·A + t (Horn 1987: cuaternión = autovector mayor de una 4x4 simétrica,
// por Jacobi). Devuelve { R (por filas), t, maxErr } o null si la correspondencia no sirve.
function rigidFit(A, B) {
  const n = A.length;
  if (n < 3) return null;
  const ca = [0, 0, 0], cb = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { ca[c] += A[i][c] / n; cb[c] += B[i][c] / n; }
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += (A[i][r] - ca[r]) * (B[i][c] - cb[c]);
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz]
  ];
  const { values, vectors } = jacobiEigen4(N);
  let k = 0;
  for (let i = 1; i < 4; i++) if (values[i] > values[k]) k = i;
  const [w, x, y, z] = [0, 1, 2, 3].map(r => vectors[r][k]);
  const R = [
    w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z
  ];
  const t = [0, 1, 2].map(r => cb[r] - (R[3 * r] * ca[0] + R[3 * r + 1] * ca[1] + R[3 * r + 2] * ca[2]));
  let maxErr = 0;
  for (let i = 0; i < n; i++) {
    for (let r = 0; r < 3; r++) {
      const v = R[3 * r] * A[i][0] + R[3 * r + 1] * A[i][1] + R[3 * r + 2] * A[i][2] + t[r];
      maxErr = Math.max(maxErr, Math.abs(v - B[i][r]));
    }
  }
  return { R, t, maxErr };
}

function jacobiEigen4(M) {
  const a = M.map(r => r.slice());
  const v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] * a[p][q];
    if (off < 1e-30) break;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const tt = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(tt * tt + 1), s = tt * c;
      for (let k = 0; k < 4; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 4; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 4; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
    }
  }
  return { values: [0, 1, 2, 3].map(i => a[i][i]), vectors: v };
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
 * con las pseudo-normales de la malla completa), variants (buildClusterVariants de la cuña),
 * symmetry: { axis, n, mirror, phi0, copies, vertexDev, keptTriangles, totalTriangles, maxErr,
 * meanErr, colorErr (null sin colores), size } }.
 */
export function buildSymmetricClusterMesh(positions, clusterSize = 16, { cornerNormals = null, cornerColors = null, closeHoles = false } = {}) {
  const E = buildExactData(positions, undefined, { cornerNormals, cornerColors, closeHoles });
  const S = E.triStride, withShade = E.shadeBase > 0;
  if (E.openEdges || E.nonManifoldEdges) return null;
  const D = E.data;
  // Vértices únicos y pseudo-normales de la malla completa (ya orientada)
  const normals = new Map(), uniq = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let j = 0; j < E.triCount; j++) {
    for (let c = 0; c < 3; c++) {
      const op = 4 * exactVertTexel(E, j, c), on = op + 4;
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
  const kept = [], keptN = [], keptC = [];
  for (let j = 0; j < E.triCount; j++) {
    const tri = [0, 1, 2].map(c => { const o = 4 * exactVertTexel(E, j, c); return [D[o], D[o + 1], D[o + 2]]; });
    if (!triangleTouchesWedge(tri, iu, iv, planes)) continue;
    kept.push(...tri[0], ...tri[1], ...tri[2]);
    if (withShade) for (let c = 0; c < 3; c++) { const o = 4 * (E.triBase + S * j + E.shadeBase + c); keptN.push(D[o], D[o + 1], D[o + 2]); }
    if (E.hasColors) for (let c = 0; c < 3; c++) { const o = 4 * (E.triBase + S * j + E.colorBase + c); keptC.push(D[o], D[o + 1], D[o + 2]); }
  }
  const cluster = buildClusteredMesh(new Float32Array(kept), clusterSize, { keepOrientation: true, vertexNormals: normals });
  // Con normales o colores del archivo: la misma cuña con los vértices partidos (ver buildClusterVariants)
  const variants = buildClusterVariants(new Float32Array(kept), clusterSize, { keepOrientation: true, vertexNormals: normals,
    cornerNormals: withShade ? new Float32Array(keptN) : null, cornerColors: E.hasColors ? new Float32Array(keptC) : null });
  for (const v of Object.values(variants)) { v.openEdges = 0; v.nonManifoldEdges = 0; }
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
  // Colores: la simetría de la forma no garantiza la de los colores (una franja de otro color de un solo
  // lado). colorErr = mayor diferencia de un canal (0..1) entre el color de un punto de la superficie y el
  // de la cuña plegada en ese punto.
  let colorErr = null;
  if (variants.c) {
    const M = variants.c, MT = M.triangles, MV = M.vertices, MC = M.vertexColors;
    const bary = (p, a, b, c) => {
      const v0 = sub(b, a), v1 = sub(c, a), v2 = sub(p, a);
      const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1), den = d00 * d11 - d01 * d01 || 1;
      const v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
      return [1 - v - w, v, w];
    };
    colorErr = 0;
    for (let i = 0; i < 600; i++) {
      const j = Math.floor(rnd() * E.triCount), o = 4 * (E.triBase + S * j + E.colorBase);
      const ov = [0, 1, 2].map(c => 4 * exactVertTexel(E, j, c));
      let u = rnd(), v = rnd();
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const wt = [1 - u - v, u, v];
      const p = [0, 1, 2].map(k => wt[0] * D[ov[0] + k] + wt[1] * D[ov[1] + k] + wt[2] * D[ov[2] + k]);
      const want = [0, 1, 2].map(ch => wt.reduce((s, wc, c) => s + wc * D[o + 4 * c + ch], 0));
      foldSymmetry(sym, p[0], p[1], p[2], q);
      let best = Infinity, bt = 0;
      for (let t = 0; t < MT.length; t += 3) {
        const A = 3 * MT[t], B = 3 * MT[t + 1], C = 3 * MT[t + 2];
        closestPtTri(q[0], q[1], q[2], MV[A], MV[A + 1], MV[A + 2], MV[B], MV[B + 1], MV[B + 2], MV[C], MV[C + 1], MV[C + 2], cp);
        const d2 = (q[0] - cp[0]) ** 2 + (q[1] - cp[1]) ** 2 + (q[2] - cp[2]) ** 2;
        if (d2 < best) { best = d2; bt = t; }
      }
      const ids = [MT[bt], MT[bt + 1], MT[bt + 2]];
      const b = bary(q, ...ids.map(id => [MV[3 * id], MV[3 * id + 1], MV[3 * id + 2]]));
      for (let ch = 0; ch < 3; ch++) {
        const got = ids.reduce((s, id, c) => s + b[c] * MC[3 * id + ch], 0);
        colorErr = Math.max(colorErr, Math.abs(got - want[ch]));
      }
    }
  }
  return {
    cluster,
    variants,
    symmetry: { axis: sym.axis, n: sym.n, mirror: sym.mirror, phi0: sym.phi0, copies: sym.copies, vertexDev: sym.vertexDev,
      keptTriangles: kept.length / 9, totalTriangles: E.triCount, maxErr, meanErr: sumErr / count, colorErr, size }
  };
}

/**
 * Distancia con signo exacta en (px, py, pz), con el mismo recorrido que el GLSL
 * (generateMeshExactFunction en shader-generator.js). E = resultado de buildExactData.
 * Sin reservar memoria por llamada: sirve para hornear grillas grandes.
 */
export function createSignedDistance(E) {
  const nearest = createNearest(E);
  const D = E.data, P = E.pieceBase, m = E.pieceCount || 0;
  const r = { d2: 0, side: 0, slot: 0 };
  // maxDist (opcional): cota superior conocida de |distancia| (p. ej. |vecino| + paso, porque el
  // SDF es 1-Lipschitz). Poda casi todo el BVH sin cambiar el resultado; si la cota estaba mal y
  // no aparece ningún triángulo, se repite sin cota.
  return function signedDistance(px, py, pz, maxDist = Infinity) {
    const bound = maxDist < Infinity ? (maxDist * 1.0001 + 1e-9) ** 2 : Infinity;
    if (!nearest(px, py, pz, 0, bound, r)) return signedDistance(px, py, pz);
    const d = Math.sqrt(r.d2);
    // Piezas que se cruzan (ver detectOverlaps): el signo de la pieza del triángulo más cercano es
    // correcto para ESA pieza, pero el punto puede estar adentro de otra (cara enterrada). Adentro de
    // cualquiera = adentro de la unión. Módulo adentro: el mayor entre d y la profundidad en cada pieza
    // que lo contiene (todas son cotas inferiores de la distancia al borde de la unión).
    // Una pieza que no se cruza con nadie (slot 0) no puede tener adentro a otra: listo.
    const slot = r.slot;
    if (slot === 0 || m === 0) return r.side >= 0 ? d : -d;
    let inside = r.side < 0, mag = d;
    for (let q = 0; q < m; q++) {
      if (q + 1 === slot) continue;
      const o = 4 * (P + 2 * q);
      if (px < D[o] || py < D[o + 1] || pz < D[o + 2] || px > D[o + 4] || py > D[o + 5] || pz > D[o + 6]) continue;
      // Adentro de la pieza q, su profundidad es <= |resultado| <= maxDist: con la misma cota alcanza
      if (!nearest(px, py, pz, Math.round(D[o + 3]), bound, r) && !nearest(px, py, pz, Math.round(D[o + 3]), Infinity, r)) continue;
      if (r.side < 0) { inside = true; mag = Math.max(mag, Math.sqrt(r.d2)); }
    }
    return inside ? -mag : mag;
  };
}

// Recorrido del BVH desde el nodo `root` (0 = toda la malla; la raíz de una pieza = solo esa pieza).
// Deja en out: d2 (distancia al cuadrado), side (lado según la pseudo-normal del elemento más cercano:
// >= 0 afuera) y slot (pieza que se cruza, 0 = ninguna). Devuelve false si nada quedó bajo `best`.
function createNearest(E) {
  const D = E.data, triBase = E.triBase, vertBase = E.vertBase, S = E.triStride;
  const stack = new Int32Array(MESH_STACK_SIZE);
  const cp = new Float64Array(3);
  const boxD2 = (k, px, py, pz) => {
    const o = 4 * k;
    const qx = Math.max(D[o] - px, 0, px - D[o + 4]);
    const qy = Math.max(D[o + 1] - py, 0, py - D[o + 5]);
    const qz = Math.max(D[o + 2] - pz, 0, pz - D[o + 6]);
    return qx * qx + qy * qy + qz * qz;
  };
  return function nearest(px, py, pz, root, best, out) {
    let sp = 1;
    stack[0] = root;
    let found = false, bx = 0, by = 0, bz = 0, bestTri = 0, bestFeat = 0;
    while (sp > 0) {
      const ni = stack[--sp];
      if (boxD2(2 * ni, px, py, pz) >= best) continue;
      const o0 = 8 * ni;
      const count = Math.round(D[o0 + 7]);
      if (count > 0) {
        const start = Math.round(D[o0 + 3]);
        for (let j = 0; j < count; j++) {
          const o = 4 * (triBase + S * (start + j));
          const a = 4 * (vertBase + 2 * D[o]), b = 4 * (vertBase + 2 * D[o + 1]), c = 4 * (vertBase + 2 * D[o + 2]);
          const feat = closestPtTri(px, py, pz, D[a], D[a + 1], D[a + 2], D[b], D[b + 1], D[b + 2], D[c], D[c + 1], D[c + 2], cp);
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
    if (!found) return false;
    const o = 4 * (triBase + S * bestTri);
    const a = 4 * (vertBase + 2 * D[o]), b = 4 * (vertBase + 2 * D[o + 1]), c = 4 * (vertBase + 2 * D[o + 2]);
    let nx, ny, nz;
    if (bestFeat === 0) {
      const ux = D[b] - D[a], uy = D[b + 1] - D[a + 1], uz = D[b + 2] - D[a + 2];
      const vx = D[c] - D[a], vy = D[c + 1] - D[a + 1], vz = D[c + 2] - D[a + 2];
      nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
    } else {
      // vértice A/B/C (1..3): su pseudo-normal (texel siguiente a la posición); arista AB/BC/CA (4..6): texels 1..3
      const on = bestFeat <= 3 ? [a, b, c][bestFeat - 1] + 4 : o + 4 * (bestFeat - 3);
      nx = D[on]; ny = D[on + 1]; nz = D[on + 2];
    }
    out.d2 = best;
    out.side = (px - bx) * nx + (py - by) * ny + (pz - bz) * nz;
    out.slot = Math.round(D[o + 3]);
    return true;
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
