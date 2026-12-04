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
const int maxsteps = 120;

vec3 objcol = vec3(0.0);

// Cámara del editor (uniforms: moverla no recompila el shader)
uniform vec3 uCamPos;
uniform vec2 uCamRot; // (yaw, pitch)
uniform float uCamFov;

// FUNCIONES DE DISTANCIA PRIMITIVAS Y OPERADORES IQ
vec2 opRepPolar(vec2 p, float repetitions)
{
  float angle = 6.28318530718 / repetitions;
  float a = atan(p.y, p.x) + angle * 0.5;
  float r = length(p);
  a = mod(a, angle) - angle * 0.5;
  return vec2(cos(a), sin(a)) * r;
}

float sphere(vec3 p, float rad) 
{
    return length(p) - rad;
}

float sdBox( vec3 p, vec3 b )
{
  vec3 q = abs(p) - b;
  return length(max(q,0.0)) + min(max(q.x,max(q.y,q.z)),0.0);
}

float sdRoundBox( vec3 p, vec3 b, float r )
{
  vec3 q = abs(p) - b + r;
  return length(max(q,0.0)) + min(max(q.x,max(q.y,q.z)),0.0) - r;
}

float sdTorus( vec3 p, vec2 t )
{
  vec2 q = vec2(length(p.xz)-t.x,p.y);
  return length(q)-t.y;
}

float sdOctahedron( vec3 p, float s )
{
  p = abs(p);
  float m = p.x+p.y+p.z-s;
  vec3 q;
       if( 3.0*p.x < m ) q = p.xyz;
  else if( 3.0*p.y < m ) q = p.yzx;
  else if( 3.0*p.z < m ) q = p.zxy;
  else return m*0.57735027;
  float k = clamp(0.5*(q.z-q.y+s),0.0,s); 
  return length(vec3(q.x,q.y-s+k,q.z-k)); 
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
    // --- [SDF #1: Núcleo Caja Redondeada (Round Box - exact)] ---
    vec3 p1 = p;
    p1.xz *= rotate2d(time * 0.35);
    float geo1 = sdRoundBox(p1, vec3(1.25, 1.25, 1.25), 0.28);
    vec3 col1 = vec3(1.0, 0.1647, 0.4275);
    float d = geo1;
    objcol = col1;

    // --- [SDF #2: Cavidad Esférica (Sustracción) (Sphere - exact)] ---
    vec3 p2 = p;
    float geo2 = sphere(p2, 1.62);
    vec3 col2 = vec3(1.0, 0.7451, 0.0431);
    float d_prev_1 = d;
    d = opSmoothSubtraction(geo2, d_prev_1, 0.12);
    float h_1 = clamp(0.5 - 0.5 * (d_prev_1 + geo2) / (0.12 * 4.0), 0.0, 1.0);
    objcol = mix(objcol, col2, h_1);

    // --- [SDF #3: Anillo Toroidal Giratorio (Torus - exact)] ---
    vec3 p3 = p;
    p3.xz *= rotate2d(time * -0.5);
    p3.yz *= rotate2d(0.45 + time * 0.4);
    p3.xy *= rotate2d(0.2);
    float geo3 = sdTorus(p3, vec2(2.35, 0.24));
    vec3 col3 = vec3(0.0196, 0.851, 0.9098);
    float d_prev_2 = d;
    float h_2 = clamp(0.5 + 0.5 * (d_prev_2 - geo3) / (0.28 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo3, 0.28);
    objcol = mix(objcol, col3, h_2);

    // --- [SDF #4: Satélites Octaedros (Dominio Polar) (Octahedron - exact)] ---
    vec3 p4 = p;
    p4.xz *= rotate2d(time * 0.6);
    // Subdivisión Polar de Dominio (opRepPolar)
    p4.xz = opRepPolar(p4.xz, 8.0);
    p4.x -= 2.95;
    float geo4 = sdOctahedron(p4, 0.55);
    vec3 col4 = mix(vec3(0.4471, 0.0353, 0.7176), vec3(0.298, 0.7882, 0.9412), clamp(p4.y * 0.5 + 0.5, 0.0, 1.0));
    float d_prev_3 = d;
    float h_3 = clamp(0.5 + 0.5 * (d_prev_3 - geo4) / (0.22 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo4, 0.22);
    objcol = mix(objcol, col4, h_3);

    return d * 0.85;
}

// FUNCION NORMAL
vec3 normal(vec3 p) 
{   
    vec2 d = vec2(0.0, det);
    return normalize(vec3(de(p + d.yxx), de(p + d.xyx), de(p + d.xxy)) - de(p));
}

// FUNCION SHADE
vec3 shade(vec3 p, vec3 dir) {
    vec3 lightdir = normalize(vec3(1.5, 1.4, -1.2)); 
    vec3 col = objcol;
    vec3 n = normal(p);
    float diff = max(0.0, dot(lightdir, n));
    vec3 refl = reflect(dir, n);
    float spec = pow(max(0.0, dot(lightdir, refl)), 28.0);
    float amb = 0.15;
    return col*(amb + diff) + spec * 0.75;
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
        col = mix(vec3(0.0275, 0.0431, 0.0784), vec3(0.0275, 0.0431, 0.0784) * 2.5 + vec3(0.05, 0.08, 0.14), gl_FragCoord.y / resolution.y);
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