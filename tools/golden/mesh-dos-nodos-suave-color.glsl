#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;

uniform float time;
uniform vec2 resolution;
uniform sampler2D backbuffer;
uniform highp sampler3D uMeshSdf_toro;
uniform highp sampler2D uMeshData_toro;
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

// Sombreado suave de 'torus-lowpoly.obj': lo anotado en el centro de normal() (coordenadas locales)
vec3 meshP0_toro;
vec3 meshN_toro;
float meshD0_toro;

// Color de 'torus-lowpoly.obj' en el punto anotado (centro de normal())
vec3 meshCol_toro = vec3(0.8, 0.8, 0.8);

vec4 meshData_toro(int k)
{
    return texelFetch(uMeshData_toro, ivec2(k & 1023, k >> 10), 0);
}

float meshBoxD2_toro(vec3 p, int ni)
{
    vec3 q = max(max(meshData_toro(2 * ni).xyz - p, 0.0), p - meshData_toro(2 * ni + 1).xyz);
    return dot(q, q);
}

// Texel de la posición del vértice idx (el siguiente tiene su pseudo-normal)
int meshV_toro(float idx)
{
    return 254 + 2 * int(idx + 0.5);
}

// Malla 'torus-lowpoly.obj': triángulo más cercano debajo del nodo root del BVH (0 = toda la malla)
// Devuelve la distancia al cuadrado; bestCp, bestTri y bestFeat dicen dónde
float meshNearest_toro(vec3 p, int root, out vec3 bestCp, out int bestTri, out int bestFeat)
{
    int stack[48];
    int sp = 1;
    stack[0] = root;
    float best = 1e20;
    bestCp = p;
    bestTri = 0;
    bestFeat = 0;
    int itMax = 128 + int(min(time, 0.0)); // evita que el compilador desenrolle el bucle
    int leafMax = 4 + int(min(time, 0.0));
    for (int it = 0; it < 128; it++)
    {
        if (it >= itMax || sp == 0) break;
        sp--;
        int ni = stack[sp];
        vec4 n0 = meshData_toro(2 * ni);
        vec4 n1 = meshData_toro(2 * ni + 1);
        vec3 q = max(max(n0.xyz - p, 0.0), p - n1.xyz);
        if (dot(q, q) >= best) continue;
        int count = int(n1.w + 0.5);
        if (count > 0)
        {
            int start = int(n0.w + 0.5);
            for (int j = 0; j < 4; j++)
            {
                if (j >= count || j >= leafMax) break;
                vec4 ti = meshData_toro(510 + 4 * (start + j));
                int feat;
                vec3 cp = meshClosestPt(p, meshData_toro(meshV_toro(ti.x)).xyz, meshData_toro(meshV_toro(ti.y)).xyz, meshData_toro(meshV_toro(ti.z)).xyz, feat);
                vec3 d = p - cp;
                float d2 = dot(d, d);
                if (d2 < best) { best = d2; bestCp = cp; bestTri = start + j; bestFeat = feat; }
            }
        }
        else
        {
            // Primero el hijo más cercano (se apila último)
            int l = ni + 1;
            int r = int(n0.w + 0.5);
            bool leftFirst = meshBoxD2_toro(p, l) < meshBoxD2_toro(p, r);
            stack[sp] = leftFirst ? r : l;
            stack[sp + 1] = leftFirst ? l : r;
            sp += 2;
        }
    }
    return best;
}

// Lado del punto según la pseudo-normal del elemento más cercano (>= 0: afuera)
// (vértice: texel siguiente a su posición; arista: texels 1..3 del triángulo)
float meshSide_toro(vec3 p, vec3 cp, int tri, int feat)
{
    int k = 510 + 4 * tri;
    vec4 ti = meshData_toro(k);
    int ia = meshV_toro(ti.x), ib = meshV_toro(ti.y), ic = meshV_toro(ti.z);
    vec3 a = meshData_toro(ia).xyz;
    vec3 n = feat == 0 ? cross(meshData_toro(ib).xyz - a, meshData_toro(ic).xyz - a)
           : feat <= 3 ? meshData_toro((feat == 1 ? ia : feat == 2 ? ib : ic) + 1).xyz
           : meshData_toro(k + feat - 3).xyz;
    return dot(p - cp, n);
}

// Malla 'torus-lowpoly.obj': distancia exacta a 256 triángulos (BVH de 127 nodos en textura)
// p en coordenadas del editor
float meshExact_toro(vec3 p)
{
    vec3 bestCp;
    int bestTri, bestFeat;
    float best = meshNearest_toro(p, 0, bestCp, bestTri, bestFeat);
    int k = 510 + 4 * bestTri;
    vec4 ti = meshData_toro(k);
    int ia = meshV_toro(ti.x), ib = meshV_toro(ti.y), ic = meshV_toro(ti.z);
    vec3 a = meshData_toro(ia).xyz;
    vec3 b = meshData_toro(ib).xyz;
    vec3 c = meshData_toro(ic).xyz;
    float dist = (meshSide_toro(p, bestCp, bestTri, bestFeat) >= 0.0 ? 1.0 : -1.0) * sqrt(best);
    // Centro de normal(): pseudo-normales de los vértices interpoladas en el punto más cercano
    if (meshNrmMode == 1) meshN_toro = meshNrmBlend(p, bestCp, dist, meshSmoothN(bestCp, a, b, c, meshData_toro(ia + 1).xyz, meshData_toro(ib + 1).xyz, meshData_toro(ic + 1).xyz, -2.0));
    // Color del archivo: sRGB por esquina (texels 0..2 del triángulo)
    if (meshNrmMode == 1)
    {
        vec3 bw = meshBary(bestCp, a, b, c);
        vec3 col = vec3(0.0);
        for (int i = 0; i < 3; i++) col += bw[i] * meshData_toro(k + 0 + i).rgb;
        meshCol_toro = col;
    }
    return dist;
}

float sdMeshBase_toro(vec3 p)
{
    // Malla 'torus-lowpoly.obj': exacta cerca de la superficie, grilla 32x14x32 (R32F) de lejos
    const vec3 gmin = vec3(-1.680000, -0.7045161, -1.680000);
    const vec3 gsize = vec3(3.360000, 1.409032, 3.360000);
    const vec3 res = vec3(32.0, 14.0, 32.0);
    vec3 q = clamp(p, gmin, gmin + gsize);
    // Fuera de la grilla: distancia a la caja de la malla (cota inferior; la malla está adentro)
    if (q != p) return length(max(abs(p) - vec3(1.400000, 0.4000000, 1.400000), 0.0));
    vec3 g = (q - gmin) / gsize * (res - 1.0);
    ivec3 i = ivec3(min(floor(g), res - 2.0));
    vec3 f = g - vec3(i);
    float c000 = texelFetch(uMeshSdf_toro, i, 0).r;
    float c100 = texelFetch(uMeshSdf_toro, i + ivec3(1, 0, 0), 0).r;
    float c010 = texelFetch(uMeshSdf_toro, i + ivec3(0, 1, 0), 0).r;
    float c110 = texelFetch(uMeshSdf_toro, i + ivec3(1, 1, 0), 0).r;
    float c001 = texelFetch(uMeshSdf_toro, i + ivec3(0, 0, 1), 0).r;
    float c101 = texelFetch(uMeshSdf_toro, i + ivec3(1, 0, 1), 0).r;
    float c011 = texelFetch(uMeshSdf_toro, i + ivec3(0, 1, 1), 0).r;
    float c111 = texelFetch(uMeshSdf_toro, i + ivec3(1, 1, 1), 0).r;
    float d = mix(mix(mix(c000, c100, f.x), mix(c010, c110, f.x), f.y),
                  mix(mix(c001, c101, f.x), mix(c011, c111, f.x), f.y), f.z);
    // Lejos de la superficie la grilla alcanza: se acerca a cero por la holgura (√3·vóxel)
    const float slack = 0.1877373;
    // Mezcla suave de radio 0.2 (unidades de la malla): exacta también dentro de ese radio,
    // para que la mezcla no tome el gradiente facetado de la grilla
    if (abs(d) > 2.0 * slack + 0.2000000) return d - sign(d) * slack;
    return meshExact_toro(p + vec3(0.000000, 0.000000, 0.000000));
}

float sdMesh_toro(vec3 p)
{
    // Tetraedro de normal(): plano congelado (gradiente = normal suave), sin buscar
    if (meshNrmMode == 2) return meshD0_toro + dot(p - meshP0_toro, meshN_toro);
    if (meshNrmMode == 1) meshN_toro = vec3(0.0); // lejos de la superficie no se busca: sin normal
    if (meshNrmMode == 1) meshCol_toro = vec3(0.8, 0.8, 0.8); // lejos: color medio
    float d = sdMeshBase_toro(p);
    if (meshNrmMode == 1) { meshP0_toro = p; meshD0_toro = d; }
    return d;
}

// Nodo #1 'toro': su propia anotación de la malla 'toro' (que está en varios nodos)
vec3 meshP0_toro_1;
vec3 meshN_toro_1;
float meshD0_toro_1 = 1e20;
vec3 meshCol_toro_1 = vec3(0.8, 0.8, 0.8);

float sdMesh_toro_1(vec3 p)
{
    if (meshNrmMode == 2) return meshD0_toro_1 + dot(p - meshP0_toro_1, meshN_toro_1);
    float d = sdMesh_toro(p);
    if (meshNrmMode == 1)
    {
        meshP0_toro_1 = meshP0_toro;
        meshD0_toro_1 = meshD0_toro;
        meshN_toro_1 = meshN_toro;
        meshCol_toro_1 = meshCol_toro;
    }
    return d;
}

// Nodo #2 'toro 2': su propia anotación de la malla 'toro' (que está en varios nodos)
vec3 meshP0_toro_2;
vec3 meshN_toro_2;
float meshD0_toro_2 = 1e20;
vec3 meshCol_toro_2 = vec3(0.8, 0.8, 0.8);

float sdMesh_toro_2(vec3 p)
{
    if (meshNrmMode == 2) return meshD0_toro_2 + dot(p - meshP0_toro_2, meshN_toro_2);
    float d = sdMesh_toro(p);
    if (meshNrmMode == 1)
    {
        meshP0_toro_2 = meshP0_toro;
        meshD0_toro_2 = meshD0_toro;
        meshN_toro_2 = meshN_toro;
        meshCol_toro_2 = meshCol_toro;
    }
    return d;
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
    // --- [SDF #1: toro (Mesh SDF (exacta: BVH en textura + grilla))] ---
    vec3 p1 = p;
    float geo1 = sdMesh_toro_1(p1);
    vec3 col1 = meshCol_toro_1; // colores del archivo
    float d = geo1;
    objcol = col1;

    // --- [SDF #2: toro 2 (Mesh SDF (exacta: BVH en textura + grilla))] ---
    vec3 p2 = p;
    p2 -= vec3(2.0, 0.0, 0.0);
    float geo2 = sdMesh_toro_2(p2);
    vec3 col2 = meshCol_toro_2; // colores del archivo
    float d_prev_1 = d;
    float h_1 = clamp(0.5 + 0.5 * (d_prev_1 - geo2) / (0.2 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo2, 0.2);
    objcol = mix(objcol, col2, h_1);

    // Factor de paso 1.0 (no 0.6): la escena es solo mallas con distancia exacta
    return d;
}

// FUNCION NORMAL
vec3 normal(vec3 p)
{
    // Vuelta 0: las mallas con sombreado suave anotan su normal interpolada en p (meshNrmMode 1).
    // Vueltas 1..4: tetraedro; esas mallas devuelven su plano congelado (meshNrmMode 2).
    vec3 n = vec3(0.0);
    int n5 = 5 + int(min(time, 0.0)); // siempre 5: evita que el compilador desenrolle el bucle
    for (int i = 0; i < 5; i++)
    {
        if (i >= n5) break;
        meshNrmMode = i == 0 ? 1 : 2;
        vec3 e = (i == 0) ? vec3(0.0) : (i == 1) ? vec3(1.0, -1.0, -1.0) : (i == 2) ? vec3(-1.0, -1.0, 1.0) : (i == 3) ? vec3(-1.0, 1.0, -1.0) : vec3(1.0, 1.0, 1.0);
        n += e * de(p + e * det);
    }
    meshNrmMode = 0;
    return normalize(n);
}

// FUNCION SHADE
vec3 shade(vec3 p, vec3 dir) {
    vec3 lightdir = normalize(vec3(1.5, 1.0, -1.0)); 
    vec3 n = normal(p); // primero: anota el color de las mallas con colores del archivo
    vec3 col = objcol;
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