// ============================================================================
// Inspector del nodo seleccionado (panel derecho): primitiva, CSG, color, transformación,
// dominio y modificadores. Con una malla seleccionada delega en app-mesh-inspector.js.
// Parte de la interfaz (ver app-core.js).
// ============================================================================

import { PRIMITIVES } from './sdf-library.js';
import { redrawPanel, buildInfoRow, buildSection, buildSliderRow, buildVec3Row, buildTextRow, buildSelectRow, buildCheckboxRow, buildColorRow, fmtLen } from './ui-rows.js';
import App from './app-core.js';
import MeshStore from './mesh-store.js';
import { renderMeshInspector } from './app-mesh-inspector.js';
import { getSelectedNode, recompileSceneShader, selectMesh } from './app.js';
import { renderLeftPanel } from './app-panels.js';
import { smallMeshDetWarning } from './app-meshes.js';

  const S = App.state;

  export function renderInspector() {
    const container = document.getElementById('inspectorBody');
    if (!container) return;
    redrawPanel(container, String(S.selectedMeshId || S.selectedNodeId), () => drawInspector(container));
  }

  function drawInspector(container) {
    const mesh = S.selectedMeshId && MeshStore.get(S.selectedMeshId);
    if (mesh) {
      renderMeshInspector(container, mesh);
      return;
    }

    const node = getSelectedNode();
    if (!node) {
      container.innerHTML = `<div style="padding:20px;color:var(--text-muted);text-align:center;">Seleccioná una forma para ver sus propiedades.</div>`;
      return;
    }

    const isMeshNode = node.type === 'mesh';
    const prim = isMeshNode
      ? { id: 'mesh', name: 'Malla importada', funcName: 'sdMesh', params: [], sizeable: true }
      : (PRIMITIVES[node.type] || PRIMITIVES.sphere);

    // 1. Identity, Primitive Type & CSG Combination Operation
    const primOptions = Object.values(PRIMITIVES).map(p => ({
      value: p.id,
      label: p.name
    }));
    // Un nodo malla se crea desde "Mallas importadas" (➕); acá solo puede pasar a ser una primitiva.
    if (isMeshNode) primOptions.unshift({ value: 'mesh', label: 'Malla importada' });

    const csgRows = [
      buildTextRow('Nombre', node.name, v => {
        node.name = v;
        renderLeftPanel();
        recompileSceneShader();
      }),
      buildSelectRow('Tipo', node.type, primOptions, v => {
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
      buildSelectRow('Operación', node.operation, [
        { value: 'union', label: 'Unión' },
        { value: 'smoothUnion', label: 'Unión suave' },
        { value: 'subtraction', label: 'Resta' },
        { value: 'smoothSubtraction', label: 'Resta suave' },
        { value: 'intersection', label: 'Intersección' },
        { value: 'smoothIntersection', label: 'Intersección suave' },
        { value: 'xor', label: 'Exclusión (XOR)' }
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
        buildCheckboxRow('Invertir el orden de la resta', node.swapOrder, v => {
          node.swapOrder = v;
          recompileSceneShader();
        })
      );
    }

    container.appendChild(buildSection('Forma', csgRows));

    // 2. Color & Material Blending
    const cc = node.colorConfig;
    const colorRows = [
      buildSelectRow('Modo', cc.mode, [
        { value: 'solid', label: 'Sólido' },
        { value: 'indexWave', label: 'Onda por celda' },
        { value: 'normalGrad', label: 'Degradado vertical' },
        { value: 'distanceMix', label: 'Degradado por distancia' }
      ], v => {
        cc.mode = v;
        renderInspector();
        recompileSceneShader();
      }),
      buildColorRow('Principal', cc.color1, v => {
        cc.color1 = v;
        renderLeftPanel();
        recompileSceneShader();
      })
    ];

    if (cc.mode !== 'solid') {
      colorRows.push(
        buildColorRow('Secundario', cc.color2, v => {
          cc.color2 = v;
          recompileSceneShader();
        })
      );
    }

    if (cc.mode === 'indexWave') {
      colorRows.push(
        buildSelectRow('Eje de la onda', cc.waveIndexAxis, [
          { value: 'x', label: 'X' },
          { value: 'y', label: 'Y' },
          { value: 'z', label: 'Z' }
        ], v => { cc.waveIndexAxis = v; recompileSceneShader(); }),
        buildSliderRow('Frecuencia', cc.waveFreq, 0.1, 10.0, 0.1, v => { cc.waveFreq = v; recompileSceneShader(); }),
        buildSliderRow('Velocidad', cc.waveSpeed, -10.0, 10.0, 0.1, v => { cc.waveSpeed = v; recompileSceneShader(); })
      );
    }

    colorRows.push(
      buildSelectRow('Mezcla', cc.blendStyle, [
        { value: 'auto', label: 'Automática' },
        { value: 'rawDistanceMix', label: 'Directa por distancia' },
        { value: 'override', label: 'Reemplazar' }
      ], v => { cc.blendStyle = v; recompileSceneShader(); })
    );

    container.appendChild(buildSection('Color', colorRows));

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
          buildSliderRow('Tamaño', Number(size.toPrecision(4)),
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
          el.textContent = detWarn;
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
        buildCheckboxRow('Animar el tamaño con una onda', node.sizeModEnabled, v => {
          node.sizeModEnabled = v;
          renderInspector();
          recompileSceneShader();
        })
      );
      if (node.sizeModEnabled) {
        paramRows.push(
          buildSelectRow('Según la celda en', node.sizeModAxis, [
            { value: 'x', label: 'X' },
            { value: 'y', label: 'Y' },
            { value: 'z', label: 'Z' }
          ], v => { node.sizeModAxis = v; recompileSceneShader(); }),
          buildSliderRow('Frecuencia', node.sizeModFreq, 0.5, 25.0, 0.5, v => { node.sizeModFreq = v; recompileSceneShader(); }),
          buildSliderRow('Velocidad', node.sizeModSpeed, -10.0, 10.0, 0.2, v => { node.sizeModSpeed = v; recompileSceneShader(); }),
          buildSliderRow('Amplitud', node.sizeModAmp, 0.0, 3.0, 0.05, v => { node.sizeModAmp = v; recompileSceneShader(); })
        );
      }
    }

    if (isMeshNode) {
      // Modulación de Tamaño solo tiene sentido si la malla existe (spsize reemplaza a 'Tamaño')
      container.appendChild(buildSection('Malla', MeshStore.get(node.meshId) ? meshRows.concat(paramRows) : meshRows));
    } else {
      container.appendChild(buildSection('Medidas', paramRows));
    }

    // 4. 3D Transform (Position, Rotation, Scale & Time Animation)
    container.appendChild(buildSection('Posición y movimiento', [
      buildVec3Row('Posición', node.position, 0.1, () => recompileSceneShader()),
      buildVec3Row('Velocidad', node.linearVel, 0.2, () => recompileSceneShader()),
      buildVec3Row('Rotación (rad)', node.rot, 0.05, () => recompileSceneShader()),
      buildVec3Row('Giro continuo', node.rotSpeed, 0.05, () => recompileSceneShader()),
      buildSliderRow('Escala', node.scale, 0.1, 5.0, 0.05, v => {
        node.scale = v;
        recompileSceneShader();
      })
    ]));

    // 5. Domain Subdivision & Symmetry (IQ Domain Operations)
    const dom = node.domain;
    const domRows = [
      buildCheckboxRow('Simetría en X', dom.symX, v => { dom.symX = v; renderInspector(); recompileSceneShader(); }),
      buildCheckboxRow('Simetría en Y', dom.symY, v => { dom.symY = v; renderInspector(); recompileSceneShader(); }),
      buildCheckboxRow('Simetría en Z', dom.symZ, v => { dom.symZ = v; renderInspector(); recompileSceneShader(); })
    ];

    if (dom.symX || dom.symY || dom.symZ) {
      domRows.push(buildVec3Row('Separación', dom.symOffset, 0.1, () => recompileSceneShader()));
    }

    domRows.push(
      buildSelectRow('Repetición', dom.repMode, [
        { value: 'none', label: 'Ninguna' },
        { value: 'infinite', label: 'Infinita' },
        { value: 'finite', label: 'Limitada' },
        { value: 'polar', label: 'Radial' }
      ], v => {
        dom.repMode = v;
        renderLeftPanel();
        renderInspector();
        recompileSceneShader();
      })
    );

    if (dom.repMode === 'infinite') {
      domRows.push(
        buildVec3Row('Tamaño de celda', dom.ms, 0.5, () => recompileSceneShader()),
        buildCheckboxRow('Repetir en X', dom.repAxes.x, v => { dom.repAxes.x = v; recompileSceneShader(); }),
        buildCheckboxRow('Repetir en Y', dom.repAxes.y, v => { dom.repAxes.y = v; recompileSceneShader(); }),
        buildCheckboxRow('Repetir en Z', dom.repAxes.z, v => { dom.repAxes.z = v; recompileSceneShader(); }),
        buildCheckboxRow('Desplazar las celdas con una onda', dom.indexWaveEnabled, v => {
          dom.indexWaveEnabled = v;
          renderInspector();
          recompileSceneShader();
        })
      );
      if (dom.indexWaveEnabled) {
        domRows.push(
          buildSelectRow('Mover en', dom.indexWaveTargetAxis, [
            { value: 'x', label: 'X' },
            { value: 'y', label: 'Y' },
            { value: 'z', label: 'Z' }
          ], v => { dom.indexWaveTargetAxis = v; recompileSceneShader(); }),
          buildSelectRow('Según la celda en', dom.indexWaveSourceAxis, [
            { value: 'x', label: 'X' },
            { value: 'y', label: 'Y' },
            { value: 'z', label: 'Z' }
          ], v => { dom.indexWaveSourceAxis = v; recompileSceneShader(); }),
          buildSliderRow('Frecuencia', dom.indexWaveFreq, 0.1, 10.0, 0.1, v => { dom.indexWaveFreq = v; recompileSceneShader(); }),
          buildSliderRow('Amplitud', dom.indexWaveAmp, 0.0, 5.0, 0.1, v => { dom.indexWaveAmp = v; recompileSceneShader(); })
        );
      }
    } else if (dom.repMode === 'finite') {
      domRows.push(
        buildVec3Row('Separación', dom.limPeriod, 0.2, () => recompileSceneShader()),
        buildVec3Row('Celda mínima', dom.limMin, 1.0, () => recompileSceneShader()),
        buildVec3Row('Celda máxima', dom.limMax, 1.0, () => recompileSceneShader())
      );
    } else if (dom.repMode === 'polar') {
      domRows.push(
        buildSliderRow('Repeticiones', dom.polarCount, 2, 32, 1, v => { dom.polarCount = Math.round(v); recompileSceneShader(); }),
        buildSelectRow('Plano', dom.polarPlane, [
          { value: 'xz', label: 'XZ (alrededor de Y)' },
          { value: 'xy', label: 'XY (alrededor de Z)' },
          { value: 'yz', label: 'YZ (alrededor de X)' }
        ], v => { dom.polarPlane = v; recompileSceneShader(); }),
        buildSliderRow('Radio', dom.polarRadiusOffset, 0.0, 10.0, 0.1, v => { dom.polarRadiusOffset = v; recompileSceneShader(); })
      );
    }

    container.appendChild(buildSection('Repetición y simetría', domRows));

    // 6. IQ Alterations & Deformations (Elongate, Round, Onion, Twist, Bend, Displace)
    const mod = node.modifiers;
    const modRows = [
      // Elongate
      buildCheckboxRow('Alargar', mod.elongateEnabled, v => {
        mod.elongateEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.elongateEnabled ? [
        buildVec3Row('Largo', mod.elongate, 0.05, () => recompileSceneShader())
      ] : []),

      // Rounding
      buildCheckboxRow('Redondear bordes', mod.roundEnabled, v => {
        mod.roundEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.roundEnabled ? [
        buildSliderRow('Radio', mod.roundRad, 0.0, 1.5, 0.02, v => { mod.roundRad = v; recompileSceneShader(); })
      ] : []),

      // Onion
      buildCheckboxRow('Ahuecar en capas', mod.onionEnabled, v => {
        mod.onionEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.onionEnabled ? [
        buildSliderRow('Grosor', mod.onionThickness, 0.01, 1.0, 0.01, v => { mod.onionThickness = v; recompileSceneShader(); }),
        buildSliderRow('Capas', mod.onionLayers, 1, 4, 1, v => { mod.onionLayers = Math.round(v); recompileSceneShader(); })
      ] : []),

      // Twist
      buildCheckboxRow('Torcer', mod.twistEnabled, v => {
        mod.twistEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.twistEnabled ? [
        buildSelectRow('Eje', mod.twistAxis, [
          { value: 'y', label: 'Y' },
          { value: 'x', label: 'X' },
          { value: 'z', label: 'Z' }
        ], v => { mod.twistAxis = v; recompileSceneShader(); }),
        buildSliderRow('Fuerza', mod.twistAmount, -5.0, 5.0, 0.05, v => { mod.twistAmount = v; recompileSceneShader(); })
      ] : []),

      // Bend
      buildCheckboxRow('Curvar', mod.bendEnabled, v => {
        mod.bendEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.bendEnabled ? [
        buildSelectRow('A lo largo de', mod.bendAxis, [
          { value: 'x', label: 'X' },
          { value: 'y', label: 'Y' },
          { value: 'z', label: 'Z' }
        ], v => { mod.bendAxis = v; recompileSceneShader(); }),
        buildSliderRow('Fuerza', mod.bendAmount, -3.0, 3.0, 0.05, v => { mod.bendAmount = v; recompileSceneShader(); })
      ] : []),

      // Displacement
      buildCheckboxRow('Ondular la superficie', mod.displaceEnabled, v => {
        mod.displaceEnabled = v;
        renderInspector();
        recompileSceneShader();
      }),
      ...(mod.displaceEnabled ? [
        buildSliderRow('Frecuencia', mod.displaceFreq, 0.5, 25.0, 0.5, v => { mod.displaceFreq = v; recompileSceneShader(); }),
        buildSliderRow('Amplitud', mod.displaceAmp, 0.0, 0.6, 0.01, v => { mod.displaceAmp = v; recompileSceneShader(); }),
        buildSliderRow('Velocidad', mod.displaceSpeed, -8.0, 8.0, 0.2, v => { mod.displaceSpeed = v; recompileSceneShader(); })
      ] : [])
    ];

    container.appendChild(buildSection('Deformaciones', modRows));
  }

