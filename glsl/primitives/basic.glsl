// ============================================================================
// Primitivas: Básicas y Cajas (GLSL de js/primitives/basic.js)
// Cada bloque "// @key" es la función de la primitiva con esa key; registerPrimitive la toma
// de acá. El texto va al shader byte por byte (lo comprueban los goldens): no reformatear ni
// sacar espacios al final de línea. Formato: ver js/glsl-sources.js.
// Referencia: https://iquilezles.org/articles/distfunctions/
// ============================================================================

// @sphere
float sphere(vec3 p, float rad) 
{
    return length(p) - rad;
}

// @box
float sdBox( vec3 p, vec3 b )
{
  vec3 q = abs(p) - b;
  return length(max(q,0.0)) + min(max(q.x,max(q.y,q.z)),0.0);
}

// @roundBox
float sdRoundBox( vec3 p, vec3 b, float r )
{
  vec3 q = abs(p) - b + r;
  return length(max(q,0.0)) + min(max(q.x,max(q.y,q.z)),0.0) - r;
}

// @boxFrame
float sdBoxFrame( vec3 p, vec3 b, float e )
{
       p = abs(p  )-b;
  vec3 q = abs(p+e)-e;
  return min(min(
      length(max(vec3(p.x,q.y,q.z),0.0))+min(max(p.x,max(q.y,q.z)),0.0),
      length(max(vec3(q.x,p.y,q.z),0.0))+min(max(q.x,max(p.y,q.z)),0.0)),
      length(max(vec3(q.x,q.y,p.z),0.0))+min(max(q.x,max(q.y,p.z)),0.0));
}

// @ellipsoid
float sdEllipsoid( vec3 p, vec3 r )
{
  float k0 = length(p/r);
  float k1 = length(p/(r*r));
  return k0*(k0-1.0)/k1;
}
