// ============================================================================
// Prueba (Node, sin dependencias) de js/live-params.js: sliders en uniforms sin recompilar.
//   node tools/test-live-params.js
// Para cada número de la escena (presets, catálogo completo y un nodo con todos los modificadores)
// arma la plantilla con ese número en un uniform y comprueba, con varios valores, que poner el
// literal en lugar del uniform da exactamente el shader que genera el generador con ese valor.
// Un número sin plantilla no es un error (se recompila como siempre). Con valores normales la
// plantilla tiene que coincidir; con valores fuera del límite del generador (negativos, muy chicos)
// puede no coincidir, y entonces el editor recompila: se cuentan aparte, no son fallas.
// ============================================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { window: {}, console };
vm.createContext(ctx);
const scripts = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
for (const f of scripts.slice(0, scripts.indexOf('js/shader-generator.js') + 1)) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/live-params.js'), 'utf8'), ctx, { filename: 'js/live-params.js' });

const { generateMasterShader, getPresets } = ctx.window.ShaderGenerator;
const { PRIMITIVES, createNode } = ctx.window.SDFLibrary;
const Live = ctx.window.SDFLiveParams;
const clone = o => JSON.parse(JSON.stringify(o));
const gen = s => generateMasterShader(s, { cameraUniforms: true });

// ---------- escenas ----------
const presets = getPresets();
const scenes = Object.entries(presets).map(([k, p]) => [`preset ${k}`, clone(p)]);
{
  const s = clone(presets.base_user);
  s.nodes = Object.keys(PRIMITIVES).map((type, i) => createNode(type, { id: `n${i}`, position: { x: (i % 6) * 3, y: Math.floor(i / 6) * 3, z: 0 } }));
  scenes.push(['catálogo', s]);
}
{
  // Un nodo con cada modificador encendido (los apagados no llegan al shader)
  const s = clone(presets.base_user);
  const n = createNode('roundBox', { id: 'nmod' });
  for (const k of Object.keys(n.modifiers)) if (/Enabled$/.test(k)) n.modifiers[k] = true;
  n.rot = { x: 0.3, y: 0.2, z: 0.1 };
  n.position = { x: 0.5, y: 0.25, z: -0.5 };
  s.nodes = [n];
  scenes.push(['modificadores', s]);
}

function numericPaths(obj, p = [], out = []) {
  if (typeof obj === 'number') out.push(p);
  else if (obj && typeof obj === 'object') {
    for (const k of Object.keys(obj)) {
      if (p.length === 1 && p[0] === 'globals' && k === 'camera') continue;
      numericPaths(obj[k], p.concat(k), out);
    }
  }
  return out;
}

let failures = 0;
let total = 0, withTemplate = 0, checks = 0, outOfRange = 0;
const show = p => p.join('.');

for (const [name, scene] of scenes) {
  let sceneTotal = 0, sceneTpl = 0;
  for (const p of numericPaths(scene)) {
    total++; sceneTotal++;
    const tpl = Live.buildTemplate(scene, [p], gen);
    if (!tpl) continue;
    withTemplate++; sceneTpl++;
    const orig = Live.getPath(scene, p);
    for (const [v, normal] of [[orig + 0.37, true], [orig * 1.7 + 0.11, true], [3.21, true], [-0.83, false], [0.0123, false]]) {
      const s = clone(scene);
      Live.setPath(s, p, v);
      checks++;
      if (!Live.matches(tpl, s, gen(s))) {
        if (!normal) { outOfRange++; continue; }
        failures++;
        console.log(`  FALLA ${name}: ${show(p)} = ${v} no coincide con el shader generado`);
      }
    }
  }
  console.log(`${name}: ${sceneTpl} de ${sceneTotal} números en uniform`);
}

// Tres números a la vez (fila XYZ / gizmo)
{
  const scene = scenes.find(s => s[0] === 'modificadores')[1];
  const paths = ['x', 'y', 'z'].map(a => ['nodes', 0, 'position', a]);
  const tpl = Live.buildTemplate(scene, paths, gen);
  if (!tpl) { failures++; console.log('  FALLA: sin plantilla para position x/y/z'); }
  else {
    const s = clone(scene);
    s.nodes[0].position = { x: 1.25, y: -2.5, z: 0.75 };
    checks++;
    if (!Live.matches(tpl, s, gen(s))) { failures++; console.log('  FALLA: position x/y/z no coincide'); }
    if (!/uniform float uLive2;/.test(tpl.code)) { failures++; console.log('  FALLA: falta declarar uLive2'); }
  }
}

// changedNumbers: un número, estructura, cámara
{
  const a = clone(presets.base_user);
  const b = clone(a); b.nodes[0].position.x += 1;
  const c = clone(a); c.nodes[0].name = 'otro';
  const d = clone(a); d.globals.camera.yaw += 1;
  const e = clone(a); e.nodes[0].position = { x: 9, y: 9, z: 9 }; e.globals.det = 0.5;
  const r1 = Live.changedNumbers(a, b);
  const ok = r1 && r1.length === 1 && show(r1[0]) === 'nodes.0.position.x'
    && Live.changedNumbers(a, c) === null
    && Live.changedNumbers(a, d) === null
    && Live.changedNumbers(a, e) === null;
  checks++;
  if (!ok) { failures++; console.log('  FALLA: changedNumbers'); }
}

console.log(`${withTemplate} de ${total} números con plantilla, ${checks} comprobaciones (${outOfRange} fuera de límite: recompilan)`);
if (failures) { console.log(`${failures} fallas`); process.exit(1); }
console.log('OK');
