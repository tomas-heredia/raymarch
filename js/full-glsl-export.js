// ============================================================================
// Qué lleva el "⬇ GLSL completo" de cada malla (triángulos exactos, simetría, copias, textura reducida
// o red neuronal) y el armado del shader con sus notas. Sin DOM: app.js lo llama y muestra el resultado.
// window.SDFFullGLSL; cargar después de shader-generator.js, mesh-store.js y ui-rows.js.
// ============================================================================

window.SDFFullGLSL = (function () {
  const { generateMasterShader } = window.ShaderGenerator;
  const MeshStore = window.SDFMeshStore;
  const { formatCount, formatBytes } = window.SDFUI;

  // --------------------------------------------------------------------------
  // "GLSL completo": el shader de la escena sin texturas. Calidad primero: cada malla va como sus
  // triángulos exactos si entran en el límite de compilación; si no, como su red neuronal
  // (aproximada) si está entrenada; si no, no se exporta.
  //  - Malla cerrada: clusters + pseudo-normales (sdf.cluster del worker), ~40 triángulos por evaluación.
  //  - Malla abierta: winding number sobre todos los triángulos (más lento, límite más bajo).
  // Los límites vienen de tools/compile-bench.html (Chrome/D3D11); ver CLAUDE.md.
  // --------------------------------------------------------------------------
  const FULL_GLSL_WARN_TRIANGLES = 300;
  const FULL_GLSL_MAX_TRIANGLES = 1000;         // malla abierta (winding sobre todos: ~5 ms de compilación por triángulo)
  // Malla cerrada (clusters), medido en Chrome/D3D11 (2026-11-30): 1024 tris -> 9 s de compilación,
  // 1320 (chef_hat) -> 14 s, 2048 -> 28 s (crece más que lineal); ~220 ms por frame a 1080p con chef_hat.
  const FULL_GLSL_MAX_CLUSTER_TRIANGLES = 2048;

  // ¿El "GLSL completo" de esta malla va plegado por simetría? 'auto': solo si el error medido es
  // despreciable (malla simétrica de verdad: idéntico); con error real, solo si el usuario lo activa.
  const SYMMETRY_EXACT_REL = 1e-5;
  const SYMMETRY_COLOR_MAX = 2 / 255;
  function symmetryForExport(mesh) {
    const sy = mesh.sdf.status === 'ready' ? mesh.sdf.symmetric : null;
    if (!sy || mesh.symmetryExport === 'off') return null;
    if (mesh.symmetryExport === 'on') return sy;
    // Con colores del archivo, también los colores tienen que ser simétricos (diferencia < 2/255)
    const colorsOk = mesh.colorMode !== 'file' || sy.symmetry.colorErr === null || sy.symmetry.colorErr <= SYMMETRY_COLOR_MAX;
    if (colorsOk && sy.symmetry.maxErr <= SYMMETRY_EXACT_REL * sy.symmetry.size) return sy;
    return null;
  }

  // ¿El "GLSL completo" de esta malla va como copias (piezas repetidas)? Solo sin datos del archivo
  // (colores o normales por vértice pueden cambiar entre copias) y si el usuario no lo apagó.
  function instancesForExport(mesh) {
    const inst = mesh.sdf.status === 'ready' ? mesh.sdf.instanced : null;
    if (!inst || mesh.instanceExport === 'off' || mesh.shading === 'file' || mesh.colorMode === 'file') return null;
    return inst;
  }

  // Textura de la malla reducida a mesh.textureExport² por capa (promedio de cajas, sRGB como la sube
  // el editor), para meshTex_<id> del "GLSL completo". null si no corresponde. Se guarda por tamaño.
  function textureForExport(mesh, sym) {
    const T = mesh.texture, S = mesh.textureExport;
    if (!T || !S || sym || mesh.colorMode !== 'file' || mesh.sdf.status !== 'ready') return null;
    const variants = mesh.sdf.clusterVariants || {};
    if (!variants.t) return null; // horneada antes de que existiera la variante con UV
    if (mesh._exportTex && mesh._exportTex.size === S && mesh._exportTex.src === T) return mesh._exportTex;
    const texels = new Float32Array(S * S * T.layers * 3);
    for (let l = 0; l < T.layers; l++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const x0 = Math.floor(x * T.width / S), x1 = Math.max(x0 + 1, Math.floor((x + 1) * T.width / S));
      const y0 = Math.floor(y * T.height / S), y1 = Math.max(y0 + 1, Math.floor((y + 1) * T.height / S));
      const acc = [0, 0, 0];
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const o = 4 * (xx + T.width * (yy + T.height * l));
        for (let c = 0; c < 3; c++) acc[c] += T.pixels[o + c];
      }
      const n = (x1 - x0) * (y1 - y0) * 255, k = 3 * (x + S * (y + S * l));
      for (let c = 0; c < 3; c++) texels[k + c] = acc[c] / n;
    }
    mesh._exportTex = { size: S, layers: T.layers, texels, src: T };
    return mesh._exportTex;
  }

  // Arma el "GLSL completo" de la escena: { code, msg, kind }, o { error } si no se puede.
  // infos: lo que da getMeshShaderInfos() en app.js (se completa acá con los datos de exportación).
  function buildFullGLSL(scene, infos, { manualEditMode = false } = {}) {
    const usedIds = [...new Set(scene.nodes.filter(n => n.enabled && n.type === 'mesh').map(n => n.meshId))];
    const counts = [];   // mallas como triángulos
    const neurals = [];  // mallas como red
    const tooBig = [];
    for (const id of usedIds) {
      const mesh = MeshStore.get(id);
      if (!mesh) continue; // malla quitada: el generador emite 1000.0
      const sym = symmetryForExport(mesh);
      // Textura reducida dentro del GLSL (solo sin simetría: la cuña lleva los colores muestreados)
      const tex = textureForExport(mesh, sym);
      // Normales y/o colores del archivo: la variante con los vértices partidos (más código, misma distancia)
      const vkey = (mesh.shading === 'file' ? 'n' : '') + (tex ? 't' : mesh.colorMode === 'file' ? 'c' : '');
      const pick = (base, variants) => (vkey && variants && variants[vkey]) || base;
      const inst = sym ? null : instancesForExport(mesh);
      const cl = sym ? pick(sym.cluster, sym.variants) : inst ? inst.cluster : mesh.sdf.status === 'ready' ? pick(mesh.sdf.cluster, mesh.sdf.clusterVariants) : null;
      const closed = cl && !cl.openEdges && !cl.nonManifoldEdges;
      const n = closed ? cl.triangles.length / 3 : ShaderGenerator.countMeshTriangles(MeshStore.getLocalPositions(id));
      const max = closed ? FULL_GLSL_MAX_CLUSTER_TRIANGLES : FULL_GLSL_MAX_TRIANGLES;
      if (n <= max) {
        infos[id].neural = null; // exacta antes que la red
        if (closed) infos[id].clusterMesh = cl;
        if (sym) infos[id].symmetry = sym.symmetry;
        else if (inst) infos[id].instances = inst.instances;
        if (closed && tex && cl.vertexUVs) infos[id].exportTexture = tex;
        else infos[id].triangles = MeshStore.getLocalPositions(id); // origen en el centro del bbox, como sdMesh_<id>
        counts.push({ name: mesh.name, n, closed, sym: sym && sym.symmetry, inst: inst && inst.instances });
      } else if (mesh.neural.status === 'ready') {
        neurals.push(mesh);
      } else {
        tooBig.push({ name: mesh.name, n, max });
      }
    }

    if (tooBig.length) {
      return { error: `No se exporta: ${tooBig.map(c => `'${c.name}' tiene ${formatCount(c.n)} triángulos (máximo ${formatCount(c.max)} exactos)`).join(', ')}. Entrená su red neuronal (sección 5 de la malla): se exporta aproximada.` };
    }

    const code = generateMasterShader(scene, { meshes: infos, meshMode: 'export' });
    const total = counts.reduce((s, c) => s + c.n, 0);
    const notes = [];
    if (neurals.length) notes.push(`${neurals.map(m => `'${m.name}'`).join(', ')} como red neuronal (aproximada: tiene más triángulos de los que entran exactos)`);
    const approxSym = counts.some(c => c.sym && c.sym.maxErr > SYMMETRY_EXACT_REL * c.sym.size);
    if (counts.length) notes.push(`${counts.length === 1 ? 'malla' : 'mallas'} como ${formatCount(total)} triángulos${approxSym ? '' : ' exactos'}`);
    for (const c of counts.filter(c => c.sym)) {
      const S = c.sym, exact = S.maxErr <= SYMMETRY_EXACT_REL * S.size;
      notes.push(`'${c.name}' plegada por simetría (${S.copies} copias: ${formatCount(S.keptTriangles)} de ${formatCount(S.totalTriangles)} triángulos)${exact ? '' : `, error máx. ${(100 * S.maxErr / S.size).toFixed(2)} % del tamaño`}`);
    }
    for (const c of counts.filter(c => c.inst)) {
      notes.push(`'${c.name}' como ${c.inst.list.length} copias de ${c.inst.prototypes} piezas (${formatCount(c.inst.uniqueTriangles)} de ${formatCount(c.inst.totalTriangles)} triángulos en el código)`);
    }
    if (counts.some(c => !c.closed)) notes.push('alguna malla no es cerrada: se usa el winding number sobre todos los triángulos (más lento)');
    if (total > FULL_GLSL_WARN_TRIANGLES) notes.push(`puede tardar ${total > 1500 ? 'medio minuto' : total > 800 ? 'unos 10-15 s' : 'varios segundos'} en compilar`);
    if (manualEditMode) notes.push('ojo: se generó desde la escena, sin tus cambios de Edición Manual');
    const kind = total > FULL_GLSL_WARN_TRIANGLES || manualEditMode ? 'warn' : 'ok';
    const msg = `GLSL completo (GLSL ES 1.00, ${formatBytes(code.length)})${notes.length ? ': ' + notes.join(' · ') : ''}`;
    return { code, msg, kind };
  }

  return {
    FULL_GLSL_MAX_TRIANGLES,
    FULL_GLSL_MAX_CLUSTER_TRIANGLES,
    SYMMETRY_EXACT_REL,
    SYMMETRY_COLOR_MAX,
    symmetryForExport,
    buildFullGLSL
  };
})();
