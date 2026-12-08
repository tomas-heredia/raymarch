// ============================================================================
// Fuentes GLSL fijas (archivos glsl/*.glsl). Se leen una sola vez al arrancar: en el
// navegador las lee js/main.js con fetch, en Node las lee tools/editor-scripts.js del disco.
// Los demás scripts las piden por nombre con SDFGLSL.get('nombre').
//
// Formato de un .glsl: cada bloque empieza con una línea "// @nombre" y llega hasta el
// próximo marcador. Lo que está antes del primer marcador es el comentario del archivo y no
// es parte de ningún bloque. Las líneas en blanco al final de un bloque tampoco.
// El texto de cada bloque va al shader byte por byte (los goldens lo comprueban): no
// reformatear estos archivos ni dejar que el editor saque los espacios al final de línea.
// ============================================================================

window.SDFGLSL = (function () {
  // Archivos que lee el arranque, relativos a glsl/
  const FILES = [
    'helpers.glsl',
    'mesh-helpers.glsl',
    'primitives/basic.glsl',
    'primitives/cylinders.glsl',
    'primitives/torus-spheres.glsl',
    'primitives/polyhedra.glsl',
  ];

  const blocks = new Map();
  let installed = false;

  const MARKER = /^\/\/ @([\w.-]+)\s*$/;

  function parse(text, file) {
    const lines = text.replace(/\r\n/g, '\n').split('\n'); // git (autocrlf) puede dejar CRLF
    let name = null;
    let buf = [];
    const flush = () => {
      if (name === null) return;
      while (buf.length && buf[buf.length - 1].trim() === '') buf.pop();
      if (blocks.has(name)) throw new Error(`[SDFGLSL] bloque '${name}' repetido (${file})`);
      blocks.set(name, buf.join('\n'));
    };
    for (const line of lines) {
      const m = MARKER.exec(line);
      if (m) { flush(); name = m[1]; buf = []; }
      else if (name !== null) buf.push(line);
    }
    flush();
  }

  // texts: { 'ruta/relativa.glsl': contenido } con todos los FILES
  function install(texts) {
    for (const f of FILES) {
      if (typeof texts[f] !== 'string') throw new Error(`[SDFGLSL] falta glsl/${f}`);
      parse(texts[f], f);
    }
    installed = true;
  }

  function get(name) {
    if (!installed) throw new Error(`[SDFGLSL] se pidió '${name}' antes de leer los .glsl`);
    if (!blocks.has(name)) throw new Error(`[SDFGLSL] no existe el bloque '${name}'`);
    return blocks.get(name);
  }

  return { FILES, install, get, has: name => blocks.has(name) };
})();
