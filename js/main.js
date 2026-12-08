// ============================================================================
// Arranque del editor: lee los .glsl y carga todos los scripts (js/boot.js). Si falla,
// muestra el motivo en la página; desde file:// explica cómo levantar el servidor local.
// ============================================================================
import { bootEditor } from './boot.js';

function showStartupError(message) {
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;' +
    'background:#0b0d12;color:#e8e8ee;font:15px/1.5 system-ui,sans-serif;padding:24px;text-align:center';
  box.textContent = message;
  document.body.appendChild(box);
}

try {
  await bootEditor();
  const { init } = await import('./app.js'); // ya cargado: no se descarga de nuevo
  init();
} catch (err) {
  console.error('[main] Error al arrancar el editor:', err);
  showStartupError(location.protocol === 'file:'
    ? 'El editor necesita un servidor local: abrí una terminal en la carpeta del editor, corré ' +
      '"php -S 127.0.0.1:8765" y entrá a http://127.0.0.1:8765/index.html'
    : `No se pudo arrancar el editor: ${err.message}`);
}
