// ============================================================================
// Control de código redundante o sin uso en un GLSL generado (Node, sin dependencias).
//   node tools/glsl-dead-code.js archivo.frag [otro.frag ...]
// Solo informa, no cambia nada. Busca:
//   - funciones que nunca se llaman desde main() (directa o indirectamente)
//   - uniforms y variables globales que nadie lee
//   - variables locales declaradas y nunca leídas, o que solo copian otra variable
//   - literales numéricos largos repetidos (candidatos a una constante compartida)
//   - líneas de código idénticas repetidas, y bytes de comentarios
// Todo lo que reporta como "sin uso" se puede quitar sin cambiar un solo píxel.
// El análisis es léxico (no es un compilador): sirve para el código de shader-generator.js,
// que no usa macros ni sobrecargas raras; revisar a mano antes de borrar algo.
// ============================================================================
const fs = require('fs');

const KEYWORDS = new Set(('float int bool void vec2 vec3 vec4 ivec2 ivec3 ivec4 bvec2 bvec3 bvec4 mat2 mat3 mat4 ' +
  'sampler2D sampler3D uniform const in out inout highp mediump lowp precision if else for while do return break ' +
  'continue discard true false struct').split(' '));
const TYPES = /^(?:float|int|bool|[ib]?vec[234]|mat[234]|sampler[23]D)$/;

function stripComments(src) {
  let bytes = 0;
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, m => { bytes += m.length; return ' '; })
    .replace(/\/\/[^\n]*/g, m => { bytes += m.length; return ''; });
  return { code, commentBytes: bytes };
}

// Bloques de primer nivel: funciones (con cuerpo) y declaraciones globales
function topLevel(code) {
  const funcs = [], globals = [];
  let depth = 0, start = 0;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const chunk = code.slice(start, i + 1);
        const m = /(\w+)\s+(\w+)\s*\(([^)]*)\)\s*\{/.exec(chunk);
        if (m) {
          const bodyStart = chunk.indexOf('{', m.index);
          funcs.push({ name: m[2], params: m[3], body: chunk.slice(bodyStart), text: chunk.slice(m.index) });
        }
        start = i + 1;
      }
    } else if (ch === ';' && depth === 0) {
      const decl = code.slice(start, i + 1).replace(/#[^\n]*\n/g, '').trim();
      if (decl && !/^precision\b/.test(decl)) globals.push(decl);
      start = i + 1;
    } else if (ch === '\n' && depth === 0 && /^\s*#/.test(code.slice(start, i))) {
      start = i + 1; // directivas del preprocesador
    }
  }
  return { funcs, globals };
}

const idents = s => s.match(/[A-Za-z_]\w*/g) || [];

function analyze(src) {
  const { code, commentBytes } = stripComments(src);
  const { funcs, globals } = topLevel(code);
  const byName = new Map(funcs.map(f => [f.name, f]));

  // Alcance desde main()
  const reachable = new Set();
  const stack = ['main'];
  while (stack.length) {
    const n = stack.pop();
    if (reachable.has(n) || !byName.has(n)) continue;
    reachable.add(n);
    for (const id of idents(byName.get(n).body)) if (byName.has(id) && !reachable.has(id)) stack.push(id);
  }
  const deadFuncs = funcs.filter(f => !reachable.has(f.name)).map(f => ({ name: f.name, bytes: f.text.length }));

  // Globales: uniform / const / variables. Se cuentan las lecturas en funciones alcanzables.
  const liveText = funcs.filter(f => reachable.has(f.name)).map(f => f.body).join('\n');
  const liveIds = new Map();
  for (const id of idents(liveText)) liveIds.set(id, (liveIds.get(id) || 0) + 1);
  const deadGlobals = [];
  for (const g of globals) {
    const m = /(\w+)\s*(?:=|;|\[)/.exec(g.replace(/^(?:uniform|const)\s+(?:highp|mediump|lowp\s+)?/, ''));
    const name = m && m[1];
    if (name && !KEYWORDS.has(name) && !liveIds.has(name)) deadGlobals.push({ decl: g, bytes: g.length });
  }

  // Locales sin leer, y copias triviales (vec3 p1 = p;) dentro de funciones alcanzables
  const deadLocals = [], copies = [];
  for (const f of funcs.filter(f => reachable.has(f.name))) {
    const declRe = /\b(float|int|bool|[ib]?vec[234]|mat[234])\s+(\w+)\s*(=\s*([^;]+))?;/g;
    let m;
    while ((m = declRe.exec(f.body))) {
      const name = m[2];
      if (TYPES.test(name)) continue;
      const after = f.body.slice(m.index + m[0].length);
      // lecturas: apariciones que no son el lado izquierdo de una asignación simple
      const reads = (after.match(new RegExp(`\\b${name}\\b(?!\\s*=[^=])`, 'g')) || []).length;
      if (reads === 0) deadLocals.push({ fn: f.name, name, decl: m[0].trim() });
      else if (m[4] && /^[A-Za-z_]\w*$/.test(m[4].trim()) && !KEYWORDS.has(m[4].trim())) copies.push({ fn: f.name, decl: m[0].trim() });
    }
  }

  // Literales largos repetidos (>= 6 caracteres) y ahorro si fueran una constante de 3 letras
  const lits = new Map();
  for (const l of code.match(/(?<![\w.])-?\d+\.\d+(?:e-?\d+)?(?![\w.])/g) || []) {
    const a = l.replace(/^-/, '');
    if (a.length >= 6) lits.set(a, (lits.get(a) || 0) + 1);
  }
  const repeatedLits = [...lits].filter(([, n]) => n > 1).map(([lit, n]) => ({ lit, n, save: (n - 1) * (lit.length - 3) - (lit.length + 18) }))
    .sort((a, b) => b.save - a.save);

  // Líneas de código idénticas repetidas (sin contar llaves y líneas cortas)
  const lineCount = new Map();
  for (const line of code.split('\n').map(s => s.trim()).filter(s => s.length > 20)) lineCount.set(line, (lineCount.get(line) || 0) + 1);
  const repeatedLines = [...lineCount].filter(([, n]) => n > 1).map(([line, n]) => ({ line, n }));

  return { size: src.length, commentBytes, funcs: funcs.length, deadFuncs, deadGlobals, deadLocals, copies, repeatedLits, repeatedLines };
}

function report(file, r) {
  const kb = b => `${(b / 1024).toFixed(1)} KB`;
  const out = [`\n=== ${file} (${kb(r.size)}, ${r.funcs} funciones) ===`];
  const deadBytes = r.deadFuncs.reduce((s, f) => s + f.bytes, 0) + r.deadGlobals.reduce((s, g) => s + g.bytes, 0);
  out.push(`Sin uso (se puede quitar sin cambiar el resultado): ${kb(deadBytes)}`);
  for (const f of r.deadFuncs) out.push(`  función  ${f.name}  (${f.bytes} B)`);
  for (const g of r.deadGlobals) out.push(`  global   ${g.decl}`);
  for (const l of r.deadLocals) out.push(`  local    ${l.fn}: ${l.decl}`);
  if (r.copies.length) out.push(`Copias triviales (alias de otra variable): ${r.copies.length}`);
  for (const c of r.copies.slice(0, 10)) out.push(`  ${c.fn}: ${c.decl}`);
  const litSave = r.repeatedLits.filter(l => l.save > 0);
  out.push(`Literales largos repetidos: ${r.repeatedLits.length} (ahorro posible como constantes: ${kb(litSave.reduce((s, l) => s + l.save, 0))})`);
  for (const l of r.repeatedLits.slice(0, 8)) out.push(`  ${l.lit} ×${l.n}`);
  out.push(`Líneas idénticas repetidas: ${r.repeatedLines.length}`);
  for (const l of r.repeatedLines.slice(0, 8)) out.push(`  ×${l.n}  ${l.line.slice(0, 100)}`);
  out.push(`Comentarios: ${kb(r.commentBytes)} (${(100 * r.commentBytes / r.size).toFixed(1)} %)`);
  console.log(out.join('\n'));
}

if (require.main === module) {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('Uso: node tools/glsl-dead-code.js archivo.frag [...]'); process.exit(1); }
  for (const f of files) report(f, analyze(fs.readFileSync(f, 'utf8')));
}

module.exports = { analyze };
