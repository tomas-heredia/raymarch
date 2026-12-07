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
const vec4 meshVertData_torus_lowpoly_obj[192] = vec4[](
vec4(-0.989949, 0.0, -0.989949, -0.707107), vec4(0.0, -0.707107, -0.490923, 0.282843), vec4(-1.185192, -0.279143, 0.684049, -0.673911),
vec4(-0.535757, 0.0, -1.293431, -0.382684), vec4(1.52347e-7, -0.923879, -0.907107, -0.282843), vec4(-0.907107, -0.51579, -0.684049, -0.515789),
vec4(-0.490923, -0.282843, -1.185192, -0.279143), vec4(-0.684049, -0.673911, -0.907107, 0.282843), vec4(-0.907107, -0.515789, 0.684049, -0.51579),
vec4(-0.707107, -0.4, -0.707107, -0.033754), vec4(-0.99886, -0.0337541, -0.707107, 0.4), vec4(-0.707107, -0.0337541, 0.99886, -0.033754),
vec4(-0.382683, 0.4, -0.92388, -0.0182675), vec4(0.99886, -0.044102, -1.293431, 0.0), vec4(-0.535757, -0.923879, -1.52347e-7, -0.382684),
vec4(-1.185192, -0.282843, -0.490923, -0.673911), vec4(-0.684049, -0.279143, -1.185192, 0.282843), vec4(-0.490923, -0.673911, 0.684049, -0.279143),
vec4(-0.92388, -0.4, -0.382683, -0.044102), vec4(-0.99886, -0.0182675, -0.92388, 0.4), vec4(-0.382683, -0.0441018, 0.99886, -0.0182676),
vec4(-0.507107, 0.282843, -0.507107, 0.481965), vec4(0.731724, 0.481965, -0.662567, -0.282843), vec4(-0.274444, 0.629719, -0.731723, 0.260837),
vec4(-0.507107, -0.282843, -0.507107, 0.481965), vec4(-0.731724, 0.481965, -0.662567, 0.282843), vec4(-0.274444, 0.629718, 0.731723, 0.260837),
vec4(-1.4, 0.0, 0.0, -1.0), vec4(0.0, 0.0, -1.282843, -0.282843), vec4(0.0, -0.729436, -0.684049, -2.41347e-8),
vec4(-1.282843, 0.282843, 0.0, -0.729436), vec4(0.684049, 2.41347e-8, -1.0, -0.4), vec4(0.0, -0.0477351, -0.99886, -1.37729e-7),
vec4(-1.0, 0.4, 0.0, -0.0477351), vec4(0.99886, 1.37729e-7, -0.717157, -0.282843), vec4(0.0, 0.681602, -0.731723, 1.64191e-8),
vec4(-0.717157, 0.282843, 0.0, 0.681602), vec4(0.731723, -1.64191e-8, -0.554328, 0.0), vec4(-0.22961, 0.92388, -3.19387e-7, 0.382683),
vec4(-0.6, 0.0, 0.0, 1.0), vec4(0.0, 0.0, 0.0, 0.282843), vec4(-1.282843, -2.41347e-8, 0.684049, -0.729436),
vec4(0.0, 0.0, -1.4, 0.0), vec4(0.0, -1.0, 0.0, -0.282843), vec4(-1.282843, 2.41347e-8, -0.684049, -0.729436),
vec4(0.0, 0.4, -1.0, -1.37729e-7), vec4(0.99886, -0.0477351, -0.382683, -0.4), vec4(-0.92388, -0.0182676, -0.99886, -0.0441018),
vec4(0.0, -0.4, -1.0, 1.37729e-7), vec4(-0.99886, -0.0477351, 0.0, 0.282843), vec4(-0.717157, 1.64191e-8, 0.731723, 0.681602),
vec4(-0.274444, -0.282843, -0.662567, 0.260837), vec4(-0.731723, 0.629718, 0.0, -0.282843), vec4(-0.717157, -1.64191e-8, -0.731723, 0.681602),
vec4(-0.274444, 0.282843, -0.662567, 0.260837), vec4(0.731723, 0.629719, 0.0, 0.0), vec4(-0.6, 0.0, 0.0, 1.0),
vec4(-0.22961, 0.0, -0.554328, 0.382683), vec4(3.19387e-7, 0.92388, -0.424264, 0.0), vec4(-0.424264, 0.707107, 0.0, 0.707107),
vec4(-0.662567, -0.282843, 0.274444, 0.629718), vec4(-0.731723, -0.260837, -0.662567, 0.282843), vec4(0.274444, 0.629719, 0.731723, -0.260837),
vec4(-0.92388, -0.4, 0.382683, -0.0441018), vec4(-0.99886, 0.0182676, -0.92388, 0.4), vec4(0.382683, -0.044102, 0.99886, 0.0182675),
vec4(-1.185192, -0.282843, 0.490923, -0.673911), vec4(-0.684049, 0.279143, -1.185192, 0.282843), vec4(0.490923, -0.673911, 0.684049, 0.279143),
vec4(-0.554328, 0.0, 0.22961, 0.92388), vec4(3.19387e-7, -0.382683, -1.293431, 0.0), vec4(0.535757, -0.923879, 1.52347e-7, 0.382684),
vec4(-0.507107, -0.282843, 0.507107, 0.481965), vec4(-0.731724, -0.481965, -0.707107, 0.4), vec4(0.707107, -0.033754, 0.99886, 0.0337541),
vec4(-0.507107, 0.282843, 0.507107, 0.481965), vec4(0.731724, -0.481965, -0.707107, -0.4), vec4(0.707107, -0.0337541, -0.99886, 0.033754),
vec4(-0.907107, 0.282843, 0.907107, -0.51579), vec4(0.684049, 0.515789, -0.907107, -0.282843), vec4(0.907107, -0.515789, -0.684049, 0.51579),
vec4(-0.989949, 0.0, 0.989949, -0.707107), vec4(0.0, 0.707107, -0.382683, -0.4), vec4(0.92388, -0.0182675, -0.99886, 0.044102),
vec4(-0.490923, 0.282843, 1.185192, -0.279143), vec4(0.684049, 0.673911, -0.490923, -0.282843), vec4(1.185192, -0.279143, -0.684049, 0.673911),
vec4(-0.535757, 0.0, 1.293431, -0.382684), vec4(-1.52347e-7, 0.923879, -0.424264, 0.0), vec4(0.424264, 0.707107, 0.0, -0.707107),
vec4(-0.22961, 0.0, 0.554328, 0.382683), vec4(-3.19387e-7, -0.92388, -0.274444, 0.282843), vec4(0.662567, 0.260837, 0.731723, -0.629718),
vec4(-0.274444, -0.282843, 0.662567, 0.260837), vec4(-0.731723, -0.629719, 0.0, 0.0), vec4(0.6, 0.0, 0.0, -1.0),
vec4(0.0, 0.282843, 0.717157, -1.64191e-8), vec4(0.731723, -0.681602, 0.0, -0.282843), vec4(0.717157, 1.64191e-8, -0.731723, -0.681602),
vec4(-0.382683, 0.4, 0.92388, -0.0182676), vec4(0.99886, 0.0441018, 0.0, 0.4), vec4(1.0, 1.37729e-7, 0.99886, 0.0477351),
vec4(0.0, -0.4, 1.0, -1.37729e-7), vec4(-0.99886, 0.0477351, 0.0, 0.282843), vec4(1.282843, 2.41347e-8, 0.684049, 0.729436),
vec4(0.0, -0.282843, 1.282843, -2.41347e-8), vec4(-0.684049, 0.729436, 0.0, 0.0), vec4(1.4, 0.0, 0.0, 1.0),
vec4(0.535757, 0.0, -1.293431, 0.382684), vec4(-1.52347e-7, -0.923879, 0.490923, 0.282843), vec4(-1.185192, 0.279143, 0.684049, -0.673911),
vec4(0.490923, -0.282843, -1.185192, 0.279143), vec4(-0.684049, -0.673911, 0.382683, 0.4), vec4(-0.92388, 0.0182676, 0.99886, -0.0441018),
vec4(0.382683, -0.4, -0.92388, 0.0182675), vec4(-0.99886, -0.044102, 0.907107, -0.282843), vec4(-0.907107, 0.515789, -0.684049, -0.51579),
vec4(0.707107, 0.4, -0.707107, 0.033754), vec4(0.99886, -0.0337541, 0.274444, 0.282843), vec4(-0.662567, -0.260837, 0.731723, 0.629718),
vec4(0.274444, -0.282843, -0.662567, -0.260837), vec4(-0.731723, 0.629719, 0.707107, -0.4), vec4(-0.707107, 0.0337541, -0.99886, -0.033754),
vec4(0.507107, 0.282843, -0.507107, -0.481965), vec4(0.731724, 0.481965, 0.22961, 0.0), vec4(-0.554328, -0.382683, -3.19387e-7, 0.92388),
vec4(0.507107, -0.282843, -0.507107, -0.481965), vec4(-0.731724, 0.481965, 0.424264, 0.0), vec4(-0.424264, -0.707107, 0.0, 0.707107),
vec4(0.662567, -0.282843, -0.274444, -0.629718), vec4(-0.731723, 0.260837, 0.554328, 0.0), vec4(-0.22961, -0.92388, 3.19387e-7, 0.382683),
vec4(0.662567, 0.282843, -0.274444, -0.629719), vec4(0.731723, 0.260837, 0.6, 0.0), vec4(0.0, -1.0, 0.0, 0.0),
vec4(0.717157, -0.282843, 0.0, -0.681602), vec4(-0.731723, -1.64191e-8, 0.989949, 0.0), vec4(-0.989949, 0.707107, 0.0, -0.707107),
vec4(0.907107, 0.282843, -0.907107, 0.51579), vec4(0.684049, -0.515789, 1.293431, 0.0), vec4(-0.535757, 0.923879, 1.52347e-7, -0.382684),
vec4(1.185192, 0.282843, -0.490923, 0.673911), vec4(0.684049, -0.279143, 1.185192, -0.282843), vec4(-0.490923, 0.673911, -0.684049, -0.279143),
vec4(0.92388, 0.4, -0.382683, 0.044102), vec4(0.99886, -0.0182675, 0.92388, -0.4), vec4(-0.382683, 0.0441018, -0.99886, -0.0182676),
vec4(1.282843, 0.282843, 0.0, 0.729436), vec4(0.684049, -2.41347e-8, 1.4, 0.0), vec4(0.0, 1.0, 0.0, 0.0),
vec4(1.0, 0.4, 0.0, 0.0477351), vec4(0.99886, -1.37729e-7, 1.282843, -0.282843), vec4(0.0, 0.729436, -0.684049, 2.41347e-8),
vec4(0.717157, 0.282843, 0.0, -0.681602), vec4(0.731723, 1.64191e-8, 1.0, -0.4), vec4(0.0, 0.0477351, -0.99886, 1.37729e-7),
vec4(0.554328, 0.0, 0.22961, -0.92388), vec4(-3.19387e-7, -0.382683, 0.662567, -0.282843), vec4(0.274444, -0.629719, -0.731723, -0.260837),
vec4(0.662567, 0.282843, 0.274444, -0.629718), vec4(0.731723, -0.260837, 0.424264, 0.0), vec4(0.424264, -0.707107, 0.0, -0.707107),
vec4(0.507107, -0.282843, 0.507107, -0.481965), vec4(-0.731724, -0.481965, 0.507107, 0.282843), vec4(0.507107, -0.481965, 0.731724, -0.481965),
vec4(0.22961, 0.0, 0.554328, -0.382683), vec4(3.19387e-7, -0.92388, 0.274444, -0.282843), vec4(0.662567, -0.260837, -0.731723, -0.629718),
vec4(0.274444, 0.282843, 0.662567, -0.260837), vec4(0.731723, -0.629719, 0.707107, 0.4), vec4(0.707107, 0.0337541, 0.99886, 0.033754),
vec4(0.382683, -0.4, 0.92388, 0.0182676), vec4(-0.99886, 0.0441018, 0.707107, -0.4), vec4(0.707107, 0.033754, -0.99886, 0.0337541),
vec4(0.382683, 0.4, 0.92388, 0.0182675), vec4(0.99886, 0.044102, 0.490923, -0.282843), vec4(1.185192, 0.279143, -0.684049, 0.673911),
vec4(0.907107, 0.282843, 0.907107, 0.515789), vec4(0.684049, 0.51579, 0.490923, 0.282843), vec4(1.185192, 0.279143, 0.684049, 0.673911),
vec4(0.535757, 0.0, 1.293431, 0.382684), vec4(1.52347e-7, 0.923879, 0.92388, -0.4), vec4(0.382683, 0.044102, -0.99886, 0.0182675),
vec4(0.92388, 0.4, 0.382683, 0.0441018), vec4(0.99886, 0.0182676, 1.185192, -0.282843), vec4(0.490923, 0.673911, -0.684049, 0.279143),
vec4(1.185192, 0.282843, 0.490923, 0.673911), vec4(0.684049, 0.279143, 1.293431, 0.0), vec4(0.535757, 0.923879, -1.52347e-7, 0.382684),
vec4(0.907107, -0.282843, 0.907107, 0.51579), vec4(-0.684049, 0.515789, 0.989949, 0.0), vec4(0.989949, 0.707107, 0.0, 0.707107)
);

void meshVert_torus_lowpoly_obj(int i, out vec3 v, out vec3 n)
{
    // 2 registros cada 3 vec4: el impar empieza en la mitad de un vec4 y se corre
    int k = 3 * (i >> 1) + (i & 1);
    vec4 d0 = meshVertData_torus_lowpoly_obj[k], d1 = meshVertData_torus_lowpoly_obj[k + 1];
    if ((i & 1) == 1) { d0 = vec4(d0.zw, d1.xy); d1.xy = d1.zw; }
    v = d0.xyz;
    n = vec3(d0.w, d1.xy);
}

// Malla 'torus-lowpoly.obj': 256 triángulos (índices de vértice), ordenados por cluster: 3 índices de 10 bits por uint
const uvec4 meshTriData_torus_lowpoly_obj[64] = uvec4[](
uvec4(2098176u, 4196355u, 2097155u, 1053696u), uvec4(4197382u, 8395781u, 5129u, 3145738u), uvec4(5250059u, 9226u, 6294540u, 5254153u), uvec4(3155980u, 7354381u, 7353355u, 16783375u),
uvec4(6303759u, 14697485u, 9448466u, 10494995u), uvec4(11547668u, 12593173u, 13648918u, 15740951u), uvec4(9455635u, 17851416u, 11554834u, 10505237u), uvec4(13654036u, 12604439u, 17850390u, 15752218u),
uvec4(29387778u, 29362180u, 30437380u, 28312578u), uvec4(28342273u, 30412831u, 33584159u, 31465473u), uvec4(1056773u, 32509958u, 31491080u, 33586210u), uvec4(36732962u, 34639880u, 8425479u, 32512016u),
uvec4(35683344u, 34640932u, 36735014u, 37763079u), uvec4(38833190u, 38836260u, 37787662u, 39880743u), uvec4(35668007u, 39885838u, 14720017u, 40910873u), uvec4(16792601u, 40920081u, 26229786u, 26241048u),
uvec4(24138792u, 25192489u, 22039594u, 23093291u), uvec4(19941420u, 20994093u, 24158254u, 18894895u), uvec4(22063144u, 25207851u, 19968042u, 23112749u), uvec4(18922540u, 21017647u, 41986096u, 45130801u),
uvec4(43042865u, 44085299u, 44092464u, 47230004u), uvec4(46185525u, 45138996u, 49329206u, 46191667u), uvec4(47239222u, 49338421u, 53531703u, 54576184u), uvec4(55629881u, 56676410u, 54583354u, 56682553u),
uvec4(27286574u, 27310121u, 48275515u, 43038770u), uvec4(48294962u, 41992251u, 61915196u, 52489277u), uvec4(61927485u, 50395196u, 62978111u, 62979136u), uvec4(50383934u, 64024640u, 65078335u, 52491330u),
uvec4(51431490u, 53533758u, 65068097u, 64028739u), uvec4(69268547u, 57741377u, 51447864u, 55632951u), uvec4(57730116u, 69274693u, 58787909u, 59840580u), uvec4(59828294u, 58790983u, 60874823u, 60890182u),
uvec4(75526173u, 75572252u, 76573724u, 77668381u), uvec4(77624352u, 76622875u, 78673947u, 79767584u), uvec4(80816204u, 81865801u, 79724579u, 78724126u), uvec4(82871326u, 83963939u, 85012560u, 81872971u),
uvec4(86064203u, 83921957u, 82922529u, 88163408u), uvec4(87069729u, 87113765u, 88162387u, 89214031u), uvec4(86070351u, 89215059u, 90263637u, 91313234u), uvec4(92363858u, 91314261u, 93412440u, 93415511u),
uvec4(95494218u, 96543816u, 95514696u, 80833610u), uvec4(96548937u, 85013580u, 97610829u, 98660443u), uvec4(99693649u, 97613915u, 100743260u, 99710029u), uvec4(98664540u, 101794900u, 101809233u, 92358734u),
uvec4(100753486u, 90276948u, 102856797u, 103904351u), uvec4(104955998u, 106003553u, 107044960u, 108102742u), uvec4(103909469u, 94459991u, 102862942u, 106007647u), uvec4(104962144u, 108106849u, 107045976u, 94477398u),
uvec4(109143142u, 109159513u, 112304234u, 113353832u), uvec4(112308328u, 114404458u, 115453037u, 116502635u), uvec4(115457131u, 117553261u, 66173040u, 66126958u), uvec4(117552241u, 68271214u, 67173488u, 116508780u),
uvec4(119655532u, 121749617u, 67223668u, 68227183u), uvec4(71420015u, 70320244u, 119657587u, 124899446u), uvec4(70373495u, 71374962u, 73520242u, 72420471u), uvec4(72473720u, 73473141u, 74571893u, 74519672u),
uvec4(110192729u, 111253604u, 126983258u, 128028770u), uvec4(129078375u, 130123875u, 111255654u, 131173477u), uvec4(110224474u, 128034916u, 127003751u, 130148450u), uvec4(129102949u, 131199075u, 114403450u, 120710249u),
uvec4(113364073u, 118614140u, 118600826u, 132246649u), uvec4(123859069u, 120715385u, 133297275u, 123847804u), uvec4(132250747u, 133290109u, 121750646u, 122812531u), uvec4(124901503u, 125959294u, 122806398u, 125951103u)
);

void meshTriIdx_torus_lowpoly_obj(int i, out int a, out int b, out int c)
{
    uvec4 q = meshTriData_torus_lowpoly_obj[i >> 2];
    int j = i & 3;
    uint t = j == 0 ? q.x : (j == 1 ? q.y : (j == 2 ? q.z : q.w));
    a = int(t & 1023u);
    b = int((t >> 10) & 1023u);
    c = int(t >> 20);
}

// Malla 'torus-lowpoly.obj': 16 clusters (caja, primer triángulo, cantidad)
const vec4 meshClusData_torus_lowpoly_obj[32] = vec4[](
vec4(-1.293431, -0.4, -1.293431, 0.0), vec4(-0.382683, 0.4, -0.274444, 16.0),
vec4(-1.4, -0.4, -0.707107, 16.0), vec4(-0.507107, 0.4, 0.0, 16.0),
vec4(-0.907107, -0.4, -1.4, 32.0), vec4(0.0, 0.4, -0.507107, 16.0),
vec4(-0.717157, -0.4, -0.92388, 48.0), vec4(0.0, 0.4, 0.0, 16.0),
vec4(-1.4, -0.4, 0.0, 64.0), vec4(-0.507107, 0.4, 0.707107, 16.0),
vec4(-1.293431, -0.4, 0.274444, 80.0), vec4(-0.382683, 0.4, 1.293431, 16.0),
vec4(-0.717157, -0.4, 0.0, 96.0), vec4(0.0, 0.4, 0.92388, 16.0),
vec4(-0.907107, -0.4, 0.507107, 112.0), vec4(0.0, 0.4, 1.4, 16.0),
vec4(0.0, -0.4, -1.4, 128.0), vec4(0.907107, 0.4, -0.507107, 16.0),
vec4(0.0, -0.4, -0.92388, 144.0), vec4(0.717157, 0.4, 0.0, 16.0),
vec4(0.382683, -0.4, -1.293431, 160.0), vec4(1.293431, 0.4, -0.274444, 16.0),
vec4(0.507107, -0.4, -0.707107, 176.0), vec4(1.4, 0.4, 0.0, 16.0),
vec4(0.0, -0.4, 0.0, 192.0), vec4(0.717157, 0.4, 0.92388, 16.0),
vec4(0.0, -0.4, 0.507107, 208.0), vec4(0.907107, 0.4, 1.4, 16.0),
vec4(0.507107, -0.4, 0.0, 224.0), vec4(1.4, 0.4, 0.707107, 16.0),
vec4(0.382683, -0.4, 0.274444, 240.0), vec4(1.293431, 0.4, 1.293431, 16.0)
);

void meshClus_torus_lowpoly_obj(int i, out vec3 mn, out vec3 mx, out int s, out int n)
{
    int k = 2 * i;
    vec4 d0 = meshClusData_torus_lowpoly_obj[k], d1 = meshClusData_torus_lowpoly_obj[k + 1];
    mn = d0.xyz;
    s = int(d0.w);
    mx = d1.xyz;
    n = int(d1.w);
}

// Malla 'torus-lowpoly.obj': cluster por donde arrancar en cada celda de 4x4x4 del bounding box
const ivec4 meshStartData_torus_lowpoly_obj[16] = ivec4[](
ivec4(0, 2, 8, 10), ivec4(0, 2, 8, 10), ivec4(0, 2, 8, 10), ivec4(0, 2, 8, 10),
ivec4(1, 3, 9, 11), ivec4(1, 3, 9, 11), ivec4(1, 3, 9, 11), ivec4(1, 3, 9, 11),
ivec4(4, 6, 12, 14), ivec4(4, 6, 12, 14), ivec4(4, 6, 12, 14), ivec4(4, 6, 12, 14),
ivec4(5, 7, 13, 15), ivec4(5, 7, 13, 15), ivec4(5, 7, 13, 15), ivec4(5, 7, 13, 15)
);

int meshStart_torus_lowpoly_obj(int i)
{
    ivec4 q = meshStartData_torus_lowpoly_obj[i >> 2];
    int j = i & 3;
    return j == 0 ? q.x : (j == 1 ? q.y : (j == 2 ? q.z : q.w));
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
    int n3 = 3 + ZERO;
    int nIt = 272 + ZERO;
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
    for (int i = ZERO; i < maxsteps + 5; i++)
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
void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uv = fragCoord/iResolution.xy - 0.5; 
    uv.x *= iResolution.x / iResolution.y; 
    vec3 from = vec3(0.0, 0.0, -10.0);
    vec3 dir = normalize(vec3(uv, 1.0));
    vec3 col = march(from, dir);
    fragColor = vec4(col, 1.0);
}