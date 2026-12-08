// ============================================================================
// IQ-SDF SUPREME ENGINE — Primitivas: Cilindros, Cápsulas y Conos
// Referencia: https://iquilezles.org/articles/distfunctions/
// Para agregar una primitiva: ver la receta en CLAUDE.md (sección Primitives).
// El GLSL de cada una está en glsl/primitives/cylinders.glsl (bloque "// @key").
// ============================================================================

(function () {
  const { registerPrimitive, P, Arg, Post } = window.SDFLibrary;

  registerPrimitive({
    key: 'infiniteCylinder',
    name: 'Infinite Cylinder (Cilindro Infinito)',
    category: 'cylinders',
    iqName: 'Infinite Cylinder - exact',
    params: [
      P('cx', 'Centro X (c.x)', 0, -5, 5, 0.05),
      P('cy', 'Centro Z (c.y)', 0, -5, 5, 0.05),
      P('cz', 'Radio (c.z)', 0.6, 0.05, 5, 0.05)
    ],
    args: [Arg.vec3('c')]
  });

  registerPrimitive({
    key: 'cone',
    name: 'Cone (Cono Exacto)',
    category: 'cylinders',
    iqName: 'Cone - exact',
    params: [
      P('angle', 'Ángulo Cono (rad)', 0.55, 0.05, 1.5, 0.02),
      P('h', 'Altura (h)', 1.5, 0.1, 10, 0.05)
    ],
    args: [Arg.sinCos('angle'), 'h']
  });

  registerPrimitive({
    key: 'coneBound',
    name: 'Cone Bound (Cono Rápido)',
    category: 'cylinders',
    iqName: 'Cone - bound (not exact!)',
    params: [
      P('angle', 'Ángulo Cono (rad)', 0.55, 0.05, 1.5, 0.02),
      P('h', 'Altura (h)', 1.5, 0.1, 10, 0.05)
    ],
    args: [Arg.sinCos('angle'), 'h']
  });

  registerPrimitive({
    key: 'infiniteCone',
    name: 'Infinite Cone (Cono Infinito)',
    category: 'cylinders',
    iqName: 'Infinite Cone - exact',
    params: [
      P('angle', 'Ángulo Cono (rad)', 0.5, 0.05, 1.5, 0.02)
    ],
    args: [Arg.sinCos('angle')]
  });

  registerPrimitive({
    key: 'capsule',
    name: 'Capsule / Line (Cápsula entre 2 Puntos)',
    category: 'cylinders',
    iqName: 'Capsule / Line - exact',
    params: [
      P('ax', 'Punto A.x', -0.8, -5, 5, 0.05),
      P('ay', 'Punto A.y', -0.6, -5, 5, 0.05),
      P('az', 'Punto A.z', 0, -5, 5, 0.05),
      P('bx', 'Punto B.x', 0.8, -5, 5, 0.05),
      P('by', 'Punto B.y', 0.6, -5, 5, 0.05),
      P('bz', 'Punto B.z', 0, -5, 5, 0.05),
      P('r', 'Radio (r)', 0.4, 0.02, 5, 0.02)
    ],
    args: [Arg.vec3('a'), Arg.vec3('b'), 'r']
  });

  registerPrimitive({
    key: 'verticalCapsule',
    name: 'Vertical Capsule (Cápsula Vertical)',
    category: 'cylinders',
    iqName: 'Vertical Capsule - exact',
    params: [
      P('h', 'Altura (h)', 1.2, 0, 10, 0.05),
      P('r', 'Radio (r)', 0.5, 0.02, 5, 0.02)
    ],
    args: ['h', 'r']
  });

  registerPrimitive({
    key: 'cappedCylinder',
    name: 'Capped Cylinder (Cilindro Vertical)',
    category: 'cylinders',
    iqName: 'Vertical Cylinder - exact',
    params: [
      P('h', 'Semi-Altura (h)', 1, 0.05, 10, 0.05),
      P('r', 'Radio (r)', 0.6, 0.05, 10, 0.05)
    ],
    args: ['h', 'r']
  });

  registerPrimitive({
    key: 'arbitraryCappedCylinder',
    name: 'Arbitrary Capped Cylinder (Cilindro A-B)',
    category: 'cylinders',
    iqName: 'Arbitrary Capped Cylinder - exact',
    params: [
      P('ax', 'Punto A.x', -0.7, -5, 5, 0.05),
      P('ay', 'Punto A.y', -0.7, -5, 5, 0.05),
      P('az', 'Punto A.z', 0, -5, 5, 0.05),
      P('bx', 'Punto B.x', 0.7, -5, 5, 0.05),
      P('by', 'Punto B.y', 0.7, -5, 5, 0.05),
      P('bz', 'Punto B.z', 0, -5, 5, 0.05),
      P('r', 'Radio (r)', 0.5, 0.05, 5, 0.05)
    ],
    args: [Arg.vec3('a'), Arg.vec3('b'), 'r']
  });

  registerPrimitive({
    key: 'roundedCylinder',
    name: 'Rounded Cylinder (Cilindro Redondeado)',
    category: 'cylinders',
    iqName: 'Rounded Cylinder - exact',
    params: [
      P('ra', 'Radio (ra)', 0.5, 0.05, 5, 0.05),
      P('rb', 'Bisel (rb)', 0.15, 0, 2, 0.02),
      P('h', 'Semi-Altura (h)', 0.8, 0.05, 5, 0.05)
    ],
    args: ['ra', 'rb', 'h']
  });

  registerPrimitive({
    key: 'cappedCone',
    name: 'Capped Cone (Cono Truncado Vertical)',
    category: 'cylinders',
    iqName: 'Capped Cone - exact',
    deps: ['dot2_vec2'],
    params: [
      P('h', 'Semi-Altura (h)', 0.9, 0.05, 5, 0.05),
      P('r1', 'Radio Base (r1)', 0.9, 0.02, 5, 0.05),
      P('r2', 'Radio Tope (r2)', 0.35, 0.02, 5, 0.05)
    ],
    args: ['h', 'r1', 'r2']
  });

  registerPrimitive({
    key: 'arbitraryCappedCone',
    name: 'Arbitrary Capped Cone (Cono Truncado A-B)',
    category: 'cylinders',
    iqName: 'Capped Cone (Segment) - exact',
    deps: ['dot2_vec3'],
    params: [
      P('ax', 'Punto A.x', -0.6, -5, 5, 0.05),
      P('ay', 'Punto A.y', -0.8, -5, 5, 0.05),
      P('az', 'Punto A.z', 0, -5, 5, 0.05),
      P('bx', 'Punto B.x', 0.6, -5, 5, 0.05),
      P('by', 'Punto B.y', 0.8, -5, 5, 0.05),
      P('bz', 'Punto B.z', 0, -5, 5, 0.05),
      P('ra', 'Radio A (ra)', 0.7, 0.02, 5, 0.05),
      P('rb', 'Radio B (rb)', 0.25, 0.02, 5, 0.05)
    ],
    args: [Arg.vec3('a'), Arg.vec3('b'), 'ra', 'rb']
  });

  registerPrimitive({
    key: 'roundCone',
    name: 'Round Cone (Cono Redondeado Vertical)',
    category: 'cylinders',
    iqName: 'Round Cone - exact',
    deps: ['dot2_vec2'],
    params: [
      P('r1', 'Radio Inferior (r1)', 0.7, 0.02, 5, 0.05),
      P('r2', 'Radio Superior (r2)', 0.25, 0.02, 5, 0.05),
      P('h', 'Altura (h)', 1.2, 0.05, 10, 0.05)
    ],
    args: ['r1', 'r2', 'h']
  });

  registerPrimitive({
    key: 'arbitraryRoundCone',
    name: 'Arbitrary Round Cone (Cono Redondeado A-B)',
    category: 'cylinders',
    iqName: 'Round Cone (Segment) - exact',
    deps: ['dot2_vec3'],
    params: [
      P('ax', 'Punto A.x', -0.6, -5, 5, 0.05),
      P('ay', 'Punto A.y', -0.6, -5, 5, 0.05),
      P('az', 'Punto A.z', 0, -5, 5, 0.05),
      P('bx', 'Punto B.x', 0.6, -5, 5, 0.05),
      P('by', 'Punto B.y', 0.6, -5, 5, 0.05),
      P('bz', 'Punto B.z', 0, -5, 5, 0.05),
      P('r1', 'Radio A (r1)', 0.6, 0.02, 5, 0.05),
      P('r2', 'Radio B (r2)', 0.2, 0.02, 5, 0.05)
    ],
    args: [Arg.vec3('a'), Arg.vec3('b'), 'r1', 'r2']
  });
})();
