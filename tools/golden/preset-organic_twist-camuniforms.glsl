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
float maxdist = 80.0;
const int maxsteps = 120;

vec3 objcol = vec3(0.0);

// Cámara del editor (uniforms: moverla no recompila el shader)
uniform vec3 uCamPos;
uniform vec2 uCamRot; // (yaw, pitch)
uniform float uCamFov;

// FUNCIONES DE DISTANCIA PRIMITIVAS Y OPERADORES IQ
vec3 round3(vec3 v) { return floor(v + 0.5); }

float sphere(vec3 p, float rad) 
{
    return length(p) - rad;
}

float sdBox( vec3 p, vec3 b )
{
  vec3 q = abs(p) - b;
  return length(max(q,0.0)) + min(max(q.x,max(q.y,q.z)),0.0);
}

float sdHexPrism( vec3 p, vec2 h )
{
  const vec3 k = vec3(-0.8660254, 0.5, 0.57735);
  p = abs(p);
  p.xy -= 2.0*min(dot(k.xy, p.xy), 0.0)*k.xy;
  vec2 d = vec2(
       length(p.xy-vec2(clamp(p.x,-k.z*h.x,k.z*h.x), h.x))*sign(p.y-h.x),
       p.z-h.y );
  return min(max(d.x,d.y),0.0) + length(max(d,0.0));
}

float sdCutHollowSphere( vec3 p, float r, float h, float t )
{
  float w = sqrt(max(r*r-h*h, 0.0));
  vec2 q = vec2( length(p.xz), p.y );
  return ((h*q.x<w*q.y) ? length(q-vec2(w,h)) : 
                          abs(length(q)-r) ) - t;
}

float sdLink( vec3 p, float le, float r1, float r2 )
{
  vec3 q = vec3( p.x, max(abs(p.y)-le,0.0), p.z );
  return length(vec2(length(q.xy)-r1,q.z)) - r2;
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
    // --- [SDF #1: Columna Hexagonal Retorcida (opTwist) (Hexagonal Prism - exact)] ---
    vec3 p1 = p;
    p1.xz *= rotate2d(time * 0.4);
    p1.yz *= rotate2d(1.5708);
    p1.xz *= rotate2d(p1.y * 1.35);
    float geo1 = sdHexPrism(p1, vec2(1.1, 1.8));
    geo1 -= 0.08; // opRound
    vec3 col1 = mix(vec3(0.0, 0.9608, 0.8314), vec3(0.4824, 0.1725, 0.749), clamp(p1.y * 0.5 + 0.5, 0.0, 1.0));
    float d = geo1;
    objcol = col1;

    // --- [SDF #2: Cuenco Esférico Hueco (CutHollowSphere) (Cut Hollow Sphere - exact)] ---
    vec3 p2 = p;
    p2 -= vec3(0.0, -0.4, 0.0);
    p2.xz *= rotate2d(time * -0.35);
    p2.yz *= rotate2d(time * 0.25);
    float geo2 = sdCutHollowSphere(p2, 2.1, 0.25, 0.12);
    vec3 col2 = vec3(1.0, 0.0, 0.498);
    float d_prev_1 = d;
    float h_1 = clamp(0.5 + 0.5 * (d_prev_1 - geo2) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo2, 0.25);
    objcol = mix(objcol, col2, h_1);

    // --- [SDF #3: Eslabones Finitos (opRepLim) (Link - exact)] ---
    vec3 p3 = p;
    // Subdivisión de Dominio Finita (opRepLim)
    vec3 s_3 = vec3(2.6, 2.0, 2.6);
    p3 = p3 - s_3 * clamp(round3(p3 / s_3), -vec3(1.0, 0.0, 0.0), vec3(1.0, 0.0, 0.0));
    float geo3 = sdLink(p3, 0.35, 0.45, 0.14);
    vec3 col3 = vec3(0.9961, 0.8941, 0.251);
    float d_prev_2 = d;
    float h_2 = clamp(0.5 + 0.5 * (d_prev_2 - geo3) / (0.18 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo3, 0.18);
    objcol = mix(objcol, col3, h_2);

    return d * 0.7;
}

// FUNCION NORMAL
vec3 normal(vec3 p) 
{   
    vec2 d = vec2(0.0, det);
    return normalize(vec3(de(p + d.yxx), de(p + d.xyx), de(p + d.xxy)) - de(p));
}

// FUNCION SHADE
vec3 shade(vec3 p, vec3 dir) {
    vec3 lightdir = normalize(vec3(1.5, 1.2, -1.4)); 
    vec3 col = objcol;
    vec3 n = normal(p);
    float diff = max(0.0, dot(lightdir, n));
    vec3 refl = reflect(dir, n);
    float spec = pow(max(0.0, dot(lightdir, refl)), 32.0);
    float amb = 0.16;
    return col*(amb + diff) + spec * 0.85;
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
        col = mix(vec3(0.0196, 0.0627, 0.0784), vec3(0.0196, 0.0627, 0.0784) * 2.5 + vec3(0.05, 0.08, 0.14), gl_FragCoord.y / resolution.y);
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