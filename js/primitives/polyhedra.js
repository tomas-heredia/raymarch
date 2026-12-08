// ============================================================================
// IQ-SDF SUPREME ENGINE — Primitivas: Poliedros, Prismas y Superficies
// Referencia: https://iquilezles.org/articles/distfunctions/
// Para agregar una primitiva: ver la receta en CLAUDE.md (sección Primitives).
// El GLSL de cada una está en glsl/primitives/polyhedra.glsl (bloque "// @key").
// ============================================================================

(function () {
  const { registerPrimitive, P, Arg, Post } = window.SDFLibrary;

  registerPrimitive({
    key: 'extrudedCross',
    name: 'Extruded Cross (opExtrussion 2D→3D)',
    category: 'polyhedra',
    iqName: 'opExtrussion (2D Cross Extruded)',
    params: [
      P('size', 'Largo Brazo (b.x)', 1.1, 0.1, 5, 0.05),
      P('thick', 'Ancho Brazo (b.y)', 0.35, 0.05, 3, 0.05),
      P('h', 'Extrusión Z (h)', 0.45, 0.02, 5, 0.05)
    ],
    args: ['size', 'thick', 'h']
  });

  registerPrimitive({
    key: 'plane',
    name: 'Plane (Plano Infinito)',
    category: 'polyhedra',
    iqName: 'Plane - exact',
    params: [
      P('nx', 'Normal X', 0, -1, 1, 0.05),
      P('ny', 'Normal Y', 1, -1, 1, 0.05),
      P('nz', 'Normal Z', 0, -1, 1, 0.05),
      P('h', 'Desplazamiento (h)', 1.5, -10, 10, 0.1)
    ],
    args: [Arg.vec3('n'), 'h']
  });

  registerPrimitive({
    key: 'hexPrism',
    name: 'Hexagonal Prism (Prisma Hexagonal)',
    category: 'polyhedra',
    iqName: 'Hexagonal Prism - exact',
    params: [
      P('hx', 'Radio Hexágono (h.x)', 0.9, 0.05, 10, 0.05),
      P('hy', 'Profundidad Z (h.y)', 0.5, 0.05, 10, 0.05)
    ],
    args: [Arg.vec2('h')]
  });

  registerPrimitive({
    key: 'triPrism',
    name: 'Triangular Prism (Prisma Triangular)',
    category: 'polyhedra',
    iqName: 'Triangular Prism - bound',
    params: [
      P('hx', 'Tamaño Triángulo (h.x)', 1, 0.05, 10, 0.05),
      P('hy', 'Profundidad Z (h.y)', 0.5, 0.05, 10, 0.05)
    ],
    args: [Arg.vec2('h')]
  });

  registerPrimitive({
    key: 'rhombus',
    name: 'Rhombus (Rombo 3D)',
    category: 'polyhedra',
    iqName: 'Rhombus - exact',
    deps: ['ndot'],
    params: [
      P('la', 'Diagonal A (la)', 1.1, 0.05, 5, 0.05),
      P('lb', 'Diagonal B (lb)', 0.7, 0.05, 5, 0.05),
      P('h', 'Semi-Altura Y (h)', 0.25, 0.02, 5, 0.02),
      P('ra', 'Redondeo (ra)', 0.08, 0, 2, 0.02)
    ],
    args: ['la', 'lb', 'h', 'ra']
  });

  registerPrimitive({
    key: 'octahedron',
    name: 'Octahedron (Octaedro Exacto)',
    category: 'polyhedra',
    iqName: 'Octahedron - exact',
    params: [
      P('s', 'Tamaño (s)', 1.3, 0.05, 10, 0.05)
    ],
    args: ['s']
  });

  registerPrimitive({
    key: 'octahedronBound',
    name: 'Octahedron Bound (Octaedro Rápido)',
    category: 'polyhedra',
    iqName: 'Octahedron - bound (not exact)',
    params: [
      P('s', 'Tamaño (s)', 1.3, 0.05, 10, 0.05)
    ],
    args: ['s']
  });

  registerPrimitive({
    key: 'pyramid',
    name: 'Pyramid (Pirámide Exacta)',
    category: 'polyhedra',
    iqName: 'Pyramid - exact',
    params: [
      P('h', 'Altura (h)', 1.3, 0.1, 10, 0.05)
    ],
    args: ['h']
  });

  registerPrimitive({
    key: 'triangle',
    name: 'Triangle 3D (Triángulo Exacto)',
    category: 'polyhedra',
    iqName: 'Triangle - exact',
    deps: ['dot2_vec3'],
    params: [
      P('ax', 'Vértice A.x', -1, -5, 5, 0.05),
      P('ay', 'Vértice A.y', -0.7, -5, 5, 0.05),
      P('az', 'Vértice A.z', 0, -5, 5, 0.05),
      P('bx', 'Vértice B.x', 1, -5, 5, 0.05),
      P('by', 'Vértice B.y', -0.7, -5, 5, 0.05),
      P('bz', 'Vértice B.z', 0, -5, 5, 0.05),
      P('cx', 'Vértice C.x', 0, -5, 5, 0.05),
      P('cy', 'Vértice C.y', 1, -5, 5, 0.05),
      P('cz', 'Vértice C.z', 0, -5, 5, 0.05),
      P('th', 'Grosor Superficie', 0.06, 0.01, 1, 0.01)
    ],
    args: [Arg.vec3('a'), Arg.vec3('b'), Arg.vec3('c')],
    post: Post.thickness('th')
  });

  registerPrimitive({
    key: 'quad',
    name: 'Quad 3D (Cuadrilátero Exacto)',
    category: 'polyhedra',
    iqName: 'Quad - exact',
    deps: ['dot2_vec3'],
    params: [
      P('ax', 'Vértice A.x', -1, -5, 5, 0.05),
      P('ay', 'Vértice A.y', -1, -5, 5, 0.05),
      P('az', 'Vértice A.z', 0, -5, 5, 0.05),
      P('bx', 'Vértice B.x', 1, -5, 5, 0.05),
      P('by', 'Vértice B.y', -1, -5, 5, 0.05),
      P('bz', 'Vértice B.z', 0, -5, 5, 0.05),
      P('cx', 'Vértice C.x', 1, -5, 5, 0.05),
      P('cy', 'Vértice C.y', 1, -5, 5, 0.05),
      P('cz', 'Vértice C.z', 0, -5, 5, 0.05),
      P('dx', 'Vértice D.x', -1, -5, 5, 0.05),
      P('dy', 'Vértice D.y', 1, -5, 5, 0.05),
      P('dz', 'Vértice D.z', 0, -5, 5, 0.05),
      P('th', 'Grosor Superficie', 0.06, 0.01, 1, 0.01)
    ],
    args: [Arg.vec3('a'), Arg.vec3('b'), Arg.vec3('c'), Arg.vec3('d')],
    post: Post.thickness('th')
  });
})();
