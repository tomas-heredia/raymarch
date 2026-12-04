#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;

uniform float time;
uniform vec2 resolution;
uniform sampler2D backbuffer;
uniform highp sampler3D uMeshSdf_toro;
uniform highp sampler2D uMeshData_toro;
uniform highp sampler3D uMeshSdf_ele;
uniform highp sampler2D uMeshData_ele;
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
    return dist;
}

float sdMesh_toro(vec3 p)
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
    // Mezcla suave de radio 0.3 (unidades de la malla): exacta también dentro de ese radio,
    // para que la mezcla no tome el gradiente facetado de la grilla
    if (abs(d) > 2.0 * slack + 0.3000000) return d - sign(d) * slack;
    return meshExact_toro(p + vec3(0.000000, 0.000000, 0.000000));
}

vec4 meshData_ele(int k)
{
    return texelFetch(uMeshData_ele, ivec2(k & 1023, k >> 10), 0);
}

float meshBoxD2_ele(vec3 p, int ni)
{
    vec3 q = max(max(meshData_ele(2 * ni).xyz - p, 0.0), p - meshData_ele(2 * ni + 1).xyz);
    return dot(q, q);
}

// Texel de la posición del vértice idx (el siguiente tiene su pseudo-normal)
int meshV_ele(float idx)
{
    return 30 + 2 * int(idx + 0.5);
}

// Malla 'l-shape.obj': triángulo más cercano debajo del nodo root del BVH (0 = toda la malla)
// Devuelve la distancia al cuadrado; bestCp, bestTri y bestFeat dicen dónde
float meshNearest_ele(vec3 p, int root, out vec3 bestCp, out int bestTri, out int bestFeat)
{
    int stack[48];
    int sp = 1;
    stack[0] = root;
    float best = 1e20;
    bestCp = p;
    bestTri = 0;
    bestFeat = 0;
    int itMax = 16 + int(min(time, 0.0)); // evita que el compilador desenrolle el bucle
    int leafMax = 4 + int(min(time, 0.0));
    for (int it = 0; it < 16; it++)
    {
        if (it >= itMax || sp == 0) break;
        sp--;
        int ni = stack[sp];
        vec4 n0 = meshData_ele(2 * ni);
        vec4 n1 = meshData_ele(2 * ni + 1);
        vec3 q = max(max(n0.xyz - p, 0.0), p - n1.xyz);
        if (dot(q, q) >= best) continue;
        int count = int(n1.w + 0.5);
        if (count > 0)
        {
            int start = int(n0.w + 0.5);
            for (int j = 0; j < 4; j++)
            {
                if (j >= count || j >= leafMax) break;
                vec4 ti = meshData_ele(54 + 4 * (start + j));
                int feat;
                vec3 cp = meshClosestPt(p, meshData_ele(meshV_ele(ti.x)).xyz, meshData_ele(meshV_ele(ti.y)).xyz, meshData_ele(meshV_ele(ti.z)).xyz, feat);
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
            bool leftFirst = meshBoxD2_ele(p, l) < meshBoxD2_ele(p, r);
            stack[sp] = leftFirst ? r : l;
            stack[sp + 1] = leftFirst ? l : r;
            sp += 2;
        }
    }
    return best;
}

// Lado del punto según la pseudo-normal del elemento más cercano (>= 0: afuera)
// (vértice: texel siguiente a su posición; arista: texels 1..3 del triángulo)
float meshSide_ele(vec3 p, vec3 cp, int tri, int feat)
{
    int k = 54 + 4 * tri;
    vec4 ti = meshData_ele(k);
    int ia = meshV_ele(ti.x), ib = meshV_ele(ti.y), ic = meshV_ele(ti.z);
    vec3 a = meshData_ele(ia).xyz;
    vec3 n = feat == 0 ? cross(meshData_ele(ib).xyz - a, meshData_ele(ic).xyz - a)
           : feat <= 3 ? meshData_ele((feat == 1 ? ia : feat == 2 ? ib : ic) + 1).xyz
           : meshData_ele(k + feat - 3).xyz;
    return dot(p - cp, n);
}

// Malla 'l-shape.obj': distancia exacta a 20 triángulos (BVH de 15 nodos en textura)
// p en coordenadas del editor
float meshExact_ele(vec3 p)
{
    vec3 bestCp;
    int bestTri, bestFeat;
    float best = meshNearest_ele(p, 0, bestCp, bestTri, bestFeat);
    int k = 54 + 4 * bestTri;
    vec4 ti = meshData_ele(k);
    int ia = meshV_ele(ti.x), ib = meshV_ele(ti.y), ic = meshV_ele(ti.z);
    vec3 a = meshData_ele(ia).xyz;
    vec3 b = meshData_ele(ib).xyz;
    vec3 c = meshData_ele(ic).xyz;
    float dist = (meshSide_ele(p, bestCp, bestTri, bestFeat) >= 0.0 ? 1.0 : -1.0) * sqrt(best);
    return dist;
}

float sdMesh_ele(vec3 p)
{
    // Malla 'l-shape.obj': exacta cerca de la superficie, grilla 24x32x15 (R32F) de lejos
    const vec3 gmin = vec3(-1.335484, -1.800000, -0.8129032);
    const vec3 gsize = vec3(2.670968, 3.600000, 1.625806);
    const vec3 res = vec3(24.0, 32.0, 15.0);
    vec3 q = clamp(p, gmin, gmin + gsize);
    // Fuera de la grilla: distancia a la caja de la malla (cota inferior; la malla está adentro)
    if (q != p) return length(max(abs(p) - vec3(1.000000, 1.500000, 0.5000000), 0.0));
    vec3 g = (q - gmin) / gsize * (res - 1.0);
    ivec3 i = ivec3(min(floor(g), res - 2.0));
    vec3 f = g - vec3(i);
    float c000 = texelFetch(uMeshSdf_ele, i, 0).r;
    float c100 = texelFetch(uMeshSdf_ele, i + ivec3(1, 0, 0), 0).r;
    float c010 = texelFetch(uMeshSdf_ele, i + ivec3(0, 1, 0), 0).r;
    float c110 = texelFetch(uMeshSdf_ele, i + ivec3(1, 1, 0), 0).r;
    float c001 = texelFetch(uMeshSdf_ele, i + ivec3(0, 0, 1), 0).r;
    float c101 = texelFetch(uMeshSdf_ele, i + ivec3(1, 0, 1), 0).r;
    float c011 = texelFetch(uMeshSdf_ele, i + ivec3(0, 1, 1), 0).r;
    float c111 = texelFetch(uMeshSdf_ele, i + ivec3(1, 1, 1), 0).r;
    float d = mix(mix(mix(c000, c100, f.x), mix(c010, c110, f.x), f.y),
                  mix(mix(c001, c101, f.x), mix(c011, c111, f.x), f.y), f.z);
    // Lejos de la superficie la grilla alcanza: se acerca a cero por la holgura (√3·vóxel)
    const float slack = 0.2011471;
    // Mezcla suave de radio 0.6 (unidades de la malla): exacta también dentro de ese radio,
    // para que la mezcla no tome el gradiente facetado de la grilla
    if (abs(d) > 2.0 * slack + 0.6000000) return d - sign(d) * slack;
    return meshExact_ele(p + vec3(1.000000, 1.500000, 0.5000000));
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
    float geo1 = sdMesh_toro(p1);
    vec3 col1 = vec3(1.0, 0.7451, 0.0431);
    float d = geo1;
    objcol = col1;

    // --- [SDF #2: L (Mesh SDF (exacta: BVH en textura + grilla))] ---
    vec3 p2 = p;
    p2 -= vec3(0.3, 0.0, 0.0);
    float geo2 = sdMesh_ele(p2 / vec3(0.5000000, 1.000000, 1.000000)) * 0.5000000;
    vec3 col2 = vec3(1.0, 0.2, 0.4);
    float d_prev_1 = d;
    float h_1 = clamp(0.5 + 0.5 * (d_prev_1 - geo2) / (0.3 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo2, 0.3);
    objcol = mix(objcol, col2, h_1);

    // Factor de paso 1.0 (no 0.6): la escena es solo mallas con distancia exacta
    return d;
}

// FUNCION NORMAL
vec3 normal(vec3 p)
{
    vec3 n = vec3(0.0);
    int n4 = 4 + int(min(time, 0.0)); // siempre 4: evita que el compilador desenrolle el bucle
    for (int i = 0; i < 4; i++)
    {
        if (i >= n4) break;
        vec3 e = (i == 0) ? vec3(1.0, -1.0, -1.0) : (i == 1) ? vec3(-1.0, -1.0, 1.0) : (i == 2) ? vec3(-1.0, 1.0, -1.0) : vec3(1.0, 1.0, 1.0);
        n += e * de(p + e * det);
    }
    return normalize(n);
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