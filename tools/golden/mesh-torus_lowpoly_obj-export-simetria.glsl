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
// Punto más cercano de un triángulo (Ericson, Real-Time Collision Detection 5.1.5)
// feat: 0 cara, 1..3 vértice A/B/C, 4..6 arista AB/BC/CA
vec3 meshClosestPt(vec3 p, vec3 a, vec3 b, vec3 c, out int feat)
{
    vec3 ab = b - a, ac = c - a, ap = p - a;
    float d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0.0 && d2 <= 0.0) { feat = 1; return a; }
    vec3 bp = p - b;
    float d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0.0 && d4 <= d3) { feat = 2; return b; }
    float vc = d1 * d4 - d3 * d2;
    if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) { feat = 4; return a + ab * (d1 / (d1 - d3)); }
    vec3 cp = p - c;
    float d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0.0 && d5 <= d6) { feat = 3; return c; }
    float vb = d5 * d2 - d1 * d6;
    if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) { feat = 6; return a + ac * (d2 / (d2 - d6)); }
    float va = d3 * d6 - d5 * d4;
    if (va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0) { feat = 5; return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6))); }
    float denom = 1.0 / (va + vb + vc);
    feat = 0;
    return a + ab * (vb * denom) + ac * (vc * denom);
}

// Malla 'torus-lowpoly.obj': 24 vértices (posición + pseudo-normal), espacio local (origen = centro del bounding box)
// Tabla de datos: búsqueda binaria por i (GLSL ES 1.00 no tiene arrays con valores iniciales)
void meshVert_torus_lowpoly_obj(int i, out vec3 v, out vec3 n)
{
if (i <= 11) {
if (i <= 5) {
if (i <= 2) {
if (i <= 1) {
if (i <= 0) {
v = vec3(0.662567, -0.282843, -0.274444); n = vec3(-0.629718, -0.731723, 0.260837);
} else {
v = vec3(0.92388, -0.4, -0.382683); n = vec3(0.0441018, -0.99886, -0.0182676);
}
} else {
v = vec3(1.0, -0.4, 0.0); n = vec3(0.0477351, -0.99886, 1.37729e-7);
}
} else {
if (i <= 4) {
if (i <= 3) {
v = vec3(1.282843, -0.282843, 0.0); n = vec3(0.729436, -0.684049, 2.41347e-8);
} else {
v = vec3(0.717157, -0.282843, 0.0); n = vec3(-0.681602, -0.731723, -1.64191e-8);
}
} else {
v = vec3(0.92388, -0.4, 0.382683); n = vec3(0.044102, -0.99886, 0.0182675);
}
}
} else {
if (i <= 8) {
if (i <= 7) {
if (i <= 6) {
v = vec3(1.185192, -0.282843, 0.490923); n = vec3(0.673911, -0.684049, 0.279143);
} else {
v = vec3(1.185192, -0.282843, -0.490923); n = vec3(0.673911, -0.684049, -0.279143);
}
} else {
v = vec3(0.662567, -0.282843, 0.274444); n = vec3(-0.629719, -0.731723, -0.260837);
}
} else {
if (i <= 10) {
if (i <= 9) {
v = vec3(0.554328, 0.0, -0.22961); n = vec3(-0.92388, 3.19387e-7, 0.382683);
} else {
v = vec3(1.4, 0.0, 0.0); n = vec3(1.0, 0.0, 0.0);
}
} else {
v = vec3(0.6, 0.0, 0.0); n = vec3(-1.0, 0.0, 0.0);
}
}
}
} else {
if (i <= 17) {
if (i <= 14) {
if (i <= 13) {
if (i <= 12) {
v = vec3(1.293431, 0.0, 0.535757); n = vec3(0.923879, -1.52347e-7, 0.382684);
} else {
v = vec3(1.293431, 0.0, -0.535757); n = vec3(0.923879, 1.52347e-7, -0.382684);
}
} else {
v = vec3(0.554328, 0.0, 0.22961); n = vec3(-0.92388, -3.19387e-7, -0.382683);
}
} else {
if (i <= 16) {
if (i <= 15) {
v = vec3(0.662567, 0.282843, -0.274444); n = vec3(-0.629719, 0.731723, 0.260837);
} else {
v = vec3(1.282843, 0.282843, 0.0); n = vec3(0.729436, 0.684049, -2.41347e-8);
}
} else {
v = vec3(0.717157, 0.282843, 0.0); n = vec3(-0.681602, 0.731723, 1.64191e-8);
}
}
} else {
if (i <= 20) {
if (i <= 19) {
if (i <= 18) {
v = vec3(1.185192, 0.282843, 0.490923); n = vec3(0.673911, 0.684049, 0.279143);
} else {
v = vec3(1.185192, 0.282843, -0.490923); n = vec3(0.673911, 0.684049, -0.279143);
}
} else {
v = vec3(0.662567, 0.282843, 0.274444); n = vec3(-0.629718, 0.731723, -0.260837);
}
} else {
if (i <= 22) {
if (i <= 21) {
v = vec3(0.92388, 0.4, -0.382683); n = vec3(0.044102, 0.99886, -0.0182675);
} else {
v = vec3(1.0, 0.4, 0.0); n = vec3(0.0477351, 0.99886, -1.37729e-7);
}
} else {
v = vec3(0.92388, 0.4, 0.382683); n = vec3(0.0441018, 0.99886, 0.0182676);
}
}
}
}
}

// Malla 'torus-lowpoly.obj': 32 triángulos (índices de vértice), ordenados por cluster
void meshTriIdx_torus_lowpoly_obj(int i, out int a, out int b, out int c)
{
if (i <= 15) {
if (i <= 7) {
if (i <= 3) {
if (i <= 1) {
if (i <= 0) {
a = 0; b = 1; c = 2;
} else {
a = 1; b = 3; c = 2;
}
} else {
if (i <= 2) {
a = 4; b = 2; c = 5;
} else {
a = 2; b = 6; c = 5;
}
}
} else {
if (i <= 5) {
if (i <= 4) {
a = 0; b = 2; c = 4;
} else {
a = 1; b = 7; c = 3;
}
} else {
if (i <= 6) {
a = 4; b = 5; c = 8;
} else {
a = 2; b = 3; c = 6;
}
}
}
} else {
if (i <= 11) {
if (i <= 9) {
if (i <= 8) {
a = 9; b = 0; c = 4;
} else {
a = 7; b = 10; c = 3;
}
} else {
if (i <= 10) {
a = 11; b = 4; c = 8;
} else {
a = 3; b = 12; c = 6;
}
}
} else {
if (i <= 13) {
if (i <= 12) {
a = 9; b = 4; c = 11;
} else {
a = 7; b = 13; c = 10;
}
} else {
if (i <= 14) {
a = 11; b = 8; c = 14;
} else {
a = 3; b = 10; c = 12;
}
}
}
}
} else {
if (i <= 23) {
if (i <= 19) {
if (i <= 17) {
if (i <= 16) {
a = 15; b = 9; c = 11;
} else {
a = 13; b = 16; c = 10;
}
} else {
if (i <= 18) {
a = 17; b = 11; c = 14;
} else {
a = 10; b = 18; c = 12;
}
}
} else {
if (i <= 21) {
if (i <= 20) {
a = 15; b = 11; c = 17;
} else {
a = 13; b = 19; c = 16;
}
} else {
if (i <= 22) {
a = 17; b = 14; c = 20;
} else {
a = 10; b = 16; c = 18;
}
}
}
} else {
if (i <= 27) {
if (i <= 25) {
if (i <= 24) {
a = 21; b = 15; c = 17;
} else {
a = 19; b = 22; c = 16;
}
} else {
if (i <= 26) {
a = 22; b = 17; c = 20;
} else {
a = 16; b = 23; c = 18;
}
}
} else {
if (i <= 29) {
if (i <= 28) {
a = 21; b = 17; c = 22;
} else {
a = 19; b = 21; c = 22;
}
} else {
if (i <= 30) {
a = 22; b = 20; c = 23;
} else {
a = 16; b = 22; c = 23;
}
}
}
}
}
}

// Malla 'torus-lowpoly.obj': 2 clusters (caja, primer triángulo, cantidad)
void meshClus_torus_lowpoly_obj(int i, out vec3 mn, out vec3 mx, out int s, out int n)
{
if (i <= 0) {
mn = vec3(0.554328, -0.4, -0.535757); mx = vec3(1.4, 0.0, 0.535757); s = 0; n = 16;
} else {
mn = vec3(0.554328, 0.0, -0.535757); mx = vec3(1.4, 0.4, 0.535757); s = 16; n = 16;
}
}

// Malla 'torus-lowpoly.obj': cluster por donde arrancar en cada celda de 4x4x4 del bounding box
int meshStart_torus_lowpoly_obj(int i)
{
if (i <= 31) {
if (i <= 15) {
if (i <= 7) {
if (i <= 3) {
if (i <= 1) {
if (i <= 0) {
return 0;
} else {
return 0;
}
} else {
if (i <= 2) {
return 0;
} else {
return 0;
}
}
} else {
if (i <= 5) {
if (i <= 4) {
return 0;
} else {
return 0;
}
} else {
if (i <= 6) {
return 0;
} else {
return 0;
}
}
}
} else {
if (i <= 11) {
if (i <= 9) {
if (i <= 8) {
return 1;
} else {
return 1;
}
} else {
if (i <= 10) {
return 1;
} else {
return 1;
}
}
} else {
if (i <= 13) {
if (i <= 12) {
return 1;
} else {
return 1;
}
} else {
if (i <= 14) {
return 1;
} else {
return 1;
}
}
}
}
} else {
if (i <= 23) {
if (i <= 19) {
if (i <= 17) {
if (i <= 16) {
return 0;
} else {
return 0;
}
} else {
if (i <= 18) {
return 0;
} else {
return 0;
}
}
} else {
if (i <= 21) {
if (i <= 20) {
return 0;
} else {
return 0;
}
} else {
if (i <= 22) {
return 0;
} else {
return 0;
}
}
}
} else {
if (i <= 27) {
if (i <= 25) {
if (i <= 24) {
return 1;
} else {
return 1;
}
} else {
if (i <= 26) {
return 1;
} else {
return 1;
}
}
} else {
if (i <= 29) {
if (i <= 28) {
return 1;
} else {
return 1;
}
} else {
if (i <= 30) {
return 1;
} else {
return 1;
}
}
}
}
}
} else {
if (i <= 47) {
if (i <= 39) {
if (i <= 35) {
if (i <= 33) {
if (i <= 32) {
return 0;
} else {
return 0;
}
} else {
if (i <= 34) {
return 0;
} else {
return 0;
}
}
} else {
if (i <= 37) {
if (i <= 36) {
return 0;
} else {
return 0;
}
} else {
if (i <= 38) {
return 0;
} else {
return 0;
}
}
}
} else {
if (i <= 43) {
if (i <= 41) {
if (i <= 40) {
return 1;
} else {
return 1;
}
} else {
if (i <= 42) {
return 1;
} else {
return 1;
}
}
} else {
if (i <= 45) {
if (i <= 44) {
return 1;
} else {
return 1;
}
} else {
if (i <= 46) {
return 1;
} else {
return 1;
}
}
}
}
} else {
if (i <= 55) {
if (i <= 51) {
if (i <= 49) {
if (i <= 48) {
return 0;
} else {
return 0;
}
} else {
if (i <= 50) {
return 0;
} else {
return 0;
}
}
} else {
if (i <= 53) {
if (i <= 52) {
return 0;
} else {
return 0;
}
} else {
if (i <= 54) {
return 0;
} else {
return 0;
}
}
}
} else {
if (i <= 59) {
if (i <= 57) {
if (i <= 56) {
return 1;
} else {
return 1;
}
} else {
if (i <= 58) {
return 1;
} else {
return 1;
}
}
} else {
if (i <= 61) {
if (i <= 60) {
return 1;
} else {
return 1;
}
} else {
if (i <= 62) {
return 1;
} else {
return 1;
}
}
}
}
}
}
    return 0;
}

float sdMesh_torus_lowpoly_obj(vec3 p)
{
    // Malla 'torus-lowpoly.obj': 32 triángulos exactos en 2 clusters (sin textura) · plegada por simetría (32 de 256 triángulos)
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
    vec3 bq = abs(p) - vec3(1.400000, 0.4000000, 1.400000);
    float bd = length(max(bq, 0.0));
    if (bd > 0.28) return bd;
    // Simetría: 16 pliegues alrededor de Y con espejo: se pliega p hacia la cuña guardada
    float sr = length(p.xz);
    if (sr > 1e-12)
    {
        float a = atan(p.z, p.x) - 0.000000;
        a = mod(a, 0.3926991);
        if (a > 0.1963495) a = 0.3926991 - a; // espejo
        a += 0.000000;
        p.x = sr * cos(a);
        p.z = sr * sin(a);
    }
    vec3 mn, mx;
    int cs, cn;
    float best = 1e20;
    float bestS = 0.0;
    vec3 a, b, cc, na, nb, nc, v, n;
    int ia, ib, ic;
    int n3 = 3 + int(min(time, 0.0));
    int nIt = 34 + int(min(time, 0.0));
    // Arrancar por el cluster del triángulo más cercano a la celda de p (tabla 4³) y seguir en
    // forma cíclica: la primera distancia ya es chica y casi todos los demás clusters se podan
    vec3 g = clamp(floor((p - vec3(0.554328, -0.4, -0.535757)) * vec3(4.7299666, 5.0, 3.7330356)), 0.0, 3.0);
    int c = meshStart_torus_lowpoly_obj(int(g.x + 4.0 * (g.y + 4.0 * g.z)));  // próximo cluster
    int done = 0;  // clusters ya vistos
    int t = 0;     // próximo triángulo
    int tEnd = 0;  // fin del cluster actual
    // Cada vuelta: la cabecera de un cluster (si se terminó el actual) o un triángulo
    for (int it = 0; it < 34; it++)
    {
        if (it >= nIt) break;
        if (t >= tEnd)
        {
            if (done >= 2) break;
            meshClus_torus_lowpoly_obj(c, mn, mx, cs, cn);
            done++;
            c++;
            if (c >= 2) c = 0;
            vec3 q = max(max(mn - p, 0.0), p - mx);
            // Caja más lejos que la mejor distancia: ningún triángulo de adentro puede mejorar
            if (dot(q, q) > best * 1.0001 + 1e-12) { t = 0; tEnd = 0; } else { t = cs; tEnd = cs + cn; }
            continue;
        }
        meshTriIdx_torus_lowpoly_obj(t, ia, ib, ic);
        t++;
        for (int k = 0; k < 3; k++)
        {
            if (k >= n3) break;
            meshVert_torus_lowpoly_obj(k == 0 ? ia : (k == 1 ? ib : ic), v, n);
            if (k == 0) { a = v; na = n; } else if (k == 1) { b = v; nb = n; } else { cc = v; nc = n; }
        }
        int feat;
        vec3 cp = meshClosestPt(p, a, b, cc, feat);
        vec3 w = p - cp;
        float d2 = dot(w, w);
        vec3 sn = feat == 1 ? na : (feat == 2 ? nb : (feat == 3 ? nc : normalize(cross(b - a, cc - a))));
        float s = dot(w, sn);
        float tol = best * 1e-4 + 1e-12;
        if (d2 < best - tol) { best = d2; bestS = s; }
        else if (d2 <= best + tol) { if (abs(s) > abs(bestS)) bestS = s; best = min(best, d2); }
    }
    return (bestS >= 0.0 ? 1.0 : -1.0) * sqrt(best);
}

// FUNCION DE ESTIMACION DE DISTANCIA
float de(vec3 p) 
{
    // --- [SDF #1: torus_lowpoly_obj (Mesh SDF (triángulos en clusters, plegada por simetría))] ---
    vec3 p1 = p;
    float geo1 = sdMesh_torus_lowpoly_obj(p1);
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