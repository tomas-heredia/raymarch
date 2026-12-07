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

// Malla 'chef_hat.obj': 92 vértices (posición + pseudo-normal), espacio local (origen = centro del bounding box)
// Tabla de datos: búsqueda binaria por i (GLSL ES 1.00 no tiene arrays con valores iniciales)
void meshVert_chef_hat_obj(int i, out vec3 v, out vec3 n)
{
if (i <= 45) {
if (i <= 22) {
if (i <= 11) {
if (i <= 5) {
if (i <= 2) {
if (i <= 1) {
if (i <= 0) {
v = vec3(-0.34441647, -0.560441, -0.11190753); n = vec3(0.0, -1.0, 0.0);
} else {
v = vec3(-0.21286047, -0.560441, -0.29297853); n = vec3(0.0, -1.0, 0.0);
}
} else {
v = vec3(5.364418e-7, -0.560441, 4.7683716e-7); n = vec3(0.0, -1.0, 0.0);
}
} else {
if (i <= 4) {
if (i <= 3) {
v = vec3(5.364418e-7, -0.560441, -0.36214054); n = vec3(0.0, -1.0, 0.0);
} else {
v = vec3(0.21286154, -0.560441, -0.29297853); n = vec3(0.0, -1.0, 0.0);
}
} else {
v = vec3(0.34441754, -0.560441, -0.11190753); n = vec3(0.0, -1.0, 0.0);
}
}
} else {
if (i <= 8) {
if (i <= 7) {
if (i <= 6) {
v = vec3(0.34441754, -0.560441, 0.11190848); n = vec3(0.0, -1.0, 0.0);
} else {
v = vec3(0.8957415, -0.560441, -0.11190753); n = vec3(-0.721705, -0.689867, 0.056798);
}
} else {
v = vec3(0.86875755, -0.560441, 0.28227648); n = vec3(-0.70298, -0.673534, -0.228411);
}
} else {
if (i <= 10) {
if (i <= 9) {
v = vec3(0.79044855, -0.560441, 0.4359685); n = vec3(-0.617259, -0.689866, -0.378255);
} else {
v = vec3(0.8957415, -0.560441, 0.11190848); n = vec3(-0.721705, -0.689866, -0.0568001);
}
} else {
v = vec3(0.86875755, -1.109995, 0.28227648); n = vec3(-0.635402, -0.74407, -0.206454);
}
}
}
} else {
if (i <= 17) {
if (i <= 14) {
if (i <= 13) {
if (i <= 12) {
v = vec3(0.79044855, -1.109995, 0.4359685); n = vec3(-0.587075, -0.725201, -0.359758);
} else {
v = vec3(0.79044855, -1.060298, 0.4359685); n = vec3(-0.852641, 0.0, -0.522497);
}
} else {
v = vec3(0.86875755, -1.060298, 0.28227648); n = vec3(-0.951057, 0.0, -0.309015);
}
} else {
if (i <= 16) {
if (i <= 15) {
v = vec3(0.79044855, -0.609975, 0.4359685); n = vec3(-0.852641, 0.0, -0.522497);
} else {
v = vec3(0.86875755, -0.609975, 0.28227648); n = vec3(-0.951057, 0.0, -0.309015);
}
} else {
v = vec3(0.95105755, -1.109995, 0.30901748); n = vec3(0.0, -1.0, 0.0);
}
}
} else {
if (i <= 20) {
if (i <= 19) {
if (i <= 18) {
v = vec3(0.8604555, -1.109995, 0.48683247); n = vec3(0.0, -1.0, 0.0);
} else {
v = vec3(0.8957415, -1.109995, 0.11190848); n = vec3(-0.686415, -0.725201, -0.0540227);
}
} else {
v = vec3(0.8957415, -1.060298, 0.11190848); n = vec3(-0.996917, 0.0, -0.0784601);
}
} else {
if (i <= 21) {
v = vec3(0.8957415, -0.609975, 0.11190848); n = vec3(-0.996917, 0.0, -0.0784601);
} else {
v = vec3(0.8957415, -1.109995, -0.11190753); n = vec3(-0.686416, -0.7252, 0.0540208);
}
}
}
}
} else {
if (i <= 34) {
if (i <= 28) {
if (i <= 25) {
if (i <= 24) {
if (i <= 23) {
v = vec3(0.8957415, -1.060298, -0.11190753); n = vec3(-0.996917, 0.0, 0.0784572);
} else {
v = vec3(0.8957415, -0.609975, -0.11190753); n = vec3(-0.996917, 0.0, 0.0784572);
}
} else {
v = vec3(0.95105755, -0.376623, 0.30901748); n = vec3(0.6354, 0.744072, 0.206455);
}
} else {
if (i <= 27) {
if (i <= 26) {
v = vec3(0.8604555, -0.376623, 0.48683247); n = vec3(0.587075, 0.7252, 0.359761);
} else {
v = vec3(0.8789535, -0.376623, 0.5002715); n = vec3(0.617257, 0.689866, 0.378256);
}
} else {
v = vec3(0.9728025, -1.109995, 0.31608248); n = vec3(0.70298, -0.673533, 0.228412);
}
}
} else {
if (i <= 31) {
if (i <= 30) {
if (i <= 29) {
v = vec3(0.8789535, -1.109995, 0.5002715); n = vec3(0.617257, -0.689866, 0.378256);
} else {
v = vec3(0.9728025, -1.0816, 0.31608248); n = vec3(0.951056, 0.0, 0.309017);
}
} else {
v = vec3(0.8789535, -1.0816, 0.5002715); n = vec3(0.85264, 0.0, 0.522499);
}
} else {
if (i <= 33) {
if (i <= 32) {
v = vec3(0.98227656, -1.109995, 0.11190848); n = vec3(0.0, -1.0, 0.0);
} else {
v = vec3(0.98227656, -1.109995, -0.11190753); n = vec3(0.0, -1.0, 0.0);
}
} else {
v = vec3(1.0051405, -1.109995, 0.11190848); n = vec3(0.721705, -0.689866, 0.0567995);
}
}
}
} else {
if (i <= 40) {
if (i <= 37) {
if (i <= 36) {
if (i <= 35) {
v = vec3(1.0051405, -1.109995, -0.11190753); n = vec3(0.721705, -0.689866, -0.0567992);
} else {
v = vec3(1.0051405, -1.0816, 0.11190848); n = vec3(0.996917, 0.0, 0.0784592);
}
} else {
v = vec3(1.0051405, -1.0816, -0.11190753); n = vec3(0.996917, 0.0, -0.0784588);
}
} else {
if (i <= 39) {
if (i <= 38) {
v = vec3(0.9728025, -0.514464, 0.31608248); n = vec3(0.951056, 0.0, 0.309017);
} else {
v = vec3(1.0051405, -0.514464, 0.11190848); n = vec3(0.996917, 0.0, 0.0784592);
}
} else {
v = vec3(1.0051405, -0.514464, -0.11190753); n = vec3(0.996917, 0.0, -0.0784588);
}
}
} else {
if (i <= 43) {
if (i <= 42) {
if (i <= 41) {
v = vec3(0.8789535, -0.514464, 0.5002715); n = vec3(0.85264, 0.0, 0.522499);
} else {
v = vec3(0.9728025, -0.376623, 0.31608248); n = vec3(0.70298, 0.673533, 0.228412);
}
} else {
v = vec3(1.0051405, -0.376623, 0.11190848); n = vec3(0.721705, 0.689866, 0.0567995);
}
} else {
if (i <= 44) {
v = vec3(1.0051405, -0.376623, -0.11190753); n = vec3(0.721705, 0.689866, -0.0567992);
} else {
v = vec3(0.98227656, -0.376623, 0.11190848); n = vec3(0.686415, 0.7252, 0.0540221);
}
}
}
}
}
} else {
if (i <= 68) {
if (i <= 57) {
if (i <= 51) {
if (i <= 48) {
if (i <= 47) {
if (i <= 46) {
v = vec3(0.98227656, -0.376623, -0.11190753); n = vec3(0.686415, 0.7252, -0.0540221);
} else {
v = vec3(0.98227656, -0.363093, -0.11190753); n = vec3(0.996548, 0.0275109, -0.0783313);
}
} else {
v = vec3(0.95105755, -0.363093, 0.30901748); n = vec3(0.902856, 0.31431, 0.29336);
}
} else {
if (i <= 50) {
if (i <= 49) {
v = vec3(0.98227656, -0.363093, 0.11190848); n = vec3(0.996611, 0.0255313, 0.0781993);
} else {
v = vec3(0.8604555, -0.363093, 0.48683247); n = vec3(0.852301, 0.0254578, 0.522432);
}
} else {
v = vec3(0.85922056, -0.33296698, 0.48590547); n = vec3(0.838946, -0.230707, 0.492894);
}
}
} else {
if (i <= 54) {
if (i <= 53) {
if (i <= 52) {
v = vec3(0.9807345, -0.33296698, 0.11191948); n = vec3(0.966859, -0.239923, 0.0872983);
} else {
v = vec3(0.98061055, -0.33296698, -0.11189652); n = vec3(0.968811, -0.228839, -0.0950714);
}
} else {
v = vec3(0.82438755, -0.33296698, 0.2678595); n = vec3(0.884888, 0.382058, 0.266467);
}
} else {
if (i <= 56) {
if (i <= 55) {
v = vec3(0.9338635, -0.33296698, 0.32398146); n = vec3(0.932666, 0.150692, -0.327759);
} else {
v = vec3(0.94594353, -0.33296698, 0.28680548); n = vec3(0.539601, 0.190979, 0.819974);
}
} else {
v = vec3(1.1630385, 0.43612, 0.3778945); n = vec3(0.920942, -0.273602, 0.277504);
}
}
}
} else {
if (i <= 63) {
if (i <= 60) {
if (i <= 59) {
if (i <= 58) {
v = vec3(0.97311056, 1.043547, 0.56868047); n = vec3(0.298338, 0.936821, 0.182651);
} else {
v = vec3(1.0349495, 1.043547, 0.44731447); n = vec3(0.333579, 0.930969, 0.1484);
}
} else {
v = vec3(0.86405754, 1.109995, 0.28074947); n = vec3(0.147167, 0.987955, 0.0478171);
}
} else {
if (i <= 62) {
if (i <= 61) {
v = vec3(1.0754876, 1.043547, 0.3494475); n = vec3(0.422581, 0.900279, 0.104512);
} else {
v = vec3(0.78704256, 1.109995, 0.43349448); n = vec3(0.126431, 0.989031, 0.0763688);
}
} else {
v = vec3(1.1215246, 1.043547, 0.11190848); n = vec3(0.34872, 0.936821, 0.0275904);
}
}
} else {
if (i <= 66) {
if (i <= 65) {
if (i <= 64) {
v = vec3(0.8915315, 1.109995, 0.11190848); n = vec3(0.147173, 0.989031, 0.012531);
} else {
v = vec3(0.89153254, 1.109995, -0.11190753); n = vec3(0.147174, 0.989031, -0.0125311);
}
} else {
v = vec3(-0.21286047, 1.109995, -0.29297853); n = vec3(0.0, 1.0, 0.0);
}
} else {
if (i <= 67) {
v = vec3(-0.34441647, 1.109995, -0.11190753); n = vec3(0.0, 1.0, 0.0);
} else {
v = vec3(5.364418e-7, 1.109995, 4.7683716e-7); n = vec3(0.0, 1.0, 0.0);
}
}
}
}
} else {
if (i <= 80) {
if (i <= 74) {
if (i <= 71) {
if (i <= 70) {
if (i <= 69) {
v = vec3(5.364418e-7, 1.109995, -0.36214054); n = vec3(0.0, 1.0, 0.0);
} else {
v = vec3(0.21286154, 1.109995, -0.29297853); n = vec3(0.0, 1.0, 0.0);
}
} else {
v = vec3(0.34441754, 1.109995, -0.11190753); n = vec3(0.0, 1.0, 0.0);
}
} else {
if (i <= 73) {
if (i <= 72) {
v = vec3(0.34441754, 1.109995, 0.11190848); n = vec3(0.0, 1.0, 0.0);
} else {
v = vec3(0.43499854, 1.109995, 0.11190848); n = vec3(0.0, 1.0, 0.0);
}
} else {
v = vec3(0.43056452, 1.109995, 0.13989948); n = vec3(0.0, 1.0, 0.0);
}
}
} else {
if (i <= 77) {
if (i <= 76) {
if (i <= 75) {
v = vec3(0.43499854, 1.109995, -0.11190753); n = vec3(0.0, 1.0, 0.0);
} else {
v = vec3(1.3601756, 0.43612, 0.32568946); n = vec3(0.640091, -0.255759, 0.72448);
}
} else {
v = vec3(1.4428785, 0.43612, 0.11527748); n = vec3(0.916555, -0.362382, 0.169134);
}
} else {
if (i <= 79) {
if (i <= 78) {
v = vec3(1.4428434, 0.43612, -0.11526953); n = vec3(0.914873, -0.361895, -0.178995);
} else {
v = vec3(1.2097495, 0.73598003, 0.39307147); n = vec3(0.966344, 0.0470246, 0.252917);
}
} else {
v = vec3(1.2918406, 0.43612, 0.5360035); n = vec3(0.946404, -0.265031, -0.184603);
}
}
}
} else {
if (i <= 86) {
if (i <= 83) {
if (i <= 82) {
if (i <= 81) {
v = vec3(1.4214246, 0.73598003, 0.31839347); n = vec3(0.698101, 0.170301, 0.695451);
} else {
v = vec3(1.5161285, 0.73598003, 0.10890548); n = vec3(0.960808, 0.212286, 0.178278);
}
} else {
v = vec3(1.5161285, 0.73598003, -0.10890352); n = vec3(0.960814, 0.207744, -0.18352);
}
} else {
if (i <= 85) {
if (i <= 84) {
v = vec3(1.3371036, 0.73598003, 0.5779075); n = vec3(0.982994, 0.145001, -0.112687);
} else {
v = vec3(1.1957304, 0.94553304, 0.3885165); n = vec3(0.775308, 0.612516, 0.154022);
}
} else {
v = vec3(1.2887006, 0.94553304, 0.28866348); n = vec3(0.597152, 0.660336, 0.455375);
}
}
} else {
if (i <= 89) {
if (i <= 88) {
if (i <= 87) {
v = vec3(1.3375816, 0.94553304, -0.11837453); n = vec3(0.615438, 0.783431, -0.0864416);
} else {
v = vec3(1.2122526, 0.94553304, 0.52394545); n = vec3(0.700096, 0.710345, 0.0726292);
}
} else {
v = vec3(1.3375816, 0.94553304, 0.11837548); n = vec3(0.615438, 0.783431, 0.0864414);
}
} else {
if (i <= 90) {
v = vec3(1.1002166, 1.043547, 0.24644448); n = vec3(0.376793, 0.919969, 0.108096);
} else {
v = vec3(1.1215246, 1.043547, -0.11190753); n = vec3(0.348721, 0.936821, -0.0275904);
}
}
}
}
}
}
}

// Malla 'chef_hat.obj': 128 triángulos (índices de vértice), ordenados por cluster
void meshTriIdx_chef_hat_obj(int i, out int a, out int b, out int c)
{
if (i <= 63) {
if (i <= 31) {
if (i <= 15) {
if (i <= 7) {
if (i <= 3) {
if (i <= 1) {
if (i <= 0) {
a = 0; b = 1; c = 2;
} else {
a = 1; b = 3; c = 2;
}
} else {
if (i <= 2) {
a = 3; b = 4; c = 2;
} else {
a = 4; b = 5; c = 2;
}
}
} else {
if (i <= 5) {
if (i <= 4) {
a = 5; b = 6; c = 2;
} else {
a = 6; b = 5; c = 7;
}
} else {
if (i <= 6) {
a = 8; b = 9; c = 6;
} else {
a = 10; b = 8; c = 6;
}
}
}
} else {
if (i <= 11) {
if (i <= 9) {
if (i <= 8) {
a = 6; b = 7; c = 10;
} else {
a = 11; b = 12; c = 13;
}
} else {
if (i <= 10) {
a = 14; b = 13; c = 15;
} else {
a = 16; b = 15; c = 9;
}
}
} else {
if (i <= 13) {
if (i <= 12) {
a = 11; b = 13; c = 14;
} else {
a = 14; b = 15; c = 16;
}
} else {
if (i <= 14) {
a = 16; b = 9; c = 8;
} else {
a = 12; b = 17; c = 18;
}
}
}
}
} else {
if (i <= 23) {
if (i <= 19) {
if (i <= 17) {
if (i <= 16) {
a = 12; b = 11; c = 17;
} else {
a = 19; b = 11; c = 14;
}
} else {
if (i <= 18) {
a = 20; b = 14; c = 16;
} else {
a = 21; b = 16; c = 8;
}
}
} else {
if (i <= 21) {
if (i <= 20) {
a = 19; b = 14; c = 20;
} else {
a = 20; b = 16; c = 21;
}
} else {
if (i <= 22) {
a = 21; b = 8; c = 10;
} else {
a = 22; b = 19; c = 20;
}
}
}
} else {
if (i <= 27) {
if (i <= 25) {
if (i <= 24) {
a = 22; b = 20; c = 23;
} else {
a = 23; b = 20; c = 21;
}
} else {
if (i <= 26) {
a = 23; b = 21; c = 24;
} else {
a = 10; b = 24; c = 21;
}
}
} else {
if (i <= 29) {
if (i <= 28) {
a = 10; b = 7; c = 24;
} else {
a = 25; b = 26; c = 27;
}
} else {
if (i <= 30) {
a = 18; b = 28; c = 29;
} else {
a = 29; b = 30; c = 31;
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
a = 11; b = 19; c = 32;
} else {
a = 19; b = 22; c = 33;
}
} else {
if (i <= 34) {
a = 18; b = 17; c = 28;
} else {
a = 11; b = 32; c = 17;
}
}
} else {
if (i <= 37) {
if (i <= 36) {
a = 19; b = 33; c = 32;
} else {
a = 17; b = 34; c = 28;
}
} else {
if (i <= 38) {
a = 17; b = 32; c = 34;
} else {
a = 32; b = 33; c = 35;
}
}
}
} else {
if (i <= 43) {
if (i <= 41) {
if (i <= 40) {
a = 32; b = 35; c = 34;
} else {
a = 29; b = 28; c = 30;
}
} else {
if (i <= 42) {
a = 28; b = 34; c = 36;
} else {
a = 34; b = 35; c = 37;
}
}
} else {
if (i <= 45) {
if (i <= 44) {
a = 28; b = 36; c = 30;
} else {
a = 34; b = 37; c = 36;
}
} else {
if (i <= 46) {
a = 31; b = 30; c = 38;
} else {
a = 30; b = 36; c = 39;
}
}
}
}
} else {
if (i <= 55) {
if (i <= 51) {
if (i <= 49) {
if (i <= 48) {
a = 36; b = 37; c = 40;
} else {
a = 31; b = 38; c = 41;
}
} else {
if (i <= 50) {
a = 30; b = 39; c = 38;
} else {
a = 36; b = 40; c = 39;
}
}
} else {
if (i <= 53) {
if (i <= 52) {
a = 41; b = 38; c = 42;
} else {
a = 38; b = 39; c = 43;
}
} else {
if (i <= 54) {
a = 44; b = 39; c = 40;
} else {
a = 41; b = 42; c = 27;
}
}
}
} else {
if (i <= 59) {
if (i <= 57) {
if (i <= 56) {
a = 38; b = 43; c = 42;
} else {
a = 44; b = 43; c = 39;
}
} else {
if (i <= 58) {
a = 25; b = 27; c = 42;
} else {
a = 45; b = 25; c = 42;
}
}
} else {
if (i <= 61) {
if (i <= 60) {
a = 45; b = 42; c = 43;
} else {
a = 46; b = 45; c = 43;
}
} else {
if (i <= 62) {
a = 46; b = 43; c = 44;
} else {
a = 47; b = 45; c = 46;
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
a = 26; b = 25; c = 48;
} else {
a = 25; b = 45; c = 49;
}
} else {
if (i <= 66) {
a = 26; b = 48; c = 50;
} else {
a = 25; b = 49; c = 48;
}
}
} else {
if (i <= 69) {
if (i <= 68) {
a = 47; b = 49; c = 45;
} else {
a = 51; b = 50; c = 48;
}
} else {
if (i <= 70) {
a = 48; b = 49; c = 52;
} else {
a = 53; b = 49; c = 47;
}
}
}
} else {
if (i <= 75) {
if (i <= 73) {
if (i <= 72) {
a = 48; b = 54; c = 55;
} else {
a = 48; b = 56; c = 54;
}
} else {
if (i <= 74) {
a = 51; b = 48; c = 55;
} else {
a = 48; b = 52; c = 56;
}
}
} else {
if (i <= 77) {
if (i <= 76) {
a = 53; b = 52; c = 49;
} else {
a = 57; b = 55; c = 54;
}
} else {
if (i <= 78) {
a = 58; b = 59; c = 60;
} else {
a = 60; b = 59; c = 61;
}
}
}
}
} else {
if (i <= 87) {
if (i <= 83) {
if (i <= 81) {
if (i <= 80) {
a = 58; b = 60; c = 62;
} else {
a = 60; b = 63; c = 64;
}
} else {
if (i <= 82) {
a = 63; b = 65; c = 64;
} else {
a = 66; b = 67; c = 68;
}
}
} else {
if (i <= 85) {
if (i <= 84) {
a = 69; b = 66; c = 68;
} else {
a = 70; b = 69; c = 68;
}
} else {
if (i <= 86) {
a = 71; b = 70; c = 68;
} else {
a = 72; b = 71; c = 68;
}
}
}
} else {
if (i <= 91) {
if (i <= 89) {
if (i <= 88) {
a = 71; b = 72; c = 73;
} else {
a = 74; b = 73; c = 72;
}
} else {
if (i <= 90) {
a = 71; b = 73; c = 75;
} else {
a = 60; b = 73; c = 74;
}
}
} else {
if (i <= 93) {
if (i <= 92) {
a = 64; b = 75; c = 73;
} else {
a = 62; b = 60; c = 74;
}
} else {
if (i <= 94) {
a = 60; b = 64; c = 73;
} else {
a = 64; b = 65; c = 75;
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
a = 76; b = 54; c = 56;
} else {
a = 77; b = 56; c = 52;
}
} else {
if (i <= 98) {
a = 78; b = 52; c = 53;
} else {
a = 76; b = 57; c = 54;
}
}
} else {
if (i <= 101) {
if (i <= 100) {
a = 77; b = 76; c = 56;
} else {
a = 78; b = 77; c = 52;
}
} else {
if (i <= 102) {
a = 79; b = 80; c = 57;
} else {
a = 81; b = 57; c = 76;
}
}
}
} else {
if (i <= 107) {
if (i <= 105) {
if (i <= 104) {
a = 82; b = 76; c = 77;
} else {
a = 83; b = 77; c = 78;
}
} else {
if (i <= 106) {
a = 81; b = 79; c = 57;
} else {
a = 79; b = 84; c = 80;
}
}
} else {
if (i <= 109) {
if (i <= 108) {
a = 82; b = 81; c = 76;
} else {
a = 83; b = 82; c = 77;
}
} else {
if (i <= 110) {
a = 85; b = 84; c = 79;
} else {
a = 86; b = 79; c = 81;
}
}
}
}
} else {
if (i <= 119) {
if (i <= 115) {
if (i <= 113) {
if (i <= 112) {
a = 86; b = 81; c = 82;
} else {
a = 87; b = 82; c = 83;
}
} else {
if (i <= 114) {
a = 86; b = 85; c = 79;
} else {
a = 85; b = 88; c = 84;
}
}
} else {
if (i <= 117) {
if (i <= 116) {
a = 86; b = 82; c = 89;
} else {
a = 87; b = 89; c = 82;
}
} else {
if (i <= 118) {
a = 61; b = 88; c = 85;
} else {
a = 90; b = 85; c = 86;
}
}
}
} else {
if (i <= 123) {
if (i <= 121) {
if (i <= 120) {
a = 90; b = 86; c = 89;
} else {
a = 91; b = 89; c = 87;
}
} else {
if (i <= 122) {
a = 90; b = 61; c = 85;
} else {
a = 90; b = 89; c = 63;
}
}
} else {
if (i <= 125) {
if (i <= 124) {
a = 91; b = 63; c = 89;
} else {
a = 60; b = 61; c = 90;
}
} else {
if (i <= 126) {
a = 60; b = 90; c = 63;
} else {
a = 63; b = 91; c = 65;
}
}
}
}
}
}
}
}

// Malla 'chef_hat.obj': 8 clusters (caja, primer triángulo, cantidad)
void meshClus_chef_hat_obj(int i, out vec3 mn, out vec3 mx, out int s, out int n)
{
if (i <= 3) {
if (i <= 1) {
if (i <= 0) {
mn = vec3(-0.34441647, -1.109995, -0.36214054); mx = vec3(0.95105755, -0.560441, 0.48683247); s = 0; n = 16;
} else {
mn = vec3(0.79044855, -1.109995, -0.11190753); mx = vec3(0.9728025, -0.376623, 0.5002715); s = 16; n = 16;
}
} else {
if (i <= 2) {
mn = vec3(0.8604555, -1.109995, -0.11190753); mx = vec3(1.0051405, -0.514464, 0.5002715); s = 32; n = 16;
} else {
mn = vec3(0.8789535, -1.0816, -0.11190753); mx = vec3(1.0051405, -0.363093, 0.5002715); s = 48; n = 16;
}
}
} else {
if (i <= 5) {
if (i <= 4) {
mn = vec3(0.82438755, -0.376623, -0.11190753); mx = vec3(1.1630385, 1.109995, 0.56868047); s = 64; n = 16;
} else {
mn = vec3(-0.34441647, 1.043547, -0.36214054); mx = vec3(1.1215246, 1.109995, 0.56868047); s = 80; n = 16;
}
} else {
if (i <= 6) {
mn = vec3(0.82438755, -0.33296698, -0.11526953); mx = vec3(1.5161285, 0.94553304, 0.5779075); s = 96; n = 16;
} else {
mn = vec3(0.86405754, 0.73598003, -0.11837453); mx = vec3(1.5161285, 1.109995, 0.5779075); s = 112; n = 16;
}
}
}
}

// Malla 'chef_hat.obj': cluster por donde arrancar en cada celda de 4x4x4 del bounding box
int meshStart_chef_hat_obj(int i)
{
if (i <= 31) {
if (i <= 15) {
if (i <= 7) {
if (i <= 3) {
if (i <= 1) {
if (i <= 0) {
return 0;
} else {
return 0;
}
} else {
if (i <= 2) {
return 1;
} else {
return 3;
}
}
} else {
if (i <= 5) {
if (i <= 4) {
return 0;
} else {
return 0;
}
} else {
if (i <= 6) {
return 4;
} else {
return 6;
}
}
}
} else {
if (i <= 11) {
if (i <= 9) {
if (i <= 8) {
return 5;
} else {
return 5;
}
} else {
if (i <= 10) {
return 6;
} else {
return 6;
}
}
} else {
if (i <= 13) {
if (i <= 12) {
return 5;
} else {
return 5;
}
} else {
if (i <= 14) {
return 5;
} else {
return 7;
}
}
}
}
} else {
if (i <= 23) {
if (i <= 19) {
if (i <= 17) {
if (i <= 16) {
return 0;
} else {
return 0;
}
} else {
if (i <= 18) {
return 1;
} else {
return 3;
}
}
} else {
if (i <= 21) {
if (i <= 20) {
return 0;
} else {
return 0;
}
} else {
if (i <= 22) {
return 4;
} else {
return 6;
}
}
}
} else {
if (i <= 27) {
if (i <= 25) {
if (i <= 24) {
return 5;
} else {
return 4;
}
} else {
if (i <= 26) {
return 4;
} else {
return 6;
}
}
} else {
if (i <= 29) {
if (i <= 28) {
return 5;
} else {
return 5;
}
} else {
if (i <= 30) {
return 5;
} else {
return 7;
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
return 0;
} else {
return 0;
}
} else {
if (i <= 34) {
return 1;
} else {
return 2;
}
}
} else {
if (i <= 37) {
if (i <= 36) {
return 0;
} else {
return 0;
}
} else {
if (i <= 38) {
return 4;
} else {
return 6;
}
}
}
} else {
if (i <= 43) {
if (i <= 41) {
if (i <= 40) {
return 5;
} else {
return 4;
}
} else {
if (i <= 42) {
return 4;
} else {
return 6;
}
}
} else {
if (i <= 45) {
if (i <= 44) {
return 5;
} else {
return 5;
}
} else {
if (i <= 46) {
return 5;
} else {
return 7;
}
}
}
}
} else {
if (i <= 55) {
if (i <= 51) {
if (i <= 49) {
if (i <= 48) {
return 0;
} else {
return 0;
}
} else {
if (i <= 50) {
return 0;
} else {
return 2;
}
}
} else {
if (i <= 53) {
if (i <= 52) {
return 0;
} else {
return 0;
}
} else {
if (i <= 54) {
return 4;
} else {
return 6;
}
}
}
} else {
if (i <= 59) {
if (i <= 57) {
if (i <= 56) {
return 5;
} else {
return 4;
}
} else {
if (i <= 58) {
return 4;
} else {
return 6;
}
}
} else {
if (i <= 61) {
if (i <= 60) {
return 5;
} else {
return 5;
}
} else {
if (i <= 62) {
return 5;
} else {
return 6;
}
}
}
}
}
}
    return 0;
}

float sdMesh_chef_hat_obj(vec3 p)
{
    // Malla 'chef_hat.obj': 128 triángulos exactos en 8 clusters (sin textura) · plegada por simetría (128 de 1320 triángulos)
    // Lejos del bounding box alcanza con la distancia a la caja (cota inferior: el raymarching sigue siendo seguro)
    vec3 bq = abs(p) - vec3(1.516128, 1.109995, 1.475577);
    float bd = length(max(bq, 0.0));
    if (bd > 0.303226) return bd;
    // Simetría: 10 pliegues alrededor de Y con espejo: se pliega p hacia la cuña guardada
    float sr = length(p.xz);
    if (sr > 1e-12)
    {
        float a = atan(p.z, p.x) - 1.997986e-7;
        a = mod(a, 0.6283185);
        if (a > 0.3141593) a = 0.6283185 - a; // espejo
        a += 1.997986e-7;
        p.x = sr * cos(a);
        p.z = sr * sin(a);
    }
    vec3 mn, mx;
    int cs, cn;
    float best = 1e20;
    float bestS = 0.0;
    vec3 a, b, cc, na, nb, nc, v, n;
    int ia, ib, ic;
    int n3 = 3 + int(min(time, 0.0));
    int nIt = 136 + int(min(time, 0.0));
    // Arrancar por el cluster del triángulo más cercano a la celda de p (tabla 4³) y seguir en
    // forma cíclica: la primera distancia ya es chica y casi todos los demás clusters se podan
    vec3 g = clamp(floor((p - vec3(-0.34441647, -1.109995, -0.36214054)) * vec3(2.1499076, 1.8018099, 4.2551017)), 0.0, 3.0);
    int c = meshStart_chef_hat_obj(int(g.x + 4.0 * (g.y + 4.0 * g.z)));  // próximo cluster
    int done = 0;  // clusters ya vistos
    int t = 0;     // próximo triángulo
    int tEnd = 0;  // fin del cluster actual
    // Cada vuelta: la cabecera de un cluster (si se terminó el actual) o un triángulo
    for (int it = 0; it < 136; it++)
    {
        if (it >= nIt) break;
        if (t >= tEnd)
        {
            if (done >= 8) break;
            meshClus_chef_hat_obj(c, mn, mx, cs, cn);
            done++;
            c++;
            if (c >= 8) c = 0;
            vec3 q = max(max(mn - p, 0.0), p - mx);
            // Caja más lejos que la mejor distancia: ningún triángulo de adentro puede mejorar
            if (dot(q, q) > best * 1.0001 + 1e-12) { t = 0; tEnd = 0; } else { t = cs; tEnd = cs + cn; }
            continue;
        }
        meshTriIdx_chef_hat_obj(t, ia, ib, ic);
        t++;
        for (int k = 0; k < 3; k++)
        {
            if (k >= n3) break;
            meshVert_chef_hat_obj(k == 0 ? ia : (k == 1 ? ib : ic), v, n);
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
    // --- [SDF #1: chef_hat_obj (Mesh SDF (triángulos en clusters, plegada por simetría))] ---
    vec3 p1 = p;
    float geo1 = sdMesh_chef_hat_obj(p1);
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
    for (int i = 0; i < maxsteps + 4; i++)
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
void main(void)
{
    vec2 uv = gl_FragCoord.xy/resolution.xy - 0.5; 
    uv.x *= resolution.x / resolution.y; 
    vec3 from = vec3(0.0, 0.0, -10.0);
    vec3 dir = normalize(vec3(uv, 1.0));
    vec3 col = march(from, dir);
    gl_FragColor = vec4(col, 1.0);
}