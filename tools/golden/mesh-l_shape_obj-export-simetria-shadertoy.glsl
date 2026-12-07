// ============================================================================
// Shadertoy (GLSL ES 3.00): pegar en la pestaña "Image". Shadertoy agrega #version 300 es,
// la precisión highp y los uniforms (iTime, iResolution, iFrame).
// ============================================================================

// Siempre 0, pero el compilador no lo sabe: no desenrolla los bucles (compila mucho más rápido)
#define ZERO min(iFrame, 0)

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

// Malla 'l-shape.obj': 12 vértices (posición + pseudo-normal), espacio local (origen = centro del bounding box)
const vec4 meshVertData_l_shape_obj[18] = vec4[](
vec4(-1.0, -1.5, -0.5, -0.57735), vec4(-0.57735, -0.57735, 1.0, -1.5), vec4(-0.5, 0.57735, -0.57735, -0.57735),
vec4(1.0, -1.5, 0.5, 0.57735), vec4(-0.57735, 0.57735, -1.0, -1.5), vec4(0.5, -0.57735, -0.57735, 0.57735),
vec4(1.0, -0.5, 0.5, 0.57735), vec4(0.57735, 0.57735, 0.0, -0.5), vec4(0.5, 0.301511, 0.301511, 0.904534),
vec4(1.0, -0.5, -0.5, 0.57735), vec4(0.57735, -0.57735, 0.0, -0.5), vec4(-0.5, 0.301511, 0.301511, -0.904534),
vec4(-1.0, 1.5, -0.5, -0.57735), vec4(0.57735, -0.57735, 0.0, 1.5), vec4(0.5, 0.57735, 0.57735, 0.57735),
vec4(-1.0, 1.5, 0.5, -0.57735), vec4(0.57735, 0.57735, 0.0, 1.5), vec4(-0.5, 0.57735, 0.57735, -0.57735)
);

void meshVert_l_shape_obj(int i, out vec3 v, out vec3 n)
{
    // 2 registros cada 3 vec4: el impar empieza en la mitad de un vec4 y se corre
    int k = 3 * (i >> 1) + (i & 1);
    vec4 d0 = meshVertData_l_shape_obj[k], d1 = meshVertData_l_shape_obj[k + 1];
    if ((i & 1) == 1) { d0 = vec4(d0.zw, d1.xy); d1.xy = d1.zw; }
    v = d0.xyz;
    n = vec3(d0.w, d1.xy);
}

// Malla 'l-shape.obj': 16 triángulos (índices de vértice), ordenados por cluster: 3 índices de 10 bits por uint
const uvec4 meshTriData_l_shape_obj[4] = uvec4[](
uvec4(2098176u, 3147776u, 5246979u, 4196355u), uvec4(5250054u, 4199430u, 2101249u, 4200449u), uvec4(3145736u, 10494979u, 9442307u, 5252103u), uvec4(10488840u, 10493963u, 9447435u, 9448455u)
);

void meshTriIdx_l_shape_obj(int i, out int a, out int b, out int c)
{
    uvec4 q = meshTriData_l_shape_obj[i >> 2];
    int j = i & 3;
    uint t = j == 0 ? q.x : (j == 1 ? q.y : (j == 2 ? q.z : q.w));
    a = int(t & 1023u);
    b = int((t >> 10) & 1023u);
    c = int(t >> 20);
}

// Malla 'l-shape.obj': 1 clusters (caja, primer triángulo, cantidad)
const vec4 meshClusData_l_shape_obj[2] = vec4[](
vec4(-1.0, -1.5, -0.5, 0.0), vec4(1.0, 1.5, 0.5, 16.0)
);

void meshClus_l_shape_obj(int i, out vec3 mn, out vec3 mx, out int s, out int n)
{
    int k = 2 * i;
    vec4 d0 = meshClusData_l_shape_obj[k], d1 = meshClusData_l_shape_obj[k + 1];
    mn = d0.xyz;
    s = int(d0.w);
    mx = d1.xyz;
    n = int(d1.w);
}

// Malla 'l-shape.obj': cluster por donde arrancar en cada celda de 4x4x4 del bounding box
const ivec4 meshStartData_l_shape_obj[16] = ivec4[](
ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0),
ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0),
ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0),
ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0), ivec4(0, 0, 0, 0)
);

int meshStart_l_shape_obj(int i)
{
    ivec4 q = meshStartData_l_shape_obj[i >> 2];
    int j = i & 3;
    return j == 0 ? q.x : (j == 1 ? q.y : (j == 2 ? q.z : q.w));
}

float sdMesh_l_shape_obj(vec3 p)
{
    // Malla 'l-shape.obj': 16 triángulos exactos en 1 clusters (sin textura) · plegada por simetría (16 de 20 triángulos)
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
    vec3 bq = abs(p) - vec3(1.000000, 1.500000, 0.5000000);
    float bd = length(max(bq, 0.0));
    if (bd > 0.3) return bd;
    // Simetría: espejo por el eje Y: se pliega p hacia la cuña guardada
    float sr = length(p.xz);
    if (sr > 1e-12)
    {
        float a = atan(p.z, p.x) - 0.000000;
        a = mod(a, 6.283185);
        if (a > 3.141593) a = 6.283185 - a; // espejo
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
    int n3 = 3 + ZERO;
    int nIt = 17 + ZERO;
    // Arrancar por el cluster del triángulo más cercano a la celda de p (tabla 4³) y seguir en
    // forma cíclica: la primera distancia ya es chica y casi todos los demás clusters se podan
    vec3 g = clamp(floor((p - vec3(-1.0, -1.5, -0.5)) * vec3(2.0, 1.3333334, 4.0)), 0.0, 3.0);
    int c = meshStart_l_shape_obj(int(g.x + 4.0 * (g.y + 4.0 * g.z)));  // próximo cluster
    int done = 0;  // clusters ya vistos
    int t = 0;     // próximo triángulo
    int tEnd = 0;  // fin del cluster actual
    // Cada vuelta: la cabecera de un cluster (si se terminó el actual) o un triángulo
    for (int it = 0; it < 17; it++)
    {
        if (it >= nIt) break;
        if (t >= tEnd)
        {
            if (done >= 1) break;
            meshClus_l_shape_obj(c, mn, mx, cs, cn);
            done++;
            c++;
            if (c >= 1) c = 0;
            vec3 q = max(max(mn - p, 0.0), p - mx);
            // Caja más lejos que la mejor distancia: ningún triángulo de adentro puede mejorar
            if (dot(q, q) > best * 1.0001 + 1e-12) { t = 0; tEnd = 0; } else { t = cs; tEnd = cs + cn; }
            continue;
        }
        meshTriIdx_l_shape_obj(t, ia, ib, ic);
        t++;
        for (int k = 0; k < 3; k++)
        {
            if (k >= n3) break;
            meshVert_l_shape_obj(k == 0 ? ia : (k == 1 ? ib : ic), v, n);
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
    // --- [SDF #1: l_shape_obj (Mesh SDF (triángulos en clusters, plegada por simetría))] ---
    vec3 p1 = p;
    float geo1 = sdMesh_l_shape_obj(p1);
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
    for (int i = ZERO; i < maxsteps + 4; i++)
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
void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uv = fragCoord/iResolution.xy - 0.5; 
    uv.x *= iResolution.x / iResolution.y; 
    vec3 from = vec3(0.0, 0.0, -10.0);
    vec3 dir = normalize(vec3(uv, 1.0));
    vec3 col = march(from, dir);
    fragColor = vec4(col, 1.0);
}