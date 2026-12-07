#ifdef GL_ES
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
precision highp int;
#else
precision mediump float;
#endif
#endif

uniform float time;
uniform vec2 resolution;

// ============================================================================
// IQ-SDF SUPREME ENGINE - SHADER MAESTRO
// Basado en: https://iquilezles.org/articles/distfunctions/
// ============================================================================

// VARIABLES GLOBALES
float det = 0.001;
float maxdist = 100.0;
const int maxsteps = 100;

vec3 objcol = vec3(0.0);

// FUNCIONES DE DISTANCIA PRIMITIVAS Y OPERADORES IQ
// atan2 aproximado (error ~0.01 rad), suficiente para el winding number
float meshAtan2(float y, float x)
{
    float ax = abs(x), ay = abs(y);
    float a = min(ax, ay) / max(max(ax, ay), 1e-20);
    float s = a * a;
    float r = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a;
    r = ay > ax ? 1.57079637 - r : r;
    r = x < 0.0 ? 3.14159274 - r : r;
    return y < 0.0 ? -r : r;
}

// Triángulo de malla: acumula distancia^2 mínima (iq udTriangle) y ángulo sólido (winding number)
void meshTri(vec3 p, vec3 a, vec3 b, vec3 c, inout float d2, inout float w)
{
    vec3 ba = b - a; vec3 pa = p - a;
    vec3 cb = c - b; vec3 pb = p - b;
    vec3 ac = a - c; vec3 pc = p - c;
    vec3 nor = cross(ba, ac);
    float t;
    if (sign(dot(cross(ba, nor), pa)) + sign(dot(cross(cb, nor), pb)) + sign(dot(cross(ac, nor), pc)) < 2.0)
    {
        vec3 e1 = ba * clamp(dot(ba, pa) / dot(ba, ba), 0.0, 1.0) - pa;
        vec3 e2 = cb * clamp(dot(cb, pb) / dot(cb, cb), 0.0, 1.0) - pb;
        vec3 e3 = ac * clamp(dot(ac, pc) / dot(ac, ac), 0.0, 1.0) - pc;
        t = min(min(dot(e1, e1), dot(e2, e2)), dot(e3, e3));
    }
    else
    {
        float h = dot(nor, pa);
        t = h * h / dot(nor, nor);
    }
    d2 = min(d2, t);
    float la = length(pa), lb = length(pb), lc = length(pc);
    w += 2.0 * meshAtan2(dot(pa, cross(pb, pc)), la * lb * lc + dot(pa, pb) * lc + dot(pa, pc) * lb + dot(pb, pc) * la);
}

// Malla 'caja-abierta.obj': triángulo i (0..41) en espacio local (origen = centro del bounding box)
// Tabla de datos: búsqueda binaria por i (GLSL ES 1.00 no tiene arrays con valores iniciales)
void meshTriData_caja_abierta_obj(int i, out vec3 a, out vec3 b, out vec3 c)
{
if (i <= 20) {
if (i <= 10) {
if (i <= 5) {
if (i <= 2) {
if (i <= 1) {
if (i <= 0) {
a = vec3(-0.5, 0.75, -0.5); b = vec3(-0.5, 0.75, 0.5); c = vec3(0.5, 0.75, 0.5);
} else {
a = vec3(-0.5, 0.75, -0.5); b = vec3(0.5, 0.75, 0.5); c = vec3(0.5, 0.75, -0.5);
}
} else {
a = vec3(-1.5, -0.75, -1.5); b = vec3(-0.5, -0.75, -1.5); c = vec3(-0.5, -0.75, -0.5);
}
} else {
if (i <= 4) {
if (i <= 3) {
a = vec3(-1.5, -0.75, -1.5); b = vec3(-0.5, -0.75, -0.5); c = vec3(-1.5, -0.75, -0.5);
} else {
a = vec3(-1.5, -0.75, -0.5); b = vec3(-0.5, -0.75, -0.5); c = vec3(-0.5, -0.75, 0.5);
}
} else {
a = vec3(-1.5, -0.75, -0.5); b = vec3(-0.5, -0.75, 0.5); c = vec3(-1.5, -0.75, 0.5);
}
}
} else {
if (i <= 8) {
if (i <= 7) {
if (i <= 6) {
a = vec3(-1.5, -0.75, 0.5); b = vec3(-0.5, -0.75, 0.5); c = vec3(-0.5, -0.75, 1.5);
} else {
a = vec3(-1.5, -0.75, 0.5); b = vec3(-0.5, -0.75, 1.5); c = vec3(-1.5, -0.75, 1.5);
}
} else {
a = vec3(-0.5, -0.75, -1.5); b = vec3(0.5, -0.75, -1.5); c = vec3(0.5, -0.75, -0.5);
}
} else {
if (i <= 9) {
a = vec3(-0.5, -0.75, -1.5); b = vec3(0.5, -0.75, -0.5); c = vec3(-0.5, -0.75, -0.5);
} else {
a = vec3(-0.5, -0.75, 0.5); b = vec3(0.5, -0.75, 0.5); c = vec3(0.5, -0.75, 1.5);
}
}
}
} else {
if (i <= 15) {
if (i <= 13) {
if (i <= 12) {
if (i <= 11) {
a = vec3(-0.5, -0.75, 0.5); b = vec3(0.5, -0.75, 1.5); c = vec3(-0.5, -0.75, 1.5);
} else {
a = vec3(0.5, -0.75, -1.5); b = vec3(1.5, -0.75, -1.5); c = vec3(1.5, -0.75, -0.5);
}
} else {
a = vec3(0.5, -0.75, -1.5); b = vec3(1.5, -0.75, -0.5); c = vec3(0.5, -0.75, -0.5);
}
} else {
if (i <= 14) {
a = vec3(0.5, -0.75, -0.5); b = vec3(1.5, -0.75, -0.5); c = vec3(1.5, -0.75, 0.5);
} else {
a = vec3(0.5, -0.75, -0.5); b = vec3(1.5, -0.75, 0.5); c = vec3(0.5, -0.75, 0.5);
}
}
} else {
if (i <= 18) {
if (i <= 17) {
if (i <= 16) {
a = vec3(0.5, -0.75, 0.5); b = vec3(1.5, -0.75, 0.5); c = vec3(1.5, -0.75, 1.5);
} else {
a = vec3(0.5, -0.75, 0.5); b = vec3(1.5, -0.75, 1.5); c = vec3(0.5, -0.75, 1.5);
}
} else {
a = vec3(-1.5, -0.75, -1.5); b = vec3(-1.5, -0.75, -0.5); c = vec3(-1.5, 0.75, -0.5);
}
} else {
if (i <= 19) {
a = vec3(-1.5, -0.75, -1.5); b = vec3(-1.5, 0.75, -0.5); c = vec3(-1.5, 0.75, -1.5);
} else {
a = vec3(-1.5, -0.75, -0.5); b = vec3(-1.5, -0.75, 0.5); c = vec3(-1.5, 0.75, 0.5);
}
}
}
}
} else {
if (i <= 31) {
if (i <= 26) {
if (i <= 23) {
if (i <= 22) {
if (i <= 21) {
a = vec3(-1.5, -0.75, -0.5); b = vec3(-1.5, 0.75, 0.5); c = vec3(-1.5, 0.75, -0.5);
} else {
a = vec3(-1.5, -0.75, 0.5); b = vec3(-1.5, -0.75, 1.5); c = vec3(-1.5, 0.75, 1.5);
}
} else {
a = vec3(-1.5, -0.75, 0.5); b = vec3(-1.5, 0.75, 1.5); c = vec3(-1.5, 0.75, 0.5);
}
} else {
if (i <= 25) {
if (i <= 24) {
a = vec3(1.5, -0.75, -1.5); b = vec3(1.5, 0.75, -1.5); c = vec3(1.5, 0.75, -0.5);
} else {
a = vec3(1.5, -0.75, -1.5); b = vec3(1.5, 0.75, -0.5); c = vec3(1.5, -0.75, -0.5);
}
} else {
a = vec3(1.5, -0.75, -0.5); b = vec3(1.5, 0.75, -0.5); c = vec3(1.5, 0.75, 0.5);
}
}
} else {
if (i <= 29) {
if (i <= 28) {
if (i <= 27) {
a = vec3(1.5, -0.75, -0.5); b = vec3(1.5, 0.75, 0.5); c = vec3(1.5, -0.75, 0.5);
} else {
a = vec3(1.5, -0.75, 0.5); b = vec3(1.5, 0.75, 0.5); c = vec3(1.5, 0.75, 1.5);
}
} else {
a = vec3(1.5, -0.75, 0.5); b = vec3(1.5, 0.75, 1.5); c = vec3(1.5, -0.75, 1.5);
}
} else {
if (i <= 30) {
a = vec3(-1.5, -0.75, -1.5); b = vec3(-1.5, 0.75, -1.5); c = vec3(-0.5, 0.75, -1.5);
} else {
a = vec3(-1.5, -0.75, -1.5); b = vec3(-0.5, 0.75, -1.5); c = vec3(-0.5, -0.75, -1.5);
}
}
}
} else {
if (i <= 36) {
if (i <= 34) {
if (i <= 33) {
if (i <= 32) {
a = vec3(-0.5, -0.75, -1.5); b = vec3(-0.5, 0.75, -1.5); c = vec3(0.5, 0.75, -1.5);
} else {
a = vec3(-0.5, -0.75, -1.5); b = vec3(0.5, 0.75, -1.5); c = vec3(0.5, -0.75, -1.5);
}
} else {
a = vec3(0.5, -0.75, -1.5); b = vec3(0.5, 0.75, -1.5); c = vec3(1.5, 0.75, -1.5);
}
} else {
if (i <= 35) {
a = vec3(0.5, -0.75, -1.5); b = vec3(1.5, 0.75, -1.5); c = vec3(1.5, -0.75, -1.5);
} else {
a = vec3(-1.5, -0.75, 1.5); b = vec3(-0.5, -0.75, 1.5); c = vec3(-0.5, 0.75, 1.5);
}
}
} else {
if (i <= 39) {
if (i <= 38) {
if (i <= 37) {
a = vec3(-1.5, -0.75, 1.5); b = vec3(-0.5, 0.75, 1.5); c = vec3(-1.5, 0.75, 1.5);
} else {
a = vec3(-0.5, -0.75, 1.5); b = vec3(0.5, -0.75, 1.5); c = vec3(0.5, 0.75, 1.5);
}
} else {
a = vec3(-0.5, -0.75, 1.5); b = vec3(0.5, 0.75, 1.5); c = vec3(-0.5, 0.75, 1.5);
}
} else {
if (i <= 40) {
a = vec3(0.5, -0.75, 1.5); b = vec3(1.5, -0.75, 1.5); c = vec3(1.5, 0.75, 1.5);
} else {
a = vec3(0.5, -0.75, 1.5); b = vec3(1.5, 0.75, 1.5); c = vec3(0.5, 0.75, 1.5);
}
}
}
}
}
}

float sdMesh_caja_abierta_obj(vec3 p)
{
    // Malla 'caja-abierta.obj': 42 triángulos exactos (sin textura)
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
    vec3 bq = abs(p) - vec3(1.500000, 0.7500000, 1.500000);
    float bd = length(max(bq, 0.0));
    if (bd > 0.3) return bd;
    float d2 = 1e10;
    float w = 0.0;
    vec3 a, b, c;
    int n = 42 + int(min(time, 0.0)); // siempre 42: evita que el compilador desenrolle el bucle
    for (int i = 0; i < 42; i++)
    {
        if (i >= n) break;
        meshTriData_caja_abierta_obj(i, a, b, c);
        meshTri(p, a, b, c, d2, w);
    }
    // Winding number = w / 4π: ~1 adentro, ~0 afuera
    return (abs(w) > 6.2831853 ? -1.0 : 1.0) * sqrt(d2);
}

// FUNCION DE ESTIMACION DE DISTANCIA
float de(vec3 p) 
{
    // --- [SDF #1: caja_abierta_obj (Mesh SDF (triángulos exactos, winding number))] ---
    vec3 p1 = p;
    float geo1 = sdMesh_caja_abierta_obj(p1);
    vec3 col1 = vec3(1.0, 0.7451, 0.0431);
    float d = geo1;
    objcol = col1;

    // Factor de paso 1.0 (no 0.6): la escena es solo mallas con distancia exacta
    return d;
}

// FUNCION SHADE (n llega calculada por march())
vec3 shade(vec3 p, vec3 dir, vec3 n) {
    vec3 lightdir = normalize(vec3(1.5, 1.0, -1.0));
    vec3 col = objcol;
    float diff = max(0.0, dot(lightdir, n));
    vec3 refl = reflect(dir, n);
    float spec = pow(max(0.0, dot(lightdir, refl)), 20.0);
    float amb = 0.1;
    return col*(amb + diff) + spec * 0.7;
}

// FUNCION DE RAYMARCHING Y NORMAL
// Un solo bucle avanza por el rayo y, al tocar la superficie, toma las 4 muestras de la normal
// (tetraedro).
// Así de() aparece UNA sola vez en todo el shader: en Windows (D3D11) cada lugar que llama a de()
// copia la escena entera, y con dos lugares (raymarching + normal) la compilación crecía ~5 veces.
// Mismas cuentas y mismo orden que el raymarching y la normal por separado: el resultado es idéntico.
vec3 march(vec3 from, vec3 dir)
{
    float d = 0.0, td = 0.0;
    vec3 p = from, n = vec3(0.0), col = vec3(0.0);
    vec3 hitcol = vec3(0.0); // objcol en el punto tocado
    int k = -1; // -1: avanzando por el rayo; 0..3: muestra k de la normal
    for (int i = 0; i < maxsteps + 4; i++)
    {
        if (k < 0 && i >= maxsteps) break; // se acabaron los pasos sin tocar nada
        vec3 e = (k < 0) ? vec3(0.0) : (k == 0) ? vec3(1.0, -1.0, -1.0) : (k == 1) ? vec3(-1.0, -1.0, 1.0) : (k == 2) ? vec3(-1.0, 1.0, -1.0) : vec3(1.0, 1.0, 1.0);
        d = de(k < 0 ? p : p + e * det);
        if (k >= 0)
        {
            n += e * d;
            k++;
            if (k >= 4) break;
            continue;
        }
        if (d < det || td > maxdist)
        {
            if (d >= det) break; // más allá de maxdist: fondo
            hitcol = objcol;
            p -= dir * det;
            k = 0;
            continue;
        }
        td += d;
        p = from + td * dir;
    }

    if (k >= 4)
    {
        objcol = hitcol;
        col = shade(p, dir, normalize(n));
    }
    else
    {
        col = vec3(0.0, 0.0, 0.0);
    }
    return col;
}

// MAIN
void main(void)
{
    vec2 uv = gl_FragCoord.xy/resolution.xy - 0.5; 
    uv.x *= resolution.x / resolution.y; 
    vec3 from = vec3(0.0, 0.0, -10.0);
    vec3 dir = normalize(vec3(uv, 1.0));
    vec3 col = march(from, dir);
    gl_FragColor = vec4(col, 1.0);
}