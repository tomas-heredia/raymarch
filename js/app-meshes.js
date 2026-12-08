// ============================================================================
// Mallas importadas: importar, hornear el SDF, entrenar la red, encuadrar, la info que recibe el
// generador, "GLSL completo" y agregar nodos malla. Parte de la interfaz (ver app-core.js).
// ============================================================================

import { createNode } from './sdf-library.js';
import { formatCount, formatBytes, fmtLen } from './ui-rows.js';
import App from './app-core.js';
import Renderer from './renderer.js';
import MeshStore from './mesh-store.js';
import FullGLSL from './full-glsl-export.js';
import { recompileSceneShader, selectMesh, selectNode, showToast } from './app.js';
import { renderLeftPanel, switchLeftTab } from './app-panels.js';
import { renderInspector } from './app-inspector.js';
import SDFBaker from './sdf-baker.js';

  const S = App.state;
  const { FULL_GLSL_MAX_CLUSTER_TRIANGLES } = FullGLSL;

  export const LARGE_MESH_TRIANGLES = 500000;
  let meshImportModulePromise = null;
  function loadMeshImportModule() {
    if (location.protocol === 'file:') {
      return Promise.reject(new Error('Para importar mallas hay que servir la carpeta por HTTP (por ej. php -S 127.0.0.1:8765), no abrir index.html con doble clic.'));
    }
    if (!meshImportModulePromise) {
      meshImportModulePromise = import(new URL('js/mesh-import.js', document.baseURI).href).catch(err => {
        meshImportModulePromise = null; // permitir reintentar
        throw new Error(`No se pudo cargar three.js (js/vendor/three): ${err.message}`);
      });
    }
    return meshImportModulePromise;
  }

  async function importMeshFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;

    let mod;
    try {
      showToast('Cargando loaders de three.js…', 'info', 0);
      mod = await loadMeshImportModule();
    } catch (err) {
      showToast(err.message, 'error', 9000);
      return;
    }

    const imported = [];
    const errors = [];
    for (const file of files) {
      showToast(`Leyendo ${file.name}…`, 'info', 0);
      try {
        const mesh = MeshStore.add(await mod.parseMeshFile(file));
        if (mesh.texture) Renderer.uploadMeshTexture(mesh.id, mesh.texture);
        imported.push(mesh);
      } catch (err) {
        if (err instanceof mod.MeshImportError) {
          errors.push(err.message);
        } else {
          console.error('[MeshImport]', err);
          errors.push(`${file.name}: error inesperado (${err && err.message || err}).`);
        }
      }
    }

    if (imported.length) {
      selectMesh(imported[imported.length - 1].id);
      switchLeftTab('hierarchy');
      renderInspector();
    }

    if (errors.length) {
      showToast(errors.join('\n'), 'error', 9000);
    } else {
      const m = imported[imported.length - 1];
      const s = m.bbox.size;
      const extra = imported.length > 1 ? ` (+${imported.length - 1} más)` : '';
      const big = imported.some(x => x.triangleCount > LARGE_MESH_TRIANGLES) ? ' · malla muy pesada' : '';
      showToast(`Importada: ${m.name}${extra} — ${formatCount(m.triangleCount)} triángulos · ${fmtLen(s.x)} × ${fmtLen(s.y)} × ${fmtLen(s.z)}${big}`, big ? 'warn' : 'ok');
    }
  }

  export function setupMeshImport() {
    const vp = document.querySelector('.viewport-container');
    const overlay = document.getElementById('dropOverlay');
    const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
    let dragDepth = 0;

    vp?.addEventListener('dragenter', e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth++;
      overlay?.classList.add('visible');
    });
    vp?.addEventListener('dragover', e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    vp?.addEventListener('dragleave', e => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) overlay?.classList.remove('visible');
    });
    vp?.addEventListener('drop', e => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      overlay?.classList.remove('visible');
      importMeshFiles(e.dataTransfer.files);
    });

    // Soltar un archivo fuera del viewport no debe hacer que el navegador lo abra (se perdería la escena).
    window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', e => { if (hasFiles(e)) e.preventDefault(); });

    const input = document.getElementById('meshFileInput');
    document.getElementById('btnImportMesh')?.addEventListener('click', () => input?.click());
    input?.addEventListener('change', () => {
      importMeshFiles(input.files);
      input.value = '';
    });
  }

  // Mueve la cámara (manteniendo yaw/pitch) para que el bbox entre en cuadro, y orbita alrededor de su centro.
  function frameBBox(bbox) {
    const cam = S.scene.globals.camera;
    const yaw = Number(cam.yaw) || 0;
    const pitch = Number(cam.pitch) || 0;
    // Mismo vector forward que la órbita (coincide con main() del shader generado)
    const fx = -Math.cos(pitch) * Math.sin(yaw);
    const fy = -Math.sin(pitch);
    const fz = Math.cos(pitch) * Math.cos(yaw);

    const s = bbox.size;
    const radius = Math.max(0.01, 0.5 * Math.hypot(s.x, s.y, s.z));
    // En main(): uv.y ∈ [-0.5, 0.5] y uv.x ∈ [-0.5·aspect, 0.5·aspect]. Limita el lado más angosto.
    const glCanvas = document.getElementById('glCanvas');
    const aspect = glCanvas && glCanvas.height ? glCanvas.width / glCanvas.height : 1;
    const halfFov = Math.atan((0.5 * Math.min(1, aspect)) / (Number(cam.fov) || 1.0));
    const dist = (radius / Math.sin(halfFov)) * 1.15;

    S.orbitTarget = { x: bbox.center.x, y: bbox.center.y, z: bbox.center.z };
    cam.pos.x = Number((S.orbitTarget.x - fx * dist).toFixed(4));
    cam.pos.y = Number((S.orbitTarget.y - fy * dist).toFixed(4));
    cam.pos.z = Number((S.orbitTarget.z - fz * dist).toFixed(4));

    // El raymarching corta en maxdist: tiene que llegar hasta el fondo de lo encuadrado
    const need = Math.ceil((dist + 2 * radius) / 10) * 10;
    if (!(Number(S.scene.globals.maxdist) >= need)) S.scene.globals.maxdist = need;

    if (S.leftTab === 'globals') renderLeftPanel();
    recompileSceneShader();
  }

  // Encuadra la malla como está en la escena (posición, tamaño y escala del nodo): el nodo seleccionado
  // si es de esta malla, si no el primero activo; sin nodos, el bounding box del archivo.
  export function frameMesh(mesh) {
    const nodes = S.scene.nodes.filter(n => n.type === 'mesh' && n.meshId === mesh.id);
    const node = nodes.find(n => n.id === S.selectedNodeId) || nodes.find(n => n.enabled !== false) || nodes[0];
    if (!node) { frameBBox(mesh.bbox); return; }
    const s = mesh.bbox.size;
    const orig = Math.max(s.x, s.y, s.z) || 1;
    const k = (Number(node.params.size) > 0 ? Number(node.params.size) : orig) / orig;
    const sc = a => k * (Number(node.params['s' + a]) || 1);
    // El radio de la esfera que encierra la caja no depende de la rotación
    frameBBox({ center: { ...node.position }, size: { x: s.x * sc('x'), y: s.y * sc('y'), z: s.z * sc('z') } });
  }

  // --------------------------------------------------------------------------
  // SDF de mallas: worker -> textura 3D -> nodos 'mesh' en la escena
  // --------------------------------------------------------------------------
  export function startSdfBake(meshId) {
    const mesh = MeshStore.get(meshId);
    if (!mesh || mesh.sdf.status !== 'idle') return;
    if (location.protocol === 'file:') {
      MeshStore.setSdf(meshId, { status: 'error', error: 'Los Web Workers necesitan servir la carpeta por HTTP.' });
      return;
    }
    const positions = MeshStore.getEditorPositions(meshId);
    const normals = MeshStore.getEditorNormals(meshId);
    const colors = mesh.colors ? mesh.colors.slice() : null; // se transfiere al worker
    // Textura (solo la vista exacta): UV por esquina y capa por triángulo; el "GLSL completo" usa
    // exportColors (colores con la textura muestreada en las esquinas)
    const tex = mesh.uvs ? { uvs: mesh.uvs.slice(), triLayers: mesh.triLayers.slice(), exportColors: mesh.exportColors.slice() } : null;
    MeshStore.setSdf(meshId, { status: 'baking', progress: 0 });
    SDFBaker.bake(meshId, positions, normals, colors, tex, mesh.sdfResolution, { maxTextureSize: Renderer.getMaxTextureSize(), closeHoles: mesh.closeHoles }, {
      onProgress: progress => {
        MeshStore.setSdf(meshId, { progress }, { silent: true });
        updateSdfProgressUI(meshId, progress);
      },
      onDone: result => {
        if (!MeshStore.get(meshId)) return; // se quitó mientras se generaba
        const [nx, ny, nz] = result.dims;
        // Primero la textura, después el estado: así el shader que declara el sampler ya la encuentra.
        // false: los datos exactos no entran en la GPU (lado máximo de textura o memoria); queda la grilla
        const exactGpu = Renderer.uploadMeshSdf(meshId, result.data, nx, ny, nz, result.exact) !== false;
        if (!exactGpu) {
          const ex = result.exact;
          showToast(`"${MeshStore.get(meshId).name}": la vista exacta no entra en esta GPU (${formatCount(ex.triCount)} triángulos, textura de ${ex.width} × ${ex.height}, máximo ${Renderer.getMaxTextureSize()}). Se ve la grilla 3D.`, 'error', 12000);
        }
        MeshStore.setSdf(meshId, {
          exactGpu,
          status: 'ready', dims: result.dims, min: result.min, voxel: result.voxel, data: result.data, ms: result.ms,
          exact: result.exact,
          cluster: result.cluster,
          clusterVariants: result.clusterVariants,
          symmetric: result.symmetric,
          instanced: result.instanced
        });
      },
      onError: message => {
        if (!MeshStore.get(meshId)) return;
        Renderer.deleteMeshSdf(meshId);
        MeshStore.setSdf(meshId, { status: 'error', error: message });
        showToast(`SDF de "${MeshStore.get(meshId).name}": ${message}`, 'error', 9000);
      }
    });
  }

  // Actualiza las barras de progreso sin re-renderizar los paneles.
  function updateSdfProgressUI(meshId, progress) {
    document.querySelectorAll(`[data-sdf-progress="${meshId}"]`).forEach(el => {
      el.style.width = `${Math.round(progress * 100)}%`;
    });
    document.querySelectorAll(`[data-sdf-progress-text="${meshId}"]`).forEach(el => {
      el.textContent = `${Math.round(progress * 100)}%`;
    });
  }

  // --------------------------------------------------------------------------
  // Red neuronal del SDF (para exportar a GLSL puro): worker -> pesos -> GLSL
  // --------------------------------------------------------------------------
  export function startNeuralTraining(meshId) {
    const mesh = MeshStore.get(meshId);
    if (!mesh) return;
    if (location.protocol === 'file:') {
      MeshStore.setNeural(meshId, { status: 'error', error: 'Los Web Workers necesitan servir la carpeta por HTTP.' });
      return;
    }
    const quality = mesh.neuralQuality;
    const q = MeshStore.NEURAL_QUALITIES[quality];
    MeshStore.setNeural(meshId, { status: 'training', progress: 0, phase: 'sampling', quality });
    SDFBaker.train(meshId, MeshStore.getLocalPositions(meshId), { ...q, closeHoles: mesh.closeHoles }, {
      onProgress: (progress, phase) => {
        MeshStore.setNeural(meshId, { progress, phase }, { silent: true });
        updateNeuralProgressUI(meshId, progress, phase);
      },
      onDone: result => {
        if (!MeshStore.get(meshId)) return;
        MeshStore.setNeural(meshId, {
          status: 'ready', quality, layers: result.layers, scale: result.scale, band: result.band,
          lipschitz: result.lipschitz, metrics: result.metrics, arch: result.arch, ms: result.ms
        });
        showToast(`Red neuronal de "${MeshStore.get(meshId).name}" lista en ${(result.ms / 1000).toFixed(0)} s`, 'ok', 4000);
      },
      onError: message => {
        if (!MeshStore.get(meshId)) return;
        MeshStore.setNeural(meshId, { status: 'error', error: message });
        showToast(`Red neuronal de "${MeshStore.get(meshId).name}": ${message}`, 'error', 9000);
      }
    });
  }

  export function cancelNeuralTraining(meshId) {
    SDFBaker.cancelTraining(meshId);
    MeshStore.setNeural(meshId, { status: 'idle', progress: 0 });
  }

  function updateNeuralProgressUI(meshId, progress, phase) {
    document.querySelectorAll(`[data-neural-progress="${meshId}"]`).forEach(el => {
      el.style.width = `${Math.round(progress * 100)}%`;
    });
    document.querySelectorAll(`[data-neural-progress-text="${meshId}"]`).forEach(el => {
      el.textContent = `${phase === 'sampling' ? 'Midiendo distancias' : 'Entrenando'}… ${Math.round(progress * 100)}%`;
    });
  }

  // --------------------------------------------------------------------------
  // Quitar y volver a poner mallas. Quitar no borra: la malla pasa a la papelera con todo lo calculado
  // (grilla, datos exactos, red, textura) y solo se liberan sus texturas de la GPU. Deshacer la vuelve
  // a poner sin hornear (app-history.js), y el historial borra de verdad las que ya no usa (purgeTrash).
  // --------------------------------------------------------------------------
  const trash = new Map(); // id -> { mesh, index } (index: su lugar en la lista al quitarla)

  export function removeMesh(meshId) {
    SDFBaker.cancel(meshId);
    SDFBaker.cancelTraining(meshId);
    Renderer.deleteMeshSdf(meshId);
    Renderer.deleteMeshTexture(meshId);
    const removed = MeshStore.remove(meshId); // onChange re-renderiza; los nodos que la usan quedan sin geometría
    if (removed) trash.set(meshId, removed);
  }

  // Vuelve a poner una malla de la papelera con su mismo id; false si ya no está
  export function restoreMesh(meshId) {
    const entry = trash.get(meshId);
    if (!entry) return false;
    trash.delete(meshId);
    const { mesh } = entry;
    // Lo que estaba a medio hacer se canceló al quitarla: vuelve a empezar (onChange hornea las 'idle')
    if (mesh.sdf.status === 'baking') mesh.sdf = { status: 'idle', progress: 0 };
    if (mesh.neural.status === 'training') mesh.neural = { status: 'idle', progress: 0 };
    // Primero las texturas, después la malla: el shader que se recompila ya las encuentra
    if (mesh.texture) Renderer.uploadMeshTexture(meshId, mesh.texture);
    if (mesh.sdf.status === 'ready') {
      const [nx, ny, nz] = mesh.sdf.dims;
      mesh.sdf.exactGpu = Renderer.uploadMeshSdf(meshId, mesh.sdf.data, nx, ny, nz, mesh.sdf.exact) !== false;
    }
    MeshStore.restore(mesh, entry.index);
    return true;
  }

  // Posición que tenía en la lista al quitarla (para restaurar varias en orden), o Infinity
  export function trashIndex(meshId) {
    return trash.has(meshId) ? trash.get(meshId).index : Infinity;
  }

  // Borra de verdad las mallas de la papelera cuyo id no está en keep (las que el historial ya no usa)
  export function purgeTrash(keep) {
    for (const id of [...trash.keys()]) if (!keep.has(id)) trash.delete(id);
  }

  export function trashSize() {
    return trash.size;
  }

  // Info de cada malla para el generador (espacio local = centrado en el centro del bbox).
  export function getMeshShaderInfos() {
    const infos = {};
    MeshStore.list().forEach(m => {
      const c = m.bbox.center;
      const s = m.sdf;
      infos[m.id] = {
        name: m.name,
        status: s.status === 'ready' ? 'ready' : (s.status === 'error' ? 'error' : 'baking'),
        halfSize: { x: m.bbox.size.x / 2, y: m.bbox.size.y / 2, z: m.bbox.size.z / 2 },
        grid: s.status === 'ready' ? {
          min: { x: s.min.x - c.x, y: s.min.y - c.y, z: s.min.z - c.z },
          size: { x: (s.dims[0] - 1) * s.voxel, y: (s.dims[1] - 1) * s.voxel, z: (s.dims[2] - 1) * s.voxel },
          dims: s.dims
        } : null,
        // Sin la textura exacta en la GPU (exactGpu false) el generador usa la grilla
        exact: s.status === 'ready' && s.exact && s.exactGpu !== false ? {
          center: { x: c.x, y: c.y, z: c.z },
          voxel: s.voxel,
          nodeCount: s.exact.nodeCount,
          vertBase: s.exact.vertBase,
          triBase: s.exact.triBase,
          triStride: s.exact.triStride,
          shadeBase: s.exact.shadeBase || 0,
          colorBase: s.exact.colorBase || 0,
          widthLog2: s.exact.widthLog2 || 10,
          hasColors: !!s.exact.hasColors,
          uvBase: s.exact.uvBase || 0,
          pieceBase: s.exact.pieceBase || 0,
          pieceCount: s.exact.pieceCount || 0,
          triCount: s.exact.triCount
        } : null,
        neural: m.neural.status === 'ready' ? m.neural : null,
        view: m.view,
        shading: m.shading,
        colorMode: m.colorMode,
        meanColor: m.meanColor,
        // Textura de color (solo el editor): lado mayor, para elegir el mipmap
        texture: m.texture ? { size: Math.max(m.texture.width, m.texture.height), layers: m.texture.layers } : null
      };
    });
    return infos;
  }

  // Destino del "GLSL completo": 'webgl1' (GLSL ES 1.00) | 'shadertoy' (GLSL ES 3.00)
  const FULL_GLSL_TARGET_KEY = 'sdfeditor.fullGLSLTarget';
  let fullGLSLTarget = 'webgl1';
  try { if (FullGLSL.FULL_GLSL_TARGETS[localStorage.getItem(FULL_GLSL_TARGET_KEY)]) fullGLSLTarget = localStorage.getItem(FULL_GLSL_TARGET_KEY); } catch (e) { /* sin almacenamiento */ }

  // "GLSL completo" (js/full-glsl-export.js): { code, msg, kind, target }, o null si no se puede (ya avisó por qué)
  function buildFullGLSL() {
    const r = FullGLSL.buildFullGLSL(S.scene, getMeshShaderInfos(), { manualEditMode: S.manualEditMode, target: fullGLSLTarget });
    if (r.error) { showToast(r.error, 'error', 9000); return null; }
    return r;
  }

  // Compila el "GLSL completo" en un contexto aparte como el del destino (WebGL1, o WebGL2 envuelto como
  // lo hace Shadertoy) y mide cuánto
  // tarda en ESTA máquina. Con KHR_parallel_shader_compile se espera sin bloquear la página; sin la
  // extensión, la página queda congelada mientras compila. El resultado queda en lastCompileMeasure.
  let lastCompileMeasure = null; // { ms, bytes, ok, error, at }
  let measuringCompile = false;
  export async function measureFullGLSLCompile() {
    if (measuringCompile) return;
    const built = buildFullGLSL();
    if (!built) return;
    measuringCompile = true;
    renderInspector();
    showToast(`Compilando el GLSL completo (${formatBytes(built.code.length)}) para medir…`, 'info', 0);
    await new Promise(r => setTimeout(r, 50)); // que se vea el aviso antes de una posible espera
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const st = built.target === 'shadertoy';
    const gl = canvas.getContext(st ? 'webgl2' : 'webgl');
    let result;
    try {
      if (!gl) throw new Error(st ? 'no hay WebGL2' : 'no hay WebGL1');
      const par = gl.getExtension('KHR_parallel_shader_compile');
      const t0 = performance.now();
      const vs = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(vs, st ? '#version 300 es\nin vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }' : 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }');
      gl.compileShader(vs);
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(fs, st ? FullGLSL.wrapShadertoy(built.code) : built.code);
      gl.compileShader(fs);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (par) while (!gl.getProgramParameter(prog, par.COMPLETION_STATUS_KHR)) await new Promise(r => setTimeout(r, 25));
      const ok = gl.getProgramParameter(prog, gl.LINK_STATUS);
      const ms = performance.now() - t0;
      result = { ms, bytes: built.code.length, ok, error: ok ? null : (gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(prog) || '').slice(0, 300), at: Date.now() };
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch (err) {
      result = { ms: 0, bytes: built.code.length, ok: false, error: err.message, at: Date.now() };
    }
    measuringCompile = false;
    lastCompileMeasure = result;
    renderInspector();
    showToast(result.ok ? `GLSL completo: compila en ${(result.ms / 1000).toFixed(1)} s en esta máquina (${formatBytes(result.bytes)}).`
      : `El GLSL completo no compiló: ${result.error}`, result.ok ? 'ok' : 'error', result.ok ? 6000 : 12000);
  }

  export function exportFullGLSL() {
    const built = buildFullGLSL();
    if (!built) return;
    const { code, msg, kind } = built;
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = FullGLSL.FULL_GLSL_TARGETS[built.target].file;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);

    // El aviso no espera al portapapeles (puede tardar o quedar pendiente de un permiso).
    showToast(`${msg}. Descargado.`, kind, 5000);
    navigator.clipboard.writeText(code)
      .then(() => showToast(`${msg}. Descargado y copiado al portapapeles.`, kind, 5000))
      .catch(() => { /* ya está descargado: alcanza */ });
  }

  // Nodo 'mesh' ubicado donde está la malla (su origen local es el centro del bbox).
  // 'det' es una distancia fija del mundo (umbral de impacto y paso de las normales). Con un objeto
  // chico (p. ej. 10 cm exportado en metros) es grueso frente a su tamaño: se redondean las aristas,
  // la silueta engorda y las normales se tuercen (medido con chef_hat a tamaño 0,1: error de
  // profundidad 3,3 %, normales 45° en el p95; a tamaño 3: 0,12 % y 0°). Desde det > tamaño/500.
  const DET_MAX_FRACTION = 1 / 500;
  export function smallMeshDetWarning(size) {
    const det = Number(S.scene.globals.det) || 0.001;
    if (!(size > 0) || det <= size * DET_MAX_FRACTION) return null;
    return `Objeto chico (${fmtLen(size)}) para "Detalle (det)" = ${det}: se pierden aristas y detalle. ` +
      `Usá "Normalizar a 2", o bajá det (Global) a ${Number((size * DET_MAX_FRACTION).toPrecision(1))} o menos.`;
  }

  // Consejos para que el modelo llegue igual a como se ve en Blender (plegable, cerrado por defecto)
  const BLENDER_EXPORT_TIPS = [
    ['Aplicá los modificadores', 'Subdivision, Mirror, Bevel… Lo que no se aplica no viaja en el archivo. En OBJ, elegí las propiedades "Render" si la subdivisión de render es mayor.'],
    ['Aplicá escala y rotación', 'Ctrl+A → All Transforms, y Shift+N (Recalculate Outside) para que las normales apunten hacia afuera.'],
    ['Triangulá', 'OBJ: marcá "Triangulated Mesh" (o agregá el modificador Triangulate). Las caras cóncavas de más de 4 lados se rompen al importarlas.'],
    ['Uní las piezas que se cruzan', 'Boolean Union o Voxel Remesh, si vas a usar resta, unión suave o la red neuronal: el adentro/afuera supone una sola superficie cerrada.'],
    ['Shape keys y esqueleto', 'Se importa la forma base: aplicá las shape keys y la pose del Armature antes de exportar.'],
    ['Objetos chicos', 'Blender exporta en metros (una taza mide 0,1). Usá "Normalizar a 2" en el nodo; si no, "Detalle (det)" es grueso y se pierden aristas.'],
    ['Formato', 'Preferí GLB (binario). STL no guarda normales ni materiales.'],
    ['GLSL completo', `Exacto hasta ${formatCount(FULL_GLSL_MAX_CLUSTER_TRIANGLES)} triángulos (malla cerrada; en Shadertoy unos 3.000, según el tope de arrays); más que eso va como red neuronal (aproximada).`]
  ];
  export function buildBlenderExportGuide() {
    const det = document.createElement('details');
    det.className = 'mesh-guide';
    const sum = document.createElement('summary');
    sum.textContent = 'Cómo exportar desde Blender para no perder calidad';
    det.appendChild(sum);
    const ol = document.createElement('ol');
    for (const [head, body] of BLENDER_EXPORT_TIPS) {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = head + ': ';
      li.appendChild(b);
      li.appendChild(document.createTextNode(body));
      ol.appendChild(li);
    }
    det.appendChild(ol);
    return det;
  }

  // Lado mayor a partir del cual una malla entra normalizada a 2 (escaneos en milímetros: 243 unidades
  // taparían la escena y quedarían más lejos que la distancia máxima del raymarching)
  const MESH_AUTO_NORMALIZE = 20;

  export function addMeshNodeToScene(mesh) {
    const c = mesh.bbox.center;
    const longest = Math.max(mesh.bbox.size.x, mesh.bbox.size.y, mesh.bbox.size.z);
    // Como "Normalizar a 2": tamaño 2 y la posición escalada por el mismo factor (cambio de unidades)
    const k = longest > MESH_AUTO_NORMALIZE ? 2 / longest : 1;
    const round = v => Number((v * k).toPrecision(9));
    const node = createNode('sphere', {
      name: mesh.name,
      position: { x: round(c.x), y: round(c.y), z: round(c.z) },
      colorConfig: { color1: mesh.uniformColor || '#ffbe0b' }
    });
    node.type = 'mesh';
    node.meshId = mesh.id;
    node.params = k !== 1 ? { size: 2 } : {};
    S.scene.nodes.push(node);
    selectNode(node.id);
    switchLeftTab('hierarchy');
    renderInspector();
    recompileSceneShader();
    if (k !== 1) {
      frameMesh(mesh);
      showToast(`"${mesh.name}" mide ${fmtLen(longest)} (¿milímetros?): se agregó normalizada a 2 y se encuadró. "Original" en el inspector vuelve a la escala del archivo.`, 'warn', 9000);
    }
    const detWarn = smallMeshDetWarning(k !== 1 ? 2 : longest);
    if (detWarn) showToast(detWarn, 'warn', 9000);
  }

  export function sdfBadgeHtml(mesh) {
    const nn = mesh.neural.status === 'ready' ? `<span class="badge badge-op-union" title="Red neuronal entrenada${mesh.view === 'neural' ? ' (el editor la está mostrando)' : ''}">RED${mesh.view === 'neural' ? ' 👁' : ''}</span>` : '';
    return sdfGridBadgeHtml(mesh) + nn;
  }

  function sdfGridBadgeHtml(mesh) {
    const s = mesh.sdf;
    if (s.status === 'ready') return `<span class="badge badge-op-union">SDF ${s.dims.join('×')}</span>`;
    if (s.status === 'error') return '<span class="badge badge-op-subtraction">SDF ERROR</span>';
    return `<span class="badge badge-rep">SDF <span data-sdf-progress-text="${mesh.id}">${Math.round((s.progress || 0) * 100)}%</span></span>`;
  }

  // ==========================================================================
  // 3D Viewport Mouse Interactions (Gizmo Drag + Camera Orbit/Pan/Zoom)
  // ==========================================================================

  // El select del destino de "GLSL completo" (barra superior): valida y lo recuerda en este navegador
  export function setFullGLSLTarget(value) {
    fullGLSLTarget = FullGLSL.FULL_GLSL_TARGETS[value] ? value : 'webgl1';
    try { localStorage.setItem(FULL_GLSL_TARGET_KEY, fullGLSLTarget); } catch (e) { /* sin almacenamiento: solo esta sesión */ }
  }

  App.bindState({
    fullGLSLTarget: [() => fullGLSLTarget, v => { fullGLSLTarget = v; }],
    lastCompileMeasure: [() => lastCompileMeasure, v => { lastCompileMeasure = v; }],
    measuringCompile: [() => measuringCompile, v => { measuringCompile = v; }],
  });
