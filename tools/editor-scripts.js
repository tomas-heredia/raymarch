// Carga los scripts del editor en Node como lo hace el navegador (js/boot.js): primero los
// .glsl (js/glsl-sources.js), después SCRIPTS en orden; los de MODULES con require() (Node 24
// carga ES modules sin top-level await así), los demás como scripts clásicos.
// Todo corre en el global del proceso, con window = globalThis, como en el navegador: se puede
// cargar una sola vez por proceso.
//   const { createEditorContext } = require('./editor-scripts');
//   const ctx = createEditorContext({ until: 'js/shader-generator.js', extra: ['js/live-params.js'] });
//   ctx.window.ShaderGenerator.generateMasterShader(...)
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

function readBootList(name) {
  const src = fs.readFileSync(path.join(ROOT, 'js/boot.js'), 'utf8');
  const m = new RegExp(`export const ${name} = (?:new Set\\()?\\[([\\s\\S]*?)\\]`).exec(src);
  if (!m) throw new Error(`no se encontró ${name} en js/boot.js`);
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
}

const scriptList = () => readBootList('SCRIPTS');
const moduleList = () => readBootList('MODULES');

function runClassic(file) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), { filename: path.join(ROOT, file) });
}

let loaded = null;

// until: el último script a cargar (incluido); extra: scripts sueltos después de ese
function createEditorContext({ until = 'js/shader-generator.js', extra = [] } = {}) {
  const key = JSON.stringify({ until, extra });
  if (loaded) {
    if (loaded.key !== key) throw new Error('createEditorContext: el editor ya se cargó en este proceso con otras opciones');
    return loaded.ctx;
  }
  globalThis.window = globalThis;
  runClassic('js/glsl-sources.js');
  const S = window.SDFGLSL;
  const texts = {};
  for (const f of S.FILES) texts[f] = fs.readFileSync(path.join(ROOT, 'glsl', f), 'utf8');
  S.install(texts);
  const list = scriptList();
  const modules = new Set(moduleList());
  const end = list.indexOf(until);
  if (end < 0) throw new Error(`${until} no está en js/boot.js`);
  for (const f of [...list.slice(0, end + 1), ...extra]) {
    if (modules.has(f)) require(path.join(ROOT, f));
    else runClassic(f);
  }
  loaded = { key, ctx: { window: globalThis } };
  return loaded.ctx;
}

module.exports = { ROOT, scriptList, moduleList, createEditorContext };
