// ============================================================================
// IQ-SDF SUPREME ENGINE — Main 3D Editor Application Controller
// ============================================================================

window.SDFApp = (function () {
  const App = window.SDFAppCore; // estado y funciones compartidas con los app-*.js
  const S = App.state;
  const { CATEGORIES, PRIMITIVES, createNode, fmt } = window.SDFLibrary;
  const { generateMasterShader, getPresets } = window.ShaderGenerator;
  const Renderer = window.SDFRenderer;
  const Exporter = window.SDFExporter;
  const MeshStore = window.SDFMeshStore;
  const ProjectFile = window.SDFProjectFile;
  const FullGLSL = window.SDFFullGLSL;
  const LiveParams = window.SDFLiveParams;
  const { FULL_GLSL_MAX_TRIANGLES, FULL_GLSL_MAX_CLUSTER_TRIANGLES, SYMMETRY_EXACT_REL, SYMMETRY_COLOR_MAX, symmetryForExport } = FullGLSL;
  const { buildInfoRow, buildSection, buildSliderRow, buildVec3Row, buildTextRow, buildSelectRow, buildCheckboxRow, buildColorRow, escapeHtml, formatCount, formatBytes, fmtLen, fmtVec } = window.SDFUI;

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
  let cameraIdleTimer = null;
  let leftTab = 'hierarchy'; // 'hierarchy' | 'catalog' | 'globals'

  // Viewport camera interaction state
  let isCameraDragging = false;
  let cameraDragMode = 'orbit'; // 'orbit' | 'pan'
  let lastMouse = { x: 0, y: 0 };
  let orbitTarget = { x: 0, y: 0, z: 0 };

  // Gizmo dragging state
  let gizmoDragAxis = null;
  let gizmoDragStartMouse = { x: 0, y: 0 };
  let gizmoDragStartNodeState = null;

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

  function getSelectedNode() {
    return scene.nodes.find(n => n.id === selectedNodeId) || null;
  }

  function selectNode(id) {
    selectedNodeId = id;
    selectedMeshId = null;
  }

  function selectMesh(id) {
    selectedMeshId = id;
  }

  function getMeshBoxes() {
    return MeshStore.list().map(m => ({ name: m.name, bbox: m.bbox, selected: m.id === selectedMeshId }));
  }

  function init() {
    const glCanvas = document.getElementById('glCanvas');
    const gizmoCanvas = document.getElementById('gizmoCanvas');
    Renderer.init(glCanvas, gizmoCanvas);

    App.setupTopbar();
    App.setupLeftTabs();
    setupViewportInteractions(gizmoCanvas);
    App.setupShaderEditorEvents();
    App.setupMeshImport();

    MeshStore.onChange(() => {
      if (selectedMeshId && !MeshStore.get(selectedMeshId)) selectedMeshId = null;
      // Malla recién importada, o con eje/resolución cambiados: (re)generar su SDF.
      MeshStore.list()
        .filter(m => m.sdf.status === 'idle')
        .forEach(m => queueMicrotask(() => App.startSdfBake(m.id)));
      App.renderLeftPanel();
      App.renderInspector();
      // Los nodos malla cambian de marcador (bbox) a textura cuando termina el SDF.
      if (scene.nodes.some(n => n.type === 'mesh')) recompileSceneShader();
    });

    App.renderLeftPanel();
    App.renderInspector();
    recompileSceneShader();
    App.commitHistory(); // estado inicial: el primer "deshacer" vuelve acá
    App.setupHistoryAndProject();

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

  // La cámara se movió (órbita, paneo, rueda): el shader del editor la lee de uniforms, así que no se
  // recompila en cada evento. Mientras dura el movimiento se dibuja a menos resolución si va lento; al
  // quedarse quieta 250 ms se actualiza el código del panel (cámara como literales) y vuelve la resolución.
  function cameraMoved() {
    if (leftTab === 'globals') App.renderLeftPanel();
    if (manualEditMode) return; // en edición manual la cámara está escrita en el código del usuario
    Renderer.setInteractive(true);
    clearTimeout(cameraIdleTimer);
    cameraIdleTimer = setTimeout(() => {
      Renderer.setInteractive(false);
      recompileSceneShader();
    }, 250);
  }

  function recompileSceneShader( updateTextarea = true ) {
    App.noteSceneChanged(); // foto para deshacer (app-history.js)
    let res;
    if (!manualEditMode) {
      const meshes = App.getMeshShaderInfos();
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
          ? 'Compilado OK (Edición Manual)'
          : `Shader Maestro OK (${scene.nodes.filter(n => n.enabled).length} SDFs activos)`;
      }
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
    camEl.textContent = `Cam: (${c.pos.x.toFixed(1)}, ${c.pos.y.toFixed(1)}, ${c.pos.z.toFixed(1)})`;
  }


  // Avisos sobre el visor (abajo): info, ok, warn o error; ms = 0 lo deja fijo
  let toastTimer = null;

  function showToast(message, kind = 'info', ms = 4000) {
    const el = document.getElementById('viewportToast');
    if (!el) return;
    el.textContent = message;
    el.className = `viewport-toast visible ${kind}`;
    clearTimeout(toastTimer);
    if (ms > 0) toastTimer = setTimeout(() => el.classList.remove('visible'), ms);
  }

  function setupViewportInteractions(canvas) {
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    canvas.addEventListener('mousedown', (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      // 1. Check if clicking on a 3D Gizmo Axis
      const hitAxis = Renderer.hitTestGizmo(mx, my);
      const selNode = getSelectedNode();
      if (e.button === 0 && hitAxis && selNode) {
        gizmoDragAxis = hitAxis;
        Renderer.setActiveDragAxis(hitAxis);
        gizmoDragStartMouse = { x: mx, y: my };
        gizmoDragStartNodeState = JSON.parse(JSON.stringify({
          position: selNode.position,
          rot: selNode.rot,
          scale: selNode.scale
        }));
        return;
      }

      // 2. Otherwise start Camera Orbit (Left button) or Pan (Right/Middle or Shift+Left)
      isCameraDragging = true;
      cameraDragMode = (e.button === 2 || e.button === 1 || e.shiftKey) ? 'pan' : 'orbit';
      lastMouse = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      // Gizmo dragging
      if (gizmoDragAxis) {
        const selNode = getSelectedNode();
        if (!selNode || !gizmoDragStartNodeState) return;

        const handles = Renderer.getScreenHandles();
        const h = handles[gizmoDragAxis];
        const dx = mx - gizmoDragStartMouse.x;
        const dy = my - gizmoDragStartMouse.y;

        let delta = (dx - dy) * 0.02;
        if (h && h.dir2D && gizmoDragAxis !== 'center') {
          const len = Math.hypot(h.dir2D.x, h.dir2D.y);
          if (len > 2) {
            const ux = h.dir2D.x / len;
            const uy = h.dir2D.y / len;
            delta = (dx * ux + dy * uy) * 0.025;
          }
        }

        const mode = Renderer.getGizmoMode();
        if (mode === 'translate') {
          if (gizmoDragAxis === 'center') {
            selNode.position.x = Number((gizmoDragStartNodeState.position.x + dx * 0.02).toFixed(2));
            selNode.position.y = Number((gizmoDragStartNodeState.position.y - dy * 0.02).toFixed(2));
          } else {
            selNode.position[gizmoDragAxis] = Number((gizmoDragStartNodeState.position[gizmoDragAxis] + delta).toFixed(2));
          }
        } else if (mode === 'rotate') {
          const ax = gizmoDragAxis === 'center' ? 'y' : gizmoDragAxis;
          selNode.rot[ax] = Number((gizmoDragStartNodeState.rot[ax] + delta * 0.8).toFixed(2));
        } else if (mode === 'scale') {
          selNode.scale = Number(Math.max(0.05, gizmoDragStartNodeState.scale + delta * 0.5).toFixed(2));
        }

        App.renderInspector();
        recompileSceneShader();
        return;
      }

      // Camera Orbit / Pan dragging
      if (isCameraDragging) {
        const dx = e.clientX - lastMouse.x;
        const dy = e.clientY - lastMouse.y;
        lastMouse = { x: e.clientX, y: e.clientY };

        const cam = scene.globals.camera;
        if (cameraDragMode === 'orbit') {
          const dist = Math.hypot(
            cam.pos.x - orbitTarget.x,
            cam.pos.y - orbitTarget.y,
            cam.pos.z - orbitTarget.z
          ) || 10.0;

          cam.yaw = Number(((Number(cam.yaw) || 0) - dx * 0.007).toFixed(4));
          cam.pitch = Number(Math.max(-1.45, Math.min(1.45, (Number(cam.pitch) || 0) + dy * 0.007)).toFixed(4));

          // Compute forward vector from yaw/pitch matching main(void)
          // In main(void), dir=(0,0,1) rotated by pitch (yz) then yaw (xz):
          // After pitch on yz: y = -sin(pitch), z = cos(pitch)
          // After yaw on xz: x = -z*sin(yaw), z = z*cos(yaw)
          const fx = -Math.cos(cam.pitch) * Math.sin(cam.yaw);
          const fy = -Math.sin(cam.pitch);
          const fz = Math.cos(cam.pitch) * Math.cos(cam.yaw);

          cam.pos.x = Number((orbitTarget.x - fx * dist).toFixed(3));
          cam.pos.y = Number((orbitTarget.y - fy * dist).toFixed(3));
          cam.pos.z = Number((orbitTarget.z - fz * dist).toFixed(3));
        } else {
          // Pan camera & orbitTarget
          const panSpeed = 0.015;
          const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
          const shiftX = -dx * panSpeed * cy;
          const shiftZ = -dx * panSpeed * sy;
          const shiftY = dy * panSpeed;

          cam.pos.x = Number((cam.pos.x + shiftX).toFixed(3));
          cam.pos.y = Number((cam.pos.y + shiftY).toFixed(3));
          cam.pos.z = Number((cam.pos.z + shiftZ).toFixed(3));
          orbitTarget.x += shiftX;
          orbitTarget.y += shiftY;
          orbitTarget.z += shiftZ;
        }

        cameraMoved();
        return;
      }

      // Hover detection on gizmo
      if ( mx >= 0 && my >= 0 && mx <= rect.width && my <= rect.height ) {
        const hit = Renderer.hitTestGizmo(mx, my);
        Renderer.setHoveredAxis(hit);
        canvas.style.cursor = hit ? 'pointer' : 'grab';
      }
    });

    window.addEventListener('mouseup', () => {
      if (gizmoDragAxis) {
        gizmoDragAxis = null;
        Renderer.setActiveDragAxis(null);
      }
      isCameraDragging = false;
    });

    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const cam = scene.globals.camera;
      const fx = -Math.cos(cam.pitch) * Math.sin(cam.yaw);
      const fy = -Math.sin(cam.pitch);
      const fz = Math.cos(cam.pitch) * Math.cos(cam.yaw);
      const step = -e.deltaY * 0.008;

      cam.pos.x = Number((cam.pos.x + fx * step).toFixed(3));
      cam.pos.y = Number((cam.pos.y + fy * step).toFixed(3));
      cam.pos.z = Number((cam.pos.z + fz * step).toFixed(3));

      cameraMoved();
    }, { passive: false });
  }

  // Lo que usan los app-*.js
  App.register({ recompileSceneShader, showToast, selectNode, selectMesh, getSelectedNode });

  window.addEventListener('DOMContentLoaded', init);

  return {
    getScene: () => scene,
    getShaderCode: () => currentShaderCode
  };
})();
