// ============================================================================
// IQ-SDF SUPREME ENGINE — Almacén de mallas importadas (GLB / OBJ / STL)
// Vive fuera de `scene` a propósito: las escenas se clonan con JSON y cambian
// con los presets; las mallas (arrays grandes) persisten aparte.
// No depende de three.js: los triángulos llegan ya parseados desde mesh-import.js.
// ============================================================================

  const meshes = [];   // en orden de importación
  const listeners = [];

  // Formato -> eje "arriba" por defecto. Blender exporta GLB/OBJ con Y arriba y STL con Z arriba.
  const DEFAULT_UP_AXIS = { glb: 'y', obj: 'y', stl: 'z' };

  // Vóxeles del eje más largo de la grilla SDF.
  const SDF_RESOLUTIONS = [32, 64, 96, 128, 192, 256];
  const DEFAULT_SDF_RESOLUTION = 64;

  // Red neuronal (SIREN) para exportar a GLSL puro: ancho x capas ocultas extra, iteraciones.
  const NEURAL_QUALITIES = {
    fast: { label: 'Rápida (16×2, borrador)', width: 16, hidden: 2, iterations: 4000 },
    normal: { label: 'Normal (24×2)', width: 24, hidden: 2, iterations: 6000 },
    high: { label: 'Alta (32×2)', width: 32, hidden: 2, iterations: 8000 },
    // Más pasos y 20 % de las muestras de superficie sobre las aristas vivas (donde la red redondea).
    // Mismo tamaño que Alta: el shader compila igual de rápido, solo tarda más en entrenar.
    max: { label: 'Máxima (32×2, aristas)', width: 32, hidden: 2, iterations: 16000, edgeFraction: 0.2 },
    // Red más grande y el doble de pasos: en el blob, error máx. -20 % y medio -6 % frente a Máxima,
    // a cambio de ~4× de entrenamiento (~6 min) y ~2 s de compilación (medido 2026-11-30).
    ultra: { label: 'Ultra (48×3, aristas, lenta)', width: 48, hidden: 3, iterations: 30000, edgeFraction: 0.2 }
  };
  const DEFAULT_NEURAL_QUALITY = 'normal';

  // Conversión a Y arriba (convención del editor): Blender Z-up (x, y, z) -> (x, z, -y).
  function toEditorSpace(x, y, z, upAxis) {
    return upAxis === 'z' ? [x, z, -y] : [x, y, z];
  }

  function computeBBox(positions, upAxis) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      const p = toEditorSpace(positions[i], positions[i + 1], positions[i + 2], upAxis);
      for (let k = 0; k < 3; k++) {
        if (p[k] < min[k]) min[k] = p[k];
        if (p[k] > max[k]) max[k] = p[k];
      }
    }
    const xyz = a => ({ x: a[0], y: a[1], z: a[2] });
    return {
      min: xyz(min),
      max: xyz(max),
      size: xyz(max.map((v, k) => v - min[k])),
      center: xyz(max.map((v, k) => (v + min[k]) / 2))
    };
  }

  // Colores por esquina (sRGB 0..1): si son todos iguales no hace falta llevarlos al shader, alcanza
  // con el color del nodo. Devuelve { colors (o null si es uniforme), uniform: '#rrggbb' o null }.
  function splitColors(colors) {
    if (!colors || !colors.length) return { colors: null, uniform: null };
    const hex = (r, g, b) => '#' + [r, g, b].map(c => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('');
    for (let i = 3; i < colors.length; i++) {
      if (Math.abs(colors[i] - colors[i % 3]) > 1 / 512) return { colors, uniform: null };
    }
    return { colors: null, uniform: hex(colors[0], colors[1], colors[2]) };
  }

  function meanOf(colors) {
    const m = [0, 0, 0];
    for (let i = 0; i < colors.length; i++) m[i % 3] += colors[i];
    return m.map(v => v / (colors.length / 3));
  }

  function notify() {
    listeners.forEach(fn => fn());
  }

  /**
   * data = { name, format: 'glb'|'obj'|'stl', fileSize, positions: Float32Array (triángulos
   *          sin indexar, en coordenadas de mundo del archivo), normals, colors (por esquina o null),
   *          meshCount, warnings[] }
   */
  // saved (opcional): el estado guardado en un proyecto (ver serialize): mismo id, ajustes y red
  function add(data, saved = null) {
    const upAxis = DEFAULT_UP_AXIS[data.format] || 'y';
    // Con textura los colores van siempre (el shader los multiplica por ella)
    const { colors, uniform } = data.texture ? { colors: data.colors, uniform: null } : splitColors(data.colors);
    const mesh = {
      id: 'mesh_' + Math.random().toString(36).substring(2, 8),
      name: data.name,
      format: data.format,
      fileSize: data.fileSize || 0,
      positions: data.positions,
      // Normales de vértice del archivo, una por esquina (mismo orden que positions), o null
      normals: data.normals || null,
      // Colores del archivo por esquina (sRGB 0..1, mismo orden que positions) si varían, o null;
      // uniformColor: '#rrggbb' si toda la malla tiene un solo color (se usa como color del nodo)
      colors,
      uniformColor: uniform,
      // 'file' = colores del archivo (vista exacta y "GLSL completo" por clusters) | 'node' = color del nodo
      colorMode: colors ? 'file' : 'node',
      // Textura de color (solo el editor; ver mesh-import.js): uvs (2 por esquina), triLayers (capa por
      // triángulo, -1 = sin textura), texture { width, height, layers, pixels } y exportColors (colores
      // con la textura muestreada en las esquinas, para el "GLSL completo"); null sin textura
      uvs: data.texture ? data.uvs : null,
      triLayers: data.texture ? data.triLayers : null,
      texture: data.texture || null,
      exportColors: data.texture ? data.exportColors : null,
      // Color medio (sRGB 0..1): el que toma el shader lejos de la superficie
      meanColor: colors ? meanOf(colors) : null,
      triangleCount: data.positions.length / 9,
      meshCount: data.meshCount,
      warnings: data.warnings || [],
      upAxis,
      bbox: computeBBox(data.positions, upAxis),
      sdfResolution: DEFAULT_SDF_RESOLUTION,
      // status: 'idle' | 'baking' | 'ready' | 'error'
      // ready: { dims: [nx,ny,nz], min: {x,y,z} (editor), voxel, data: Float32Array, ms,
      //          exact: { data, width, height, nodeCount, triBase, triCount, openEdges, nonManifoldEdges },
      //          cluster: { vertices, vertexNormals, triangles, clusters, openEdges, nonManifoldEdges } (buildClusteredMesh, espacio local; "GLSL completo") }
      sdf: { status: 'idle', progress: 0 },
      // Red neuronal: no se entrena sola (tarda decenas de segundos), solo con "Entrenar".
      // status: 'idle' | 'training' | 'ready' | 'error'
      // ready: { layers, scale, band, lipschitz, metrics, arch, quality, ms }
      neuralQuality: DEFAULT_NEURAL_QUALITY,
      neural: { status: 'idle', progress: 0 },
      // Qué dibuja el editor: 'exact' (triángulos exactos, BVH en textura) | 'grid' (solo la grilla 3D) | 'neural' (la red, como se exporta)
      view: 'exact',
      // "GLSL completo" plegado por simetría (sdf.symmetric): 'auto' = solo si es exacta, 'on', 'off'
      symmetryExport: 'auto',
      instanceExport: 'auto',
      // Textura dentro del "GLSL completo": lado de la textura reducida (16/32/64) o 0 = solo colores en los
      // vértices. Cuesta compilación: textura.glb (2 capas) 3 s sin, 5 s a 16, 11 s a 32 (Chrome/D3D11)
      textureExport: 16,
      // Rellenar los agujeros al hornear (bordes abiertos: escaneos, caras faltantes). El archivo no cambia.
      closeHoles: true,
      // Sombreado (vista exacta y "GLSL completo" por clusters; no cambia la distancia):
      // 'auto' = normales de vértice interpoladas salvo en aristas vivas (> 30°, como "Smooth by Angle"),
      // 'smooth' = siempre interpoladas ("Shade Smooth"), 'flat' = normal de la geometría (caras planas)
      shading: data.normals ? 'file' : 'auto'
    };
    if (saved) restoreSettings(mesh, saved);
    meshes.push(mesh);
    notify();
    return mesh;
  }

  // Saca la malla de la lista y la devuelve con su posición ({ mesh, index }), o null. Los datos
  // siguen en el objeto: deshacer la vuelve a poner con restore (app-meshes.js, papelera).
  function remove(id) {
    const i = meshes.findIndex(m => m.id === id);
    if (i < 0) return null;
    const [mesh] = meshes.splice(i, 1);
    notify();
    return { mesh, index: i };
  }

  // Vuelve a poner una malla quitada con remove, con su mismo id y en su posición (o al final).
  function restore(mesh, index = meshes.length) {
    if (meshes.some(m => m.id === mesh.id)) return;
    meshes.splice(Math.min(Math.max(0, index), meshes.length), 0, mesh);
    notify();
  }

  // Cambiar el eje invalida el SDF (quien escucha onChange debe regenerarlo).
  function setUpAxis(id, upAxis) {
    const mesh = get(id);
    if (!mesh || mesh.upAxis === upAxis) return;
    mesh.upAxis = upAxis;
    mesh.bbox = computeBBox(mesh.positions, upAxis);
    mesh.sdf = { status: 'idle', progress: 0 };
    mesh.neural = { status: 'idle', progress: 0 }; // la red aprendió la orientación anterior
    mesh.view = 'exact';
    notify();
  }

  function setSdfResolution(id, resolution) {
    const mesh = get(id);
    if (!mesh || mesh.sdfResolution === resolution) return;
    mesh.sdfResolution = resolution;
    mesh.sdf = { status: 'idle', progress: 0 };
    notify();
  }

  // patch se mezcla con el estado actual. silent: no avisar (para el progreso, que es frecuente).
  function setSdf(id, patch, { silent = false } = {}) {
    const mesh = get(id);
    if (!mesh) return;
    mesh.sdf = patch.status && patch.status !== mesh.sdf.status ? { ...patch } : { ...mesh.sdf, ...patch };
    if (!silent) notify();
  }

  function setNeural(id, patch, { silent = false } = {}) {
    const mesh = get(id);
    if (!mesh) return;
    mesh.neural = patch.status && patch.status !== mesh.neural.status ? { ...patch } : { ...mesh.neural, ...patch };
    if (mesh.neural.status !== 'ready' && mesh.view === 'neural') mesh.view = 'exact';
    if (!silent) notify();
  }

  // La calidad elegida se usa en el próximo entrenamiento; la red ya entrenada se conserva.
  function setNeuralQuality(id, quality) {
    const mesh = get(id);
    if (!mesh || !NEURAL_QUALITIES[quality] || mesh.neuralQuality === quality) return;
    mesh.neuralQuality = quality;
    notify();
  }

  function setView(id, view) {
    const mesh = get(id);
    if (!mesh || mesh.view === view) return;
    if (view === 'neural' && mesh.neural.status !== 'ready') return;
    mesh.view = view === 'neural' || view === 'grid' ? view : 'exact';
    notify();
  }

  function setShading(id, value) {
    const mesh = get(id);
    if (!mesh) return;
    mesh.shading = value === 'smooth' || value === 'flat' || (value === 'file' && mesh.normals) ? value : 'auto';
    notify();
  }

  function setColorMode(id, value) {
    const mesh = get(id);
    if (!mesh) return;
    mesh.colorMode = value === 'file' && mesh.colors ? 'file' : 'node';
    notify();
  }

  // Cambia la malla que se hornea: SDF y red de nuevo
  function setCloseHoles(id, value) {
    const mesh = get(id);
    if (!mesh || mesh.closeHoles === !!value) return;
    mesh.closeHoles = !!value;
    mesh.sdf = { status: 'idle', progress: 0 };
    mesh.neural = { status: 'idle', progress: 0 };
    if (mesh.view === 'neural') mesh.view = 'exact';
    notify();
  }

  function setTextureExport(id, value) {
    const mesh = get(id);
    if (!mesh) return;
    mesh.textureExport = [0, 16, 32, 64].includes(Number(value)) ? Number(value) : 16;
    notify();
  }

  function setInstanceExport(id, value) {
    const mesh = get(id);
    if (!mesh) return;
    mesh.instanceExport = value === 'off' ? 'off' : 'auto';
    notify();
  }

  function setSymmetryExport(id, value) {
    const mesh = get(id);
    if (!mesh) return;
    mesh.symmetryExport = value === 'on' || value === 'off' ? value : 'auto';
    notify();
  }

  // Copia de los triángulos en coordenadas del editor (con la conversión de eje aplicada).
  function getEditorPositions(id) {
    const mesh = get(id);
    if (!mesh) return null;
    const src = mesh.positions;
    const out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) {
      const p = toEditorSpace(src[i], src[i + 1], src[i + 2], mesh.upAxis);
      out[i] = p[0];
      out[i + 1] = p[1];
      out[i + 2] = p[2];
    }
    return out;
  }

  // Normales del archivo en coordenadas del editor (misma rotación de eje que las posiciones), o null.
  function getEditorNormals(id) {
    const mesh = get(id);
    if (!mesh || !mesh.normals) return null;
    const src = mesh.normals;
    const out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) {
      const n = toEditorSpace(src[i], src[i + 1], src[i + 2], mesh.upAxis);
      out[i] = n[0];
      out[i + 1] = n[1];
      out[i + 2] = n[2];
    }
    return out;
  }

  // Copia en el espacio local del nodo malla: coordenadas del editor menos el centro del bbox.
  function getLocalPositions(id) {
    const mesh = get(id);
    const out = getEditorPositions(id);
    if (!out) return null;
    const c = mesh.bbox.center;
    for (let i = 0; i < out.length; i += 3) {
      out[i] -= c.x;
      out[i + 1] -= c.y;
      out[i + 2] -= c.z;
    }
    return out;
  }

  function get(id) {
    return meshes.find(m => m.id === id) || null;
  }

  // Ajustes que se guardan en un proyecto (.sdfproj). El SDF no: se vuelve a hornear al abrir.
  const SAVED_SETTINGS = ['upAxis', 'sdfResolution', 'neuralQuality', 'view', 'symmetryExport', 'instanceExport', 'textureExport', 'closeHoles', 'shading', 'colorMode'];

  /** Lo que hace falta para recrear la malla: los datos del archivo + ajustes + la red si está entrenada. */
  function serialize(id) {
    const m = get(id);
    if (!m) return null;
    const settings = {};
    SAVED_SETTINGS.forEach(k => { settings[k] = m[k]; });
    let neural = null;
    if (m.neural.status === 'ready') {
      const { status, progress, phase, ...rest } = m.neural;
      neural = rest;
    }
    return {
      data: {
        name: m.name, format: m.format, fileSize: m.fileSize, meshCount: m.meshCount, warnings: m.warnings,
        positions: m.positions, normals: m.normals,
        // colors: los del archivo (uniformes o no); add() los vuelve a separar igual que al importar
        colors: m.colors || (m.uniformColor ? uniformToColors(m.uniformColor, m.positions.length) : null),
        uvs: m.uvs, triLayers: m.triLayers, texture: m.texture, exportColors: m.exportColors
      },
      saved: { id: m.id, settings, neural }
    };
  }

  function uniformToColors(hex, n) {
    const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = rgb[i % 3];
    return out;
  }

  function restoreSettings(mesh, saved) {
    if (typeof saved.id === 'string' && /^mesh_[A-Za-z0-9_]+$/.test(saved.id) && !get(saved.id)) mesh.id = saved.id;
    const st = saved.settings || {};
    if (st.upAxis === 'y' || st.upAxis === 'z') { mesh.upAxis = st.upAxis; mesh.bbox = computeBBox(mesh.positions, mesh.upAxis); }
    if (SDF_RESOLUTIONS.includes(st.sdfResolution)) mesh.sdfResolution = st.sdfResolution;
    if (NEURAL_QUALITIES[st.neuralQuality]) mesh.neuralQuality = st.neuralQuality;
    if (st.symmetryExport === 'on' || st.symmetryExport === 'off') mesh.symmetryExport = st.symmetryExport;
    if (st.instanceExport === 'off') mesh.instanceExport = 'off';
    if ([0, 16, 32, 64].includes(st.textureExport)) mesh.textureExport = st.textureExport;
    if (typeof st.closeHoles === 'boolean') mesh.closeHoles = st.closeHoles;
    if (['smooth', 'flat', 'auto'].includes(st.shading) || (st.shading === 'file' && mesh.normals)) mesh.shading = st.shading;
    if (st.colorMode === 'node' || (st.colorMode === 'file' && mesh.colors)) mesh.colorMode = st.colorMode;
    if (saved.neural && Array.isArray(saved.neural.layers)) mesh.neural = { ...saved.neural, status: 'ready', progress: 1 };
    if (st.view === 'grid' || (st.view === 'neural' && mesh.neural.status === 'ready')) mesh.view = st.view;
  }

  // API del módulo (export default)
  const API = {
    add,
    serialize,
    remove,
    get,
    setUpAxis,
    setSdfResolution,
    setSdf,
    setNeural,
    setNeuralQuality,
    setView,
    setShading,
    setSymmetryExport,
    setInstanceExport,
    setTextureExport,
    setCloseHoles,
    setColorMode,
    getEditorPositions,
    getEditorNormals,
    getLocalPositions,
    SDF_RESOLUTIONS,
    NEURAL_QUALITIES,
    list: () => meshes.slice(),
    restore,
    onChange: fn => listeners.push(fn),
    computeBBox
  };
  export default API;
  export { add, serialize, remove, restore, get, setUpAxis, setSdfResolution, setSdf, setNeural, setNeuralQuality, setView, setShading, setSymmetryExport, setInstanceExport, setTextureExport, setCloseHoles, setColorMode, getEditorPositions, getEditorNormals, getLocalPositions, SDF_RESOLUTIONS, NEURAL_QUALITIES, computeBBox };
