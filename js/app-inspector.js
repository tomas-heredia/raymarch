// ============================================================================
// Inspector del nodo seleccionado (panel derecho): primitiva, CSG, color, transformación,
// dominio y modificadores. Con una malla seleccionada delega en app-mesh-inspector.js.
// Parte de la interfaz (ver app-core.js).
// ============================================================================
(function () {
  const App = window.SDFAppCore;
  const S = App.state;
  const { PRIMITIVES, fmt } = window.SDFLibrary;
  const MeshStore = window.SDFMeshStore;
  const { buildInfoRow, buildSection, buildSliderRow, buildVec3Row, buildTextRow, buildSelectRow, buildCheckboxRow, buildColorRow, fmtLen } = window.SDFUI;

  function renderInspector() {
    const container = document.getElementById('inspectorBody');
    if (!container) return;
    container.innerHTML = '';

    const mesh = S.selectedMeshId && MeshStore.get(S.selectedMeshId);
    if (mesh) {
      App.renderMeshInspector(container, mesh);
      return;
    }

    const node = App.getSelectedNode();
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
        App.renderLeftPanel();
        App.recompileSceneShader();
      }),
      buildSelectRow('Geometría IQ', node.type, primOptions, v => {
        const newPrim = PRIMITIVES[v];
        if (!newPrim) return;
        node.type = v;
        delete node.meshId;
        node.params = {};
        newPrim.params.forEach(p => { node.params[p.id] = p.default; });
        App.renderLeftPanel();
        renderInspector();
        App.recompileSceneShader();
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
        App.renderLeftPanel();
        renderInspector();
        App.recompileSceneShader();
      })
    ];

    if (node.operation.startsWith('smooth')) {
      csgRows.push(
        buildSliderRow('Suavizado (k)', node.smoothK, 0.01, 5.0, 0.02, v => {
          node.smoothK = v;
          App.recompileSceneShader();
        })
      );
    }

    if (node.operation === 'subtraction' || node.operation === 'smoothSubtraction') {
      csgRows.push(
        buildCheckboxRow('Invertir Orden (opSmoothSubtraction(d, geo))', node.swapOrder, v => {
          node.swapOrder = v;
          App.recompileSceneShader();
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
        App.recompileSceneShader();
      }),
      buildColorRow('Color Principal (c1)', cc.color1, v => {
        cc.color1 = v;
        App.renderLeftPanel();
        App.recompileSceneShader();
      })
    ];

    if (cc.mode !== 'solid') {
      colorRows.push(
        buildColorRow('Color Secundario (c2)', cc.color2, v => {
          cc.color2 = v;
          App.recompileSceneShader();
        })
      );
    }

    if (cc.mode === 'indexWave') {
      colorRows.push(
        buildSelectRow('Eje de Índice', cc.waveIndexAxis, [
          { value: 'x', label: 'indexx (Eje X)' },
          { value: 'y', label: 'indexy (Eje Y)' },
          { value: 'z', label: 'indexz (Eje Z)' }
        ], v => { cc.waveIndexAxis = v; App.recompileSceneShader(); }),
        buildSliderRow('Frecuencia Índice', cc.waveFreq, 0.1, 10.0, 0.1, v => { cc.waveFreq = v; App.recompileSceneShader(); }),
        buildSliderRow('Velocidad time', cc.waveSpeed, -10.0, 10.0, 0.1, v => { cc.waveSpeed = v; App.recompileSceneShader(); })
      );
    }

    colorRows.push(
      buildSelectRow('Mezcla en objcol', cc.blendStyle, [
        { value: 'auto', label: 'Automática / Smooth Blend' },
        { value: 'rawDistanceMix', label: 'Mix Crudo (Tu Shader Base)' },
        { value: 'override', label: 'Sobrescribir objcol' }
      ], v => { cc.blendStyle = v; App.recompileSceneShader(); })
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
          App.renderLeftPanel();
          renderInspector();
          App.recompileSceneShader();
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
              if (v > 0) { node.params.size = v; App.recompileSceneShader(); }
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
            App.recompileSceneShader();
          });
          sizeActions.appendChild(b);
        });
        meshRows.push(sizeActions);
        const detWarn = App.smallMeshDetWarning(size);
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
              if (v > 0) { node.params[key] = v; App.recompileSceneShader(); }
            }));
        });
        const btnOpen = document.createElement('button');
        btnOpen.className = 'btn';
        btnOpen.textContent = 'Ver malla (resolución, eje…)';
        btnOpen.addEventListener('click', () => { App.selectMesh(linked.id); App.renderLeftPanel(); renderInspector(); });
        meshRows.push(btnOpen);
      }
    }

    const paramRows = prim.params.map(pDef =>
      buildSliderRow(pDef.label, node.params[pDef.id], pDef.min, pDef.max, pDef.step, v => {
        node.params[pDef.id] = v;
        App.recompileSceneShader();
      })
    );

    if (prim.sizeable) {
      paramRows.push(
        buildCheckboxRow('Modular Tamaño con sin(index + time)', node.sizeModEnabled, v => {
          node.sizeModEnabled = v;
          renderInspector();
          App.recompileSceneShader();
        })
      );
      if (node.sizeModEnabled) {
        paramRows.push(
          buildSelectRow('Índice Fuente', node.sizeModAxis, [
            { value: 'x', label: 'indexx' },
            { value: 'y', label: 'indexy' },
            { value: 'z', label: 'indexz' }
          ], v => { node.sizeModAxis = v; App.recompileSceneShader(); }),
          buildSliderRow('Frec. Onda Tamaño', node.sizeModFreq, 0.5, 25.0, 0.5, v => { node.sizeModFreq = v; App.recompileSceneShader(); }),
          buildSliderRow('Vel. time Tamaño', node.sizeModSpeed, -10.0, 10.0, 0.2, v => { node.sizeModSpeed = v; App.recompileSceneShader(); }),
          buildSliderRow('Amplitud Tamaño', node.sizeModAmp, 0.0, 3.0, 0.05, v => { node.sizeModAmp = v; App.recompileSceneShader(); })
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
      buildVec3Row('Posición (XYZ)', node.position, 0.1, () => App.recompileSceneShader()),
      buildVec3Row('Velocidad (time*)', node.linearVel, 0.2, () => App.recompileSceneShader()),
      buildVec3Row('Rotación (rad)', node.rot, 0.05, () => App.recompileSceneShader()),
      buildVec3Row('Giro (time*)', node.rotSpeed, 0.05, () => App.recompileSceneShader()),
      buildSliderRow('Escala Uniforme', node.scale, 0.1, 5.0, 0.05, v => {
        node.scale = v;
        App.recompileSceneShader();
      })
    ]));

    // 5. Domain Subdivision & Symmetry (IQ Domain Operations)
    const dom = node.domain;
    const domRows = [
      buildCheckboxRow('Simetría Eje X — p.x = abs(p.x)', dom.symX, v => { dom.symX = v; renderInspector(); App.recompileSceneShader(); }),
      buildCheckboxRow('Simetría Eje Y — p.y = abs(p.y)', dom.symY, v => { dom.symY = v; renderInspector(); App.recompileSceneShader(); }),
      buildCheckboxRow('Simetría Eje Z — p.z = abs(p.z)', dom.symZ, v => { dom.symZ = v; renderInspector(); App.recompileSceneShader(); })
    ];

    if (dom.symX || dom.symY || dom.symZ) {
      domRows.push(buildVec3Row('Offset Simetría', dom.symOffset, 0.1, () => App.recompileSceneShader()));
    }

    domRows.push(
      buildSelectRow('Subdivisión Dominio', dom.repMode, [
        { value: 'none', label: 'Sin Repetición' },
        { value: 'infinite', label: 'Repetición Infinita (mod + indexx/y/z)' },
        { value: 'finite', label: 'Repetición Finita (opRepLim)' },
        { value: 'polar', label: 'Repetición Polar / Radial (opRepPolar)' }
      ], v => {
        dom.repMode = v;
        App.renderLeftPanel();
        renderInspector();
        App.recompileSceneShader();
      })
    );

    if (dom.repMode === 'infinite') {
      domRows.push(
        buildVec3Row('Tamaño Celda (ms)', dom.ms, 0.5, () => App.recompileSceneShader()),
        buildCheckboxRow('Repetir en X (mod p.x)', dom.repAxes.x, v => { dom.repAxes.x = v; App.recompileSceneShader(); }),
        buildCheckboxRow('Repetir en Y (mod p.y)', dom.repAxes.y, v => { dom.repAxes.y = v; App.recompileSceneShader(); }),
        buildCheckboxRow('Repetir en Z (mod p.z)', dom.repAxes.z, v => { dom.repAxes.z = v; App.recompileSceneShader(); }),
        buildCheckboxRow('Desplazar por Onda de Índice (sin(index+time))', dom.indexWaveEnabled, v => {
          dom.indexWaveEnabled = v;
          renderInspector();
          App.recompileSceneShader();
        })
      );
      if (dom.indexWaveEnabled) {
        domRows.push(
          buildSelectRow('Eje Afectado', dom.indexWaveTargetAxis, [
            { value: 'x', label: 'p.x +=' },
            { value: 'y', label: 'p.y +=' },
            { value: 'z', label: 'p.z +=' }
          ], v => { dom.indexWaveTargetAxis = v; App.recompileSceneShader(); }),
          buildSelectRow('Índice Fuente', dom.indexWaveSourceAxis, [
            { value: 'x', label: 'indexx' },
            { value: 'y', label: 'indexy' },
            { value: 'z', label: 'indexz' }
          ], v => { dom.indexWaveSourceAxis = v; App.recompileSceneShader(); }),
          buildSliderRow('Frec. Índice', dom.indexWaveFreq, 0.1, 10.0, 0.1, v => { dom.indexWaveFreq = v; App.recompileSceneShader(); }),
          buildSliderRow('Amplitud Onda', dom.indexWaveAmp, 0.0, 5.0, 0.1, v => { dom.indexWaveAmp = v; App.recompileSceneShader(); })
        );
      }
    } else if (dom.repMode === 'finite') {
      domRows.push(
        buildVec3Row('Separación (s)', dom.limPeriod, 0.2, () => App.recompileSceneShader()),
        buildVec3Row('Límite - (limA)', dom.limMin, 1.0, () => App.recompileSceneShader()),
        buildVec3Row('Límite + (limB)', dom.limMax, 1.0, () => App.recompileSceneShader())
      );
    } else if (dom.repMode === 'polar') {
      domRows.push(
        buildSliderRow('Repeticiones (N)', dom.polarCount, 2, 32, 1, v => { dom.polarCount = Math.round(v); App.recompileSceneShader(); }),
        buildSelectRow('Plano Polar', dom.polarPlane, [
          { value: 'xz', label: 'Plano XZ (Alrededor de Y)' },
          { value: 'xy', label: 'Plano XY (Alrededor de Z)' },
          { value: 'yz', label: 'Plano YZ (Alrededor de X)' }
        ], v => { dom.polarPlane = v; App.recompileSceneShader(); }),
        buildSliderRow('Radio Offset', dom.polarRadiusOffset, 0.0, 10.0, 0.1, v => { dom.polarRadiusOffset = v; App.recompileSceneShader(); })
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
        App.recompileSceneShader();
      }),
      ...(mod.elongateEnabled ? [
        buildVec3Row('Elongar (h)', mod.elongate, 0.05, () => App.recompileSceneShader())
      ] : []),

      // Rounding
      buildCheckboxRow('Redondear Bordes (opRound: d - r)', mod.roundEnabled, v => {
        mod.roundEnabled = v;
        renderInspector();
        App.recompileSceneShader();
      }),
      ...(mod.roundEnabled ? [
        buildSliderRow('Radio (r)', mod.roundRad, 0.0, 1.5, 0.02, v => { mod.roundRad = v; App.recompileSceneShader(); })
      ] : []),

      // Onion
      buildCheckboxRow('Ahuecar / Capas Cebolla (opOnion)', mod.onionEnabled, v => {
        mod.onionEnabled = v;
        renderInspector();
        App.recompileSceneShader();
      }),
      ...(mod.onionEnabled ? [
        buildSliderRow('Grosor Capa', mod.onionThickness, 0.01, 1.0, 0.01, v => { mod.onionThickness = v; App.recompileSceneShader(); }),
        buildSliderRow('N° de Capas', mod.onionLayers, 1, 4, 1, v => { mod.onionLayers = Math.round(v); App.recompileSceneShader(); })
      ] : []),

      // Twist
      buildCheckboxRow('Torsión Espacial (opTwist)', mod.twistEnabled, v => {
        mod.twistEnabled = v;
        renderInspector();
        App.recompileSceneShader();
      }),
      ...(mod.twistEnabled ? [
        buildSelectRow('Eje Torsión', mod.twistAxis, [
          { value: 'y', label: 'Eje Y (XZ gira con Y)' },
          { value: 'x', label: 'Eje X (YZ gira con X)' },
          { value: 'z', label: 'Eje Z (XY gira con Z)' }
        ], v => { mod.twistAxis = v; App.recompileSceneShader(); }),
        buildSliderRow('Fuerza Torsión (k)', mod.twistAmount, -5.0, 5.0, 0.05, v => { mod.twistAmount = v; App.recompileSceneShader(); })
      ] : []),

      // Bend
      buildCheckboxRow('Curvatura Espacial (opBend)', mod.bendEnabled, v => {
        mod.bendEnabled = v;
        renderInspector();
        App.recompileSceneShader();
      }),
      ...(mod.bendEnabled ? [
        buildSelectRow('Eje Curvatura', mod.bendAxis, [
          { value: 'x', label: 'Curvar XY a lo largo de X' },
          { value: 'y', label: 'Curvar YZ a lo largo de Y' },
          { value: 'z', label: 'Curvar XZ a lo largo de Z' }
        ], v => { mod.bendAxis = v; App.recompileSceneShader(); }),
        buildSliderRow('Fuerza Curva (k)', mod.bendAmount, -3.0, 3.0, 0.05, v => { mod.bendAmount = v; App.recompileSceneShader(); })
      ] : []),

      // Displacement
      buildCheckboxRow('Desplazamiento Sinusoidal (opDisplace)', mod.displaceEnabled, v => {
        mod.displaceEnabled = v;
        renderInspector();
        App.recompileSceneShader();
      }),
      ...(mod.displaceEnabled ? [
        buildSliderRow('Frecuencia (freq)', mod.displaceFreq, 0.5, 25.0, 0.5, v => { mod.displaceFreq = v; App.recompileSceneShader(); }),
        buildSliderRow('Amplitud (amp)', mod.displaceAmp, 0.0, 0.6, 0.01, v => { mod.displaceAmp = v; App.recompileSceneShader(); }),
        buildSliderRow('Velocidad time', mod.displaceSpeed, -8.0, 8.0, 0.2, v => { mod.displaceSpeed = v; App.recompileSceneShader(); })
      ] : [])
    ];

    container.appendChild(buildSection('6. Alteraciones y Deformaciones IQ', modRows));
  }

  App.register({ renderInspector });
})();
