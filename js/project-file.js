// ============================================================================
// Formato del proyecto (.sdfproj): JSON con los arrays tipados en base64 ({ __typed, b64 }).
// encode(project) -> texto; decode(texto) -> proyecto, o lanza Error con el motivo (en español).
// Sin DOM: lo usa app.js (window.SDFProjectFile), que arma el proyecto y lo aplica.
// ============================================================================

  const PROJECT_FORMAT = 'iq-sdf-project';
  const PROJECT_VERSION = 1;
  const TYPED = { Float32Array, Float64Array, Int16Array, Int32Array, Uint8Array, Uint16Array, Uint32Array, Int8Array, Uint8ClampedArray };

  function bytesToBase64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  function base64ToBytes(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function encode(project) {
    return JSON.stringify(project, (key, value) => {
      if (ArrayBuffer.isView(value) && TYPED[value.constructor.name]) {
        return { __typed: value.constructor.name, b64: bytesToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
      }
      return value;
    });
  }

  function decode(text) {
    const project = JSON.parse(text, (key, value) => {
      if (value && typeof value === 'object' && typeof value.__typed === 'string' && typeof value.b64 === 'string') {
        const T = TYPED[value.__typed];
        if (!T) throw new Error(`tipo de array desconocido (${value.__typed})`);
        const bytes = base64ToBytes(value.b64);
        if (bytes.length % T.BYTES_PER_ELEMENT) throw new Error('array dañado');
        return new T(bytes.buffer);
      }
      return value;
    });
    if (!project || project.format !== PROJECT_FORMAT) throw new Error('no es un proyecto de este editor');
    if (!(project.version <= PROJECT_VERSION)) throw new Error(`es de una versión más nueva (${project.version})`);
    if (!project.scene || !project.scene.globals || !Array.isArray(project.scene.nodes)) throw new Error('le falta la escena');
    return project;
  }

  // API del módulo. También queda en window.SDFProjectFile mientras haya scripts clásicos que la lean.
  const API = {
    FORMAT: PROJECT_FORMAT,
    VERSION: PROJECT_VERSION,
    encode,
    decode
  };
  window.SDFProjectFile = API;
  export default API;
  export { encode, decode };
