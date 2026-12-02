// ============================================================================
// IQ-SDF SUPREME ENGINE — Importación de mallas GLB / OBJ / STL (ES module)
// three.js se usa SOLO por sus loaders y se resuelve con el import map de index.html.
// app.js carga este módulo con import() recién al importar el primer archivo, así el
// resto del editor sigue funcionando desde file:// sin descargar three.js.
// ============================================================================

import { Matrix3, Matrix4, Vector3, REVISION } from 'three';

// Lado máximo de las capas de textura (todas las texturas de una malla se escalan a un mismo tamaño
// para ir en un sampler2DArray): 2048 alcanza para la vista del editor y acota la memoria.
const MAX_TEXTURE_SIZE = 2048;
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

export const THREE_REVISION = REVISION;
export const SUPPORTED_EXTENSIONS = ['glb', 'obj', 'stl'];

export class MeshImportError extends Error {}

function extensionOf(fileName) {
  const m = /\.([^.]+)$/.exec(fileName || '');
  return m ? m[1].toLowerCase() : '';
}

function stripExtension(fileName) {
  return (fileName || 'malla').replace(/\.[^.]+$/, '');
}

async function loadRoot(file, format) {
  if (format === 'glb') {
    const buffer = await file.arrayBuffer();
    const magic = buffer.byteLength >= 4 ? new TextDecoder().decode(new Uint8Array(buffer, 0, 4)) : '';
    if (magic !== 'glTF') {
      throw new MeshImportError('El archivo no es un GLB válido (falta la cabecera "glTF").');
    }
    try {
      const gltf = await new GLTFLoader().parseAsync(buffer, '');
      return gltf.scene;
    } catch (err) {
      const msg = String(err && err.message || err);
      if (/DRACOLoader/i.test(msg)) {
        throw new MeshImportError('El GLB usa compresión Draco, que todavía no está soportada. En Blender, exportalo sin "Compression".');
      }
      if (/Meshopt/i.test(msg)) {
        throw new MeshImportError('El GLB usa compresión meshopt, que todavía no está soportada. Exportalo sin compresión.');
      }
      throw new MeshImportError(`No se pudo leer el GLB: ${msg}`);
    }
  }

  if (format === 'obj') {
    const text = await file.text();
    try {
      const root = new OBJLoader().parse(text);
      root.hasFileNormals = /^vn\s/m.test(text);
      return root;
    } catch (err) {
      throw new MeshImportError(`No se pudo leer el OBJ: ${err && err.message || err}`);
    }
  }

  if (format === 'stl') {
    const buffer = await file.arrayBuffer();
    try {
      const geometry = new STLLoader().parse(buffer);
      return { isFakeRoot: true, geometry };
    } catch (err) {
      throw new MeshImportError(`No se pudo leer el STL: ${err && err.message || err}`);
    }
  }

  throw new MeshImportError(`Formato no soportado: ".${format}".`);
}

// Recorre la jerarquía y junta [geometry, matriz de mundo] por cada instancia de malla.
function collectMeshes(root, warnings) {
  if (root.isFakeRoot) {
    return [{ geometry: root.geometry, matrix: new Matrix4(), material: null }];
  }

  root.updateMatrixWorld(true);
  const items = [];
  let skipped = 0;
  let skinned = false;

  root.traverse(obj => {
    if (obj.isMesh) {
      if (obj.isSkinnedMesh) skinned = true;
      if (obj.isInstancedMesh) {
        const inst = new Matrix4();
        for (let i = 0; i < obj.count; i++) {
          obj.getMatrixAt(i, inst);
          items.push({ geometry: obj.geometry, matrix: new Matrix4().multiplyMatrices(obj.matrixWorld, inst), material: obj.material });
        }
      } else {
        items.push({ geometry: obj.geometry, matrix: obj.matrixWorld.clone(), material: obj.material });
      }
    } else if (obj.isLine || obj.isPoints) {
      skipped++;
    }
  });

  if (skipped) warnings.push(`Se ignoraron ${skipped} objeto(s) de líneas o puntos (solo se usan triángulos).`);
  if (skinned) warnings.push('Hay mallas con esqueleto: se usa la pose de reposo, sin animación.');
  return items;
}

// Lineal -> sRGB (los loaders de three.js dejan los colores en lineal; el editor elige en sRGB)
function linearToSrgb(c) {
  c = Math.min(1, Math.max(0, c));
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

// Material que toca al índice i (con materiales múltiples, por los grupos de la geometría)
function materialAt(material, groups, i) {
  if (!Array.isArray(material)) return material || null;
  const g = groups.find(gr => i >= gr.start && i < gr.start + gr.count);
  return (g ? material[g.materialIndex] : material[0]) || null;
}

// Textura de color del material (glTF baseColorTexture -> material.map), si tiene imagen
function colorMapOf(m) {
  const map = m && m.map;
  return map && map.image && map.image.width > 0 ? map : null;
}

// Une todo en Float32Arrays de triángulos sin indexar, en coordenadas de mundo del archivo:
// positions, y normals (una por esquina, unitaria) si el archivo trae normales de vértice
// (fileNormals); si no, null. Una pieza sin normales en un archivo que sí trae deja (0, 0, 0):
// el horneado la completa con la normal de la cara (glTF pide sombreado plano en ese caso).
// colors: color por esquina en sRGB 0..1 (color del material × color de vértice), o null si
// todo es blanco y no hay texturas (el archivo no trae color: se usa el del nodo).
// Texturas (solo la de color): uvs (2 por esquina, con la transformación de la textura aplicada y
// v = 0 arriba de la imagen), triLayers (capa por triángulo, -1 = sin textura) y textures (los mapas,
// uno por capa); null si ningún material tiene textura.
function mergeTriangles(items, fileNormals) {
  let triangleCount = 0;
  for (const { geometry } of items) {
    const pos = geometry.getAttribute('position');
    if (!pos) continue;
    triangleCount += Math.floor((geometry.index ? geometry.index.count : pos.count) / 3);
  }
  const withNormals = fileNormals && items.some(({ geometry }) => geometry.getAttribute('normal'));

  const positions = new Float32Array(triangleCount * 9);
  const normals = withNormals ? new Float32Array(triangleCount * 9) : null;
  const colors = new Float32Array(triangleCount * 9);
  let anyColor = false;
  const uvs = new Float32Array(triangleCount * 6);
  const triLayers = new Int16Array(triangleCount).fill(-1);
  const textures = [];          // mapas, en orden de capa
  const layerOfImage = new Map(); // imagen -> capa (dos materiales con la misma imagen comparten capa)
  const uvv = new Vector3();
  const v = new Vector3();
  const nm = new Matrix3();
  let o = 0;
  for (const { geometry, matrix, material } of items) {
    const pos = geometry.getAttribute('position');
    if (!pos) continue;
    // Color de vértice: solo si el material lo usa (glTF COLOR_0 y OBJ 'v x y z r g b' lo activan)
    const mats = Array.isArray(material) ? material : [material];
    const col = mats.some(m => m && m.vertexColors) ? geometry.getAttribute('color') : null;
    const nrm = withNormals ? geometry.getAttribute('normal') : null;
    const index = geometry.index;
    const count = Math.floor((index ? index.count : pos.count) / 3) * 3;
    // Escala negativa (espejo): la matriz invierte el sentido de giro de los triángulos. glTF pide
    // dar vuelta el orden en ese caso (three.js solo lo compensa al dibujar), así que se intercambian
    // el 2º y 3er vértice para que las normales sigan apuntando hacia afuera.
    const mirrored = matrix.determinant() < 0;
    // Las normales se transforman con la inversa traspuesta (escalas no uniformes y espejos incluidos)
    if (nrm) nm.getNormalMatrix(matrix);
    for (let i = 0; i < count; i++) {
      const j = mirrored && i % 3 !== 0 ? i + (i % 3 === 1 ? 1 : -1) : i;
      const vi = index ? index.getX(j) : j;
      const mat = materialAt(material, geometry.groups, j);
      // Textura: la capa la decide la primera esquina (un triángulo es de un solo material)
      const map = colorMapOf(mat);
      const uvAttr = map ? geometry.getAttribute(map.channel ? 'uv' + map.channel : 'uv') : null;
      if (map && uvAttr) {
        const t = o / 9 | 0;
        if (o % 9 === 0) {
          let layer = layerOfImage.get(map.image);
          if (layer === undefined) {
            layer = textures.length;
            layerOfImage.set(map.image, layer);
            textures.push(map);
          }
          triLayers[t] = layer;
        }
        if (map.matrixAutoUpdate) map.updateMatrix(); // offset / repeat / rotation (KHR_texture_transform)
        uvv.set(uvAttr.getX(vi), uvAttr.getY(vi), 1).applyMatrix3(map.matrix);
        const c = (o % 9) / 3;
        uvs[6 * t + 2 * c] = uvv.x;
        uvs[6 * t + 2 * c + 1] = map.flipY ? 1 - uvv.y : uvv.y; // la imagen se sube sin dar vuelta
      }
      if (normals && nrm) {
        v.fromBufferAttribute(nrm, vi).applyMatrix3(nm).normalize();
        normals[o] = v.x;
        normals[o + 1] = v.y;
        normals[o + 2] = v.z;
      }
      let r = 1, g = 1, b = 1;
      const mc = mat && mat.color;
      if (mc) { r = mc.r; g = mc.g; b = mc.b; }
      if (col) { r *= col.getX(vi); g *= col.getY(vi); b *= col.getZ(vi); }
      colors[o] = linearToSrgb(r);
      colors[o + 1] = linearToSrgb(g);
      colors[o + 2] = linearToSrgb(b);
      if (colors[o] < 0.999 || colors[o + 1] < 0.999 || colors[o + 2] < 0.999) anyColor = true;
      v.fromBufferAttribute(pos, vi).applyMatrix4(matrix);
      positions[o++] = v.x;
      positions[o++] = v.y;
      positions[o++] = v.z;
    }
  }
  const textured = textures.length > 0;
  return {
    positions,
    normals,
    // Con textura los colores siempre van (aunque sean blancos): el shader los multiplica por ella
    colors: anyColor || textured ? colors : null,
    uvs: textured ? uvs : null,
    triLayers: textured ? triLayers : null,
    textures: textured ? textures : null
  };
}

// Las texturas de la malla en capas de un mismo tamaño (la más grande, con tope MAX_TEXTURE_SIZE):
// { width, height, layers, pixels: Uint8Array RGBA (sRGB), capa tras capa, fila 0 = arriba }.
function rasterizeTextures(maps, warnings) {
  let w = 1, h = 1;
  for (const m of maps) { w = Math.max(w, m.image.width); h = Math.max(h, m.image.height); }
  const big = Math.max(w, h);
  if (big > MAX_TEXTURE_SIZE) {
    warnings.push(`Texturas reducidas de ${w}×${h} a ${MAX_TEXTURE_SIZE} de lado para el editor.`);
    w = Math.max(1, Math.round(w * MAX_TEXTURE_SIZE / big));
    h = Math.max(1, Math.round(h * MAX_TEXTURE_SIZE / big));
  }
  if (maps.some(m => m.image.width !== w || m.image.height !== h) && maps.length > 1) {
    warnings.push(`Las ${maps.length} texturas se escalaron a ${w}×${h} (una capa cada una).`);
  }
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const pixels = new Uint8Array(w * h * 4 * maps.length);
  maps.forEach((m, i) => {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(m.image, 0, 0, w, h);
    pixels.set(ctx.getImageData(0, 0, w, h).data, i * w * h * 4);
  });
  return { width: w, height: h, layers: maps.length, pixels };
}

// sRGB 0..1 de la textura en (u, v), bilineal y repetida (como el sampler del editor)
function sampleTexture(tex, layer, u, v) {
  const { width: w, height: h, pixels } = tex;
  const x = (u - Math.floor(u)) * w - 0.5, y = (v - Math.floor(v)) * h - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const px = (i, j) => 4 * (((j % h) + h) % h * w + ((i % w) + w) % w) + layer * w * h * 4;
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const a = pixels[px(x0, y0) + c] * (1 - fx) + pixels[px(x0 + 1, y0) + c] * fx;
    const b = pixels[px(x0, y0 + 1) + c] * (1 - fx) + pixels[px(x0 + 1, y0 + 1) + c] * fx;
    out[c] = (a * (1 - fy) + b * fy) / 255;
  }
  return out;
}

// Colores para el "GLSL completo" (no lleva texturas): color × textura llevada a los vértices.
// En cada triángulo, el degradé lineal (un color por esquina) que mejor aproxima la textura por
// mínimos cuadrados en 28 puntos del triángulo; después, cada vértice promedia lo que le dan sus
// triángulos (misma posición, capa y color base), así no se parten vértices de más. Aproximado: el
// detalle de la textura más fino que los triángulos se pierde (en el editor se ve la textura de verdad).
function bakeTextureIntoColors(positions, colors, uvs, triLayers, tex) {
  const N = 6; // subdivisiones de la grilla baricéntrica: (N + 1)(N + 2) / 2 = 28 puntos
  const pts = [];
  for (let i = 0; i <= N; i++) for (let j = 0; i + j <= N; j++) pts.push([1 - (i + j) / N, i / N, j / N]);
  // Matriz normal Σ w wᵀ (la misma para todos los triángulos) y su inversa
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const w of pts) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) A[r][c] += w[r] * w[c];
  const inv = invert3(A);
  const fit = new Float32Array(colors.length); // color de la textura por esquina (antes de promediar)
  for (let t = 0; t < triLayers.length; t++) {
    const layer = triLayers[t];
    if (layer < 0) continue;
    const rhs = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; // [esquina][canal]
    for (const w of pts) {
      const u = w[0] * uvs[6 * t] + w[1] * uvs[6 * t + 2] + w[2] * uvs[6 * t + 4];
      const v = w[0] * uvs[6 * t + 1] + w[1] * uvs[6 * t + 3] + w[2] * uvs[6 * t + 5];
      const s = sampleTexture(tex, layer, u, v);
      for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) rhs[c][k] += w[c] * s[k];
    }
    for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) {
      const x = inv[c][0] * rhs[0][k] + inv[c][1] * rhs[1][k] + inv[c][2] * rhs[2][k];
      fit[9 * t + 3 * c + k] = Math.min(1, Math.max(0, x));
    }
  }
  // Promedio por vértice (posición + capa + color base): sin saltos entre triángulos vecinos
  const sum = new Map();
  const keyOf = (t, c) => {
    const o = 9 * t + 3 * c;
    return positions[o] + ',' + positions[o + 1] + ',' + positions[o + 2] + '|' + triLayers[t] + '|' + colors[o] + ',' + colors[o + 1] + ',' + colors[o + 2];
  };
  for (let t = 0; t < triLayers.length; t++) {
    if (triLayers[t] < 0) continue;
    for (let c = 0; c < 3; c++) {
      const key = keyOf(t, c);
      let e = sum.get(key);
      if (!e) sum.set(key, e = [0, 0, 0, 0]);
      for (let k = 0; k < 3; k++) e[k] += fit[9 * t + 3 * c + k];
      e[3]++;
    }
  }
  const out = new Float32Array(colors);
  for (let t = 0; t < triLayers.length; t++) {
    if (triLayers[t] < 0) continue;
    for (let c = 0; c < 3; c++) {
      const e = sum.get(keyOf(t, c));
      // en sRGB con gamma 2,2 el producto da lo mismo que en lineal
      for (let k = 0; k < 3; k++) out[9 * t + 3 * c + k] *= e[k] / e[3];
    }
  }
  return out;
}

function invert3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, Bv = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * Bv + c * C;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [Bv / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det]
  ];
}

/**
 * Lee un File (GLB / OBJ / STL) y devuelve los datos que espera SDFMeshStore.add().
 * Lanza MeshImportError con un mensaje en español si algo falla.
 */
export async function parseMeshFile(file) {
  const format = extensionOf(file.name);
  if (format === 'gltf') {
    throw new MeshImportError('Los .gltf con archivos externos no están soportados: exportá como .glb (binario).');
  }
  if (!SUPPORTED_EXTENSIONS.includes(format)) {
    throw new MeshImportError(`"${file.name}": formato no soportado. Usá GLB, OBJ o STL.`);
  }

  const warnings = [];
  const root = await loadRoot(file, format);
  const items = collectMeshes(root, warnings);
  // Normales del archivo: GLB las trae como atributo NORMAL; en OBJ solo cuentan si hay líneas 'vn'
  // (si no, el loader las inventa planas); las de STL son por cara, no aportan nada.
  const fileNormals = format === 'glb' || (format === 'obj' && root.hasFileNormals);
  // STL no trae color (los STL "de color" de algunos programas no son estándar)
  const { positions, normals, colors, uvs, triLayers, textures } = mergeTriangles(items, fileNormals);
  const texture = textures ? rasterizeTextures(textures, warnings) : null;

  if (positions.length === 0) {
    throw new MeshImportError(`"${file.name}" no contiene triángulos.`);
  }
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) {
      throw new MeshImportError(`"${file.name}" tiene coordenadas inválidas (NaN o infinito).`);
    }
  }

  return {
    name: stripExtension(file.name),
    format,
    fileSize: file.size,
    positions,
    normals,
    colors: format === 'stl' ? null : colors,
    uvs,
    triLayers,
    texture,
    // Para el "GLSL completo": los colores con la textura muestreada en cada esquina
    exportColors: texture ? bakeTextureIntoColors(positions, colors, uvs, triLayers, texture) : null,
    meshCount: items.length,
    warnings
  };
}
