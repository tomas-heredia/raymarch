// ============================================================================
// Qué lleva el "⬇ GLSL completo" de cada malla (triángulos exactos, simetría, copias, textura reducida
// o red neuronal) y el armado del shader con sus notas. Sin DOM: app.js lo llama y muestra el resultado.
// window.SDFFullGLSL; cargar después de shader-generator.js, mesh-store.js y ui-rows.js.
// ============================================================================

import { generateMasterShader } from './shader-generator.js';
import { ARRAY_BUDGET, clusterArrayCost } from './shader-mesh.js';
import { formatCount, formatBytes } from './ui-rows.js';
import MeshStore from './mesh-store.js';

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

  // Destinos del "GLSL completo":
  //  - 'webgl1': GLSL ES 1.00 con main() y uniforms time/resolution (editores WebGL1 que anteponen su
  //    encabezado). Tablas de datos como árboles de if (1.00 no tiene arrays con valores iniciales).
  //  - 'shadertoy': GLSL ES 3.00 con mainImage, iTime e iResolution. Tablas como arrays const
  //    empaquetados (vec4/uvec4/ivec4): mismos números, mismo resultado, ~45 % menos código y
  //    compila en segundos en vez de decenas de segundos (ver ARRAY_BUDGET en shader-mesh.js).
  const FULL_GLSL_TARGETS = {
    webgl1: { label: 'GLSL ES 1.00 (WebGL1)', file: 'sdf-shader-completo.frag' },
    shadertoy: { label: 'Shadertoy (GLSL ES 3.00)', file: 'sdf-shadertoy.glsl' }
  };

  // El código de Shadertoy envuelto como lo compila Shadertoy (para medir la compilación acá)
  function wrapShadertoy(code) {
    return `#version 300 es
precision highp float;
precision highp int;
uniform vec3 iResolution;
uniform float iTime;
uniform int iFrame;
out vec4 shadertoyOut;
${code}
void main(void) { mainImage(shadertoyOut, gl_FragCoord.xy); }`;
  }

  // Arma el "GLSL completo" de la escena: { code, msg, kind, target }, o { error } si no se puede.
  // infos: lo que da getMeshShaderInfos() en app.js (se completa acá con los datos de exportación).
  function buildFullGLSL(scene, infos, { manualEditMode = false, target = 'webgl1' } = {}) {
    const shadertoy = target === 'shadertoy';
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
      // Shadertoy: una malla cerrada de más de 2048 triángulos también va exacta si sus tablas entran
      // en el tope de arrays (no hay árboles de if que compilar: el costo es el tamaño de los arrays)
      const cost = closed ? clusterArrayCost(cl, { texels: tex && cl.vertexUVs ? tex.size * tex.size * tex.layers : 0, instances: inst ? inst.instances.list.length : 0 }) : 0;
      const fitsArrays = shadertoy && closed && cost <= ARRAY_BUDGET;
      if (n <= max || fitsArrays) {
        infos[id].neural = null; // exacta antes que la red
        if (closed) infos[id].clusterMesh = cl;
        if (sym) infos[id].symmetry = sym.symmetry;
        else if (inst) infos[id].instances = inst.instances;
        if (closed && tex && cl.vertexUVs) infos[id].exportTexture = tex;
        else infos[id].triangles = MeshStore.getLocalPositions(id); // origen en el centro del bbox, como sdMesh_<id>
        counts.push({ id, mesh, name: mesh.name, n, closed, cost, big: n > max, sym: sym && sym.symmetry, inst: inst && inst.instances });
      } else if (mesh.neural.status === 'ready') {
        neurals.push(mesh);
      } else {
        tooBig.push({ name: mesh.name, n, max, cost: shadertoy && closed ? cost : 0 });
      }
    }
    // Shadertoy: las mallas de más de 2048 triángulos solo valen exactas si TODA la escena entra en el tope
    // (si no, el generador las pasaría a árboles de if: decenas de segundos). Se bajan de la más grande a
    // la más chica: a la red si está entrenada, si no no se exporta.
    if (shadertoy) {
      let total = counts.reduce((sum, c) => sum + c.cost, 0);
      for (const c of counts.filter(c => c.big).sort((a, b) => b.cost - a.cost)) {
        if (total <= ARRAY_BUDGET) break;
        total -= c.cost;
        counts.splice(counts.indexOf(c), 1);
        delete infos[c.id].clusterMesh; delete infos[c.id].symmetry; delete infos[c.id].instances; delete infos[c.id].exportTexture; delete infos[c.id].triangles;
        if (c.mesh.neural.status === 'ready') { infos[c.id].neural = c.mesh.neural; neurals.push(c.mesh); }
        else tooBig.push({ name: c.name, n: c.n, max: FULL_GLSL_MAX_CLUSTER_TRIANGLES, cost: c.cost, scene: true });
      }
    }

    if (tooBig.length) {
      const why = c => c.scene ? `'${c.name}' (${formatCount(c.n)} triángulos) no entra junto con el resto de la escena en el tope de arrays de Shadertoy`
        : c.cost ? `'${c.name}' tiene ${formatCount(c.n)} triángulos: sus tablas ocupan ${formatCount(c.cost)} vec4 y en Shadertoy entran ${formatCount(ARRAY_BUDGET)} (más no compila bien en Windows)`
        : `'${c.name}' tiene ${formatCount(c.n)} triángulos (máximo ${formatCount(c.max)} exactos)`;
      return { error: `No se exporta: ${tooBig.map(why).join(', ')}. Entrená su red neuronal (sección 5 de la malla): se exporta aproximada.` };
    }

    const stats = {};
    const code = generateMasterShader(scene, { meshes: infos, meshMode: 'export', target: shadertoy ? 'shadertoy' : undefined, stats });
    // Shadertoy: mallas cuyas tablas no entraron en el tope de arrays (van como árboles de if)
    const trees = shadertoy ? (stats.treeMeshes || []).map(id => MeshStore.get(id)).filter(Boolean) : [];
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
    if (shadertoy && counts.length && !trees.length) notes.push(`tablas en arrays const (${formatCount(stats.arrayElements || 0)} vec4)`);
    if (trees.length) notes.push(`${trees.map(m => `'${m.name}'`).join(', ')} con tablas de if (la escena pasa el tope de arrays que compila bien en Windows)`);
    // Compilación: árboles de if ~10 ms por triángulo; arrays ~0,75 ms por vec4 (Chrome/D3D11)
    const treeTris = shadertoy ? counts.filter(c => trees.some(m => m.name === c.name)).reduce((sum, c) => sum + c.n, 0) : total;
    const slow = treeTris > FULL_GLSL_WARN_TRIANGLES;
    if (slow) notes.push(`puede tardar ${treeTris > 1500 ? 'medio minuto' : treeTris > 800 ? 'unos 10-15 s' : 'varios segundos'} en compilar`);
    if (manualEditMode) notes.push('ojo: se generó desde la escena, sin tus cambios de Edición Manual');
    const kind = slow || manualEditMode ? 'warn' : 'ok';
    const msg = `GLSL completo (${FULL_GLSL_TARGETS[shadertoy ? 'shadertoy' : 'webgl1'].label}, ${formatBytes(code.length)})${notes.length ? ': ' + notes.join(' · ') : ''}`;
    return { code, msg, kind, target: shadertoy ? 'shadertoy' : 'webgl1' };
  }

  // API del módulo. También queda en window.SDFFullGLSL mientras haya scripts clásicos que la lean.
  const API = {
    FULL_GLSL_MAX_TRIANGLES,
    FULL_GLSL_MAX_CLUSTER_TRIANGLES,
    SYMMETRY_EXACT_REL,
    SYMMETRY_COLOR_MAX,
    FULL_GLSL_TARGETS,
    wrapShadertoy,
    symmetryForExport,
    buildFullGLSL
  };
  window.SDFFullGLSL = API;
  export default API;
  export { FULL_GLSL_MAX_TRIANGLES, FULL_GLSL_MAX_CLUSTER_TRIANGLES, SYMMETRY_EXACT_REL, SYMMETRY_COLOR_MAX, FULL_GLSL_TARGETS, wrapShadertoy, symmetryForExport, buildFullGLSL };
