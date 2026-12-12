// ============================================================================
// Paneles: barra superior (presets, herramientas, exportaciones, atajos), pestañas y panel
// izquierdo (jerarquía, catálogo, globales) y el editor de código GLSL.
// Parte de la interfaz (ver app-core.js).
// ============================================================================

import { CATEGORIES, PRIMITIVES, createNode } from './sdf-library.js';
import { buildSection, buildSliderRow, buildVec3Row, buildSelectRow, buildCheckboxRow, buildColorRow, escapeHtml, formatCount } from './ui-rows.js';
import App from './app-core.js';
import Renderer from './renderer.js';
import Exporter from './exporter.js';
import MeshStore from './mesh-store.js';
import { recompileSceneShader, selectNode, showToast } from './app.js';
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
    window.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (document.querySelector('#exportMenu:popover-open')) return; // ahí Espacio y Enter eligen la opción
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
      if (e.key !== 'Escape' || !narrow.matches || !drawer || document.querySelector('#exportMenu:popover-open')) return;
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
  }

  export function switchLeftTab(tabName) {
    S.leftTab = tabName;
    document.querySelectorAll('.panel-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.tab === tabName);
    });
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
    container.innerHTML = '';

    if (S.leftTab === 'hierarchy') {
      renderHierarchyTab(container);
    } else if (S.leftTab === 'catalog') {
      renderCatalogTab(container);
    } else if (S.leftTab === 'globals') {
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
      S.scene.nodes = [n];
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

    S.scene.nodes.forEach((node, idx) => {
      const item = document.createElement('div');
      item.className = `node-item ${node.id === S.selectedNodeId ? 'selected' : ''} ${!node.enabled ? 'disabled' : ''}`;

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
            const tmp = S.scene.nodes[idx - 1];
            S.scene.nodes[idx - 1] = S.scene.nodes[idx];
            S.scene.nodes[idx] = tmp;
          } else if (act === 'down' && idx < S.scene.nodes.length - 1) {
            const tmp = S.scene.nodes[idx + 1];
            S.scene.nodes[idx + 1] = S.scene.nodes[idx];
            S.scene.nodes[idx] = tmp;
          } else if (act === 'dup') {
            const clone = JSON.parse(JSON.stringify(node));
            clone.id = 'sdf_' + Math.random().toString(36).substring(2, 8);
            clone.name = node.name + ' (Copia)';
            clone.position.x = Number((Number(clone.position.x) + 1.2).toFixed(2));
            S.scene.nodes.splice(idx + 1, 0, clone);
            selectNode(clone.id);
          } else if (act === 'del') {
            S.scene.nodes.splice(idx, 1);
            if (S.selectedNodeId === node.id) {
              S.selectedNodeId = S.scene.nodes[S.scene.nodes.length - 1]?.id || null;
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

  function renderCatalogTab(container) {
    const search = document.createElement('input');
    search.type = 'text';
    search.className = 'search-input';
    search.placeholder = '🔍 Buscar primitiva IQ (ej: torus, cone, deathStar, boxFrame...)';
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
            const randomCol = palette[S.scene.nodes.length % palette.length];
            const newNode = createNode(prim.id, {
              name: `${prim.name.split(' (')[0]} ${S.scene.nodes.length + 1}`,
              operation: 'smoothUnion',
              smoothK: 0.25,
              colorConfig: { mode: 'solid', color1: randomCol, color2: '#ffffff', blendStyle: 'auto' }
            });
            S.scene.nodes.push(newNode);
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
    const g = S.scene.globals;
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


