// ============================================================================
// Prueba "golden" (Node, sin dependencias) de los shaders que genera shader-generator.js.
//   node tools/test-golden-shaders.js            compara contra tools/golden/
//   node tools/test-golden-shaders.js --update   reescribe tools/golden/ (después de un cambio buscado)
//   node tools/test-golden-shaders.js --dump     además escribe TODOS los casos (también los de más de
//                                                100 KB) en tools/golden-dump/ con un index.json, para
//                                                compilarlos en el navegador (tools/golden-compile.html)
// Cubre los presets (editor, editor con cámara en uniforms y "GLSL completo"), una escena con todas
// las primitivas del catálogo y mallas de samples/ en cada representación: vista exacta (con y sin
// sombreado suave), grilla, clusters (cerrada), winding number (abierta) y simetría.
// Sirve para refactorizar sin cambiar la salida: cualquier diferencia de un byte falla y deja el
// shader nuevo en tools/golden/<caso>.actual.glsl para compararlo (git diff --no-index).
// Las salidas de más de 100 KB se guardan solo como hash (tools/golden/hashes.json).
// ============================================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const GOLDEN = path.join(__dirname, 'golden');
const UPDATE = process.argv.includes('--update');
const DUMP = process.argv.includes('--dump');
const BIG = 100 * 1024;

// ---------- cargar los scripts del navegador ----------
// Mismos scripts y orden que js/main.js (con los .glsl), hasta el generador (primitivas incluidas)
const ctx = require('./editor-scripts').createEditorContext({ until: 'js/shader-generator.js' });
const { generateMasterShader, getPresets } = ctx.window.ShaderGenerator;
const { PRIMITIVES, createNode } = ctx.window.SDFLibrary;
const src = fs.readFileSync(path.join(ROOT, 'js/mesh-exact-data.js'), 'utf8').replace(/^export /gm, '');
const med = {};
vm.runInNewContext(src + '\nthis.buildExactData = buildExactData; this.buildClusteredMesh = buildClusteredMesh; this.buildSymmetricClusterMesh = buildSymmetricClusterMesh; this.buildInstancedClusterMesh = buildInstancedClusterMesh;', med);

function parseObj(file) {
  const V = [], out = [];
  for (const line of fs.readFileSync(path.join(ROOT, 'samples', file), 'utf8').split(/\r?\n/)) {
    const s = line.trim().split(/\s+/);
    if (s[0] === 'v') V.push(s.slice(1, 4).map(Number));
    else if (s[0] === 'f') {
      const idx = s.slice(1).map(x => { const i = parseInt(x, 10); return i < 0 ? V.length + i : i - 1; });
      for (let k = 1; k + 1 < idx.length; k++) out.push(...V[idx[0]], ...V[idx[k]], ...V[idx[k + 1]]);
    }
  }
  return new Float32Array(out);
}

// ---------- casos ----------
const cases = []; // [nombre, código]
// Cada "GLSL completo" también en su versión Shadertoy (GLSL ES 3.00, tablas como arrays const)
function addExport(name, scene, opts) {
  cases.push([name, generateMasterShader(scene, opts)]);
  cases.push([name + '-shadertoy', generateMasterShader(scene, { ...opts, target: 'shadertoy' })]);
}
const clone = o => JSON.parse(JSON.stringify(o));
const presets = getPresets();
for (const [key, p] of Object.entries(presets)) {
  cases.push([`preset-${key}`, generateMasterShader(clone(p), {})]);
  cases.push([`preset-${key}-camuniforms`, generateMasterShader(clone(p), { cameraUniforms: true })]);
  addExport(`preset-${key}-export`, clone(p), { meshMode: 'export' });
}

// Todas las primitivas del catálogo, en fila, con sus parámetros por defecto (ids fijos)
{
  const scene = clone(presets.base_user);
  scene.nodes = Object.keys(PRIMITIVES).map((type, i) => createNode(type, { id: `n${i}`, position: { x: (i % 6) * 3, y: Math.floor(i / 6) * 3, z: 0 } }));
  cases.push(['catalogo', generateMasterShader(scene, {})]);
}

// Mallas: una escena con un nodo malla; la info imita a getMeshShaderInfos() de app.js
function meshScene(id, extra = {}) {
  const scene = clone(presets.base_user);
  const node = createNode('sphere', { id: 'nmesh', name: id, position: { x: 0, y: 0, z: 0 }, colorConfig: { color1: '#ffbe0b' } });
  node.type = 'mesh';
  node.meshId = id;
  node.params = {};
  Object.assign(node, extra);
  scene.nodes = [node];
  return scene;
}
function meshInfo(file, { res = 32, closeHoles = false } = {}) {
  const pos = parseObj(file);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], pos[i + c]); hi[c] = Math.max(hi[c], pos[i + c]); }
  const c = lo.map((v, k) => (v + hi[k]) / 2), size = hi.map((v, k) => v - lo[k]);
  const local = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) local[i + k] = pos[i + k] - c[k];
  const voxel = Math.max(...size) * 1.2 / (res - 1);
  const dims = size.map(s => Math.min(res, Math.ceil((s + 0.2 * Math.max(...size)) / voxel) + 1));
  const E = med.buildExactData(pos, undefined, { closeHoles });
  const xyz = a => ({ x: a[0], y: a[1], z: a[2] });
  return {
    local,
    info: {
      name: file,
      status: 'ready',
      halfSize: xyz(size.map(s => s / 2)),
      grid: { min: xyz(dims.map(d => -(d - 1) * voxel / 2)), size: xyz(dims.map(d => (d - 1) * voxel)), dims },
      exact: {
        center: xyz(c), voxel, nodeCount: E.nodeCount, vertBase: E.vertBase, triBase: E.triBase, triStride: E.triStride,
        shadeBase: E.shadeBase || 0, colorBase: E.colorBase || 0, widthLog2: E.widthLog2 || 10, hasColors: !!E.hasColors,
        uvBase: E.uvBase || 0, pieceBase: E.pieceBase || 0, pieceCount: E.pieceCount || 0, triCount: E.triCount
      },
      neural: null, view: 'exact', shading: 'flat', colorMode: 'node', meanColor: [0.8, 0.8, 0.8], texture: null
    }
  };
}
for (const file of ['l-shape.obj', 'torus-lowpoly.obj', 'piezas-cruzadas.obj', 'chef_hat.obj', 'caja-abierta.obj']) {
  const id = file.replace(/[^a-z0-9]/gi, '_');
  const { local, info } = meshInfo(file);
  const closed = !info.name.startsWith('caja');
  const run = (name, inf, opts = {}, nodeExtra = {}) => opts.meshMode === 'export'
    ? addExport(`mesh-${id}-${name}`, meshScene(id, nodeExtra), { meshes: { [id]: inf }, ...opts })
    : cases.push([`mesh-${id}-${name}`, generateMasterShader(meshScene(id, nodeExtra), { meshes: { [id]: inf }, ...opts })]);
  run('exacta', info);
  run('exacta-suave', { ...info, shading: 'smooth' });
  run('grilla', { ...info, view: 'grid' });
  if (closed) {
    const M = med.buildClusteredMesh(local, 16);
    run('export-clusters', { ...info, clusterMesh: M, triangles: local }, { meshMode: 'export' });
    run('export-clusters-suave', { ...info, shading: 'smooth', clusterMesh: M, triangles: local }, { meshMode: 'export' });
    const sym = med.buildSymmetricClusterMesh(local, 16);
    if (sym) run('export-simetria', { ...info, clusterMesh: sym.cluster, symmetry: sym.symmetry }, { meshMode: 'export' });
  } else {
    run('export-winding', { ...info, triangles: local }, { meshMode: 'export' });
  }
}
// Dos mallas que se atraviesan en unión suave (banda exacta ensanchada por k), y una a escala 0,5
{
  const a = meshInfo('torus-lowpoly.obj').info, b = meshInfo('l-shape.obj').info;
  const scene = meshScene('toro');
  const n2 = createNode('sphere', { id: 'nmesh2', name: 'L', position: { x: 0.3, y: 0, z: 0 } });
  Object.assign(n2, { type: 'mesh', meshId: 'ele', params: { sx: 0.5 }, operation: 'smoothUnion', smoothK: 0.3 });
  scene.nodes.push(n2);
  cases.push(['mesh-dos-union-suave', generateMasterShader(scene, { meshes: { toro: a, ele: b } })]);
}
// La misma malla en dos nodos con sombreado suave y colores: cada nodo anota en su envoltura
{
  const { info } = meshInfo('torus-lowpoly.obj');
  const inf = { ...info, shading: 'smooth', colorMode: 'file', exact: { ...info.exact, hasColors: true } };
  const scene = meshScene('toro');
  scene.nodes.push(Object.assign(createNode('sphere', { id: 'nmesh2', name: 'toro 2', position: { x: 2, y: 0, z: 0 } }), { type: 'mesh', meshId: 'toro', params: {}, operation: 'smoothUnion', smoothK: 0.2 }));
  cases.push(['mesh-dos-nodos-suave-color', generateMasterShader(scene, { meshes: { toro: inf } })]);
}
// Textura reducida dentro del "GLSL completo": UV sintéticas (x, z) en el toro, textura 4x4 de 2 capas
{
  const { local, info } = meshInfo('torus-lowpoly.obj');
  const T = local.length / 9;
  const uvs = new Float32Array(6 * T), layers = new Int16Array(T), white = new Float32Array(9 * T).fill(1);
  for (let t = 0; t < T; t++) {
    layers[t] = t % 3 === 0 ? -1 : t % 2;
    for (let c = 0; c < 3; c++) { uvs[6 * t + 2 * c] = local[9 * t + 3 * c] * 0.5; uvs[6 * t + 2 * c + 1] = local[9 * t + 3 * c + 2] * 0.5; }
  }
  const M = med.buildClusteredMesh(local, 16, { cornerColors: white, cornerUVs: uvs, triLayers: layers });
  const texels = new Float32Array(4 * 4 * 2 * 3).map((_, i) => ((i * 37) % 101) / 100);
  addExport('mesh-textura-export', meshScene('tex'), { meshes: { tex: { ...info, colorMode: 'file', clusterMesh: M, exportTexture: { size: 4, layers: 2, texels } } }, meshMode: 'export' });
}
// Piezas repetidas como copias (instancias)
{
  const { local, info } = meshInfo('instancias.obj');
  const inst = med.buildInstancedClusterMesh(local, 16);
  for (const [name, shading] of [['export-copias', 'flat'], ['export-copias-suave', 'smooth']]) {
    addExport(`mesh-instancias-${name}`, meshScene('inst'), { meshes: { inst: { ...info, shading, clusterMesh: inst.cluster, instances: inst.instances } }, meshMode: 'export' });
  }
}
// Red neuronal (pesos sintéticos y fijos: 3 -> 8 -> 8 -> 1), en el editor y en el "GLSL completo"
{
  const { info } = meshInfo('l-shape.obj');
  const layer = (nin, nout, k) => ({ nin, nout, W: Array.from({ length: nin * nout }, (_, i) => Math.sin(k * 7.1 + i * 1.3) * 0.8), b: Array.from({ length: nout }, (_, i) => Math.cos(k + i) * 0.3) });
  const neural = { arch: '8×2', layers: [layer(3, 8, 1), layer(8, 8, 2), layer(8, 1, 3)], band: 0.1, scale: 1.5, lipschitz: 1.25, metrics: { meanErr: 0.002, maxErr: 0.02 } };
  cases.push(['mesh-red-editor', generateMasterShader(meshScene('red'), { meshes: { red: { ...info, view: 'neural', neural } } })]);
  addExport('mesh-red-export', meshScene('red'), { meshes: { red: { ...info, neural } }, meshMode: 'export' });
}
// Más de 2048 triángulos: solo Shadertoy la exporta exacta (sus tablas entran en el tope de arrays)
{
  const { local, info } = meshInfo('esfera-relieve.obj');
  const stats = {};
  const code = generateMasterShader(meshScene('esf'), { meshes: { esf: { ...info, clusterMesh: med.buildClusteredMesh(local, 16) } }, meshMode: 'export', target: 'shadertoy', stats });
  if (stats.treeMeshes.length || stats.arrayElements > ctx.window.ShaderMesh.ARRAY_BUDGET) throw new Error('esfera-relieve: debía ir entera en arrays (' + JSON.stringify(stats) + ')');
  cases.push(['mesh-esfera_relieve-shadertoy', code]);
}
// Malla quitada y malla horneándose
cases.push(['mesh-faltante', generateMasterShader(meshScene('quitada'), { meshes: {} })]);
cases.push(['mesh-horneando', generateMasterShader(meshScene('horneando'), { meshes: { horneando: { name: 'h', status: 'baking', halfSize: { x: 1, y: 1, z: 1 } } } })]);

// ---------- volcar todos los casos (tools/golden-dump/, no va al repo) ----------
if (DUMP) {
  const dir = path.join(__dirname, 'golden-dump');
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
  else fs.mkdirSync(dir);
  const index = cases.map(([name, code]) => {
    fs.writeFileSync(path.join(dir, name + '.glsl'), code);
    return { name, bytes: code.length, shadertoy: /-shadertoy$/.test(name) };
  });
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index, null, 1));
  console.log(`Volcados ${cases.length} casos en tools/golden-dump/`);
}

// ---------- comparar / actualizar ----------
if (!fs.existsSync(GOLDEN)) fs.mkdirSync(GOLDEN);
const hashFile = path.join(GOLDEN, 'hashes.json');
const hashes = fs.existsSync(hashFile) ? JSON.parse(fs.readFileSync(hashFile, 'utf8')) : {};
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const readLF = f => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'); // git (autocrlf) puede pasarlo a CRLF
let fails = 0, same = 0;
const names = new Set();
for (const [name, code] of cases) {
  if (names.has(name)) throw new Error('caso repetido: ' + name);
  names.add(name);
  const file = path.join(GOLDEN, name + '.glsl');
  const actualFile = path.join(GOLDEN, name + '.actual.glsl');
  if (fs.existsSync(actualFile)) fs.unlinkSync(actualFile);
  const big = code.length > BIG;
  if (UPDATE) {
    if (big) { hashes[name] = { sha256: sha(code), bytes: code.length }; if (fs.existsSync(file)) fs.unlinkSync(file); }
    else { fs.writeFileSync(file, code); delete hashes[name]; }
    continue;
  }
  const ok = big ? hashes[name] && hashes[name].sha256 === sha(code)
    : fs.existsSync(file) && readLF(file) === code;
  if (ok) { same++; continue; }
  fails++;
  fs.writeFileSync(actualFile, code);
  let where = '';
  if (!big && fs.existsSync(file)) {
    const a = readLF(file).split('\n'), b = code.split('\n');
    const i = a.findIndex((l, k) => l !== b[k]);
    where = ` (primera diferencia en la línea ${i + 1}: "${(a[i] || '').trim().slice(0, 70)}" -> "${(b[i] || '').trim().slice(0, 70)}")`;
  } else if (big) where = ` (${hashes[name] ? `hash distinto, ${hashes[name].bytes} -> ${code.length} bytes` : 'sin hash guardado'})`;
  console.log(`DISTINTO ${name}${where}`);
}
if (UPDATE) {
  // Quitar casos que ya no existen
  for (const f of fs.readdirSync(GOLDEN)) if (f.endsWith('.glsl') && !names.has(f.replace(/\.glsl$/, ''))) fs.unlinkSync(path.join(GOLDEN, f));
  for (const k of Object.keys(hashes)) if (!names.has(k)) delete hashes[k];
  fs.writeFileSync(hashFile, JSON.stringify(hashes, null, 2) + '\n');
  console.log(`Actualizados ${cases.length} casos en tools/golden/`);
  process.exit(0);
}
console.log(`${same} de ${cases.length} shaders idénticos${fails ? `, ${fails} distintos (el nuevo quedó en tools/golden/<caso>.actual.glsl)` : ''}`);
console.log(fails ? 'FALLÓ' : 'OK');
process.exit(fails ? 1 : 0);
