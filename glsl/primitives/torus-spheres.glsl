// ============================================================================
// Primitivas: Toroides y Esferas Cortadas (GLSL de js/primitives/torus-spheres.js)
// Cada bloque "// @key" es la función de la primitiva con esa key; registerPrimitive la toma
// de acá. El texto va al shader byte por byte (lo comprueban los goldens): no reformatear ni
// sacar espacios al final de línea. Formato: ver js/glsl-sources.js.
// Referencia: https://iquilezles.org/articles/distfunctions/
// ============================================================================

// @torus
float sdTorus( vec3 p, vec2 t )
{
  vec2 q = vec2(length(p.xz)-t.x,p.y);
  return length(q)-t.y;
}

// @cappedTorus
float sdCappedTorus( vec3 p, vec2 sc, float ra, float rb)
{
  p.x = abs(p.x);
  float k = (sc.y*p.x>sc.x*p.y) ? dot(p.xy,sc) : length(p.xy);
  return sqrt( dot(p,p) + ra*ra - 2.0*ra*k ) - rb;
}

// @link
float sdLink( vec3 p, float le, float r1, float r2 )
{
  vec3 q = vec3( p.x, max(abs(p.y)-le,0.0), p.z );
  return length(vec2(length(q.xy)-r1,q.z)) - r2;
}

// @horseshoe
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

// @revolvedStar
float sdRevolvedCross( vec3 p, float o, float size, float thick )
{
  vec2 q = vec2( length(p.xz) - o, p.y );
  vec2 q1 = abs(q) - vec2(size, thick);
  vec2 q2 = abs(q) - vec2(thick, size);
  float d1 = length(max(q1,0.0)) + min(max(q1.x,q1.y),0.0);
  float d2 = length(max(q2,0.0)) + min(max(q2.x,q2.y),0.0);
  return min(d1, d2);
}

// @solidAngle
float sdSolidAngle(vec3 p, vec2 c, float ra)
{
  vec2 q = vec2( length(p.xz), p.y );
  float l = length(q) - ra;
  float m = length(q - c*clamp(dot(q,c),0.0,ra) );
  return max(l,m*sign(c.y*q.x-c.x*q.y));
}

// @cutSphere
float sdCutSphere( vec3 p, float r, float h )
{
  float w = sqrt(max(r*r-h*h, 0.0));
  vec2 q = vec2( length(p.xz), p.y );
  float s = max( (h-r)*q.x*q.x+w*w*(h+r-2.0*q.y), h*q.x-w*q.y );
  return (s<0.0) ? length(q)-r :
         (q.x<w) ? h - q.y     :
                   length(q-vec2(w,h));
}

// @cutHollowSphere
float sdCutHollowSphere( vec3 p, float r, float h, float t )
{
  float w = sqrt(max(r*r-h*h, 0.0));
  vec2 q = vec2( length(p.xz), p.y );
  return ((h*q.x<w*q.y) ? length(q-vec2(w,h)) : 
                          abs(length(q)-r) ) - t;
}

// @deathStar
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

// @vesicaSegment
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
