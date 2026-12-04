#ifdef GL_ES
precision mediump float;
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

// Cámara del editor (uniforms: moverla no recompila el shader)
uniform vec3 uCamPos;
uniform vec2 uCamRot; // (yaw, pitch)
uniform float uCamFov;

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
    // --- [SDF #1: Máscara Esfera (geo1) (Sphere - exact)] ---
    vec3 p1 = p;
    p1 -= vec3(0.0, 0.0, -10.5);
    float geo1 = sphere(p1, 1.0);
    vec3 col1 = vec3(1.0, 0.0, 0.0);
    float d = geo1;
    objcol = col1;

    // --- [SDF #2: Esferas Repetidas (geo2) (Sphere - exact)] ---
    vec3 p2 = p;
    p2.x += time * 1.0;
    p2.y += time * 1.0;
    p2.z += time * 10.0;
    // Subdivisión de Dominio Infinita + Índices Espaciales
    float indexx_2 = floor(p2.x / 10.0);
    float indexy_2 = floor(p2.y / 10.0);
    float indexz_2 = floor(p2.z / 5.0);
    p2.x = mod(p2.x, 10.0) - 10.0 / 2.0;
    p2.y = mod(p2.y, 10.0) - 10.0 / 2.0;
    p2.z = mod(p2.z, 5.0) - 5.0 / 2.0;
    float geo2 = sphere(p2, 1.0);
    vec3 col2 = mix(vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 1.0), sin(indexx_2 * 1.0 + time * 2.0) * 0.5 + 0.5);
    float d_prev_1 = d;
    d = opSmoothSubtraction(d_prev_1, geo2, 3.3);
    objcol = mix(objcol, vec3(1.0, 0.0, 0.0), geo2);
    objcol = col2;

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
    vec3 from = uCamPos;
    vec3 dir = normalize(vec3(uv, uCamFov));
    dir.yz *= rotate2d(uCamRot.y);
    dir.xz *= rotate2d(uCamRot.x);
    vec3 col = march(from, dir);
    gl_FragColor = vec4(col, 1.0);
}