// ============================================================================
// Arranque del editor: lee los .glsl (js/glsl-sources.js) y después carga los scripts del
// editor en este orden. Necesita un servidor local (fetch no lee archivos desde file://).
// Los tests de Node leen esta misma lista (tools/editor-scripts.js): un script nuevo va acá.
// ============================================================================

const SCRIPTS = [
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

const ROOT = new URL('../', import.meta.url);

function showStartupError(message) {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;' +
    'background:#0b0d12;color:#e8e8ee;font:15px/1.5 system-ui,sans-serif;padding:24px;text-align:center';
  box.textContent = message;
  document.body.appendChild(box);
}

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

try {
  const texts = {};
  await Promise.all(window.SDFGLSL.FILES.map(async f => {
    const res = await fetch(new URL('glsl/' + f, ROOT));
    if (!res.ok) throw new Error(`glsl/${f}: HTTP ${res.status}`);
    texts[f] = await res.text();
  }));
  window.SDFGLSL.install(texts);
  await loadScripts(SCRIPTS);
} catch (err) {
  console.error('[main] Error al arrancar el editor:', err);
  const fromFile = location.protocol === 'file:';
  showStartupError(fromFile
    ? 'El editor necesita un servidor local: abrí una terminal en la carpeta del editor, corré ' +
      '"php -S 127.0.0.1:8765" y entrá a http://127.0.0.1:8765/index.html'
    : `No se pudo arrancar el editor: ${err.message}`);
}
