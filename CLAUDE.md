# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Editor SDF con importación de mallas

## Objetivo
Editor de raymarching GLSL en navegador. Feature principal: importar mallas
(GLB/OBJ/STL desde Blender) y convertirlas a SDF usable como primitiva.

## Reglas
- Antes de cambios grandes, proponer un plan y esperar aprobación.
- Cada feature nueva incluye un modelo de prueba en `/samples`.
- Mantener los shaders en archivos `.glsl` separados, no en strings gigantes.
- Textos de UI y comentarios en **español**.

## Stack (objetivo)
- JS plano + WebGL2 (no migrar a frameworks sin preguntar).
- three.js solo para loaders. El SDF (grilla, vista exacta y muestras de la red) sale de un BVH propio, `js/mesh-exact-data.js`, sin dependencias: así el editor y el shader usan exactamente la misma distancia y el mismo signo. Ya no se usa three-mesh-bvh.
- Sin build step si se puede (ES modules vía import maps).

## Arquitectura de mallas (objetivo)
- La malla se convierte a un SDF en grilla 3D (Float32/R16F) → `sampler3D`.
- En GLSL se expone como `float sdMesh(vec3 p)`, combinable con el resto de las primitivas.
- Fuera del bounding box: distancia a la caja + valor muestreado en el borde.
- Más adelante: exportación a GLSL puro (RBF / neural SDF), en un módulo aparte.

## Estado actual vs. objetivo

The code today does **not** match the target stack yet. Keep the gap in mind, and treat closing it as a "cambio grande" (propose a plan first):

| Hoy | Objetivo |
|---|---|
| Scripts IIFE con globals `window.*`, orden de `<script>` importa. Excepciones: `js/mesh-import.js` (ES module, import map, three.js 0.187.0 por jsDelivr), `js/mesh-exact-data.js` (ES module sin dependencias), `js/sdf-bake-worker.js` y `js/neural-sdf-worker.js` (module workers, solo importan `mesh-exact-data.js`) | Todo en ES modules + import map (three.js) |
| GLSL embebido en strings JS (`js/primitives/*.js`, helpers en `sdf-library.js`, plantilla en `shader-generator.js`) | Archivos `.glsl` separados |

Already done: WebGL2 + GLSL ES 3.00, mesh → SDF grid → `sampler3D` → `sdMesh`, and export to pure GLSL (triangles, or a neural SDF).

## Running

There is no build step, package manager, linter or test suite. Requires **WebGL2**. `index.html` opens directly from `file://`, but **mesh import, SDF baking and neural training only work over HTTP** (ES modules and module workers). Only import needs internet (three.js loaders from jsDelivr); baking and training have no external dependencies. Python is not installed on this machine; use PHP from Laragon (`php -S 127.0.0.1:8765`, then `http://127.0.0.1:8765/index.html`).

Test models live in `samples/` (`node samples/generate-samples.js` regenerates them). `samples/README.md` lists the expected bounding box for each one. To verify a change, load the page and check the shader status bar or error banner (GLSL compile errors appear there) and the browser console.

## Current architecture

The scripts are loaded in order by `index.html`. Each one is an IIFE that sets a global, and later files destructure earlier ones:

1. `js/sdf-library.js` → `window.SDFLibrary`: primitive/helper registry (`registerPrimitive`, `registerHelper`, `resolveHelpers`, `P`, `Arg`, `Post`), `PRIMITIVES`, `GLSL_HELPERS`, `CATEGORIES`, `fmt()`, `createNode()`.
   - `js/primitives/{basic,cylinders,torus-spheres,polyhedra}.js` only call `registerPrimitive`. They must load after `sdf-library.js` and before `shader-generator.js`.
2. `js/shader-generator.js` → `window.ShaderGenerator`: `generateMasterShader(scene, { meshes })`, `getPresets()`. It emits GLSL ES 1.00 (`gl_FragColor`), byte-identical to the pre-WebGL2 output, so the code can be pasted into WebGL1 editors that prepend their own header. It switches to GLSL ES 3.00 (`#version 300 es`, `out vec4 fragColor`) **only** when the scene samples a ready mesh texture. It stays pure: mesh info is passed in, it never reads `SDFMeshStore`.
3. `js/renderer.js` → `window.SDFRenderer`: WebGL2 full-screen-quad renderer plus a 2D-canvas gizmo overlay (`#gizmoCanvas` on top of `#glCanvas`). It picks a `#version 300 es` or 1.00 vertex shader to match the fragment shader, so old GLSL 1.00 code pasted in "Editar Manual" still compiles. It also owns the meshes' 3D textures (`uploadMeshSdf` / `deleteMeshSdf`).
4. `js/exporter.js` → `window.SDFExporter`: wraps the shader in a self-contained WebGL2 HTML file and downloads it, embedding each referenced mesh SDF.
5. `js/mesh-store.js` → `window.SDFMeshStore`: imported meshes and their SDF state (see "Imported meshes" below). It has no three.js dependency.
6. `js/sdf-baker.js` → `window.SDFBaker`: runs one Web Worker per job (`bake` → `sdf-bake-worker.js`, `train` → `neural-sdf-worker.js`). Repeating a job of the same kind for a mesh terminates the previous one; a bake and a training of the same mesh can run at once.
7. `js/app.js` → `window.SDFApp`: owns `scene` state and all UI (DOM built imperatively with `build*Row` helpers).

Not in that list: `js/mesh-import.js`, an ES module that `app.js` loads lazily with `import()`, and `js/sdf-bake-worker.js` / `js/neural-sdf-worker.js`, module workers.

### Imported meshes (GLB / OBJ / STL)

- **Entry points:** drag & drop onto `.viewport-container`, or the "⬆ Importar Malla" button. Both call `importMeshFiles()` in `app.js`.
- **`mesh-import.js`:** `parseMeshFile(file)` uses three's `GLTFLoader` / `OBJLoader` / `STLLoader`. It applies every node's world matrix (and instancing) and merges everything into one non-indexed `Float32Array` of triangles. It throws `MeshImportError` with a Spanish, user-facing message. Draco/meshopt-compressed GLBs and external-file `.gltf` are rejected on purpose.
- **`SDFMeshStore`:** holds the meshes **outside `scene`**, because scenes are JSON-cloned and replaced by presets. Positions are kept as the file had them. `upAxis` (`y` | `z`, default `z` for STL because that's how Blender exports it) converts to editor space with Z-up `(x, y, z)` → `(x, z, -y)`, and is applied when computing `bbox` (`min/max/size/center`). The originals are never mutated. `onChange` re-renders the panels.
- **Selection:** `selectedMeshId` and the node selection are mutually exclusive (`selectNode()` clears the mesh). While a mesh is selected, the inspector shows `renderMeshInspector()` and `renderFrame` gets `null` as the node, so no node gizmo is drawn.
- **Drawing:** `Renderer.renderFrame(scene, node, meshBoxes)` draws each bbox with `drawWireBox()` (solid + label if selected, dashed otherwise). The boxes follow the gizmo toggle (H).
- **Framing:** `frameBBox()` keeps yaw/pitch, moves the camera so the bbox's bounding sphere fits the narrower side of the viewport, and sets `orbitTarget` to its center.

### Mesh SDF (grid → 3D texture → `sdMesh`)

- **When it bakes:** `MeshStore.onChange` in `app.js` starts `startSdfBake()` for every mesh whose `sdf.status` is `'idle'`. That happens on import, and when the up axis or the resolution changes (both reset the status to `idle`). Resolution means voxels on the longest axis (32/64/96/128, default 64).
- **Exact data (`js/mesh-exact-data.js`, ES module, no dependencies):** `buildExactData(positions)` welds vertices, computes angle-weighted vertex and edge pseudo-normals (Bærentzen & Aanæs), builds a median-split BVH (leaves ≤ 4 triangles) and packs everything into one `RGBA32F` texture 1024 texels wide (layout in the file header). `createSignedDistance(E)` is the JS twin of the GLSL traversal; its optional `maxDist` bound prunes the BVH without changing the result.
- **Worker (`sdf-bake-worker.js`):**
  - **No three.js any more:** it imports `./mesh-exact-data.js` only, so baking works offline (import/parsing still needs jsDelivr).
  - **Grid:** cubic voxels, with a 10 % margin around the bbox in editor space. Each voxel is the **exact** signed distance with pseudo-normal sign (identical to the shader). Neighbouring voxels pass `|prev| + voxel` as `maxDist` (1-Lipschitz bound). chef_hat: 0.3 s at 64, 2.2 s at 128, 19 s at 256.
  - **Result:** a `Float32Array`, indexed `x + nx*(y + ny*z)`, plus `exact` (the packed data), both transferred back (no copy).
  - **Measuring in Node:** run the module natively (`.mjs` + `import`). Under `vm.runInNewContext` it runs ~30× slower and the numbers are meaningless.
- **Order matters on completion:** `Renderer.uploadMeshSdf(id, data, nx, ny, nz, exact)` first (grid as `R32F` 3D texture, exact data as `RGBA32F` 2D texture, both `NEAREST` and read with `texelFetch`), then `MeshStore.setSdf({status:'ready'})`. Setting the status triggers the recompile, so the new shader that declares the samplers already finds its textures. `bindMeshTextures()` binds every active `sampler3D uMeshSdf_<meshId>` and `sampler2D uMeshData_<meshId>` to units 1..N each frame, or a 1×1 dummy if its texture is missing.
- **View (`mesh.view`):** `'exact'` (default) | `'grid'` | `'neural'`, chosen in inspector section 4 ("Ver en el editor").
  - **`'exact'` (`generateMeshExactFunction`):** `sdMesh_<id>` reads the grid first; if `|grid| > 2·slack` (slack = √3·voxel, the trilinear error bound for a 1-Lipschitz function) it returns `grid ∓ slack`, a safe bound; otherwise it calls `meshExact_<id>`, a BVH traversal with a 48-entry stack (`meshClosestPt`, Ericson's closest point with feature id; the sign comes from the closest feature's pseudo-normal). Outside the grid it returns the distance to the mesh bbox. The surface you see is always exact. It compiles fast with any triangle count: chef_hat (1320) and blob (5120) render at about 135–145 FPS.
  - **Verification:** `node tools/test-exact-sdf.js` runs a line-by-line JS replica of the GLSL against brute force (all triangles + winding number) on the samples: 0 distance error, 0 sign errors. It also checks the cluster export (`clusterSdf`, replica of `generateMeshClusterFunction`, with points near edges) and the chef_hat wound backwards (`flipped`). Keep the replicas in sync when touching the GLSL.
  - GLSL ES 3.00 output declares `precision highp int` (texel indices pass 32k on big meshes).
- **Resolutions:** 32 to 256. With the exact view they only change speed, not quality.
- **Node type `'mesh'`:**
  - **Fields:** `node.meshId`, and `params` with these optional keys:
    - `size`: the longest side in world units. Default is the mesh's own size.
    - `sx`, `sy`, `sz`: per-axis scale. Default 1.
  - It is not in `PRIMITIVES`, so the generator (`meshPrimitive(node, info)`) and the inspector special-case it.
  - **Size and scale in the shader:** `sdMesh(p / S) * min(S)`. With non-uniform scale this is a lower bound of the distance (conservative), so the raymarcher never overshoots. Default values emit a plain `sdMesh_<id>(p)`.
  - **Size modulation:** it is `sizeable`, so `spsize` replaces `size`.
  - **"Normalizar a 2" / "Original":** these buttons also scale `position` by the same factor, as if changing the file's units. The size slider does not.
  - **Creation:** ➕ in "Mallas importadas", or the "📦 Mallas importadas" category of the IQ catalog, calls `addMeshNodeToScene()`. Its local origin is the **bbox center**, and the node's `position` starts there, so rotation and scale pivot on the mesh. All transforms, domain ops, modifiers and CSG apply as usual.
- **`sdMesh_<meshId>(p)`**, emitted by `generateMeshFunction()` (view `'grid'`; `'exact'` is above):
  - **Ready:** **manual trilinear interpolation with 8 `texelFetch`** (also required because `R32F` is not filterable). Do not switch it to `texture()`: hardware filtering uses ~8-bit weights, and the finite-difference normals (`det`) come out grainy.
  - **Outside the grid:** distance to the grid plus the clamped border sample.
  - **Still baking, or bake failed:** the bbox as a box SDF placeholder.
  - **Mesh removed:** `1000.0`, and the node shows "MALLA FALTANTE".
  - Mesh ids must be valid GLSL identifiers; the generator skips mesh nodes with invalid ids.
- **"⬇ GLSL completo" (`exportFullGLSL()` in `app.js`):** a self-contained shader that can be pasted into WebGL1 editors. GLSL ES 1.00, with no textures and no arrays, mesh in local space (centered on the bbox). Quality first: each mesh goes as its **exact triangles** if it fits the limit, otherwise as its neural network (approximate, the toast says so), otherwise the export is refused.
  - **Closed mesh → clusters (`generateMeshClusterFunction`, data from `buildClusteredMesh` in `mesh-exact-data.js`, computed by the bake worker and stored in `mesh.sdf.cluster`):** the same distance and sign as the editor's exact view.
    - Unique vertices (position as the shortest decimal that round-trips to the same float32, `fmtExact`, plus pseudo-normal), vertex indices per triangle, and clusters of ≤ 16 triangles (BVH leaves) with their box, each in its own `if` tree.
    - One loop: each iteration reads a cluster header or evaluates one triangle; a cluster whose box is farther than the best distance is skipped whole (lossless). A 4×4×4 table (`meshStart_<id>`) gives the cluster of the triangle nearest to each cell, and the sweep starts there and wraps around: ~47 triangles evaluated per call on chef_hat (out of 1320), ~69 on the blob (out of 5120).
    - Sign by pseudo-normal: vertex normal stored, face normal computed. Edge normals are not stored: at an edge both faces tie and sign(n1·v + n2·v) = sign of the larger-magnitude term, so on a tie the larger |s| wins.
    - Nested loops (clusters → triangles) compiled ~30 % slower than the single loop, and a separate "nearest cluster" pre-pass cost an extra inlining for little gain.
  - **Symmetry (`buildSymmetricClusterMesh` + `foldSymmetry` in `mesh-exact-data.js`, `mesh.sdf.symmetric`):** the bake worker looks for n-fold rotation (n ≤ 64) around the X/Y/Z axis through the bbox center, with or without a mirror plane (vertices must map to vertices within 0.5 % of the size). The export keeps only the triangles touching one wedge (between two mirrors, normals from the full mesh) and the shader folds `p` into it (`atan`, `mod`, mirror) after the bbox early-out. With mirrors the nearest point of a point in the wedge lies in the wedge (reflection group), so a truly symmetric mesh gives the same result (torus: 32 of 256 tris, error 2e-7; L: 16 of 20). Rotation without mirror keeps 3 sectors and needs n ≥ 6. The worker measures the real error against the full mesh (3000 points): `mesh.symmetryExport` 'auto' uses it only when maxErr ≤ 1e-5 × size; otherwise the user ticks "Usar simetría" in inspector section 4. chef_hat is only *almost* symmetric (10 pleats + mirror, one pleat differs): 128 of 1320 tris, code 708 KB → 75 KB, compile 18 s → 1.1 s, max error 1.09 % of the size (mean 0.015 %). The user's target GLSL editor choked on the 708 KB file, so they chose this (2026-11-30).
  - **Orientation:** `buildExactData` flips every triangle when the signed volume is negative (`flipped`), since pseudo-normal signs assume outward normals. Without it an inward-wound file (e.g. the bench's UV sphere) rendered as a solid box.
  - **Open or non-manifold mesh, or not baked yet → winding number over all triangles (`generateMeshTrianglesFunction`):** exact distance (iq `udTriangle`, squared) plus a sign from the winding number (`|w| > 2π` means inside). Every step walks all triangles.
  - **Downloads and copies:** it downloads `sdf-shader-completo.frag` and also copies it to the clipboard. The toast does not wait for the clipboard.
  - **Limits:** a warning above 300 triangles; exact up to 2048 triangles (closed) or 1000 (open); above that, the network if trained, otherwise refused.
  - **Inlining the grid as a `const` array is not viable.** On Windows (ANGLE → D3D11), a 10k-value array took seconds to compile and hung the GPU, after which Chrome blocks WebGL until it restarts.
  - **Compile time is the constraint.** D3D inlines every function at each call site and unrolls loops whose length it knows. That is why the code is built like this; keep this structure:
    - Each data function (`meshVert_`, `meshTriIdx_`, `meshClus_`, `meshTriData_`) and `meshTri`/`meshClosestPt` appears **once**, inside a loop. The 3 vertices come from a 3-iteration loop around a single `meshVert_` call.
    - Data comes from binary `if` trees that only do assignments.
    - Every loop exits through `if (i >= n) break;`, where `n = N + int(min(time, 0.0))`, so the compiler cannot unroll it.
    - `normal()` becomes a 4-iteration tetrahedron loop (`NORMAL_LOOP`, only in this mode).
    - Header uses `highp` float/int when `GL_FRAGMENT_PRECISION_HIGH` is defined.
  - **Testing big shaders:** **never stress-test them in a real browser without ramping up from a small size.**
- **Neural SDF (inspector section "5. Red neuronal (GLSL puro)")**: for meshes above the triangle limit.
  - **Worker (`neural-sdf-worker.js`):** a SIREN (`sin(ω(Wx+b))` hidden layers, linear output), hand-written backprop + Adam, deterministic seed. 200k samples (half uniform in ±1.25 of the normalized bbox, half on the surface + gaussian jitter), exact distance and pseudo-normal sign from `mesh-exact-data.js` (the same as the exact view; until 2026-11-30 it was MeshBVH with a 3-ray vote). L1 loss only inside ±band (0.1 normalized); outside only the sign matters. Input is `p_local / scale` (scale = half the longest bbox side).
  - **ω = 15, not the paper's 30:** 30 left a visible ripple and stray specks; 15 gave ~4× less error on the blob sample (mean 0.001 normalized, 0 % sign errors).
  - **Qualities** (`NEURAL_QUALITIES` in `mesh-store.js`): Rápida 16×2, Normal 24×2 (default), Alta 32×2, Máxima 32×2 with 16k steps and `edgeFraction: 0.2` (20 % of the surface samples go to sharp edges, > 30° between faces, where the net rounds). About 10 / 20 / 30 / 55 s of training; the UI keeps running. Máxima vs Normal: L mean error 0.0033 → 0.0019, max 0.039 → 0.020; blob 0.0011 → 0.0007, max 0.011 → 0.004. Two 32×2 nets compile in ~0.65 s in WebGL1. Ultra 48×3, 30k steps, edges: blob mean 0.00069 → 0.00065, max 0.0043 → 0.0034 vs Máxima, ~6 min of training, 48×3 compiles in ~1.9 s (32×3 ~0.7 s, 48×2 ~0.9 s). Measured in Node (2026-11-30) with the worker module and a `self` shim.
  - **Tried and discarded:** a narrower band (0.05) gives only ~15 % less mean error, but caps each raymarching step inside the bbox at half and risks running out of steps in empty parts of the box. Metrics are always measured in the fixed |d| < 0.05 strip so qualities stay comparable.
  - **Lipschitz:** the shader returns `clamp(y, -band, band) * scale / lipschitz`. The slope is measured only where the *true* distance is inside the band (×1.2 margin): farther away the clamped step is already shorter than the true distance. Measuring wherever the *output* was in the band picked up spurious far-field points and gave 3–4× slower marching.
  - **GLSL (`generateMeshNeuralFunction`):** GLSL ES 1.00, weights as literals in `mat4 * vec4` blocks of 4 neurons (OMEGA already folded into W and b), bbox early-out. 24×2 compiles in ~0.25 s in WebGL1 (ANGLE/D3D11), 32×2 ~0.5 s; deeper nets (32×3) cost much more.
  - **Where it's used:** `mesh.view` (`'grid'` | `'neural'`, "Ver en el editor") picks what the editor draws. `meshMode: 'export'` ("⬇ GLSL completo") uses the exact triangles when they fit the limit and the network only above it (app.js sets `info.neural = null` for meshes that go exact). Changing the up axis discards the network.
  - Test model: `samples/blob-organic.obj` (5120 triangles).
- **Export:** OUTPUT embeds the grid of every `uMeshSdf_*` uniform found in the shader, plus the exact data for every `uMeshData_*` (this works in manual mode too). Everything goes in as float32 base64 (`R32F` / `RGBA32F`, `NEAREST`), lossless versus the editor. chef_hat at 64 gives a 1.4 MB HTML. `toHalf()` stays exported for tests only.
- **Compile cost of "GLSL completo" (measured with `tools/compile-bench.html`, Chrome/D3D11):** winding mode (format A) about 5 ms per triangle (256 → 1.3 s, 512 → 3.2 s, 768 → 5.9 s). Cluster mode (`?formats=A,K`, pixel-identical to A): ~20 % slower to compile (384 → 2.9 s, 768 → 6.6 s, 1024 → 9.3 s, chef_hat 1320 → 14 s, 2048 → 28 s, superlinear; no context loss) but ~25× fewer triangle tests per step: chef_hat runs at ~220 ms/frame at 1080p, where A would pass the ~2 s TDR. Measured 2026-11-30. Blocks of K triangles per leaf were 2–4× slower; pseudo-normals add almost nothing; the cost is the loop structure and the amount of data.
- **Reference numbers:**
  - `samples/l-shape.obj` at 64: 47×64×30 voxels in about 0.25 s, matching the exact analytic SDF to about 1e-7.
  - Soldier.glb (11k tris): about 0.8 s at 64³ and about 6 s at 128³, and the UI keeps running at full frame rate.

### Data flow

`scene = { globals, nodes[] }` is plain JSON. Presets are deep-cloned with `JSON.parse(JSON.stringify(...))`. Every UI mutation calls `recompileSceneShader()`: `generateMasterShader(scene, { meshes: getMeshShaderInfos() })` → textarea → `Renderer.updateFragmentShader()` → status/error UI. `requestAnimationFrame` calls `Renderer.renderFrame(scene, selectedNode, meshBoxes)`. If compilation fails, the previous valid program stays active. While "Editar Manual" is on, the generator is bypassed and the textarea is the source of truth.

Scene values (params, transforms, camera, lights) are written into the GLSL as **literals**, not uniforms. Any slider change recompiles the whole shader.

### Primitives

Primitives are declared with `registerPrimitive()` in `js/primitives/<categoría>.js` (one file per entry in `CATEGORIES`). `sdf-library.js` holds only the registry, the helpers and `createNode`. **Adding a primitive = adding one declaration to its category file.** The catalog, the "Geometría IQ" select, the sliders and the generator pick it up automatically.

```js
registerPrimitive({
  key: 'roundBox', name: 'Round Box (Caja Redondeada)', category: 'basic', iqName: 'Round Box - exact',
  deps: [],                                   // optional: GLSL helpers used by glsl (e.g. 'dot2_vec3', 'ndot')
  params: [P('bx', 'Ancho X (b.x)', 0.85, 0.05, 10, 0.05), /* by, bz */ P('r', 'Bisel (r)', 0.2, 0, 3, 0.02)],
  args: [Arg.vec3('b'), 'r'],                 // GLSL arguments after p, built from params
  glsl: `float sdRoundBox( vec3 p, vec3 b, float r ) { ... }`
});
```

- `P(id, label, default, min, max, step)` declares a float param, which becomes a slider.
- The function name is read from the first `float name(` in `glsl`, and the call is generated as `name(pVar, ...args)`.
- `args` building blocks:
  - a bare string, or `Arg.float('id')`;
  - `Arg.vec2/vec3('prefix')` → `prefix`+x/y/z, or explicit ids;
  - `Arg.sinCos('angle')` / `Arg.cosSin('angle')` → `vec2` computed in JS;
  - `Arg.expr(refs, params => 'glsl')`;
  - `Arg.size(arg, 'replace' | 'scale')` marks the argument driven by "Modular Tamaño". Only primitives with an `Arg.size` show that checkbox (`prim.sizeable`).
- `post: Post.thickness('th')` wraps the call as `(call - th)`, used for unsigned distances. `post` also accepts a function `(expr, params) => string`.
- `call: (pVar, params, sizeExpr) => string` is an escape hatch that replaces `args`/`post`.
- An invalid declaration is **not registered**; the reason is logged to the console (`[SDFLibrary] Primitiva '…' no registrada`). The checks catch unknown category, duplicate key, args referencing undeclared params, default out of range, unknown `deps`, etc.
- Within a category, registration order is the order shown in the catalog.
- New GLSL helpers: `registerHelper(name, glsl, deps)` in `sdf-library.js`. `resolveHelpers()` emits each helper after its dependencies and before the primitives. The core helpers (`opSmooth*`, `rotate2d`) are always emitted after the primitives, unless a primitive depends on them.
- Every number emitted into GLSL goes through `fmt()`, so it always has a decimal point.

To check a refactor of the generator or the registry without a browser: both `sdf-library.js` + `js/primitives/*.js` and `shader-generator.js` are DOM-free. In Node, set `globalThis.window = globalThis`, load the files in `index.html` order with `vm.runInThisContext`, and call `ShaderGenerator.generateMasterShader(...)`. Compare the output before and after the change.

A mesh primitive (`sdMesh`) will also need a sampler uniform plus a bounding box, which doesn't fit the current "everything is a literal" model. Design for that explicitly; the `call` escape hatch alone is not enough.

### Nodes and `de()`

`createNode()` is the single source of truth for node fields: transform plus time animation, `domain`, `modifiers`, `colorConfig`, `operation`/`smoothK`/`swapOrder`. To add a node option:
- add its default in `createNode`,
- emit its GLSL in `generateNodeCode`,
- add its control in `renderInspector`.

`generateNodeCode` emits a block per node with numbered variables (`p{n}`, `geo{n}`, `col{n}`, `indexx_{n}`…). The operation order is fixed: translate → velocity → rotate Y/X/Z → symmetry → repetition → twist/bend → elongate → scale → primitive → round/onion/displace → color. Nodes are combined in list order into `float d`. Color goes into the global `vec3 objcol`, which `shade()` reads later, so `de()` has a side effect on `objcol`. The global domain transform (`globals.globalDomain`) is applied to `p` before all nodes.

### Uniforms

The shaders use `uniform float time`, `uniform vec2 resolution`, `uniform sampler2D backbuffer` (unit 0) and, for each mesh in use, `uniform highp sampler3D uMeshSdf_<meshId>` (units 1..N). `time` is accumulated in the renderer and pauses with Play/Pause. `backbuffer` is ping-ponged between two FBOs, which means every frame is drawn twice (to the screen and to the FBO), even when the shader doesn't read it. `exporter.js` duplicates this uniform setup, so a new uniform or texture must be added in both `renderer.js` and `exporter.js`.

### Camera and gizmo

`globals.camera` (`pos`, `yaw`, `pitch`, `fov`) is baked into the generated `main()`: `dir = normalize(vec3(uv, fov))`, then `dir.yz *= rotate2d(pitch)`, then `dir.xz *= rotate2d(yaw)`. `project3D` in `renderer.js` reproduces this math so the 2D gizmo lines up with the render. If you change one, change the other.
