// ============================================================================
// Paneles: barra superior (presets, herramientas, exportaciones, atajos), pestañas y panel
// izquierdo (jerarquía, catálogo, globales) y el editor de código GLSL.
// Parte de la interfaz (ver app-core.js).
// ============================================================================

import { CATEGORIES, PRIMITIVES, createNode } from './sdf-library.js';
import { redrawPanel, focusListItem, onListArrows, buildSection, buildSliderRow, buildVec3Row, buildSelectRow, buildCheckboxRow, buildColorRow, escapeHtml, formatCount } from './ui-rows.js';
import App from './app-core.js';
import Renderer from './renderer.js';
import Exporter from './exporter.js';
import MeshStore from './mesh-store.js';
import { recompileSceneShader, selectNode, showToast } from './app.js';
import { renderThumbnails } from './thumbnails.js';
import { renderInspector } from './app-inspector.js';
import { addMeshNodeToScene, exportFullGLSL, setFullGLSLTarget } from './app-meshes.js';
import { redo, saveProject, undo } from './app-history.js';
import { buildMeshListSection } from './app-mesh-inspector.js';
import { getPresets } from './shader-generator.js';

  const S = App.state;
  const presets = getPresets();

  export function setupTopbar() {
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
          S.scene = JSON.parse(JSON.stringify(presets[key]));
          selectNode(S.scene.nodes[S.scene.nodes.length - 1]?.id || null);
          S.manualEditMode = false;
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
      const activeId = mode === 'translate' ? 'btnToolMove' : (mode === 'rotate' ? 'btnToolRotate' : 'btnToolScale');
      ['btnToolMove', 'btnToolRotate', 'btnToolScale'].forEach(id => {
        const b = document.getElementById(id);
        b?.classList.toggle('active', id === activeId);
        b?.setAttribute('aria-pressed', String(id === activeId));
      });
    };

    document.getElementById('btnToolMove')?.addEventListener('click', () => setTool('translate'));
    document.getElementById('btnToolRotate')?.addEventListener('click', () => setTool('rotate'));
    document.getElementById('btnToolScale')?.addEventListener('click', () => setTool('scale'));

    document.getElementById('btnToggleGizmo')?.addEventListener('click', (e) => {
      const next = !Renderer.getShowGizmo();
      Renderer.setShowGizmo(next);
      e.currentTarget.classList.toggle('active', next);
      e.currentTarget.setAttribute('aria-pressed', String(next));
    });

    // Play / Pause & Reset time
    const btnPlay = document.getElementById('btnPlayPause');
    btnPlay?.addEventListener('click', () => {
      const next = !Renderer.isPlaying();
      Renderer.setPlaying(next);
      btnPlay.querySelector('use').setAttribute('href', next ? '#i-pause' : '#i-play');
      btnPlay.setAttribute('aria-label', next ? 'Pausar' : 'Reanudar');
    });

    document.getElementById('btnResetTime')?.addEventListener('click', () => {
      Renderer.resetTime();
    });

    // Reset camera to base template (0, 0, -10)
    document.getElementById('btnResetCam')?.addEventListener('click', () => {
      S.scene.globals.camera = { pos: { x: 0.0, y: 0.0, z: -10.0 }, yaw: 0.0, pitch: 0.0, fov: 1.0 };
      S.orbitTarget = { x: 0, y: 0, z: 0 };
      if (S.leftTab === 'globals') renderLeftPanel();
      recompileSceneShader();
    });

    // Resolution scale selector
    document.getElementById('resScaleSelect')?.addEventListener('change', (e) => {
      Renderer.setResScale(parseFloat(e.target.value) || 1.0);
    });

    // Menú Exportar: se cierra al elegir una opción (cambiar la versión no lo cierra)
    const exportMenu = document.getElementById('exportMenu');
    exportMenu?.addEventListener('click', (e) => {
      if (e.target.closest('.export-item') && exportMenu.matches(':popover-open')) exportMenu.hidePopover();
    });

    document.getElementById('btnCopyShader')?.addEventListener('click', () => {
      navigator.clipboard.writeText(S.currentShaderCode).then(
        () => showToast('Código GLSL copiado al portapapeles.', 'ok'),
        () => showToast('El navegador no permitió copiar. Abrí el panel Código y copialo desde ahí.', 'error', 7000)
      );
    });

    // GLSL completo: mallas como triángulos exactos (o red neuronal) dentro del código, sin texturas,
    // en GLSL ES 1.00 o para Shadertoy (GLSL ES 3.00); la elección queda guardada en este navegador
    document.getElementById('btnExportFullGLSL')?.addEventListener('click', exportFullGLSL);
    const selTarget = document.getElementById('selFullGLSLTarget');
    if (selTarget) {
      selTarget.value = S.fullGLSLTarget;
      selTarget.addEventListener('change', () => {
        setFullGLSLTarget(selTarget.value); // valida y lo recuerda (app-meshes.js)
        renderInspector();
      });
    }

    // OUTPUT (.HTML) Export Button
    document.getElementById('btnExportOutput')?.addEventListener('click', () => {
      // Embeber el SDF de cada malla cuyo sampler aparece en el shader (también sirve en Edición Manual).
      const ids = [...new Set([...S.currentShaderCode.matchAll(/uniform\s+(?:highp\s+)?sampler3D\s+uMeshSdf_(\w+)/g)].map(m => m[1]))];
      const textures = [];
      const missing = [];
      // Los datos exactos (uMeshData_<id>) solo si el shader los declara (vista exacta)
      const usesData = new Set([...S.currentShaderCode.matchAll(/uniform\s+(?:highp\s+)?sampler2D\s+uMeshData_(\w+)/g)].map(m => m[1]));
      // La textura de color (uMeshTex_<id>) solo si el shader la declara (malla con textura, vista exacta)
      const usesColors = new Set([...S.currentShaderCode.matchAll(/uniform\s+(?:highp\s+)?sampler2DArray\s+uMeshTex_(\w+)/g)].map(m => m[1]));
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
      Exporter.downloadStandaloneHTML(S.currentShaderCode, 'sdf-render-output.html', textures);
      if (missing.length) {
        showToast(`Exportado, pero sin el SDF de: ${missing.join(', ')} (no está listo o se quitó la malla).`, 'warn', 7000);
      } else if (textures.length) {
        showToast(`Exportado con ${textures.length} malla(s) embebida(s).`, 'ok');
      }
    });

    // Keyboard shortcuts
    const helpDialog = document.getElementById('helpDialog');
    document.getElementById('btnHelp')?.addEventListener('click', () => helpDialog.showModal());
    helpDialog?.addEventListener('click', (e) => { if (e.target === helpDialog) helpDialog.close(); }); // clic afuera

    // ¿El foco lo puso el mouse? :focus-visible no alcanza: al redibujar un panel el foco se repone por
    // código, y Chrome lo cuenta como foco de teclado aunque venga de un clic.
    let focusByMouse = false;
    window.addEventListener('pointerdown', () => { focusByMouse = true; }, true);
    window.addEventListener('keydown', (e) => {
      if (/^(Tab|Enter|Home|End|Arrow.*)$/.test(e.key)) focusByMouse = false;
    }, true);

    window.addEventListener('keydown', (e) => {
      if (helpDialog?.open) return;
      const el = document.activeElement;
      const k = e.key.toLowerCase();
      // Donde se escribe, el campo se queda con sus teclas (y con su propio Ctrl+Z); un slider o una casilla no
      const typing = el?.tagName === 'TEXTAREA' || (el?.tagName === 'INPUT' && !['range', 'checkbox', 'color'].includes(el.type));
      if (e.ctrlKey || e.metaKey) {
        if (k === 's') { e.preventDefault(); saveProject(); }
        else if (k === 'o') { e.preventDefault(); document.getElementById('projectFileInput')?.click(); }
        else if (typing) return;
        else if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
        else if (k === 'y') { e.preventDefault(); redo(); }
        else if (k === 'd') { e.preventDefault(); shortcutOnNode(el, 'dup'); } // en Chrome abriría favoritos
        return;
      }
      if (typing || el?.tagName === 'SELECT') return; // en un select, las letras buscan la opción
      if (document.querySelector('[popover]:popover-open')) return; // ahí Espacio y Enter eligen la opción
      if (e.altKey) {
        const act = { ArrowUp: 'up', ArrowDown: 'down' }[e.key];
        if (act) { e.preventDefault(); shortcutOnNode(el, act); }
        return;
      }
      if (e.key === 'Delete') shortcutOnNode(el, 'del');
      if (k === 'g' || k === 'w') setTool('translate');
      if (k === 'r' || k === 'e') setTool('rotate');
      if (k === 's') setTool('scale');
      if (k === 'h') document.getElementById('btnToggleGizmo')?.click();
      if (e.key === '?') { e.preventDefault(); helpDialog?.showModal(); }
      if (e.code === 'Space') {
        // Con el foco puesto por teclado, Espacio activa ese control. Después de un clic con el mouse
        // sigue pausando, como siempre.
        if (el?.matches('input[type="checkbox"], input[type="color"]')) return;
        if (!focusByMouse && el?.matches('button, summary, a')) return;
        e.preventDefault();
        if (!e.repeat) btnPlay?.click();
      }
    });
  }

  // Paneles según el ancho. Desde 1024 px: escena e inspector fijos y el código plegable (abierto por
  // defecto desde 1600 px; si el usuario lo cambia, se recuerda en este navegador). Con menos de
  // 1024 px: los tres se abren de a uno sobre el visor. Las medidas de cada caso están en styles.css.
  const CODE_PANEL_KEY = 'sdf-code-panel'; // 'open' | 'closed'

  export function setupLayout() {
    const workspace = document.getElementById('workspace');
    const toggles = [...document.querySelectorAll('.topbar [data-panel]')];
    const wide = window.matchMedia('(min-width: 1600px)');
    const narrow = window.matchMedia('(max-width: 1023.98px)');
    let codeChoice = null;
    try { codeChoice = localStorage.getItem(CODE_PANEL_KEY); } catch (e) { /* sin almacenamiento */ }
    let drawer = null; // panel abierto con menos de 1024 px: 'left' | 'inspector' | 'code' | null

    const codeOpen = () => codeChoice ? codeChoice === 'open' : wide.matches;
    const isOpen = panel => narrow.matches ? drawer === panel : panel !== 'code' || codeOpen();

    function apply() {
      workspace.dataset.drawer = narrow.matches && drawer ? drawer : '';
      workspace.classList.toggle('code-open', isOpen('code'));
      toggles.forEach(b => {
        b.setAttribute('aria-expanded', String(isOpen(b.dataset.panel)));
        b.classList.toggle('active', isOpen(b.dataset.panel));
      });
    }

    toggles.forEach(b => b.addEventListener('click', () => {
      const panel = b.dataset.panel;
      if (narrow.matches) {
        drawer = drawer === panel ? null : panel;
      } else if (panel === 'code') {
        codeChoice = codeOpen() ? 'closed' : 'open';
        try { localStorage.setItem(CODE_PANEL_KEY, codeChoice); } catch (e) { /* solo esta sesión */ }
      }
      apply();
    }));
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !narrow.matches || !drawer || document.querySelector('[popover]:popover-open, dialog[open]')) return;
      const opener = toggles.find(b => b.dataset.panel === drawer);
      drawer = null;
      apply();
      opener?.focus();
    });
    wide.addEventListener('change', apply);
    narrow.addEventListener('change', apply);
    apply();
  }

  export function setupLeftTabs() {
    document.querySelectorAll('.panel-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        switchLeftTab(tab.dataset.tab);
      });
    });
    document.querySelector('.panel-tabs')?.addEventListener('keydown', (e) => {
      const tabs = [...e.currentTarget.children];
      const i = tabs.indexOf(e.target), n = tabs.length;
      const to = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[e.key];
      if (i < 0 || to === undefined) return;
      e.preventDefault();
      switchLeftTab(tabs[to].dataset.tab);
      tabs[to].focus();
    });
  }

  export function switchLeftTab(tabName) {
    S.leftTab = tabName;
    document.querySelectorAll('.panel-tab').forEach(t => {
      const on = t.dataset.tab === tabName;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1; // Tab entra a la pestaña activa; las flechas recorren las demás
      if (on) document.getElementById('leftPanelBody')?.setAttribute('aria-labelledby', t.id);
    });
    catalogQuery = '';
    renderLeftPanel();
  }

  export function setupShaderEditorEvents() {
    const toggle = document.getElementById('manualShaderToggle');
    const area = document.getElementById('shaderCodeArea');

    toggle?.addEventListener('change', (e) => {
      S.manualEditMode = e.target.checked;
      if (!S.manualEditMode) {
        recompileSceneShader(true);
      }
    });

    area?.addEventListener('input', () => {
      if (!S.manualEditMode) {
        S.manualEditMode = true;
        if (toggle) toggle.checked = true;
      }
      recompileSceneShader(false);
    });
  }

  // ==========================================================================
  // Left Panel Rendering (Hierarchy / IQ Primitives Catalog / Global Settings)
  // ==========================================================================
  export function renderLeftPanel() {
    const container = document.getElementById('leftPanelBody');
    if (!container) return;
    redrawPanel(container, S.leftTab, () => {
      if (S.leftTab === 'hierarchy') {
        renderHierarchyTab(container);
      } else if (S.leftTab === 'catalog') {
        renderCatalogTab(container);
      } else if (S.leftTab === 'globals') {
        renderGlobalsTab(container);
      }
    }, '.node-item.selected .node-info');
  }

  const selectedNodeIndex = () => S.selectedMeshId ? -1 : S.scene.nodes.findIndex(n => n.id === S.selectedNodeId);

  // Cambia la lista de formas (act: toggle | up | down | dup | del) y redibuja
  function applyNodeAction(act, idx) {
    const nodes = S.scene.nodes;
    const node = nodes[idx];
    if (!node) return;
    if (act === 'toggle') {
      node.enabled = !node.enabled;
    } else if (act === 'up' && idx > 0) {
      [nodes[idx - 1], nodes[idx]] = [nodes[idx], nodes[idx - 1]];
    } else if (act === 'down' && idx < nodes.length - 1) {
      [nodes[idx + 1], nodes[idx]] = [nodes[idx], nodes[idx + 1]];
    } else if (act === 'dup') {
      const clone = JSON.parse(JSON.stringify(node));
      clone.id = 'sdf_' + Math.random().toString(36).substring(2, 8);
      clone.name = node.name + ' (Copia)';
      clone.position.x = Number((Number(clone.position.x) + 1.2).toFixed(2));
      nodes.splice(idx + 1, 0, clone);
      selectNode(clone.id);
    } else if (act === 'del') {
      nodes.splice(idx, 1);
      // Queda elegida la que ocupó su lugar (o la anterior, si era la última)
      if (S.selectedNodeId === node.id) S.selectedNodeId = (nodes[idx] || nodes[idx - 1])?.id || null;
    } else return;
    renderLeftPanel();
    renderInspector();
    recompileSceneShader();
  }

  // Atajos sobre la forma elegida: solo con el foco en su lista, o sin foco en ningún control (el visor)
  function shortcutOnNode(el, act) {
    const inList = !!el?.closest('.scene-list');
    if (!inList && el && el !== document.body) return;
    const idx = selectedNodeIndex();
    if (idx < 0) return;
    applyNodeAction(act, idx);
    if (inList) focusListItem(S.selectedNodeId);
  }

  function renderHierarchyTab(container) {
    const topActions = document.createElement('div');
    topActions.style.display = 'flex';
    topActions.style.gap = '6px';
    topActions.style.marginBottom = '10px';

    const btnAdd = document.createElement('button');
    btnAdd.className = 'btn btn-primary';
    btnAdd.style.flex = '1';
    btnAdd.textContent = 'Agregar forma';
    btnAdd.addEventListener('click', () => {
      switchLeftTab('catalog');
      document.querySelector('.search-input')?.focus();
    });

    const btnClear = document.createElement('button');
    btnClear.className = 'btn';
    btnClear.title = 'Vaciar la escena y dejar una esfera';
    btnClear.textContent = 'Limpiar';
    btnClear.addEventListener('click', () => {
      const n = createNode('sphere', { name: 'Esfera Base' });
      S.scene.nodes = [n];
      selectNode(n.id);
      renderLeftPanel();
      renderInspector();
      recompileSceneShader();
    });

    topActions.appendChild(btnAdd);
    topActions.appendChild(btnClear);
    container.appendChild(topActions);

    const icon = id => `<svg class="icon" aria-hidden="true"><use href="#i-${id}"/></svg>`;
    const opLabels = {
      union: 'Unión',
      smoothUnion: 'Unión suave',
      subtraction: 'Resta',
      smoothSubtraction: 'Resta suave',
      intersection: 'Intersección',
      smoothIntersection: 'Intersección suave',
      xor: 'Exclusión'
    };
    const repLabels = { infinite: 'repetida', finite: 'repetida', polar: 'radial' };

    // Acciones sobre la forma seleccionada: una sola barra, así el nombre usa todo el ancho de su fila
    const selIdx = selectedNodeIndex();
    const last = S.scene.nodes.length - 1;
    const head = document.createElement('div');
    head.className = 'list-head';
    head.innerHTML = `<span class="list-title">En la escena (${S.scene.nodes.length})</span>` + [
      ['up', 'Subir', selIdx > 0, 'Alt+↑'],
      ['down', 'Bajar', selIdx >= 0 && selIdx < last, 'Alt+↓'],
      ['dup', 'Duplicar', selIdx >= 0, 'Ctrl+D'],
      ['del', 'Eliminar', selIdx >= 0, 'Supr']
    ].map(([act, label, on, keys]) =>
      `<button class="icon-btn" data-act="${act}" title="${label} (${keys})" aria-label="${label}" ${on ? '' : 'disabled'}>${icon(act === 'del' ? 'close' : act)}</button>`
    ).join('');
    head.addEventListener('click', e => {
      const btn = e.target.closest('[data-act]');
      if (btn) applyNodeAction(btn.dataset.act, selIdx);
    });
    container.appendChild(head);

    const list = document.createElement('div');
    list.className = 'node-list scene-list';
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', 'Formas de la escena');
    list.addEventListener('keydown', e => onListArrows(e, list));

    S.scene.nodes.forEach((node, idx) => {
      const item = document.createElement('div');
      item.className = `node-item ${idx === selIdx ? 'selected' : ''} ${!node.enabled ? 'disabled' : ''}`;
      item.dataset.item = node.id;
      item.setAttribute('role', 'listitem');
      const tabStop = idx === Math.max(selIdx, 0) ? 0 : -1; // Tab entra a una sola fila; las flechas recorren las demás

      const prim = PRIMITIVES[node.type] || PRIMITIVES.sphere;
      const meshMissing = node.type === 'mesh' && !MeshStore.get(node.meshId);
      const kind = node.type === 'mesh' ? 'malla' : prim.name;
      const opIcon = node.operation.replace(/^smooth/, '').toLowerCase();
      const rep = repLabels[node.domain?.repMode];
      const toggleLabel = node.enabled ? 'Ocultar' : 'Mostrar';

      item.innerHTML = `
        <button class="node-info" tabindex="${tabStop}" aria-pressed="${idx === selIdx}">
          <span class="node-swatch" style="background: ${escapeHtml(node.colorConfig?.color1 || '#ff3366')}"></span>
          <span class="node-text">
            <span class="node-name" title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</span>
            <span class="node-badges">
              ${idx === 0 ? '<span class="badge">Base</span>' : `${icon('op-' + opIcon)}<span class="badge">${opLabels[node.operation] || node.operation}</span>`}
              ${meshMissing ? '<span class="badge badge-error">malla faltante</span>' : `<span class="badge">${kind}</span>`}
              ${rep ? `<span class="badge">${rep}</span>` : ''}
            </span>
          </span>
        </button>
        <button class="icon-btn" data-act="toggle" tabindex="${tabStop}" title="${toggleLabel}" aria-label="${toggleLabel} ${escapeHtml(node.name)}">${icon(node.enabled ? 'eye' : 'eye-off')}</button>
      `;

      item.addEventListener('click', (e) => {
        if (e.target.closest('[data-act]')) {
          applyNodeAction('toggle', idx);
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

  // Miniaturas del catálogo: se dibujan una sola vez, al abrirlo por primera vez, y quedan en memoria
  const thumbs = new Map(); // id de la primitiva -> canvas
  let thumbsRunning = false;

  function startThumbnails() {
    // Las que fallaron se reintentan la próxima vez que se abre el catálogo
    const missing = Object.keys(PRIMITIVES).filter(id => !thumbs.has(id));
    if (thumbsRunning || !missing.length) return;
    thumbsRunning = true;
    renderThumbnails(missing, {
      onThumb(id, canvas) {
        thumbs.set(id, canvas);
        document.querySelector(`[data-thumb="${id}"]`)?.append(canvas);
      },
      // Sin miniatura el botón sigue funcionando, con el nombre solo
      onError: (id, msg) => console.warn(`[Catálogo] Sin miniatura de ${id}: ${msg}`),
    }).catch(err => console.warn('[Catálogo] Miniaturas:', err)).finally(() => { thumbsRunning = false; });
  }

  let catalogQuery = ''; // lo buscado sigue ahí si el panel se redibuja; se borra al cambiar de pestaña

  function renderCatalogTab(container) {
    const search = document.createElement('input');
    search.type = 'text';
    search.className = 'search-input';
    search.placeholder = 'Buscar forma';
    container.appendChild(search);

    const source = document.createElement('a');
    source.className = 'catalog-source';
    source.href = 'https://iquilezles.org/articles/distfunctions/';
    source.target = '_blank';
    source.rel = 'noopener';
    source.textContent = 'Referencia: iquilezles.org/articles/distfunctions';
    container.appendChild(source);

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
        title.textContent = `Mallas importadas (${meshes.length})`;
        listWrap.appendChild(title);
        const grid = document.createElement('div');
        grid.className = 'prim-grid';
        meshes.forEach(mesh => {
          const btn = document.createElement('button');
          btn.className = 'prim-btn';
          const sdfState = mesh.sdf.status === 'ready' ? '' : mesh.sdf.status === 'error' ? ' · error' : ' · generando…';
          btn.innerHTML = `<span>${escapeHtml(mesh.name)}</span><span class="prim-btn-sub">sdMesh${sdfState}</span>`;
          btn.title = `${mesh.name} — ${mesh.format.toUpperCase()}, ${formatCount(mesh.triangleCount)} triángulos`;
          btn.addEventListener('click', () => addMeshNodeToScene(mesh));
          grid.appendChild(btn);
        });
        const btnImport = document.createElement('button');
        btnImport.className = 'prim-btn';
        btnImport.innerHTML = '<span>Importar…</span><span class="prim-btn-sub">GLB · OBJ · STL</span>';
        btnImport.title = 'Importar una malla (también podés arrastrarla al visor)';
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
        title.textContent = `${cat.name} (${matching.length})`;
        listWrap.appendChild(title);

        const grid = document.createElement('div');
        grid.className = 'prim-grid';

        matching.forEach(prim => {
          const btn = document.createElement('button');
          btn.className = 'prim-btn';
          btn.classList.add('prim-card');
          btn.innerHTML = `<span class="prim-thumb" data-thumb="${prim.id}"></span><span>${prim.name}</span>`;
          if (thumbs.has(prim.id)) btn.firstChild.append(thumbs.get(prim.id));
          btn.title = `${prim.name}: ${prim.funcName}() · ${prim.iqName}`;
          btn.addEventListener('click', () => {
            const palette = ['#00f5d4', '#ff2a6d', '#ffbe0b', '#4cc9f0', '#c77dff', '#22ee66', '#ff7b00'];
            const randomCol = palette[S.scene.nodes.length % palette.length];
            const newNode = createNode(prim.id, {
              name: `${prim.name} ${S.scene.nodes.length + 1}`,
              operation: 'smoothUnion',
              smoothK: 0.25,
              colorConfig: { mode: 'solid', color1: randomCol, color2: '#ffffff', blendStyle: 'auto' }
            });
            S.scene.nodes.push(newNode);
            selectNode(newNode.id);
            switchLeftTab('hierarchy');
            focusListItem(newNode.id);
            renderInspector();
            recompileSceneShader();
          });
          grid.appendChild(btn);
        });

        listWrap.appendChild(grid);
      });
    }

    search.setAttribute('aria-label', 'Buscar forma');
    search.dataset.focus = 'buscar';
    search.value = catalogQuery;
    search.addEventListener('input', (e) => { catalogQuery = e.target.value; populate(catalogQuery); });
    populate(catalogQuery);
    startThumbnails();
  }

  function renderGlobalsTab(container) {
    const g = S.scene.globals;
    const gd = g.globalDomain;

    // 1. Raymarching Quality Section
    container.appendChild(buildSection('Precisión', [
      buildSliderRow('Detalle', g.det, 0.0001, 0.02, 0.0001, v => { g.det = v; recompileSceneShader(); }),
      buildSliderRow('Distancia máxima', g.maxdist, 10, 300, 5, v => { g.maxdist = v; recompileSceneShader(); }),
      buildSliderRow('Pasos', g.maxsteps, 20, 250, 5, v => { g.maxsteps = Math.round(v); recompileSceneShader(); }),
      buildSliderRow('Factor de paso', g.stepFactor, 0.1, 1.0, 0.05, v => { g.stepFactor = v; recompileSceneShader(); })
    ]));

    // 2. Camera Section
    container.appendChild(buildSection('Cámara', [
      buildVec3Row('Posición', g.camera.pos, 0.2, () => recompileSceneShader()),
      buildSliderRow('Giro horizontal', g.camera.yaw, -3.14, 3.14, 0.02, v => { g.camera.yaw = v; recompileSceneShader(); }),
      buildSliderRow('Giro vertical', g.camera.pitch, -1.5, 1.5, 0.02, v => { g.camera.pitch = v; recompileSceneShader(); }),
      buildSliderRow('Zoom', g.camera.fov, 0.3, 2.5, 0.05, v => { g.camera.fov = v; recompileSceneShader(); })
    ]));

    // 3. Global Domain Subdivision
    container.appendChild(buildSection('Espacio global', [
      buildCheckboxRow('Girar con el tiempo', gd.rotateWithTime, v => { gd.rotateWithTime = v; renderLeftPanel(); recompileSceneShader(); }),
      ...(gd.rotateWithTime ? [
        buildSliderRow('Velocidad XZ', gd.rotSpeedXZ, -2.0, 2.0, 0.05, v => { gd.rotSpeedXZ = v; recompileSceneShader(); }),
        buildSliderRow('Velocidad XY', gd.rotSpeedXY, -2.0, 2.0, 0.05, v => { gd.rotSpeedXY = v; recompileSceneShader(); })
      ] : []),
      buildCheckboxRow('Simetría en X', gd.symX, v => { gd.symX = v; recompileSceneShader(); }),
      buildCheckboxRow('Simetría en Y', gd.symY, v => { gd.symY = v; recompileSceneShader(); }),
      buildCheckboxRow('Simetría en Z', gd.symZ, v => { gd.symZ = v; recompileSceneShader(); }),
      buildSelectRow('Repetición', gd.repMode, [
        { value: 'none', label: 'Ninguna' },
        { value: 'infinite', label: 'Infinita' },
        { value: 'polar', label: 'Radial' }
      ], v => { gd.repMode = v; renderLeftPanel(); recompileSceneShader(); }),
      ...(gd.repMode === 'infinite' ? [
        buildVec3Row('Tamaño de celda', gd.ms, 0.5, () => recompileSceneShader())
      ] : []),
      ...(gd.repMode === 'polar' ? [
        buildSliderRow('Sectores', gd.polarCount, 2, 24, 1, v => { gd.polarCount = v; recompileSceneShader(); })
      ] : [])
    ]));

    // 4. Lighting & Background
    container.appendChild(buildSection('Luz y fondo', [
      buildVec3Row('Dirección de la luz', g.lightDir, 0.1, () => recompileSceneShader()),
      // Blender muestra el color en sRGB; sin esto las sombras salen más duras y oscuras
      buildCheckboxRow('Salida sRGB (como Blender)', !!g.srgbOutput, v => { g.srgbOutput = v; recompileSceneShader(); }),
      buildSliderRow('Luz ambiente', g.ambient, 0.0, 0.6, 0.02, v => { g.ambient = v; recompileSceneShader(); }),
      buildSliderRow('Brillo', g.specIntensity, 0.0, 2.0, 0.05, v => { g.specIntensity = v; recompileSceneShader(); }),
      buildSliderRow('Dureza del brillo', g.specPower, 2.0, 128.0, 1.0, v => { g.specPower = v; recompileSceneShader(); }),
      buildColorRow('Color de fondo', g.bgColor, v => { g.bgColor = v; recompileSceneShader(); }),
      buildSelectRow('Fondo', g.bgStyle, [
        { value: 'solid', label: 'Sólido' },
        { value: 'gradient', label: 'Degradado' },
        { value: 'scanlines', label: 'Líneas de barrido' }
      ], v => { g.bgStyle = v; recompileSceneShader(); })
    ]));
  }


