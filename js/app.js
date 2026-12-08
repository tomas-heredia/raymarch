// ============================================================================
// IQ-SDF SUPREME ENGINE — Main 3D Editor Application Controller
// ============================================================================

window.SDFApp = (function () {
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
    setupMeshImport();

    MeshStore.onChange(() => {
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

  // --------------------------------------------------------------------------
  // Deshacer / rehacer (Ctrl+Z, Ctrl+Shift+Z o Ctrl+Y). Toda mutación de la escena termina en
  // recompileSceneShader(): ahí se agenda una foto de la escena, que se toma cuando pasan
  // HISTORY_IDLE_MS sin cambios (arrastrar un slider o el gizmo queda como un solo paso). La cámara no
  // entra (deshacer no la mueve). Las mallas importadas tampoco: viven fuera de la escena (MeshStore).
  // --------------------------------------------------------------------------
  const HISTORY_MAX = 200;
  const HISTORY_IDLE_MS = 400;
  let history = [];
  let historyIndex = -1;
  let historyTimer = null;
  let restoringHistory = false;

  function sceneSnapshot() {
    const g = scene.globals;
    return JSON.stringify(scene, function (key, value) { return key === 'camera' && this === g ? undefined : value; });
  }

  function commitHistory() {
    clearTimeout(historyTimer);
    historyTimer = null;
    const s = sceneSnapshot();
    if (history[historyIndex] === s) return;
    history.splice(historyIndex + 1);
    history.push(s);
    if (history.length > HISTORY_MAX) history.shift();
    historyIndex = history.length - 1;
    updateHistoryButtons();
  }

  function scheduleHistoryCommit() {
    clearTimeout(historyTimer);
    historyTimer = setTimeout(commitHistory, HISTORY_IDLE_MS);
  }

  function resetHistory() {
    history = [];
    historyIndex = -1;
    commitHistory();
  }

  function restoreHistory(index) {
    const camera = scene.globals.camera;
    historyIndex = index;
    scene = JSON.parse(history[index]);
    scene.globals.camera = camera;
    if (!scene.nodes.some(n => n.id === selectedNodeId)) selectedNodeId = scene.nodes[scene.nodes.length - 1]?.id || null;
    restoringHistory = true;
    try {
      renderLeftPanel();
      renderInspector();
      recompileSceneShader();
    } finally {
      restoringHistory = false;
    }
    updateHistoryButtons();
  }

  function undo() {
    if (historyTimer) commitHistory(); // un cambio todavía sin foto: primero se guarda
    if (historyIndex > 0) restoreHistory(historyIndex - 1);
  }

  function redo() {
    if (historyTimer) commitHistory(); // un cambio nuevo descarta lo que se podía rehacer
    if (historyIndex < history.length - 1) restoreHistory(historyIndex + 1);
  }

  function updateHistoryButtons() {
    const u = document.getElementById('btnUndo'), r = document.getElementById('btnRedo');
    if (u) u.disabled = historyIndex <= 0 && !historyTimer;
    if (r) r.disabled = historyIndex >= history.length - 1;
  }

  // --------------------------------------------------------------------------
  // Proyecto (.sdfproj): la escena completa (cámara incluida) + las mallas importadas con sus datos
  // del archivo, sus ajustes y la red neuronal si está entrenada. El SDF no se guarda: se vuelve a
  // hornear al abrir (segundos). Los arrays tipados van en base64 ({ __typed, b64 }).
  // --------------------------------------------------------------------------
  function saveProject() {
    if (historyTimer) commitHistory();
    const project = {
      format: ProjectFile.FORMAT,
      version: ProjectFile.VERSION,
      scene,
      meshes: MeshStore.list().map(m => MeshStore.serialize(m.id))
    };
    const json = ProjectFile.encode(project);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'escena.sdfproj';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    const n = project.meshes.length;
    showToast(`Proyecto guardado (${formatBytes(json.length)}${n ? `, ${n} ${n === 1 ? 'malla' : 'mallas'}` : ''}).`, 'ok');
  }

  async function openProject(file) {
    let project;
    try {
      project = ProjectFile.decode(await file.text());
    } catch (err) {
      showToast(`No se pudo abrir "${file.name}": ${err.message}.`, 'error', 9000);
      return;
    }
    // Reemplaza todo: las mallas actuales se quitan y entran las del proyecto (con sus mismos ids,
    // así los nodos de la escena las encuentran). Cada una se vuelve a hornear.
    MeshStore.list().forEach(m => removeMesh(m.id));
    const failed = [];
    for (const entry of project.meshes || []) {
      try {
        if (!entry || !entry.data || !(entry.data.positions instanceof Float32Array)) throw new Error('sin triángulos');
        const mesh = MeshStore.add(entry.data, entry.saved);
        if (mesh.texture) Renderer.uploadMeshTexture(mesh.id, mesh.texture);
      } catch (err) {
        failed.push(`${entry && entry.data && entry.data.name || '?'} (${err.message})`);
      }
    }
    scene = project.scene;
    selectedMeshId = null;
    selectNode(scene.nodes[scene.nodes.length - 1]?.id || null);
    manualEditMode = false;
    const chk = document.getElementById('manualShaderToggle');
    if (chk) chk.checked = false;
    switchLeftTab('hierarchy');
    renderInspector();
    recompileSceneShader();
    resetHistory();
    const n = (project.meshes || []).length - failed.length;
    showToast(failed.length ? `Proyecto abierto, pero no se pudieron cargar: ${failed.join(', ')}.`
      : `Proyecto "${file.name}" abierto${n ? ` (${n} ${n === 1 ? 'malla' : 'mallas'}: se están horneando)` : ''}.`, failed.length ? 'warn' : 'ok', 6000);
  }

  function setupHistoryAndProject() {
    document.getElementById('btnUndo')?.addEventListener('click', undo);
    document.getElementById('btnRedo')?.addEventListener('click', redo);
    document.getElementById('btnSaveProject')?.addEventListener('click', saveProject);
    const input = document.getElementById('projectFileInput');
    document.getElementById('btnOpenProject')?.addEventListener('click', () => input?.click());
    input?.addEventListener('change', () => {
      if (input.files[0]) openProject(input.files[0]);
      input.value = '';
    });
    updateHistoryButtons();
  }

  function recompileSceneShader( updateTextarea = true ) {
    if (!restoringHistory) {
      scheduleHistoryCommit();
      updateHistoryButtons();
    }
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
          renderInspector();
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
    document.getElementById('btnExportFullGLSL')?.addEventListener('click', exportFullGLSL);
    const selTarget = document.getElementById('selFullGLSLTarget');
    if (selTarget) {
      selTarget.value = fullGLSLTarget;
      selTarget.addEventListener('change', () => {
        fullGLSLTarget = FullGLSL.FULL_GLSL_TARGETS[selTarget.value] ? selTarget.value : 'webgl1';
        try { localStorage.setItem(FULL_GLSL_TARGET_KEY, fullGLSLTarget); } catch (e) { /* sin almacenamiento: solo esta sesión */ }
        renderInspector();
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
        if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
        else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
        else if (k === 's') { e.preventDefault(); saveProject(); }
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
  const LARGE_MESH_TRIANGLES = 500000;
  let meshImportModulePromise = null;
  let toastTimer = null;

  function showToast(message, kind = 'info', ms = 4000) {
    const el = document.getElementById('viewportToast');
    if (!el) return;
    el.textContent = message;
    el.className = `viewport-toast visible ${kind}`;
    clearTimeout(toastTimer);
    if (ms > 0) toastTimer = setTimeout(() => el.classList.remove('visible'), ms);
  }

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

  function setupMeshImport() {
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
    const cam = scene.globals.camera;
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

    orbitTarget = { x: bbox.center.x, y: bbox.center.y, z: bbox.center.z };
    cam.pos.x = Number((orbitTarget.x - fx * dist).toFixed(4));
    cam.pos.y = Number((orbitTarget.y - fy * dist).toFixed(4));
    cam.pos.z = Number((orbitTarget.z - fz * dist).toFixed(4));

    // El raymarching corta en maxdist: tiene que llegar hasta el fondo de lo encuadrado
    const need = Math.ceil((dist + 2 * radius) / 10) * 10;
    if (!(Number(scene.globals.maxdist) >= need)) scene.globals.maxdist = need;

    if (leftTab === 'globals') renderLeftPanel();
    recompileSceneShader();
  }

  // Encuadra la malla como está en la escena (posición, tamaño y escala del nodo): el nodo seleccionado
  // si es de esta malla, si no el primero activo; sin nodos, el bounding box del archivo.
  function frameMesh(mesh) {
    const nodes = scene.nodes.filter(n => n.type === 'mesh' && n.meshId === mesh.id);
    const node = nodes.find(n => n.id === selectedNodeId) || nodes.find(n => n.enabled !== false) || nodes[0];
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
  function startSdfBake(meshId) {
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
  function startNeuralTraining(meshId) {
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

  function cancelNeuralTraining(meshId) {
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

  function removeMesh(meshId) {
    SDFBaker.cancel(meshId);
    SDFBaker.cancelTraining(meshId);
    Renderer.deleteMeshSdf(meshId);
    Renderer.deleteMeshTexture(meshId);
    MeshStore.remove(meshId); // onChange re-renderiza; los nodos que la usan quedan sin geometría
  }

  // Info de cada malla para el generador (espacio local = centrado en el centro del bbox).
  function getMeshShaderInfos() {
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
    const r = FullGLSL.buildFullGLSL(scene, getMeshShaderInfos(), { manualEditMode, target: fullGLSLTarget });
    if (r.error) { showToast(r.error, 'error', 9000); return null; }
    return r;
  }

  // Compila el "GLSL completo" en un contexto aparte como el del destino (WebGL1, o WebGL2 envuelto como
  // lo hace Shadertoy) y mide cuánto
  // tarda en ESTA máquina. Con KHR_parallel_shader_compile se espera sin bloquear la página; sin la
  // extensión, la página queda congelada mientras compila. El resultado queda en lastCompileMeasure.
  let lastCompileMeasure = null; // { ms, bytes, ok, error, at }
  let measuringCompile = false;
  async function measureFullGLSLCompile() {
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

  function exportFullGLSL() {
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
  function smallMeshDetWarning(size) {
    const det = Number(scene.globals.det) || 0.001;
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
  function buildBlenderExportGuide() {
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

  function addMeshNodeToScene(mesh) {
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
    scene.nodes.push(node);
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

  function sdfBadgeHtml(mesh) {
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

        renderInspector();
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
      renderInspector();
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
          renderInspector();
          recompileSceneShader();
          return;
        }

        selectNode(node.id);
        renderLeftPanel();
        renderInspector();
      });

      list.appendChild(item);
    });

    container.appendChild(list);
    container.appendChild(buildMeshListSection());
  }

  function buildMeshListSection() {
    const meshes = MeshStore.list();
    const wrap = document.createElement('div');
    wrap.className = 'mesh-section';

    const title = document.createElement('div');
    title.className = 'mesh-section-title';
    title.textContent = `Mallas importadas (${meshes.length})`;
    wrap.appendChild(title);
    wrap.appendChild(buildBlenderExportGuide());

    if (meshes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mesh-empty';
      empty.textContent = 'Arrastrá un GLB, OBJ o STL al viewport, o usá "⬆ Importar Malla".';
      wrap.appendChild(empty);
      return wrap;
    }

    const list = document.createElement('div');
    list.className = 'node-list';
    meshes.forEach(mesh => {
      const item = document.createElement('div');
      item.className = `node-item ${mesh.id === selectedMeshId ? 'selected' : ''}`;
      item.innerHTML = `
        <div class="node-info">
          <div class="node-swatch mesh-swatch"></div>
          <div class="node-text">
            <div class="node-name">${escapeHtml(mesh.name)}</div>
            <div class="node-badges">
              <span class="badge badge-mesh">${mesh.format.toUpperCase()}</span>
              <span class="badge">${formatCount(mesh.triangleCount)} tris</span>
              ${sdfBadgeHtml(mesh)}
            </div>
          </div>
        </div>
        <div class="node-actions">
          <button class="icon-btn" data-act="add" title="Agregar a la escena como forma (sdMesh)">➕</button>
          <button class="icon-btn" data-act="frame" title="Encuadrar cámara en el bounding box">🎯</button>
          <button class="icon-btn danger" data-act="del" title="Quitar malla">✕</button>
        </div>
      `;
      item.addEventListener('click', e => {
        const actBtn = e.target.closest('[data-act]');
        if (actBtn) {
          e.stopPropagation();
          if (actBtn.dataset.act === 'frame') frameMesh(mesh);
          if (actBtn.dataset.act === 'del') removeMesh(mesh.id);
          if (actBtn.dataset.act === 'add') addMeshNodeToScene(mesh);
          return;
        }
        selectMesh(mesh.id);
        renderLeftPanel();
        renderInspector();
      });
      list.appendChild(item);
    });
    wrap.appendChild(list);
    return wrap;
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
          btn.addEventListener('click', () => addMeshNodeToScene(mesh));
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
            renderInspector();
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
  function renderInspector() {
    const container = document.getElementById('inspectorBody');
    if (!container) return;
    container.innerHTML = '';

    const mesh = selectedMeshId && MeshStore.get(selectedMeshId);
    if (mesh) {
      renderMeshInspector(container, mesh);
      return;
    }

    const node = getSelectedNode();
    if (!node) {
      container.innerHTML = `<div style="padding:20px;color:var(--text-muted);text-align:center;">Seleccioná o agregá una forma SDF para editar sus parámetros, transformaciones y subdivisión de dominio.</div>`;
      return;
    }

    const isMeshNode = node.type === 'mesh';
    const prim = isMeshNode
      ? { id: 'mesh', name: 'Malla importada', funcName: 'sdMesh', params: [], sizeable: true }
      : (PRIMITIVES[node.type] || PRIMITIVES.sphere);

    // 1. Identity, Primitive Type & CSG Combination Operation
    const primOptions = Object.values(PRIMITIVES).map(p => ({
      value: p.id,
      label: `${p.name} [${p.funcName}]`
    }));
    // Un nodo malla se crea desde "Mallas importadas" (➕); acá solo puede pasar a ser una primitiva.
    if (isMeshNode) primOptions.unshift({ value: 'mesh', label: 'Malla importada [sdMesh]' });

    const csgRows = [
      buildTextRow('Nombre', node.name, v => {
        node.name = v;
        renderLeftPanel();
        recompileSceneShader();
      }),
      buildSelectRow('Geometría IQ', node.type, primOptions, v => {
        const newPrim = PRIMITIVES[v];
        if (!newPrim) return;
        node.type = v;
        delete node.meshId;
        node.params = {};
        newPrim.params.forEach(p => { node.params[p.id] = p.default; });
        renderLeftPanel();
        renderInspector();
        recompileSceneShader();
      }),
      buildSelectRow('Operación CSG', node.operation, [
        { value: 'union', label: 'Unión Exacta — min(d1, d2)' },
        { value: 'smoothUnion', label: 'Unión Suave — opSmoothUnion(a, b, k)' },
        { value: 'subtraction', label: 'Sustracción — max(-d1, d2)' },
        { value: 'smoothSubtraction', label: 'Sustracción Suave — opSmoothSubtraction' },
        { value: 'intersection', label: 'Intersección — max(d1, d2)' },
        { value: 'smoothIntersection', label: 'Intersección Suave — opSmoothIntersection' },
        { value: 'xor', label: 'XOR Exacto — opXor(a, b)' }
      ], v => {
        node.operation = v;
        renderLeftPanel();
        renderInspector();
        recompileSceneShader();
      })
    ];

    if (node.operation.startsWith('smooth')) {
      csgRows.push(
        buildSliderRow('Suavizado (k)', node.smoothK, 0.01, 5.0, 0.02, v => {
          node.smoothK = v;
          recompileSceneShader();
        })
      );
    }

    if (node.operation === 'subtraction' || node.operation === 'smoothSubtraction') {
      csgRows.push(
        buildCheckboxRow('Invertir Orden (opSmoothSubtraction(d, geo))', node.swapOrder, v => {
          node.swapOrder = v;
          recompileSceneShader();
        })
      );
    }

    container.appendChild(buildSection('1. Geometría & Operación Booleana', csgRows));

    // 2. Color & Material Blending
    const cc = node.colorConfig;
    const colorRows = [
      buildSelectRow('Modo de Color', cc.mode, [
        { value: 'solid', label: 'Color Sólido (vec3)' },
        { value: 'indexWave', label: 'Onda por Índice Espacial (sin(index + time))' },
        { value: 'normalGrad', label: 'Gradiente Vertical Local' },
        { value: 'distanceMix', label: 'Gradiente por Campo de Distancia' }
      ], v => {
        cc.mode = v;
        renderInspector();
        recompileSceneShader();
      }),
      buildColorRow('Color Principal (c1)', cc.color1, v => {
        cc.color1 = v;
        renderLeftPanel();
        recompileSceneShader();
      })
    ];

    if (cc.mode !== 'solid') {
      colorRows.push(
        buildColorRow('Color Secundario (c2)', cc.color2, v => {
          cc.color2 = v;
          recompileSceneShader();
        })
      );
    }

    if (cc.mode === 'indexWave') {
      colorRows.push(
        buildSelectRow('Eje de Índice', cc.waveIndexAxis, [
          { value: 'x', label: 'indexx (Eje X)' },
          { value: 'y', label: 'indexy (Eje Y)' },
          { value: 'z', label: 'indexz (Eje Z)' }
        ], v => { cc.waveIndexAxis = v; recompileSceneShader(); }),
        buildSliderRow('Frecuencia Índice', cc.waveFreq, 0.1, 10.0, 0.1, v => { cc.waveFreq = v; recompileSceneShader(); }),
        buildSliderRow('Velocidad time', cc.waveSpeed, -10.0, 10.0, 0.1, v => { cc.waveSpeed = v; recompileSceneShader(); })
      );
    }

    colorRows.push(
      buildSelectRow('Mezcla en objcol', cc.blendStyle, [
        { value: 'auto', label: 'Automática / Smooth Blend' },
        { value: 'rawDistanceMix', label: 'Mix Crudo (Tu Shader Base)' },
        { value: 'override', label: 'Sobrescribir objcol' }
      ], v => { cc.blendStyle = v; recompileSceneShader(); })
    );

    container.appendChild(buildSection('2. Color & Mezcla en objcol', colorRows));

    // 3. IQ Primitive Parameters (o, para un nodo malla, qué malla usa, su tamaño/escala y el estado de su SDF)
    let meshRows = null;
    if (isMeshNode) {
      const linked = MeshStore.get(node.meshId);
      const meshOptions = MeshStore.list().map(m => ({ value: m.id, label: `${m.name} (${m.format.toUpperCase()})` }));
      if (!linked) meshOptions.unshift({ value: node.meshId, label: '— malla faltante —' });
      const s = linked?.sdf;
      const status = !linked ? 'La malla se quitó: el nodo no aporta geometría.'
        : s.status === 'ready' ? `Listo: ${s.dims.join(' × ')} vóxeles (${(s.ms / 1000).toFixed(1)} s)`
        : s.status === 'error' ? `Error: ${s.error} — se usa su bounding box`
        : 'Generando… mientras tanto se usa su bounding box';
      meshRows = [
        buildSelectRow('Malla', node.meshId, meshOptions, v => {
          node.meshId = v;
          delete node.params.size; // el tamaño por defecto depende de la malla
          renderLeftPanel();
          renderInspector();
          recompileSceneShader();
        }),
        buildInfoRow('SDF', status)
      ];
      if (linked) {
        // Tamaño = lado mayor en unidades del mundo; sin valor guardado, el original de la malla.
        const origSize = Math.max(linked.bbox.size.x, linked.bbox.size.y, linked.bbox.size.z) || 1;
        const size = Number(node.params.size) > 0 ? Number(node.params.size) : origSize;
        const sizeStep = Math.pow(10, Math.floor(Math.log10(origSize)) - 2);
        meshRows.push(
          buildSliderRow('Tamaño (lado mayor)', Number(size.toPrecision(4)),
            sizeStep, Math.max(10, origSize * 4), sizeStep, v => {
              if (v > 0) { node.params.size = v; recompileSceneShader(); }
            })
        );
        const sizeActions = document.createElement('div');
        sizeActions.className = 'mesh-actions';
        [[`Original (${fmtLen(origSize)})`, null], ['Normalizar a 2', 2]].forEach(([label, value]) => {
          const b = document.createElement('button');
          b.className = 'btn';
          b.textContent = label;
          b.title = 'Cambia el tamaño y escala la posición por el mismo factor (como cambiar las unidades del archivo)';
          b.addEventListener('click', () => {
            const factor = (value === null ? origSize : value) / size;
            ['x', 'y', 'z'].forEach(a => { node.position[a] = Number((node.position[a] * factor).toPrecision(9)); });
            if (value === null) delete node.params.size; else node.params.size = value;
            renderInspector();
            recompileSceneShader();
          });
          sizeActions.appendChild(b);
        });
        meshRows.push(sizeActions);
        const detWarn = smallMeshDetWarning(size);
        if (detWarn) {
          const el = document.createElement('div');
          el.className = 'mesh-warning';
          el.textContent = `⚠ ${detWarn}`;
          meshRows.push(el);
        }
        ['x', 'y', 'z'].forEach(ax => {
          const key = 's' + ax;
          meshRows.push(buildSliderRow(`Escala ${ax.toUpperCase()}`, Number(node.params[key]) > 0 ? Number(node.params[key]) : 1,
            0.05, 4, 0.05, v => {
              if (v > 0) { node.params[key] = v; recompileSceneShader(); }
            }));
        });
        const btnOpen = document.createElement('button');
        btnOpen.className = 'btn';
        btnOpen.textContent = 'Ver malla (resolución, eje…)';
        btnOpen.addEventListener('click', () => { selectMesh(linked.id); renderLeftPanel(); renderInspector(); });
        meshRows.push(btnOpen);
      }
    }

    const paramRows = prim.params.map(pDef =>
      buildSliderRow(pDef.label, node.params[pDef.id], pDef.min, pDef.max, pDef.step, v => {
        node.params[pDef.id] = v;
        recompileSceneShader();
      })
    );

    if (prim.sizeable) {
      paramRows.push(
        buildCheckboxRow('Modular Tamaño con sin(index + time)', node.sizeModEnabled, v => {
          node.sizeModEnabled = v;
          renderInspector();
          recompileSceneShader();
        })
      );
      if (node.sizeModEnabled) {
        paramRows.push(
          buildSelectRow('Índice Fuente', node.sizeModAxis, [
            { value: 'x', label: 'indexx' },
            { value: 'y', label: 'indexy' },
            { value: 'z', label: 'indexz' }
          ], v => { node.sizeModAxis = v; recompileSceneShader(); }),
          buildSliderRow('Frec. Onda Tamaño', node.sizeModFreq, 0.5, 25.0, 0.5, v => { node.sizeModFreq = v; recompileSceneShader(); }),
          buildSliderRow('Vel. time Tamaño', node.sizeModSpeed, -10.0, 10.0, 0.2, v => { node.sizeModSpeed = v; recompileSceneShader(); }),
          buildSliderRow('Amplitud Tamaño', node.sizeModAmp, 0.0, 3.0, 0.05, v => { node.sizeModAmp = v; recompileSceneShader(); })
        );
      }
    }

    if (isMeshNode) {
      // Modulación de Tamaño solo tiene sentido si la malla existe (spsize reemplaza a 'Tamaño')
      container.appendChild(buildSection('3. Malla (sdMesh)', MeshStore.get(node.meshId) ? meshRows.concat(paramRows) : meshRows));
    } else {
      container.appendChild(buildSection(`3. Parámetros ${prim.funcName}()`, paramRows));
    }

    // 4. 3D Transform (Position, Rotation, Scale & Time Animation)
    container.appendChild(buildSection('4. Transformación 3D & Animación', [
      buildVec3Row('Posición (XYZ)', node.position, 0.1, () => recompileSceneShader()),
      buildVec3Row('Velocidad (time*)', node.linearVel, 0.2, () => recompileSceneShader()),
      buildVec3Row('Rotación (rad)', node.rot, 0.05, () => recompileSceneShader()),
      buildVec3Row('Giro (time*)', node.rotSpeed, 0.05, () => recompileSceneShader()),
      buildSliderRow('Escala Uniforme', node.scale, 0.1, 5.0, 0.05, v => {
        node.scale = v;
        recompileSceneShader();
      })
    ]));

    // 5. Domain Subdivision & Symmetry (IQ Domain Operations)
    const dom = node.domain;
    const domRows = [
      buildCheckboxRow('Simetría Eje X — p.x = abs(p.x)', dom.symX, v => { dom.symX = v; renderInspector(); recompileSceneShader(); }),
      buildCheckboxRow('Simetría Eje Y — p.y = abs(p.y)', dom.symY, v => { dom.symY = v; renderInspector(); recompileSceneShader(); }),
      buildCheckboxRow('Simetría Eje Z — p.z = abs(p.z)', dom.symZ, v => { dom.symZ = v; renderInspector(); recompileSceneShader(); })
    ];

    if (dom.symX || dom.symY || dom.symZ) {
      domRows.push(buildVec3Row('Offset Simetría', dom.symOffset, 0.1, () => recompileSceneShader()));
    }

    domRows.push(
      buildSelectRow('Subdivisión Dominio', dom.repMode, [
        { value: 'none', label: 'Sin Repetición' },
        { value: 'infinite', label: 'Repetición Infinita (mod + indexx/y/z)' },
        { value: 'finite', label: 'Repetición Finita (opRepLim)' },
        { value: 'polar', label: 'Repetición Polar / Radial (opRepPolar)' }
      ], v => {
        dom.repMode = v;
        renderLeftPanel();
        renderInspector();
        recompileSceneShader();
      })
    );

    if (dom.repMode === 'infinite') {
      domRows.push(
        buildVec3Row('Tamaño Celda (ms)', dom.ms, 0.5, () => recompileSceneShader()),
        buildCheckboxRow('Repetir en X (mod p.x)', dom.repAxes.x, v => { dom.repAxes.x = v; recompileSceneShader(); }),
        buildCheckboxRow('Repetir en Y (mod p.y)', dom.repAxes.y, v => { dom.repAxes.y = v; recompileSceneShader(); }),
        buildCheckboxRow('Repetir en Z (mod p.z)', dom.repAxes.z, v => { dom.repAxes.z = v; recompileSceneShader(); }),
        buildCheckboxRow('Desplazar por Onda de Índice (sin(index+time))', dom.indexWaveEnabled, v => {
          dom.indexWaveEnabled = v;
          renderInspector();
          recompileSceneShader();
        })
      );
      if (dom.indexWaveEnabled) {
        domRows.push(
          buildSelectRow('Eje Afectado', dom.indexWaveTargetAxis, [
            { value: 'x', label: 'p.x +=' },
            { value: 'y', label: 'p.y +=' },
            { value: 'z', label: 'p.z +=' }
          ], v => { dom.indexWaveTargetAxis = v; recompileSceneShader(); }),
          buildSelectRow('Índice Fuente', dom.indexWaveSourceAxis, [
            { value: 'x', label: 'indexx' },
            { value: 'y', label: 'indexy' },
            { value: 'z', label: 'indexz' }
          ], v => { dom.indexWaveSourceAxis = v; recompileSceneShader(); }),
          buildSliderRow('Frec. Índice', dom.indexWaveFreq, 0.1, 10.0, 0.1, v => { dom.indexWaveFreq = v; recompileSceneShader(); }),
          buildSliderRow('Amplitud Onda', dom.indexWaveAmp, 0.0, 5.0, 0.1, v => { dom.indexWaveAmp = v; recompileSceneShader(); })
        );
      }
    } else if (dom.repMode === 'finite') {
      domRows.push(
        buildVec3Row('Separación (s)', dom.limPeriod, 0.2, () => recompileSceneShader()),
        buildVec3Row('Límite - (limA)', dom.limMin, 1.0, () => recompileSceneShader()),
        buildVec3Row('Límite + (limB)', dom.limMax, 1.0, () => recompileSceneShader())
      );
    } else if (dom.repMode === 'polar') {
      domRows.push(
        buildSliderRow('Repeticiones (N)', dom.polarCount, 2, 32, 1, v => { dom.polarCount = Math.round(v); recompileSceneShader(); }),
        buildSelectRow('Plano Polar', dom.polarPlane, [
          { value: 'xz', label: 'Plano XZ (Alrededor de Y)' },
          { value: 'xy', label: 'Plano XY (Alrededor de Z)' },
          { value: 'yz', label: 'Plano YZ (Alrededor de X)' }
        ], v => { dom.polarPlane = v; recompileSceneShader(); }),
        buildSliderRow('Radio Offset', dom.polarRadiusOffset, 0.0, 10.0, 0.1, v => { dom.polarRadiusOffset = v; recompileSceneShader(); })
      );
    }

    container.appendChild(buildSection('5. Subdivisión de Dominio & Simetría IQ', domRows));

    // 6. IQ Alterations & Deformations (Elongate, Round, Onion, Twist, Bend, Displace)
    const mod = node.modifiers;
    const modRows = [
      // Elongate
      buildCheckboxRow('Elongación Exacta (opElongate)', mod.elongateEnabled, v => {
        mod.elongateEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.elongateEnabled ? [
        buildVec3Row('Elongar (h)', mod.elongate, 0.05, () => recompileSceneShader())
      ] : []),

      // Rounding
      buildCheckboxRow('Redondear Bordes (opRound: d - r)', mod.roundEnabled, v => {
        mod.roundEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.roundEnabled ? [
        buildSliderRow('Radio (r)', mod.roundRad, 0.0, 1.5, 0.02, v => { mod.roundRad = v; recompileSceneShader(); })
      ] : []),

      // Onion
      buildCheckboxRow('Ahuecar / Capas Cebolla (opOnion)', mod.onionEnabled, v => {
        mod.onionEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.onionEnabled ? [
        buildSliderRow('Grosor Capa', mod.onionThickness, 0.01, 1.0, 0.01, v => { mod.onionThickness = v; recompileSceneShader(); }),
        buildSliderRow('N° de Capas', mod.onionLayers, 1, 4, 1, v => { mod.onionLayers = Math.round(v); recompileSceneShader(); })
      ] : []),

      // Twist
      buildCheckboxRow('Torsión Espacial (opTwist)', mod.twistEnabled, v => {
        mod.twistEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.twistEnabled ? [
        buildSelectRow('Eje Torsión', mod.twistAxis, [
          { value: 'y', label: 'Eje Y (XZ gira con Y)' },
          { value: 'x', label: 'Eje X (YZ gira con X)' },
          { value: 'z', label: 'Eje Z (XY gira con Z)' }
        ], v => { mod.twistAxis = v; recompileSceneShader(); }),
        buildSliderRow('Fuerza Torsión (k)', mod.twistAmount, -5.0, 5.0, 0.05, v => { mod.twistAmount = v; recompileSceneShader(); })
      ] : []),

      // Bend
      buildCheckboxRow('Curvatura Espacial (opBend)', mod.bendEnabled, v => {
        mod.bendEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.bendEnabled ? [
        buildSelectRow('Eje Curvatura', mod.bendAxis, [
          { value: 'x', label: 'Curvar XY a lo largo de X' },
          { value: 'y', label: 'Curvar YZ a lo largo de Y' },
          { value: 'z', label: 'Curvar XZ a lo largo de Z' }
        ], v => { mod.bendAxis = v; recompileSceneShader(); }),
        buildSliderRow('Fuerza Curva (k)', mod.bendAmount, -3.0, 3.0, 0.05, v => { mod.bendAmount = v; recompileSceneShader(); })
      ] : []),

      // Displacement
      buildCheckboxRow('Desplazamiento Sinusoidal (opDisplace)', mod.displaceEnabled, v => {
        mod.displaceEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.displaceEnabled ? [
        buildSliderRow('Frecuencia (freq)', mod.displaceFreq, 0.5, 25.0, 0.5, v => { mod.displaceFreq = v; recompileSceneShader(); }),
        buildSliderRow('Amplitud (amp)', mod.displaceAmp, 0.0, 0.6, 0.01, v => { mod.displaceAmp = v; recompileSceneShader(); }),
        buildSliderRow('Velocidad time', mod.displaceSpeed, -8.0, 8.0, 0.2, v => { mod.displaceSpeed = v; recompileSceneShader(); })
      ] : [])
    ];

    container.appendChild(buildSection('6. Alteraciones y Deformaciones IQ', modRows));
  }

  // Inspector de una malla importada (solo lectura + orientación; todavía no se raymarchea)
  function renderMeshInspector(container, mesh) {
    const note = document.createElement('div');
    note.className = 'mesh-note';
    note.textContent = 'Su SDF se genera en segundo plano. Para verla en el render, agregala a la escena como forma (➕): se combina con el resto por CSG.';
    container.appendChild(note);

    const warnings = [...mesh.warnings];
    if (mesh.triangleCount > LARGE_MESH_TRIANGLES) {
      warnings.push(`Malla pesada (${formatCount(mesh.triangleCount)} triángulos): convertirla a SDF va a ser lento. Conviene decimarla en Blender.`);
    }
    const warnEls = warnings.map(w => {
      const el = document.createElement('div');
      el.className = 'mesh-warning';
      el.textContent = `⚠ ${w}`;
      return el;
    });

    container.appendChild(buildSection('1. Malla Importada', [
      buildTextRow('Nombre', mesh.name, v => { mesh.name = v; renderLeftPanel(); }),
      buildInfoRow('Formato', `${mesh.format.toUpperCase()} · ${formatBytes(mesh.fileSize)}`),
      buildInfoRow('Piezas', formatCount(mesh.meshCount)),
      buildInfoRow('Triángulos', formatCount(mesh.triangleCount)),
      ...warnEls
    ]));

    const b = mesh.bbox;
    container.appendChild(buildSection('2. Bounding Box (editor, Y arriba)', [
      buildInfoRow('Mínimo', fmtVec(b.min)),
      buildInfoRow('Máximo', fmtVec(b.max)),
      buildInfoRow('Tamaño', fmtVec(b.size)),
      buildInfoRow('Centro', fmtVec(b.center))
    ]));

    container.appendChild(buildSection('3. Orientación', [
      buildSelectRow('Eje arriba del archivo', mesh.upAxis, [
        { value: 'y', label: 'Y (sin conversión) — GLB / OBJ de Blender' },
        { value: 'z', label: 'Z → convertir a Y — STL de Blender' }
      ], v => MeshStore.setUpAxis(mesh.id, v)) // onChange regenera el SDF y re-renderiza
    ]));

    // 4. SDF exacto + grilla 3D (Web Worker + js/mesh-exact-data.js)
    const s = mesh.sdf;
    const sdfRows = [];
    if (s.status === 'ready') {
      const ex = s.exact;
      const exactGpu = s.exactGpu !== false;
      const viewOptions = [
        { value: 'exact', label: exactGpu ? 'Exacta (triángulos, BVH en GPU)' : 'Exacta (no entra en esta GPU: se ve la grilla)' },
        { value: 'grid', label: 'Solo grilla 3D (interpolada)' }
      ];
      if (mesh.neural.status === 'ready') viewOptions.push({ value: 'neural', label: 'Red neuronal (como se exporta)' });
      sdfRows.push(
        buildInfoRow('Estado', `Listo en ${(s.ms / 1000).toFixed(2)} s`),
        buildSelectRow('Ver en el editor', mesh.view, viewOptions, v => MeshStore.setView(mesh.id, v)),
        buildSelectRow('Sombreado', mesh.shading, [
          ...(mesh.normals ? [{ value: 'file', label: 'Del archivo (normales del modelador)' }] : []),
          { value: 'auto', label: 'Suave salvo aristas vivas (> 30°)' },
          { value: 'smooth', label: 'Suave (Shade Smooth)' },
          { value: 'flat', label: 'Plano (caras)' }
        ], v => MeshStore.setShading(mesh.id, v)),
        ...(mesh.colors ? [buildSelectRow('Color', mesh.colorMode, [
          { value: 'file', label: 'Del archivo (materiales / vértices)' },
          { value: 'node', label: 'Del nodo (Color Principal)' }
        ], v => MeshStore.setColorMode(mesh.id, v))] : []),
        ...(mesh.texture ? [
          buildInfoRow('Textura', `${mesh.texture.width} × ${mesh.texture.height}${mesh.texture.layers > 1 ? ` · ${mesh.texture.layers} capas` : ''}`),
          buildSelectRow('Textura en "⬇ GLSL completo"', String(mesh.textureExport), [
            { value: '0', label: 'No: colores muestreados en los vértices' },
            { value: '16', label: 'Reducida a 16 × 16 por capa (~+1 s de compilación por capa)' },
            { value: '32', label: 'Reducida a 32 × 32 por capa (~+4 s por capa)' },
            { value: '64', label: 'Reducida a 64 × 64 por capa (~+16 s por capa: probá antes con 32)' }
          ], v => MeshStore.setTextureExport(mesh.id, v))
        ] : []),
        buildInfoRow('Grilla', `${s.dims.join(' × ')} vóxeles`),
        buildInfoRow('Vóxel', fmtLen(s.voxel))
      );
      if (ex) {
        sdfRows.push(
          buildInfoRow('Exacta', `${formatCount(ex.triCount)} triángulos · BVH de ${formatCount(ex.nodeCount)} nodos`),
          buildInfoRow('Memoria GPU', formatBytes(s.dims[0] * s.dims[1] * s.dims[2] * 4 + (exactGpu ? ex.width * ex.height * 16 : 0)))
        );
        if (!exactGpu) {
          const warn = document.createElement('div');
          warn.className = 'mesh-warning';
          warn.textContent = `⚠ Los datos exactos (textura de ${ex.width} × ${ex.height}) superan lo que acepta esta GPU (${Renderer.getMaxTextureSize()} de lado, o no hubo memoria): el editor muestra la grilla 3D. Subí su resolución para más detalle.`;
          sdfRows.push(warn);
        }
        // Agujeros: con closeHoles el horneado los rellena (ex.holes); la opción solo aparece si hubo
        const H = ex.holes;
        if ((H && (H.filled || H.left)) || !mesh.closeHoles || ex.openEdges) {
          sdfRows.push(buildCheckboxRow('Cerrar agujeros (rellena los bordes abiertos; el archivo no cambia)', mesh.closeHoles,
            v => MeshStore.setCloseHoles(mesh.id, v)));
          if (H && H.filled) sdfRows.push(buildInfoRow('Agujeros cerrados', `${formatCount(H.filled)} con ${formatCount(H.triangles)} triángulos`));
        }
        // Piezas cerradas que se atraviesan: se tratan como unión (adentro de cualquiera = adentro)
        if (ex.pieceCount) sdfRows.push(buildInfoRow('Piezas que se cruzan', `${formatCount(ex.pieceCount)} de ${formatCount(ex.parts)} (se toman como unión)`));
        if (ex.openEdges || ex.nonManifoldEdges) {
          const warn = document.createElement('div');
          warn.className = 'mesh-warning';
          warn.textContent = ex.openEdges
            ? `⚠ La malla no es cerrada (${formatCount(ex.openEdges)} aristas abiertas, ${formatCount(ex.nonManifoldEdges)} no-manifold): el signo puede fallar cerca de los agujeros.${mesh.closeHoles ? '' : ' Activá "Cerrar agujeros".'}`
            : `⚠ ${formatCount(ex.nonManifoldEdges)} aristas no-manifold (compartidas por más de 2 caras): el signo puede fallar justo ahí.`;
          sdfRows.push(warn);
        }
      } else {
        sdfRows.push(buildInfoRow('Memoria GPU', formatBytes(s.dims[0] * s.dims[1] * s.dims[2] * 4)));
      }
    } else if (s.status === 'error') {
      const err = document.createElement('div');
      err.className = 'mesh-warning';
      err.textContent = `⚠ Error al generar: ${s.error}`;
      sdfRows.push(err);
    } else {
      const pct = Math.round((s.progress || 0) * 100);
      const bar = document.createElement('div');
      bar.className = 'progress-track';
      bar.innerHTML = `<div class="progress-fill" data-sdf-progress="${mesh.id}" style="width:${pct}%"></div>`;
      sdfRows.push(buildInfoRow('Estado', 'Generando en segundo plano…'), bar);
    }
    sdfRows.push(
      buildSelectRow('Resolución (eje mayor)', String(mesh.sdfResolution),
        MeshStore.SDF_RESOLUTIONS.map(r => ({ value: String(r), label: `${r} vóxeles` })),
        v => MeshStore.setSdfResolution(mesh.id, Number(v))) // onChange regenera
    );
    const btnRebake = document.createElement('button');
    btnRebake.className = 'btn';
    btnRebake.textContent = '↻ Regenerar SDF';
    btnRebake.addEventListener('click', () => MeshStore.setSdf(mesh.id, { status: 'idle', progress: 0 }));
    sdfRows.push(btnRebake);
    if (s.status === 'ready' && s.symmetric) {
      const S = s.symmetric.symmetry;
      const exact = S.maxErr <= SYMMETRY_EXACT_REL * S.size;
      const desc = S.n === 1 ? `espejo (eje ${S.axis.toUpperCase()})` : `${S.n} pliegues alrededor de ${S.axis.toUpperCase()}${S.mirror ? ' + espejo' : ''}`;
      const on = !!symmetryForExport(mesh);
      sdfRows.push(
        buildInfoRow('Simetría', `${desc} · ${formatCount(S.keptTriangles)} de ${formatCount(S.totalTriangles)} triángulos`),
        buildInfoRow('Error de la simetría', exact ? 'ninguno (malla simétrica)' : `máx. ${(100 * S.maxErr / S.size).toFixed(2)} % · medio ${(100 * S.meanErr / S.size).toFixed(3)} % del tamaño`),
        ...(mesh.colorMode === 'file' && S.colorErr !== null ? [buildInfoRow('Colores con simetría', S.colorErr <= SYMMETRY_COLOR_MAX ? 'iguales (simétricos)' : `distintos: hasta ${Math.round(S.colorErr * 255)}/255 por canal`)] : []),
        buildCheckboxRow('Usar simetría en "⬇ GLSL completo" (menos código)', on, v => MeshStore.setSymmetryExport(mesh.id, v ? 'on' : 'off'))
      );
      const sh = document.createElement('div');
      sh.className = 'mesh-hint';
      sh.textContent = exact
        ? 'La malla es simétrica: el GLSL guarda una sola cuña y pliega el espacio, con el mismo resultado.'
        : 'La malla es casi simétrica: con la simetría el GLSL guarda una sola cuña (mucho menos código), pero las partes que no se repiten exactas toman la forma de la cuña guardada.';
      sdfRows.push(sh);
    }
    if (s.status === 'ready' && s.instanced) {
      const S = s.instanced.instances;
      const blocked = mesh.shading === 'file' || mesh.colorMode === 'file';
      sdfRows.push(
        buildInfoRow('Piezas repetidas', `${S.list.length} copias de ${S.prototypes} piezas · ${formatCount(S.uniqueTriangles)} de ${formatCount(S.totalTriangles)} triángulos`),
        buildCheckboxRow('Usar copias en "⬇ GLSL completo" (cada pieza una sola vez)', mesh.instanceExport !== 'off', v => MeshStore.setInstanceExport(mesh.id, v ? 'auto' : 'off'))
      );
      const ih = document.createElement('div');
      ih.className = 'mesh-hint';
      ih.textContent = blocked
        ? 'Con sombreado o color "Del archivo" se exportan todos los triángulos (los datos del archivo pueden cambiar entre copias).'
        : `Las copias son rotaciones y traslaciones exactas de la misma pieza (desvío máx. ${(S.maxErr / S.size).toExponential(0)} del tamaño): mismo resultado con mucho menos código.`;
      sdfRows.push(ih);
    }
    // Cuánto tarda en compilar el "GLSL completo" (toda la escena) en esta máquina
    const btnMeasure = document.createElement('button');
    btnMeasure.className = 'btn';
    btnMeasure.disabled = measuringCompile;
    btnMeasure.textContent = measuringCompile ? '⏱ Compilando…' : '⏱ Medir compilación del GLSL completo';
    btnMeasure.title = `Compila el "⬇ GLSL completo" de la escena (${FullGLSL.FULL_GLSL_TARGETS[fullGLSLTarget].label}) como lo hace el destino, y mide cuánto tarda en esta máquina (no descarga nada)`;
    btnMeasure.addEventListener('click', measureFullGLSLCompile);
    sdfRows.push(btnMeasure);
    if (lastCompileMeasure) {
      const L = lastCompileMeasure;
      sdfRows.push(buildInfoRow('Última medición', L.ok ? `${(L.ms / 1000).toFixed(1)} s · ${formatBytes(L.bytes)} (toda la escena)` : `no compiló (${formatBytes(L.bytes)})`));
    }
    const hint = document.createElement('div');
    hint.className = 'mesh-hint';
    hint.textContent = 'Vista exacta: distancia exacta a los triángulos cerca de la superficie; la grilla solo acelera de lejos (su resolución no cambia la calidad). El signo supone una malla cerrada.';
    sdfRows.push(hint);
    container.appendChild(buildSection('4. SDF (exacto + grilla 3D)', sdfRows));

    // 5. Red neuronal (SIREN) para exportar a GLSL puro sin límite de triángulos
    const nn = mesh.neural;
    const nnRows = [];
    const nnIntro = document.createElement('div');
    nnIntro.className = 'mesh-hint';
    const clusterMesh = mesh.sdf.status === 'ready' ? mesh.sdf.cluster : null;
    const closedMesh = clusterMesh && !clusterMesh.openEdges && !clusterMesh.nonManifoldEdges;
    const exactMax = closedMesh ? FULL_GLSL_MAX_CLUSTER_TRIANGLES : FULL_GLSL_MAX_TRIANGLES;
    // Shadertoy: más de 2048 triángulos también va exacta si sus tablas entran en el tope de arrays
    const arrayCost = closedMesh && fullGLSLTarget === 'shadertoy' ? window.ShaderMesh.clusterArrayCost(clusterMesh) : Infinity;
    nnIntro.textContent = mesh.triangleCount > exactMax && arrayCost <= window.ShaderMesh.ARRAY_BUDGET
      ? `"⬇ GLSL completo" (Shadertoy) exporta esta malla con sus ${formatCount(mesh.triangleCount)} triángulos exactos: sus tablas ocupan ${formatCount(arrayCost)} de ${formatCount(window.ShaderMesh.ARRAY_BUDGET)} vec4. En GLSL ES 1.00 el máximo es ${formatCount(exactMax)}; más que eso va como red neuronal (aproximada).`
      : mesh.triangleCount > exactMax
      ? `Para "⬇ GLSL completo": con ${formatCount(mesh.triangleCount)} triángulos esta malla no entra exacta (máx. ${formatCount(exactMax)}), pero sí como red neuronal (aproximada).`
      : `"⬇ GLSL completo" exporta esta malla con sus triángulos exactos (entra en el máximo de ${formatCount(exactMax)}). La red solo hace falta para mallas más grandes: es aproximada.`;
    nnRows.push(nnIntro);
    nnRows.push(buildSelectRow('Calidad', mesh.neuralQuality,
      Object.entries(MeshStore.NEURAL_QUALITIES).map(([value, q]) => ({ value, label: q.label })),
      v => MeshStore.setNeuralQuality(mesh.id, v)));
    if (nn.status === 'training') {
      const pct = Math.round((nn.progress || 0) * 100);
      const bar = document.createElement('div');
      bar.className = 'progress-track';
      bar.innerHTML = `<div class="progress-fill" data-neural-progress="${mesh.id}" style="width:${pct}%"></div>`;
      const txt = buildInfoRow('Estado', '');
      txt.querySelector('.control-value').setAttribute('data-neural-progress-text', mesh.id);
      txt.querySelector('.control-value').textContent = `${nn.phase === 'sampling' ? 'Midiendo distancias' : 'Entrenando'}… ${pct}%`;
      const btnCancel = document.createElement('button');
      btnCancel.className = 'btn';
      btnCancel.textContent = 'Cancelar';
      btnCancel.addEventListener('click', () => cancelNeuralTraining(mesh.id));
      nnRows.push(txt, bar, btnCancel);
    } else {
      if (nn.status === 'ready') {
        const m = nn.metrics;
        nnRows.push(
          buildInfoRow('Red', `${nn.arch} · ${MeshStore.NEURAL_QUALITIES[nn.quality]?.label.split(' (')[0] || ''} · ${(nn.ms / 1000).toFixed(0)} s`),
          buildInfoRow('Error medio', `${fmtLen(m.meanErr)} (${(100 * m.meanErr / Math.max(mesh.bbox.size.x, mesh.bbox.size.y, mesh.bbox.size.z)).toFixed(2)} % del tamaño)`),
          buildInfoRow('Signo equivocado', `${m.signErrPct.toFixed(2)} % de los puntos`)
        );
        if (m.signErrPct > 1) {
          const warn = document.createElement('div');
          warn.className = 'mesh-warning';
          warn.textContent = '⚠ Bastantes errores de signo: probá una calidad más alta (o la malla no es cerrada).';
          nnRows.push(warn);
        }
        nnRows.push(buildSelectRow('Ver en el editor', mesh.view, [
          { value: 'exact', label: 'Exacta (triángulos, BVH en GPU)' },
          { value: 'grid', label: 'Solo grilla 3D (interpolada)' },
          { value: 'neural', label: 'Red neuronal (como se exporta)' }
        ], v => MeshStore.setView(mesh.id, v)));
      } else if (nn.status === 'error') {
        const err = document.createElement('div');
        err.className = 'mesh-warning';
        err.textContent = `⚠ Error al entrenar: ${nn.error}`;
        nnRows.push(err);
      }
      const q = MeshStore.NEURAL_QUALITIES[mesh.neuralQuality];
      const btnTrain = document.createElement('button');
      btnTrain.className = nn.status === 'ready' ? 'btn' : 'btn btn-primary';
      btnTrain.textContent = `${nn.status === 'ready' ? '↻ Reentrenar' : '🧠 Entrenar'} (${q.label.split(' (')[0]}, ~${Math.round(4 + q.iterations * q.width * q.width / 300000)} s)`;
      btnTrain.addEventListener('click', () => startNeuralTraining(mesh.id));
      nnRows.push(btnTrain);
    }
    container.appendChild(buildSection('5. Red neuronal (GLSL puro)', nnRows));

    const usedBy = scene.nodes.filter(n => n.type === 'mesh' && n.meshId === mesh.id).length;
    const btnAdd = document.createElement('button');
    btnAdd.className = 'btn btn-primary mesh-add-btn';
    btnAdd.textContent = usedBy ? `➕ Agregar otra vez a la escena (ya en ${usedBy})` : '➕ Agregar a la escena como forma';
    btnAdd.addEventListener('click', () => addMeshNodeToScene(mesh));
    container.appendChild(btnAdd);

    const actions = document.createElement('div');
    actions.className = 'mesh-actions';
    const btnFrame = document.createElement('button');
    btnFrame.className = 'btn btn-primary';
    btnFrame.textContent = '🎯 Encuadrar';
    btnFrame.title = 'Mover la cámara para ver todo el bounding box';
    btnFrame.addEventListener('click', () => frameMesh(mesh));
    const btnRemove = document.createElement('button');
    btnRemove.className = 'btn';
    btnRemove.textContent = 'Quitar malla';
    btnRemove.addEventListener('click', () => removeMesh(mesh.id));
    actions.appendChild(btnFrame);
    actions.appendChild(btnRemove);
    container.appendChild(actions);
  }

  // ==========================================================================
  // UI Control Builders
  window.addEventListener('DOMContentLoaded', init);

  return {
    getScene: () => scene,
    getShaderCode: () => currentShaderCode
  };
})();
