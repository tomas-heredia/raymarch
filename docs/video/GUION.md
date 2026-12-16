# Isocero: guion del teaser (vos usando el editor)

**La idea en una frase:** le das un modelo 3D al editor y te devuelve un shader que lo dibuja solo, sin texturas.
**Lo que tiene que quedar en la cabeza:** "importé un gorro de Blender, lo edité como si fuera una forma más y terminó siendo código en Shadertoy".
**Hilo conductor:** un solo modelo de principio a fin, `samples/chef_hat.obj` (1320 triángulos, cerrado, casi simétrico).
**Duración final:** 50–60 s. Lo grabás más largo y se recorta.

---

## Antes de grabar

1. **Servidor:** en `sdfeditor/`, `php -S 127.0.0.1:8765`, y abrís `http://127.0.0.1:8765/index.html` en Chrome.
2. **Pantalla:** grabá en 1920×1080 con OBS a 60 fps. Usá Chrome en pantalla completa (F11), sin barra de favoritos ni pestañas y con el zoom del navegador al 100 %.
3. **Mouse:** movimientos lentos y deliberados. Antes de cada clic, dejá el cursor quieto medio segundo sobre el botón, así se lee en el video.
4. **Tomas sueltas:** grabá cada escena como una toma aparte, con 2 s de margen antes y después. No hace falta hacer todo de un tirón.
5. **Esperas:** el horneado del SDF y la compilación tardan unos segundos. Grabalas igual, porque se aceleran o se cortan en la edición. No escondas que el sistema trabaja: el cartel de "Generando en segundo plano…" también cuenta la historia.
6. **Ensayo:** hacé una pasada completa sin grabar, sobre todo el export a Shadertoy con simetría (escena 7). Así confirmás que compila en tu máquina antes de grabarlo.
7. **Cámara (opcional):** si querés aparecer, grabá tu cara aparte (webcam o celular) mirando la pantalla. Usala solo en la apertura y el cierre, no encima de la interfaz.
8. **Voz:** dos caminos.
   - Voz en off grabada después, mirando el video ya cortado (recomendado: suena mejor y no te trabás mientras operás).
   - Sin voz: los textos en pantalla de la tercera columna alcanzan solos, con música.

---

## Guion

| # | Tiempo | Qué hacés en el editor | Voz en off | Texto en pantalla |
|---|---|---|---|---|
| **1. Gancho** | 0–4 s | El resultado final ya armado (el gorro fundido con la esfera, escena 5) girando en el visor, a pantalla completa. Sin paneles: ocultá los ejes con **H**. | "Esto no es una malla. Es una función." | — |
| **2. El problema** | 4–9 s | El explorador de Windows, o Blender si lo tenés, con `chef_hat.obj`. Lo agarrás con el mouse. | "Los shaders de raymarching no entienden triángulos. Este gorro tiene 1320." | 1320 triángulos |
| **3. Importar** | 9–17 s | Soltás el archivo sobre el visor. Aparece el cartel de "Generando en segundo plano…" / "Midiendo distancias". Después mostrás el inspector de la malla: **Triángulos**, **Piezas**, **Dimensiones**. Clic en **Agregar a la escena como forma**. | "Isocero lo convierte en una distancia con signo: cuánto falta para la superficie, desde cualquier punto." | Importar GLB / OBJ / STL |
| **4. El campo** | 17–24 s | En la malla, cambiás **Campo de distancia** entre **Solo grilla 3D (interpolada)** y **Exacta (triángulos, BVH en GPU)**, y acercás la cámara a la banda fina del gorro para que se note la diferencia en las aristas. | "Positivo afuera, negativo adentro. Cero, justo en la superficie." | Isocero = la superficie de distancia cero |
| **5. Es una forma más** | 24–36 s | Agregás una esfera desde **Formas**. La movés con el gizmo (**Mover**, G) hasta que muerda el gorro. En **Operación** elegís **Resta suave** y arrastrás **Suavizado (k)** en vivo. Después cambiás a **Unión suave**. Para terminar activás **Torcer** o una **Repetición** → **Radial** sobre el gorro. | "Desde ahí es una forma más: la restás, la fundís, la torcés. En vivo." | Resta suave · Unión suave · Torcer |
| **6. Todo es código** | 36–42 s | Abrís el panel **Código GLSL**. Movés un slider del inspector y se ve que el código cambia al mismo tiempo. | "Cada cosa que tocás es GLSL que podés leer." | — |
| **7. Exportar** | 42–52 s | En la malla, tildás **Usar simetría en "GLSL completo" (menos código)**. **Exportar** → **Versión: Shadertoy (3.00)** → **GLSL completo**. Pegás el código en Shadertoy y das play: el gorro aparece, sin texturas. | "Y sale como un solo archivo. Sin texturas. Listo para Shadertoy." | 708 KB → 75 KB con simetría |
| **8. Cierre** | 52–58 s | Vuelta a tu cara (si grabaste cámara) o el logo de Isocero: las curvas de nivel con la línea del cero en rojo. | "Isocero. De la malla a la función." | **Isocero** |

**Ritmo:** las escenas 2 a 4 van rápido, porque son el proceso. La 5 y la 7 son el corazón: dejalas respirar.

---

## Tomas extra (para un corte largo o para redes)

- **Red neuronal:** importás `samples/blob-organic.obj` (5120 triángulos, más de los 2048 que entran exactos). En **Red neuronal** apretás **Entrenar** con calidad **Normal** y mostrás cómo baja el **Error medio** mientras la interfaz sigue respondiendo. Después cambiás **Campo de distancia** a **Red neuronal (como se exporta)**. Frase: "Si la malla es enorme, entrena una red chica que entra en el shader".
- **Copias:** `samples/instancias.obj` muestra "Piezas repetidas: 9 copias de 2 piezas · 300 de 2.316 triángulos". Frase: "Cada pieza repetida va al código una sola vez".
- **Escenas de ejemplo:** en **Escena** probás **Templo infinito**, **Laboratorio de operaciones** y **Escultura orgánica**. Sirven de planos de relleno de 1–2 s para un montaje rápido al ritmo de la música.
- **Mano:** `samples/Skeleton_Hand.obj` como segundo modelo "real" de Blender, si querés mostrar que no es solo el gorro.
- **Guardar:** Ctrl+S guarda un `.sdfproj` con la escena, las mallas y su red neuronal.

## Qué evitar

- Arrancar con el editor vacío o con el logo. El primer cuadro es la miniatura del video: arrancá con el resultado.
- Pasar el mouse por todos los menús "para mostrar que hay muchas cosas". Cada escena muestra una sola acción.
- Esperas sin cortar. Si la compilación de Shadertoy tarda, cortá justo antes del play y volvé cuando el gorro ya está.
- Números que no midas vos. Los de este guion salen de `docs/mediciones.md` y `samples/README.md`.
