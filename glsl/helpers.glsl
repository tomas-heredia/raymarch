// ============================================================================
// Helpers GLSL de las primitivas y de las operaciones (registerHelper en js/sdf-library.js).
// Cada bloque "// @nombre" es el helper con ese nombre; las dependencias se declaran en el .js.
// El texto va al shader byte por byte (lo comprueban los goldens): no reformatear ni sacar
// espacios al final de línea. Formato: ver js/glsl-sources.js.
// ============================================================================

// @dot2_vec2
float dot2(vec2 v) { return dot(v, v); }

// @dot2_vec3
float dot2(vec3 v) { return dot(v, v); }

// @ndot
float ndot(vec2 a, vec2 b) { return a.x*b.x - a.y*b.y; }

// @sdRound3
vec3 round3(vec3 v) { return floor(v + 0.5); }

// @opRepPolar
vec2 opRepPolar(vec2 p, float repetitions)
{
  float angle = 6.28318530718 / repetitions;
  float a = atan(p.y, p.x) + angle * 0.5;
  float r = length(p);
  a = mod(a, angle) - angle * 0.5;
  return vec2(cos(a), sin(a)) * r;
}

// @opXor
float opXor(float a, float b)
{
  return max(min(a, b), -max(a, b));
}

// @opSmoothUnion
float opSmoothUnion( float a, float b, float k )
{
  k *= 4.0;
  float h = max(k-abs(a-b),0.0);
  return min(a, b) - h*h*0.25/k;
}

// @opSmoothSubtraction
float opSmoothSubtraction( float a, float b, float k )
{
  return -opSmoothUnion(a,-b,k);

  // k *= 4.0;
  // float h = max(k-abs(-a-b),0.0);
  // return max(-a, b) + h*h*0.25/k;
}

// @opSmoothIntersection
float opSmoothIntersection( float a, float b, float k )
{
  return -opSmoothUnion(-a,-b,k);

  // k *= 4.0;
  // float h = max(k-abs(a-b),0.0);
  // return max(a, b) + h*h*0.25/k;
}

// @rotate2d
mat2 rotate2d(float _angle){
    return mat2(cos(_angle),-sin(_angle),
                sin(_angle),cos(_angle));
}
