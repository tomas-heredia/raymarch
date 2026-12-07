// ============================================================================
// IQ-SDF SUPREME ENGINE — Web Worker: malla -> SDF en grilla 3D + datos exactos
//
// Arma el BVH y las pseudo-normales de mesh-exact-data.js (sin dependencias, así el
// horneado funciona sin conexión) y con ellos:
//   - la grilla: distancia exacta y signo por pseudo-normal en cada vóxel, idénticos
//     a los que calcula el shader (en la vista exacta la grilla solo acelera de lejos);
//   - los datos exactos que el renderer sube como textura RGBA32F (uMeshData_<id>).
//
// exact.fits = false: la textura no entra en la GPU (maxTextureSize, del mensaje): exact.data llega null.
// Mensaje de entrada: { jobId, maxTextureSize, closeHoles (rellenar agujeros: ver fillHoles), positions: Float32Array (triángulos sin indexar, en
//   coordenadas del editor), normals / colors: Float32Array (normal / color sRGB del archivo por esquina) o null,
//   resolution: vóxeles del eje más largo }
// Mensajes de salida:
//   { type: 'progress', jobId, progress: 0..1 }
//   { type: 'done', jobId, data: Float32Array, dims: [nx, ny, nz], min: {x,y,z}, voxel, ms,
//     exact: resultado de buildExactData (BVH + triángulos para la distancia exacta en GPU),
//     cluster: resultado de buildClusteredMesh en espacio local (para el "GLSL completo"; null con más
//       de CLUSTER_MAX_TRIANGLES: no entraría exacta),
//     clusterVariants: buildClusterVariants (claves 'n', 'c', 'nc': con normales y/o colores del archivo),
//     symmetric: resultado de buildSymmetricClusterMesh (cuña + variantes + simetría con su error) o null }
//   { type: 'error', jobId, message }
// data[x + nx * (y + ny * z)] = distancia con signo (negativa adentro) en el punto
//   min + (x, y, z) * voxel, en coordenadas del editor.
// ============================================================================

import { buildExactData, createSignedDistance, buildClusteredMesh, buildClusterVariants, buildSymmetricClusterMesh, buildInstancedClusterMesh } from './mesh-exact-data.js';

// "GLSL completo" exacto por clusters: hasta 2048 triángulos en GLSL ES 1.00, y en Shadertoy lo que entre
// en el tope de arrays (ARRAY_BUDGET: unos 3000 triángulos; ver clusterArrayCost en shader-mesh.js).
// Más grande no se exporta exacta, así que no se arman los clusters (con millones de triángulos son
// decenas de segundos). La simetría sí puede servir mientras la cuña entre (hasta 64 copias).
const CLUSTER_MAX_TRIANGLES = 4096;
const SYMMETRY_MAX_TRIANGLES = 2048 * 64;

// Margen alrededor del bounding box, en fracción del eje más largo.
const MARGIN_FRACTION = 0.1;

function computeBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max };
}

function bake({ jobId, positions, normals, colors, tex, resolution, maxTextureSize, closeHoles = false }) {
  const t0 = performance.now();
  const res = Math.max(8, Math.min(256, Math.round(resolution) || 64));

  const { min, max } = computeBounds(positions);
  const size = max.map((v, k) => v - min[k]);
  const maxDim = Math.max(...size);
  if (!(maxDim > 0)) throw new Error('La malla no tiene volumen (todos los vértices coinciden).');

  // Vóxel cúbico: el eje más largo (con margen a ambos lados) queda con `res` muestras.
  const margin = maxDim * MARGIN_FRACTION;
  const voxel = (maxDim + 2 * margin) / (res - 1);
  const dims = size.map(s => Math.min(res, Math.ceil((s + 2 * margin) / voxel) + 1));
  // Centrar la grilla sobre el bbox en cada eje (los ejes cortos sobran un poco de margen).
  const gmin = size.map((s, k) => min[k] + s / 2 - ((dims[k] - 1) * voxel) / 2);

  // Con normales del archivo, cada triángulo lleva además sus 3 normales de esquina (sombreado);
  // con colores, el color de cada esquina va en el .w de sus texels
  // con textura (tex: { uvs, triLayers, exportColors }), 2 texels más: UV, capa y densidad de UV
  const exact = buildExactData(positions, undefined, { cornerNormals: normals, cornerColors: colors,
    cornerUVs: tex ? tex.uvs : null, triLayers: tex ? tex.triLayers : null, maxTextureSize, closeHoles });
  // El "GLSL completo" no lleva texturas: sus colores ya traen la textura muestreada en las esquinas
  const exportColors = tex ? tex.exportColors : colors;
  const signedDistance = createSignedDistance(exact);

  // Para el "GLSL completo": malla indexada en clusters, en espacio local (origen = centro del bbox)
  const local = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) local[i + k] = positions[i + k] - (min[k] + max[k]) / 2;
  }
  const tris = exact.triCount;
  const cluster = tris <= CLUSTER_MAX_TRIANGLES ? buildClusteredMesh(local, undefined, { closeHoles }) : null;
  // Con normales y/o colores del archivo: más vértices (uno por posición, normal y color)
  // Con textura, además 't'/'nt': color base + UV por vértice (la textura reducida va en el GLSL)
  const clusterVariants = cluster ? buildClusterVariants(local, undefined, { cornerNormals: normals, cornerColors: exportColors, closeHoles,
    texture: tex ? { cornerUVs: tex.uvs, triLayers: tex.triLayers, baseColors: colors } : null }) : {};
  // Versión plegada por simetría (null si no hay): mucho menos código, con el error medido
  const symmetric = tris <= SYMMETRY_MAX_TRIANGLES ? buildSymmetricClusterMesh(local, undefined, { cornerNormals: normals, cornerColors: exportColors, closeHoles }) : null;
  // Piezas repetidas (copias rígidas): cada pieza distinta una sola vez; null si no hay o no conviene
  const instanced = tris <= SYMMETRY_MAX_TRIANGLES ? buildInstancedClusterMesh(local) : null;

  const [nx, ny, nz] = dims;
  const data = new Float32Array(nx * ny * nz);
  let lastReport = 0;

  // El SDF es 1-Lipschitz: |d| del vóxel vecino + un vóxel acota |d| del siguiente.
  // Esa cota poda casi todo el BVH y el resultado es idéntico (signedDistance la verifica).
  const step = voxel * 1.0001;
  for (let z = 0; z < nz; z++) {
    const pz = gmin[2] + z * voxel;
    for (let y = 0; y < ny; y++) {
      const py = gmin[1] + y * voxel;
      const row = nx * (y + ny * z);
      // Primer vóxel de la fila: vecino en y (misma z) o en z
      let prev = y > 0 ? Math.abs(data[row - nx]) : z > 0 ? Math.abs(data[row - nx * ny]) : Infinity;
      for (let x = 0; x < nx; x++) {
        const d = signedDistance(gmin[0] + x * voxel, py, pz, prev + step);
        data[row + x] = d;
        prev = Math.abs(d);
      }
    }
    const now = performance.now();
    if (now - lastReport > 100) {
      lastReport = now;
      self.postMessage({ type: 'progress', jobId, progress: (z + 1) / nz });
    }
  }

  // Datos exactos que no entran como textura: ya hornearon la grilla; no hace falta mandarlos
  if (!exact.fits) exact.data = null;
  return {
    data,
    exact,
    cluster,
    clusterVariants,
    symmetric,
    instanced,
    dims,
    min: { x: gmin[0], y: gmin[1], z: gmin[2] },
    voxel,
    ms: Math.round(performance.now() - t0)
  };
}

self.onmessage = e => {
  const { jobId } = e.data;
  try {
    const result = bake(e.data);
    const c = result.cluster;
    const transfer = [result.data.buffer];
    if (result.exact.data) transfer.push(result.exact.data.buffer);
    if (c) transfer.push(c.vertices.buffer, c.vertexNormals.buffer, c.triangles.buffer, c.clusters.buffer);
    self.postMessage({ type: 'done', jobId, ...result }, transfer);
    // (clusterVariants y symmetric viajan copiados: son chicos)
  } catch (err) {
    self.postMessage({ type: 'error', jobId, message: String(err && err.message || err) });
  }
};
