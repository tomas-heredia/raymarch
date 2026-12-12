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
float maxdist = 100.0;
const int maxsteps = 100;

vec3 objcol = vec3(0.0);

// FUNCIONES DE DISTANCIA PRIMITIVAS Y OPERADORES IQ
float dot2(vec2 v) { return dot(v, v); }

float dot2(vec3 v) { return dot(v, v); }

float ndot(vec2 a, vec2 b) { return a.x*b.x - a.y*b.y; }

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

float sdBoxFrame( vec3 p, vec3 b, float e )
{
       p = abs(p  )-b;
  vec3 q = abs(p+e)-e;
  return min(min(
      length(max(vec3(p.x,q.y,q.z),0.0))+min(max(p.x,max(q.y,q.z)),0.0),
      length(max(vec3(q.x,p.y,q.z),0.0))+min(max(q.x,max(p.y,q.z)),0.0)),
      length(max(vec3(q.x,q.y,p.z),0.0))+min(max(q.x,max(q.y,p.z)),0.0));
}

float sdEllipsoid( vec3 p, vec3 r )
{
  float k0 = length(p/r);
  float k1 = length(p/(r*r));
  return k0*(k0-1.0)/k1;
}

float sdCylinder( vec3 p, vec3 c )
{
  return length(p.xz-c.xy)-c.z;
}

float sdCone( vec3 p, vec2 c, float h )
{
  vec2 q = h*vec2(c.x/c.y,-1.0);
  vec2 w = vec2( length(p.xz), p.y );
  vec2 a = w - q*clamp( dot(w,q)/dot(q,q), 0.0, 1.0 );
  vec2 b = w - q*vec2( clamp( w.x/q.x, 0.0, 1.0 ), 1.0 );
  float k = sign( q.y );
  float d = min(dot( a, a ),dot(b, b));
  float s = max( k*(w.x*q.y-w.y*q.x),k*(w.y-q.y)  );
  return sqrt(d)*sign(s);
}

float sdConeBound( vec3 p, vec2 c, float h )
{
  float q = length(p.xz);
  return max(dot(c.xy,vec2(q,p.y)),-h-p.y);
}

float sdInfiniteCone( vec3 p, vec2 c )
{
  vec2 q = vec2( length(p.xz), -p.y );
  float d = length(q-c*max(dot(q,c), 0.0));
  return d * ((q.x*c.y-q.y*c.x<0.0)?-1.0:1.0);
}

float sdCapsule( vec3 p, vec3 a, vec3 b, float r )
{
  vec3 pa = p - a, ba = b - a;
  float h = clamp( dot(pa,ba)/dot(ba,ba), 0.0, 1.0 );
  return length( pa - ba*h ) - r;
}

float sdVerticalCapsule( vec3 p, float h, float r )
{
  p.y -= clamp( p.y, 0.0, h );
  return length( p ) - r;
}

float sdCappedCylinder( vec3 p, float h, float r )
{
  vec2 d = abs(vec2(length(p.xz),p.y)) - vec2(r,h);
  return min(max(d.x,d.y),0.0) + length(max(d,0.0));
}

float sdCappedCylinderSeg(vec3 p, vec3 a, vec3 b, float r)
{
  vec3  ba = b - a;
  vec3  pa = p - a;
  float baba = dot(ba,ba);
  float paba = dot(pa,ba);
  float x = length(pa*baba-ba*paba) - r*baba;
  float y = abs(paba-baba*0.5)-baba*0.5;
  float x2 = x*x;
  float y2 = y*y*baba;
  float d = (max(x,y)<0.0)?-min(x2,y2):(((x>0.0)?x2:0.0)+((y>0.0)?y2:0.0));
  return sign(d)*sqrt(abs(d))/baba;
}

float sdRoundedCylinder( vec3 p, float ra, float rb, float h )
{
  vec2 d = vec2( length(p.xz)-2.0*ra+rb, abs(p.y) - h );
  return min(max(d.x,d.y),0.0) + length(max(d,0.0)) - rb;
}

float sdCappedCone( vec3 p, float h, float r1, float r2 )
{
  vec2 q = vec2( length(p.xz), p.y );
  vec2 k1 = vec2(r2,h);
  vec2 k2 = vec2(r2-r1,2.0*h);
  vec2 ca = vec2(q.x-min(q.x,(q.y<0.0)?r1:r2), abs(q.y)-h);
  vec2 cb = q - k1 + k2*clamp( dot(k1-q,k2)/dot2(k2), 0.0, 1.0 );
  float s = (cb.x<0.0 && ca.y<0.0) ? -1.0 : 1.0;
  return s*sqrt( min(dot2(ca),dot2(cb)) );
}

float sdCappedConeSeg(vec3 p, vec3 a, vec3 b, float ra, float rb)
{
  float rba  = rb-ra;
  float baba = dot(b-a,b-a);
  float papa = dot(p-a,p-a);
  float paba = dot(p-a,b-a)/baba;
  float x = sqrt( papa - paba*paba*baba );
  float cax = max(0.0,x-((paba<0.5)?ra:rb));
  float cay = abs(paba-0.5)-0.5;
  float k = rba*rba + baba;
  float f = clamp( (rba*(x-ra)+paba*baba)/k, 0.0, 1.0 );
  float cbx = x-ra - f*rba;
  float cby = paba - f;
  float s = (cbx<0.0 && cay<0.0) ? -1.0 : 1.0;
  return s*sqrt( min(cax*cax + cay*cay*baba,
                     cbx*cbx + cby*cby*baba) );
}

float sdRoundCone( vec3 p, float r1, float r2, float h )
{
  vec2 q = vec2( length(p.xz), p.y );
  float b = (r1-r2)/h;
  float a = sqrt(max(1.0-b*b, 0.0001));
  float k = dot(q,vec2(-b,a));
  if( k < 0.0 ) return length(q) - r1;
  if( k > a*h ) return length(q-vec2(0.0,h)) - r2;
  return dot(q, vec2(a,b) ) - r1;
}

float sdRoundConeSeg(vec3 p, vec3 a, vec3 b, float r1, float r2)
{
  vec3  ba = b - a;
  float l2 = dot(ba,ba);
  float rr = r1 - r2;
  float a2 = l2 - rr*rr;
  float il2 = 1.0/l2;
  vec3 pa = p - a;
  float y = dot(pa,ba);
  float z = y - l2;
  float x2 = dot2( pa*l2 - ba*y );
  float y2 = y*y*l2;
  float z2 = z*z*l2;
  float k = sign(rr)*rr*rr*x2;
  if( sign(z)*a2*z2>k ) return  sqrt(x2 + z2)        *il2 - r2;
  if( sign(y)*a2*y2<k ) return  sqrt(x2 + y2)        *il2 - r1;
                        return (sqrt(x2*a2*il2)+y*rr)*il2 - r1;
}

float sdTorus( vec3 p, vec2 t )
{
  vec2 q = vec2(length(p.xz)-t.x,p.y);
  return length(q)-t.y;
}

float sdCappedTorus( vec3 p, vec2 sc, float ra, float rb)
{
  p.x = abs(p.x);
  float k = (sc.y*p.x>sc.x*p.y) ? dot(p.xy,sc) : length(p.xy);
  return sqrt( dot(p,p) + ra*ra - 2.0*ra*k ) - rb;
}

float sdLink( vec3 p, float le, float r1, float r2 )
{
  vec3 q = vec3( p.x, max(abs(p.y)-le,0.0), p.z );
  return length(vec2(length(q.xy)-r1,q.z)) - r2;
}

float sdHorseshoe( in vec3 p, in vec2 c, in float r, in float le, vec2 w )
{
  p.x = abs(p.x);
  float l = length(p.xy);
  p.xy = mat2(-c.x, c.y, c.y, c.x)*p.xy;
  p.xy = vec2((p.y>0.0 || p.x>0.0)?p.x:l*sign(-c.x),
              (p.x>0.0)?p.y:l );
  p.xy = vec2(p.x,abs(p.y-r))-vec2(le,0.0);
  vec2 q = vec2(length(max(p.xy,0.0)) + min(0.0,max(p.x,p.y)),p.z);
  vec2 d = abs(q) - w;
  return min(max(d.x,d.y),0.0) + length(max(d,0.0));
}

float sdRevolvedCross( vec3 p, float o, float size, float thick )
{
  vec2 q = vec2( length(p.xz) - o, p.y );
  vec2 q1 = abs(q) - vec2(size, thick);
  vec2 q2 = abs(q) - vec2(thick, size);
  float d1 = length(max(q1,0.0)) + min(max(q1.x,q1.y),0.0);
  float d2 = length(max(q2,0.0)) + min(max(q2.x,q2.y),0.0);
  return min(d1, d2);
}

float sdSolidAngle(vec3 p, vec2 c, float ra)
{
  vec2 q = vec2( length(p.xz), p.y );
  float l = length(q) - ra;
  float m = length(q - c*clamp(dot(q,c),0.0,ra) );
  return max(l,m*sign(c.y*q.x-c.x*q.y));
}

float sdCutSphere( vec3 p, float r, float h )
{
  float w = sqrt(max(r*r-h*h, 0.0));
  vec2 q = vec2( length(p.xz), p.y );
  float s = max( (h-r)*q.x*q.x+w*w*(h+r-2.0*q.y), h*q.x-w*q.y );
  return (s<0.0) ? length(q)-r :
         (q.x<w) ? h - q.y     :
                   length(q-vec2(w,h));
}

float sdCutHollowSphere( vec3 p, float r, float h, float t )
{
  float w = sqrt(max(r*r-h*h, 0.0));
  vec2 q = vec2( length(p.xz), p.y );
  return ((h*q.x<w*q.y) ? length(q-vec2(w,h)) : 
                          abs(length(q)-r) ) - t;
}

float sdDeathStar( vec3 p2, float ra, float rb, float d )
{
  float a = (ra*ra - rb*rb + d*d)/(2.0*d);
  float b = sqrt(max(ra*ra-a*a,0.0));
  vec2 p = vec2( p2.x, length(p2.yz) );
  if( p.x*b-p.y*a > d*max(b-p.y,0.0) )
    return length(p-vec2(a,b));
  else
    return max( (length(p          )-ra),
               -(length(p-vec2(d,0))-rb));
}

float sdVesicaSegment( in vec3 p, in vec3 a, in vec3 b, in float w )
{
  vec3  c = (a+b)*0.5;
  float l = length(b-a);
  vec3  v = (b-a)/l;
  float y = dot(p-c,v);
  vec2  q = vec2(length(p-c-y*v),abs(y));
  float r = 0.5*l;
  float d = 0.5*(r*r-w*w)/w;
  vec3  h = (r*q.x<d*(q.y-r)) ? vec3(0.0,r,0.0) : vec3(-d,0.0,d+w);
  return length(q-h.xy) - h.z;
}

float sdExtrudedCross( vec3 p, float size, float thick, float h )
{
  vec2 q1 = abs(p.xy) - vec2(size, thick);
  vec2 q2 = abs(p.xy) - vec2(thick, size);
  float d1 = length(max(q1,0.0)) + min(max(q1.x,q1.y),0.0);
  float d2 = length(max(q2,0.0)) + min(max(q2.x,q2.y),0.0);
  float d = min(d1, d2);
  vec2 w = vec2( d, abs(p.z) - h );
  return min(max(w.x,w.y),0.0) + length(max(w,0.0));
}

float sdPlane( vec3 p, vec3 n, float h )
{
  return dot(p,normalize(n)) + h;
}

float sdHexPrism( vec3 p, vec2 h )
{
  const vec3 k = vec3(-0.8660254, 0.5, 0.57735);
  p = abs(p);
  p.xy -= 2.0*min(dot(k.xy, p.xy), 0.0)*k.xy;
  vec2 d = vec2(
       length(p.xy-vec2(clamp(p.x,-k.z*h.x,k.z*h.x), h.x))*sign(p.y-h.x),
       p.z-h.y );
  return min(max(d.x,d.y),0.0) + length(max(d,0.0));
}

float sdTriPrism( vec3 p, vec2 h )
{
  vec3 q = abs(p);
  return max(q.z-h.y,max(q.x*0.866025+p.y*0.5,-p.y)-h.x*0.5);
}

float sdRhombus(vec3 p, float la, float lb, float h, float ra)
{
  p = abs(p);
  vec2 b = vec2(la,lb);
  float f = clamp( (ndot(b,b-2.0*p.xz))/dot(b,b), -1.0, 1.0 );
  vec2 q = vec2(length(p.xz-0.5*b*vec2(1.0-f,1.0+f))*sign(p.x*b.y+p.z*b.x-b.x*b.y)-ra, p.y-h);
  return min(max(q.x,q.y),0.0) + length(max(q,0.0));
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

float sdOctahedronBound( vec3 p, float s)
{
  p = abs(p);
  return (p.x+p.y+p.z-s)*0.57735027;
}

float sdPyramid( vec3 p, float h )
{
  float m2 = h*h + 0.25;
  p.xz = abs(p.xz);
  p.xz = (p.z>p.x) ? p.zx : p.xz;
  p.xz -= 0.5;
  vec3 q = vec3( p.z, h*p.y - 0.5*p.x, h*p.x + 0.5*p.y);
  float s = max(-q.x,0.0);
  float t = clamp( (q.y-0.5*p.z)/(m2+0.25), 0.0, 1.0 );
  float a = m2*(q.x+s)*(q.x+s) + q.y*q.y;
  float b = m2*(q.x+0.5*t)*(q.x+0.5*t) + (q.y-m2*t)*(q.y-m2*t);
  float d2 = min(q.y,-q.x*m2-q.y*0.5) > 0.0 ? 0.0 : min(a,b);
  return sqrt( (d2+q.z*q.z)/m2 ) * sign(max(q.z,-p.y));
}

float udTriangle( vec3 p, vec3 a, vec3 b, vec3 c )
{
  vec3 ba = b - a; vec3 pa = p - a;
  vec3 cb = c - b; vec3 pb = p - b;
  vec3 ac = a - c; vec3 pc = p - c;
  vec3 nor = cross( ba, ac );
  return sqrt(
    (sign(dot(cross(ba,nor),pa)) +
     sign(dot(cross(cb,nor),pb)) +
     sign(dot(cross(ac,nor),pc))<2.0)
     ?
     min( min(
     dot2(ba*clamp(dot(ba,pa)/dot2(ba),0.0,1.0)-pa),
     dot2(cb*clamp(dot(cb,pb)/dot2(cb),0.0,1.0)-pb) ),
     dot2(ac*clamp(dot(ac,pc)/dot2(ac),0.0,1.0)-pc) )
     :
     dot(nor,pa)*dot(nor,pa)/dot2(nor) );
}

float udQuad( vec3 p, vec3 a, vec3 b, vec3 c, vec3 d )
{
  vec3 ba = b - a; vec3 pa = p - a;
  vec3 cb = c - b; vec3 pb = p - b;
  vec3 dc = d - c; vec3 pc = p - c;
  vec3 ad = a - d; vec3 pd = p - d;
  vec3 nor = cross( ba, ad );
  return sqrt(
    (sign(dot(cross(ba,nor),pa)) +
     sign(dot(cross(cb,nor),pb)) +
     sign(dot(cross(dc,nor),pc)) +
     sign(dot(cross(ad,nor),pd))<3.0)
     ?
     min( min( min(
     dot2(ba*clamp(dot(ba,pa)/dot2(ba),0.0,1.0)-pa),
     dot2(cb*clamp(dot(cb,pb)/dot2(cb),0.0,1.0)-pb) ),
     dot2(dc*clamp(dot(dc,pc)/dot2(dc),0.0,1.0)-pc) ),
     dot2(ad*clamp(dot(ad,pd)/dot2(ad),0.0,1.0)-pd) )
     :
     dot(nor,pa)*dot(nor,pa)/dot2(nor) );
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
    // --- [SDF #1: Esfera (Sphere - exact)] ---
    vec3 p1 = p;
    float geo1 = sphere(p1, 1.0);
    vec3 col1 = vec3(1.0, 0.2, 0.4);
    float d = geo1;
    objcol = col1;

    // --- [SDF #2: Caja (Box - exact)] ---
    vec3 p2 = p;
    p2 -= vec3(3.0, 0.0, 0.0);
    float geo2 = sdBox(p2, vec3(1.0, 1.0, 1.0));
    vec3 col2 = vec3(1.0, 0.2, 0.4);
    float d_prev_1 = d;
    float h_1 = clamp(0.5 + 0.5 * (d_prev_1 - geo2) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo2, 0.25);
    objcol = mix(objcol, col2, h_1);

    // --- [SDF #3: Caja redondeada (Round Box - exact)] ---
    vec3 p3 = p;
    p3 -= vec3(6.0, 0.0, 0.0);
    float geo3 = sdRoundBox(p3, vec3(0.85, 0.85, 0.85), 0.2);
    vec3 col3 = vec3(1.0, 0.2, 0.4);
    float d_prev_2 = d;
    float h_2 = clamp(0.5 + 0.5 * (d_prev_2 - geo3) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo3, 0.25);
    objcol = mix(objcol, col3, h_2);

    // --- [SDF #4: Marco de caja (Box Frame - exact)] ---
    vec3 p4 = p;
    p4 -= vec3(9.0, 0.0, 0.0);
    float geo4 = sdBoxFrame(p4, vec3(1.1, 1.1, 1.1), 0.12);
    vec3 col4 = vec3(1.0, 0.2, 0.4);
    float d_prev_3 = d;
    float h_3 = clamp(0.5 + 0.5 * (d_prev_3 - geo4) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo4, 0.25);
    objcol = mix(objcol, col4, h_3);

    // --- [SDF #5: Elipsoide (Ellipsoid - bound (not exact!))] ---
    vec3 p5 = p;
    p5 -= vec3(12.0, 0.0, 0.0);
    float geo5 = sdEllipsoid(p5, vec3(1.4, 0.85, 0.65));
    vec3 col5 = vec3(1.0, 0.2, 0.4);
    float d_prev_4 = d;
    float h_4 = clamp(0.5 + 0.5 * (d_prev_4 - geo5) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo5, 0.25);
    objcol = mix(objcol, col5, h_4);

    // --- [SDF #6: Cilindro infinito (Infinite Cylinder - exact)] ---
    vec3 p6 = p;
    p6 -= vec3(15.0, 0.0, 0.0);
    float geo6 = sdCylinder(p6, vec3(0.0, 0.0, 0.6));
    vec3 col6 = vec3(1.0, 0.2, 0.4);
    float d_prev_5 = d;
    float h_5 = clamp(0.5 + 0.5 * (d_prev_5 - geo6) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo6, 0.25);
    objcol = mix(objcol, col6, h_5);

    // --- [SDF #7: Cono (Cone - exact)] ---
    vec3 p7 = p;
    p7 -= vec3(0.0, 3.0, 0.0);
    float geo7 = sdCone(p7, vec2(0.5227, 0.8525), 1.5);
    vec3 col7 = vec3(1.0, 0.2, 0.4);
    float d_prev_6 = d;
    float h_6 = clamp(0.5 + 0.5 * (d_prev_6 - geo7) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo7, 0.25);
    objcol = mix(objcol, col7, h_6);

    // --- [SDF #8: Cono rápido (Cone - bound (not exact!))] ---
    vec3 p8 = p;
    p8 -= vec3(3.0, 3.0, 0.0);
    float geo8 = sdConeBound(p8, vec2(0.8525, 0.5227), 1.5);
    vec3 col8 = vec3(1.0, 0.2, 0.4);
    float d_prev_7 = d;
    float h_7 = clamp(0.5 + 0.5 * (d_prev_7 - geo8) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo8, 0.25);
    objcol = mix(objcol, col8, h_7);

    // --- [SDF #9: Cono infinito (Infinite Cone - exact)] ---
    vec3 p9 = p;
    p9 -= vec3(6.0, 3.0, 0.0);
    float geo9 = sdInfiniteCone(p9, vec2(0.4794, 0.8776));
    vec3 col9 = vec3(1.0, 0.2, 0.4);
    float d_prev_8 = d;
    float h_8 = clamp(0.5 + 0.5 * (d_prev_8 - geo9) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo9, 0.25);
    objcol = mix(objcol, col9, h_8);

    // --- [SDF #10: Cápsula entre puntos (Capsule / Line - exact)] ---
    vec3 p10 = p;
    p10 -= vec3(9.0, 3.0, 0.0);
    float geo10 = sdCapsule(p10, vec3(-0.8, -0.6, 0.0), vec3(0.8, 0.6, 0.0), 0.4);
    vec3 col10 = vec3(1.0, 0.2, 0.4);
    float d_prev_9 = d;
    float h_9 = clamp(0.5 + 0.5 * (d_prev_9 - geo10) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo10, 0.25);
    objcol = mix(objcol, col10, h_9);

    // --- [SDF #11: Cápsula (Vertical Capsule - exact)] ---
    vec3 p11 = p;
    p11 -= vec3(12.0, 3.0, 0.0);
    float geo11 = sdVerticalCapsule(p11, 1.2, 0.5);
    vec3 col11 = vec3(1.0, 0.2, 0.4);
    float d_prev_10 = d;
    float h_10 = clamp(0.5 + 0.5 * (d_prev_10 - geo11) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo11, 0.25);
    objcol = mix(objcol, col11, h_10);

    // --- [SDF #12: Cilindro (Vertical Cylinder - exact)] ---
    vec3 p12 = p;
    p12 -= vec3(15.0, 3.0, 0.0);
    float geo12 = sdCappedCylinder(p12, 1.0, 0.6);
    vec3 col12 = vec3(1.0, 0.2, 0.4);
    float d_prev_11 = d;
    float h_11 = clamp(0.5 + 0.5 * (d_prev_11 - geo12) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo12, 0.25);
    objcol = mix(objcol, col12, h_11);

    // --- [SDF #13: Cilindro entre puntos (Arbitrary Capped Cylinder - exact)] ---
    vec3 p13 = p;
    p13 -= vec3(0.0, 6.0, 0.0);
    float geo13 = sdCappedCylinderSeg(p13, vec3(-0.7, -0.7, 0.0), vec3(0.7, 0.7, 0.0), 0.5);
    vec3 col13 = vec3(1.0, 0.2, 0.4);
    float d_prev_12 = d;
    float h_12 = clamp(0.5 + 0.5 * (d_prev_12 - geo13) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo13, 0.25);
    objcol = mix(objcol, col13, h_12);

    // --- [SDF #14: Cilindro redondeado (Rounded Cylinder - exact)] ---
    vec3 p14 = p;
    p14 -= vec3(3.0, 6.0, 0.0);
    float geo14 = sdRoundedCylinder(p14, 0.5, 0.15, 0.8);
    vec3 col14 = vec3(1.0, 0.2, 0.4);
    float d_prev_13 = d;
    float h_13 = clamp(0.5 + 0.5 * (d_prev_13 - geo14) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo14, 0.25);
    objcol = mix(objcol, col14, h_13);

    // --- [SDF #15: Cono truncado (Capped Cone - exact)] ---
    vec3 p15 = p;
    p15 -= vec3(6.0, 6.0, 0.0);
    float geo15 = sdCappedCone(p15, 0.9, 0.9, 0.35);
    vec3 col15 = vec3(1.0, 0.2, 0.4);
    float d_prev_14 = d;
    float h_14 = clamp(0.5 + 0.5 * (d_prev_14 - geo15) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo15, 0.25);
    objcol = mix(objcol, col15, h_14);

    // --- [SDF #16: Cono truncado entre puntos (Capped Cone (Segment) - exact)] ---
    vec3 p16 = p;
    p16 -= vec3(9.0, 6.0, 0.0);
    float geo16 = sdCappedConeSeg(p16, vec3(-0.6, -0.8, 0.0), vec3(0.6, 0.8, 0.0), 0.7, 0.25);
    vec3 col16 = vec3(1.0, 0.2, 0.4);
    float d_prev_15 = d;
    float h_15 = clamp(0.5 + 0.5 * (d_prev_15 - geo16) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo16, 0.25);
    objcol = mix(objcol, col16, h_15);

    // --- [SDF #17: Cono redondeado (Round Cone - exact)] ---
    vec3 p17 = p;
    p17 -= vec3(12.0, 6.0, 0.0);
    float geo17 = sdRoundCone(p17, 0.7, 0.25, 1.2);
    vec3 col17 = vec3(1.0, 0.2, 0.4);
    float d_prev_16 = d;
    float h_16 = clamp(0.5 + 0.5 * (d_prev_16 - geo17) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo17, 0.25);
    objcol = mix(objcol, col17, h_16);

    // --- [SDF #18: Cono redondeado entre puntos (Round Cone (Segment) - exact)] ---
    vec3 p18 = p;
    p18 -= vec3(15.0, 6.0, 0.0);
    float geo18 = sdRoundConeSeg(p18, vec3(-0.6, -0.6, 0.0), vec3(0.6, 0.6, 0.0), 0.6, 0.2);
    vec3 col18 = vec3(1.0, 0.2, 0.4);
    float d_prev_17 = d;
    float h_17 = clamp(0.5 + 0.5 * (d_prev_17 - geo18) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo18, 0.25);
    objcol = mix(objcol, col18, h_17);

    // --- [SDF #19: Toroide (Torus - exact)] ---
    vec3 p19 = p;
    p19 -= vec3(0.0, 9.0, 0.0);
    float geo19 = sdTorus(p19, vec2(1.1, 0.35));
    vec3 col19 = vec3(1.0, 0.2, 0.4);
    float d_prev_18 = d;
    float h_18 = clamp(0.5 + 0.5 * (d_prev_18 - geo19) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo19, 0.25);
    objcol = mix(objcol, col19, h_18);

    // --- [SDF #20: Arco de toroide (Capped Torus - exact)] ---
    vec3 p20 = p;
    p20 -= vec3(3.0, 9.0, 0.0);
    float geo20 = sdCappedTorus(p20, vec2(0.9093, -0.4161), 1.1, 0.3);
    vec3 col20 = vec3(1.0, 0.2, 0.4);
    float d_prev_19 = d;
    float h_19 = clamp(0.5 + 0.5 * (d_prev_19 - geo20) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo20, 0.25);
    objcol = mix(objcol, col20, h_19);

    // --- [SDF #21: Eslabón (Link - exact)] ---
    vec3 p21 = p;
    p21 -= vec3(6.0, 9.0, 0.0);
    float geo21 = sdLink(p21, 0.5, 0.75, 0.25);
    vec3 col21 = vec3(1.0, 0.2, 0.4);
    float d_prev_20 = d;
    float h_20 = clamp(0.5 + 0.5 * (d_prev_20 - geo21) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo21, 0.25);
    objcol = mix(objcol, col21, h_20);

    // --- [SDF #22: Herradura (Horseshoe - exact)] ---
    vec3 p22 = p;
    p22 -= vec3(9.0, 9.0, 0.0);
    float geo22 = sdHorseshoe(p22, vec2(0.2675, 0.9636), 1.0, 0.7, vec2(0.22, 0.22));
    vec3 col22 = vec3(1.0, 0.2, 0.4);
    float d_prev_21 = d;
    float h_21 = clamp(0.5 + 0.5 * (d_prev_21 - geo22) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo22, 0.25);
    objcol = mix(objcol, col22, h_21);

    // --- [SDF #23: Cruz revolucionada (opRevolution (2D Cross Revolved))] ---
    vec3 p23 = p;
    p23 -= vec3(12.0, 9.0, 0.0);
    float geo23 = sdRevolvedCross(p23, 1.0, 0.55, 0.18);
    vec3 col23 = vec3(1.0, 0.2, 0.4);
    float d_prev_22 = d;
    float h_22 = clamp(0.5 + 0.5 * (d_prev_22 - geo23) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo23, 0.25);
    objcol = mix(objcol, col23, h_22);

    // --- [SDF #24: Sector esférico (Solid Angle - exact)] ---
    vec3 p24 = p;
    p24 -= vec3(15.0, 9.0, 0.0);
    float geo24 = sdSolidAngle(p24, vec2(0.6052, 0.7961), 1.3);
    vec3 col24 = vec3(1.0, 0.2, 0.4);
    float d_prev_23 = d;
    float h_23 = clamp(0.5 + 0.5 * (d_prev_23 - geo24) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo24, 0.25);
    objcol = mix(objcol, col24, h_23);

    // --- [SDF #25: Esfera cortada (Cut Sphere - exact)] ---
    vec3 p25 = p;
    p25 -= vec3(0.0, 12.0, 0.0);
    float geo25 = sdCutSphere(p25, 1.2, 0.3);
    vec3 col25 = vec3(1.0, 0.2, 0.4);
    float d_prev_24 = d;
    float h_24 = clamp(0.5 + 0.5 * (d_prev_24 - geo25) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo25, 0.25);
    objcol = mix(objcol, col25, h_24);

    // --- [SDF #26: Cuenco (Cut Hollow Sphere - exact)] ---
    vec3 p26 = p;
    p26 -= vec3(3.0, 12.0, 0.0);
    float geo26 = sdCutHollowSphere(p26, 1.2, 0.2, 0.12);
    vec3 col26 = vec3(1.0, 0.2, 0.4);
    float d_prev_25 = d;
    float h_25 = clamp(0.5 + 0.5 * (d_prev_25 - geo26) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo26, 0.25);
    objcol = mix(objcol, col26, h_25);

    // --- [SDF #27: Estrella de la Muerte (Death Star - exact)] ---
    vec3 p27 = p;
    p27 -= vec3(6.0, 12.0, 0.0);
    float geo27 = sdDeathStar(p27, 1.2, 0.85, 1.4);
    vec3 col27 = vec3(1.0, 0.2, 0.4);
    float d_prev_26 = d;
    float h_26 = clamp(0.5 + 0.5 * (d_prev_26 - geo27) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo27, 0.25);
    objcol = mix(objcol, col27, h_26);

    // --- [SDF #28: Vésica (Revolved Vesica - exact)] ---
    vec3 p28 = p;
    p28 -= vec3(9.0, 12.0, 0.0);
    float geo28 = sdVesicaSegment(p28, vec3(0.0, -1.0, 0.0), vec3(0.0, 1.0, 0.0), 0.65);
    vec3 col28 = vec3(1.0, 0.2, 0.4);
    float d_prev_27 = d;
    float h_27 = clamp(0.5 + 0.5 * (d_prev_27 - geo28) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo28, 0.25);
    objcol = mix(objcol, col28, h_27);

    // --- [SDF #29: Cruz extruida (opExtrussion (2D Cross Extruded))] ---
    vec3 p29 = p;
    p29 -= vec3(12.0, 12.0, 0.0);
    float geo29 = sdExtrudedCross(p29, 1.1, 0.35, 0.45);
    vec3 col29 = vec3(1.0, 0.2, 0.4);
    float d_prev_28 = d;
    float h_28 = clamp(0.5 + 0.5 * (d_prev_28 - geo29) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo29, 0.25);
    objcol = mix(objcol, col29, h_28);

    // --- [SDF #30: Plano infinito (Plane - exact)] ---
    vec3 p30 = p;
    p30 -= vec3(15.0, 12.0, 0.0);
    float geo30 = sdPlane(p30, vec3(0.0, 1.0, 0.0), 1.5);
    vec3 col30 = vec3(1.0, 0.2, 0.4);
    float d_prev_29 = d;
    float h_29 = clamp(0.5 + 0.5 * (d_prev_29 - geo30) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo30, 0.25);
    objcol = mix(objcol, col30, h_29);

    // --- [SDF #31: Prisma hexagonal (Hexagonal Prism - exact)] ---
    vec3 p31 = p;
    p31 -= vec3(0.0, 15.0, 0.0);
    float geo31 = sdHexPrism(p31, vec2(0.9, 0.5));
    vec3 col31 = vec3(1.0, 0.2, 0.4);
    float d_prev_30 = d;
    float h_30 = clamp(0.5 + 0.5 * (d_prev_30 - geo31) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo31, 0.25);
    objcol = mix(objcol, col31, h_30);

    // --- [SDF #32: Prisma triangular (Triangular Prism - bound)] ---
    vec3 p32 = p;
    p32 -= vec3(3.0, 15.0, 0.0);
    float geo32 = sdTriPrism(p32, vec2(1.0, 0.5));
    vec3 col32 = vec3(1.0, 0.2, 0.4);
    float d_prev_31 = d;
    float h_31 = clamp(0.5 + 0.5 * (d_prev_31 - geo32) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo32, 0.25);
    objcol = mix(objcol, col32, h_31);

    // --- [SDF #33: Rombo (Rhombus - exact)] ---
    vec3 p33 = p;
    p33 -= vec3(6.0, 15.0, 0.0);
    float geo33 = sdRhombus(p33, 1.1, 0.7, 0.25, 0.08);
    vec3 col33 = vec3(1.0, 0.2, 0.4);
    float d_prev_32 = d;
    float h_32 = clamp(0.5 + 0.5 * (d_prev_32 - geo33) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo33, 0.25);
    objcol = mix(objcol, col33, h_32);

    // --- [SDF #34: Octaedro (Octahedron - exact)] ---
    vec3 p34 = p;
    p34 -= vec3(9.0, 15.0, 0.0);
    float geo34 = sdOctahedron(p34, 1.3);
    vec3 col34 = vec3(1.0, 0.2, 0.4);
    float d_prev_33 = d;
    float h_33 = clamp(0.5 + 0.5 * (d_prev_33 - geo34) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo34, 0.25);
    objcol = mix(objcol, col34, h_33);

    // --- [SDF #35: Octaedro rápido (Octahedron - bound (not exact))] ---
    vec3 p35 = p;
    p35 -= vec3(12.0, 15.0, 0.0);
    float geo35 = sdOctahedronBound(p35, 1.3);
    vec3 col35 = vec3(1.0, 0.2, 0.4);
    float d_prev_34 = d;
    float h_34 = clamp(0.5 + 0.5 * (d_prev_34 - geo35) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo35, 0.25);
    objcol = mix(objcol, col35, h_34);

    // --- [SDF #36: Pirámide (Pyramid - exact)] ---
    vec3 p36 = p;
    p36 -= vec3(15.0, 15.0, 0.0);
    float geo36 = sdPyramid(p36, 1.3);
    vec3 col36 = vec3(1.0, 0.2, 0.4);
    float d_prev_35 = d;
    float h_35 = clamp(0.5 + 0.5 * (d_prev_35 - geo36) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo36, 0.25);
    objcol = mix(objcol, col36, h_35);

    // --- [SDF #37: Triángulo (Triangle - exact)] ---
    vec3 p37 = p;
    p37 -= vec3(0.0, 18.0, 0.0);
    float geo37 = (udTriangle(p37, vec3(-1.0, -0.7, 0.0), vec3(1.0, -0.7, 0.0), vec3(0.0, 1.0, 0.0)) - 0.06);
    vec3 col37 = vec3(1.0, 0.2, 0.4);
    float d_prev_36 = d;
    float h_36 = clamp(0.5 + 0.5 * (d_prev_36 - geo37) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo37, 0.25);
    objcol = mix(objcol, col37, h_36);

    // --- [SDF #38: Cuadrilátero (Quad - exact)] ---
    vec3 p38 = p;
    p38 -= vec3(3.0, 18.0, 0.0);
    float geo38 = (udQuad(p38, vec3(-1.0, -1.0, 0.0), vec3(1.0, -1.0, 0.0), vec3(1.0, 1.0, 0.0), vec3(-1.0, 1.0, 0.0)) - 0.06);
    vec3 col38 = vec3(1.0, 0.2, 0.4);
    float d_prev_37 = d;
    float h_37 = clamp(0.5 + 0.5 * (d_prev_37 - geo38) / (0.25 * 4.0), 0.0, 1.0);
    d = opSmoothUnion(d, geo38, 0.25);
    objcol = mix(objcol, col38, h_37);

    return d * 0.6;
}

// FUNCION NORMAL
vec3 normal(vec3 p) 
{   
    vec2 d = vec2(0.0, det);
    return normalize(vec3(de(p + d.yxx), de(p + d.xyx), de(p + d.xxy)) - de(p));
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
    gl_FragColor = vec4(col, 1.0);
}