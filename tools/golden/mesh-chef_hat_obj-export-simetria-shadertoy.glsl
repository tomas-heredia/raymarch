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

// Malla 'chef_hat.obj': 92 vértices (posición + pseudo-normal), espacio local (origen = centro del bounding box)
const vec4 meshVertData_chef_hat_obj[138] = vec4[](
vec4(-0.34441647, -0.560441, -0.11190753, 0.0), vec4(-1.0, 0.0, -0.21286047, -0.560441), vec4(-0.29297853, 0.0, -1.0, 0.0),
vec4(5.364418e-7, -0.560441, 4.7683716e-7, 0.0), vec4(-1.0, 0.0, 5.364418e-7, -0.560441), vec4(-0.36214054, 0.0, -1.0, 0.0),
vec4(0.21286154, -0.560441, -0.29297853, 0.0), vec4(-1.0, 0.0, 0.34441754, -0.560441), vec4(-0.11190753, 0.0, -1.0, 0.0),
vec4(0.34441754, -0.560441, 0.11190848, 0.0), vec4(-1.0, 0.0, 0.8957415, -0.560441), vec4(-0.11190753, -0.721705, -0.689867, 0.056798),
vec4(0.86875755, -0.560441, 0.28227648, -0.70298), vec4(-0.673534, -0.228411, 0.79044855, -0.560441), vec4(0.4359685, -0.617259, -0.689866, -0.378255),
vec4(0.8957415, -0.560441, 0.11190848, -0.721705), vec4(-0.689866, -0.0568001, 0.86875755, -1.109995), vec4(0.28227648, -0.635402, -0.74407, -0.206454),
vec4(0.79044855, -1.109995, 0.4359685, -0.587075), vec4(-0.725201, -0.359758, 0.79044855, -1.060298), vec4(0.4359685, -0.852641, 0.0, -0.522497),
vec4(0.86875755, -1.060298, 0.28227648, -0.951057), vec4(0.0, -0.309015, 0.79044855, -0.609975), vec4(0.4359685, -0.852641, 0.0, -0.522497),
vec4(0.86875755, -0.609975, 0.28227648, -0.951057), vec4(0.0, -0.309015, 0.95105755, -1.109995), vec4(0.30901748, 0.0, -1.0, 0.0),
vec4(0.8604555, -1.109995, 0.48683247, 0.0), vec4(-1.0, 0.0, 0.8957415, -1.109995), vec4(0.11190848, -0.686415, -0.725201, -0.0540227),
vec4(0.8957415, -1.060298, 0.11190848, -0.996917), vec4(0.0, -0.0784601, 0.8957415, -0.609975), vec4(0.11190848, -0.996917, 0.0, -0.0784601),
vec4(0.8957415, -1.109995, -0.11190753, -0.686416), vec4(-0.7252, 0.0540208, 0.8957415, -1.060298), vec4(-0.11190753, -0.996917, 0.0, 0.0784572),
vec4(0.8957415, -0.609975, -0.11190753, -0.996917), vec4(0.0, 0.0784572, 0.95105755, -0.376623), vec4(0.30901748, 0.6354, 0.744072, 0.206455),
vec4(0.8604555, -0.376623, 0.48683247, 0.587075), vec4(0.7252, 0.359761, 0.8789535, -0.376623), vec4(0.5002715, 0.617257, 0.689866, 0.378256),
vec4(0.9728025, -1.109995, 0.31608248, 0.70298), vec4(-0.673533, 0.228412, 0.8789535, -1.109995), vec4(0.5002715, 0.617257, -0.689866, 0.378256),
vec4(0.9728025, -1.0816, 0.31608248, 0.951056), vec4(0.0, 0.309017, 0.8789535, -1.0816), vec4(0.5002715, 0.85264, 0.0, 0.522499),
vec4(0.98227656, -1.109995, 0.11190848, 0.0), vec4(-1.0, 0.0, 0.98227656, -1.109995), vec4(-0.11190753, 0.0, -1.0, 0.0),
vec4(1.0051405, -1.109995, 0.11190848, 0.721705), vec4(-0.689866, 0.0567995, 1.0051405, -1.109995), vec4(-0.11190753, 0.721705, -0.689866, -0.0567992),
vec4(1.0051405, -1.0816, 0.11190848, 0.996917), vec4(0.0, 0.0784592, 1.0051405, -1.0816), vec4(-0.11190753, 0.996917, 0.0, -0.0784588),
vec4(0.9728025, -0.514464, 0.31608248, 0.951056), vec4(0.0, 0.309017, 1.0051405, -0.514464), vec4(0.11190848, 0.996917, 0.0, 0.0784592),
vec4(1.0051405, -0.514464, -0.11190753, 0.996917), vec4(0.0, -0.0784588, 0.8789535, -0.514464), vec4(0.5002715, 0.85264, 0.0, 0.522499),
vec4(0.9728025, -0.376623, 0.31608248, 0.70298), vec4(0.673533, 0.228412, 1.0051405, -0.376623), vec4(0.11190848, 0.721705, 0.689866, 0.0567995),
vec4(1.0051405, -0.376623, -0.11190753, 0.721705), vec4(0.689866, -0.0567992, 0.98227656, -0.376623), vec4(0.11190848, 0.686415, 0.7252, 0.0540221),
vec4(0.98227656, -0.376623, -0.11190753, 0.686415), vec4(0.7252, -0.0540221, 0.98227656, -0.363093), vec4(-0.11190753, 0.996548, 0.0275109, -0.0783313),
vec4(0.95105755, -0.363093, 0.30901748, 0.902856), vec4(0.31431, 0.29336, 0.98227656, -0.363093), vec4(0.11190848, 0.996611, 0.0255313, 0.0781993),
vec4(0.8604555, -0.363093, 0.48683247, 0.852301), vec4(0.0254578, 0.522432, 0.85922056, -0.33296698), vec4(0.48590547, 0.838946, -0.230707, 0.492894),
vec4(0.9807345, -0.33296698, 0.11191948, 0.966859), vec4(-0.239923, 0.0872983, 0.98061055, -0.33296698), vec4(-0.11189652, 0.968811, -0.228839, -0.0950714),
vec4(0.82438755, -0.33296698, 0.2678595, 0.884888), vec4(0.382058, 0.266467, 0.9338635, -0.33296698), vec4(0.32398146, 0.932666, 0.150692, -0.327759),
vec4(0.94594353, -0.33296698, 0.28680548, 0.539601), vec4(0.190979, 0.819974, 1.1630385, 0.43612), vec4(0.3778945, 0.920942, -0.273602, 0.277504),
vec4(0.97311056, 1.043547, 0.56868047, 0.298338), vec4(0.936821, 0.182651, 1.0349495, 1.043547), vec4(0.44731447, 0.333579, 0.930969, 0.1484),
vec4(0.86405754, 1.109995, 0.28074947, 0.147167), vec4(0.987955, 0.0478171, 1.0754876, 1.043547), vec4(0.3494475, 0.422581, 0.900279, 0.104512),
vec4(0.78704256, 1.109995, 0.43349448, 0.126431), vec4(0.989031, 0.0763688, 1.1215246, 1.043547), vec4(0.11190848, 0.34872, 0.936821, 0.0275904),
vec4(0.8915315, 1.109995, 0.11190848, 0.147173), vec4(0.989031, 0.012531, 0.89153254, 1.109995), vec4(-0.11190753, 0.147174, 0.989031, -0.0125311),
vec4(-0.21286047, 1.109995, -0.29297853, 0.0), vec4(1.0, 0.0, -0.34441647, 1.109995), vec4(-0.11190753, 0.0, 1.0, 0.0),
vec4(5.364418e-7, 1.109995, 4.7683716e-7, 0.0), vec4(1.0, 0.0, 5.364418e-7, 1.109995), vec4(-0.36214054, 0.0, 1.0, 0.0),
vec4(0.21286154, 1.109995, -0.29297853, 0.0), vec4(1.0, 0.0, 0.34441754, 1.109995), vec4(-0.11190753, 0.0, 1.0, 0.0),
vec4(0.34441754, 1.109995, 0.11190848, 0.0), vec4(1.0, 0.0, 0.43499854, 1.109995), vec4(0.11190848, 0.0, 1.0, 0.0),
vec4(0.43056452, 1.109995, 0.13989948, 0.0), vec4(1.0, 0.0, 0.43499854, 1.109995), vec4(-0.11190753, 0.0, 1.0, 0.0),
vec4(1.3601756, 0.43612, 0.32568946, 0.640091), vec4(-0.255759, 0.72448, 1.4428785, 0.43612), vec4(0.11527748, 0.916555, -0.362382, 0.169134),
vec4(1.4428434, 0.43612, -0.11526953, 0.914873), vec4(-0.361895, -0.178995, 1.2097495, 0.73598003), vec4(0.39307147, 0.966344, 0.0470246, 0.252917),
vec4(1.2918406, 0.43612, 0.5360035, 0.946404), vec4(-0.265031, -0.184603, 1.4214246, 0.73598003), vec4(0.31839347, 0.698101, 0.170301, 0.695451),
vec4(1.5161285, 0.73598003, 0.10890548, 0.960808), vec4(0.212286, 0.178278, 1.5161285, 0.73598003), vec4(-0.10890352, 0.960814, 0.207744, -0.18352),
vec4(1.3371036, 0.73598003, 0.5779075, 0.982994), vec4(0.145001, -0.112687, 1.1957304, 0.94553304), vec4(0.3885165, 0.775308, 0.612516, 0.154022),
vec4(1.2887006, 0.94553304, 0.28866348, 0.597152), vec4(0.660336, 0.455375, 1.3375816, 0.94553304), vec4(-0.11837453, 0.615438, 0.783431, -0.0864416),
vec4(1.2122526, 0.94553304, 0.52394545, 0.700096), vec4(0.710345, 0.0726292, 1.3375816, 0.94553304), vec4(0.11837548, 0.615438, 0.783431, 0.0864414),
vec4(1.1002166, 1.043547, 0.24644448, 0.376793), vec4(0.919969, 0.108096, 1.1215246, 1.043547), vec4(-0.11190753, 0.348721, 0.936821, -0.0275904)
);

void meshVert_chef_hat_obj(int i, out vec3 v, out vec3 n)
{
    // 2 registros cada 3 vec4: el impar empieza en la mitad de un vec4 y se corre
    int k = 3 * (i >> 1) + (i & 1);
    vec4 d0 = meshVertData_chef_hat_obj[k], d1 = meshVertData_chef_hat_obj[k + 1];
    if ((i & 1) == 1) { d0 = vec4(d0.zw, d1.xy); d1.xy = d1.zw; }
    v = d0.xyz;
    n = vec3(d0.w, d1.xy);
}

// Malla 'chef_hat.obj': 128 triángulos (índices de vértice), ordenados por cluster: 3 índices de 10 bits por uint
const uvec4 meshTriData_chef_hat_obj[32] = uvec4[](
uvec4(2098176u, 2100225u, 2101251u, 2102276u), uvec4(2103301u, 7345158u, 6300680u, 6299658u), uvec4(10492934u, 13643787u, 15741966u, 9452560u), uvec4(14693387u, 16792590u, 8397840u, 18891788u),
uvec4(17837068u, 14691347u, 16791572u, 8405013u), uvec4(20985875u, 22036500u, 10493973u, 20990998u), uvec4(24137750u, 22040599u, 25187351u, 22044682u), uvec4(25173002u, 28338201u, 30437394u, 32536605u),
uvec4(33573899u, 34625555u, 29377554u, 17858571u), uvec4(33588243u, 29394961u, 35684369u, 36733984u), uvec4(35687456u, 31485981u, 37783580u, 38833186u), uvec4(31494172u, 37786658u, 39876639u, 40931358u),
uvec4(41980964u, 43030559u, 39885854u, 40935460u), uvec4(44079145u, 45128742u, 41983020u, 28354601u), uvec4(44084262u, 40938540u, 44067865u, 44065837u), uvec4(45131821u, 45134894u, 46181422u, 48280623u),
uvec4(50357274u, 51426329u, 52477978u, 50381849u), uvec4(47236143u, 50382899u, 54576176u, 49333301u), uvec4(57727024u, 56680496u, 57720883u, 58773552u), uvec4(51433525u, 56679481u, 62975034u, 64023612u),
uvec4(65073210u, 67173436u, 67175487u, 71371842u), uvec4(71370821u, 71373894u, 71374919u, 71375944u), uvec4(76619847u, 75572298u, 78718023u, 77669436u), uvec4(76622912u, 77656126u, 76611644u, 78709824u),
uvec4(58775628u, 54583373u, 55627854u, 56681548u), uvec4(58798157u, 54604878u, 59850831u, 79750225u), uvec4(80818258u, 81867859u, 59849809u, 83972175u), uvec4(79774802u, 80824403u, 82923605u, 85015638u),
uvec4(86066262u, 87115863u, 82924630u, 88170581u), uvec4(93407318u, 86074455u, 89219133u, 90264666u), uvec4(93411418u, 91317339u, 89191514u, 66151514u), uvec4(93387867u, 94434364u, 66152508u, 68250687u)
);

void meshTriIdx_chef_hat_obj(int i, out int a, out int b, out int c)
{
    uvec4 q = meshTriData_chef_hat_obj[i >> 2];
    int j = i & 3;
    uint t = j == 0 ? q.x : (j == 1 ? q.y : (j == 2 ? q.z : q.w));
    a = int(t & 1023u);
    b = int((t >> 10) & 1023u);
    c = int(t >> 20);
}

// Malla 'chef_hat.obj': 8 clusters (caja, primer triángulo, cantidad)
const vec4 meshClusData_chef_hat_obj[16] = vec4[](
vec4(-0.34441647, -1.109995, -0.36214054, 0.0), vec4(0.95105755, -0.560441, 0.48683247, 16.0),
vec4(0.79044855, -1.109995, -0.11190753, 16.0), vec4(0.9728025, -0.376623, 0.5002715, 16.0),
vec4(0.8604555, -1.109995, -0.11190753, 32.0), vec4(1.0051405, -0.514464, 0.5002715, 16.0),
vec4(0.8789535, -1.0816, -0.11190753, 48.0), vec4(1.0051405, -0.363093, 0.5002715, 16.0),
vec4(0.82438755, -0.376623, -0.11190753, 64.0), vec4(1.1630385, 1.109995, 0.56868047, 16.0),
vec4(-0.34441647, 1.043547, -0.36214054, 80.0), vec4(1.1215246, 1.109995, 0.56868047, 16.0),
vec4(0.82438755, -0.33296698, -0.11526953, 96.0), vec4(1.5161285, 0.94553304, 0.5779075, 16.0),
vec4(0.86405754, 0.73598003, -0.11837453, 112.0), vec4(1.5161285, 1.109995, 0.5779075, 16.0)
);

void meshClus_chef_hat_obj(int i, out vec3 mn, out vec3 mx, out int s, out int n)
{
    int k = 2 * i;
    vec4 d0 = meshClusData_chef_hat_obj[k], d1 = meshClusData_chef_hat_obj[k + 1];
    mn = d0.xyz;
    s = int(d0.w);
    mx = d1.xyz;
    n = int(d1.w);
}

// Malla 'chef_hat.obj': cluster por donde arrancar en cada celda de 4x4x4 del bounding box
const ivec4 meshStartData_chef_hat_obj[16] = ivec4[](
ivec4(0, 0, 1, 3), ivec4(0, 0, 4, 6), ivec4(5, 5, 6, 6), ivec4(5, 5, 5, 7),
ivec4(0, 0, 1, 3), ivec4(0, 0, 4, 6), ivec4(5, 4, 4, 6), ivec4(5, 5, 5, 7),
ivec4(0, 0, 1, 2), ivec4(0, 0, 4, 6), ivec4(5, 4, 4, 6), ivec4(5, 5, 5, 7),
ivec4(0, 0, 0, 2), ivec4(0, 0, 4, 6), ivec4(5, 4, 4, 6), ivec4(5, 5, 5, 6)
);

int meshStart_chef_hat_obj(int i)
{
    ivec4 q = meshStartData_chef_hat_obj[i >> 2];
    int j = i & 3;
    return j == 0 ? q.x : (j == 1 ? q.y : (j == 2 ? q.z : q.w));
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
    int n3 = 3 + ZERO;
    int nIt = 136 + ZERO;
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
    for (int i = ZERO; i < maxsteps + 4; i++)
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
void mainImage(out vec4 fragColor, in vec2 fragCoord)
{
    vec2 uv = fragCoord/iResolution.xy - 0.5; 
    uv.x *= iResolution.x / iResolution.y; 
    vec3 from = vec3(0.0, 0.0, -10.0);
    vec3 dir = normalize(vec3(uv, 1.0));
    vec3 col = march(from, dir);
    fragColor = vec4(col, 1.0);
}