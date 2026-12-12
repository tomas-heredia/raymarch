// ============================================================================
// Isocero — Miniaturas de las primitivas, dibujadas con su propio SDF
//
// Un canvas WebGL2 oculto, aparte del visor, dibuja cada forma con sus parámetros por defecto y el
// GLSL de glsl/primitives/. De a una por vez y sin bloquear la página (KHR_parallel_shader_compile).
// El encuadre es automático: una pasada chica mide qué píxeles ocupa la forma y la segunda la centra.
// Una primitiva nueva no necesita nada acá, salvo que sea infinita (ver CLIP).
// ============================================================================
import { GLSL_HELPERS, PRIMITIVES, resolveHelpers } from './sdf-library.js';

export const THUMB_W = 384;
export const THUMB_H = 248;

// Formas infinitas: se corta un pedazo. shift corre el punto para que el corte caiga sobre la superficie
const CLIP = {
  plane: { box: 'vec3(1.3, 0.09, 1.3)', shift: 'vec3(0.0, -1.5, 0.0)' },
  infiniteCylinder: { box: 'vec3(1.5, 1.3, 1.5)', shift: 'vec3(0.0)' },
  infiniteCone: { box: 'vec3(1.5, 1.5, 1.5)', shift: 'vec3(0.0)' },
};

// Formas cuyo rasgo queda del lado de atrás: se miran desde el otro costado
const FLIP_X = new Set(['deathStar']);

function fragmentFor(prim) {
  const params = {};
  prim.params.forEach(p => { params[p.id] = p.default; });
  const clip = CLIP[prim.id];
  const map = clip
    ? `vec3 c = abs(p) - ${clip.box};
  float clip = length(max(c, 0.0)) + min(max(c.x, max(c.y, c.z)), 0.0);
  vec3 q = p + ${clip.shift};
  return max(${prim.call('q', params)}, clip);`
    : `return ${prim.call('p', params)};`;
  return `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uRes;
uniform vec3 uFrame; // centro (x, y) y mitad del alto visible
uniform int uMode;   // 0: medir el encuadre, 1: dibujar
uniform int uZero;   // siempre 0: evita que el compilador desenrolle los bucles
out vec4 fragColor;

${resolveHelpers(prim.dependencies).map(n => GLSL_HELPERS[n]).join('\n\n')}

${prim.glsl}

float map(vec3 p) {
  ${FLIP_X.has(prim.id) ? 'p.x = -p.x;\n  ' : ''}${map}
}

void main() {
  // Cámara ortográfica fija: de frente, girada 35° y desde 26° de altura
  const vec3 f = vec3(0.5155, -0.4384, 0.7362);
  const vec3 r = vec3(0.8192, 0.0, -0.5736);
  const vec3 u = vec3(0.2514, 0.8988, 0.3591);
  vec2 uv = (2.0 * gl_FragCoord.xy - uRes) / uRes.y * uFrame.z + uFrame.xy;
  vec3 ro = r * uv.x + u * uv.y - f * 6.0;
  float t = 0.0, d = 0.0;
  bool hit = false;
  for (int i = uZero; i < 160; i++) {
    d = map(ro + f * t);
    if (d < 0.0015) { hit = true; break; }
    t += d * 0.8;
    if (t > 12.0) break;
  }
  if (uMode == 0) { fragColor = vec4(hit ? 1.0 : 0.0); return; }
  vec3 col = vec3(0.0);
  float alpha = 0.0;
  if (hit) {
    vec3 p = ro + f * t, n = vec3(0.0);
    for (int i = uZero; i < 4; i++) {
      vec3 e = 0.5773 * (2.0 * vec3(((i + 3) >> 1) & 1, (i >> 1) & 1, i & 1) - 1.0);
      n += e * map(p + e * 0.002);
    }
    n = normalize(n);
    float key = max(dot(n, normalize(vec3(-0.45, 0.8, -0.55))), 0.0);
    float rim = max(dot(n, normalize(vec3(0.9, 0.1, 0.1))), 0.0);
    col = vec3(pow(0.05 + 0.85 * key * key + 0.12 * rim, 0.6));
    alpha = 1.0;
  }
  fragColor = vec4(col * alpha, alpha);
}`;
}

const VERTEX = '#version 300 es\nvoid main() {\n  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);\n  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);\n}';
// Deja pasar los eventos pendientes. Con MessageChannel y no setTimeout: el navegador frena los
// temporizadores a 1 por segundo cuando la pestaña está en segundo plano.
const nextTurn = () => new Promise(resolve => {
  const ch = new MessageChannel();
  ch.port1.onmessage = () => { ch.port1.close(); resolve(); };
  ch.port2.postMessage(0);
});

// Dibuja las formas pedidas y llama onThumb(id, canvas) con cada una, u onError(id, motivo).
export async function renderThumbnails(ids, { onThumb, onError }) {
  const gl = new OffscreenCanvas(THUMB_W, THUMB_H).getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) { ids.forEach(id => onError(id, 'sin WebGL2')); return; }
  const par = gl.getExtension('KHR_parallel_shader_compile');
  gl.bindVertexArray(gl.createVertexArray());
  const MW = 96, MH = 62, MEASURE = 2.6;
  const px = new Uint8Array(MW * MH * 4);
  try {
    for (const id of ids) {
      if (gl.isContextLost()) { onError(id, 'se perdió el contexto WebGL'); continue; }
      const prog = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragmentFor(PRIMITIVES[id])]]) {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(prog, sh); gl.deleteShader(sh);
      }
      const shaders = gl.getAttachedShaders(prog);
      gl.linkProgram(prog);
      do { await nextTurn(); } while (par && !gl.isContextLost() && !gl.getProgramParameter(prog, par.COMPLETION_STATUS_KHR));
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        onError(id, gl.getShaderInfoLog(shaders[1]) || gl.getProgramInfoLog(prog) || 'no enlaza');
        gl.deleteProgram(prog);
        continue;
      }
      gl.useProgram(prog);
      const loc = n => gl.getUniformLocation(prog, n);
      const draw = (w, h, frame, mode) => {
        gl.viewport(0, 0, w, h);
        gl.uniform2f(loc('uRes'), w, h); gl.uniform3f(loc('uFrame'), ...frame);
        gl.uniform1i(loc('uMode'), mode); gl.uniform1i(loc('uZero'), 0);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      draw(MW, MH, [0, 0, MEASURE], 0);
      gl.readPixels(0, 0, MW, MH, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let x0 = MW, x1 = -1, y0 = MH, y1 = -1;
      for (let i = 0; i < MW * MH; i++) {
        if (!px[i * 4]) continue;
        const x = i % MW, y = (i / MW) | 0;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      if (x1 < 0) { onError(id, 'la forma no se ve con sus valores por defecto'); gl.deleteProgram(prog); continue; }
      const unit = 2 * MEASURE / MH;
      const half = Math.max((y1 - y0 + 1) / 2, (x1 - x0 + 1) / 2 * THUMB_H / THUMB_W) * unit / 0.78;
      const frame = [((x0 + x1 + 1) / 2 - MW / 2) * unit, ((y0 + y1 + 1) / 2 - MH / 2) * unit, half];
      draw(THUMB_W, THUMB_H, frame, 1);
      const out = document.createElement('canvas');
      out.width = THUMB_W; out.height = THUMB_H;
      out.getContext('2d').drawImage(gl.canvas, 0, 0);
      onThumb(id, out);
      gl.deleteProgram(prog);
    }
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

const API = { renderThumbnails, THUMB_W, THUMB_H };
export default API;
