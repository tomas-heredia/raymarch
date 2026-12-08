# Modelos de prueba

Pieza en "L" cerrada (12 vértices, 20 triángulos, volumen 4), un toro low-poly y un blob orgánico, generados con `node samples/generate-samples.js`.

| Archivo | Particularidad | Eje arriba por defecto | Bbox esperado en el editor |
|---|---|---|---|
| `l-shape.obj` | Coordenadas tal cual | Y | min (0, 0, 0) · max (2, 3, 1) |
| `l-shape-cm.obj` | En centímetros (x100): para probar "Tamaño" / "Normalizar a 2" del nodo sdMesh | Y | min (0, 0, 0) · max (200, 300, 100) |
| `l-shape.stl` | Exportado con Z arriba, como Blender | Z → se convierte a Y | min (0, 0, 0) · max (2, 3, 1) |
| `l-shape.glb` | Jerarquía padre/hijo con traslaciones | Y | min (-1, 0, -0.5) · max (1, 3, 0.5) |
| `l-shape-espejo.glb` | La L dos veces: tal cual y espejada con escala (-1, 1, 1). Prueba que el importador dé vuelta el orden de vértices de la pieza espejada (antes se veía como un bloque) | Y | min (-2.25, 0, 0) · max (2.25, 3, 1) |
| `torus-lowpoly.obj` | Toro (agujero) de 256 triángulos, R = 1, r = 0.4: prueba el signo del "GLSL completo" (malla como triángulos) y la simetría exacta (16 pliegues + espejo: 32 triángulos, se activa sola) | Y | min (-1.4, -0.4, -1.4) · max (1.4, 0.4, 1.4) |
| `esfera-relieve.obj` | Esfera con relieve de 2976 triángulos (1490 vértices): pasa los 2048 exactos de GLSL ES 1.00 pero entra exacta en "GLSL completo" Shadertoy (tablas: 3879 de 4000 vec4) | Y | min (-1.064, -1.039, -1.103) · max (1.064, 1.057, 0.978) |
| `blob-organic.obj` | Forma orgánica de 5120 triángulos (icosfera deformada): pasa el límite de 2048 triángulos exactos del "GLSL completo", sirve para probar la red neuronal | Y | min (-1.024, -0.942, -1.191) · max (1.193, 1.235, 1.132) |
| `torus-normales-espejo.glb` | El toro con normales suaves (atributo NORMAL) dos veces: tal cual en X +2 y espejado con escala (-1, 2, 1) en X -2. Prueba el sombreado "Del archivo" (matriz de normales con espejo y escala no uniforme): se ven los dos toros lisos, sin facetas | Y | min (-3.4, -0.8, -1.4) · max (3.4, 0.8, 1.4) |
| `colores.glb` | La L con dos materiales (tapas rojas, costados azules) y el toro con colores de vértice (COLOR_0, degradé rojo/verde). Prueba "Color: Del archivo": bordes nítidos entre materiales y el degradé del toro | Y | min (-3.4, -0.4, -1.4) · max (3.5, 3, 1.4) |
| `torus-colores.obj` | El toro con colores de vértice en el OBJ (`v x y z r g b`, sRGB). Los colores no respetan la simetría del toro: el inspector lo avisa y el "GLSL completo" no se pliega solo | Y | min (-1.4, -0.4, -1.4) · max (1.4, 0.4, 1.4) |
| `textura.glb` | Texturas (PNG embebido, solo en el editor). La L con UV planas y una textura de cuadrantes con grilla: en la cara del frente se ve rojo arriba, azul abajo a la izquierda y blanco en el pie (orientación correcta). El toro con franjas amarillo/violeta repetidas 4 veces alrededor (REPEAT, segunda textura de 32×8 que se escala a la capa de 64×64) | Y | min (-3.4, 0, -1.4) · max (2.5, 3, 1.4) |
| `chef_hat.obj` | Gorro de cocinero, 1320 triángulos (quads), cerrado. Banda inferior hueca con paredes de ~0,11: prueba paredes finas y aristas vivas (vista exacta vs. grilla) y el "GLSL completo" exacto por clusters (compila en ~14 s). Casi simétrico (10 pliegues + espejo, un pliegue distinto): con "Usar simetría" baja a 128 triángulos con error máx. 1,09 %. Trae normales `vn` propias (aristas partidas a mano): con "Sombreado: Del archivo" se ve igual que en el modelador | Y | min (-1.516, -1.220, -1.476) · max (1.516, 1.000, 1.476) |

`chef_hat.obj` no lo genera `generate-samples.js` (viene de un modelador).

`piezas-cruzadas.obj` (la genera `generate-samples.js`, 856 triángulos, 5 piezas cerradas): dos barras en cruz (ningún vértice de una adentro de la otra), una esfera metida en la punta +X, una esfera chica entera adentro de la barra Z y un toro aparte. Prueba el signo de la unión: el inspector muestra "Piezas que se cruzan: 4 de 5". Cortándola con una esfera (resta CSG) el corte se ve limpio; antes salían rayas y agujeros sobre las caras enterradas. bbox min (-1.5, -0.6, -1.5) · max (2.3, 0.6, 2.95).

`instancias.obj` (la genera `generate-samples.js`, 2316 triángulos): un huevo asimétrico (288 triángulos) repetido 8 veces con rotaciones distintas (las copias 7 y 8 se cruzan) sobre una base única. Prueba las copias del "GLSL completo": el inspector muestra "Piezas repetidas: 9 copias de 2 piezas · 300 de 2.316 triángulos" y el export entra exacto (sin copias pasaría el límite de 2048). bbox min (-2.594, -0.9, -2.5) · max (2.549, 2.134, 2.5).

`caja-abierta.obj` (la genera `generate-samples.js`): caja X 0..3, Y 0..1,5, Z 0..3 con dos agujeros: arriba solo queda el cuadrado del centro (un agujero con una isla) y abajo falta el del centro (agujero simple). Con "Cerrar agujeros" (por defecto) se ve la caja entera; sin eso, el signo falla cerca de los agujeros. bbox min (0, 0, 0) · max (3, 1.5, 3).

`tapa-torcida.obj` (la genera `generate-samples.js`): vaso de radio 1 con fondo y sin tapa; el borde de arriba está a la altura 1,5 + 0,15·sin(3θ), así que el agujero no es plano. "Cerrar agujeros" lo tapa con puntos interiores levantados como una membrana (la tapa ideal es y = 1,5 + 0,15·(3x²z − z³)); sin ellos la tapa se ve como un abanico de rayas. 624 triángulos (960 con la tapa). bbox min (−1, 0, −1) · max (1, 1.65, 1), aprox.

`Skeleton_Hand.obj` (escaneo Artec, 155 MB, 2 123 160 triángulos, en milímetros: bbox min (-82.85, -42.52, -14.71) · max (56.91, 33.82, 228.79)): prueba de mallas enormes. Sus datos exactos no entran en una textura de 1024 de ancho (necesitan 20 811 filas; el máximo de la GPU suele ser 16 384), así que el editor usa 2048 × 10 406. Al agregarla entra normalizada a 2 (mide 243 unidades: está en milímetros). A su base le falta la cara de atrás (2216 aristas abiertas, 10 agujeros): "Cerrar agujeros" la rellena con 2232 triángulos.

Para verificar la distancia exacta sin navegador: `node tools/test-exact-sdf.js` (compara el BVH, el "GLSL completo" por clusters y por copias contra fuerza bruta en todas estas mallas, más el chef_hat con el orden de vértices invertido). `node tools/test-golden-shaders.js` compara los shaders generados con `tools/golden/` byte a byte.

Si en el STL se cambia "Eje arriba" a Y (sin conversión), el bbox pasa a min (0, -1, 0) · max (2, 0, 3).
