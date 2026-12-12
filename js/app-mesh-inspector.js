// ============================================================================
// Inspector de una malla importada y la lista "Mallas importadas" del panel izquierdo.
// Parte de la interfaz (ver app-core.js).
// ============================================================================

import { focusListItem, onListArrows, buildInfoRow, buildSection, buildTextRow, buildSelectRow, buildCheckboxRow, escapeHtml, formatCount, formatBytes, fmtLen, fmtVec } from './ui-rows.js';
import App from './app-core.js';
import Renderer from './renderer.js';
import MeshStore from './mesh-store.js';
import FullGLSL from './full-glsl-export.js';
import { LARGE_MESH_TRIANGLES, addMeshNodeToScene, buildBlenderExportGuide, cancelNeuralTraining, frameMesh, measureFullGLSLCompile, removeMesh, sdfBadgeHtml, startNeuralTraining } from './app-meshes.js';
import { selectMesh } from './app.js';
import { renderLeftPanel } from './app-panels.js';
import { renderInspector } from './app-inspector.js';
import { ARRAY_BUDGET, clusterArrayCost } from './shader-mesh.js';

  const S = App.state;
  const { FULL_GLSL_MAX_TRIANGLES, FULL_GLSL_MAX_CLUSTER_TRIANGLES, SYMMETRY_EXACT_REL, SYMMETRY_COLOR_MAX, symmetryForExport } = FullGLSL;

  export function buildMeshListSection() {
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
      empty.textContent = 'Arrastrá un GLB, OBJ o STL al visor, o usá "Importar malla".';
      wrap.appendChild(empty);
      return wrap;
    }

    const list = document.createElement('div');
    list.className = 'node-list';
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', 'Mallas importadas');
    list.addEventListener('keydown', e => {
      onListArrows(e, list);
      const id = e.target.closest('[data-item]')?.dataset.item;
      if (e.key === 'Delete' && id) { // igual que el botón: se puede deshacer
        const i = meshes.findIndex(m => m.id === id);
        const next = meshes[i + 1] || meshes[i - 1];
        removeMesh(id);
        if (next) focusListItem(next.id);
      }
    });
    const tabIdx = Math.max(meshes.findIndex(m => m.id === S.selectedMeshId), 0);
    meshes.forEach((mesh, idx) => {
      const tabStop = idx === tabIdx ? 0 : -1; // Tab entra a una sola fila; las flechas recorren las demás
      const item = document.createElement('div');
      item.className = `node-item ${mesh.id === S.selectedMeshId ? 'selected' : ''}`;
      item.dataset.item = mesh.id;
      item.setAttribute('role', 'listitem');
      item.innerHTML = `
        <button class="node-info" tabindex="${tabStop}" aria-pressed="${mesh.id === S.selectedMeshId}">
          <span class="node-swatch mesh-swatch"></span>
          <span class="node-text">
            <span class="node-name">${escapeHtml(mesh.name)}</span>
            <span class="node-badges">
              <span class="badge badge-mesh">${mesh.format.toUpperCase()}</span>
              <span class="badge">${formatCount(mesh.triangleCount)} tris</span>
              ${sdfBadgeHtml(mesh)}
            </span>
          </span>
        </button>
        <div class="node-actions">
          <button class="icon-btn" data-act="add" tabindex="${tabStop}" title="Agregar a la escena como forma" aria-label="Agregar a la escena"><svg class="icon" aria-hidden="true"><use href="#i-plus"/></svg></button>
          <button class="icon-btn" data-act="frame" tabindex="${tabStop}" title="Encuadrar la cámara" aria-label="Encuadrar"><svg class="icon" aria-hidden="true"><use href="#i-camera"/></svg></button>
          <button class="icon-btn danger" data-act="del" tabindex="${tabStop}" title="Quitar malla" aria-label="Quitar malla"><svg class="icon" aria-hidden="true"><use href="#i-close"/></svg></button>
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

  export function renderMeshInspector(container, mesh) {
    const note = document.createElement('div');
    note.className = 'mesh-note';
    note.textContent = 'Su SDF se genera en segundo plano. Para verla en el render, agregala a la escena como forma: se combina con las demás.';
    container.appendChild(note);

    const warnings = [...mesh.warnings];
    if (mesh.triangleCount > LARGE_MESH_TRIANGLES) {
      warnings.push(`Malla pesada (${formatCount(mesh.triangleCount)} triángulos): convertirla a SDF va a ser lento. Conviene decimarla en Blender.`);
    }
    const warnEls = warnings.map(w => {
      const el = document.createElement('div');
      el.className = 'mesh-warning';
      el.textContent = `${w}`;
      return el;
    });

    container.appendChild(buildSection('Archivo', [
      buildTextRow('Nombre', mesh.name, v => { mesh.name = v; renderLeftPanel(); }),
      buildInfoRow('Formato', `${mesh.format.toUpperCase()} · ${formatBytes(mesh.fileSize)}`),
      buildInfoRow('Piezas', formatCount(mesh.meshCount)),
      buildInfoRow('Triángulos', formatCount(mesh.triangleCount)),
      ...warnEls
    ]));

    const b = mesh.bbox;
    container.appendChild(buildSection('Dimensiones', [
      buildInfoRow('Mínimo', fmtVec(b.min)),
      buildInfoRow('Máximo', fmtVec(b.max)),
      buildInfoRow('Tamaño', fmtVec(b.size)),
      buildInfoRow('Centro', fmtVec(b.center))
    ]));

    container.appendChild(buildSection('Orientación', [
      buildSelectRow('Eje vertical', mesh.upAxis, [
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
          { value: 'node', label: 'De la forma (color principal)' }
        ], v => MeshStore.setColorMode(mesh.id, v))] : []),
        ...(mesh.texture ? [
          buildInfoRow('Textura', `${mesh.texture.width} × ${mesh.texture.height}${mesh.texture.layers > 1 ? ` · ${mesh.texture.layers} capas` : ''}`),
          buildSelectRow('Textura al exportar', String(mesh.textureExport), [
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
          warn.textContent = `Los datos exactos (textura de ${ex.width} × ${ex.height}) superan lo que acepta esta GPU (${Renderer.getMaxTextureSize()} de lado, o no hubo memoria): el editor muestra la grilla 3D. Subí su resolución para más detalle.`;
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
            ? `La malla no es cerrada (${formatCount(ex.openEdges)} aristas abiertas, ${formatCount(ex.nonManifoldEdges)} no-manifold): el signo puede fallar cerca de los agujeros.${mesh.closeHoles ? '' : ' Activá "Cerrar agujeros".'}`
            : `${formatCount(ex.nonManifoldEdges)} aristas no-manifold (compartidas por más de 2 caras): el signo puede fallar justo ahí.`;
          sdfRows.push(warn);
        }
      } else {
        sdfRows.push(buildInfoRow('Memoria GPU', formatBytes(s.dims[0] * s.dims[1] * s.dims[2] * 4)));
      }
    } else if (s.status === 'error') {
      const err = document.createElement('div');
      err.className = 'mesh-warning';
      err.textContent = `Error al generar: ${s.error}`;
      sdfRows.push(err);
    } else {
      const pct = Math.round((s.progress || 0) * 100);
      const bar = document.createElement('div');
      bar.className = 'progress-track';
      bar.innerHTML = `<div class="progress-fill" data-sdf-progress="${mesh.id}" style="width:${pct}%"></div>`;
      sdfRows.push(buildInfoRow('Estado', 'Generando en segundo plano…'), bar);
    }
    sdfRows.push(
      buildSelectRow('Resolución', String(mesh.sdfResolution),
        MeshStore.SDF_RESOLUTIONS.map(r => ({ value: String(r), label: `${r} vóxeles` })),
        v => MeshStore.setSdfResolution(mesh.id, Number(v))) // onChange regenera
    );
    const btnRebake = document.createElement('button');
    btnRebake.className = 'btn';
    btnRebake.textContent = 'Regenerar SDF';
    btnRebake.addEventListener('click', () => MeshStore.setSdf(mesh.id, { status: 'idle', progress: 0 }));
    sdfRows.push(btnRebake);
    if (s.status === 'ready' && s.symmetric) {
      const sym = s.symmetric.symmetry;
      const exact = sym.maxErr <= SYMMETRY_EXACT_REL * sym.size;
      const desc = sym.n === 1 ? `espejo (eje ${sym.axis.toUpperCase()})` : `${sym.n} pliegues alrededor de ${sym.axis.toUpperCase()}${sym.mirror ? ' + espejo' : ''}`;
      const on = !!symmetryForExport(mesh);
      sdfRows.push(
        buildInfoRow('Simetría', `${desc} · ${formatCount(sym.keptTriangles)} de ${formatCount(sym.totalTriangles)} triángulos`),
        buildInfoRow('Desvío', exact ? 'ninguno (malla simétrica)' : `máx. ${(100 * sym.maxErr / sym.size).toFixed(2)} % · medio ${(100 * sym.meanErr / sym.size).toFixed(3)} % del tamaño`),
        ...(mesh.colorMode === 'file' && sym.colorErr !== null ? [buildInfoRow('Colores', sym.colorErr <= SYMMETRY_COLOR_MAX ? 'iguales (simétricos)' : `distintos: hasta ${Math.round(sym.colorErr * 255)}/255 por canal`)] : []),
        buildCheckboxRow('Usar simetría en "GLSL completo" (menos código)', on, v => MeshStore.setSymmetryExport(mesh.id, v ? 'on' : 'off'))
      );
      const sh = document.createElement('div');
      sh.className = 'mesh-hint';
      sh.textContent = exact
        ? 'La malla es simétrica: el GLSL guarda una sola cuña y pliega el espacio, con el mismo resultado.'
        : 'La malla es casi simétrica: con la simetría el GLSL guarda una sola cuña (mucho menos código), pero las partes que no se repiten exactas toman la forma de la cuña guardada.';
      sdfRows.push(sh);
    }
    if (s.status === 'ready' && s.instanced) {
      const inst = s.instanced.instances;
      const blocked = mesh.shading === 'file' || mesh.colorMode === 'file';
      sdfRows.push(
        buildInfoRow('Piezas repetidas', `${inst.list.length} copias de ${inst.prototypes} piezas · ${formatCount(inst.uniqueTriangles)} de ${formatCount(inst.totalTriangles)} triángulos`),
        buildCheckboxRow('Usar copias en "GLSL completo" (cada pieza una sola vez)', mesh.instanceExport !== 'off', v => MeshStore.setInstanceExport(mesh.id, v ? 'auto' : 'off'))
      );
      const ih = document.createElement('div');
      ih.className = 'mesh-hint';
      ih.textContent = blocked
        ? 'Con sombreado o color "Del archivo" se exportan todos los triángulos (los datos del archivo pueden cambiar entre copias).'
        : `Las copias son rotaciones y traslaciones exactas de la misma pieza (desvío máx. ${(inst.maxErr / inst.size).toExponential(0)} del tamaño): mismo resultado con mucho menos código.`;
      sdfRows.push(ih);
    }
    // Cuánto tarda en compilar el "GLSL completo" (toda la escena) en esta máquina
    const btnMeasure = document.createElement('button');
    btnMeasure.className = 'btn';
    btnMeasure.disabled = S.measuringCompile;
    btnMeasure.textContent = S.measuringCompile ? 'Compilando…' : 'Medir compilación del GLSL completo';
    btnMeasure.title = `Compila el "GLSL completo" de la escena (${FullGLSL.FULL_GLSL_TARGETS[S.fullGLSLTarget].label}) como lo hace el destino, y mide cuánto tarda en esta máquina (no descarga nada)`;
    btnMeasure.addEventListener('click', measureFullGLSLCompile);
    sdfRows.push(btnMeasure);
    if (S.lastCompileMeasure) {
      const L = S.lastCompileMeasure;
      sdfRows.push(buildInfoRow('Última medición', L.ok ? `${(L.ms / 1000).toFixed(1)} s · ${formatBytes(L.bytes)} (toda la escena)` : `no compiló (${formatBytes(L.bytes)})`));
    }
    const hint = document.createElement('div');
    hint.className = 'mesh-hint';
    hint.textContent = 'Vista exacta: distancia exacta a los triángulos cerca de la superficie; la grilla solo acelera de lejos (su resolución no cambia la calidad). El signo supone una malla cerrada.';
    sdfRows.push(hint);
    container.appendChild(buildSection('Campo de distancia', sdfRows));

    // 5. Red neuronal (SIREN) para exportar a GLSL puro sin límite de triángulos
    const nn = mesh.neural;
    const nnRows = [];
    const nnIntro = document.createElement('div');
    nnIntro.className = 'mesh-hint';
    const clusterMesh = mesh.sdf.status === 'ready' ? mesh.sdf.cluster : null;
    const closedMesh = clusterMesh && !clusterMesh.openEdges && !clusterMesh.nonManifoldEdges;
    const exactMax = closedMesh ? FULL_GLSL_MAX_CLUSTER_TRIANGLES : FULL_GLSL_MAX_TRIANGLES;
    // Shadertoy: más de 2048 triángulos también va exacta si sus tablas entran en el tope de arrays
    const arrayCost = closedMesh && S.fullGLSLTarget === 'shadertoy' ? clusterArrayCost(clusterMesh) : Infinity;
    nnIntro.textContent = mesh.triangleCount > exactMax && arrayCost <= ARRAY_BUDGET
      ? `"GLSL completo" (Shadertoy) exporta esta malla con sus ${formatCount(mesh.triangleCount)} triángulos exactos: sus tablas ocupan ${formatCount(arrayCost)} de ${formatCount(ARRAY_BUDGET)} vec4. En GLSL ES 1.00 el máximo es ${formatCount(exactMax)}; más que eso va como red neuronal (aproximada).`
      : mesh.triangleCount > exactMax
      ? `Para "GLSL completo": con ${formatCount(mesh.triangleCount)} triángulos esta malla no entra exacta (máx. ${formatCount(exactMax)}), pero sí como red neuronal (aproximada).`
      : `"GLSL completo" exporta esta malla con sus triángulos exactos (entra en el máximo de ${formatCount(exactMax)}). La red solo hace falta para mallas más grandes: es aproximada.`;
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
      btnCancel.dataset.focus = 'entrenar'; // ocupa el lugar de Entrenar: el foco pasa de uno al otro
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
          warn.textContent = 'Bastantes errores de signo: probá una calidad más alta (o la malla no es cerrada).';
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
        err.textContent = `Error al entrenar: ${nn.error}`;
        nnRows.push(err);
      }
      const q = MeshStore.NEURAL_QUALITIES[mesh.neuralQuality];
      const btnTrain = document.createElement('button');
      btnTrain.className = nn.status === 'ready' ? 'btn' : 'btn btn-primary';
      btnTrain.dataset.focus = 'entrenar';
      btnTrain.textContent = `${nn.status === 'ready' ? 'Reentrenar' : 'Entrenar'} (${q.label.split(' (')[0]}, ~${Math.round(4 + q.iterations * q.width * q.width / 300000)} s)`;
      btnTrain.addEventListener('click', () => startNeuralTraining(mesh.id));
      nnRows.push(btnTrain);
    }
    container.appendChild(buildSection('Red neuronal', nnRows));

    const usedBy = S.scene.nodes.filter(n => n.type === 'mesh' && n.meshId === mesh.id).length;
    const btnAdd = document.createElement('button');
    btnAdd.className = 'btn btn-primary mesh-add-btn';
    btnAdd.textContent = usedBy ? `Agregar otra vez a la escena (ya en ${usedBy})` : 'Agregar a la escena como forma';
    btnAdd.addEventListener('click', () => addMeshNodeToScene(mesh));
    container.appendChild(btnAdd);

    const actions = document.createElement('div');
    actions.className = 'mesh-actions';
    const btnFrame = document.createElement('button');
    btnFrame.className = 'btn btn-primary';
    btnFrame.textContent = 'Encuadrar';
    btnFrame.title = 'Mover la cámara para ver todo la malla';
    btnFrame.addEventListener('click', () => frameMesh(mesh));
    const btnRemove = document.createElement('button');
    btnRemove.className = 'btn';
    btnRemove.textContent = 'Quitar malla';
    btnRemove.addEventListener('click', () => removeMesh(mesh.id));
    actions.appendChild(btnFrame);
    actions.appendChild(btnRemove);
    container.appendChild(actions);
  }


