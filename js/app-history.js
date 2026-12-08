// ============================================================================
// Deshacer / rehacer y proyectos (.sdfproj). Parte de la interfaz (ver app-core.js).
// ============================================================================
(function () {
  const App = window.SDFAppCore;
  const S = App.state;
  const Renderer = window.SDFRenderer;
  const MeshStore = window.SDFMeshStore;
  const ProjectFile = window.SDFProjectFile;
  const { formatBytes } = window.SDFUI;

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
    const g = S.scene.globals;
    return JSON.stringify(S.scene, function (key, value) { return key === 'camera' && this === g ? undefined : value; });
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
    const camera = S.scene.globals.camera;
    historyIndex = index;
    S.scene = JSON.parse(history[index]);
    S.scene.globals.camera = camera;
    if (!S.scene.nodes.some(n => n.id === S.selectedNodeId)) S.selectedNodeId = S.scene.nodes[S.scene.nodes.length - 1]?.id || null;
    restoringHistory = true;
    try {
      App.renderLeftPanel();
      App.renderInspector();
      App.recompileSceneShader();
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

  // Lo llama recompileSceneShader en cada cambio (salvo mientras se restaura una foto)
  function noteSceneChanged() {
    if (restoringHistory) return;
    scheduleHistoryCommit();
    updateHistoryButtons();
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
      scene: S.scene,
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
    App.showToast(`Proyecto guardado (${formatBytes(json.length)}${n ? `, ${n} ${n === 1 ? 'malla' : 'mallas'}` : ''}).`, 'ok');
  }

  async function openProject(file) {
    let project;
    try {
      project = ProjectFile.decode(await file.text());
    } catch (err) {
      App.showToast(`No se pudo abrir "${file.name}": ${err.message}.`, 'error', 9000);
      return;
    }
    // Reemplaza todo: las mallas actuales se quitan y entran las del proyecto (con sus mismos ids,
    // así los nodos de la escena las encuentran). Cada una se vuelve a hornear.
    MeshStore.list().forEach(m => App.removeMesh(m.id));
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
    S.scene = project.scene;
    S.selectedMeshId = null;
    App.selectNode(S.scene.nodes[S.scene.nodes.length - 1]?.id || null);
    S.manualEditMode = false;
    const chk = document.getElementById('manualShaderToggle');
    if (chk) chk.checked = false;
    App.switchLeftTab('hierarchy');
    App.renderInspector();
    App.recompileSceneShader();
    resetHistory();
    const n = (project.meshes || []).length - failed.length;
    App.showToast(failed.length ? `Proyecto abierto, pero no se pudieron cargar: ${failed.join(', ')}.`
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

  App.register({ commitHistory, noteSceneChanged, undo, redo, saveProject, setupHistoryAndProject });
})();
