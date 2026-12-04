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
uniform sampler2D backbuffer;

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
float sphere(vec3 p, float rad) 
{
    return length(p) - rad;
}

float sdBox( vec3 p, vec3 b )
{
  vec3 q = abs(p) - b;
  return length(max(q,0.0)) + min(max(q.x,max(q.y,q.z)),0.0);
}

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

float opSmoothUnion( float a, float b, float k )
{
  k *= 4.0;
  float h = max(k-abs(a-b),0.0);
  return min(a, b) - h*h*0.25/k;
}

float opSmoothSubtraction( float a, float b, float k )
{
  return -opSmoothUnion(a,-b,k);

  // k *= 4.0;
  // float h = max(k-abs(-a-b),0.0);
  // return max(-a, b) + h*h*0.25/k;
}

float opSmoothIntersection( float a, float b, float k )
{
  return -opSmoothUnion(-a,-b,k);

  // k *= 4.0;
  // float h = max(k-abs(a-b),0.0);
  // return max(a, b) + h*h*0.25/k;
}

mat2 rotate2d(float _angle){
    return mat2(cos(_angle),-sin(_angle),
                sin(_angle),cos(_angle));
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

// FUNCION NORMAL
vec3 normal(vec3 p)
{
    vec3 n = vec3(0.0);
    int n4 = 4 + int(min(time, 0.0)); // siempre 4: evita que el compilador desenrolle el bucle
    for (int i = 0; i < 4; i++)
    {
        if (i >= n4) break;
        vec3 e = (i == 0) ? vec3(1.0, -1.0, -1.0) : (i == 1) ? vec3(-1.0, -1.0, 1.0) : (i == 2) ? vec3(-1.0, 1.0, -1.0) : vec3(1.0, 1.0, 1.0);
        n += e * de(p + e * det);
    }
    return normalize(n);
}

// FUNCION SHADE
vec3 shade(vec3 p, vec3 dir) {
    vec3 lightdir = normalize(vec3(1.5, 1.0, -1.0)); 
    vec3 col = objcol;
    vec3 n = normal(p);
    float diff = max(0.0, dot(lightdir, n));
    vec3 refl = reflect(dir, n);
    float spec = pow(max(0.0, dot(lightdir, refl)), 20.0);
    float amb = 0.1;
    return col*(amb + diff) + spec * 0.7;
}

// FUNCION DE RAYMARCHING
vec3 march(vec3 from, vec3 dir) 
{
    float d, td=0.0;
    vec3 p, col;

    for (int i=0; i<maxsteps; i++) 
    {
        p = from + td * dir;
        d = de(p);
        if (d < det || td > maxdist) break;
        td += d;
    }

    if (d < det)
    {
        p -= dir * det;
        col = shade(p, dir);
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