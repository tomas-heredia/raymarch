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
float maxdist = 90.0;
const int maxsteps = 110;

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

float sdBoxFrame( vec3 p, vec3 b, float e )
{
       p = abs(p  )-b;
  vec3 q = abs(p+e)-e;
  return min(min(
      length(max(vec3(p.x,q.y,q.z),0.0))+min(max(p.x,max(q.y,q.z)),0.0),
      length(max(vec3(q.x,p.y,q.z),0.0))+min(max(q.x,max(p.y,q.z)),0.0)),
      length(max(vec3(q.x,q.y,p.z),0.0))+min(max(q.x,max(q.y,p.z)),0.0));
}

float sdDeathStar( vec3 p2, float ra, float rb, float d )
{
  float a = (ra*ra - rb*rb + d*d)/(2.0*d);
  float b = sqrt(max(ra*ra-a*a,0.0));
  vec2 p = vec2( p2.x, length(p2.yz) );
  if( p.x*b-p.y*a > d*max(b-p.y,0.0) )
    return length(p-vec2(a,b));
  else
    return max( (length(p          )-ra),
               -(length(p-vec2(d,0))-rb));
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
    // --- [SDF #1: Marcos Repetidos (BoxFrame) (Box Frame - exact)] ---
    vec3 p1 = p;
    p1.z += time * 2.5;
    // Subdivisión de Dominio Infinita + Índices Espaciales
    float indexx_1 = floor(p1.x / 6.5);
    float indexy_1 = floor(p1.y / 6.5);
    float indexz_1 = floor(p1.z / 6.5);
    p1.x = mod(p1.x, 6.5) - 6.5 / 2.0;
    p1.y = mod(p1.y, 6.5) - 6.5 / 2.0;
    p1.z = mod(p1.z, 6.5) - 6.5 / 2.0;
    float geo1 = sdBoxFrame(p1, vec3(1.5, 1.5, 1.5), 0.16);
    vec3 col1 = mix(vec3(0.9686, 0.1451, 0.5216), vec3(0.298, 0.7882, 0.9412), sin(indexz_1 * 0.8 + time * 1.5) * 0.5 + 0.5);
    float d = geo1;
    objcol = col1;

    // --- [SDF #2: Estrella Central (DeathStar) (Death Star - exact)] ---
    vec3 p2 = p;
    p2 -= vec3(0.0, 0.0, -2.0);
    p2.xz *= rotate2d(time * 0.6);
    p2.yz *= rotate2d(time * 0.25);
    p2.xy *= rotate2d(time * 0.15);
    float geo2 = sdDeathStar(p2, 1.6, 1.15, 1.85);
    vec3 col2 = vec3(1.0, 0.7451, 0.0431);
    float d_prev_1 = d;
    float h_1 = clamp(0.5 + 0.5 * (d_prev_1 - geo2) / (0.35 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo2, 0.35);
    objcol = mix(objcol, col2, h_1);

    return d * 0.75;
}

// FUNCION NORMAL
vec3 normal(vec3 p) 
{   
    vec2 d = vec2(0.0, det);
    return normalize(vec3(de(p + d.yxx), de(p + d.xyx), de(p + d.xxy)) - de(p));
}

// FUNCION SHADE
vec3 shade(vec3 p, vec3 dir) {
    vec3 lightdir = normalize(vec3(1.2, 1.8, -1.0)); 
    vec3 col = objcol;
    vec3 n = normal(p);
    float diff = max(0.0, dot(lightdir, n));
    vec3 refl = reflect(dir, n);
    float spec = pow(max(0.0, dot(lightdir, refl)), 24.0);
    float amb = 0.14;
    return col*(amb + diff) + spec * 0.65;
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
        col = mix(vec3(0.0353, 0.0157, 0.0784), vec3(0.0353, 0.0157, 0.0784) * 2.5 + vec3(0.05, 0.08, 0.14), gl_FragCoord.y / resolution.y);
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