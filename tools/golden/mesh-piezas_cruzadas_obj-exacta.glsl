#version 300 es
precision highp float;
precision highp int;
precision highp sampler3D;

uniform float time;
uniform vec2 resolution;
uniform sampler2D backbuffer;
uniform highp sampler3D uMeshSdf_piezas_cruzadas_obj;
uniform highp sampler2D uMeshData_piezas_cruzadas_obj;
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

vec4 meshData_piezas_cruzadas_obj(int k)
{
    return texelFetch(uMeshData_piezas_cruzadas_obj, ivec2(k & 1023, k >> 10), 0);
}

float meshBoxD2_piezas_cruzadas_obj(vec3 p, int ni)
{
    vec3 q = max(max(meshData_piezas_cruzadas_obj(2 * ni).xyz - p, 0.0), p - meshData_piezas_cruzadas_obj(2 * ni + 1).xyz);
    return dot(q, q);
}

// Texel de la posición del vértice idx (el siguiente tiene su pseudo-normal)
int meshV_piezas_cruzadas_obj(float idx)
{
    return 1054 + 2 * int(idx + 0.5);
}

// Malla 'piezas-cruzadas.obj': triángulo más cercano debajo del nodo root del BVH (0 = toda la malla)
// Devuelve la distancia al cuadrado; bestCp, bestTri y bestFeat dicen dónde
float meshNearest_piezas_cruzadas_obj(vec3 p, int root, out vec3 bestCp, out int bestTri, out int bestFeat)
{
    int stack[48];
    int sp = 1;
    stack[0] = root;
    float best = 1e20;
    bestCp = p;
    bestTri = 0;
    bestFeat = 0;
    int itMax = 528 + int(min(time, 0.0)); // evita que el compilador desenrolle el bucle
    int leafMax = 4 + int(min(time, 0.0));
    for (int it = 0; it < 528; it++)
    {
        if (it >= itMax || sp == 0) break;
        sp--;
        int ni = stack[sp];
        vec4 n0 = meshData_piezas_cruzadas_obj(2 * ni);
        vec4 n1 = meshData_piezas_cruzadas_obj(2 * ni + 1);
        vec3 q = max(max(n0.xyz - p, 0.0), p - n1.xyz);
        if (dot(q, q) >= best) continue;
        int count = int(n1.w + 0.5);
        if (count > 0)
        {
            int start = int(n0.w + 0.5);
            for (int j = 0; j < 4; j++)
            {
                if (j >= count || j >= leafMax) break;
                vec4 ti = meshData_piezas_cruzadas_obj(1926 + 4 * (start + j));
                int feat;
                vec3 cp = meshClosestPt(p, meshData_piezas_cruzadas_obj(meshV_piezas_cruzadas_obj(ti.x)).xyz, meshData_piezas_cruzadas_obj(meshV_piezas_cruzadas_obj(ti.y)).xyz, meshData_piezas_cruzadas_obj(meshV_piezas_cruzadas_obj(ti.z)).xyz, feat);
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
            bool leftFirst = meshBoxD2_piezas_cruzadas_obj(p, l) < meshBoxD2_piezas_cruzadas_obj(p, r);
            stack[sp] = leftFirst ? r : l;
            stack[sp + 1] = leftFirst ? l : r;
            sp += 2;
        }
    }
    return best;
}

// Lado del punto según la pseudo-normal del elemento más cercano (>= 0: afuera)
// (vértice: texel siguiente a su posición; arista: texels 1..3 del triángulo)
float meshSide_piezas_cruzadas_obj(vec3 p, vec3 cp, int tri, int feat)
{
    int k = 1926 + 4 * tri;
    vec4 ti = meshData_piezas_cruzadas_obj(k);
    int ia = meshV_piezas_cruzadas_obj(ti.x), ib = meshV_piezas_cruzadas_obj(ti.y), ic = meshV_piezas_cruzadas_obj(ti.z);
    vec3 a = meshData_piezas_cruzadas_obj(ia).xyz;
    vec3 n = feat == 0 ? cross(meshData_piezas_cruzadas_obj(ib).xyz - a, meshData_piezas_cruzadas_obj(ic).xyz - a)
           : feat <= 3 ? meshData_piezas_cruzadas_obj((feat == 1 ? ia : feat == 2 ? ib : ic) + 1).xyz
           : meshData_piezas_cruzadas_obj(k + feat - 3).xyz;
    return dot(p - cp, n);
}

// Malla 'piezas-cruzadas.obj': distancia exacta a 856 triángulos (BVH de 527 nodos en textura)
// p en coordenadas del editor
float meshExact_piezas_cruzadas_obj(vec3 p)
{
    vec3 bestCp;
    int bestTri, bestFeat;
    float best = meshNearest_piezas_cruzadas_obj(p, 0, bestCp, bestTri, bestFeat);
    int k = 1926 + 4 * bestTri;
    vec4 ti = meshData_piezas_cruzadas_obj(k);
    int ia = meshV_piezas_cruzadas_obj(ti.x), ib = meshV_piezas_cruzadas_obj(ti.y), ic = meshV_piezas_cruzadas_obj(ti.z);
    vec3 a = meshData_piezas_cruzadas_obj(ia).xyz;
    vec3 b = meshData_piezas_cruzadas_obj(ib).xyz;
    vec3 c = meshData_piezas_cruzadas_obj(ic).xyz;
    float dist = (meshSide_piezas_cruzadas_obj(p, bestCp, bestTri, bestFeat) >= 0.0 ? 1.0 : -1.0) * sqrt(best);
    // 4 piezas cerradas que se cruzan (tabla en el texel 5350): si la del triángulo más
    // cercano es una (ti.w = su número), p puede estar adentro de otra aunque su cara diga "afuera"
    // (cara enterrada). Adentro de cualquiera = adentro; módulo: la mayor profundidad (cota inferior)
    int slot = int(ti.w + 0.5);
    if (slot > 0)
    {
        bool inside = dist < 0.0;
        float mag = abs(dist);
        int nq = 4 + int(min(time, 0.0));
        for (int q = 0; q < 4; q++)
        {
            if (q >= nq) break;
            if (q + 1 == slot) continue;
            vec4 e0 = meshData_piezas_cruzadas_obj(5350 + 2 * q);
            vec4 e1 = meshData_piezas_cruzadas_obj(5350 + 2 * q + 1);
            if (any(lessThan(p, e0.xyz)) || any(greaterThan(p, e1.xyz))) continue;
            vec3 qCp;
            int qTri, qFeat;
            float qd2 = meshNearest_piezas_cruzadas_obj(p, int(e0.w + 0.5), qCp, qTri, qFeat);
            if (meshSide_piezas_cruzadas_obj(p, qCp, qTri, qFeat) < 0.0) { inside = true; mag = max(mag, sqrt(qd2)); }
        }
        dist = inside ? -mag : mag;
    }
    return dist;
}

float sdMesh_piezas_cruzadas_obj(vec3 p)
{
    // Malla 'piezas-cruzadas.obj': exacta cerca de la superficie, grilla 29x14x32 (R32F) de lejos
    const vec3 gmin = vec3(-2.411613, -1.119677, -2.670000);
    const vec3 gsize = vec3(4.823226, 2.239355, 5.340000);
    const vec3 res = vec3(29.0, 14.0, 32.0);
    vec3 q = clamp(p, gmin, gmin + gsize);
    // Fuera de la grilla: distancia a la caja de la malla (cota inferior; la malla está adentro)
    if (q != p) return length(max(abs(p) - vec3(1.900000, 0.6000000, 2.225000), 0.0));
    vec3 g = (q - gmin) / gsize * (res - 1.0);
    ivec3 i = ivec3(min(floor(g), res - 2.0));
    vec3 f = g - vec3(i);
    float c000 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i, 0).r;
    float c100 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(1, 0, 0), 0).r;
    float c010 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(0, 1, 0), 0).r;
    float c110 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(1, 1, 0), 0).r;
    float c001 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(0, 0, 1), 0).r;
    float c101 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(1, 0, 1), 0).r;
    float c011 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(0, 1, 1), 0).r;
    float c111 = texelFetch(uMeshSdf_piezas_cruzadas_obj, i + ivec3(1, 1, 1), 0).r;
    float d = mix(mix(mix(c000, c100, f.x), mix(c010, c110, f.x), f.y),
                  mix(mix(c001, c101, f.x), mix(c011, c111, f.x), f.y), f.z);
    // Lejos de la superficie la grilla alcanza: se acerca a cero por la holgura (√3·vóxel)
    const float slack = 0.2983682;
    if (abs(d) > 2.0 * slack) return d - sign(d) * slack;
    return meshExact_piezas_cruzadas_obj(p + vec3(0.4000000, 0.000000, 0.7250000));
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
    // --- [SDF #1: piezas_cruzadas_obj (Mesh SDF (exacta: BVH en textura + grilla))] ---
    vec3 p1 = p;
    float geo1 = sdMesh_piezas_cruzadas_obj(p1);
    vec3 col1 = vec3(1.0, 0.7451, 0.0431);
    float d = geo1;
    objcol = col1;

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