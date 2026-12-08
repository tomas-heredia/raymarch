// ============================================================================
// IQ-SDF SUPREME ENGINE — Primitivas: Toroides y Esferas Cortadas
// Referencia: https://iquilezles.org/articles/distfunctions/
// Para agregar una primitiva: ver la receta en CLAUDE.md (sección Primitives).
// El GLSL de cada una está en glsl/primitives/torus-spheres.glsl (bloque "// @key").
// ============================================================================

(function () {
  const { registerPrimitive, P, Arg, Post } = window.SDFLibrary;

  registerPrimitive({
    key: 'torus',
    name: 'Torus (Toroide / Dona)',
    category: 'torus_spheres',
    iqName: 'Torus - exact',
    params: [
      P('tx', 'Radio Mayor (t.x)', 1.1, 0.05, 10, 0.05),
      P('ty', 'Radio Tubo (t.y)', 0.35, 0.02, 5, 0.02)
    ],
    args: [Arg.vec2('t')]
  });

  registerPrimitive({
    key: 'cappedTorus',
    name: 'Capped Torus (Arco Toroidal)',
    category: 'torus_spheres',
    iqName: 'Capped Torus - exact',
    params: [
      P('angle', 'Ángulo Apertura (rad)', 2, 0.1, 3.1, 0.05),
      P('ra', 'Radio Mayor (ra)', 1.1, 0.1, 10, 0.05),
      P('rb', 'Radio Tubo (rb)', 0.3, 0.02, 5, 0.02)
    ],
    args: [Arg.sinCos('angle'), 'ra', 'rb']
  });

  registerPrimitive({
    key: 'link',
    name: 'Link (Eslabón de Cadena)',
    category: 'torus_spheres',
    iqName: 'Link - exact',
    params: [
      P('le', 'Elongación (le)', 0.5, 0, 5, 0.05),
      P('r1', 'Radio Mayor (r1)', 0.75, 0.05, 5, 0.05),
      P('r2', 'Radio Tubo (r2)', 0.25, 0.02, 3, 0.02)
    ],
    args: ['le', 'r1', 'r2']
  });

  registerPrimitive({
    key: 'horseshoe',
    name: 'Horseshoe (Herradura 3D)',
    category: 'torus_spheres',
    iqName: 'Horseshoe - exact',
    params: [
      P('angle', 'Ángulo Arco (rad)', 1.3, 0.1, 3, 0.05),
      P('r', 'Radio Arco (r)', 1, 0.1, 5, 0.05),
      P('le', 'Largo Brazos (le)', 0.7, 0, 5, 0.05),
      P('wx', 'Grosor X (w.x)', 0.22, 0.02, 2, 0.02),
      P('wy', 'Grosor Y (w.y)', 0.22, 0.02, 2, 0.02)
    ],
    args: [Arg.cosSin('angle'), 'r', 'le', Arg.vec2('w')]
  });

  registerPrimitive({
    key: 'revolvedStar',
    name: 'Revolved Profile (opRevolution 2D→3D)',
    category: 'torus_spheres',
    iqName: 'opRevolution (2D Cross Revolved)',
    params: [
      P('o', 'Radio Revolución (o)', 1, 0, 5, 0.05),
      P('size', 'Tamaño Perfil', 0.55, 0.05, 3, 0.05),
      P('thick', 'Grosor Perfil', 0.18, 0.02, 2, 0.02)
    ],
    args: ['o', 'size', 'thick']
  });

  registerPrimitive({
    key: 'solidAngle',
    name: 'Solid Angle (Sector Cónico Esférico)',
    category: 'torus_spheres',
    iqName: 'Solid Angle - exact',
    params: [
      P('angle', 'Ángulo (rad)', 0.65, 0.05, 1.55, 0.05),
      P('ra', 'Radio Esfera (ra)', 1.3, 0.1, 10, 0.05)
    ],
    args: [Arg.sinCos('angle'), 'ra']
  });

  registerPrimitive({
    key: 'cutSphere',
    name: 'Cut Sphere (Esfera Cortada)',
    category: 'torus_spheres',
    iqName: 'Cut Sphere - exact',
    params: [
      P('r', 'Radio (r)', 1.2, 0.1, 10, 0.05),
      P('h', 'Altura Corte (h)', 0.3, -5, 5, 0.05)
    ],
    args: ['r', 'h']
  });

  registerPrimitive({
    key: 'cutHollowSphere',
    name: 'Cut Hollow Sphere (Cuenco Esférico Hueco)',
    category: 'torus_spheres',
    iqName: 'Cut Hollow Sphere - exact',
    params: [
      P('r', 'Radio (r)', 1.2, 0.1, 10, 0.05),
      P('h', 'Altura Corte (h)', 0.2, -5, 5, 0.05),
      P('t', 'Espesor Pared (t)', 0.12, 0.01, 2, 0.01)
    ],
    args: ['r', 'h', 't']
  });

  registerPrimitive({
    key: 'deathStar',
    name: 'Death Star (Estrella de la Muerte)',
    category: 'torus_spheres',
    iqName: 'Death Star - exact',
    params: [
      P('ra', 'Radio Principal (ra)', 1.2, 0.1, 10, 0.05),
      P('rb', 'Radio Cavidad (rb)', 0.85, 0.05, 10, 0.05),
      P('d', 'Distancia Corte (d)', 1.4, 0.05, 10, 0.05)
    ],
    args: ['ra', 'rb', 'd']
  });

  registerPrimitive({
    key: 'vesicaSegment',
    name: 'Revolved Vesica (Vésica Revolucionada)',
    category: 'torus_spheres',
    iqName: 'Revolved Vesica - exact',
    params: [
      P('ax', 'Punto A.x', 0, -5, 5, 0.05),
      P('ay', 'Punto A.y', -1, -5, 5, 0.05),
      P('az', 'Punto A.z', 0, -5, 5, 0.05),
      P('bx', 'Punto B.x', 0, -5, 5, 0.05),
      P('by', 'Punto B.y', 1, -5, 5, 0.05),
      P('bz', 'Punto B.z', 0, -5, 5, 0.05),
      P('w', 'Ancho (w)', 0.65, 0.05, 5, 0.05)
    ],
    args: [Arg.vec3('a'), Arg.vec3('b'), 'w']
  });
})();
