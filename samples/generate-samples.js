// ============================================================================
// Genera los modelos de prueba de /samples (pieza en "L" cerrada, 20 triángulos).
// Uso: node samples/generate-samples.js
//
// Medidas en coordenadas del editor (Y arriba): X 0..2, Y 0..3, Z 0..1.
//   l-shape.obj  -> Y arriba, coordenadas tal cual.
//   l-shape-cm.obj -> igual pero en centímetros (x100), para probar el Tamaño del nodo sdMesh.
//   l-shape.stl  -> Z arriba (como exporta Blender por defecto).
//   l-shape.glb  -> jerarquía padre/hijo con traslaciones que centran la pieza en X y Z.
//   l-shape-espejo.glb -> la L y una copia con escala negativa (espejo en X): prueba la orientación.
//   torus-normales-espejo.glb -> el toro con normales suaves (atributo NORMAL) dos veces: tal cual y
//     espejado con escala no uniforme: prueba el sombreado "Del archivo" (matriz de normales + espejo).
//   colores.glb -> la L con dos materiales (tapas rojas, costados azules) y el toro con colores de
//     vértice (COLOR_0, degradé): prueba "Color: Del archivo".
//   torus-colores.obj -> el toro con colores de vértice en el OBJ ('v x y z r g b', en sRGB).
//   textura.glb -> la L con una textura de cuadrantes (orientación) y el toro con franjas repetidas
//     (REPEAT, segunda textura de otro tamaño): prueba las texturas de la vista exacta.
//   caja-abierta.obj -> caja con un agujero con isla (arriba) y uno simple (abajo): prueba "Cerrar agujeros".
//   piezas-cruzadas.obj -> piezas cerradas que se atraviesan: prueba el signo de la unión.
//   tapa-torcida.obj -> vaso abierto con el borde ondulado: prueba la tapa de "Cerrar agujeros" con
//     puntos interiores (sin ellos la tapa se ve rayada).
// Los bounding boxes esperados están en samples/README.md.
// ============================================================================

const fs = require('fs');
const path = require('path');

// Polígono en L en el plano XY, en sentido antihorario visto desde +Z.
const L = [[0, 0], [2, 0], [2, 1], [1, 1], [1, 3], [0, 3]];
const DEPTH = 1;
const CAP_TRIS = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 5]];

// Vértices: 0..5 en z=0, 6..11 en z=DEPTH.
const vertices = [
  ...L.map(([x, y]) => [x, y, 0]),
  ...L.map(([x, y]) => [x, y, DEPTH])
];
const n = L.length;
const triangles = [];
CAP_TRIS.forEach(([a, b, c]) => triangles.push([a + n, b + n, c + n])); // tapa z=DEPTH, normal +Z
CAP_TRIS.forEach(([a, b, c]) => triangles.push([a, c, b]));             // tapa z=0, normal -Z
for (let i = 0; i < n; i++) {                                          // laterales, normal hacia afuera
  const j = (i + 1) % n;
  triangles.push([i, j, j + n]);
  triangles.push([i, j + n, i + n]);
}

const out = name => path.join(__dirname, name);

// --- OBJ (Y arriba) ---------------------------------------------------------
const obj = [
  '# Pieza en L de prueba (Y arriba). Bbox esperado: min (0, 0, 0) max (2, 3, 1)',
  'o LShape',
  ...vertices.map(v => `v ${v.join(' ')}`),
  ...triangles.map(t => `f ${t.map(i => i + 1).join(' ')}`)
].join('\n') + '\n';
fs.writeFileSync(out('l-shape.obj'), obj);

// --- OBJ en centímetros (x100): para probar "Tamaño" / "Normalizar a 2" del nodo sdMesh ---
const objCm = [
  '# Pieza en L en centimetros (Y arriba). Bbox esperado: min (0, 0, 0) max (200, 300, 100)',
  'o LShapeCm',
  ...vertices.map(v => `v ${v.map(c => c * 100).join(' ')}`),
  ...triangles.map(t => `f ${t.map(i => i + 1).join(' ')}`)
].join('\n') + '\n';
fs.writeFileSync(out('l-shape-cm.obj'), objCm);

// --- STL ASCII (Z arriba): editor (x, y, z) -> Blender (x, -z, y) -----------
const toZUp = ([x, y, z]) => [x, -z, y];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = v => { const l = Math.hypot(...v) || 1; return v.map(c => c / l); };
const stlLines = ['solid LShape'];
triangles.forEach(t => {
  const [a, b, c] = t.map(i => toZUp(vertices[i]));
  const nrm = norm(cross(sub(b, a), sub(c, a)));
  stlLines.push(`  facet normal ${nrm.map(x => x + 0).join(' ')}`, '    outer loop');
  [a, b, c].forEach(v => stlLines.push(`      vertex ${v.map(x => x + 0).join(' ')}`));
  stlLines.push('    endloop', '  endfacet');
});
stlLines.push('endsolid LShape');
fs.writeFileSync(out('l-shape.stl'), stlLines.join('\n') + '\n');

// --- GLB (Y arriba, jerarquía) ----------------------------------------------
// padre: traslación (0, 0.5, 0) ; hijo (con la malla): traslación (-1, -0.5, -0.5)
// => mundo = vértice + (-1, 0, -0.5)
const posData = new Float32Array(vertices.flat());
const idxData = new Uint16Array(triangles.flat());
const posBytes = Buffer.from(posData.buffer);
const idxBytes = Buffer.from(idxData.buffer);
const pad4 = len => (4 - (len % 4)) % 4;
const idxOffset = posBytes.length + pad4(posBytes.length);
const binLength = idxOffset + idxBytes.length;
const bin = Buffer.alloc(binLength + pad4(binLength));
posBytes.copy(bin, 0);
idxBytes.copy(bin, idxOffset);

function writeGlb(file, rootNodes, nodes) {
const gltf = {
  asset: { version: '2.0', generator: 'sdfeditor samples/generate-samples.js' },
  scene: 0,
  scenes: [{ nodes: rootNodes }],
  nodes,
  meshes: [{ name: 'LShape', primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
  buffers: [{ byteLength: bin.length }],
  bufferViews: [
    { buffer: 0, byteOffset: 0, byteLength: posBytes.length, target: 34962 },
    { buffer: 0, byteOffset: idxOffset, byteLength: idxBytes.length, target: 34963 }
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: vertices.length, type: 'VEC3', min: [0, 0, 0], max: [2, 3, DEPTH] },
    { bufferView: 1, componentType: 5123, count: idxData.length, type: 'SCALAR' }
  ]
};
let json = Buffer.from(JSON.stringify(gltf), 'utf8');
json = Buffer.concat([json, Buffer.alloc(pad4(json.length), 0x20)]);

const header = Buffer.alloc(12);
const totalLength = 12 + 8 + json.length + 8 + bin.length;
header.writeUInt32LE(0x46546c67, 0); // 'glTF'
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLength, 8);
const chunk = (type, data) => {
  const h = Buffer.alloc(8);
  h.writeUInt32LE(data.length, 0);
  h.writeUInt32LE(type, 4);
  return Buffer.concat([h, data]);
};
fs.writeFileSync(out(file), Buffer.concat([header, chunk(0x4e4f534a, json), chunk(0x004e4942, bin)]));
}
writeGlb('l-shape.glb', [0], [
  { name: 'Padre', translation: [0, 0.5, 0], children: [1] },
  { name: 'LShape', translation: [-1, -0.5, -0.5], mesh: 0 }
]);
// La misma malla dos veces: tal cual y espejada con escala (-1, 1, 1). El espejo invierte el orden
// de los vértices y el importador tiene que darlo vuelta (glTF: determinante negativo).
// Mundo: la L en X 0.25..2.25 y su reflejo en X -2.25..-0.25.
writeGlb('l-shape-espejo.glb', [0, 1], [
  { name: 'LShape', translation: [0.25, 0, 0], mesh: 0 },
  { name: 'LShapeEspejo', translation: [-0.25, 0, 0], scale: [-1, 1, 1], mesh: 0 }
]);

console.log(`OK: ${vertices.length} vértices, ${triangles.length} triángulos -> l-shape.obj / .stl / .glb, l-shape-espejo.glb`);

// --- Toro low-poly (Y arriba): forma con agujero para probar el signo (winding number) del ----
// "GLSL completo". R = 1 (radio mayor, anillo en el plano XZ), r = 0.4, 16 x 8 segmentos = 256 triángulos.
// Bbox esperado: min (-1.4, -0.4, -1.4) · max (1.4, 0.4, 1.4).
const TORUS_R = 1, TORUS_r = 0.4, SEG_MAJOR = 16, SEG_MINOR = 8;
const tv = [];
for (let i = 0; i < SEG_MAJOR; i++) {
  const u = (i / SEG_MAJOR) * 2 * Math.PI;
  for (let j = 0; j < SEG_MINOR; j++) {
    const v = (j / SEG_MINOR) * 2 * Math.PI;
    const rr = TORUS_R + TORUS_r * Math.cos(v);
    tv.push([rr * Math.cos(u), TORUS_r * Math.sin(v), rr * Math.sin(u)].map(c => Number(c.toFixed(6)) + 0));
  }
}
const tIdx = (i, j) => (i % SEG_MAJOR) * SEG_MINOR + (j % SEG_MINOR);
const tt = [];
for (let i = 0; i < SEG_MAJOR; i++) {
  for (let j = 0; j < SEG_MINOR; j++) {
    const a = tIdx(i, j), b = tIdx(i + 1, j), c = tIdx(i + 1, j + 1), d = tIdx(i, j + 1);
    tt.push([a, d, c], [a, c, b]); // normales hacia afuera
  }
}
const torusObj = [
  `# Toro low-poly (Y arriba), R=${TORUS_R} r=${TORUS_r}, ${tt.length} triangulos`,
  'o TorusLowPoly',
  ...tv.map(v => `v ${v.join(' ')}`),
  ...tt.map(t => `f ${t.map(i => i + 1).join(' ')}`)
].join('\n') + '\n';
fs.writeFileSync(out('torus-lowpoly.obj'), torusObj);
console.log(`OK: ${tv.length} vértices, ${tt.length} triángulos -> torus-lowpoly.obj`);

// --- Toro con normales suaves en GLB (atributo NORMAL), dos instancias -----------------------
// Normal analítica del toro en cada vértice (desde el centro del tubo). Nodo 1 tal cual en X +2;
// nodo 2 en X -2 con escala (-1, 2, 1): espejo (determinante negativo) y no uniforme, así que la
// normal correcta en el mundo es la de la inversa traspuesta: (-nx, ny / 2, nz) normalizada.
// Bbox esperado: min (-3.4, -0.8, -1.4) · max (3.4, 0.8, 1.4).
{
  const tn = [];
  for (let i = 0; i < SEG_MAJOR; i++) {
    const u = (i / SEG_MAJOR) * 2 * Math.PI;
    for (let j = 0; j < SEG_MINOR; j++) {
      const v = (j / SEG_MINOR) * 2 * Math.PI;
      tn.push([Math.cos(v) * Math.cos(u), Math.sin(v), Math.cos(v) * Math.sin(u)]);
    }
  }
  const P = Buffer.from(new Float32Array(tv.flat()).buffer);
  const N = Buffer.from(new Float32Array(tn.flat()).buffer);
  const I = Buffer.from(new Uint16Array(tt.flat()).buffer);
  const b = Buffer.concat([P, N, I, Buffer.alloc(pad4(I.length))]);
  const gltf = {
    asset: { version: '2.0', generator: 'sdfeditor samples/generate-samples.js' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'Toro', translation: [2, 0, 0], mesh: 0 },
      { name: 'ToroEspejo', translation: [-2, 0, 0], scale: [-1, 2, 1], mesh: 0 }
    ],
    meshes: [{ name: 'Toro', primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, mode: 4 }] }],
    buffers: [{ byteLength: b.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: P.length, target: 34962 },
      { buffer: 0, byteOffset: P.length, byteLength: N.length, target: 34962 },
      { buffer: 0, byteOffset: P.length + N.length, byteLength: I.length, target: 34963 }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: tv.length, type: 'VEC3', min: [-1.4, -0.4, -1.4], max: [1.4, 0.4, 1.4] },
      { bufferView: 1, componentType: 5126, count: tn.length, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: tt.length * 3, type: 'SCALAR' }
    ]
  };
  let json = Buffer.from(JSON.stringify(gltf), 'utf8');
  json = Buffer.concat([json, Buffer.alloc(pad4(json.length), 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + b.length, 8);
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  fs.writeFileSync(out('torus-normales-espejo.glb'), Buffer.concat([header, chunk(0x4e4f534a, json), chunk(0x004e4942, b)]));
  console.log(`OK: ${tt.length * 2} triángulos con normales -> torus-normales-espejo.glb`);
}

// --- Colores ------------------------------------------------------------------------------------
// Color de vértice del toro (sRGB): rojo según el ángulo alrededor de Y, verde según la altura.
const torusColor = ([x, y, z]) => [0.5 + 0.5 * Math.cos(Math.atan2(z, x)), 0.5 + 0.5 * y / TORUS_r, 0.2].map(c => Number(c.toFixed(4)) + 0);
const srgbToLinear = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

// OBJ con colores de vértice (extensión común de Blender/MeshLab: 'v x y z r g b', valores sRGB).
// Bbox esperado: el del toro, min (-1.4, -0.4, -1.4) · max (1.4, 0.4, 1.4).
fs.writeFileSync(out('torus-colores.obj'), [
  `# Toro low-poly con colores de vertice (sRGB), ${tt.length} triangulos`,
  'o TorusColores',
  ...tv.map(v => `v ${v.join(' ')} ${torusColor(v).join(' ')}`),
  ...tt.map(t => `f ${t.map(i => i + 1).join(' ')}`)
].join('\n') + '\n');
console.log(`OK: ${tt.length} triángulos con colores de vértice -> torus-colores.obj`);

// GLB: la L (mundo X 0..2, como l-shape.obj, corrida a X +1.5) con dos materiales: tapas (primeros 8
// triángulos) rojas y costados azules; y el toro en X -2 con COLOR_0 (lineal, como pide glTF) = torusColor.
// Bbox esperado: min (-3.4, -0.4, -1.4) · max (3.5, 3, 1.4).
{
  const P = Buffer.from(new Float32Array(vertices.flat()).buffer);
  const Icap = Buffer.from(new Uint16Array(triangles.slice(0, 8).flat()).buffer);
  const Iside = Buffer.from(new Uint16Array(triangles.slice(8).flat()).buffer);
  const TP = Buffer.from(new Float32Array(tv.flat()).buffer);
  const TC = Buffer.from(new Float32Array(tv.map(v => torusColor(v).map(srgbToLinear)).flat()).buffer);
  const TI = Buffer.from(new Uint16Array(tt.flat()).buffer);
  const parts = [P, Icap, Iside, TP, TC, TI];
  const views = [], chunks = [];
  let off = 0;
  for (const p of parts) {
    views.push({ buffer: 0, byteOffset: off, byteLength: p.length });
    chunks.push(p, Buffer.alloc(pad4(p.length)));
    off += p.length + pad4(p.length);
  }
  const b = Buffer.concat(chunks);
  const gltf = {
    asset: { version: '2.0', generator: 'sdfeditor samples/generate-samples.js' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'LColores', translation: [1.5, 0, -0.5], mesh: 0 },
      { name: 'ToroColores', translation: [-2, 0, 0], mesh: 1 }
    ],
    materials: [
      { name: 'Rojo', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } },
      { name: 'Azul', pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 1] } },
      { name: 'Blanco', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } }
    ],
    meshes: [
      { name: 'LColores', primitives: [
        { attributes: { POSITION: 0 }, indices: 1, material: 0, mode: 4 },
        { attributes: { POSITION: 0 }, indices: 2, material: 1, mode: 4 }
      ] },
      { name: 'ToroColores', primitives: [{ attributes: { POSITION: 3, COLOR_0: 4 }, indices: 5, material: 2, mode: 4 }] }
    ],
    buffers: [{ byteLength: b.length }],
    bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertices.length, type: 'VEC3', min: [0, 0, 0], max: [2, 3, DEPTH] },
      { bufferView: 1, componentType: 5123, count: 24, type: 'SCALAR' },
      { bufferView: 2, componentType: 5123, count: (triangles.length - 8) * 3, type: 'SCALAR' },
      { bufferView: 3, componentType: 5126, count: tv.length, type: 'VEC3', min: [-1.4, -0.4, -1.4], max: [1.4, 0.4, 1.4] },
      { bufferView: 4, componentType: 5126, count: tv.length, type: 'VEC3' },
      { bufferView: 5, componentType: 5123, count: tt.length * 3, type: 'SCALAR' }
    ]
  };
  let json = Buffer.from(JSON.stringify(gltf), 'utf8');
  json = Buffer.concat([json, Buffer.alloc(pad4(json.length), 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + b.length, 8);
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  fs.writeFileSync(out('colores.glb'), Buffer.concat([header, chunk(0x4e4f534a, json), chunk(0x004e4942, b)]));
  console.log(`OK: L con 2 materiales + toro con COLOR_0 -> colores.glb`);
}

// --- Texturas (PNG embebido) --------------------------------------------------------------------
// PNG RGB sin compresión externa (zlib de Node). px(x, y) -> [r, g, b] 0..255, y = 0 arriba.
function makePng(w, h, px) {
  const zlib = require('zlib');
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; // 8 bits, RGB
  const raw = Buffer.alloc((3 * w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(px(x, y), y * (3 * w + 1) + 1 + 3 * x);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// Cuadrantes 64×64 (arriba-izq. rojo, arriba-der. verde, abajo-izq. azul, abajo-der. blanco) con una
// grilla negra cada 8 píxeles: muestra la orientación y el filtrado.
const pngQuad = makePng(64, 64, (x, y) => (x % 8 === 0 || y % 8 === 0) ? [0, 0, 0]
  : y < 32 ? (x < 32 ? [230, 40, 40] : [40, 200, 60]) : (x < 32 ? [40, 70, 230] : [245, 245, 245]));
// Franjas 32×8: amarillo / violeta a lo ancho (u); el toro la repite 4 veces alrededor (REPEAT)
const pngStripes = makePng(32, 8, x => (x < 16 ? [250, 210, 40] : [140, 50, 200]));
{
  // La L con UV planas en XY: u = x / 2, v = 1 - y / 3 (v = 0 arriba de la imagen, como glTF): la
  // imagen se ve derecha en la cara del frente. Arriba de la L: rojo; abajo a la izq.: azul; abajo a la
  // der. (el pie de la L): blanco. El verde (arriba a la der.) cae fuera de la L.
  const LP = Buffer.from(new Float32Array(vertices.flat()).buffer);
  const LUV = Buffer.from(new Float32Array(vertices.map(([x, y]) => [x / 2, 1 - y / 3]).flat()).buffer);
  const LI = Buffer.from(new Uint16Array(triangles.flat()).buffer);
  // Toro con la costura duplicada (17 × 9 vértices) para que las UV no salten: u = 4 · ángulo mayor / 2π
  const TV = [], TUV = [], TT = [];
  for (let i = 0; i <= SEG_MAJOR; i++) {
    const u = (i / SEG_MAJOR) * 2 * Math.PI;
    for (let j = 0; j <= SEG_MINOR; j++) {
      const v = (j / SEG_MINOR) * 2 * Math.PI;
      const rr = TORUS_R + TORUS_r * Math.cos(v);
      TV.push([rr * Math.cos(u), TORUS_r * Math.sin(v), rr * Math.sin(u)].map(c => Number(c.toFixed(6)) + 0));
      TUV.push([4 * i / SEG_MAJOR, j / SEG_MINOR]);
    }
  }
  const ti = (i, j) => i * (SEG_MINOR + 1) + j;
  for (let i = 0; i < SEG_MAJOR; i++) for (let j = 0; j < SEG_MINOR; j++) {
    const a = ti(i, j), b = ti(i + 1, j), c = ti(i + 1, j + 1), d = ti(i, j + 1);
    TT.push([a, d, c], [a, c, b]);
  }
  const parts = [LP, LUV, LI, Buffer.from(new Float32Array(TV.flat()).buffer), Buffer.from(new Float32Array(TUV.flat()).buffer),
    Buffer.from(new Uint16Array(TT.flat()).buffer), pngQuad, pngStripes];
  const views = [], chunks = [];
  let off = 0;
  for (const p of parts) {
    views.push({ buffer: 0, byteOffset: off, byteLength: p.length });
    chunks.push(p, Buffer.alloc(pad4(p.length)));
    off += p.length + pad4(p.length);
  }
  const b = Buffer.concat(chunks);
  const gltf = {
    asset: { version: '2.0', generator: 'sdfeditor samples/generate-samples.js' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'LTextura', translation: [0.5, 0, -0.5], mesh: 0 },
      { name: 'ToroTextura', translation: [-2, 1.5, 0], mesh: 1 }
    ],
    images: [{ bufferView: 6, mimeType: 'image/png' }, { bufferView: 7, mimeType: 'image/png' }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    textures: [{ source: 0, sampler: 0 }, { source: 1, sampler: 0 }],
    materials: [
      { name: 'Cuadrantes', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { name: 'Franjas', pbrMetallicRoughness: { baseColorTexture: { index: 1 } } }
    ],
    meshes: [
      { name: 'LTextura', primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0, mode: 4 }] },
      { name: 'ToroTextura', primitives: [{ attributes: { POSITION: 3, TEXCOORD_0: 4 }, indices: 5, material: 1, mode: 4 }] }
    ],
    buffers: [{ byteLength: b.length }],
    bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertices.length, type: 'VEC3', min: [0, 0, 0], max: [2, 3, DEPTH] },
      { bufferView: 1, componentType: 5126, count: vertices.length, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: triangles.length * 3, type: 'SCALAR' },
      { bufferView: 3, componentType: 5126, count: TV.length, type: 'VEC3', min: [-1.4, -0.4, -1.4], max: [1.4, 0.4, 1.4] },
      { bufferView: 4, componentType: 5126, count: TUV.length, type: 'VEC2' },
      { bufferView: 5, componentType: 5123, count: TT.length * 3, type: 'SCALAR' }
    ]
  };
  let json = Buffer.from(JSON.stringify(gltf), 'utf8');
  json = Buffer.concat([json, Buffer.alloc(pad4(json.length), 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + b.length, 8);
  const chunk = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  fs.writeFileSync(out('textura.glb'), Buffer.concat([header, chunk(0x4e4f534a, json), chunk(0x004e4942, b)]));
  console.log(`OK: L con textura de cuadrantes + toro con franjas -> textura.glb`);
}

// --- Blob orgánico (Y arriba): icosfera subdividida 4 veces (5120 triángulos) con el radio ------
// deformado por ondas suaves. Al desplazar solo a lo largo del radio (y con amplitud < 1) sigue
// cerrada y sin autointersecciones. Supera el límite de triángulos del "GLSL completo" (1000):
// sirve para probar la exportación como red neuronal.
const phi = (1 + Math.sqrt(5)) / 2;
let iv = [[-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0], [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
  [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]].map(v => { const l = Math.hypot(...v); return v.map(c => c / l); });
let it = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
for (let level = 0; level < 4; level++) {
  const cache = new Map();
  const mid = (a, b) => {
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (!cache.has(key)) {
      const m = iv[a].map((c, k) => (c + iv[b][k]) / 2);
      const l = Math.hypot(...m);
      iv.push(m.map(c => c / l));
      cache.set(key, iv.length - 1);
    }
    return cache.get(key);
  };
  const next = [];
  for (const [a, b, c] of it) {
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
  }
  it = next;
}
const blobRadius = ([x, y, z]) => 1
  + 0.22 * Math.sin(3 * x + 1.3) * Math.sin(2 * y + 0.4)
  + 0.15 * Math.sin(4 * z + 2.1 * x)
  + 0.10 * Math.cos(5 * y - 1.7 * z);
const bv = iv.map(v => { const r = blobRadius(v); return v.map(c => Number((c * r).toFixed(6)) + 0); });
const blobObj = [
  `# Blob organico (Y arriba): icosfera subdividida con radio deformado, ${it.length} triangulos`,
  'o BlobOrganic',
  ...bv.map(v => `v ${v.join(' ')}`),
  ...it.map(t => `f ${t.map(i => i + 1).join(' ')}`)
].join('\n') + '\n';
fs.writeFileSync(out('blob-organic.obj'), blobObj);
console.log(`OK: ${bv.length} vértices, ${it.length} triángulos -> blob-organic.obj`);

// --- Caja con agujeros (Y arriba): prueba "Cerrar agujeros" ---------------------------------------
// Caja X 0..3, Y 0..1.5, Z 0..3 hecha con caras en grilla (los bordes comparten vértices). Arriba solo
// queda el cuadrado del centro: un agujero con una isla adentro. Abajo falta el cuadrado del centro:
// un agujero simple. Rellenos, tiene que dar la caja exacta.
{
  const ids = new Map(), V = [], F = [];
  const vid = p => { const k = p.join(','); if (!ids.has(k)) { ids.set(k, V.length + 1); V.push(p); } return ids.get(k); };
  // Cara en grilla nu × nv desde o, lados U y V (normal hacia afuera = U × V); keep(i, j) decide cada celda
  const face = (o, U, Vv, nu, nv, keep = () => true) => {
    const at = (i, j) => vid([0, 1, 2].map(c => Number((o[c] + U[c] * i / nu + Vv[c] * j / nv).toFixed(6)) + 0));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      if (!keep(i, j)) continue;
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
      F.push([a, b, c], [a, c, d]);
    }
  };
  const X = [3, 0, 0], Y = [0, 1.5, 0], Z = [0, 0, 3];
  face([0, 1.5, 0], Z, X, 3, 3, (i, j) => i === 1 && j === 1); // arriba: solo la isla del centro
  face([0, 0, 0], X, Z, 3, 3, (i, j) => !(i === 1 && j === 1)); // abajo: sin el centro
  face([0, 0, 0], Z, Y, 3, 1);  // x = 0
  face([3, 0, 0], Y, Z, 1, 3);  // x = 3
  face([0, 0, 0], Y, X, 1, 3);  // z = 0
  face([0, 0, 3], X, Y, 3, 1);  // z = 3
  fs.writeFileSync(out('caja-abierta.obj'), '# Caja con agujeros (arriba con una isla, abajo simple): prueba "Cerrar agujeros"\n' +
    V.map(p => `v ${p.join(' ')}`).join('\n') + '\n' + F.map(f => `f ${f.join(' ')}`).join('\n') + '\n');
  console.log(`OK: caja abierta, ${F.length} triángulos -> caja-abierta.obj`);
}

// --- Vaso con el borde ondulado (Y arriba): prueba la tapa de "Cerrar agujeros" en un borde torcido ---
// Cilindro de radio 1 con fondo; el borde de arriba está a la altura 1,5 + 0,15·sin(3θ) (θ desde +X hacia
// +Z), así que el agujero no es plano. La tapa ideal (membrana tensada sobre ese borde) es
// y = 1,5 + 0,15·(3x²z − z³): tools/test-exact-sdf.js compara contra eso.
{
  const N = 48, RINGS = 6, V = [[0, 0, 0]], F = [];
  const rim = th => 1.5 + 0.15 * Math.sin(3 * th);
  const r6 = x => Number(x.toFixed(6)) + 0;
  for (let k = 0; k <= RINGS; k++) for (let i = 0; i < N; i++) {
    const th = 2 * Math.PI * i / N;
    V.push([r6(Math.cos(th)), r6(rim(th) * k / RINGS), r6(Math.sin(th))]);
  }
  const at = (k, i) => 2 + k * N + (i % N); // índices de OBJ (1 = centro del fondo)
  for (let i = 0; i < N; i++) {
    F.push([1, at(0, i), at(0, i + 1)]); // fondo, normal hacia -Y
    for (let k = 0; k < RINGS; k++) F.push([at(k, i), at(k + 1, i), at(k + 1, i + 1)], [at(k, i), at(k + 1, i + 1), at(k, i + 1)]);
  }
  const NL = '\n';
  fs.writeFileSync(out('tapa-torcida.obj'), '# Vaso abierto con el borde ondulado (Y arriba): prueba la tapa de "Cerrar agujeros"' + NL +
    V.map(p => `v ${p.join(' ')}`).join(NL) + NL + F.map(f => `f ${f.join(' ')}`).join(NL) + NL);
  console.log(`OK: vaso abierto, ${F.length} triángulos -> tapa-torcida.obj`);
}

// --- Piezas cerradas que se atraviesan (Y arriba): prueba el signo de la unión -------------------
// Cada pieza es cerrada y está bien orientada, pero se meten unas en otras (como dos objetos de
// Blender exportados juntos sin unir). Adentro de la unión hay caras "enterradas" de otra pieza:
// el signo por pseudo-normal de esa pieza dice "afuera" aunque el punto esté adentro de la vecina.
//  - dos barras en cruz (X y Z): ningún vértice cae adentro de la otra, solo se cruzan aristas y caras;
//  - una esfera que se mete en la punta +X de la barra X;
//  - una esfera chica entera adentro de la barra Z (pieza anidada: toda su superficie enterrada);
//  - un toro aparte, que no toca a nadie (no tiene que costar nada de más).
// bbox min (-1.5, -0.6, -1.5) · max (2.3, 0.6, 2.95).
{
  const V = [], F = [];
  const box = (lo, hi) => {
    const b = V.length + 1;
    for (let i = 0; i < 8; i++) V.push([i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);
    // caras con normal hacia afuera (índices locales 0..7: bit 0 = x, bit 1 = y, bit 2 = z)
    [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
      .forEach(([a, c, d, e]) => F.push([b + a, b + c, b + d], [b + a, b + d, b + e]));
  };
  const sphere = (cx, cy, cz, r, nu = 16, nv = 10) => {
    const b = V.length + 1;
    V.push([cx, cy + r, cz]);
    for (let j = 1; j < nv; j++) for (let i = 0; i < nu; i++) {
      const th = Math.PI * j / nv, ph = 2 * Math.PI * i / nu;
      V.push([cx + r * Math.sin(th) * Math.cos(ph), cy + r * Math.cos(th), cz - r * Math.sin(th) * Math.sin(ph)].map(v => +v.toFixed(6)));
    }
    V.push([cx, cy - r, cz]);
    const ring = (j, i) => b + 1 + (j - 1) * nu + (i % nu);
    const bottom = b + 1 + (nv - 1) * nu;
    for (let i = 0; i < nu; i++) {
      F.push([b, ring(1, i), ring(1, i + 1)]);
      for (let j = 1; j < nv - 1; j++) F.push([ring(j, i), ring(j + 1, i), ring(j + 1, i + 1)], [ring(j, i), ring(j + 1, i + 1), ring(j, i + 1)]);
      F.push([ring(nv - 1, i), bottom, ring(nv - 1, i + 1)]);
    }
  };
  const torus = (cx, cy, cz, R, r, nu = 16, nv = 8) => {
    const b = V.length + 1;
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const u = 2 * Math.PI * i / nu, v = 2 * Math.PI * j / nv;
      V.push([cx + (R + r * Math.cos(v)) * Math.cos(u), cy + r * Math.sin(v), cz + (R + r * Math.cos(v)) * Math.sin(u)].map(x => +x.toFixed(6)));
    }
    const id = (i, j) => b + (i % nu) * nv + (j % nv);
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) F.push([id(i, j), id(i, j + 1), id(i + 1, j + 1)], [id(i, j), id(i + 1, j + 1), id(i + 1, j)]);
  };
  box([-1.5, -0.4, -0.4], [1.5, 0.4, 0.4]);   // barra X
  box([-0.4, -0.4, -1.5], [0.4, 0.4, 1.5]);   // barra Z (cruza a la barra X)
  sphere(1.7, 0, 0, 0.6);                     // se mete en la punta +X
  sphere(0, 0, -1.1, 0.25);                   // anidada en la barra Z
  torus(0, 0, 2.4, 0.4, 0.15);                // aparte
  fs.writeFileSync(out('piezas-cruzadas.obj'), '# Piezas cerradas que se atraviesan: prueba el signo de la union\n' +
    V.map(p => `v ${p.join(' ')}`).join('\n') + '\n' + F.map(f => `f ${f.join(' ')}`).join('\n') + '\n');
  console.log(`OK: piezas cruzadas, ${F.length} triángulos -> piezas-cruzadas.obj`);
}

// --- Instancias (Y arriba): una pieza repetida 8 veces + una base única ---------------------------
// Prueba las instancias del "GLSL completo": la pieza (huevo asimétrico, 288 triángulos) va una sola
// vez y cada copia se dibuja con su rotación y traslación. 2316 triángulos en total (pasa el límite
// de 2048 exactos), 300 distintos. Las copias 7 y 8 se cruzan entre sí (prueba la unión).
{
  const V = [], F = [];
  const nu = 16, nv = 10;
  const egg = [];
  egg.push([0, 0.7, 0]);
  for (let j = 1; j < nv; j++) for (let i = 0; i < nu; i++) {
    const th = Math.PI * j / nv, ph = 2 * Math.PI * i / nu;
    const r = 0.45 * Math.sin(th) * (1 + 0.25 * Math.cos(ph));      // asimétrico en X
    egg.push([r * Math.cos(ph), 0.7 * Math.cos(th) + 0.1 * Math.sin(th) ** 2, -r * Math.sin(ph)]);
  }
  egg.push([0, -0.7, 0]);
  const ring = (j, i) => 1 + (j - 1) * nu + (i % nu);
  const eggF = [];
  for (let i = 0; i < nu; i++) {
    eggF.push([0, ring(1, i), ring(1, i + 1)]);
    for (let j = 1; j < nv - 1; j++) eggF.push([ring(j, i), ring(j + 1, i), ring(j + 1, i + 1)], [ring(j, i), ring(j + 1, i + 1), ring(j, i + 1)]);
    eggF.push([ring(nv - 1, i), egg.length - 1, ring(nv - 1, i + 1)]);
  }
  const rot = (ax, ay, az) => {
    const [cx, sx, cy, sy, cz, sz] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay), Math.cos(az), Math.sin(az)];
    return v => { let [x, y, z] = v; [y, z] = [cy * 0 + cx * y - sx * z, sx * y + cx * z]; [x, z] = [cy * x + sy * z, -sy * x + cy * z]; [x, y] = [cz * x - sz * y, sz * x + cz * y]; return [x, y, z]; };
  };
  const place = (R, t) => {
    const b = V.length + 1;
    egg.forEach(v => V.push(R(v).map((c, k) => +(c + t[k]).toFixed(6))));
    eggF.forEach(f => F.push(f.map(i => b + i)));
  };
  for (let k = 0; k < 6; k++) {
    const a = 2 * Math.PI * k / 6;
    place(rot(0.3 * k, a, 0.2 + 0.1 * k), [2 * Math.cos(a), 0, 2 * Math.sin(a)]);
  }
  place(rot(0.4, 0.1, 1.2), [0, 1.2, 0]);
  place(rot(-0.5, 0.9, 0.3), [0.35, 1.5, 0.2]);   // cruza a la anterior
  // base única: caja 5 x 0.3 x 5
  const b = V.length + 1;
  for (let i = 0; i < 8; i++) V.push([i & 1 ? 2.5 : -2.5, i & 2 ? -0.6 : -0.9, i & 4 ? 2.5 : -2.5]);
  [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
    .forEach(([a, c, d, e]) => F.push([b + a, b + c, b + d], [b + a, b + d, b + e]));
  fs.writeFileSync(out('instancias.obj'), '# Una pieza repetida 8 veces (rotada) + una base: prueba las instancias del GLSL completo\n' +
    V.map(p => `v ${p.join(' ')}`).join('\n') + '\n' + F.map(f => `f ${f.join(' ')}`).join('\n') + '\n');
  console.log(`OK: instancias, ${F.length} triángulos -> instancias.obj`);
}

// --- Esfera con relieve (Y arriba): 48 x 32 gajos, 2976 triángulos -------------------------------
// Pasa los 2048 triángulos exactos del "GLSL completo" en GLSL ES 1.00 pero entra exacta en Shadertoy
// (sus tablas ocupan 3879 de los 4000 vec4 del tope de arrays): prueba ese límite. Polos con un solo
// vértice (abanicos), radio deformado por ondas suaves: cerrada y sin autointersecciones.
{
  const SEG = 48, RINGS = 32;
  const radius = (th, ph) => 1 + 0.08 * Math.sin(5 * ph) * Math.sin(3 * th) + 0.05 * Math.cos(7 * th);
  const V = [[0, radius(0, 0), 0]];
  for (let j = 1; j < RINGS; j++) for (let i = 0; i < SEG; i++) {
    const th = Math.PI * j / RINGS, ph = 2 * Math.PI * i / SEG, r = radius(th, ph);
    V.push([r * Math.sin(th) * Math.cos(ph), r * Math.cos(th), r * Math.sin(th) * Math.sin(ph)].map(c => Number(c.toFixed(6)) + 0));
  }
  V.push([0, -radius(Math.PI, 0), 0]);
  const ring = (j, i) => 2 + (j - 1) * SEG + (i % SEG); // índice OBJ (desde 1) del vértice i del anillo j
  const bottom = V.length, F = [];
  for (let i = 0; i < SEG; i++) {
    F.push([1, ring(1, i + 1), ring(1, i)]);                                   // casquete de arriba
    for (let j = 1; j < RINGS - 1; j++) F.push([ring(j, i), ring(j, i + 1), ring(j + 1, i + 1)], [ring(j, i), ring(j + 1, i + 1), ring(j + 1, i)]);
    F.push([bottom, ring(RINGS - 1, i), ring(RINGS - 1, i + 1)]);             // casquete de abajo
  }
  fs.writeFileSync(out('esfera-relieve.obj'), `# Esfera con relieve (Y arriba), ${F.length} triangulos: entra exacta en Shadertoy, no en GLSL ES 1.00\n` +
    'o EsferaRelieve\n' + V.map(p => `v ${p.join(' ')}`).join('\n') + '\n' + F.map(f => `f ${f.join(' ')}`).join('\n') + '\n');
  console.log(`OK: esfera con relieve, ${V.length} vértices, ${F.length} triángulos -> esfera-relieve.obj`);
}
