// ============================================================================
// Runtime WebGL2 compartido por el editor (renderer.js) y el HTML exportado (exporter.js).
//
// Todo lo que hace falta para dibujar un shader del editor: vertex shader según la versión del
// fragment, compilar y enlazar, subir los datos de las mallas (grilla 3D R32F, datos exactos 2D
// RGBA32F, texturas de color 2D array RGBA8), vincular los samplers a sus unidades y dibujar el
// cuadro con time / resolution / backbuffer.
//
// createSDFRuntime no usa nada de afuera de su propio cuerpo: exporter.js copia su código fuente
// (createSDFRuntime.toString()) dentro del HTML, así que el export ejecuta exactamente lo mismo que
// el editor. No agregar referencias a otros módulos ni a variables globales acá adentro.
//
// Lo propio del editor (cámara en uniforms, uLive, gizmo, resolución reducida, caché del programa)
// queda en renderer.js y entra por el callback `extraUniforms` de drawFrame.
// ============================================================================

function createSDFRuntime(gl) {
  // WebGL2 acepta shaders GLSL ES 1.00 y 3.00, pero vertex y fragment deben tener la misma versión.
  // El generador emite 3.00 cuando hay texturas de mallas; un shader viejo pegado en "Editar Manual"
  // en 1.00 sigue funcionando porque se elige el vertex shader que corresponde.
  const VERTEX_SHADER_300 = '#version 300 es\nin vec2 position;\nvoid main() {\n  gl_Position = vec4(position, 0.0, 1.0);\n}';
  const VERTEX_SHADER_100 = '\nattribute vec2 position;\nvoid main() {\n  gl_Position = vec4(position, 0.0, 1.0);\n}';

  function isGLSL300(source) {
    return /^\s*#version\s+300\s+es\b/.test(source);
  }

  // Texturas de cada malla importada:
  //   meshId -> { tex, dims }  grilla SDF 3D R32F       -> `uniform highp sampler3D uMeshSdf_<meshId>`
  //   meshId -> { tex }        datos exactos 2D RGBA32F -> `uniform highp sampler2D uMeshData_<meshId>`
  // Las dos se leen con texelFetch (sin filtrado), así que pueden ser float32.
  //   meshId -> { tex }        texturas de color RGBA8 (capas) -> `uniform highp sampler2DArray uMeshTex_<meshId>`
  //   (con mipmaps y repetición; no dependen del horneado: se suben al importar)
  const meshTextures = new Map();
  const meshDataTextures = new Map();
  const meshColorTextures = new Map();

  // 1x1, para samplers declarados sin textura (evita conflictos de unidad)
  const dummyTex3D = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, dummyTex3D);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.R32F, 1, 1, 1, 0, gl.RED, gl.FLOAT, new Float32Array([1000]));
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_3D, null);
  const dummyTex2D = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, dummyTex2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array([0, 0, 0, 0]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D, null);
  const dummyTexArray = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyTexArray);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);

  const quadBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);

  // Backbuffer: dos texturas en ping-pong (la 0 es la unidad del sampler backbuffer)
  const fbos = [null, null];
  const fboTextures = [null, null];
  let currentFboIdx = 0;
  let targetW = 0, targetH = 0;

  function createFBO(w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex };
  }

  // Rehace el backbuffer si cambió el tamaño del canvas
  function resizeTargets(w, h) {
    if (w === targetW && h === targetH) return;
    targetW = w; targetH = h;
    for (let i = 0; i < 2; i++) {
      if (fbos[i]) gl.deleteFramebuffer(fbos[i]);
      if (fboTextures[i]) gl.deleteTexture(fboTextures[i]);
      const created = createFBO(w, h);
      fbos[i] = created.fbo;
      fboTextures[i] = created.tex;
    }
  }

  function compileShader(source, type) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      return { error: info };
    }
    return { shader };
  }

  // Compila y enlaza el fragment con el vertex de su versión: { program } o { error }.
  // #version tiene que ser lo primero del código: se descartan espacios/saltos iniciales.
  function compileProgram(fragSource) {
    fragSource = fragSource.replace(/^\s+/, '');
    const vs = compileShader(isGLSL300(fragSource) ? VERTEX_SHADER_300 : VERTEX_SHADER_100, gl.VERTEX_SHADER);
    if (vs.error) return { error: vs.error };
    const fs = compileShader(fragSource, gl.FRAGMENT_SHADER);
    if (fs.error) {
      gl.deleteShader(vs.shader);
      return { error: fs.error };
    }
    const program = gl.createProgram();
    gl.attachShader(program, vs.shader);
    gl.attachShader(program, fs.shader);
    gl.linkProgram(program);
    gl.deleteShader(vs.shader);
    gl.deleteShader(fs.shader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const err = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      return { error: err };
    }
    return { program };
  }

  // Lado máximo de textura de esta GPU (16384 en la mayoría; WebGL2 garantiza 2048)
  function getMaxTextureSize() {
    return gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }

  /**
   * Sube (o reemplaza) los datos de una malla:
   *   data: Float32Array de nx*ny*nz distancias, índice = x + nx*(y + ny*z) -> textura 3D R32F;
   *   exact (opcional): { data, width, height } de mesh-exact-data.js -> textura 2D RGBA32F.
   * R32F no admite filtrado lineal: el shader interpola a mano con texelFetch.
   * Devuelve false si los datos exactos no se pudieron subir (más grandes que la GPU o sin memoria):
   * la grilla queda igual y quien llama muestra el error. Sin este control, WebGL rechaza la textura
   * en silencio y el shader lee ceros (todos los triángulos en el origen: se ve una esfera).
   */
  function uploadMeshSdf(meshId, data, nx, ny, nz, exact) {
    deleteMeshSdf(meshId);
    let exactOk = true;
    let dtex = null;
    const max = getMaxTextureSize();
    if (exact && (!exact.data || exact.width > max || exact.height > max)) exactOk = false;
    if (exact && exactOk) {
      while (gl.getError() !== gl.NO_ERROR) { /* limpiar errores anteriores */ }
      dtex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, dtex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, exact.width, exact.height, 0, gl.RGBA, gl.FLOAT, exact.data);
      if (gl.getError() !== gl.NO_ERROR) {
        exactOk = false;
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.deleteTexture(dtex);
      }
    }
    if (exact && exactOk) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D, null);
      meshDataTextures.set(meshId, { tex: dtex });
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R32F, nx, ny, nz, 0, gl.RED, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_3D, null);
    meshTextures.set(meshId, { tex, dims: [nx, ny, nz] });
    return exactOk;
  }

  /** texture = { width, height, layers, pixels: Uint8Array RGBA (fila 0 = arriba) } (mesh-import.js). */
  function uploadMeshTexture(meshId, texture) {
    deleteMeshTexture(meshId);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, texture.width, texture.height, texture.layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, texture.pixels);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    meshColorTextures.set(meshId, { tex });
  }

  function deleteMeshTexture(meshId) {
    const entry = meshColorTextures.get(meshId);
    if (entry) gl.deleteTexture(entry.tex);
    meshColorTextures.delete(meshId);
  }

  function deleteMeshSdf(meshId) {
    const entry = meshTextures.get(meshId);
    if (entry) gl.deleteTexture(entry.tex);
    meshTextures.delete(meshId);
    const dentry = meshDataTextures.get(meshId);
    if (dentry) gl.deleteTexture(dentry.tex);
    meshDataTextures.delete(meshId);
  }

  // Vincula cada sampler activo de malla a su textura (unidades 1..N; la 0 es del backbuffer):
  // sampler3D uMeshSdf_<id> -> grilla, sampler2D uMeshData_<id> -> datos exactos,
  // sampler2DArray uMeshTex_<id> -> texturas de color. Si falta una, va la de 1x1.
  function bindMeshTextures(program) {
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    let unit = 1;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      if (!info) continue;
      let target, tex;
      if (info.type === gl.SAMPLER_3D) {
        const m = /^uMeshSdf_(.+)$/.exec(info.name);
        const entry = m && meshTextures.get(m[1]);
        target = gl.TEXTURE_3D;
        tex = entry ? entry.tex : dummyTex3D;
      } else if (info.type === gl.SAMPLER_2D && info.name.startsWith('uMeshData_')) {
        const entry = meshDataTextures.get(info.name.slice('uMeshData_'.length));
        target = gl.TEXTURE_2D;
        tex = entry ? entry.tex : dummyTex2D;
      } else if (info.type === gl.SAMPLER_2D_ARRAY && info.name.startsWith('uMeshTex_')) {
        const entry = meshColorTextures.get(info.name.slice('uMeshTex_'.length));
        target = gl.TEXTURE_2D_ARRAY;
        tex = entry ? entry.tex : dummyTexArray;
      } else continue;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(target, tex);
      gl.uniform1i(gl.getUniformLocation(program, info.name), unit);
      unit++;
    }
    gl.activeTexture(gl.TEXTURE0);
  }

  /**
   * Dibuja un cuadro de `program` en el canvas (w x h): time, resolution, backbuffer (unidad 0) y
   * las texturas de mallas. extraUniforms(gl, program), si se pasa, pone los uniforms propios de
   * quien llama (el editor: cámara y uLive). El segundo dibujo, al backbuffer, solo si el shader lo
   * declara: si no, dibujar dos veces cada cuadro duplica el costo, y con mallas grandes se nota.
   */
  function drawFrame(program, time, w, h, extraUniforms) {
    resizeTargets(w, h);
    const prevFboIdx = 1 - currentFboIdx;
    gl.useProgram(program);

    const posLoc = gl.getAttribLocation(program, 'position');
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const timeLoc = gl.getUniformLocation(program, 'time');
    const resLoc = gl.getUniformLocation(program, 'resolution');
    const bbLoc = gl.getUniformLocation(program, 'backbuffer');
    if (timeLoc) gl.uniform1f(timeLoc, time);
    if (resLoc) gl.uniform2f(resLoc, w, h);
    if (extraUniforms) extraUniforms(gl, program);

    if (bbLoc && fboTextures[prevFboIdx]) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fboTextures[prevFboIdx]);
      gl.uniform1i(bbLoc, 0);
    }

    bindMeshTextures(program);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    if (bbLoc && fbos[currentFboIdx]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbos[currentFboIdx]);
      gl.viewport(0, 0, w, h);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      currentFboIdx = prevFboIdx;
    }
  }

  return {
    isGLSL300,
    compileProgram,
    getMaxTextureSize,
    uploadMeshSdf,
    uploadMeshTexture,
    deleteMeshSdf,
    deleteMeshTexture,
    resizeTargets,
    drawFrame,
  };
}

// API del módulo. También queda en window.SDFRuntime mientras haya scripts clásicos que la lean.
const API = { createSDFRuntime };
window.SDFRuntime = API;
export default API;
export { createSDFRuntime };
