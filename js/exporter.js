// ============================================================================
// IQ-SDF SUPREME ENGINE — Standalone HTML Exporter ("OUTPUT" Button)
// Exports a single self-contained HTML file with ONLY the final SDF render.
// WebGL2. The data of each imported mesh used by the shader is embedded in base64: SDF grid
// (3D R32F, uMeshSdf_<id>), exact BVH data (2D RGBA32F, uMeshData_<id>) and color texture
// (2D array RGBA8, uMeshTex_<id>). It draws with the editor's own runtime (sdf-runtime.js).
// ============================================================================

import { createSDFRuntime } from './sdf-runtime.js';


  // Float32 -> half float (IEEE 754 binary16), redondeo al más cercano con empates a par.
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  function shiftRoundEven(m, shift) {
    const r = m >>> shift;
    const rem = m & ((1 << shift) - 1);
    const half = 1 << (shift - 1);
    return r + (rem > half || (rem === half && (r & 1)) ? 1 : 0);
  }
  function toHalf(v) {
    f32[0] = v;
    const x = u32[0];
    const sign = (x >>> 16) & 0x8000;
    const exp = ((x >>> 23) & 0xff) - 127 + 15;
    const mant = x & 0x7fffff;
    if (exp >= 31) return sign | 0x7c00;                         // fuera de rango -> infinito
    if (exp <= 0) {                                               // subnormal o cero
      if (exp < -10) return sign;
      return sign | shiftRoundEven(mant | 0x800000, 14 - exp);
    }
    return sign | ((exp << 10) + shiftRoundEven(mant, 13));        // '+' propaga el acarreo del redondeo
  }

  function float32ToHalfBase64(data) {
    const half = new Uint16Array(data.length);
    for (let i = 0; i < data.length; i++) half[i] = toHalf(data[i]);
    const bytes = new Uint8Array(half.buffer);
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  function float32ToBase64(data) {
    return bytesToBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }

  function bytesToBase64(bytes) {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(bin);
  }

  /**
   * textures: [{ id, dims?: [nx, ny, nz], data?: Float32Array,
   *              exact?: { data: Float32Array, width, height },
   *              colors?: { width, height, layers, pixels: Uint8Array RGBA } }]
   * — los datos de las mallas que usa el shader. La grilla y los datos exactos van en float32
   * (R32F / RGBA32F, leídos con texelFetch): sin pérdida respecto del editor. La textura de color
   * (uMeshTex_<id>) va en RGBA8, igual que en el editor.
   *
   * El HTML dibuja con el mismo código que el editor: createSDFRuntime (sdf-runtime.js) va copiado
   * dentro del archivo.
   */
  function generateStandaloneHTML(shaderCode, title = 'SDF Render Output', textures = []) {
    const meshJson = JSON.stringify(textures.map(t => ({
      id: t.id,
      dims: t.dims || null,
      b64: t.data ? float32ToBase64(t.data) : null,
      exact: t.exact ? { width: t.exact.width, height: t.exact.height, b64: float32ToBase64(t.exact.data) } : null,
      colors: t.colors ? { width: t.colors.width, height: t.colors.height, layers: t.colors.layers, b64: bytesToBase64(t.colors.pixels) } : null
    })));
    const runtimeSource = createSDFRuntime.toString();

    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body { width: 100%; height: 100%; overflow: hidden; background: #000; }
    canvas { display: block; width: 100vw; height: 100vh; }
  </style>
</head>
<body>
  <canvas id="glcanvas"></canvas>
  <script id="fragShader" type="x-shader/x-fragment">
${shaderCode}
  </script>
  <script id="meshSdf" type="application/json">${meshJson}</script>
  <script>
    // Runtime del editor (sdf-runtime.js): el mismo código que dibuja en el editor
    ${runtimeSource}
  </script>
  <script>
    (function() {
      const canvas = document.getElementById('glcanvas');
      const gl = canvas.getContext('webgl2');
      if (!gl) {
        document.body.innerHTML = '<p style="color:#fff;padding:20px;">WebGL2 no soportado</p>';
        return;
      }
      const rt = createSDFRuntime(gl);
      const compiled = rt.compileProgram(document.getElementById('fragShader').textContent);
      if (compiled.error) {
        console.error(compiled.error);
        return;
      }
      const prog = compiled.program;

      // Mallas en base64: grilla 3D R32F (uMeshSdf_<id>), datos exactos 2D RGBA32F (uMeshData_<id>)
      // y textura de color RGBA8 (uMeshTex_<id>). El runtime las vincula a sus samplers al dibujar.
      function decodeBytes(b64) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
      }
      const decodeFloats = b64 => new Float32Array(decodeBytes(b64).buffer);
      JSON.parse(document.getElementById('meshSdf').textContent).forEach(m => {
        if (m.b64) {
          const exact = m.exact ? { width: m.exact.width, height: m.exact.height, data: decodeFloats(m.exact.b64) } : null;
          rt.uploadMeshSdf(m.id, decodeFloats(m.b64), m.dims[0], m.dims[1], m.dims[2], exact);
        }
        if (m.colors) {
          rt.uploadMeshTexture(m.id, { width: m.colors.width, height: m.colors.height, layers: m.colors.layers, pixels: decodeBytes(m.colors.b64) });
        }
      });

      function resize() {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
      }
      window.addEventListener('resize', resize);
      resize();

      const start = performance.now();
      function loop(now) {
        rt.drawFrame(prog, (now - start) * 0.001, canvas.width, canvas.height);
        requestAnimationFrame(loop);
      }
      requestAnimationFrame(loop);
    })();
  </script>
</body>
</html>`;
  }

  function downloadStandaloneHTML(shaderCode, filename = 'sdf-output.html', textures = []) {
    const htmlContent = generateStandaloneHTML(shaderCode, 'IQ-SDF Render Output', textures);
    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  // API del módulo. También queda en window.SDFExporter mientras haya scripts clásicos que la lean.
  const API = {
    generateStandaloneHTML,
    downloadStandaloneHTML,
    toHalf // expuesto para pruebas
  };
  window.SDFExporter = API;
  export default API;
  export { generateStandaloneHTML, downloadStandaloneHTML, toHalf };
