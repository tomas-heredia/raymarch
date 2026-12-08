// ============================================================================
// Prueba (Node, sin dependencias) del HTML que exporta el botón OUTPUT (js/exporter.js).
//   node tools/test-exporter.js
// - Los <script> del HTML tienen sintaxis válida.
// - El runtime del editor (createSDFRuntime de sdf-runtime.js) va copiado tal cual.
// - El runtime copiado corre solo, en un contexto vacío y con un WebGL falso: no depende de nada
//   de afuera de su cuerpo (si alguien le agrega una referencia a otro módulo, falla acá).
// - Los datos de las mallas (grilla, datos exactos y textura de color) vuelven idénticos.
// Que el export dibuje igual que el editor se comprueba en Chrome (ver CLAUDE.md).
// ============================================================================
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
// Como en el navegador: window = globalThis; sdf-runtime.js es un ES module (require lo carga),
// exporter.js todavía un script clásico. btoa ya existe en Node.
globalThis.window = globalThis;
require(path.join(ROOT, 'js/sdf-runtime.js'));
vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'js/exporter.js'), 'utf8'), { filename: 'js/exporter.js' });
const ctx = { window: globalThis };
const { generateStandaloneHTML } = ctx.window.SDFExporter;
const runtimeSource = ctx.window.SDFRuntime.createSDFRuntime.toString();

let failures = 0;
function check(ok, msg) {
  if (!ok) { failures++; console.log('  FALLA: ' + msg); }
}

// Una malla con grilla, datos exactos y textura de color de 2 capas
const grid = new Float32Array(2 * 3 * 4).map((_, i) => i * 0.25 - 1);
const exact = { width: 4, height: 2, data: new Float32Array(4 * 2 * 4).map((_, i) => Math.sin(i)) };
const colors = { width: 2, height: 2, layers: 2, pixels: new Uint8Array(2 * 2 * 2 * 4).map((_, i) => (i * 37) & 255) };
const shader = '#version 300 es\nprecision highp float;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(1.0); }';
const html = generateStandaloneHTML(shader, 'prueba', [{ id: 'm1', dims: [2, 3, 4], data: grid, exact, colors }]);

// Sintaxis de los scripts
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
check(scripts.length === 2, `se esperaban 2 scripts, hay ${scripts.length}`);
scripts.forEach((src, i) => {
  try { new vm.Script(src, { filename: `script${i}` }); } catch (e) { check(false, `script ${i}: ${e.message}`); }
});
check(html.includes(runtimeSource), 'el runtime no va copiado tal cual');

// El shader va primero en su <script> y sin cambios
const frag = /<script id="fragShader" type="x-shader\/x-fragment">\n([\s\S]*?)\n  <\/script>/.exec(html);
check(frag && frag[1] === shader, 'el shader no va tal cual');

// Datos de la malla: vuelven idénticos
const meshJson = JSON.parse(/<script id="meshSdf" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1]);
const dec = b64 => new Uint8Array(Buffer.from(b64, 'base64'));
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const m = meshJson[0];
check(same(new Float32Array(dec(m.b64).buffer), grid), 'la grilla no vuelve igual');
check(same(new Float32Array(dec(m.exact.b64).buffer), exact.data), 'los datos exactos no vuelven iguales');
check(m.colors && m.colors.layers === 2 && same(dec(m.colors.b64), colors.pixels), 'la textura de color no vuelve igual');

// Sin textura de color: colors queda en null y el resto igual
{
  const h2 = generateStandaloneHTML(shader, 'x', [{ id: 'm2', dims: [2, 3, 4], data: grid, exact: null }]);
  const j2 = JSON.parse(/<script id="meshSdf" type="application\/json">([\s\S]*?)<\/script>/.exec(h2)[1]);
  check(j2[0].colors === null && j2[0].exact === null, 'malla sin textura ni datos exactos');
}

// El runtime copiado corre solo: contexto vacío + WebGL falso que registra las llamadas
{
  const calls = [];
  const fakeGl = new Proxy({}, {
    get(target, prop) {
      if (prop === 'getShaderParameter' || prop === 'getProgramParameter') return () => true;
      if (prop === 'getParameter') return () => 16384;
      if (prop === 'getError') return () => 0;
      if (prop === 'NO_ERROR') return 0;
      if (prop === 'getActiveUniform') return () => null;
      if (typeof prop === 'string' && /^[A-Z0-9_]+$/.test(prop)) return prop; // constantes
      return (...args) => { calls.push(prop); return { fake: prop }; };
    }
  });
  const box = { gl: fakeGl, Float32Array, Uint8Array, Map };
  vm.createContext(box);
  try {
    vm.runInContext(`${scripts[0]}\nconst rt = createSDFRuntime(gl);\nconst p = rt.compileProgram(${JSON.stringify(shader)});\nrt.uploadMeshSdf('m1', new Float32Array(24), 2, 3, 4, { width: 4, height: 2, data: new Float32Array(32) });\nrt.uploadMeshTexture('m1', { width: 2, height: 2, layers: 2, pixels: new Uint8Array(32) });\nrt.drawFrame(p.program, 1.5, 64, 32);\nthis.ok = !!p.program;`, box);
    check(box.ok, 'compileProgram no devolvió programa');
    check(calls.includes('drawArrays'), 'drawFrame no dibujó');
    // getUniformLocation devuelve algo para 'backbuffer' en el falso: dibuja dos veces (pantalla + backbuffer)
    check(calls.filter(c => c === 'drawArrays').length === 2, 'con backbuffer declarado tiene que dibujar 2 veces');
  } catch (e) {
    check(false, 'el runtime no corre solo: ' + e.message);
  }
}

// Sin backbuffer declarado: un solo dibujo por cuadro
{
  const calls = [];
  const fakeGl = new Proxy({}, {
    get(target, prop) {
      if (prop === 'getShaderParameter' || prop === 'getProgramParameter') return () => true;
      if (prop === 'getActiveUniform') return () => null;
      if (prop === 'getUniformLocation') return (p, name) => (name === 'backbuffer' ? null : { loc: name });
      if (typeof prop === 'string' && /^[A-Z0-9_]+$/.test(prop)) return prop;
      return (...args) => { calls.push(prop); return { fake: prop }; };
    }
  });
  const box = { gl: fakeGl, Float32Array, Uint8Array, Map };
  vm.createContext(box);
  vm.runInContext(`${scripts[0]}\nconst rt = createSDFRuntime(gl);\nrt.drawFrame(rt.compileProgram('void main(){}').program, 0, 64, 32);`, box);
  check(calls.filter(c => c === 'drawArrays').length === 1, 'sin backbuffer tiene que dibujar 1 vez');
}

if (failures) { console.log(`${failures} fallas`); process.exit(1); }
console.log('OK');
