// ============================================================================
// Arranque compartido: lee los .glsl (js/glsl-sources.js, que tiene que estar cargado antes)
// y después carga los scripts del editor en el orden de SCRIPTS. Lo usan js/main.js (el
// editor entero) y las herramientas de tools/ que solo necesitan el generador
// (bootEditor({ until: 'js/shader-generator.js' })). Necesita un servidor local: fetch no
// lee archivos desde file://.
// Los tests de Node leen esta misma lista (tools/editor-scripts.js): un script nuevo va acá.
// ============================================================================

export const SCRIPTS = [
  'js/sdf-library.js',
  'js/primitives/basic.js',
  'js/primitives/cylinders.js',
  'js/primitives/torus-spheres.js',
  'js/primitives/polyhedra.js',
  'js/shader-mesh.js',
  'js/shader-generator.js',
  'js/live-params.js',
  'js/sdf-runtime.js',
  'js/renderer.js',
  'js/exporter.js',
  'js/mesh-store.js',
  'js/sdf-baker.js',
  'js/ui-rows.js',
  'js/project-file.js',
  'js/full-glsl-export.js',
  'js/app-core.js',
  'js/app-history.js',
  'js/app-meshes.js',
  'js/app-mesh-inspector.js',
  'js/app-inspector.js',
  'js/app-panels.js',
  'js/app-viewport.js',
  'js/app.js',
];

// Los que ya son ES modules (paso a módulos en curso): se cargan con import(), en su lugar de la
// lista. Los demás siguen siendo scripts clásicos.
export const MODULES = new Set([
  'js/sdf-library.js',
  'js/primitives/basic.js',
  'js/primitives/cylinders.js',
  'js/primitives/torus-spheres.js',
  'js/primitives/polyhedra.js',
  'js/shader-mesh.js',
  'js/shader-generator.js',
  'js/live-params.js',
  'js/sdf-runtime.js',
]);

const ROOT = new URL('../', import.meta.url);

// Los scripts se agregan todos juntos con async = false: el navegador los descarga en paralelo
// y los ejecuta en el orden en que se agregaron.
function loadScripts(list) {
  return Promise.all(list.map(src => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL(src, ROOT).href;
    s.async = false;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`no se pudo cargar ${src}`));
    document.head.appendChild(s);
  })));
}

async function readGLSL() {
  const texts = {};
  await Promise.all(window.SDFGLSL.FILES.map(async f => {
    const res = await fetch(new URL('glsl/' + f, ROOT));
    if (!res.ok) throw new Error(`glsl/${f}: HTTP ${res.status}`);
    texts[f] = await res.text();
  }));
  window.SDFGLSL.install(texts);
}

// until: el último script a cargar (incluido). Sin until, todos.
export async function bootEditor({ until = null } = {}) {
  if (!window.SDFGLSL) throw new Error('falta cargar js/glsl-sources.js antes de boot.js');
  const end = until ? SCRIPTS.indexOf(until) : SCRIPTS.length - 1;
  if (end < 0) throw new Error(`${until} no está en SCRIPTS (js/boot.js)`);
  await readGLSL();
  // En orden: cada módulo con import(); los clásicos seguidos, juntos (se ejecutan en orden)
  let batch = [];
  for (const src of SCRIPTS.slice(0, end + 1)) {
    if (!MODULES.has(src)) { batch.push(src); continue; }
    if (batch.length) { await loadScripts(batch); batch = []; }
    await import(new URL(src, ROOT).href);
  }
  if (batch.length) await loadScripts(batch);
}
