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
float sdMesh_red(vec3 p)
{
    // Malla 'l-shape.obj': red neuronal 8×2 (SIREN), aproximación del SDF sin textura
    // Error medio cerca de la superficie: 0.002 · signo equivocado: 0.00 %
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
    vec3 bq = abs(p) - vec3(1.000000, 1.500000, 0.5000000);
    float bd = length(max(bq, 0.0));
    if (bd > 0.3) return bd;
    vec4 q = vec4(p * 0.666667, 1.0);
    vec4 a0_0 = sin(mat4(0.583175, -0.799992, 0.578305, -0.0396285, 0.683679, -0.210585, -0.377938, 0.7593, -0.217409, 0.687329, -0.780501, 0.445852, 0.162091, -0.124844, -0.296998, -0.196093) * q);
    vec4 a0_1 = sin(mat4(-0.52077, 0.795716, -0.634502, 0.125495, -0.724463, 0.292522, 0.29976, -0.727733, 0.133184, -0.639217, 0.794873, -0.514831, 0.0850987, 0.288051, 0.226171, -0.04365) * q);
    vec4 a1_0 = sin(mat4(0.798421, -0.406317, -0.342546, 0.790643, 0.165174, 0.555332, -0.788239, 0.329047, -0.710054, 0.703418, -0.0791597, -0.614604, -0.545051, -0.179005, 0.745888, -0.657859) * a0_0
        + mat4(0.418453, -0.799185, 0.478208, 0.262651, 0.768922, -0.248558, -0.490048, 0.798376, -0.00708105, 0.666208, -0.740383, 0.164479, -0.772711, 0.604977, 0.093945, -0.710381) * a0_1
        + vec4(-0.124844, -0.296998, -0.196093, 0.0850987));
    vec4 a1_1 = sin(mat4(-0.544531, -0.179697, 0.746145, -0.657454, 0.419058, -0.799217, 0.477638, 0.263322, 0.768726, -0.247882, -0.49061, 0.798331, -0.00779154, 0.666601, -0.740113, 0.163783) * a0_0
        + mat4(-0.772894, 0.604512, 0.0946506, -0.710707, -0.405705, -0.343188, 0.790751, -0.54401, 0.555843, -0.788117, 0.3284, 0.419663, 0.70308, -0.0784527, -0.615058, 0.768529) * a0_1
        + vec4(0.288051, 0.226171, -0.04365, -0.273339));
    float y = dot(vec4(0.509938, -0.457541, -0.754721, 0.0537665), a1_0)
        + dot(vec4(0.783486, 0.365397, -0.588, -0.679975), a1_1)
        + -0.296998;
    // Salida recortada a la banda entrenada y dividida por la pendiente medida
    return clamp(y, -0.1, 0.1) * 1.2;
}

// FUNCION DE ESTIMACION DE DISTANCIA
float de(vec3 p) 
{
    // --- [SDF #1: red (Mesh SDF (red neuronal, aproximada))] ---
    vec3 p1 = p;
    float geo1 = sdMesh_red(p1);
    vec3 col1 = vec3(1.0, 0.7451, 0.0431);
    float d = geo1;
    objcol = col1;

    return d * 0.6;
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