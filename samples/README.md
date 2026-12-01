# Modelos de prueba

Pieza en "L" cerrada (12 vértices, 20 triángulos, volumen 4), un toro low-poly y un blob orgánico, generados con `node samples/generate-samples.js`.

| Archivo | Particularidad | Eje arriba por defecto | Bbox esperado en el editor |
|---|---|---|---|
| `l-shape.obj` | Coordenadas tal cual | Y | min (0, 0, 0) · max (2, 3, 1) |
| `l-shape-cm.obj` | En centímetros (x100): para probar "Tamaño" / "Normalizar a 2" del nodo sdMesh | Y | min (0, 0, 0) · max (200, 300, 100) |
| `l-shape.stl` | Exportado con Z arriba, como Blender | Z → se convierte a Y | min (0, 0, 0) · max (2, 3, 1) |
| `l-shape.glb` | Jerarquía padre/hijo con traslaciones | Y | min (-1, 0, -0.5) · max (1, 3, 0.5) |
| `torus-lowpoly.obj` | Toro (agujero) de 256 triángulos, R = 1, r = 0.4: prueba el signo del "GLSL completo" (malla como triángulos) y la simetría exacta (16 pliegues + espejo: 32 triángulos, se activa sola) | Y | min (-1.4, -0.4, -1.4) · max (1.4, 0.4, 1.4) |
| `blob-organic.obj` | Forma orgánica de 5120 triángulos (icosfera deformada): pasa el límite de 2048 triángulos exactos del "GLSL completo", sirve para probar la red neuronal | Y | min (-1.024, -0.942, -1.191) · max (1.193, 1.235, 1.132) |
| `chef_hat.obj` | Gorro de cocinero, 1320 triángulos (quads), cerrado. Banda inferior hueca con paredes de ~0,11: prueba paredes finas y aristas vivas (vista exacta vs. grilla) y el "GLSL completo" exacto por clusters (compila en ~14 s). Casi simétrico (10 pliegues + espejo, un pliegue distinto): con "Usar simetría" baja a 128 triángulos con error máx. 1,09 % | Y | min (-1.516, -1.220, -1.476) · max (1.516, 1.000, 1.476) |

`chef_hat.obj` no lo genera `generate-samples.js` (viene de un modelador).

Para verificar la distancia exacta sin navegador: `node tools/test-exact-sdf.js` (compara el BVH y el "GLSL completo" por clusters contra fuerza bruta en todas estas mallas, más el chef_hat con el orden de vértices invertido).

Si en el STL se cambia "Eje arriba" a Y (sin conversión), el bbox pasa a min (0, -1, 0) · max (2, 0, 3).
