# Mediciones e historia del editor SDF

Sacado de `CLAUDE.md` el 2026-12-08: números medidos y razones de decisiones que no hacen falta para trabajar en el código, pero sí antes de volver a medir algo o de cambiar una decisión. Cada sección dice de qué parte del `CLAUDE.md` viene. Están en inglés, como el `CLAUDE.md`.

## Arquitectura: verificación de la división del 2026-12-04

The 2026-12-04 split was checked with the golden test (byte-identical output) and by hand in Chrome (import, inspector, both exports, undo, save/open).

## Red neuronal: calidades

- **Qualities** (`NEURAL_QUALITIES` in `mesh-store.js`): Rápida 16×2, Normal 24×2 (default), Alta 32×2, Máxima 32×2 with 16k steps and `edgeFraction: 0.2` (20 % of the surface samples go to sharp edges, > 30° between faces, where the net rounds). About 10 / 20 / 30 / 55 s of training; the UI keeps running. Máxima vs Normal: L mean error 0.0033 → 0.0019, max 0.039 → 0.020; blob 0.0011 → 0.0007, max 0.011 → 0.004. Two 32×2 nets compile in ~0.65 s in WebGL1. Ultra 48×3, 30k steps, edges: blob mean 0.00069 → 0.00065, max 0.0043 → 0.0034 vs Máxima, ~6 min of training, 48×3 compiles in ~1.9 s (32×3 ~0.7 s, 48×2 ~0.9 s). Measured in Node (2026-11-30) with the worker module and a `self` shim.

## Red neuronal: no hay neuronas muertas

- **No dead neurons (measured 2026-12-02, L and blob at Normal, blob at Máxima):** no weight is exactly 0, and zeroing even the least useful neuron adds 0.2 % of the size as max error on the surface, 2–4× the net's own mean error. The only exception was one neuron in the Máxima net, and dropping a single neuron saves nothing because neurons go in `mat4` blocks of 4. Pruning is lossy, so it is not done.

## Red neuronal: banda más angosta (descartada)

- **Tried and discarded:** a narrower band (0.05) gives only ~15 % less mean error, but caps each raymarching step inside the bbox at half and risks running out of steps in empty parts of the box. Metrics are always measured in the fixed |d| < 0.05 strip so qualities stay comparable.

## "GLSL completo": costo de compilación

- **Compile cost of "GLSL completo" (measured with `tools/compile-bench.html`, Chrome/D3D11):** winding mode (format A) about 5 ms per triangle (256 → 1.3 s, 512 → 3.2 s, 768 → 5.9 s). Cluster mode (`?formats=A,K`, pixel-identical to A): ~20 % slower to compile (384 → 2.9 s, 768 → 6.6 s, 1024 → 9.3 s, chef_hat 1320 → 14 s, 2048 → 28 s, superlinear; no context loss) but ~25× fewer triangle tests per step: chef_hat runs at ~220 ms/frame at 1080p, where A would pass the ~2 s TDR. Measured 2026-11-30. Blocks of K triangles per leaf were 2–4× slower; pseudo-normals add almost nothing; the cost is the loop structure and the amount of data.

## Números de referencia (horneado)

- **Reference numbers:**
  - `samples/l-shape.obj` at 64: 47×64×30 voxels in about 0.25 s, matching the exact analytic SDF to about 1e-7.
  - Soldier.glb (11k tris): about 0.8 s at 64³ and about 6 s at 128³, and the UI keeps running at full frame rate.

## Sombreado suave: costo

- **Cost (Chrome/D3D11, same session, ANGLE cache bypassed with a random comment):**
  - chef_hat symmetric export: 1.5–1.7 s flat vs 1.8–1.9 s auto.
  - Full chef_hat (1320 tris): 25.5 s flat vs 30.6 s auto, so about +20 % compile and +2 KB.
  - The flat time was 14 s in November with the editor idle; it was rendering during this measurement.
  - FPS: capped by vsync (~140) in both, not measurable this way.

## Sombreado suave: error contra las normales de chef_hat

- **Measured against chef_hat.obj's own `vn`** (20k surface points): flat 7.1° mean (p95 34°), auto 6.8° (p95 30°), smooth 15.6°. chef_hat has **custom split normals**: 330 split edges with dihedral angles from 1.1°, and smooth edges up to 138°. No angle rule reproduces them; the best per-corner Smooth-by-Angle fan (θ = 30°) is still 5.4° off. Matching Blender exactly needs the file's normals (phase 3, per-corner normals). On meshes without custom normals (blob, STL) auto removes the facets completely.

## Normales del archivo: error en chef_hat

- **Measured on chef_hat** (20k surface points vs its `vn`): file 0.00° mean and max, against 6.8° for auto. Vertices go from 662 to 1017 (129 in the symmetric wedge).

## Normales del archivo: costo

- **Cost (Chrome/D3D11):**
  - Symmetric export: 72 KB / 1.7–1.9 s (auto) vs 87 KB / 2.3 s (file).
  - Full export: 724 KB / ~30 s (auto) vs 900 KB / 40 s (file), measured before the compact tables below.

## Mallas enormes: el error que encontró Skeleton_Hand

- **Bug it hit:** the exact data needed 1024 × 20 811 texels, above the GPU's `MAX_TEXTURE_SIZE` (16 384). `texImage2D` failed silently, the shader read zeros (every triangle at the origin) and the mesh rendered as a big sphere.

## Mallas enormes: Skeleton_Hand en Chrome

- **Measured in Chrome:** bake 25–30 s; renders correctly in the exact view.

## Mallas enormes: layout indexado

- **Indexed layout (step 3, done):** 9 → 4 texels per triangle plus 2 per vertex. The hand: 21.3 M → 12.8 M texels (−40 %), 325 → 196 MB. All tests give the same distance and sign (error 0), and the "GLSL completo" exports of chef_hat (full and symmetric) are byte-identical. The leaf loop reads 1 index texel plus 3 dependent vertex fetches instead of 3. Measured A/B in Chrome on the hand, same view and same procedure: 24 FPS indexed vs 21 FPS old. Earlier readings of 5–11 FPS were noise from the counter right after recompiling.

## Cerrar agujeros: Skeleton_Hand

- **Skeleton_Hand:** 10 loops, 2232 triangles, about 3 s more of baking. 5 non-manifold edges remain: "dangling" scan triangles at the rim (two of their edges are boundary) get duplicated reversed by the fill. Forbidding those diagonals stalled the ear clipping and the fan made it worse (18), so they stay. The inspector says "N aristas no-manifold" instead of "no es cerrada" when there are no open edges.

## Cerrar agujeros: tapas con puntos interiores (tapa-torcida)

- **Test:** `samples/tapa-torcida.obj` (cup with rim at 1.5 + 0.15·sin 3θ; ideal lid y = 1.5 + 0.15·(3x²z − z³)). `testWavyLid`: 145 interior points, lid height vs membrane max 0.009 (0.12 without), normal max 11° / mean 2° (42° / 16° without; what is left is the faceting of 0.13-wide flat triangles), closed, 0 sign errors, slope ≤ 1.

## Cerrar agujeros: tapas con puntos interiores en Skeleton_Hand

- **Skeleton_Hand:** only the big back lid is refined: 3372 points, +6.7k triangles of 2.1 M, exact data built in 21.6 s instead of 20.4 s (Node), non-manifold edges 5 → 4. In Chrome the base underside went from streaks across the whole lid to even; a few short streaks remain next to the scan's islands, which still show as dark spots as before.

## Tablas compactas: por qué

- **Why it mattered:** indentation was 73 % of the bytes (depth ~11, 4 spaces per level).

## Tablas compactas: verificación

- **Same code:** the output is identical apart from whitespace, checked by stripping whitespace and diffing against the previous generator.

## Tablas compactas: tamaños de chef_hat

- **chef_hat sizes now:** full file-normals export 900 → 244 KB (17 955 → 10 373 lines). Symmetric 87 → 36 KB (file) and 72 → 28 KB (auto). The full exact export now fits the user's editor (~700 KB limit).

## Tablas compactas: compilación

- **Compile (Chrome/D3D11, one run each):** full 30 s (was 40 s), symmetric 2.0–2.1 s (was 2.3 s). Possibly less parsing; not confirmed with repeated runs.

## Colores del archivo: costo

- **Cost:** torus-colores (256 tris) export: 3.1 s without colors vs 3.9 s with them (+27 %), +4 KB.

## Texturas: verificación con textura.glb

- **Verified in Chrome with `samples/textura.glb`:** two layers of different sizes scaled to 64×64, correct orientation, REPEAT stripes, and no seam jump.

## Shadertoy: verificación contra la versión 1.00

- **Checked with `tools/shadertoy-check.html`:** 1.00 vs Shadertoy compiled side by side in WebGL2 (Shadertoy's wrapper), `de(p)` at 64×64 points bit-identical and 0 different pixels at 96×96 for every sample representation (symmetry, clusters, instances, crossing pieces, texture, winding, a 1102-vertex sphere for 16-bit indices). Sizes: chef_hat 166 → 85 KB, piezas-cruzadas 113 → 59 KB.

## Sliders en vivo: mediciones

- Measured in Chrome (2026-12-08): base_user, 30 events of "Radio" → 1 compile instead of 30, 0 different pixels vs the literal shader. Position X in a repeated domain: 1 compile, 410 of 1.7 M channels off by 1/255 (the compiler folds literal constants, not uniforms). With chef_hat in the scene, 20 events of rotation → 1 compile.
