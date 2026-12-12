// ============================================================================
// Isocero — Main 3D Editor Application Controller
// Estado de la escena, arranque, recompilación del shader y avisos. El resto de la
// interfaz está en los app-*.js (ver app-core.js).
// ============================================================================

import { PRIMITIVES } from './sdf-library.js';
import { generateMasterShader, getPresets } from './shader-generator.js';
import App from './app-core.js'; // estado y funciones compartidas con los app-*.js
import Renderer from './renderer.js';
import MeshStore from './mesh-store.js';
import LiveParams from './live-params.js';
import { renderLeftPanel, setupLayout, setupLeftTabs, setupShaderEditorEvents, setupTopbar } from './app-panels.js';
import { cameraMoved, setupViewportInteractions } from './app-viewport.js';
import { getMeshShaderInfos, setupMeshImport, startSdfBake } from './app-meshes.js';
import { renderInspector } from './app-inspector.js';
import { commitHistory, noteSceneChanged, setupHistoryAndProject } from './app-history.js';

  const presets = getPresets();
  let scene = JSON.parse(JSON.stringify(presets.base_user));
  let selectedNodeId = scene.nodes[1]?.id || scene.nodes[0]?.id || null;
  // Mutuamente excluyente con la selección de nodo: si hay una malla seleccionada,
  // el inspector muestra la malla y no se dibuja el gizmo del nodo.
  let selectedMeshId = null;
  let manualEditMode = false;
  let currentShaderCode = '';   // lo que se muestra, copia y exporta (cámara como literales)
  let renderCode = '';          // lo que compila el editor (cámara en uniforms)
  let liveTemplate = null;      // plantilla con los números del slider en uniforms (live-params.js)
  let liveBase = null;          // escena del cambio anterior, para ver qué números cambiaron
  let leftTab = 'hierarchy'; // 'hierarchy' | 'catalog' | 'globals'
  let orbitTarget = { x: 0, y: 0, z: 0 }; // centro de la órbita de la cámara (app-viewport.js)

  // Estado compartido con los app-*.js (ver app-core.js): por ahora vive acá y se expone con getters
  App.bindState({
    scene: [() => scene, v => { scene = v; }],
    selectedNodeId: [() => selectedNodeId, v => { selectedNodeId = v; }],
    selectedMeshId: [() => selectedMeshId, v => { selectedMeshId = v; }],
    manualEditMode: [() => manualEditMode, v => { manualEditMode = v; }],
    leftTab: [() => leftTab, v => { leftTab = v; }],
    orbitTarget: [() => orbitTarget, v => { orbitTarget = v; }],
    currentShaderCode: [() => currentShaderCode, () => { throw new Error('currentShaderCode es de solo lectura'); }],
  });

  export function getSelectedNode() {
    return scene.nodes.find(n => n.id === selectedNodeId) || null;
  }

  export function selectNode(id) {
    selectedNodeId = id;
    selectedMeshId = null;
  }

  export function selectMesh(id) {
    selectedMeshId = id;
  }

  function getMeshBoxes() {
    return MeshStore.list().map(m => ({ name: m.name, bbox: m.bbox, selected: m.id === selectedMeshId }));
  }

  // Arranca la interfaz. La llama main.js cuando ya cargaron todos los módulos (ver app-core.js)
  export function init() {
    const glCanvas = document.getElementById('glCanvas');
    const gizmoCanvas = document.getElementById('gizmoCanvas');
    Renderer.init(glCanvas, gizmoCanvas);

    setupTopbar();
    setupLeftTabs();
    setupLayout();
    setupViewportInteractions(gizmoCanvas);
    setupShaderEditorEvents();
    setupMeshImport();

    MeshStore.onChange(() => {
      noteSceneChanged(); // importar o quitar una malla es un paso de deshacer (app-history.js)
      if (selectedMeshId && !MeshStore.get(selectedMeshId)) selectedMeshId = null;
      // Malla recién importada, o con eje/resolución cambiados: (re)generar su SDF.
      MeshStore.list()
        .filter(m => m.sdf.status === 'idle')
        .forEach(m => queueMicrotask(() => startSdfBake(m.id)));
      renderLeftPanel();
      renderInspector();
      // Los nodos malla cambian de marcador (bbox) a textura cuando termina el SDF.
      if (scene.nodes.some(n => n.type === 'mesh')) recompileSceneShader();
    });

    renderLeftPanel();
    renderInspector();
    recompileSceneShader();
    commitHistory(); // estado inicial: el primer "deshacer" vuelve acá
    setupHistoryAndProject();

    // Start render loop
    function animate() {
      Renderer.renderFrame(scene, selectedMeshId ? null : getSelectedNode(), getMeshBoxes());
      const fpsEl = document.getElementById('hudFps');
      const timeEl = document.getElementById('hudTime');
      if (fpsEl) fpsEl.textContent = `${Renderer.getFPS()} FPS`;
      if (timeEl) timeEl.textContent = `t = ${Renderer.getTime().toFixed(2)}s`;
      requestAnimationFrame(animate);
    }
    requestAnimationFrame(animate);
  }

  export function recompileSceneShader( updateTextarea = true ) {
    noteSceneChanged(); // foto para deshacer (app-history.js)
    let res;
    if (!manualEditMode) {
      const meshes = getMeshShaderInfos();
      currentShaderCode = generateMasterShader(scene, { meshes });
      // El editor compila la versión con la cámara en uniforms: moverla no recompila (ver cameraMoved)
      renderCode = generateMasterShader(scene, { meshes, cameraUniforms: true });
      if (updateTextarea) {
        const area = document.getElementById('shaderCodeArea');
        if (area) area.value = currentShaderCode;
      }
      // Un slider que se arrastra no recompila: sus números van en uniforms (compileEditorShader)
      res = compileEditorShader(meshes);
    } else {
      const area = document.getElementById('shaderCodeArea');
      if (area) currentShaderCode = area.value;
      renderCode = currentShaderCode;
      liveTemplate = null;
      liveBase = null;
      Renderer.setLiveValues([]);
      res = Renderer.updateFragmentShader(renderCode);
    }
    const errBanner = document.getElementById('shaderErrorBanner');
    const dot = document.getElementById('shaderStatusDot');
    const statusTxt = document.getElementById('shaderStatusText');
    const lineCountEl = document.getElementById('shaderLineCount');

    if (lineCountEl) {
      lineCountEl.textContent = `${currentShaderCode.split('\n').length} líneas GLSL`;
    }

    if (!res.ok) {
      if (errBanner) {
        errBanner.style.display = 'block';
        errBanner.textContent = res.error;
      }
      if (dot) dot.classList.add('error');
      if (statusTxt) statusTxt.textContent = 'Error de compilación GLSL';
    } else {
      if (errBanner) {
        errBanner.style.display = 'none';
        errBanner.textContent = '';
      }
      if (dot) dot.classList.remove('error');
      if (statusTxt) {
        statusTxt.textContent = manualEditMode
          ? 'Compilado OK (edición a mano)'
          : 'Compilado OK';
      }
    }

    // Para lectores de pantalla: se anuncia cuando cambia, no en cada recompilación
    const alertEl = document.getElementById('srAlert');
    const alertMsg = res.ok ? '' : 'Error de compilación GLSL';
    if (alertEl && alertEl.textContent !== alertMsg) alertEl.textContent = alertMsg;

    // El botón Código avisa del error aunque su panel esté cerrado
    const btnCode = document.getElementById('btnToggleCode');
    if (btnCode) {
      btnCode.classList.toggle('has-error', !res.ok);
      btnCode.setAttribute('aria-label', res.ok ? 'Código GLSL' : 'Código GLSL: error de compilación');
    }

    updateCameraHud();
  }

  // Compila renderCode, salvo que alcance con cambiar uniforms. Arrastrar un slider cambia un solo
  // número: la primera vez se compila una plantilla con ese número en un uniform (uLive0..2) y los
  // eventos siguientes solo pasan el valor, sin recompilar. matches() exige que la plantilla con los
  // valores actuales sea, texto por texto, renderCode: lo que se ve es lo mismo que compilarlo.
  function compileEditorShader(meshes) {
    const prev = liveBase;
    liveBase = JSON.parse(JSON.stringify(scene));
    if (liveTemplate && LiveParams.matches(liveTemplate, scene, renderCode)) {
      Renderer.setLiveValues(LiveParams.currentValues(liveTemplate, scene));
      return { ok: true, live: true };
    }
    const paths = LiveParams.changedNumbers(prev, scene);
    if (paths) {
      const tpl = LiveParams.buildTemplate(scene, paths, s => generateMasterShader(s, { meshes, cameraUniforms: true }));
      if (tpl && LiveParams.matches(tpl, scene, renderCode)) {
        const res = Renderer.updateFragmentShader(tpl.code);
        if (res.ok) {
          liveTemplate = tpl;
          Renderer.setLiveValues(LiveParams.currentValues(tpl, scene));
          return res;
        }
      }
    }
    liveTemplate = null;
    Renderer.setLiveValues([]);
    return Renderer.updateFragmentShader(renderCode);
  }

  function updateCameraHud() {
    const camEl = document.getElementById('hudCamera');
    if (!camEl) return;
    const c = scene.globals.camera;
    camEl.textContent = `Cámara (${c.pos.x.toFixed(1)}, ${c.pos.y.toFixed(1)}, ${c.pos.z.toFixed(1)})`;
  }


  // Avisos sobre el visor (abajo): info, ok, warn o error; ms = 0 lo deja fijo
  let toastTimer = null;

  export function showToast(message, kind = 'info', ms = 4000) {
    const el = document.getElementById('viewportToast');
    if (!el) return;
    el.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
    el.textContent = message;
    el.className = `viewport-toast visible ${kind}`;
    clearTimeout(toastTimer);
    if (ms > 0) toastTimer = setTimeout(() => el.classList.remove('visible'), ms);
  }


  // API del módulo (export default). También en window.SDFApp: es la entrada para mirar el editor
  // desde afuera (tools/ui-smoke.html, la consola del navegador).
  const API = {
    getScene: () => scene,
    getShaderCode: () => currentShaderCode,
    MeshStore,
    PRIMITIVES,
  };
  window.SDFApp = API;
  export default API;
