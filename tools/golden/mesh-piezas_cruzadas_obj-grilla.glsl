#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;

uniform float time;
uniform vec2 resolution;
uniform sampler2D backbuffer;
uniform highp sampler3D uMeshSdf_piezas_cruzadas_obj;
out vec4 fragColor;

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

float sdMesh_piezas_cruzadas_obj(vec3 p)
{
    // Malla 'piezas-cruzadas.obj': SDF en grilla 29x14x32 (textura 3D R32F)
    const vec3 gmin = vec3(-2.411613, -1.119677, -2.670000);
    const vec3 gsize = vec3(4.823226, 2.239355, 5.340000);
    const vec3 res = vec3(29.0, 14.0, 32.0);
    vec3 q = clamp(p, gmin, gmin + gsize);
    // Trilineal manual con texelFetch: el filtrado por hardware interpola con pesos de ~8 bits
    // y las normales (diferencias finitas de 'det') salen granuladas.
    vec3 g = (q - gmin) / gsize * (res - 1.0);
    ivec3 i = ivec3(min(floor(g), res - 2.0));
    vec3 f = g - vec3(i);
    float c000 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i, 0).r;
    float c100 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(1, 0, 0), 0).r;
    float c010 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(0, 1, 0), 0).r;
    float c110 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(1, 1, 0), 0).r;
    float c001 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(0, 0, 1), 0).r;
    float c101 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(1, 0, 1), 0).r;
    float c011 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(0, 1, 1), 0).r;
    float c111 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(1, 1, 1), 0).r;
    float d = mix(mix(mix(c000, c100, f.x), mix(c010, c110, f.x), f.y),
                  mix(mix(c001, c101, f.x), mix(c011, c111, f.x), f.y), f.z);
    // Fuera de la grilla: distancia a la grilla + valor muestreado en el borde
    return d + length(p - q);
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
    // --- [SDF #1: piezas_cruzadas_obj (Mesh SDF (grilla 3D))] ---
    vec3 p1 = p;
    float geo1 = sdMesh_piezas_cruzadas_obj(p1);
    vec3 col1 = vec3(1.0, 0.7451, 0.0431);
    float d = geo1;
    objcol = col1;

    return d * 0.6;
}

// FUNCION NORMAL
vec3 normal(vec3 p) 
{   
    vec2 d = vec2(0.0, det);
    return normalize(vec3(de(p + d.yxx), de(p + d.xyx), de(p + d.xxy)) - de(p));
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
    fragColor = vec4(col, 1.0);
}