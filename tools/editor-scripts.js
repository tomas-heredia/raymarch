// Carga los scripts del editor en un contexto de Node como lo hace el navegador (js/boot.js):
// primero los .glsl (js/glsl-sources.js), después los scripts en el orden de SCRIPTS.
//   const { createEditorContext } = require('./editor-scripts');
//   const ctx = createEditorContext({ until: 'js/shader-generator.js', extra: ['js/live-params.js'] });
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

// La lista SCRIPTS de js/boot.js
function scriptList() {
  const src = fs.readFileSync(path.join(ROOT, 'js/boot.js'), 'utf8');
  const m = /export const SCRIPTS = \[([\s\S]*?)\];/.exec(src);
  if (!m) throw new Error('no se encontró SCRIPTS en js/boot.js');
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
}

function run(ctx, file) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
}

// until: el último script a cargar (incluido); extra: scripts sueltos después de ese
function createEditorContext({ until = 'js/shader-generator.js', extra = [] } = {}) {
  const ctx = { window: {}, console };
  vm.createContext(ctx);
  run(ctx, 'js/glsl-sources.js');
  const S = ctx.window.SDFGLSL;
  const texts = {};
  for (const f of S.FILES) texts[f] = fs.readFileSync(path.join(ROOT, 'glsl', f), 'utf8');
  S.install(texts);
  const list = scriptList();
  const end = list.indexOf(until);
  if (end < 0) throw new Error(`${until} no está en js/boot.js`);
  for (const f of list.slice(0, end + 1)) run(ctx, f);
  for (const f of extra) run(ctx, f);
  return ctx;
}

module.exports = { ROOT, scriptList, createEditorContext };
