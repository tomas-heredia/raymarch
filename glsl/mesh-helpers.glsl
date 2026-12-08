// ============================================================================
// Helpers GLSL de las mallas (js/shader-mesh.js): fijos, sin datos de la malla.
// Cada bloque "// @NOMBRE" es la constante con ese nombre en js/shader-mesh.js.
// El texto va al shader byte por byte (lo comprueban los goldens): no reformatear ni sacar
// espacios al final de línea. Formato: ver js/glsl-sources.js.
// ============================================================================

// @MESH_TRI_HELPER
// atan2 aproximado (error ~0.01 rad), suficiente para el winding number
float meshAtan2(float y, float x)
{
    float ax = abs(x), ay = abs(y);
    float a = min(ax, ay) / max(max(ax, ay), 1e-20);
    float s = a * a;
    float r = ((-0.0464964749 * s + 0.15931422) * s - 0.327622764) * s * a + a;
    r = ay > ax ? 1.57079637 - r : r;
    r = x < 0.0 ? 3.14159274 - r : r;
    return y < 0.0 ? -r : r;
}

// Triángulo de malla: acumula distancia^2 mínima (iq udTriangle) y ángulo sólido (winding number)
void meshTri(vec3 p, vec3 a, vec3 b, vec3 c, inout float d2, inout float w)
{
    vec3 ba = b - a; vec3 pa = p - a;
    vec3 cb = c - b; vec3 pb = p - b;
    vec3 ac = a - c; vec3 pc = p - c;
    vec3 nor = cross(ba, ac);
    float t;
    if (sign(dot(cross(ba, nor), pa)) + sign(dot(cross(cb, nor), pb)) + sign(dot(cross(ac, nor), pc)) < 2.0)
    {
        vec3 e1 = ba * clamp(dot(ba, pa) / dot(ba, ba), 0.0, 1.0) - pa;
        vec3 e2 = cb * clamp(dot(cb, pb) / dot(cb, cb), 0.0, 1.0) - pb;
        vec3 e3 = ac * clamp(dot(ac, pc) / dot(ac, ac), 0.0, 1.0) - pc;
        t = min(min(dot(e1, e1), dot(e2, e2)), dot(e3, e3));
    }
    else
    {
        float h = dot(nor, pa);
        t = h * h / dot(nor, nor);
    }
    d2 = min(d2, t);
    float la = length(pa), lb = length(pb), lc = length(pc);
    w += 2.0 * meshAtan2(dot(pa, cross(pb, pc)), la * lb * lc + dot(pa, pb) * lc + dot(pa, pc) * lb + dot(pb, pc) * la);
}

// @NORMAL_LOOP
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

// @NORMAL_LOOP_SMOOTH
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

// @MESH_SMOOTH_HELPER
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

// @MESH_EXACT_HELPER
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
