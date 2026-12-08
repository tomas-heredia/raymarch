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
| **Done (2026-12-08):** all of `js/` is ES modules with `import`/`export`, no `window.*` globals (except `window.SDFApp` and `window.SDFGLSL`, see "Current architecture"); three.js comes through the import map (`js/vendor/three`) | Todo en ES modules + import map (three.js) |
| **Done (2026-12-08):** the fixed GLSL is in `glsl/` (primitives, helpers, fixed mesh helpers). What stays in JS strings is GLSL built from data (scene literals, mesh tables, networks, the `main`/`march`/`shade` template with its options) and the runtime's vertex shaders (the OUTPUT HTML copies `createSDFRuntime` as text, so it must stay self-contained) | Archivos `.glsl` separados |

Already done: WebGL2 + GLSL ES 3.00, mesh → SDF grid → `sampler3D` → `sdMesh`, and export to pure GLSL (triangles, or a neural SDF).

## Running

There is no build step, package manager or linter. Requires **WebGL2**. **The editor needs a local HTTP server** (since 2026-12-08): `js/main.js` reads the `.glsl` files with `fetch`, which does not work from `file://`; opened from `file://` the page shows how to start the server. Mesh import, SDF baking and neural training needed HTTP already (ES modules and module workers). Nothing needs internet: three.js 0.187.0 is vendored in `js/vendor/three/` (only `build/three.module.js` + `three.core.js`, the GLTF/OBJ/STL loaders and the `BufferGeometryUtils`/`SkeletonUtils` they import, plus LICENSE). To upgrade, re-download those same paths from `cdn.jsdelivr.net/npm/three@<ver>/` and check each file's relative imports. Python is not installed on this machine; use PHP from Laragon (`php -S 127.0.0.1:8765`, then `http://127.0.0.1:8765/index.html`).

**Tests (Node, no dependencies), run both after touching the generator or the mesh data:**
- `node tools/test-exact-sdf.js`: JS replicas of the GLSL distance code against brute force (see "Verification" below).
- `node tools/test-live-params.js` (~12 s): for every number of the presets, the whole catalog and a node with every modifier on, builds the live-slider template (see "Data flow") and checks that putting the literal back gives the generator's output byte for byte. Run it after touching the generator or `live-params.js`.
- `node tools/test-exporter.js` (instant): the OUTPUT HTML's scripts parse, carry `createSDFRuntime` verbatim, the copied runtime runs alone in an empty context with a fake WebGL (so it has no outside references), it draws once without `backbuffer` and twice with it, and the mesh data (grid, exact data, color texture) round-trips. Run it after touching `sdf-runtime.js` or `exporter.js`.
- `node tools/test-golden-shaders.js`: the generated shaders must match `tools/golden/` byte for byte (presets ×3 modes, the whole primitive catalog, and meshes in every representation: exact view flat/smooth, grid, clusters, symmetry, winding, overlapping pieces, instances, export texture, the same mesh in two nodes, a neural net, smooth union of two meshes, missing and baking meshes). Outputs over 100 KB are stored as a sha256 in `hashes.json`. On a difference it writes `tools/golden/<case>.actual.glsl` and prints the first differing line. After an **intended** output change run it with `--update` and commit the new goldens. It loads the modules in `js/boot.js` order through `tools/editor-scripts.js` (`createEditorContext`, which also reads the `.glsl` files like the browser does), so a new module before `shader-generator.js` is picked up automatically.

**UI smoke test (browser, 2026-12-08):** `tools/ui-smoke.html` (served over HTTP) opens the editor in an iframe and drives it: presets, catalog, node inspector, hierarchy, undo/redo, importing chef_hat.obj and textura.glb, mesh inspector, globals, both "GLSL completo" targets, OUTPUT, save/open project and manual edit. Each step records a fingerprint of the generated shader (mesh ids normalized) and compares it with `tools/ui-smoke-baseline.json`; it also fails on console errors. Run it after touching `app.js`, any `app-*.js` or anything the UI calls; after an intended change in the generated shaders, copy the JSON printed at the end of the page into the baseline. About 15 s.

Test models live in `samples/` (`node samples/generate-samples.js` regenerates them). `samples/README.md` lists the expected bounding box for each one. To verify a change, load the page and check the shader status bar or error banner (GLSL compile errors appear there) and the browser console.

## Current architecture

`index.html` loads `js/glsl-sources.js` (a classic script: `window.SDFGLSL`) and the module `js/main.js`. `main.js` calls `bootEditor()` (`js/boot.js`), which reads the `.glsl` files listed in `SDFGLSL.FILES` (`glsl/`, blocks marked `// @nombre`, see the header of `glsl-sources.js`) and then imports the modules of its `SCRIPTS` list in order; then `main.js` calls `init()` from `app.js`. **A new module goes in `SCRIPTS`.** The order only matters for what registers itself on load (primitives must come after `sdf-library.js`, and the catalog follows their order); everything else comes from each file's own `import`s. Every module has a default export (the object named below, which is also the name the others import it as) plus named exports for its functions. `js/package.json` (`"type": "module"`, nothing else) lets Node load them with `require()`. The Node tests read the same list (`tools/editor-scripts.js`, whose `ctx.window` maps the old global names to the default exports):

1. `js/sdf-library.js` → `SDFLibrary`: primitive/helper registry (`registerPrimitive`, `registerHelper`, `resolveHelpers`, `P`, `Arg`, `Post`), `PRIMITIVES`, `GLSL_HELPERS`, `CATEGORIES`, `fmt()`, `createNode()`.
   - `js/primitives/{basic,cylinders,torus-spheres,polyhedra}.js` only call `registerPrimitive`. They must load after `sdf-library.js` and before `shader-generator.js`.
2. `js/shader-mesh.js` → `ShaderMesh` (2026-12-04): everything that writes `sdMesh_<id>` (grid, exact view, cluster / symmetric / instanced / winding exports, neural net) plus the mesh GLSL helpers, `lookupTree` and the number formats. Pure, like the generator, which destructures what it needs from it.
2b. `js/shader-generator.js` → `ShaderGenerator`: `generateMasterShader(scene, { meshes })`, `getPresets()`. It emits GLSL ES 1.00 (`gl_FragColor`), byte-identical to the pre-WebGL2 output, so the code can be pasted into WebGL1 editors that prepend their own header. It switches to GLSL ES 3.00 (`#version 300 es`, `out vec4 fragColor`) **only** when the scene samples a ready mesh texture. It stays pure: mesh info is passed in, it never reads `SDFMeshStore`. With `{ meshMode: 'export', target: 'shadertoy' }` it emits the Shadertoy version of "GLSL completo" (see below); `options.stats` gets `arrayElements` and `treeMeshes`.
2c. `js/live-params.js` → `SDFLiveParams` (2026-12-08): live slider templates (see "Data flow"). Pure, no DOM.
2d. `js/sdf-runtime.js` → `createSDFRuntime(gl)` (2026-12-08): the WebGL2 code shared by the editor and the OUTPUT HTML: the vertex shader matching the fragment's version (`#version 300 es` or 1.00, so old GLSL 1.00 code pasted in "Editar Manual" still compiles), `compileProgram`, mesh uploads (`uploadMeshSdf`, `uploadMeshTexture`, deletes), `bindMeshTextures` (samplers to units 1..N, 1×1 dummies when missing) and `drawFrame(program, time, w, h, extraUniforms)` (`time`, `resolution`, `backbuffer` ping-pong drawn twice only when declared). **Self-contained on purpose:** `exporter.js` embeds `createSDFRuntime.toString()` in the HTML, so it must not reference anything outside its own body (`tools/test-exporter.js` checks it).
3. `js/renderer.js` → `SDFRenderer`: the editor's canvas around the runtime, plus a 2D-canvas gizmo overlay (`#gizmoCanvas` on top of `#glCanvas`). It keeps what only the editor has: program cache, time/FPS, reduced resolution while moving, and the editor uniforms (camera, `uLive`) passed through `drawFrame`'s `extraUniforms`. Its mesh upload functions delegate to the runtime.
4. `js/exporter.js` → `SDFExporter`: wraps the shader in a self-contained WebGL2 HTML file and downloads it, embedding each referenced mesh's grid, exact data and color texture, and the runtime's source.
5. `js/mesh-store.js` → `SDFMeshStore`: imported meshes and their SDF state (see "Imported meshes" below). It has no three.js dependency.
6. `js/sdf-baker.js` → `SDFBaker`: runs one Web Worker per job (`bake` → `sdf-bake-worker.js`, `train` → `neural-sdf-worker.js`). Repeating a job of the same kind for a mesh terminates the previous one; a bake and a training of the same mesh can run at once.
7. `js/ui-rows.js` → `SDFUI`: the inspector's `build*Row`/`buildSection` helpers and the UI number formats (`formatCount`, `formatBytes`, `fmtLen`, `fmtVec`, `escapeHtml`). Stateless.
8. `js/project-file.js` → `SDFProjectFile`: `.sdfproj` encode/decode (see "Undo and projects").
9. `js/full-glsl-export.js` → `SDFFullGLSL`: what "⬇ GLSL completo" uses for each mesh (exact clusters, symmetry, instances, export texture, network) and `buildFullGLSL(scene, infos, { manualEditMode, target })` → `{ code, msg, kind, target }` or `{ error }`. `FULL_GLSL_TARGETS` (`webgl1` | `shadertoy`: label and download name) and `wrapShadertoy(code)` (what Shadertoy prepends, used to measure the compile). No DOM; `app-meshes.js` shows the toasts.
10. **The UI, split by area (2026-12-08):** `js/app-core.js`, then `app-history.js`, `app-meshes.js`, `app-mesh-inspector.js`, `app-inspector.js`, `app-panels.js`, `app-viewport.js`, and `app.js` last. DOM is built imperatively with the `SDFUI` helpers.
    - **`app-core.js` (`App`):** `App.state` holds the shared state as getters/setters (`App.bindState`): `scene`, `selectedNodeId`, `selectedMeshId`, `manualEditMode`, `leftTab`, `orbitTarget`, `currentShaderCode` (read-only), plus `fullGLSLTarget`, `lastCompileMeasure`, `measuringCompile` (owned by `app-meshes.js`). Inside a file the state is read as `S.x` (`const S = App.state`).
    - **Functions:** each file `export`s its own and `import`s the others' directly. These imports are circular (the inspector recompiles, recompiling redraws the inspector). That works because nothing runs while the modules load: `app.js` exports `init()` and `main.js` calls it after `bootEditor()`. **Do not add code that runs at load time in these files** (an imported function called before its module has evaluated throws). A misspelled import fails at load, not when it runs.
    - **`app.js`:** owns the state variables, `init`, `recompileSceneShader` / `compileEditorShader` (live sliders), selection, `showToast`. `window.SDFApp` is the only global left: `getScene`, `getShaderCode` and `MeshStore`, the entry point for `tools/ui-smoke.html` and the browser console.
    - **`app-history.js`:** undo/redo and `.sdfproj` save/open. **`app-meshes.js`:** import, bake, network training, framing, `getMeshShaderInfos`, "GLSL completo" and its compile measurement, adding mesh nodes. **`app-mesh-inspector.js`:** the mesh inspector and the "Mallas importadas" list. **`app-inspector.js`:** the node inspector. **`app-panels.js`:** top bar (presets, tools, exports, shortcuts), tabs, hierarchy, catalog, globals, GLSL code editor. **`app-viewport.js`:** camera (orbit, pan, wheel, `cameraMoved`) and gizmo dragging.
    - **Pitfall when moving code between these files:** a moved function that still names another file's variable directly (`scene` instead of `S.scene`) only fails when it runs (ES modules do not catch it at load: inside a module it is an undeclared name). Spreads count: `[...currentShaderCode.matchAll(…)]` broke OUTPUT during the split and only `ui-smoke` caught it. Run `ui-smoke` after every move.

The 2026-12-04 split was checked with the golden test (byte-identical output) and by hand in Chrome (import, inspector, both exports, undo, save/open).

Not in that list: `js/mesh-import.js`, which `app-meshes.js` loads lazily with `import()` (it pulls in three.js), `js/mesh-exact-data.js`, and `js/sdf-bake-worker.js` / `js/neural-sdf-worker.js`, module workers.

### Imported meshes (GLB / OBJ / STL)

- **Entry points:** drag & drop onto `.viewport-container`, or the "⬆ Importar Malla" button. Both call `importMeshFiles()` in `app-meshes.js`.
- **`mesh-import.js`:** `parseMeshFile(file)` uses three's `GLTFLoader` / `OBJLoader` / `STLLoader`. It applies every node's world matrix (and instancing) and merges everything into one non-indexed `Float32Array` of triangles. It throws `MeshImportError` with a Spanish, user-facing message. Draco/meshopt-compressed GLBs and external-file `.gltf` are rejected on purpose.
- **`SDFMeshStore`:** holds the meshes **outside `scene`**, because scenes are JSON-cloned and replaced by presets. Positions are kept as the file had them. `upAxis` (`y` | `z`, default `z` for STL because that's how Blender exports it) converts to editor space with Z-up `(x, y, z)` → `(x, z, -y)`, and is applied when computing `bbox` (`min/max/size/center`). The originals are never mutated. `onChange` re-renders the panels.
- **Selection:** `selectedMeshId` and the node selection are mutually exclusive (`selectNode()` clears the mesh). While a mesh is selected, the inspector shows `renderMeshInspector()` and `renderFrame` gets `null` as the node, so no node gizmo is drawn.
- **Drawing:** `Renderer.renderFrame(scene, node, meshBoxes)` draws each bbox with `drawWireBox()` (solid + label if selected, dashed otherwise). The boxes follow the gizmo toggle (H).
- **Framing:** `frameBBox()` keeps yaw/pitch, moves the camera so the bbox's bounding sphere fits the narrower side of the viewport, and sets `orbitTarget` to its center.

### Mesh SDF (grid → 3D texture → `sdMesh`)

- **When it bakes:** `MeshStore.onChange` in `app.js` starts `startSdfBake()` (`app-meshes.js`) for every mesh whose `sdf.status` is `'idle'`. That happens on import, and when the up axis or the resolution changes (both reset the status to `idle`). Resolution means voxels on the longest axis (32/64/96/128, default 64).
- **Exact data (`js/mesh-exact-data.js`, ES module, no dependencies):** `buildExactData(positions)` welds vertices, computes angle-weighted vertex and edge pseudo-normals (Bærentzen & Aanæs), builds a median-split BVH (leaves ≤ 4 triangles) and packs everything into one `RGBA32F` texture 1024 texels wide, or wider for huge meshes (layout in the file header). The layout is **indexed** (2026-12-02): nodes (2 texels), then each welded vertex once at `vertBase` (position, pseudo-normal), then each triangle at `triBase` with `triStride` texels: vertex indices as floats, the 3 edge pseudo-normals, and optional blocks at `shadeBase` (file normals), `colorBase` (colors) and `uvBase` (UVs); an absent block has base 0. JS readers use `exactVertTexel(E, j, c)`. `createSignedDistance(E)` is the JS twin of the GLSL traversal; its optional `maxDist` bound prunes the BVH without changing the result.
- **Worker (`sdf-bake-worker.js`):**
  - **No three.js any more:** it imports `./mesh-exact-data.js` only, so baking has no three.js dependency.
  - **Grid:** cubic voxels, with a 10 % margin around the bbox in editor space. Each voxel is the **exact** signed distance with pseudo-normal sign (identical to the shader). Neighbouring voxels pass `|prev| + voxel` as `maxDist` (1-Lipschitz bound). chef_hat: 0.3 s at 64, 2.2 s at 128, 19 s at 256.
  - **Result:** a `Float32Array`, indexed `x + nx*(y + ny*z)`, plus `exact` (the packed data), both transferred back (no copy).
  - **Measuring in Node:** run the module natively (`.mjs` + `import`). Under `vm.runInNewContext` it runs ~30× slower and the numbers are meaningless.
- **Order matters on completion:** `Renderer.uploadMeshSdf(id, data, nx, ny, nz, exact)` first (grid as `R32F` 3D texture, exact data as `RGBA32F` 2D texture, both `NEAREST` and read with `texelFetch`), then `MeshStore.setSdf({status:'ready'})`. Setting the status triggers the recompile, so the new shader that declares the samplers already finds its textures. `bindMeshTextures()` binds every active `sampler3D uMeshSdf_<meshId>` and `sampler2D uMeshData_<meshId>` to units 1..N each frame, or a 1×1 dummy if its texture is missing.
- **View (`mesh.view`):** `'exact'` (default) | `'grid'` | `'neural'`, chosen in inspector section 4 ("Ver en el editor").
  - **`'exact'` (`generateMeshExactFunction`):** `sdMesh_<id>` reads the grid first; if `|grid| > 2·slack` (slack = √3·voxel, the trilinear error bound for a 1-Lipschitz function) it returns `grid ∓ slack`, a safe bound; otherwise it calls `meshExact_<id>`, a BVH traversal with a 48-entry stack (`meshClosestPt`, Ericson's closest point with feature id; the sign comes from the closest feature's pseudo-normal). Outside the grid it returns the distance to the mesh bbox. The surface you see is always exact. It compiles fast with any triangle count: chef_hat (1320) and blob (5120) render at about 135–145 FPS.
  - **Verification:** `node tools/test-exact-sdf.js` runs a line-by-line JS replica of the GLSL against brute force (all triangles + winding number) on the samples: 0 distance error, 0 sign errors. With overlapping pieces the brute-force distance includes buried faces, so inside only `|d| ≥ brute` is required, plus a 1-Lipschitz check. It also checks the cluster export (`clusterSdf`, replica of `generateMeshClusterFunction`, with points near edges), the instanced export (`instancedSdf`) and the chef_hat wound backwards (`flipped`). Keep the replicas in sync when touching the GLSL.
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
- **"⬇ GLSL completo" (`exportFullGLSL()` in `app-meshes.js`):** a self-contained shader that can be pasted into WebGL1 editors. GLSL ES 1.00, with no textures and no arrays, mesh in local space (centered on the bbox). Quality first: each mesh goes as its **exact triangles** if it fits the limit, otherwise as its neural network (approximate, the toast says so), otherwise the export is refused.
  - **Closed mesh → clusters (`generateMeshClusterFunction`, data from `buildClusteredMesh` in `mesh-exact-data.js`, computed by the bake worker and stored in `mesh.sdf.cluster`):** the same distance and sign as the editor's exact view.
    - Unique vertices (position as the shortest decimal that round-trips to the same float32, `fmtExact`, plus pseudo-normal), vertex indices per triangle, and clusters of ≤ 16 triangles (BVH leaves) with their box, each in its own `if` tree.
    - One loop: each iteration reads a cluster header or evaluates one triangle; a cluster whose box is farther than the best distance is skipped whole (lossless). A 4×4×4 table (`meshStart_<id>`) gives the cluster of the triangle nearest to each cell, and the sweep starts there and wraps around: ~47 triangles evaluated per call on chef_hat (out of 1320), ~69 on the blob (out of 5120).
    - Sign by pseudo-normal: vertex normal stored, face normal computed. Edge normals are not stored: at an edge both faces tie and sign(n1·v + n2·v) = sign of the larger-magnitude term, so on a tie the larger |s| wins.
    - Nested loops (clusters → triangles) compiled ~30 % slower than the single loop, and a separate "nearest cluster" pre-pass cost an extra inlining for little gain.
  - **Instances (2026-12-04), `buildInstancedClusterMesh` in `mesh-exact-data.js`, `mesh.sdf.instanced`, `generateMeshInstancedFunction`:** repeated closed pieces (Blender duplicates, Array modifier, GLB instances) go into the code once. Pieces = connected components of welded vertices, local vertex order = first appearance; two pieces match if their triangle index lists are identical and a rigid transform (Horn's quaternion method, Jacobi on the 4×4) maps every vertex within `1e-6 × size` (mirrored copies are not matched). Used only if all pieces are closed and the distinct pieces are ≤ 80 % of the triangles. Each prototype is clustered in its own frame; each copy stores `m = Rᵀ` (as a `mat3`), `t`, its cluster range and its world box (`meshInst_`), plus a 4×4×4 table of the copy to start from. One loop: when a copy ends, its signed distance enters `res = min(res, …)`, and the next copy is skipped in one iteration if its box cannot lower `res`. Union = min: exact outside, a lower bound inside (1-Lipschitz), right sign even when copies cross. Smooth shading keeps the winning copy's triangle and rotates the normal back (`n * m`). Not used with file normals or file colors (they may differ between copies), nor with symmetry; `mesh.instanceExport` ('auto' | 'off', checkbox in inspector section 4). `samples/instancias.obj`: 9 copies of 2 pieces, 300 of 2316 triangles in the code (2316 would be over the 2048 limit), 53 KB, compiles in ~1–4 s; WebGL1 render of 36 864 points vs the JS distance: 0 sign and 0 magnitude differences. `testInstances` (replica `instancedSdf`) checks error < 1e-5 × size outside, never below brute force inside, slope ≤ 1, and that chef_hat and piezas-cruzadas get no instances.
  - **Symmetry (`buildSymmetricClusterMesh` + `foldSymmetry` in `mesh-exact-data.js`, `mesh.sdf.symmetric`):** the bake worker looks for n-fold rotation (n ≤ 64) around the X/Y/Z axis through the bbox center, with or without a mirror plane (vertices must map to vertices within 0.5 % of the size). The export keeps only the triangles touching one wedge (between two mirrors, normals from the full mesh) and the shader folds `p` into it (`atan`, `mod`, mirror) after the bbox early-out. With mirrors the nearest point of a point in the wedge lies in the wedge (reflection group), so a truly symmetric mesh gives the same result (torus: 32 of 256 tris, error 2e-7; L: 16 of 20). Rotation without mirror keeps 3 sectors and needs n ≥ 6. The worker measures the real error against the full mesh (3000 points): `mesh.symmetryExport` 'auto' uses it only when maxErr ≤ 1e-5 × size; otherwise the user ticks "Usar simetría" in inspector section 4. chef_hat is only *almost* symmetric (10 pleats + mirror, one pleat differs): 128 of 1320 tris, code 708 KB → 75 KB, compile 18 s → 1.1 s, max error 1.09 % of the size (mean 0.015 %). The user's target GLSL editor choked on the 708 KB file, so they chose this (2026-11-30).
  - **Orientation:** pseudo-normal signs assume outward normals, so it is fixed in two places:
    - **`buildExactData`, per piece** (connected component, union-find on welded vertices): a closed piece with negative signed volume is flipped; an open piece follows the total volume (the old global rule, identical for one-piece meshes). It returns `flipped`, `parts` and `flippedParts`. Without it, an inward-wound file (e.g. the bench's UV sphere) rendered as a solid box.
    - **`mergeTriangles` in `mesh-import.js`:** when a node's world matrix has a negative determinant (a mirror), it swaps the 2nd and 3rd vertex, as glTF requires. three.js only compensates when drawing. Before this, an L plus its mirrored copy (`samples/l-shape-espejo.glb`) had total volume ~0 and 52 % of points got the wrong sign.
  - **Closed pieces that interpenetrate (2026-12-04): union sign.** A piece's pseudo-normal is only right for *that* piece: a point inside piece B whose nearest face is a face of A buried in B read as outside (`samples/piezas-cruzadas.obj`: 438 of 3000 test points, 14.6 %; CSG cuts showed streaks and holes). Now:
    - **Detection (`buildExactData` step 4a + `detectOverlaps`):** candidates are closed pieces whose bbox meets another closed piece's (sweep on X). A pair overlaps if a vertex of one is inside or within `1e-6 × size` of the other (touching and nested count), or an edge of one crosses a triangle of the other (two bars in a cross have no vertex inside the other). Open pieces never take part.
    - **BVH:** each candidate is its own subtree (the top levels split by whole groups; the remaining triangles form one last group), so its nodes `[root, nodeEnd)` and leaves (clusters) are consecutive. Overlapping pieces get a slot 1..`pieceCount` in texel 0 `.w` of their triangles and an entry in the table at `pieceBase` (2 texels: box + root node). With no candidates the BVH and data are as before.
    - **Distance (`createSignedDistance`, `meshExact_` via `meshNearest_`/`meshSide_`, cluster export):** after the normal search, if the nearest triangle's slot is > 0, every other overlapping piece whose box contains p is searched alone from its root. Inside any = inside; the magnitude inside is the largest of d and the depth in each containing piece (all are lower bounds of the distance to the union's boundary, and it is still 1-Lipschitz: the test measures ≤ 1.0000). Outside is unchanged and exact. A non-overlapping piece (slot 0) cannot contain another piece's point, so it costs nothing.
    - **Cluster export:** the same in the single loop: when a pass ends, the next one sweeps one piece's clusters (`meshPiece_<id>` table, `pc` from `meshClus_`); loop bound `2·(N+K) + NP + 2`. Ties only take the sign from the same piece. Without overlapping pieces the generated code is byte-identical to before (checked on chef_hat, torus, L).
    - **Measured:** piezas-cruzadas 0 sign errors (JS, GLSL replica and the exported GLSL compiled in WebGL1: 36 864 points, 0 sign and 0 magnitude differences; export compiles in 2.8 s). BVH visits dropped 65 → 34, because pieces split better than the median.
    - **Not covered:** the symmetric export (its wedge is open, so no pieces), and open or non-manifold pieces.
  - **Open or non-manifold mesh, or not baked yet → winding number over all triangles (`generateMeshTrianglesFunction`):** exact distance (iq `udTriangle`, squared) plus a sign from the winding number (`|w| > 2π` means inside). Every step walks all triangles.
  - **Dead code:** in `meshMode: 'export'` only, `pruneUnusedGLSL` drops the template's function blocks nobody calls (`sphere`, `sdBox`, `opSmooth*`, `rotate2d` when unused) and unread uniforms (`backbuffer`). It is lossless and saves ~0.8 KB. The editor output keeps them, for "Editar Manual". `node tools/glsl-dead-code.js file.frag` reports unused functions, globals and locals, trivial copies, repeated literals and comment bytes in any generated shader. Checked 2026-12-02: after pruning, the network and cluster exports have no dead code left. Hoisting repeated literals into constants would save < 1 %.
  - **Downloads and copies:** it downloads `sdf-shader-completo.frag` and also copies it to the clipboard. The toast does not wait for the clipboard.
  - **Limits:** a warning above 300 triangles; exact up to 2048 triangles (closed) or 1000 (open); above that, the network if trained, otherwise refused. Shadertoy target: a closed mesh over 2048 is still exact if its tables fit in `ARRAY_BUDGET` (`clusterArrayCost(M, { texels, instances })` in `shader-mesh.js`, equal to what the generator emits; the whole scene must fit, otherwise the biggest such meshes go to the network or are refused). In practice ~3000 triangles (`samples/esfera-relieve.obj`: 2976 tris, 3879 vec4); blob-organic (5120 tris) needs 6803 and does not fit.
  - **Shadertoy target (2026-12-07), `target: 'shadertoy'`, select next to the button (`#selFullGLSLTarget`, saved in `localStorage` `sdfeditor.fullGLSLTarget`):** GLSL ES 3.00 in Shadertoy's form: no `#version`, precision or uniform declarations (Shadertoy prepends them), `mainImage(out vec4 fragColor, in vec2 fragCoord)`, `time` → `iTime`, `resolution` → `iResolution` (`toShadertoy` in `shader-generator.js`), and the loop cut is `#define ZERO min(iFrame, 0)`. The GLSL ES 1.00 output is unchanged byte for byte.
    - **Tables as packed `const` arrays** (`vec4Records`, `ivec4Table`, `uvec4Table`, `triIndexTable` in `shader-mesh.js`) instead of if-trees, with the same accessor functions (`meshVert_`, `meshTriIdx_`…), so the distance loop is the same code. Same literals as 1.00 (`fmtExact` positions etc.): vertices 2 per 3 `vec4` when they are 6 floats, otherwise `ceil(F/4)` `vec4` each; triangle indices 3 × 10 bits per `uint` (V ≤ 1024) or 16-bit, 4 per `uvec4`; cluster/piece boxes 2 `vec4` with counts as floats; start cells `ivec4`; instances 5 `vec4` (`mat3` + t + range + box); winding triangles 3 `vec4`; export texture RGB 10 bits per `uint` (finer than 1.00's 3 decimals). The vector component is picked with `j == 0 ? q.x : …`: `q[j]` with a variable index is emulated by ANGLE (it warns that it is slow).
    - **Array budget `ARRAY_BUDGET` = 4000 elements for the whole scene:** measured with `tools/array-bench.html` (ramped, Chrome/D3D11): packed arrays compile in ~0.75 ms per element (1024 → 0.5 s, 4000 → 3.1 s) and draw fine; past 4096 there is a cliff (4600 → 8.4 s), so the budget stays below it. Over the budget, the biggest meshes fall back to if-trees (`LOOKUP_NOTE_300`), and the toast says so.
    - **One `de()` call site (both targets since 2026-12-07; `oneDe` in `shader-generator.js`, any export with exact or network meshes):** `march()` does the ray march and then the 4 (or 5, smooth/colored) normal samples in one loop and passes `n` to `shade(p, dir, n)`; `normal()` is not emitted. Same operations in the same order (`objcol` too). Reason, measured on chef_hat (file normals, whole scene): `de()` in one place compiles in ~5–6 s, in two places (march + `normal()`) 33 s. 1.00 uses `for (int i = 0; …)` (ES 1.00 needs constant loop bounds), Shadertoy `ZERO`; the 1.00 output changed only there, and it is pixel- and `de()`-identical to the Shadertoy one (so to the old 1.00): compile 1.00 chef_hat clusters 11.6 → 5.2 s, 1102-vertex sphere 34.9 → 13.0 s.
    - **Checked with `tools/shadertoy-check.html`:** 1.00 vs Shadertoy compiled side by side in WebGL2 (Shadertoy's wrapper), `de(p)` at 64×64 points bit-identical and 0 different pixels at 96×96 for every sample representation (symmetry, clusters, instances, crossing pieces, texture, winding, a 1102-vertex sphere for 16-bit indices). Sizes: chef_hat 166 → 85 KB, piezas-cruzadas 113 → 59 KB.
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
  - **No dead neurons (measured 2026-12-02, L and blob at Normal, blob at Máxima):** no weight is exactly 0, and zeroing even the least useful neuron adds 0.2 % of the size as max error on the surface, 2–4× the net's own mean error. The only exception was one neuron in the Máxima net, and dropping a single neuron saves nothing because neurons go in `mat4` blocks of 4. Pruning is lossy, so it is not done.
  - **Tried and discarded:** a narrower band (0.05) gives only ~15 % less mean error, but caps each raymarching step inside the bbox at half and risks running out of steps in empty parts of the box. Metrics are always measured in the fixed |d| < 0.05 strip so qualities stay comparable.
  - **Lipschitz:** the shader returns `clamp(y, -band, band) * scale / lipschitz`. The slope is measured only where the *true* distance is inside the band (×1.2 margin): farther away the clamped step is already shorter than the true distance. Measuring wherever the *output* was in the band picked up spurious far-field points and gave 3–4× slower marching.
  - **GLSL (`generateMeshNeuralFunction`):** GLSL ES 1.00, weights as literals in `mat4 * vec4` blocks of 4 neurons (OMEGA already folded into W and b), bbox early-out. 24×2 compiles in ~0.25 s in WebGL1 (ANGLE/D3D11), 32×2 ~0.5 s; deeper nets (32×3) cost much more.
  - **Where it's used:** `mesh.view` (`'grid'` | `'neural'`, "Ver en el editor") picks what the editor draws. `meshMode: 'export'` ("⬇ GLSL completo") uses the exact triangles when they fit the limit and the network only above it (`app-meshes.js` sets `info.neural = null` for meshes that go exact). Changing the up axis discards the network.
  - Test model: `samples/blob-organic.obj` (5120 triangles).
- **Export:** OUTPUT embeds the grid of every `uMeshSdf_*` uniform found in the shader, plus the exact data for every `uMeshData_*` and the color texture (RGBA8, all layers) for every `uMeshTex_*` (this works in manual mode too). Checked in Chrome (2026-12-08) by rendering the HTML in an iframe at the editor's paused time: with the same shader code, 0 different channels out of 1.76 M with chef_hat and textura.glb in the scene (the editor's own frame differs at a few silhouette pixels only because its camera is in uniforms). Everything goes in as float32 base64 (`R32F` / `RGBA32F`, `NEAREST`), lossless versus the editor. chef_hat at 64 gives a 1.4 MB HTML. `toHalf()` stays exported for tests only.
- **Compile cost of "GLSL completo" (measured with `tools/compile-bench.html`, Chrome/D3D11):** winding mode (format A) about 5 ms per triangle (256 → 1.3 s, 512 → 3.2 s, 768 → 5.9 s). Cluster mode (`?formats=A,K`, pixel-identical to A): ~20 % slower to compile (384 → 2.9 s, 768 → 6.6 s, 1024 → 9.3 s, chef_hat 1320 → 14 s, 2048 → 28 s, superlinear; no context loss) but ~25× fewer triangle tests per step: chef_hat runs at ~220 ms/frame at 1080p, where A would pass the ~2 s TDR. Measured 2026-11-30. Blocks of K triangles per leaf were 2–4× slower; pseudo-normals add almost nothing; the cost is the loop structure and the amount of data.
- **Reference numbers:**
  - `samples/l-shape.obj` at 64: 47×64×30 voxels in about 0.25 s, matching the exact analytic SDF to about 1e-7.
  - Soldier.glb (11k tris): about 0.8 s at 64³ and about 6 s at 128³, and the UI keeps running at full frame rate.

- **Fidelity vs. Blender (phase 1, 2026-12-02):**
  - **Step factor:** `isExactMeshScene` makes `de()` return `d` (step 1.0) instead of `d * stepFactor`. It applies when every enabled node is a mesh with exact distance (`exact` view or export triangles) and nothing breaks the distance bound: no twist, bend, displace, size modulation, index wave, repetition or symmetry, on the node or global. CSG and smooth are fine (they never lengthen the distance). The GLSL says so in a comment. On chef_hat with 0.6 there were 5 silhouette holes, with 1.0 none, and 40 % fewer steps.
  - **Small objects:** `det` is an absolute world distance. With an object under det×500 (0.5 at the default 0.001), `smallMeshDetWarning` shows a toast when the node is added and a warning in its inspector. Measured with chef_hat at size 0.1: depth error 3.3 %, normals 45° at p95.
  - **`globals.srgbOutput`** ("Salida sRGB (como Blender)", off by default so the shader is unchanged): `shade()` turns `objcol` to linear, lights it and returns sRGB. The background is not touched.
  - **"Cómo exportar desde Blender" guide:** a collapsible list in "Mallas importadas" (`BLENDER_EXPORT_TIPS` in `app-meshes.js`).
- **Smooth shading (phase 2, 2026-12-02), `mesh.shading`:** `'auto'` (default) | `'smooth'` | `'flat'`, chosen in inspector section 4 ("Sombreado"). The distance never changes, only the normal. It works in the exact view and in the cluster export; grid, network and winding-number meshes stay flat.
  - **Frozen plane:** `NORMAL_LOOP_SMOOTH` runs `de()` 5 times in one loop, so `de()` still appears once in the code (D3D inlines per call site).
    - **Iteration 0** (`meshNrmMode = 1`, at p): each smooth mesh records `meshP0_<id>` (its local point, already folded by symmetry), `meshD0_<id>` (its exact distance) and `meshN_<id>`.
    - **Iterations 1..4** (`meshNrmMode = 2`, the tetrahedron): the mesh returns `d0 + dot(q − p0, N)` without searching. Node transforms, folds, CSG and smooth apply to that plane as usual, so the finite differences give N in world space.
    - The search runs once per normal instead of 4 times.
  - **`meshSmoothN`:** barycentric interpolation of the vertex pseudo-normals already in the data (texels 3..5; `vertexNormals` in the export), so no extra data. In `'auto'`, a corner whose vertex normal is more than 30° from the face normal uses the face normal (`SMOOTH_COS`).
  - **`meshNrmBlend`:** between 4·det and 16·det from the mesh surface it fades to the exact gradient `sign·normalize(p − cp)`. Without it, the inside of a subtraction that cuts the mesh got speckled.
  - **In the exact view,** `sdMesh_<id>` wraps `sdMeshBase_<id>`. In the cluster export the checks sit after the bbox early-out and the symmetry fold, and the loop keeps the best triangle (`ba…bcp`) instead of fetching it again, since a second fetch would be a second inlined call site.
  - **Off (flat) when:** `shading === 'flat'`. With no smooth mesh, the output is byte-identical to before.
  - **Same mesh in several nodes (2026-12-04):** what `sdMesh_<id>` records is one per mesh, so each node calls its own wrapper `sdMesh_<id>_<n>` (n = node number), which copies the record into its own `meshP0_/meshN_/meshD0_/meshCol_<id>_<n>` in iteration 0 and returns its own frozen plane in the tetrahedron. Still one search call per node, as before, so no extra compile cost. Before, the mesh went flat and lost its file colors. With the mesh in one node the output is unchanged.
  - **Cost (Chrome/D3D11, same session, ANGLE cache bypassed with a random comment):**
    - chef_hat symmetric export: 1.5–1.7 s flat vs 1.8–1.9 s auto.
    - Full chef_hat (1320 tris): 25.5 s flat vs 30.6 s auto, so about +20 % compile and +2 KB.
    - The flat time was 14 s in November with the editor idle; it was rendering during this measurement.
    - FPS: capped by vsync (~140) in both, not measurable this way.
  - **Measured against chef_hat.obj's own `vn`** (20k surface points): flat 7.1° mean (p95 34°), auto 6.8° (p95 30°), smooth 15.6°. chef_hat has **custom split normals**: 330 split edges with dihedral angles from 1.1°, and smooth edges up to 138°. No angle rule reproduces them; the best per-corner Smooth-by-Angle fan (θ = 30°) is still 5.4° off. Matching Blender exactly needs the file's normals (phase 3, per-corner normals). On meshes without custom normals (blob, STL) auto removes the facets completely.
- **File normals (phase 3 R2/E2, 2026-12-02), `shading: 'file'` ("Del archivo"):** the default when the file brings vertex normals. The option only appears for those meshes. The distance and sign never change; these normals are only for shading.
  - **Import (`mesh-import.js`):** `mergeTriangles` returns `{ positions, normals }`, one unit normal per corner, or `normals: null`.
    - GLB counts if any primitive has `NORMAL`. A primitive without it gets (0,0,0) and the face normal later.
    - OBJ counts only if the text has `vn` lines; otherwise OBJLoader invents flat ones. STL never counts.
    - Normals use `Matrix3.getNormalMatrix` (inverse transpose) and the same mirrored corner swap as the positions.
    - The store keeps `mesh.normals`; `getEditorNormals` applies the up-axis rotation.
  - **`buildExactData(pos, leaf, { cornerNormals })`:**
    - With normals, each triangle gets 3 more texels at `shadeBase` holding the corner normals.
    - The normals follow the triangle through the per-piece flip (corner swap), and a piece whose normals point inward on average is negated.
    - Everything that walks triangles uses `E.triStride`, including the GLSL (`${stride} *`) and the test replica.
  - **Cluster export:**
    - `buildClusteredMesh(…, { cornerNormals })` makes a vertex a position plus a normal, so hard edges split vertices; it adds `shadeNormals`.
    - `buildClusterVariants` builds the variants with file data, keyed `'n'` (normals), `'c'` (colors) and `'nc'` (both). The worker returns them as `sdf.clusterVariants`, and `buildSymmetricClusterMesh` returns `variants` for the wedge. `exportFullGLSL` picks the key from `shading === 'file'` and `colorMode === 'file'`.
    - `meshVert_` gets a third `out vec3 vs`, written with `fmtShade` (4 significant digits). The pseudo-normal `n` still gives the sign.
  - **Shading:** `SMOOTH_COS.file = -2` (always interpolate). In the exact view `meshSmoothN` reads the `shadeBase` texels; in the export it reads `vs`.
  - **Measured on chef_hat** (20k surface points vs its `vn`): file 0.00° mean and max, against 6.8° for auto. Vertices go from 662 to 1017 (129 in the symmetric wedge).
  - **Cost (Chrome/D3D11):**
    - Symmetric export: 72 KB / 1.7–1.9 s (auto) vs 87 KB / 2.3 s (file).
    - Full export: 724 KB / ~30 s (auto) vs 900 KB / 40 s (file), measured before the compact tables below.
- **Huge meshes (2026-12-02), `samples/Skeleton_Hand.obj`:** an Artec scan, 155 MB, 2 123 160 tris, in mm, 2216 open edges (the open back of its stand).
  - **Bug it hit:** the exact data needed 1024 × 20 811 texels, above the GPU's `MAX_TEXTURE_SIZE` (16 384). `texImage2D` failed silently, the shader read zeros (every triangle at the origin) and the mesh rendered as a big sphere.
  - **Width:** `buildExactData(…, { maxTextureSize })` starts at `min(1024, max)` and doubles the width until the height fits. It returns `width`, `widthLog2`, `texels` and `fits`. The texel order is linear and unchanged; the GLSL reads `ivec2(k & (w − 1), k >> log2 w)` with `info.exact.widthLog2`. The hand: 2048 × 10 406, 325 MB with the old layout; 1024 × 12 519, 196 MB indexed. `testWideTexture` checks that the data match the 1024 build and that `fits` is false when nothing fits.
  - **Guard:** `Renderer.uploadMeshSdf` returns false when the texture is too big, `exact.data` is null (worker drops it when `!fits`) or `gl.getError()` reports a failure (e.g. out of memory). `app-meshes.js` stores `sdf.exactGpu`, shows a toast and an inspector warning, and `getMeshShaderInfos` sends `exact: null`, so the generator draws the grid.
  - **Worker:** skips `buildClusteredMesh`/variants above 4096 tris (Shadertoy can take ~3000 exact) and the symmetry search above 2048 × 64 (they only serve the GLSL export, which cannot take them exact). `bake()` in `sdf-baker.js` takes `maxTextureSize` (from `Renderer.getMaxTextureSize()`).
  - **Measured in Chrome:** bake 25–30 s; renders correctly in the exact view.
  - **Indexed layout (step 3, done):** 9 → 4 texels per triangle plus 2 per vertex. The hand: 21.3 M → 12.8 M texels (−40 %), 325 → 196 MB. All tests give the same distance and sign (error 0), and the "GLSL completo" exports of chef_hat (full and symmetric) are byte-identical. The leaf loop reads 1 index texel plus 3 dependent vertex fetches instead of 3. Measured A/B in Chrome on the hand, same view and same procedure: 24 FPS indexed vs 21 FPS old. Earlier readings of 5–11 FPS were noise from the counter right after recompiling.
- **Closing holes (2026-12-02), `mesh.closeHoles` (default true, checkbox "Cerrar agujeros" in inspector section 4, shown only when there were holes):** `fillHoles` in `mesh-exact-data.js`, run by `buildExactData(…, { closeHoles })` right after welding, before orientation. The file is never changed.
  - **Why:** Skeleton_Hand's stand has no back face (a flat 113 × 75 mm hole plus 9 islands). Near the hole the pseudo-normal sign broke, and the base rendered as a hollow box full of smears: the user saw "un gran mesh sin forma".
  - **Algorithm:** boundary edges are a→b without b→a and used once. They form loops; a loop through a vertex with two boundary edges is left open (`holes.left`). Each loop is filled reversed, in its Newell plane. Smaller loops that are nearly coplanar, inside it and opposite in orientation are islands: they are bridged in (Eberly: from the island's rightmost vertex to a visible polygon vertex; a ray that lands exactly on a vertex uses it directly), then ear-clipped. If clipping stalls, a fan from a new center vertex is used. Fill triangles get the face normal, the boundary vertex color, and texture layer −1.
  - **Plumbing:** the same option reaches `buildClusteredMesh`, `buildClusterVariants` and `buildSymmetricClusterMesh` (bake worker), and `buildSampler` in the neural worker (`SDFBaker.train` options), so the exact view, the grid, the "GLSL completo" clusters and the network all see the same closed mesh. `SDFBaker.bake(…, resolution, { maxTextureSize, closeHoles }, callbacks)`. `MeshStore.setCloseHoles` resets the SDF and the network.
  - **Test:** `samples/caja-abierta.obj` (box with a hole with an island on top and a simple hole at the bottom). `testHoles`: closed, error 1e-16 against the analytic box, 0 sign errors (206 without closing), clusters exact too.
  - **Skeleton_Hand:** 10 loops, 2232 triangles, about 3 s more of baking. 5 non-manifold edges remain: "dangling" scan triangles at the rim (two of their edges are boundary) get duplicated reversed by the fill. Forbidding those diagonals stalled the ear clipping and the fan made it worse (18), so they stay. The inspector says "N aristas no-manifold" instead of "no es cerrada" when there are no open edges.
  - **Look:** the lid shows faint lines along the fill triangles, because the scanned rim is not perfectly flat (0.7 mm) and long triangles tilt slightly. Interior points (constrained Delaunay) would fix it; not done.
- **Huge meshes enter at size 2 (2026-12-02):** `addMeshNodeToScene` normalizes meshes longer than `MESH_AUTO_NORMALIZE` (20) like "Normalizar a 2" (size 2, position scaled), frames them and shows a toast; "Original" goes back. `frameMesh` (🎯 in the list and "Encuadrar" in the inspector) frames the node as placed (position, size, sx/sy/sz; bounding-sphere radius so rotation does not matter). `frameBBox` raises `globals.maxdist` to cover the framed object (`dist + 2·radius`, rounded up to 10).
- **Compact lookup tables (2026-12-02), `lookupTree` in `shader-generator.js`:** every data table of the export uses it.
  - **Format:** no indentation, `if (i <= mid) {` and `} else {` on one line, plus a `// Tabla de datos…` comment (`LOOKUP_NOTE`) so readers know why the `if`s are there. Covered tables: cluster `meshVert_`, `meshTriIdx_`, `meshClus_`, `meshStart_`, and winding-number `meshTriData_`.
  - **Why it mattered:** indentation was 73 % of the bytes (depth ~11, 4 spaces per level).
  - **Same code:** the output is identical apart from whitespace, checked by stripping whitespace and diffing against the previous generator.
  - **chef_hat sizes now:** full file-normals export 900 → 244 KB (17 955 → 10 373 lines). Symmetric 87 → 36 KB (file) and 72 → 28 KB (auto). The full exact export now fits the user's editor (~700 KB limit).
  - **Compile (Chrome/D3D11, one run each):** full 30 s (was 40 s), symmetric 2.0–2.1 s (was 2.3 s). Possibly less parsing; not confirmed with repeated runs.
  - **Why if-trees at all:** GLSL ES 1.00 has no array initializers. Big `const` arrays (ES 3.00) of loose scalars hang D3D11 (packed in `vec4` up to ~4000 elements they are fine: the Shadertoy target uses them). Textures and uniforms are not available in a self-contained export. A binary tree gives ~log2(N) compares per lookup and keeps the distance code at one call site, which is what keeps D3D inlining in check.
  - **Smooth union of meshes that pass through each other (fixed 2026-12-04):** far from its surface a mesh returned the trilinear grid (∓ slack), and the blend mixed that faceted gradient in near the other mesh (a skirt of streaks). `generateMasterShader` now computes, per mesh, the largest smooth-blend radius `k` of its nodes converted to mesh units (`k / (size/maxDim · min(sx,sy,sz))`), editor mode only, and `generateMeshExactFunction` widens the exact band to `2·slack + k`. Without smooth ops the code is unchanged.
- **File colors (phase 3 R6, 2026-12-02), `mesh.colorMode`:** `'file'` (default when the colors vary) | `'node'`. Chosen in the "Color" select of the mesh inspector.
  - **Import:** each corner's color is the material color times the vertex color, converted from linear to sRGB. three.js leaves glTF `baseColorFactor`/`COLOR_0` and OBJ `v x y z r g b` in linear.
    - Multi-material meshes are resolved through `geometry.groups`. The vertex color counts only if the material has `vertexColors`.
    - All white means no colors (`colors: null`). STL has none.
  - **Store:**
    - One single color becomes `mesh.uniformColor`; `addMeshNodeToScene` uses it as `color1`, so it costs nothing in the shader.
    - Varying colors are kept in `mesh.colors` (per corner), plus `meanColor`, the far-field fallback.
  - **Exact view:** the colors go in 3 texels per triangle at `colorBase` (corner c = `.rgb` of texel `colorBase + c`). Before the indexed layout they used the free `.w` of texels 0..8. `buildExactData(…, { cornerColors })` sets `hasColors`.
  - **Cluster export:** `meshVert_` gets `out vec3 vc` with 3 decimals (`fmtColor`), and vertices split by color.
  - **Shader:**
    - `vec3 meshCol_<id>` is recorded in iteration 0 of `normal()` (`meshNrmMode == 1`), the same as the smooth normal: barycentric weights from `meshBary` at the closest point. Far from the surface it is `meanColor`.
    - The mesh node's color is `meshCol_<id>`. Its `colorConfig` is ignored while colors come from the file.
    - With colored meshes, `shade()` calls `normal()` before reading `objcol`.
    - The smooth normal loop and helper are used even when shading is flat. Without colored meshes the output only changes by the `meshBary` refactor.
    - A mesh in several nodes works through the per-node wrappers (see smooth shading).
  - **Symmetry:** shape symmetry does not imply color symmetry. `buildSymmetricClusterMesh` measures `symmetry.colorErr` (600 surface points, largest channel difference). With colors from the file, the `'auto'` symmetry export also needs `colorErr ≤ 2/255`, and the inspector shows the result.
  - **Cost:** torus-colores (256 tris) export: 3.1 s without colors vs 3.9 s with them (+27 %), +4 KB.
- **Textures (phase 3 R7, 2026-12-02), editor only:** the base color texture (`material.map`, glTF `baseColorTexture`) is drawn in the exact view, multiplied by the R6 colors. A textured mesh always keeps `colors`, even when uniform.
  - **Import (`mesh-import.js`):**
    - `mergeTriangles` returns per-corner `uvs` (2 per corner) and per-triangle `triLayers` (-1 = no texture), plus the maps.
    - UVs come from `map.channel` (`uv`, `uv1`…) with `map.matrix` applied (KHR_texture_transform); `flipY` maps v to 1 − v. Two materials with the same image share a layer.
    - `rasterizeTextures` draws every map to a canvas at one common size (the largest, capped at `MAX_TEXTURE_SIZE` = 2048) and returns RGBA8 sRGB pixels, one layer after another, row 0 at the top. GLTFLoader sets `flipY = false`, so no flip is needed.
  - **Exact data:** `buildExactData(…, { cornerUVs, triLayers })` adds 2 texels per triangle at `uvBase` (after the optional normals and colors): `(uA, vA, uB, vB)` and `(uC, vC, layer, density)`. Density is √(UV area / area), UV per world unit. The per-piece flip swaps the corner UVs.
  - **Renderer:**
    - `uploadMeshTexture` creates a `TEXTURE_2D_ARRAY` (RGBA8, mipmaps, REPEAT, trilinear) bound to `uniform sampler2DArray uMeshTex_<id>`. It is uploaded on import, not on bake.
    - `deleteMeshTexture` runs in `removeMesh`.
    - REPEAT applies to every layer; per-texture CLAMP is not supported.
  - **Shader:**
    - In the color block (`meshNrmMode == 1`): `uv` is interpolated with `meshBary`, and the sample is `textureLod(uMeshTex, vec3(uv, layer), lod)` with `lod = log2(meshPix · density · textureSize)`.
    - The mip level is computed by hand because there are no reliable derivatives inside `normal()`.
    - `march()` sets `float meshPix = td / (resolution.y · fov)`, the world size of a pixel at the hit point, only when a textured mesh exists.
    - sRGB × sRGB equals linear × linear with gamma 2.2.
  - **Export, texture inside the GLSL (2026-12-04), `mesh.textureExport`** (16 by default, 0/16/32/64, "Textura en ⬇ GLSL completo" in the inspector): the texture goes downscaled (box average of the sRGB pixels, `textureForExport` in `full-glsl-export.js`, cached per size) as one more if-tree table `meshTex_<id>` (one leaf per texel, all layers), read by `meshTexSample_<id>` (bilinear, REPEAT via `mod`, a 4-iteration loop around a single call). The vertices carry their UV and layer (`meshVert_` gets `out vec3 vt`; `vertexUVs` from `buildClusteredMesh(…, { cornerUVs, triLayers })`, which reads the `uvBase` texels; worker variants `t`/`nt` with the **base** colors) and the color is base × texture, as in the editor. Only with "Color: Del archivo", cluster export, no symmetry (the wedge keeps the sampled vertex colors). Cost (textura.glb, 2 layers, Chrome/D3D11): 49 KB / 3 s without, 87 KB / 5 s at 16, 179 KB / 11 s at 32. Checked by rendering the export in a WebGL1 canvas next to the editor: same pattern. Golden case `mesh-textura-export`.
  - **Export without texture (0, or symmetric):** `bakeTextureIntoColors` stores `mesh.exportColors`, which feed the worker's cluster variants and the symmetric wedge.
    - Per triangle: a least-squares linear fit (one color per corner) over 28 barycentric samples of the texture.
    - Then each vertex (position + layer + base color) is averaged, so the vertex count does not grow.
    - Texture detail finer than the triangles is lost in the export only.
  - **Verified in Chrome with `samples/textura.glb`:** two layers of different sizes scaled to 64×64, correct orientation, REPEAT stripes, and no seam jump.

### Undo and projects (2026-12-04)

- **Undo/redo (`app-history.js`):** ↶ ↷ buttons, Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y. `recompileSceneShader` schedules a snapshot of `scene` (JSON, `globals.camera` left out) 400 ms after the last change, so a slider drag is one step; max 200. Restoring keeps the current camera. Meshes are not in the history (they live in `SDFMeshStore`).
- **Project (.sdfproj):** 💾 Guardar (Ctrl+S) / 📂 Abrir (Ctrl+O). JSON with the scene and `MeshStore.serialize(id)` for each mesh (file data: positions, normals, colors, UVs, layers, texture; settings in `SAVED_SETTINGS`; the trained network). Typed arrays go as `{ __typed, b64 }` (`project-file.js`). The SDF is not saved: it is rebaked on open. Opening replaces meshes and scene, keeps the mesh ids (nodes find them) and resets the history.
- Any Ctrl combination returns early in the key handler, so Ctrl+S no longer triggers the scale tool.
- **"⏱ Medir compilación del GLSL completo"** (mesh inspector section 4): compiles the export in an offscreen WebGL1 context with `KHR_parallel_shader_compile` (the page keeps running) and shows "Última medición".

### Data flow

`scene = { globals, nodes[] }` is plain JSON. Presets are deep-cloned with `JSON.parse(JSON.stringify(...))`. Every UI mutation calls `recompileSceneShader()`: `generateMasterShader(scene, { meshes: getMeshShaderInfos() })` → textarea → `Renderer.updateFragmentShader()` → status/error UI. `requestAnimationFrame` calls `Renderer.renderFrame(scene, selectedNode, meshBoxes)`. If compilation fails, the previous valid program stays active. While "Editar Manual" is on, the generator is bypassed and the textarea is the source of truth.

Scene values (params, transforms, lights) are written into the GLSL as **literals**, not uniforms.

**Live sliders (2026-12-08), `js/live-params.js` + `compileEditorShader()` in `app.js`:** a slider drag does not recompile on every event. `recompileSceneShader` still generates `currentShaderCode` and `renderCode` every time (cheap); only the GPU compile is skipped.
- `changedNumbers(prev, scene)` compares the scene with the previous call's (camera left out). If only 1..3 numbers changed (a slider, an XYZ row, the gizmo), `buildTemplate` generates the shader 3 times with sentinel values (7301.2345, 8603.7189, 0.3719, +offsets per path) and turns `fmt(v)` into `uLive<i>` and `fmt(-v)` into `(-uLive<i>)`. If the 3 texts match, the template (`uniform float uLive<i>;` after `uniform float time;`) is compiled once.
- While `matches(template, scene, renderCode)` holds (the template with the current values put back as literals is **textually identical** to `renderCode`), each event only calls `Renderer.setLiveValues` with `Number(fmt(v))`, the same float as the literal. So a value the generator clamps, rounds or branches on (e.g. 0 skips a line) just falls back to the normal compile at that value; correctness never depends on the sentinels.
- No negative sentinel on purpose: many values are clamped (`Math.max(0, …)`), and those sliders would never get a template.
- Not used in "Editar Manual". The shown/copied/exported code never has `uLive`; the generator and the goldens are unchanged.
- Measured in Chrome (2026-12-08): base_user, 30 events of "Radio" → 1 compile instead of 30, 0 different pixels vs the literal shader. Position X in a repeated domain: 1 compile, 410 of 1.7 M channels off by 1/255 (the compiler folds literal constants, not uniforms). With chef_hat in the scene, 20 events of rotation → 1 compile.
- Still recompile per event: values the generator transforms (Pasos, Repeticiones, Sectores, N° de Capas, mesh size and scale, Suavizado (k) with meshes), and the first event of each new slider.

**Camera (2026-12-02):** the editor compiles a second version, `generateMasterShader(…, { cameraUniforms: true })` (`renderCode` in `app.js`), with `uniform vec3 uCamPos`, `uniform vec2 uCamRot` (yaw, pitch) and `uniform float uCamFov`, set by `renderFrame` every frame. Orbit, pan and wheel call `cameraMoved()`, which does not recompile. After 250 ms without movement it calls `recompileSceneShader()`, which refreshes the panel's code (`currentShaderCode`, camera as literals, the version that is shown, copied and exported, unchanged byte for byte) and hits the renderer's cache (`updateFragmentShader` skips identical source). Before, every mouse event recompiled: ~700 ms each with Skeleton_Hand. While moving, `Renderer.setInteractive` draws at 0.5× (FPS < 45) or 0.35× (FPS < 20), decided when the move starts, and restores the resolution afterwards. In "Editar Manual" the camera does not move the view (it is written in the user's code).

### GLSL files (2026-12-08)

`glsl/` holds the GLSL that does not depend on data:
- `glsl/primitives/<categoría>.glsl`: one block per primitive, named by its `key`.
- `glsl/helpers.glsl`: the `registerHelper` helpers (`dot2`, `ndot`, `opSmooth*`, `rotate2d`…). Their names and dependencies stay in `sdf-library.js`, in registration order.
- `glsl/mesh-helpers.glsl`: `MESH_TRI_HELPER`, `NORMAL_LOOP`, `NORMAL_LOOP_SMOOTH`, `MESH_SMOOTH_HELPER`, `MESH_EXACT_HELPER` (`shader-mesh.js` reads them with `SDFGLSL.get`; the comments explaining them stay in the JS).

**Format:** a block starts with a line `// @nombre` and runs to the next marker; text before the first marker is the file's comment; trailing blank lines are dropped; CRLF is normalized. Block names are global (a duplicate throws). **Each block reaches the shader byte for byte:** do not reformat, and keep trailing spaces (`sphere` has one). A new file goes in `SDFGLSL.FILES` (`js/glsl-sources.js`). The goldens check all of it.

### Primitives

Primitives are declared with `registerPrimitive()` in `js/primitives/<categoría>.js` (one file per entry in `CATEGORIES`), and their GLSL is the `// @key` block of `glsl/primitives/<categoría>.glsl`. `sdf-library.js` holds only the registry, the helper list and `createNode`. **Adding a primitive = one declaration in its category `.js` plus its function in the category `.glsl`** (or a `glsl` field in the declaration, which wins). The catalog, the "Geometría IQ" select, the sliders and the generator pick it up automatically.

```js
registerPrimitive({
  key: 'roundBox', name: 'Round Box (Caja Redondeada)', category: 'basic', iqName: 'Round Box - exact',
  deps: [],                                   // optional: GLSL helpers used by glsl (e.g. 'dot2_vec3', 'ndot')
  params: [P('bx', 'Ancho X (b.x)', 0.85, 0.05, 10, 0.05), /* by, bz */ P('r', 'Bisel (r)', 0.2, 0, 3, 0.02)],
  args: [Arg.vec3('b'), 'r'],                 // GLSL arguments after p, built from params
  // GLSL: block "// @roundBox" in glsl/primitives/basic.glsl → float sdRoundBox( vec3 p, vec3 b, float r ) { ... }
});
```

- `P(id, label, default, min, max, step)` declares a float param, which becomes a slider.
- The function name is read from the first `float name(` of its GLSL, and the call is generated as `name(pVar, ...args)`.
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
- New GLSL helpers: add the block to `glsl/helpers.glsl` and `['name', deps]` to the list in `sdf-library.js` (it calls `registerHelper(name, glsl, deps)`). `resolveHelpers()` emits each helper after its dependencies and before the primitives. The core helpers (`opSmooth*`, `rotate2d`) are always emitted after the primitives, unless a primitive depends on them.
- Every number emitted into GLSL goes through `fmt()`, so it always has a decimal point.

To check a refactor of the generator or the registry without a browser: both `sdf-library.js` + `js/primitives/*.js` and `shader-generator.js` are DOM-free. In Node, `require('./tools/editor-scripts').createEditorContext()` loads them like the browser (the `.glsl` files first, then the `SCRIPTS` of `js/boot.js` up to `shader-generator.js`); call `ctx.window.ShaderGenerator.generateMasterShader(...)`. Compare the output before and after the change.

A mesh primitive (`sdMesh`) will also need a sampler uniform plus a bounding box, which doesn't fit the current "everything is a literal" model. Design for that explicitly; the `call` escape hatch alone is not enough.

### Nodes and `de()`

`createNode()` is the single source of truth for node fields: transform plus time animation, `domain`, `modifiers`, `colorConfig`, `operation`/`smoothK`/`swapOrder`. To add a node option:
- add its default in `createNode`,
- emit its GLSL in `generateNodeCode`,
- add its control in `renderInspector` (`app-inspector.js`).

`generateNodeCode` emits a block per node with numbered variables (`p{n}`, `geo{n}`, `col{n}`, `indexx_{n}`…). The operation order is fixed: translate → velocity → rotate Y/X/Z → symmetry → repetition → twist/bend → elongate → scale → primitive → round/onion/displace → color. Nodes are combined in list order into `float d`. Color goes into the global `vec3 objcol`, which `shade()` reads later, so `de()` has a side effect on `objcol`. The global domain transform (`globals.globalDomain`) is applied to `p` before all nodes.

### Uniforms

The shaders use `uniform float time`, `uniform vec2 resolution`, `uniform sampler2D backbuffer` (unit 0) and, for each mesh in use, `uniform highp sampler3D uMeshSdf_<meshId>` (units 1..N). `time` is accumulated in the renderer and pauses with Play/Pause. The editor's live-slider template also declares `uniform float uLive0..2` (`Renderer.setLiveValues`); exports never do. `backbuffer` is ping-ponged between two FBOs; the second draw (to the FBO) only happens when the program declares `backbuffer` (since 2026-12-02; before, every frame was drawn twice). Since 2026-12-08 both the editor and the OUTPUT HTML set these through `sdf-runtime.js`: a new standard uniform or mesh texture goes there once. Editor-only uniforms (camera, `uLive`) go in `renderFrame`'s `extraUniforms` callback. Before, `exporter.js` had its own copy and had drifted: it never bound `uMeshTex_<id>` (textured meshes exported black) and drew every frame twice.

### Camera and gizmo

`globals.camera` (`pos`, `yaw`, `pitch`, `fov`) is baked into the generated `main()`: `dir = normalize(vec3(uv, fov))`, then `dir.yz *= rotate2d(pitch)`, then `dir.xz *= rotate2d(yaw)`. `project3D` in `renderer.js` reproduces this math so the 2D gizmo lines up with the render. If you change one, change the other.
