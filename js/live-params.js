// ============================================================================
// Valores "en vivo": arrastrar un slider sin recompilar el shader.
//
// Los valores de la escena van al GLSL como literales, así que cada cambio recompila. Cuando entre
// un cambio y el anterior solo cambiaron 1..MAX_LIVE números (un slider, una fila XYZ, el gizmo),
// se arma una PLANTILLA: el mismo shader con esos números como `uniform float uLive<i>`. Mientras
// la escena siga siendo la plantilla con otros valores, alcanza con pasar los uniforms.
//
// Cómo se sabe que un número entra al GLSL tal cual: se genera el shader con tres juegos de
// valores centinela (dos grandes y uno chico) y en cada uno se cambia fmt(v) por
// uLive<i> y fmt(-v) por (-uLive<i>). Si los tres textos coinciden, la plantilla vale. Si el
// generador transforma el valor (redondea, sin/cos, divide, compara), no coinciden y se recompila
// como siempre.
//
// Además, en cada uso, matches() vuelve a poner los literales en la plantilla y exige que el texto
// sea idéntico al shader generado con los valores actuales: lo que se ve es siempre lo mismo que
// daría compilar (los uniforms llevan Number(fmt(v)), el mismo float que el literal).
//
// Puro: sin DOM ni WebGL. Lo usa app.js; lo prueba tools/test-live-params.js.
// ============================================================================

import { fmt } from './sdf-library.js';

  const MAX_LIVE = 3;

  // 4 decimales como fmt(); distintos entre sí y de los números habituales de la escena. No hay
  // centinela negativo: el generador limita muchos valores (Math.max(0, …)) y entonces ningún slider
  // con límite tendría plantilla. No hace falta para la corrección: matches() compara el texto
  // completo en cada uso, así que un valor real fuera del límite simplemente recompila.
  const SENTINELS = [
    i => 7301.2345 + 100 * i,
    i => 8603.7189 + 100 * i,
    i => 0.3719 + 0.0103 * i,
  ];

  // Números decimales del GLSL; el '-' cuenta como signo solo si no sigue a un identificador,
  // un número o un cierre (ahí es una resta y el número se toma sin signo).
  const NUMBER_RE = /(?<![\w.\])])(-?)(\d+\.\d+)(?![\w.])/g;

  function isCameraPath(path) {
    return path.length === 2 && path[0] === 'globals' && path[1] === 'camera';
  }

  // Junta en `out` los caminos de los números que cambiaron. Devuelve false si cambió algo que no es
  // un número (estructura, textos, booleanos) o si son más de MAX_LIVE.
  function diffLeaves(a, b, path, out) {
    if (typeof a === 'number' && typeof b === 'number') {
      if (a !== b && !(Number.isNaN(a) && Number.isNaN(b))) {
        out.push(path);
        if (out.length > MAX_LIVE) return false;
      }
      return true;
    }
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      const p = path.concat(k);
      if (isCameraPath(p)) continue; // la cámara ya va en uniforms en el editor
      if (!diffLeaves(a[k], b[k], p, out)) return false;
    }
    return true;
  }

  // Caminos (arrays de claves) de los números que cambiaron entre dos escenas, o null.
  function changedNumbers(prev, next) {
    if (!prev || !next) return null;
    const out = [];
    if (!diffLeaves(prev, next, [], out) || out.length === 0) return null;
    return out;
  }

  function getPath(obj, path) {
    let o = obj;
    for (const k of path) {
      if (o == null) return undefined;
      o = o[k];
    }
    return o;
  }

  function setPath(obj, path, value) {
    let o = obj;
    for (let i = 0; i < path.length - 1; i++) o = o[path[i]];
    o[path[path.length - 1]] = value;
  }

  function samePaths(a, b) {
    return a.length === b.length && a.every((p, i) => p.length === b[i].length && p.every((k, j) => k === b[i][j]));
  }

  // Cambia los literales de los valores por los nombres de los uniforms
  function toUniforms(code, values) {
    const map = new Map();
    values.forEach((v, i) => {
      map.set(fmt(v), `uLive${i}`);
      map.set(fmt(-v), `(-uLive${i})`);
    });
    return code.replace(NUMBER_RE, (m, sign, num) => {
      const r = map.get(sign + num);
      return r === undefined ? m : r;
    });
  }

  // Lo inverso: los uniforms vuelven a ser los literales de `values`
  function toLiterals(body, values) {
    return body
      .replace(/\(-uLive(\d)\)/g, (m, i) => fmt(-values[+i]))
      .replace(/\buLive(\d)\b/g, (m, i) => fmt(values[+i]));
  }

  const TIME_DECL = 'uniform float time;';

  // Arma la plantilla para que los números de `paths` vayan en uniforms. generate(scene) es el
  // generador del editor. Devuelve { paths, body, code } o null si no se puede.
  function buildTemplate(scene, paths, generate) {
    if (!paths || paths.length === 0 || paths.length > MAX_LIVE) return null;
    let body = null;
    for (const sentinel of SENTINELS) {
      const s = JSON.parse(JSON.stringify(scene));
      const values = paths.map((p, i) => sentinel(i));
      paths.forEach((p, i) => setPath(s, p, values[i]));
      const code = toUniforms(generate(s), values);
      if (body === null) body = code;
      else if (code !== body) return null;
    }
    const used = paths.map((p, i) => new RegExp(`\\buLive${i}\\b`).test(body));
    if (!used.some(Boolean)) return null; // el valor no llega al shader: compilar no cuesta nada (caché)
    const at = body.indexOf(TIME_DECL);
    if (at < 0 || body.indexOf(TIME_DECL, at + 1) >= 0) return null;
    const decls = used.map((u, i) => (u ? `\nuniform float uLive${i}; // valor en vivo (slider)` : '')).join('');
    const end = at + TIME_DECL.length;
    const code = body.slice(0, end) + decls + body.slice(end);
    return { paths, body, code };
  }

  // Valores actuales de la plantilla, redondeados como el literal
  function currentValues(template, scene) {
    return template.paths.map(p => Number(fmt(getPath(scene, p))));
  }

  // true si la plantilla con los valores actuales da exactamente `literalCode`
  function matches(template, scene, literalCode) {
    if (!template) return false;
    const values = template.paths.map(p => getPath(scene, p));
    if (values.some(v => typeof v !== 'number' || !isFinite(v))) return false;
    return toLiterals(template.body, values) === literalCode;
  }

  // API del módulo. También queda en window.SDFLiveParams mientras haya scripts clásicos que la lean.
  const API = {
    MAX_LIVE,
    changedNumbers,
    buildTemplate,
    matches,
    currentValues,
    samePaths,
    getPath,
    setPath,
    toLiterals,
  };
  window.SDFLiveParams = API;
  export default API;
  export { MAX_LIVE, changedNumbers, buildTemplate, matches, currentValues, samePaths, getPath, setPath, toLiterals };
