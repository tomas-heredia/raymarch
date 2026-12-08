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

    setupTopbar();
    setupLeftTabs();
    setupViewportInteractions(gizmoCanvas);
    setupShaderEditorEvents();
    App.setupMeshImport();

    MeshStore.onChange(() => {
      if (selectedMeshId && !MeshStore.get(selectedMeshId)) selectedMeshId = null;
      // Malla recién importada, o con eje/resolución cambiados: (re)generar su SDF.
      MeshStore.list()
        .filter(m => m.sdf.status === 'idle')
        .forEach(m => queueMicrotask(() => App.startSdfBake(m.id)));
      renderLeftPanel();
      App.renderInspector();
      // Los nodos malla cambian de marcador (bbox) a textura cuando termina el SDF.
      if (scene.nodes.some(n => n.type === 'mesh')) recompileSceneShader();
    });

    renderLeftPanel();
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
    if (leftTab === 'globals') renderLeftPanel();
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

  function setupTopbar() {
    // Preset selector
    const presetSelect = document.getElementById('presetSelect');
    if (presetSelect) {
      presetSelect.innerHTML = '';
      Object.keys(presets).forEach(k => {
        const opt = document.createElement('option');
        opt.value = k;
        opt.textContent = presets[k].name;
        presetSelect.appendChild(opt);
      });
      presetSelect.addEventListener('change', (e) => {
        const key = e.target.value;
        if (presets[key]) {
          scene = JSON.parse(JSON.stringify(presets[key]));
          selectNode(scene.nodes[scene.nodes.length - 1]?.id || null);
          manualEditMode = false;
          const chk = document.getElementById('manualShaderToggle');
          if (chk) chk.checked = false;
          renderLeftPanel();
          App.renderInspector();
          recompileSceneShader();
        }
      });
    }

    // Gizmo tool buttons
    const setTool = (mode) => {
      Renderer.setGizmoMode(mode);
      ['btnToolMove', 'btnToolRotate', 'btnToolScale'].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.classList.remove('active');
      });
      const activeId = mode === 'translate' ? 'btnToolMove' : (mode === 'rotate' ? 'btnToolRotate' : 'btnToolScale');
      document.getElementById(activeId)?.classList.add('active');
    };

    document.getElementById('btnToolMove')?.addEventListener('click', () => setTool('translate'));
    document.getElementById('btnToolRotate')?.addEventListener('click', () => setTool('rotate'));
    document.getElementById('btnToolScale')?.addEventListener('click', () => setTool('scale'));

    document.getElementById('btnToggleGizmo')?.addEventListener('click', (e) => {
      const next = !Renderer.getShowGizmo();
      Renderer.setShowGizmo(next);
      e.currentTarget.classList.toggle('active', next);
    });

    // Play / Pause & Reset time
    const btnPlay = document.getElementById('btnPlayPause');
    btnPlay?.addEventListener('click', () => {
      const next = !Renderer.isPlaying();
      Renderer.setPlaying(next);
      btnPlay.textContent = next ? '⏸ Pausa' : '▶ Play';
    });

    document.getElementById('btnResetTime')?.addEventListener('click', () => {
      Renderer.resetTime();
    });

    // Reset camera to base template (0, 0, -10)
    document.getElementById('btnResetCam')?.addEventListener('click', () => {
      scene.globals.camera = { pos: { x: 0.0, y: 0.0, z: -10.0 }, yaw: 0.0, pitch: 0.0, fov: 1.0 };
      orbitTarget = { x: 0, y: 0, z: 0 };
      if (leftTab === 'globals') renderLeftPanel();
      recompileSceneShader();
    });

    // Quick Add Shape button -> switches to catalog tab or adds sphere
    document.getElementById('btnQuickAdd')?.addEventListener('click', () => {
      switchLeftTab('catalog');
    });

    // Resolution scale selector
    document.getElementById('resScaleSelect')?.addEventListener('change', (e) => {
      Renderer.setResScale(parseFloat(e.target.value) || 1.0);
    });

    // Copy Shader Button
    const btnCopy = document.getElementById('btnCopyShader');
    btnCopy?.addEventListener('click', () => {
      navigator.clipboard.writeText(currentShaderCode).then(() => {
        const orig = btnCopy.textContent;
        btnCopy.textContent = '✓ ¡Copiado!';
        setTimeout(() => { btnCopy.textContent = orig; }, 1400);
      });
    });

    // GLSL completo: mallas como triángulos exactos (o red neuronal) dentro del código, sin texturas,
    // en GLSL ES 1.00 o para Shadertoy (GLSL ES 3.00); la elección queda guardada en este navegador
    document.getElementById('btnExportFullGLSL')?.addEventListener('click', App.exportFullGLSL);
    const selTarget = document.getElementById('selFullGLSLTarget');
    if (selTarget) {
      selTarget.value = S.fullGLSLTarget;
      selTarget.addEventListener('change', () => {
        App.setFullGLSLTarget(selTarget.value); // valida y lo recuerda (app-meshes.js)
        App.renderInspector();
      });
    }

    // OUTPUT (.HTML) Export Button
    document.getElementById('btnExportOutput')?.addEventListener('click', () => {
      // Embeber el SDF de cada malla cuyo sampler aparece en el shader (también sirve en Edición Manual).
      const ids = [...new Set([...currentShaderCode.matchAll(/uniform\s+(?:highp\s+)?sampler3D\s+uMeshSdf_(\w+)/g)].map(m => m[1]))];
      const textures = [];
      const missing = [];
      // Los datos exactos (uMeshData_<id>) solo si el shader los declara (vista exacta)
      const usesData = new Set([...currentShaderCode.matchAll(/uniform\s+(?:highp\s+)?sampler2D\s+uMeshData_(\w+)/g)].map(m => m[1]));
      // La textura de color (uMeshTex_<id>) solo si el shader la declara (malla con textura, vista exacta)
      const usesColors = new Set([...currentShaderCode.matchAll(/uniform\s+(?:highp\s+)?sampler2DArray\s+uMeshTex_(\w+)/g)].map(m => m[1]));
      ids.forEach(id => {
        const mesh = MeshStore.get(id);
        if (mesh && mesh.sdf.status === 'ready') {
          textures.push({
            id, dims: mesh.sdf.dims, data: mesh.sdf.data,
            exact: usesData.has(id) ? mesh.sdf.exact : null,
            colors: usesColors.has(id) && mesh.texture ? mesh.texture : null
          });
        } else missing.push(mesh ? mesh.name : id);
      });
      Exporter.downloadStandaloneHTML(currentShaderCode, 'sdf-render-output.html', textures);
      if (missing.length) {
        showToast(`Exportado, pero sin el SDF de: ${missing.join(', ')} (no está listo o se quitó la malla).`, 'warn', 7000);
      } else if (textures.length) {
        showToast(`Exportado con ${textures.length} malla(s) embebida(s).`, 'ok');
      }
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.ctrlKey || e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); App.undo(); }
        else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); App.redo(); }
        else if (k === 's') { e.preventDefault(); App.saveProject(); }
        else if (k === 'o') { e.preventDefault(); document.getElementById('projectFileInput')?.click(); }
        return;
      }
      if (e.key === 'g' || e.key === 'w') setTool('translate');
      if (e.key === 'r' || e.key === 'e') setTool('rotate');
      if (e.key === 's') setTool('scale');
      if (e.key === 'h') document.getElementById('btnToggleGizmo')?.click();
      if (e.code === 'Space') {
        e.preventDefault();
        btnPlay?.click();
      }
    });
  }

  function setupLeftTabs() {
    document.querySelectorAll('.panel-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        switchLeftTab(tab.dataset.tab);
      });
    });
  }

  function switchLeftTab(tabName) {
    leftTab = tabName;
    document.querySelectorAll('.panel-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.tab === tabName);
    });
    renderLeftPanel();
  }

  function setupShaderEditorEvents() {
    const toggle = document.getElementById('manualShaderToggle');
    const area = document.getElementById('shaderCodeArea');

    toggle?.addEventListener('change', (e) => {
      manualEditMode = e.target.checked;
      if (!manualEditMode) {
        recompileSceneShader(true);
      }
    });

    area?.addEventListener('input', () => {
      if (!manualEditMode) {
        manualEditMode = true;
        if (toggle) toggle.checked = true;
      }
      recompileSceneShader(false);
    });
  }

  // ==========================================================================
  // Importación de mallas GLB / OBJ / STL (drag & drop + botón)
  // three.js se carga con import() recién al importar el primer archivo.
  // ==========================================================================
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

  // ==========================================================================
  // Left Panel Rendering (Hierarchy / IQ Primitives Catalog / Global Settings)
  // ==========================================================================
  function renderLeftPanel() {
    const container = document.getElementById('leftPanelBody');
    if (!container) return;
    container.innerHTML = '';

    if (leftTab === 'hierarchy') {
      renderHierarchyTab(container);
    } else if (leftTab === 'catalog') {
      renderCatalogTab(container);
    } else if (leftTab === 'globals') {
      renderGlobalsTab(container);
    }
  }

  function renderHierarchyTab(container) {
    const topActions = document.createElement('div');
    topActions.style.display = 'flex';
    topActions.style.gap = '6px';
    topActions.style.marginBottom = '10px';

    const btnAdd = document.createElement('button');
    btnAdd.className = 'btn btn-primary';
    btnAdd.style.flex = '1';
    btnAdd.textContent = `+ Agregar Geometría IQ (${Object.keys(PRIMITIVES).length})`;
    btnAdd.addEventListener('click', () => switchLeftTab('catalog'));

    const btnClear = document.createElement('button');
    btnClear.className = 'btn';
    btnClear.title = 'Limpiar escena y dejar 1 esfera';
    btnClear.textContent = 'Limpiar';
    btnClear.addEventListener('click', () => {
      const n = createNode('sphere', { name: 'Esfera Base' });
      scene.nodes = [n];
      selectNode(n.id);
      renderLeftPanel();
      App.renderInspector();
      recompileSceneShader();
    });

    topActions.appendChild(btnAdd);
    topActions.appendChild(btnClear);
    container.appendChild(topActions);

    const list = document.createElement('div');
    list.className = 'node-list';

    const opLabels = {
      union: 'Unión',
      smoothUnion: 'Smooth Unión',
      subtraction: 'Sustracción',
      smoothSubtraction: 'Smooth Sustracción',
      intersection: 'Intersección',
      smoothIntersection: 'Smooth Intersec.',
      xor: 'XOR'
    };

    scene.nodes.forEach((node, idx) => {
      const item = document.createElement('div');
      item.className = `node-item ${node.id === selectedNodeId ? 'selected' : ''} ${!node.enabled ? 'disabled' : ''}`;

      const prim = PRIMITIVES[node.type] || PRIMITIVES.sphere;
      const opBadge = idx === 0
        ? `<span class="badge badge-op-union">BASE #1</span>`
        : `<span class="badge badge-op-${node.operation}">${opLabels[node.operation] || node.operation}</span>`;

      const repBadge = (node.domain && node.domain.repMode !== 'none')
        ? `<span class="badge badge-rep">DOM: ${node.domain.repMode.toUpperCase()}</span>`
        : '';

      item.innerHTML = `
        <div class="node-info">
          <div class="node-swatch" style="background: ${escapeHtml(node.colorConfig?.color1 || '#ff3366')}"></div>
          <div class="node-text">
            <div class="node-name">${idx + 1}. ${escapeHtml(node.name)}</div>
            <div class="node-badges">
              ${opBadge}
              ${node.type === 'mesh'
                ? (MeshStore.get(node.meshId)
                  ? '<span class="badge badge-mesh">sdMesh</span>'
                  : '<span class="badge badge-op-subtraction">MALLA FALTANTE</span>')
                : `<span class="badge">${prim.funcName}</span>`}
              ${repBadge}
            </div>
          </div>
        </div>
        <div class="node-actions">
          <button class="icon-btn" data-act="toggle" title="Activar/Ocultar">${node.enabled ? '👁' : '🚫'}</button>
          <button class="icon-btn" data-act="up" title="Subir en jerarquía">↑</button>
          <button class="icon-btn" data-act="down" title="Bajar en jerarquía">↓</button>
          <button class="icon-btn" data-act="dup" title="Duplicar forma">⧉</button>
          <button class="icon-btn danger" data-act="del" title="Eliminar">✕</button>
        </div>
      `;

      item.addEventListener('click', (e) => {
        const actBtn = e.target.closest('[data-act]');
        if (actBtn) {
          e.stopPropagation();
          const act = actBtn.dataset.act;
          if (act === 'toggle') {
            node.enabled = !node.enabled;
          } else if (act === 'up' && idx > 0) {
            const tmp = scene.nodes[idx - 1];
            scene.nodes[idx - 1] = scene.nodes[idx];
            scene.nodes[idx] = tmp;
          } else if (act === 'down' && idx < scene.nodes.length - 1) {
            const tmp = scene.nodes[idx + 1];
            scene.nodes[idx + 1] = scene.nodes[idx];
            scene.nodes[idx] = tmp;
          } else if (act === 'dup') {
            const clone = JSON.parse(JSON.stringify(node));
            clone.id = 'sdf_' + Math.random().toString(36).substring(2, 8);
            clone.name = node.name + ' (Copia)';
            clone.position.x = Number((Number(clone.position.x) + 1.2).toFixed(2));
            scene.nodes.splice(idx + 1, 0, clone);
            selectNode(clone.id);
          } else if (act === 'del') {
            scene.nodes.splice(idx, 1);
            if (selectedNodeId === node.id) {
              selectedNodeId = scene.nodes[scene.nodes.length - 1]?.id || null;
            }
          }
          renderLeftPanel();
          App.renderInspector();
          recompileSceneShader();
          return;
        }

        selectNode(node.id);
        renderLeftPanel();
        App.renderInspector();
      });

      list.appendChild(item);
    });

    container.appendChild(list);
    container.appendChild(App.buildMeshListSection());
  }

  function renderCatalogTab(container) {
    const search = document.createElement('input');
    search.type = 'text';
    search.className = 'search-input';
    search.placeholder = '🔍 Buscar primitiva IQ (ej: torus, cone, deathStar, boxFrame...)';
    container.appendChild(search);

    const listWrap = document.createElement('div');
    container.appendChild(listWrap);

    function populate(filterText = '') {
      listWrap.innerHTML = '';
      const q = filterText.trim().toLowerCase();

      // Mallas importadas: sdMesh como una primitiva más (una entrada por malla)
      const meshes = MeshStore.list().filter(m =>
        !q || m.name.toLowerCase().includes(q) || 'sdmesh malla mesh'.includes(q));
      if (meshes.length || !q) {
        const title = document.createElement('div');
        title.className = 'cat-title';
        title.textContent = `📦 Mallas importadas (${meshes.length})`;
        listWrap.appendChild(title);
        const grid = document.createElement('div');
        grid.className = 'prim-grid';
        meshes.forEach(mesh => {
          const btn = document.createElement('button');
          btn.className = 'prim-btn';
          const sdfState = mesh.sdf.status === 'ready' ? '' : mesh.sdf.status === 'error' ? ' · error' : ' · generando…';
          btn.innerHTML = `<span>${escapeHtml(mesh.name)}</span><span class="prim-btn-sub">sdMesh()${sdfState}</span>`;
          btn.title = `${mesh.name} — ${mesh.format.toUpperCase()}, ${formatCount(mesh.triangleCount)} triángulos`;
          btn.addEventListener('click', () => App.addMeshNodeToScene(mesh));
          grid.appendChild(btn);
        });
        const btnImport = document.createElement('button');
        btnImport.className = 'prim-btn';
        btnImport.innerHTML = '<span>⬆ Importar…</span><span class="prim-btn-sub">GLB · OBJ · STL</span>';
        btnImport.title = 'Importar una malla (también podés arrastrarla al viewport)';
        btnImport.addEventListener('click', () => document.getElementById('meshFileInput').click());
        grid.appendChild(btnImport);
        listWrap.appendChild(grid);
      }

      CATEGORIES.forEach(cat => {
        const matching = Object.values(PRIMITIVES).filter(p =>
          p.category === cat.id &&
          (!q || p.name.toLowerCase().includes(q) || p.funcName.toLowerCase().includes(q) || p.iqName.toLowerCase().includes(q))
        );
        if (matching.length === 0) return;

        const title = document.createElement('div');
        title.className = 'cat-title';
        title.textContent = `${cat.icon} ${cat.name} (${matching.length})`;
        listWrap.appendChild(title);

        const grid = document.createElement('div');
        grid.className = 'prim-grid';

        matching.forEach(prim => {
          const btn = document.createElement('button');
          btn.className = 'prim-btn';
          btn.innerHTML = `
            <span>${prim.name.split(' (')[0]}</span>
            <span class="prim-btn-sub">${prim.funcName}()</span>
          `;
          btn.title = `${prim.name} — ${prim.iqName}`;
          btn.addEventListener('click', () => {
            const palette = ['#00f5d4', '#ff2a6d', '#ffbe0b', '#4cc9f0', '#c77dff', '#22ee66', '#ff7b00'];
            const randomCol = palette[scene.nodes.length % palette.length];
            const newNode = createNode(prim.id, {
              name: `${prim.name.split(' (')[0]} ${scene.nodes.length + 1}`,
              operation: 'smoothUnion',
              smoothK: 0.25,
              colorConfig: { mode: 'solid', color1: randomCol, color2: '#ffffff', blendStyle: 'auto' }
            });
            scene.nodes.push(newNode);
            selectNode(newNode.id);
            switchLeftTab('hierarchy');
            App.renderInspector();
            recompileSceneShader();
          });
          grid.appendChild(btn);
        });

        listWrap.appendChild(grid);
      });
    }

    search.addEventListener('input', (e) => populate(e.target.value));
    populate('');
  }

  function renderGlobalsTab(container) {
    const g = scene.globals;
    const gd = g.globalDomain;

    // 1. Raymarching Quality Section
    container.appendChild(buildSection('Raymarching & Precisión', [
      buildSliderRow('Detalle (det)', g.det, 0.0001, 0.02, 0.0001, v => { g.det = v; recompileSceneShader(); }),
      buildSliderRow('Dist. Máx', g.maxdist, 10, 300, 5, v => { g.maxdist = v; recompileSceneShader(); }),
      buildSliderRow('Pasos (maxsteps)', g.maxsteps, 20, 250, 5, v => { g.maxsteps = Math.round(v); recompileSceneShader(); }),
      buildSliderRow('Factor Paso (d*)', g.stepFactor, 0.1, 1.0, 0.05, v => { g.stepFactor = v; recompileSceneShader(); })
    ]));

    // 2. Camera Section
    container.appendChild(buildSection('Cámara 3D (from / dir)', [
      buildVec3Row('Posición (from)', g.camera.pos, 0.2, () => recompileSceneShader()),
      buildSliderRow('Yaw (Giro XZ)', g.camera.yaw, -3.14, 3.14, 0.02, v => { g.camera.yaw = v; recompileSceneShader(); }),
      buildSliderRow('Pitch (Giro YZ)', g.camera.pitch, -1.5, 1.5, 0.02, v => { g.camera.pitch = v; recompileSceneShader(); }),
      buildSliderRow('FOV / Zoom', g.camera.fov, 0.3, 2.5, 0.05, v => { g.camera.fov = v; recompileSceneShader(); })
    ]));

    // 3. Global Domain Subdivision
    container.appendChild(buildSection('Dominio Maestro Global', [
      buildCheckboxRow('Rotar Dominio con time', gd.rotateWithTime, v => { gd.rotateWithTime = v; renderLeftPanel(); recompileSceneShader(); }),
      ...(gd.rotateWithTime ? [
        buildSliderRow('Vel. XZ (time*)', gd.rotSpeedXZ, -2.0, 2.0, 0.05, v => { gd.rotSpeedXZ = v; recompileSceneShader(); }),
        buildSliderRow('Vel. XY (time*)', gd.rotSpeedXY, -2.0, 2.0, 0.05, v => { gd.rotSpeedXY = v; recompileSceneShader(); })
      ] : []),
      buildCheckboxRow('Simetría Global X (abs(p.x))', gd.symX, v => { gd.symX = v; recompileSceneShader(); }),
      buildCheckboxRow('Simetría Global Y (abs(p.y))', gd.symY, v => { gd.symY = v; recompileSceneShader(); }),
      buildCheckboxRow('Simetría Global Z (abs(p.z))', gd.symZ, v => { gd.symZ = v; recompileSceneShader(); }),
      buildSelectRow('Repetición Global', gd.repMode, [
        { value: 'none', label: 'Ninguna' },
        { value: 'infinite', label: 'Infinita (mod global)' },
        { value: 'polar', label: 'Polar (opRepPolar XZ)' }
      ], v => { gd.repMode = v; renderLeftPanel(); recompileSceneShader(); }),
      ...(gd.repMode === 'infinite' ? [
        buildVec3Row('Celda (ms)', gd.ms, 0.5, () => recompileSceneShader())
      ] : []),
      ...(gd.repMode === 'polar' ? [
        buildSliderRow('Sectores Polares', gd.polarCount, 2, 24, 1, v => { gd.polarCount = v; recompileSceneShader(); })
      ] : [])
    ]));

    // 4. Lighting & Background
    container.appendChild(buildSection('Iluminación (shade) y Fondo', [
      buildVec3Row('Dirección Luz', g.lightDir, 0.1, () => recompileSceneShader()),
      // Blender muestra el color en sRGB; sin esto las sombras salen más duras y oscuras
      buildCheckboxRow('Salida sRGB (como Blender)', !!g.srgbOutput, v => { g.srgbOutput = v; recompileSceneShader(); }),
      buildSliderRow('Ambiente (amb)', g.ambient, 0.0, 0.6, 0.02, v => { g.ambient = v; recompileSceneShader(); }),
      buildSliderRow('Brillo Especular', g.specIntensity, 0.0, 2.0, 0.05, v => { g.specIntensity = v; recompileSceneShader(); }),
      buildSliderRow('Exponente Spec', g.specPower, 2.0, 128.0, 1.0, v => { g.specPower = v; recompileSceneShader(); }),
      buildColorRow('Color Fondo', g.bgColor, v => { g.bgColor = v; recompileSceneShader(); }),
      buildSelectRow('Estilo Fondo', g.bgStyle, [
        { value: 'solid', label: 'Color Sólido' },
        { value: 'gradient', label: 'Gradiente Estudio' },
        { value: 'scanlines', label: 'Scanlines (mod gl_FragCoord.y)' }
      ], v => { g.bgStyle = v; recompileSceneShader(); })
    ]));
  }

  // ==========================================================================
  // Right Panel Inspector (Selected SDF Node Properties)
  // ==========================================================================

  // Lo que usan los app-*.js
  App.register({ recompileSceneShader, renderLeftPanel, showToast, selectNode, selectMesh, switchLeftTab, getSelectedNode });

  window.addEventListener('DOMContentLoaded', init);

  return {
    getScene: () => scene,
    getShaderCode: () => currentShaderCode
  };
})();
