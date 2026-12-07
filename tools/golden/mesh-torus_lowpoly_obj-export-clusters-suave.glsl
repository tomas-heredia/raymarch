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

// Sombreado suave y colores de mallas: 0 = normal, 1 = anotar (centro de normal()), 2 = plano congelado
int meshNrmMode = 0;

// Normal suave en cp, punto del triángulo (a, b, c): normales de vértice interpoladas con
// baricéntricas. Una esquina cuya normal se aparta de la cara más que acos(cosMax) usa la de la
// cara (arista viva, como "Smooth by Angle" de Blender); cosMax < -1: siempre suave.
// Pesos baricéntricos de cp (punto del triángulo a, b, c), recortados al triángulo
vec3 meshBary(vec3 cp, vec3 a, vec3 b, vec3 c)
{
    vec3 v0 = b - a, v1 = c - a, v2 = cp - a;
    float d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1);
    float d20 = dot(v2, v0), d21 = dot(v2, v1);
    float den = max(d00 * d11 - d01 * d01, 1e-30);
    float v = clamp((d11 * d20 - d01 * d21) / den, 0.0, 1.0);
    float w = clamp((d00 * d21 - d01 * d20) / den, 0.0, 1.0 - v);
    return vec3(1.0 - v - w, v, w);
}

vec3 meshSmoothN(vec3 cp, vec3 a, vec3 b, vec3 c, vec3 na, vec3 nb, vec3 nc, float cosMax)
{
    vec3 fn = normalize(cross(b - a, c - a));
    na = dot(na, fn) >= cosMax ? na : fn;
    nb = dot(nb, fn) >= cosMax ? nb : fn;
    nc = dot(nc, fn) >= cosMax ? nc : fn;
    vec3 bw = meshBary(cp, a, b, c);
    vec3 n = bw.x * na + bw.y * nb + bw.z * nc;
    return dot(n, n) > 1e-12 ? normalize(n) : fn;
}

// La normal suave solo vale SOBRE la superficie de la malla. Más lejos (p. ej. la pared de una resta
// que corta la malla por adentro) se usa el gradiente exacto, (p - cp) con el signo de la distancia,
// con transición suave entre 4·det y 16·det.
vec3 meshNrmBlend(vec3 p, vec3 cp, float dist, vec3 sn)
{
    vec3 w = p - cp;
    if (dot(w, w) < 1e-24) return sn;
    vec3 g = (dist >= 0.0 ? 1.0 : -1.0) * normalize(w);
    vec3 n = mix(sn, g, smoothstep(4.0 * det, 16.0 * det, abs(dist)));
    return dot(n, n) > 1e-12 ? normalize(n) : g;
}

// Sombreado suave de 'torus-lowpoly.obj': lo anotado en el centro de normal() (espacio local, ya plegado)
vec3 meshP0_torus_lowpoly_obj;
vec3 meshN_torus_lowpoly_obj;
float meshD0_torus_lowpoly_obj;

// Malla 'torus-lowpoly.obj': 128 vértices (posición + pseudo-normal), espacio local (origen = centro del bounding box)
// Tabla de datos: búsqueda binaria por i (GLSL ES 1.00 no tiene arrays con valores iniciales)
void meshVert_torus_lowpoly_obj(int i, out vec3 v, out vec3 n)
{
if (i <= 63) {
if (i <= 31) {
if (i <= 15) {
if (i <= 7) {
if (i <= 3) {
if (i <= 1) {
if (i <= 0) {
v = vec3(-0.989949, 0.0, -0.989949); n = vec3(-0.707107, 0.0, -0.707107);
} else {
v = vec3(-0.490923, 0.282843, -1.185192); n = vec3(-0.279143, 0.684049, -0.673911);
}
} else {
if (i <= 2) {
v = vec3(-0.535757, 0.0, -1.293431); n = vec3(-0.382684, 1.52347e-7, -0.923879);
} else {
v = vec3(-0.907107, -0.282843, -0.907107); n = vec3(-0.51579, -0.684049, -0.515789);
}
}
} else {
if (i <= 5) {
if (i <= 4) {
v = vec3(-0.490923, -0.282843, -1.185192); n = vec3(-0.279143, -0.684049, -0.673911);
} else {
v = vec3(-0.907107, 0.282843, -0.907107); n = vec3(-0.515789, 0.684049, -0.51579);
}
} else {
if (i <= 6) {
v = vec3(-0.707107, -0.4, -0.707107); n = vec3(-0.033754, -0.99886, -0.0337541);
} else {
v = vec3(-0.707107, 0.4, -0.707107); n = vec3(-0.0337541, 0.99886, -0.033754);
}
}
}
} else {
if (i <= 11) {
if (i <= 9) {
if (i <= 8) {
v = vec3(-0.382683, 0.4, -0.92388); n = vec3(-0.0182675, 0.99886, -0.044102);
} else {
v = vec3(-1.293431, 0.0, -0.535757); n = vec3(-0.923879, -1.52347e-7, -0.382684);
}
} else {
if (i <= 10) {
v = vec3(-1.185192, -0.282843, -0.490923); n = vec3(-0.673911, -0.684049, -0.279143);
} else {
v = vec3(-1.185192, 0.282843, -0.490923); n = vec3(-0.673911, 0.684049, -0.279143);
}
}
} else {
if (i <= 13) {
if (i <= 12) {
v = vec3(-0.92388, -0.4, -0.382683); n = vec3(-0.044102, -0.99886, -0.0182675);
} else {
v = vec3(-0.92388, 0.4, -0.382683); n = vec3(-0.0441018, 0.99886, -0.0182676);
}
} else {
if (i <= 14) {
v = vec3(-0.507107, 0.282843, -0.507107); n = vec3(0.481965, 0.731724, 0.481965);
} else {
v = vec3(-0.662567, -0.282843, -0.274444); n = vec3(0.629719, -0.731723, 0.260837);
}
}
}
}
} else {
if (i <= 23) {
if (i <= 19) {
if (i <= 17) {
if (i <= 16) {
v = vec3(-0.507107, -0.282843, -0.507107); n = vec3(0.481965, -0.731724, 0.481965);
} else {
v = vec3(-0.662567, 0.282843, -0.274444); n = vec3(0.629718, 0.731723, 0.260837);
}
} else {
if (i <= 18) {
v = vec3(-1.4, 0.0, 0.0); n = vec3(-1.0, 0.0, 0.0);
} else {
v = vec3(-1.282843, -0.282843, 0.0); n = vec3(-0.729436, -0.684049, -2.41347e-8);
}
}
} else {
if (i <= 21) {
if (i <= 20) {
v = vec3(-1.282843, 0.282843, 0.0); n = vec3(-0.729436, 0.684049, 2.41347e-8);
} else {
v = vec3(-1.0, -0.4, 0.0); n = vec3(-0.0477351, -0.99886, -1.37729e-7);
}
} else {
if (i <= 22) {
v = vec3(-1.0, 0.4, 0.0); n = vec3(-0.0477351, 0.99886, 1.37729e-7);
} else {
v = vec3(-0.717157, -0.282843, 0.0); n = vec3(0.681602, -0.731723, 1.64191e-8);
}
}
}
} else {
if (i <= 27) {
if (i <= 25) {
if (i <= 24) {
v = vec3(-0.717157, 0.282843, 0.0); n = vec3(0.681602, 0.731723, -1.64191e-8);
} else {
v = vec3(-0.554328, 0.0, -0.22961); n = vec3(0.92388, -3.19387e-7, 0.382683);
}
} else {
if (i <= 26) {
v = vec3(-0.6, 0.0, 0.0); n = vec3(1.0, 0.0, 0.0);
} else {
v = vec3(0.0, 0.282843, -1.282843); n = vec3(-2.41347e-8, 0.684049, -0.729436);
}
}
} else {
if (i <= 29) {
if (i <= 28) {
v = vec3(0.0, 0.0, -1.4); n = vec3(0.0, 0.0, -1.0);
} else {
v = vec3(0.0, -0.282843, -1.282843); n = vec3(2.41347e-8, -0.684049, -0.729436);
}
} else {
if (i <= 30) {
v = vec3(0.0, 0.4, -1.0); n = vec3(-1.37729e-7, 0.99886, -0.0477351);
} else {
v = vec3(-0.382683, -0.4, -0.92388); n = vec3(-0.0182676, -0.99886, -0.0441018);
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
v = vec3(0.0, -0.4, -1.0); n = vec3(1.37729e-7, -0.99886, -0.0477351);
} else {
v = vec3(0.0, 0.282843, -0.717157); n = vec3(1.64191e-8, 0.731723, 0.681602);
}
} else {
if (i <= 34) {
v = vec3(-0.274444, -0.282843, -0.662567); n = vec3(0.260837, -0.731723, 0.629718);
} else {
v = vec3(0.0, -0.282843, -0.717157); n = vec3(-1.64191e-8, -0.731723, 0.681602);
}
}
} else {
if (i <= 37) {
if (i <= 36) {
v = vec3(-0.274444, 0.282843, -0.662567); n = vec3(0.260837, 0.731723, 0.629719);
} else {
v = vec3(0.0, 0.0, -0.6); n = vec3(0.0, 0.0, 1.0);
}
} else {
if (i <= 38) {
v = vec3(-0.22961, 0.0, -0.554328); n = vec3(0.382683, 3.19387e-7, 0.92388);
} else {
v = vec3(-0.424264, 0.0, -0.424264); n = vec3(0.707107, 0.0, 0.707107);
}
}
}
} else {
if (i <= 43) {
if (i <= 41) {
if (i <= 40) {
v = vec3(-0.662567, -0.282843, 0.274444); n = vec3(0.629718, -0.731723, -0.260837);
} else {
v = vec3(-0.662567, 0.282843, 0.274444); n = vec3(0.629719, 0.731723, -0.260837);
}
} else {
if (i <= 42) {
v = vec3(-0.92388, -0.4, 0.382683); n = vec3(-0.0441018, -0.99886, 0.0182676);
} else {
v = vec3(-0.92388, 0.4, 0.382683); n = vec3(-0.044102, 0.99886, 0.0182675);
}
}
} else {
if (i <= 45) {
if (i <= 44) {
v = vec3(-1.185192, -0.282843, 0.490923); n = vec3(-0.673911, -0.684049, 0.279143);
} else {
v = vec3(-1.185192, 0.282843, 0.490923); n = vec3(-0.673911, 0.684049, 0.279143);
}
} else {
if (i <= 46) {
v = vec3(-0.554328, 0.0, 0.22961); n = vec3(0.92388, 3.19387e-7, -0.382683);
} else {
v = vec3(-1.293431, 0.0, 0.535757); n = vec3(-0.923879, 1.52347e-7, 0.382684);
}
}
}
}
} else {
if (i <= 55) {
if (i <= 51) {
if (i <= 49) {
if (i <= 48) {
v = vec3(-0.507107, -0.282843, 0.507107); n = vec3(0.481965, -0.731724, -0.481965);
} else {
v = vec3(-0.707107, 0.4, 0.707107); n = vec3(-0.033754, 0.99886, 0.0337541);
}
} else {
if (i <= 50) {
v = vec3(-0.507107, 0.282843, 0.507107); n = vec3(0.481965, 0.731724, -0.481965);
} else {
v = vec3(-0.707107, -0.4, 0.707107); n = vec3(-0.0337541, -0.99886, 0.033754);
}
}
} else {
if (i <= 53) {
if (i <= 52) {
v = vec3(-0.907107, 0.282843, 0.907107); n = vec3(-0.51579, 0.684049, 0.515789);
} else {
v = vec3(-0.907107, -0.282843, 0.907107); n = vec3(-0.515789, -0.684049, 0.51579);
}
} else {
if (i <= 54) {
v = vec3(-0.989949, 0.0, 0.989949); n = vec3(-0.707107, 0.0, 0.707107);
} else {
v = vec3(-0.382683, -0.4, 0.92388); n = vec3(-0.0182675, -0.99886, 0.044102);
}
}
}
} else {
if (i <= 59) {
if (i <= 57) {
if (i <= 56) {
v = vec3(-0.490923, 0.282843, 1.185192); n = vec3(-0.279143, 0.684049, 0.673911);
} else {
v = vec3(-0.490923, -0.282843, 1.185192); n = vec3(-0.279143, -0.684049, 0.673911);
}
} else {
if (i <= 58) {
v = vec3(-0.535757, 0.0, 1.293431); n = vec3(-0.382684, -1.52347e-7, 0.923879);
} else {
v = vec3(-0.424264, 0.0, 0.424264); n = vec3(0.707107, 0.0, -0.707107);
}
}
} else {
if (i <= 61) {
if (i <= 60) {
v = vec3(-0.22961, 0.0, 0.554328); n = vec3(0.382683, -3.19387e-7, -0.92388);
} else {
v = vec3(-0.274444, 0.282843, 0.662567); n = vec3(0.260837, 0.731723, -0.629718);
}
} else {
if (i <= 62) {
v = vec3(-0.274444, -0.282843, 0.662567); n = vec3(0.260837, -0.731723, -0.629719);
} else {
v = vec3(0.0, 0.0, 0.6); n = vec3(0.0, 0.0, -1.0);
}
}
}
}
}
}
} else {
if (i <= 95) {
if (i <= 79) {
if (i <= 71) {
if (i <= 67) {
if (i <= 65) {
if (i <= 64) {
v = vec3(0.0, 0.282843, 0.717157); n = vec3(-1.64191e-8, 0.731723, -0.681602);
} else {
v = vec3(0.0, -0.282843, 0.717157); n = vec3(1.64191e-8, -0.731723, -0.681602);
}
} else {
if (i <= 66) {
v = vec3(-0.382683, 0.4, 0.92388); n = vec3(-0.0182676, 0.99886, 0.0441018);
} else {
v = vec3(0.0, 0.4, 1.0); n = vec3(1.37729e-7, 0.99886, 0.0477351);
}
}
} else {
if (i <= 69) {
if (i <= 68) {
v = vec3(0.0, -0.4, 1.0); n = vec3(-1.37729e-7, -0.99886, 0.0477351);
} else {
v = vec3(0.0, 0.282843, 1.282843); n = vec3(2.41347e-8, 0.684049, 0.729436);
}
} else {
if (i <= 70) {
v = vec3(0.0, -0.282843, 1.282843); n = vec3(-2.41347e-8, -0.684049, 0.729436);
} else {
v = vec3(0.0, 0.0, 1.4); n = vec3(0.0, 0.0, 1.0);
}
}
}
} else {
if (i <= 75) {
if (i <= 73) {
if (i <= 72) {
v = vec3(0.535757, 0.0, -1.293431); n = vec3(0.382684, -1.52347e-7, -0.923879);
} else {
v = vec3(0.490923, 0.282843, -1.185192); n = vec3(0.279143, 0.684049, -0.673911);
}
} else {
if (i <= 74) {
v = vec3(0.490923, -0.282843, -1.185192); n = vec3(0.279143, -0.684049, -0.673911);
} else {
v = vec3(0.382683, 0.4, -0.92388); n = vec3(0.0182676, 0.99886, -0.0441018);
}
}
} else {
if (i <= 77) {
if (i <= 76) {
v = vec3(0.382683, -0.4, -0.92388); n = vec3(0.0182675, -0.99886, -0.044102);
} else {
v = vec3(0.907107, -0.282843, -0.907107); n = vec3(0.515789, -0.684049, -0.51579);
}
} else {
if (i <= 78) {
v = vec3(0.707107, 0.4, -0.707107); n = vec3(0.033754, 0.99886, -0.0337541);
} else {
v = vec3(0.274444, 0.282843, -0.662567); n = vec3(-0.260837, 0.731723, 0.629718);
}
}
}
}
} else {
if (i <= 87) {
if (i <= 83) {
if (i <= 81) {
if (i <= 80) {
v = vec3(0.274444, -0.282843, -0.662567); n = vec3(-0.260837, -0.731723, 0.629719);
} else {
v = vec3(0.707107, -0.4, -0.707107); n = vec3(0.0337541, -0.99886, -0.033754);
}
} else {
if (i <= 82) {
v = vec3(0.507107, 0.282843, -0.507107); n = vec3(-0.481965, 0.731724, 0.481965);
} else {
v = vec3(0.22961, 0.0, -0.554328); n = vec3(-0.382683, -3.19387e-7, 0.92388);
}
}
} else {
if (i <= 85) {
if (i <= 84) {
v = vec3(0.507107, -0.282843, -0.507107); n = vec3(-0.481965, -0.731724, 0.481965);
} else {
v = vec3(0.424264, 0.0, -0.424264); n = vec3(-0.707107, 0.0, 0.707107);
}
} else {
if (i <= 86) {
v = vec3(0.662567, -0.282843, -0.274444); n = vec3(-0.629718, -0.731723, 0.260837);
} else {
v = vec3(0.554328, 0.0, -0.22961); n = vec3(-0.92388, 3.19387e-7, 0.382683);
}
}
}
} else {
if (i <= 91) {
if (i <= 89) {
if (i <= 88) {
v = vec3(0.662567, 0.282843, -0.274444); n = vec3(-0.629719, 0.731723, 0.260837);
} else {
v = vec3(0.6, 0.0, 0.0); n = vec3(-1.0, 0.0, 0.0);
}
} else {
if (i <= 90) {
v = vec3(0.717157, -0.282843, 0.0); n = vec3(-0.681602, -0.731723, -1.64191e-8);
} else {
v = vec3(0.989949, 0.0, -0.989949); n = vec3(0.707107, 0.0, -0.707107);
}
}
} else {
if (i <= 93) {
if (i <= 92) {
v = vec3(0.907107, 0.282843, -0.907107); n = vec3(0.51579, 0.684049, -0.515789);
} else {
v = vec3(1.293431, 0.0, -0.535757); n = vec3(0.923879, 1.52347e-7, -0.382684);
}
} else {
if (i <= 94) {
v = vec3(1.185192, 0.282843, -0.490923); n = vec3(0.673911, 0.684049, -0.279143);
} else {
v = vec3(1.185192, -0.282843, -0.490923); n = vec3(0.673911, -0.684049, -0.279143);
}
}
}
}
}
} else {
if (i <= 111) {
if (i <= 103) {
if (i <= 99) {
if (i <= 97) {
if (i <= 96) {
v = vec3(0.92388, 0.4, -0.382683); n = vec3(0.044102, 0.99886, -0.0182675);
} else {
v = vec3(0.92388, -0.4, -0.382683); n = vec3(0.0441018, -0.99886, -0.0182676);
}
} else {
if (i <= 98) {
v = vec3(1.282843, 0.282843, 0.0); n = vec3(0.729436, 0.684049, -2.41347e-8);
} else {
v = vec3(1.4, 0.0, 0.0); n = vec3(1.0, 0.0, 0.0);
}
}
} else {
if (i <= 101) {
if (i <= 100) {
v = vec3(1.0, 0.4, 0.0); n = vec3(0.0477351, 0.99886, -1.37729e-7);
} else {
v = vec3(1.282843, -0.282843, 0.0); n = vec3(0.729436, -0.684049, 2.41347e-8);
}
} else {
if (i <= 102) {
v = vec3(0.717157, 0.282843, 0.0); n = vec3(-0.681602, 0.731723, 1.64191e-8);
} else {
v = vec3(1.0, -0.4, 0.0); n = vec3(0.0477351, -0.99886, 1.37729e-7);
}
}
}
} else {
if (i <= 107) {
if (i <= 105) {
if (i <= 104) {
v = vec3(0.554328, 0.0, 0.22961); n = vec3(-0.92388, -3.19387e-7, -0.382683);
} else {
v = vec3(0.662567, -0.282843, 0.274444); n = vec3(-0.629719, -0.731723, -0.260837);
}
} else {
if (i <= 106) {
v = vec3(0.662567, 0.282843, 0.274444); n = vec3(-0.629718, 0.731723, -0.260837);
} else {
v = vec3(0.424264, 0.0, 0.424264); n = vec3(-0.707107, 0.0, -0.707107);
}
}
} else {
if (i <= 109) {
if (i <= 108) {
v = vec3(0.507107, -0.282843, 0.507107); n = vec3(-0.481965, -0.731724, -0.481965);
} else {
v = vec3(0.507107, 0.282843, 0.507107); n = vec3(-0.481965, 0.731724, -0.481965);
}
} else {
if (i <= 110) {
v = vec3(0.22961, 0.0, 0.554328); n = vec3(-0.382683, 3.19387e-7, -0.92388);
} else {
v = vec3(0.274444, -0.282843, 0.662567); n = vec3(-0.260837, -0.731723, -0.629718);
}
}
}
}
} else {
if (i <= 119) {
if (i <= 115) {
if (i <= 113) {
if (i <= 112) {
v = vec3(0.274444, 0.282843, 0.662567); n = vec3(-0.260837, 0.731723, -0.629719);
} else {
v = vec3(0.707107, 0.4, 0.707107); n = vec3(0.0337541, 0.99886, 0.033754);
}
} else {
if (i <= 114) {
v = vec3(0.382683, -0.4, 0.92388); n = vec3(0.0182676, -0.99886, 0.0441018);
} else {
v = vec3(0.707107, -0.4, 0.707107); n = vec3(0.033754, -0.99886, 0.0337541);
}
}
} else {
if (i <= 117) {
if (i <= 116) {
v = vec3(0.382683, 0.4, 0.92388); n = vec3(0.0182675, 0.99886, 0.044102);
} else {
v = vec3(0.490923, -0.282843, 1.185192); n = vec3(0.279143, -0.684049, 0.673911);
}
} else {
if (i <= 118) {
v = vec3(0.907107, 0.282843, 0.907107); n = vec3(0.515789, 0.684049, 0.51579);
} else {
v = vec3(0.490923, 0.282843, 1.185192); n = vec3(0.279143, 0.684049, 0.673911);
}
}
}
} else {
if (i <= 123) {
if (i <= 121) {
if (i <= 120) {
v = vec3(0.535757, 0.0, 1.293431); n = vec3(0.382684, 1.52347e-7, 0.923879);
} else {
v = vec3(0.92388, -0.4, 0.382683); n = vec3(0.044102, -0.99886, 0.0182675);
}
} else {
if (i <= 122) {
v = vec3(0.92388, 0.4, 0.382683); n = vec3(0.0441018, 0.99886, 0.0182676);
} else {
v = vec3(1.185192, -0.282843, 0.490923); n = vec3(0.673911, -0.684049, 0.279143);
}
}
} else {
if (i <= 125) {
if (i <= 124) {
v = vec3(1.185192, 0.282843, 0.490923); n = vec3(0.673911, 0.684049, 0.279143);
} else {
v = vec3(1.293431, 0.0, 0.535757); n = vec3(0.923879, -1.52347e-7, 0.382684);
}
} else {
if (i <= 126) {
v = vec3(0.907107, -0.282843, 0.907107); n = vec3(0.51579, -0.684049, 0.515789);
} else {
v = vec3(0.989949, 0.0, 0.989949); n = vec3(0.707107, 0.0, 0.707107);
}
}
}
}
}
}
}
}

// Malla 'torus-lowpoly.obj': 256 triángulos (índices de vértice), ordenados por cluster
void meshTriIdx_torus_lowpoly_obj(int i, out int a, out int b, out int c)
{
if (i <= 127) {
if (i <= 63) {
if (i <= 31) {
if (i <= 15) {
if (i <= 7) {
if (i <= 3) {
if (i <= 1) {
if (i <= 0) {
a = 0; b = 1; c = 2;
} else {
a = 3; b = 2; c = 4;
}
} else {
if (i <= 2) {
a = 3; b = 0; c = 2;
} else {
a = 0; b = 5; c = 1;
}
}
} else {
if (i <= 5) {
if (i <= 4) {
a = 6; b = 3; c = 4;
} else {
a = 5; b = 7; c = 8;
}
} else {
if (i <= 6) {
a = 9; b = 5; c = 0;
} else {
a = 10; b = 0; c = 3;
}
}
}
} else {
if (i <= 11) {
if (i <= 9) {
if (i <= 8) {
a = 11; b = 7; c = 5;
} else {
a = 10; b = 9; c = 0;
}
} else {
if (i <= 10) {
a = 12; b = 3; c = 6;
} else {
a = 9; b = 11; c = 5;
}
}
} else {
if (i <= 13) {
if (i <= 12) {
a = 12; b = 10; c = 3;
} else {
a = 13; b = 14; c = 7;
}
} else {
if (i <= 14) {
a = 11; b = 13; c = 7;
} else {
a = 15; b = 6; c = 16;
}
}
}
}
} else {
if (i <= 23) {
if (i <= 19) {
if (i <= 17) {
if (i <= 16) {
a = 15; b = 12; c = 6;
} else {
a = 13; b = 17; c = 14;
}
} else {
if (i <= 18) {
a = 18; b = 11; c = 9;
} else {
a = 19; b = 9; c = 10;
}
}
} else {
if (i <= 21) {
if (i <= 20) {
a = 20; b = 13; c = 11;
} else {
a = 21; b = 10; c = 12;
}
} else {
if (i <= 22) {
a = 22; b = 17; c = 13;
} else {
a = 23; b = 12; c = 15;
}
}
}
} else {
if (i <= 27) {
if (i <= 25) {
if (i <= 24) {
a = 19; b = 18; c = 9;
} else {
a = 24; b = 25; c = 17;
}
} else {
if (i <= 26) {
a = 18; b = 20; c = 11;
} else {
a = 21; b = 19; c = 10;
}
}
} else {
if (i <= 29) {
if (i <= 28) {
a = 20; b = 22; c = 13;
} else {
a = 23; b = 21; c = 12;
}
} else {
if (i <= 30) {
a = 22; b = 24; c = 17;
} else {
a = 26; b = 23; c = 15;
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
a = 2; b = 27; c = 28;
} else {
a = 4; b = 2; c = 28;
}
} else {
if (i <= 34) {
a = 4; b = 28; c = 29;
} else {
a = 2; b = 1; c = 27;
}
}
} else {
if (i <= 37) {
if (i <= 36) {
a = 1; b = 30; c = 27;
} else {
a = 31; b = 4; c = 29;
}
} else {
if (i <= 38) {
a = 31; b = 29; c = 32;
} else {
a = 1; b = 8; c = 30;
}
}
}
} else {
if (i <= 43) {
if (i <= 41) {
if (i <= 40) {
a = 5; b = 8; c = 1;
} else {
a = 6; b = 4; c = 31;
}
} else {
if (i <= 42) {
a = 8; b = 33; c = 30;
} else {
a = 34; b = 31; c = 32;
}
}
} else {
if (i <= 45) {
if (i <= 44) {
a = 34; b = 32; c = 35;
} else {
a = 8; b = 36; c = 33;
}
} else {
if (i <= 46) {
a = 7; b = 36; c = 8;
} else {
a = 16; b = 6; c = 31;
}
}
}
}
} else {
if (i <= 55) {
if (i <= 51) {
if (i <= 49) {
if (i <= 48) {
a = 16; b = 31; c = 34;
} else {
a = 36; b = 37; c = 33;
}
} else {
if (i <= 50) {
a = 38; b = 34; c = 35;
} else {
a = 7; b = 14; c = 36;
}
}
} else {
if (i <= 53) {
if (i <= 52) {
a = 38; b = 35; c = 37;
} else {
a = 36; b = 38; c = 37;
}
} else {
if (i <= 54) {
a = 14; b = 38; c = 36;
} else {
a = 39; b = 34; c = 38;
}
}
}
} else {
if (i <= 59) {
if (i <= 57) {
if (i <= 56) {
a = 39; b = 16; c = 34;
} else {
a = 14; b = 39; c = 38;
}
} else {
if (i <= 58) {
a = 17; b = 39; c = 14;
} else {
a = 25; b = 16; c = 39;
}
}
} else {
if (i <= 61) {
if (i <= 60) {
a = 25; b = 15; c = 16;
} else {
a = 17; b = 25; c = 39;
}
} else {
if (i <= 62) {
a = 26; b = 15; c = 25;
} else {
a = 24; b = 26; c = 25;
}
}
}
}
}
}
} else {
if (i <= 95) {
if (i <= 79) {
if (i <= 71) {
if (i <= 67) {
if (i <= 65) {
if (i <= 64) {
a = 40; b = 21; c = 23;
} else {
a = 41; b = 26; c = 24;
}
} else {
if (i <= 66) {
a = 42; b = 19; c = 21;
} else {
a = 43; b = 24; c = 22;
}
}
} else {
if (i <= 69) {
if (i <= 68) {
a = 44; b = 18; c = 19;
} else {
a = 45; b = 22; c = 20;
}
} else {
if (i <= 70) {
a = 46; b = 40; c = 23;
} else {
a = 47; b = 20; c = 18;
}
}
}
} else {
if (i <= 75) {
if (i <= 73) {
if (i <= 72) {
a = 40; b = 42; c = 21;
} else {
a = 43; b = 41; c = 24;
}
} else {
if (i <= 74) {
a = 42; b = 44; c = 19;
} else {
a = 45; b = 43; c = 22;
}
}
} else {
if (i <= 77) {
if (i <= 76) {
a = 44; b = 47; c = 18;
} else {
a = 47; b = 45; c = 20;
}
} else {
if (i <= 78) {
a = 48; b = 42; c = 40;
} else {
a = 49; b = 41; c = 43;
}
}
}
}
} else {
if (i <= 87) {
if (i <= 83) {
if (i <= 81) {
if (i <= 80) {
a = 49; b = 50; c = 41;
} else {
a = 51; b = 44; c = 42;
}
} else {
if (i <= 82) {
a = 48; b = 51; c = 42;
} else {
a = 52; b = 43; c = 45;
}
}
} else {
if (i <= 85) {
if (i <= 84) {
a = 53; b = 47; c = 44;
} else {
a = 52; b = 49; c = 43;
}
} else {
if (i <= 86) {
a = 54; b = 45; c = 47;
} else {
a = 51; b = 53; c = 44;
}
}
}
} else {
if (i <= 91) {
if (i <= 89) {
if (i <= 88) {
a = 54; b = 52; c = 45;
} else {
a = 53; b = 54; c = 47;
}
} else {
if (i <= 90) {
a = 55; b = 53; c = 51;
} else {
a = 56; b = 49; c = 52;
}
}
} else {
if (i <= 93) {
if (i <= 92) {
a = 57; b = 54; c = 53;
} else {
a = 58; b = 52; c = 54;
}
} else {
if (i <= 94) {
a = 58; b = 56; c = 52;
} else {
a = 57; b = 58; c = 54;
}
}
}
}
}
} else {
if (i <= 111) {
if (i <= 103) {
if (i <= 99) {
if (i <= 97) {
if (i <= 96) {
a = 46; b = 23; c = 26;
} else {
a = 41; b = 46; c = 26;
}
} else {
if (i <= 98) {
a = 59; b = 40; c = 46;
} else {
a = 50; b = 46; c = 41;
}
}
} else {
if (i <= 101) {
if (i <= 100) {
a = 50; b = 59; c = 46;
} else {
a = 59; b = 48; c = 40;
}
} else {
if (i <= 102) {
a = 60; b = 48; c = 59;
} else {
a = 61; b = 59; c = 50;
}
}
}
} else {
if (i <= 107) {
if (i <= 105) {
if (i <= 104) {
a = 61; b = 60; c = 59;
} else {
a = 60; b = 62; c = 48;
}
} else {
if (i <= 106) {
a = 63; b = 62; c = 60;
} else {
a = 64; b = 63; c = 60;
}
}
} else {
if (i <= 109) {
if (i <= 108) {
a = 62; b = 51; c = 48;
} else {
a = 64; b = 60; c = 61;
}
} else {
if (i <= 110) {
a = 63; b = 65; c = 62;
} else {
a = 66; b = 61; c = 50;
}
}
}
}
} else {
if (i <= 119) {
if (i <= 115) {
if (i <= 113) {
if (i <= 112) {
a = 66; b = 50; c = 49;
} else {
a = 62; b = 55; c = 51;
}
} else {
if (i <= 114) {
a = 65; b = 55; c = 62;
} else {
a = 67; b = 64; c = 61;
}
}
} else {
if (i <= 117) {
if (i <= 116) {
a = 67; b = 61; c = 66;
} else {
a = 65; b = 68; c = 55;
}
} else {
if (i <= 118) {
a = 56; b = 66; c = 49;
} else {
a = 55; b = 57; c = 53;
}
}
}
} else {
if (i <= 123) {
if (i <= 121) {
if (i <= 120) {
a = 68; b = 57; c = 55;
} else {
a = 69; b = 67; c = 66;
}
} else {
if (i <= 122) {
a = 69; b = 66; c = 56;
} else {
a = 68; b = 70; c = 57;
}
}
} else {
if (i <= 125) {
if (i <= 124) {
a = 70; b = 58; c = 57;
} else {
a = 71; b = 69; c = 56;
}
} else {
if (i <= 126) {
a = 71; b = 56; c = 58;
} else {
a = 70; b = 71; c = 58;
}
}
}
}
}
}
}
} else {
if (i <= 191) {
if (i <= 159) {
if (i <= 143) {
if (i <= 135) {
if (i <= 131) {
if (i <= 129) {
if (i <= 128) {
a = 29; b = 28; c = 72;
} else {
a = 28; b = 73; c = 72;
}
} else {
if (i <= 130) {
a = 28; b = 27; c = 73;
} else {
a = 29; b = 72; c = 74;
}
}
} else {
if (i <= 133) {
if (i <= 132) {
a = 32; b = 29; c = 74;
} else {
a = 27; b = 75; c = 73;
}
} else {
if (i <= 134) {
a = 27; b = 30; c = 75;
} else {
a = 32; b = 74; c = 76;
}
}
}
} else {
if (i <= 139) {
if (i <= 137) {
if (i <= 136) {
a = 76; b = 74; c = 77;
} else {
a = 73; b = 75; c = 78;
}
} else {
if (i <= 138) {
a = 35; b = 32; c = 76;
} else {
a = 30; b = 79; c = 75;
}
}
} else {
if (i <= 141) {
if (i <= 140) {
a = 30; b = 33; c = 79;
} else {
a = 35; b = 76; c = 80;
}
} else {
if (i <= 142) {
a = 80; b = 76; c = 81;
} else {
a = 75; b = 82; c = 78;
}
}
}
}
} else {
if (i <= 151) {
if (i <= 147) {
if (i <= 145) {
if (i <= 144) {
a = 75; b = 79; c = 82;
} else {
a = 37; b = 35; c = 80;
}
} else {
if (i <= 146) {
a = 33; b = 83; c = 79;
} else {
a = 80; b = 81; c = 84;
}
}
} else {
if (i <= 149) {
if (i <= 148) {
a = 33; b = 37; c = 83;
} else {
a = 37; b = 80; c = 83;
}
} else {
if (i <= 150) {
a = 83; b = 80; c = 84;
} else {
a = 79; b = 83; c = 85;
}
}
}
} else {
if (i <= 155) {
if (i <= 153) {
if (i <= 152) {
a = 79; b = 85; c = 82;
} else {
a = 83; b = 84; c = 85;
}
} else {
if (i <= 154) {
a = 85; b = 84; c = 86;
} else {
a = 82; b = 85; c = 87;
}
}
} else {
if (i <= 157) {
if (i <= 156) {
a = 82; b = 87; c = 88;
} else {
a = 85; b = 86; c = 87;
}
} else {
if (i <= 158) {
a = 88; b = 87; c = 89;
} else {
a = 87; b = 90; c = 89;
}
}
}
}
}
} else {
if (i <= 175) {
if (i <= 167) {
if (i <= 163) {
if (i <= 161) {
if (i <= 160) {
a = 74; b = 72; c = 91;
} else {
a = 72; b = 73; c = 92;
}
} else {
if (i <= 162) {
a = 72; b = 92; c = 91;
} else {
a = 74; b = 91; c = 77;
}
}
} else {
if (i <= 165) {
if (i <= 164) {
a = 73; b = 78; c = 92;
} else {
a = 76; b = 77; c = 81;
}
} else {
if (i <= 166) {
a = 77; b = 91; c = 93;
} else {
a = 91; b = 92; c = 94;
}
}
}
} else {
if (i <= 171) {
if (i <= 169) {
if (i <= 168) {
a = 81; b = 77; c = 95;
} else {
a = 91; b = 94; c = 93;
}
} else {
if (i <= 170) {
a = 92; b = 78; c = 96;
} else {
a = 77; b = 93; c = 95;
}
}
} else {
if (i <= 173) {
if (i <= 172) {
a = 92; b = 96; c = 94;
} else {
a = 84; b = 81; c = 97;
}
} else {
if (i <= 174) {
a = 81; b = 95; c = 97;
} else {
a = 78; b = 82; c = 88;
}
}
}
}
} else {
if (i <= 183) {
if (i <= 179) {
if (i <= 177) {
if (i <= 176) {
a = 78; b = 88; c = 96;
} else {
a = 84; b = 97; c = 86;
}
} else {
if (i <= 178) {
a = 93; b = 94; c = 98;
} else {
a = 95; b = 93; c = 99;
}
}
} else {
if (i <= 181) {
if (i <= 180) {
a = 94; b = 96; c = 100;
} else {
a = 97; b = 95; c = 101;
}
} else {
if (i <= 182) {
a = 96; b = 88; c = 102;
} else {
a = 86; b = 97; c = 103;
}
}
}
} else {
if (i <= 187) {
if (i <= 185) {
if (i <= 184) {
a = 93; b = 98; c = 99;
} else {
a = 87; b = 86; c = 90;
}
} else {
if (i <= 186) {
a = 94; b = 100; c = 98;
} else {
a = 95; b = 99; c = 101;
}
}
} else {
if (i <= 189) {
if (i <= 188) {
a = 96; b = 102; c = 100;
} else {
a = 97; b = 101; c = 103;
}
} else {
if (i <= 190) {
a = 88; b = 89; c = 102;
} else {
a = 86; b = 103; c = 90;
}
}
}
}
}
}
} else {
if (i <= 223) {
if (i <= 207) {
if (i <= 199) {
if (i <= 195) {
if (i <= 193) {
if (i <= 192) {
a = 102; b = 89; c = 104;
} else {
a = 89; b = 105; c = 104;
}
} else {
if (i <= 194) {
a = 106; b = 104; c = 107;
} else {
a = 104; b = 105; c = 108;
}
}
} else {
if (i <= 197) {
if (i <= 196) {
a = 104; b = 108; c = 107;
} else {
a = 106; b = 107; c = 109;
}
} else {
if (i <= 198) {
a = 109; b = 107; c = 110;
} else {
a = 107; b = 108; c = 111;
}
}
}
} else {
if (i <= 203) {
if (i <= 201) {
if (i <= 200) {
a = 107; b = 111; c = 110;
} else {
a = 109; b = 110; c = 112;
}
} else {
if (i <= 202) {
a = 112; b = 110; c = 63;
} else {
a = 110; b = 65; c = 63;
}
}
} else {
if (i <= 205) {
if (i <= 204) {
a = 113; b = 109; c = 112;
} else {
a = 110; b = 111; c = 65;
}
} else {
if (i <= 206) {
a = 112; b = 63; c = 64;
} else {
a = 108; b = 114; c = 111;
}
}
}
}
} else {
if (i <= 215) {
if (i <= 211) {
if (i <= 209) {
if (i <= 208) {
a = 108; b = 115; c = 114;
} else {
a = 113; b = 112; c = 116;
}
} else {
if (i <= 210) {
a = 116; b = 112; c = 64;
} else {
a = 111; b = 68; c = 65;
}
}
} else {
if (i <= 213) {
if (i <= 212) {
a = 111; b = 114; c = 68;
} else {
a = 116; b = 64; c = 67;
}
} else {
if (i <= 214) {
a = 115; b = 117; c = 114;
} else {
a = 118; b = 116; c = 119;
}
}
}
} else {
if (i <= 219) {
if (i <= 217) {
if (i <= 216) {
a = 119; b = 116; c = 67;
} else {
a = 114; b = 70; c = 68;
}
} else {
if (i <= 218) {
a = 114; b = 117; c = 70;
} else {
a = 119; b = 67; c = 69;
}
}
} else {
if (i <= 221) {
if (i <= 220) {
a = 120; b = 119; c = 69;
} else {
a = 117; b = 71; c = 70;
}
} else {
if (i <= 222) {
a = 117; b = 120; c = 71;
} else {
a = 120; b = 69; c = 71;
}
}
}
}
}
} else {
if (i <= 239) {
if (i <= 231) {
if (i <= 227) {
if (i <= 225) {
if (i <= 224) {
a = 89; b = 90; c = 105;
} else {
a = 100; b = 102; c = 106;
}
} else {
if (i <= 226) {
a = 90; b = 103; c = 121;
} else {
a = 98; b = 100; c = 122;
}
}
} else {
if (i <= 229) {
if (i <= 228) {
a = 103; b = 101; c = 123;
} else {
a = 99; b = 98; c = 124;
}
} else {
if (i <= 230) {
a = 102; b = 104; c = 106;
} else {
a = 101; b = 99; c = 125;
}
}
}
} else {
if (i <= 235) {
if (i <= 233) {
if (i <= 232) {
a = 90; b = 121; c = 105;
} else {
a = 100; b = 106; c = 122;
}
} else {
if (i <= 234) {
a = 103; b = 123; c = 121;
} else {
a = 98; b = 122; c = 124;
}
}
} else {
if (i <= 237) {
if (i <= 236) {
a = 101; b = 125; c = 123;
} else {
a = 99; b = 124; c = 125;
}
} else {
if (i <= 238) {
a = 122; b = 106; c = 109;
} else {
a = 105; b = 121; c = 115;
}
}
}
}
} else {
if (i <= 247) {
if (i <= 243) {
if (i <= 241) {
if (i <= 240) {
a = 105; b = 115; c = 108;
} else {
a = 124; b = 122; c = 113;
}
} else {
if (i <= 242) {
a = 122; b = 109; c = 113;
} else {
a = 121; b = 123; c = 126;
}
}
} else {
if (i <= 245) {
if (i <= 244) {
a = 125; b = 124; c = 118;
} else {
a = 121; b = 126; c = 115;
}
} else {
if (i <= 246) {
a = 123; b = 125; c = 127;
} else {
a = 124; b = 113; c = 118;
}
}
}
} else {
if (i <= 251) {
if (i <= 249) {
if (i <= 248) {
a = 123; b = 127; c = 126;
} else {
a = 125; b = 118; c = 127;
}
} else {
if (i <= 250) {
a = 118; b = 113; c = 116;
} else {
a = 115; b = 126; c = 117;
}
}
} else {
if (i <= 253) {
if (i <= 252) {
a = 127; b = 118; c = 119;
} else {
a = 126; b = 127; c = 120;
}
} else {
if (i <= 254) {
a = 126; b = 120; c = 117;
} else {
a = 127; b = 119; c = 120;
}
}
}
}
}
}
}
}
}

// Malla 'torus-lowpoly.obj': 16 clusters (caja, primer triángulo, cantidad)
void meshClus_torus_lowpoly_obj(int i, out vec3 mn, out vec3 mx, out int s, out int n)
{
if (i <= 7) {
if (i <= 3) {
if (i <= 1) {
if (i <= 0) {
mn = vec3(-1.293431, -0.4, -1.293431); mx = vec3(-0.382683, 0.4, -0.274444); s = 0; n = 16;
} else {
mn = vec3(-1.4, -0.4, -0.707107); mx = vec3(-0.507107, 0.4, 0.0); s = 16; n = 16;
}
} else {
if (i <= 2) {
mn = vec3(-0.907107, -0.4, -1.4); mx = vec3(0.0, 0.4, -0.507107); s = 32; n = 16;
} else {
mn = vec3(-0.717157, -0.4, -0.92388); mx = vec3(0.0, 0.4, 0.0); s = 48; n = 16;
}
}
} else {
if (i <= 5) {
if (i <= 4) {
mn = vec3(-1.4, -0.4, 0.0); mx = vec3(-0.507107, 0.4, 0.707107); s = 64; n = 16;
} else {
mn = vec3(-1.293431, -0.4, 0.274444); mx = vec3(-0.382683, 0.4, 1.293431); s = 80; n = 16;
}
} else {
if (i <= 6) {
mn = vec3(-0.717157, -0.4, 0.0); mx = vec3(0.0, 0.4, 0.92388); s = 96; n = 16;
} else {
mn = vec3(-0.907107, -0.4, 0.507107); mx = vec3(0.0, 0.4, 1.4); s = 112; n = 16;
}
}
}
} else {
if (i <= 11) {
if (i <= 9) {
if (i <= 8) {
mn = vec3(0.0, -0.4, -1.4); mx = vec3(0.907107, 0.4, -0.507107); s = 128; n = 16;
} else {
mn = vec3(0.0, -0.4, -0.92388); mx = vec3(0.717157, 0.4, 0.0); s = 144; n = 16;
}
} else {
if (i <= 10) {
mn = vec3(0.382683, -0.4, -1.293431); mx = vec3(1.293431, 0.4, -0.274444); s = 160; n = 16;
} else {
mn = vec3(0.507107, -0.4, -0.707107); mx = vec3(1.4, 0.4, 0.0); s = 176; n = 16;
}
}
} else {
if (i <= 13) {
if (i <= 12) {
mn = vec3(0.0, -0.4, 0.0); mx = vec3(0.717157, 0.4, 0.92388); s = 192; n = 16;
} else {
mn = vec3(0.0, -0.4, 0.507107); mx = vec3(0.907107, 0.4, 1.4); s = 208; n = 16;
}
} else {
if (i <= 14) {
mn = vec3(0.507107, -0.4, 0.0); mx = vec3(1.4, 0.4, 0.707107); s = 224; n = 16;
} else {
mn = vec3(0.382683, -0.4, 0.274444); mx = vec3(1.293431, 0.4, 1.293431); s = 240; n = 16;
}
}
}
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
return 2;
}
} else {
if (i <= 2) {
return 8;
} else {
return 10;
}
}
} else {
if (i <= 5) {
if (i <= 4) {
return 0;
} else {
return 2;
}
} else {
if (i <= 6) {
return 8;
} else {
return 10;
}
}
}
} else {
if (i <= 11) {
if (i <= 9) {
if (i <= 8) {
return 0;
} else {
return 2;
}
} else {
if (i <= 10) {
return 8;
} else {
return 10;
}
}
} else {
if (i <= 13) {
if (i <= 12) {
return 0;
} else {
return 2;
}
} else {
if (i <= 14) {
return 8;
} else {
return 10;
}
}
}
}
} else {
if (i <= 23) {
if (i <= 19) {
if (i <= 17) {
if (i <= 16) {
return 1;
} else {
return 3;
}
} else {
if (i <= 18) {
return 9;
} else {
return 11;
}
}
} else {
if (i <= 21) {
if (i <= 20) {
return 1;
} else {
return 3;
}
} else {
if (i <= 22) {
return 9;
} else {
return 11;
}
}
}
} else {
if (i <= 27) {
if (i <= 25) {
if (i <= 24) {
return 1;
} else {
return 3;
}
} else {
if (i <= 26) {
return 9;
} else {
return 11;
}
}
} else {
if (i <= 29) {
if (i <= 28) {
return 1;
} else {
return 3;
}
} else {
if (i <= 30) {
return 9;
} else {
return 11;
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
return 4;
} else {
return 6;
}
} else {
if (i <= 34) {
return 12;
} else {
return 14;
}
}
} else {
if (i <= 37) {
if (i <= 36) {
return 4;
} else {
return 6;
}
} else {
if (i <= 38) {
return 12;
} else {
return 14;
}
}
}
} else {
if (i <= 43) {
if (i <= 41) {
if (i <= 40) {
return 4;
} else {
return 6;
}
} else {
if (i <= 42) {
return 12;
} else {
return 14;
}
}
} else {
if (i <= 45) {
if (i <= 44) {
return 4;
} else {
return 6;
}
} else {
if (i <= 46) {
return 12;
} else {
return 14;
}
}
}
}
} else {
if (i <= 55) {
if (i <= 51) {
if (i <= 49) {
if (i <= 48) {
return 5;
} else {
return 7;
}
} else {
if (i <= 50) {
return 13;
} else {
return 15;
}
}
} else {
if (i <= 53) {
if (i <= 52) {
return 5;
} else {
return 7;
}
} else {
if (i <= 54) {
return 13;
} else {
return 15;
}
}
}
} else {
if (i <= 59) {
if (i <= 57) {
if (i <= 56) {
return 5;
} else {
return 7;
}
} else {
if (i <= 58) {
return 13;
} else {
return 15;
}
}
} else {
if (i <= 61) {
if (i <= 60) {
return 5;
} else {
return 7;
}
} else {
if (i <= 62) {
return 13;
} else {
return 15;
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
    // Malla 'torus-lowpoly.obj': 256 triángulos exactos en 16 clusters (sin textura)
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
    if (meshNrmMode == 1) { meshN_torus_lowpoly_obj = vec3(0.0); meshD0_torus_lowpoly_obj = 1e20; }
    vec3 bq = abs(p) - vec3(1.400000, 0.4000000, 1.400000);
    float bd = length(max(bq, 0.0));
    if (bd > 0.28) return bd;

    // Normal suave (tetraedro de normal()): plano congelado, sin buscar
    if (meshNrmMode == 2) return meshD0_torus_lowpoly_obj + dot(p - meshP0_torus_lowpoly_obj, meshN_torus_lowpoly_obj);
    vec3 mn, mx;
    int cs, cn;
    float best = 1e20;
    float bestS = 0.0;
    vec3 a, b, cc, na, nb, nc, v, n;
    vec3 ba, bb, bc, bcp, bna, bnb, bnc; // el triángulo más cercano (normal suave / color)
    int ia, ib, ic;
    int n3 = 3 + int(min(time, 0.0));
    int nIt = 272 + int(min(time, 0.0));
    // Arrancar por el cluster del triángulo más cercano a la celda de p (tabla 4³) y seguir en
    // forma cíclica: la primera distancia ya es chica y casi todos los demás clusters se podan
    vec3 g = clamp(floor((p - vec3(-1.4, -0.4, -1.4)) * vec3(1.4285715, 5.0, 1.4285715)), 0.0, 3.0);
    int c = meshStart_torus_lowpoly_obj(int(g.x + 4.0 * (g.y + 4.0 * g.z)));  // próximo cluster
    int done = 0;  // clusters ya vistos
    int t = 0;     // próximo triángulo
    int tEnd = 0;  // fin del cluster actual
    // Cada vuelta: la cabecera de un cluster (si se terminó el actual) o un triángulo
    for (int it = 0; it < 272; it++)
    {
        if (it >= nIt) break;
        if (t >= tEnd)
        {
            if (done >= 16) break;
            meshClus_torus_lowpoly_obj(c, mn, mx, cs, cn);
            done++;
            c++;
            if (c >= 16) c = 0;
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
        if (d2 < best - tol) { best = d2; bestS = s; ba = a; bb = b; bc = cc; bcp = cp; bna = na; bnb = nb; bnc = nc; }
        else if (d2 <= best + tol) { if (abs(s) > abs(bestS)) bestS = s; best = min(best, d2); }
    }
    float dist = (bestS >= 0.0 ? 1.0 : -1.0) * sqrt(best);
    if (meshNrmMode == 1)
    {
        meshP0_torus_lowpoly_obj = p;
        meshD0_torus_lowpoly_obj = dist;
        meshN_torus_lowpoly_obj = meshNrmBlend(p, bcp, dist, meshSmoothN(bcp, ba, bb, bc, bna, bnb, bnc, -2.0));
    }
    return dist;
}

// FUNCION DE ESTIMACION DE DISTANCIA
float de(vec3 p) 
{
    // --- [SDF #1: torus_lowpoly_obj (Mesh SDF (triángulos exactos en clusters))] ---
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
// Un solo bucle avanza por el rayo y, al tocar la superficie, toma las 5 muestras de la normal
// (tetraedro, más la vuelta 0 en el punto, que anota las mallas suaves o con color).
// Así de() aparece UNA sola vez en todo el shader: en Windows (D3D11) cada lugar que llama a de()
// copia la escena entera, y con dos lugares (raymarching + normal) la compilación crecía ~5 veces.
// Mismas cuentas y mismo orden que el raymarching y la normal por separado: el resultado es idéntico.
vec3 march(vec3 from, vec3 dir)
{
    float d = 0.0, td = 0.0;
    vec3 p = from, n = vec3(0.0), col = vec3(0.0);
    vec3 hitcol = vec3(0.0); // objcol en el punto tocado
    int k = -1; // -1: avanzando por el rayo; 0..4: muestra k de la normal
    for (int i = 0; i < maxsteps + 5; i++)
    {
        if (k < 0 && i >= maxsteps) break; // se acabaron los pasos sin tocar nada
        vec3 e = (k <= 0) ? vec3(0.0) : (k == 1) ? vec3(1.0, -1.0, -1.0) : (k == 2) ? vec3(-1.0, -1.0, 1.0) : (k == 3) ? vec3(-1.0, 1.0, -1.0) : vec3(1.0, 1.0, 1.0);
        meshNrmMode = k < 0 ? 0 : (k == 0 ? 1 : 2); // 1 = anotar, 2 = plano congelado
        d = de(k < 0 ? p : p + e * det);
        if (k >= 0)
        {
            n += e * d;
            k++;
            if (k >= 5) break;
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
    meshNrmMode = 0;

    if (k >= 5)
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