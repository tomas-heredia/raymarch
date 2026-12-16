#ifdef GL_ES
precision mediump float;
#endif

uniform float time;
uniform vec2 resolution;
uniform sampler2D backbuffer;

// ============================================================================
// Generado con Isocero
// Basado en: https://iquilezles.org/articles/distfunctions/
// ============================================================================

// VARIABLES GLOBALES
float det = 0.001;
float maxdist = 60.0;
const int maxsteps = 140;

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

float sdTorus( vec3 p, vec2 t )
{
  vec2 q = vec2(length(p.xz)-t.x,p.y);
  return length(q)-t.y;
}

float sdCapsule( vec3 p, vec3 a, vec3 b, float r )
{
  vec3 pa = p - a, ba = b - a;
  float h = clamp( dot(pa,ba)/dot(ba,ba), 0.0, 1.0 );
  return length( pa - ba*h ) - r;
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
    // --- [SDF #1: Núcleo (Octahedron - exact)] ---
    vec3 p1 = p;
    p1.xz *= rotate2d(time * 0.6);
    p1.yz *= rotate2d(time * 0.3);
    float geo1 = sdOctahedron(p1, 1.3);
    geo1 -= 0.04; // opRound
    vec3 col1 = vec3(0.9098, 0.8941, 0.8627);
    float d = geo1;
    objcol = col1;

    // --- [SDF #2: Hueco del núcleo (Sphere - exact)] ---
    vec3 p2 = p;
    float geo2 = sphere(p2, 0.88);
    vec3 col2 = vec3(0.9098, 0.8941, 0.8627);
    float d_prev_1 = d;
    d = opSmoothSubtraction(geo2, d_prev_1, 0.05);
    float h_1 = clamp(0.5 - 0.5 * (d_prev_1 + geo2) / (0.05 * 4.0), 0.0, 1.0);
    objcol = mix(objcol, col2, h_1);

    // --- [SDF #3: Toroide principal (Torus - exact)] ---
    vec3 p3 = p;
    p3.xz *= rotate2d(time * 0.3);
    p3.yz *= rotate2d(0.5 + time * 0.45);
    p3.xy *= rotate2d(0.25);
    float geo3 = sdTorus(p3, vec2(2.1, 0.2));
    vec3 col3 = vec3(0.898, 0.1961, 0.1765);
    float d_prev_2 = d;
    float h_2 = clamp(0.5 + 0.5 * (d_prev_2 - geo3) / (0.12 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo3, 0.12);
    objcol = mix(objcol, col3, h_2);

    // --- [SDF #4: Toroide cruzado (Torus - exact)] ---
    vec3 p4 = p;
    p4.xz *= rotate2d(time * -0.7);
    p4.yz *= rotate2d(1.5708);
    p4.xy *= rotate2d(time * 0.35);
    float geo4 = sdTorus(p4, vec2(1.5, 0.12));
    vec3 col4 = vec3(0.9098, 0.8941, 0.8627);
    float d_prev_3 = d;
    float h_3 = clamp(0.5 + 0.5 * (d_prev_3 - geo4) / (0.1 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo4, 0.1);
    objcol = mix(objcol, col4, h_3);

    // --- [SDF #5: Eje que atraviesa (Capsule / Line - exact)] ---
    vec3 p5 = p;
    p5.xz *= rotate2d(time * 0.25);
    p5.xy *= rotate2d(time * 0.18);
    float geo5 = sdCapsule(p5, vec3(-3.3, 0.0, 0.0), vec3(3.3, 0.0, 0.0), 0.09);
    vec3 col5 = vec3(0.3529, 0.3529, 0.3765);
    float d_prev_4 = d;
    float h_4 = clamp(0.5 + 0.5 * (d_prev_4 - geo5) / (0.12 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo5, 0.12);
    objcol = mix(objcol, col5, h_4);

    // --- [SDF #6: Satélites (radial) (Sphere - exact)] ---
    vec3 p6 = p;
    p6.xz *= rotate2d(time * 0.55);
    // Subdivisión Polar de Dominio (opRepPolar)
    p6.xz = opRepPolar(p6.xz, 7.0);
    p6.x -= 2.4;
    float geo6 = sphere(p6, 0.26);
    vec3 col6 = vec3(0.9098, 0.8941, 0.8627);
    float d_prev_5 = d;
    float h_5 = clamp(0.5 + 0.5 * (d_prev_5 - geo6) / (0.18 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo6, 0.18);
    objcol = mix(objcol, col6, h_5);

    // --- [SDF #7: Marco giratorio (Box Frame - exact)] ---
    vec3 p7 = p;
    p7.xz *= rotate2d(0.4 + time * 0.15);
    p7.yz *= rotate2d(0.6 + time * -0.2);
    p7.xy *= rotate2d(time * 0.1);
    float geo7 = sdBoxFrame(p7, vec3(1.9, 1.9, 1.9), 0.035);
    vec3 col7 = vec3(0.3529, 0.3529, 0.3765);
    float d_prev_6 = d;
    float h_6 = clamp(0.5 + 0.5 * (d_prev_6 - geo7) / (0.06 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo7, 0.06);
    objcol = mix(objcol, col7, h_6);

    return d * 0.8;
}

// FUNCION NORMAL
vec3 normal(vec3 p) 
{   
    vec2 d = vec2(0.0, det);
    return normalize(vec3(de(p + d.yxx), de(p + d.xyx), de(p + d.xxy)) - de(p));
}

// FUNCION SHADE
vec3 shade(vec3 p, vec3 dir) {
    vec3 lightdir = normalize(vec3(1.4, 1.8, -1.1)); 
    vec3 col = objcol;
    vec3 n = normal(p);
    float diff = max(0.0, dot(lightdir, n));
    vec3 refl = reflect(dir, n);
    float spec = pow(max(0.0, dot(lightdir, refl)), 40.0);
    float amb = 0.14;
    return col*(amb + diff) + spec * 0.9;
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
        col = vec3(0.0431, 0.0431, 0.0471);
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