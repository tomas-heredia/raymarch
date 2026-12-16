# Isocero

**De una malla de Blender a un shader GLSL puro.**

### Probalo en el navegador: **[isocero.76-13-166-178.sslip.io](https://isocero.76-13-166-178.sslip.io)**

No hace falta instalar nada: abrí el enlace en Chrome, Edge o Firefox y arrastrá un OBJ, GLB o STL al visor (o elegí una escena de ejemplo en el desplegable **Escena**). Todo corre en tu navegador; tus modelos no se suben a ningún servidor.

Isocero es un editor de raymarching que corre en el navegador. Importás un modelo 3D (OBJ, GLB o STL), lo convertís en una función de distancia con signo (SDF), lo combinás y deformás en vivo como cualquier otra forma, y lo exportás como código GLSL que funciona solo, sin texturas, listo para pegar en Shadertoy o en cualquier editor de shaders.

El nombre viene de la *isosuperficie cero*: la superficie de un objeto es donde la distancia vale exactamente cero, positiva afuera y negativa adentro. El logo son las curvas de nivel de dos esferas unidas, con la del cero en rojo.

![El editor con la escena "Laboratorio de operaciones"](docs/video/portada.jpg)

## Video y presentación

| Qué | Dónde |
|---|---|
| **Video teaser** (2:48, recorrido por el sistema) | [`docs/video/isocero-teaser.mp4`](docs/video/isocero-teaser.mp4) |
| **Presentación** (diapositivas) | [`docs/presentacion/del-obj-a-la-sdf.pptx`](docs/presentacion/del-obj-a-la-sdf.pptx) |
| **Documento del proyecto** | [PDF](docs/presentacion/isocero-proyecto.pdf) · [Word](docs/presentacion/isocero-proyecto.docx) |
| **Explicación ilustrada, paso a paso** ("Del OBJ al GLSL", con un pato de goma de ejemplo) | [`docs/pato-obj-a-glsl.html`](docs/pato-obj-a-glsl.html) (descargalo y abrilo en el navegador) |
| **Pipeline técnico** (de .obj a GLSL puro) | [`docs/pipeline-obj-a-glsl.pdf`](docs/pipeline-obj-a-glsl.pdf) |
| Guion y script de edición del video | [`docs/video/`](docs/video/) |

## Para qué sirve

Los shaders de raymarching no dibujan triángulos: preguntan, para cada punto del espacio, a qué distancia está la superficie. Eso es fácil para una esfera o una caja, pero no para un modelo hecho en Blender. Isocero hace esa traducción:

1. **Importar.** Arrastrás un OBJ, GLB o STL al visor. Corrige el eje vertical de Blender, las piezas espejadas y las caras al revés, y cierra los agujeros.
2. **Convertir.** Un árbol de cajas (BVH) propio calcula la distancia exacta y el signo correcto (adentro o afuera) en cualquier punto. El editor dibuja la superficie exacta en tiempo real.
3. **Editar.** La malla pasa a ser una forma más: se mueve, rota y escala, se combina con unión, resta o intersección (también suaves), se repite, se tuerce o se curva. Todo se ve en vivo, y el código GLSL se puede leer y editar a mano.
4. **Exportar.**
   - **GLSL completo:** la malla va adentro del código como triángulos exactos, o como una red neuronal chica si tiene demasiados. Sale en GLSL ES 1.00 o en GLSL ES 3.00 para Shadertoy.
   - **Página HTML:** un archivo que se abre solo con el render final.

Además trae un catálogo de 38 formas básicas, escenas de ejemplo, deshacer y rehacer, y proyectos guardables (`.sdfproj`, con las mallas y su red neuronal adentro).

## Cómo abrirlo

Necesita un navegador con **WebGL2** (Chrome, Edge o Firefox actuales) y un servidor local, porque el editor carga módulos y shaders con `fetch`. No hace falta instalar dependencias ni compilar nada, y funciona sin internet.

- **Windows:** doble clic en `run.bat`. Levanta el servidor con Python o PHP y abre el editor.
- **Cualquier sistema**, desde la carpeta del repositorio:
  ```
  python -m http.server 8765
  ```
  o `php -S 127.0.0.1:8765`, y después abrí http://127.0.0.1:8765/index.html

Para probarlo rápido, arrastrá `samples/chef_hat.obj` al visor, o elegí una escena en el desplegable **Escena** (por ejemplo, **Nudo orbital**).

## Publicarlo en un servidor

Es un sitio estático: el servidor solo entrega archivos y todo el cálculo corre en el navegador de quien lo usa. Cualquier hosting que sirva archivos por HTTPS alcanza. Para un VPS con Docker Swarm y Traefik (EasyPanel) están el `Dockerfile` (nginx) y `deploy/`: una sola vez `deploy/install-server.sh`, y después `deploy/deploy.sh` en cada publicación.

## Qué hay en el repositorio

```
index.html          punto de entrada del editor
run.bat             levanta el servidor y abre el editor (Windows)
js/                 módulos ES: generador de shaders, BVH, importación, red neuronal, interfaz
glsl/               el GLSL fijo: primitivas y funciones auxiliares
samples/            modelos de prueba (ver samples/README.md)
tools/              tests en Node y bancos de prueba en el navegador
docs/
  video/            el video teaser, su guion y el script de edición
  presentacion/     diapositivas y documento del proyecto
  pato-obj-a-glsl.html, pipeline-obj-a-glsl.pdf, mediciones.md
```

`samples/Skeleton_Hand.obj` (un escaneo de 2 millones de triángulos, 155 MB) no está en el repositorio porque pasa el límite de tamaño de GitHub.

## Tests

Con Node y sin dependencias:

```
node tools/test-exact-sdf.js --rapido   # la distancia del shader contra fuerza bruta
node tools/test-golden-shaders.js       # los shaders generados, byte a byte
node tools/test-live-params.js          # los sliders en vivo
node tools/test-exporter.js             # la página HTML exportada
```

`tools/ui-smoke.html`, abierto desde el servidor local, recorre toda la interfaz en el navegador.

## Tecnología

JavaScript sin frameworks ni build, con módulos ES. Usa WebGL2 y GLSL ES 3.00. three.js 0.187 se usa solo para leer los archivos y viene incluido en `js/vendor/three`, con su licencia. La distancia exacta, la grilla de distancias, la exportación y la red neuronal (una SIREN entrenada en un Web Worker) están escritas a mano.

## Autor

Tomás Heredia. Parte del editor SDF original de [Jpupper](https://github.com/jpupper/sdfeditor), que aportó el shader de raymarching base; sobre eso se construyeron la importación de mallas, la distancia exacta, la exportación a GLSL puro y la interfaz de Isocero.
