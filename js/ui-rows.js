// ============================================================================
// Filas del inspector (DOM armado a mano) y formatos de números para la UI. Sin estado: cada fila
// recibe su valor y un onChange. Lo usan los app-*.js y full-glsl-export.js.
// ============================================================================

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function formatCount(n) {
    return Number(n).toLocaleString('es-AR');
  }

  function formatBytes(b) {
    if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
    if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${b} B`;
  }

  function fmtLen(v) {
    return String(Number(Number(v).toFixed(Math.abs(v) >= 100 ? 1 : 3)));
  }

  function fmtVec(v) {
    return `(${fmtLen(v.x)}, ${fmtLen(v.y)}, ${fmtLen(v.z)})`;
  }

  // ==========================================================================
  // Teclado: foco estable al redibujar y flechas en las listas
  // ==========================================================================
  const FOCUSABLE = 'button, input, select, textarea, a[href], summary';

  // Nombre de un control que sobrevive a un redibujado: su fila de lista, su sección y su etiqueta
  function focusKey(el) {
    const row = el.closest('.control-row, .checkbox-row');
    return [
      el.closest('[data-item]')?.dataset.item,
      el.closest('.inspector-section')?.querySelector('.section-title')?.textContent,
      row ? row.querySelector('.control-label, span')?.textContent : el.dataset.act || el.dataset.focus || el.textContent.trim(),
      row ? el.getAttribute('aria-label') : '', // X, Y y Z comparten fila
      el.tagName, el.type
    ].join('|');
  }

  // Redibuja un panel entero sin perder el foco ni el scroll. subject dice qué muestra (la pestaña, la
  // forma): si cambia, el scroll vuelve arriba. Si el control enfocado ya no está o quedó
  // deshabilitado, el foco pasa a fallback (un selector), si hay uno.
  function redrawPanel(container, subject, draw, fallback = null) {
    const el = document.activeElement;
    const had = el !== container && container.contains(el);
    const key = had ? focusKey(el) : null;
    const twins = () => [...container.querySelectorAll(FOCUSABLE)].filter(x => focusKey(x) === key);
    const nth = had ? twins().indexOf(el) : -1; // dos filas pueden llamarse igual ("Frecuencia")
    const caret = had && el.type === 'text' ? [el.selectionStart, el.selectionEnd] : null;
    const top = container.dataset.subject === subject ? container.scrollTop : 0;

    container.innerHTML = '';
    draw();
    container.dataset.subject = subject;
    container.scrollTop = top;

    if (!had) return;
    const same = twins();
    let next = same[nth] || same[0];
    if ((!next || next.disabled) && fallback) next = container.querySelector(fallback);
    next?.focus({ preventScroll: true });
    if (caret && next?.type === 'text') next.setSelectionRange(...caret);
  }

  // Deja el foco en una fila de lista (después de redibujarla)
  function focusListItem(id) {
    document.querySelector(`[data-item="${id}"] .node-info`)?.focus();
  }

  // ↑ ↓ Inicio Fin en una lista de filas [data-item]: elige la fila y le pasa el foco
  function onListArrows(e, list) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const rows = [...list.querySelectorAll('[data-item]')];
    const i = rows.indexOf(e.target.closest('[data-item]'));
    const to = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: rows.length - 1 }[e.key];
    if (i < 0 || to === undefined) return;
    e.preventDefault();
    if (!rows[to] || to === i) return;
    const id = rows[to].dataset.item;
    rows[to].querySelector('.node-info').click();
    focusListItem(id);
  }

  // Etiqueta conectada con su campo
  let fieldCount = 0;
  function buildLabel(text, field) {
    const lbl = document.createElement('label');
    lbl.className = 'control-label';
    lbl.textContent = text;
    lbl.title = text;
    field.id = `campo-${++fieldCount}`;
    lbl.htmlFor = field.id;
    return lbl;
  }

  // ==========================================================================
  function buildInfoRow(label, value) {
    const row = document.createElement('div');
    row.className = 'control-row';
    const lbl = document.createElement('span');
    lbl.className = 'control-label';
    lbl.textContent = label;
    const val = document.createElement('span');
    val.className = 'control-value';
    val.textContent = value;
    row.appendChild(lbl);
    row.appendChild(val);
    return row;
  }

  function buildSection(title, rows) {
    const sec = document.createElement('div');
    sec.className = 'inspector-section';

    const head = document.createElement('div');
    head.className = 'section-title';
    head.textContent = title;
    sec.appendChild(head);

    const body = document.createElement('div');
    body.className = 'section-content';
    rows.forEach(r => { if (r) body.appendChild(r); });
    sec.appendChild(body);
    return sec;
  }

  function buildSliderRow(label, value, min, max, step, onChange) {
    const row = document.createElement('div');
    row.className = 'control-row';

    const wrap = document.createElement('div');
    wrap.className = 'control-inputs';

    const range = document.createElement('input');
    range.type = 'range';
    range.setAttribute('aria-label', label);
    range.min = min;
    range.max = max;
    range.step = step;
    range.value = value;

    const num = document.createElement('input');
    num.type = 'number';
    num.className = 'num-input';
    num.step = step;
    num.value = value;

    range.addEventListener('input', () => {
      const v = parseFloat(range.value);
      num.value = v;
      onChange(v);
    });

    num.addEventListener('input', () => {
      const v = parseFloat(num.value);
      if (!isNaN(v)) {
        range.value = v;
        onChange(v);
      }
    });

    wrap.appendChild(range);
    wrap.appendChild(num);
    row.appendChild(buildLabel(label, num));
    row.appendChild(wrap);
    return row;
  }

  function buildVec3Row(label, vecObj, step, onChange) {
    const row = document.createElement('div');
    row.className = 'control-row';

    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);

    const grid = document.createElement('div');
    grid.className = 'vec3-grid';

    ['x', 'y', 'z'].forEach(axis => {
      const field = document.createElement('div');
      field.className = 'vec3-field';

      const tag = document.createElement('span');
      tag.className = `vec3-tag tag-${axis}`;
      tag.textContent = axis.toUpperCase();

      const inp = document.createElement('input');
      inp.type = 'number';
      inp.setAttribute('aria-label', `${label} ${axis.toUpperCase()}`);
      inp.step = step;
      inp.value = vecObj[axis];

      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        if (!isNaN(v)) {
          vecObj[axis] = v;
          onChange(vecObj);
        }
      });

      field.appendChild(tag);
      field.appendChild(inp);
      grid.appendChild(field);
    });

    row.appendChild(buildLabel(label, grid.querySelector('input')));
    row.appendChild(grid);
    return row;
  }

  function buildTextRow(label, value, onChange) {
    const row = document.createElement('div');
    row.className = 'control-row';

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'text-input';
    inp.value = value;
    inp.addEventListener('input', () => onChange(inp.value));

    row.appendChild(buildLabel(label, inp));
    row.appendChild(inp);
    return row;
  }

  function buildSelectRow(label, value, options, onChange) {
    const row = document.createElement('div');
    row.className = 'control-row';

    const sel = document.createElement('select');
    sel.className = 'select-input';
    options.forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      if (o.value === value) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', () => onChange(sel.value));

    row.appendChild(buildLabel(label, sel));
    row.appendChild(sel);
    return row;
  }

  function buildCheckboxRow(label, checked, onChange) {
    const row = document.createElement('label');
    row.className = 'checkbox-row';

    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = !!checked;
    chk.addEventListener('change', () => onChange(chk.checked));

    const span = document.createElement('span');
    span.textContent = label;

    row.appendChild(chk);
    row.appendChild(span);
    return row;
  }

  function buildColorRow(label, value, onChange) {
    const row = document.createElement('div');
    row.className = 'control-row';

    const wrap = document.createElement('div');
    wrap.className = 'control-inputs';

    const col = document.createElement('input');
    col.type = 'color';
    col.setAttribute('aria-label', `${label}: elegir color`);
    col.value = value || '#ff3366';

    const txt = document.createElement('input');
    txt.type = 'text';
    txt.className = 'text-input';
    txt.style.fontFamily = 'var(--font-code)';
    txt.value = value || '#ff3366';

    col.addEventListener('input', () => {
      txt.value = col.value;
      onChange(col.value);
    });

    txt.addEventListener('change', () => {
      if (/^#[0-9a-fA-F]{6}$/.test(txt.value)) {
        col.value = txt.value;
        onChange(txt.value);
      }
    });

    wrap.appendChild(col);
    wrap.appendChild(txt);
    row.appendChild(buildLabel(label, txt));
    row.appendChild(wrap);
    return row;
  }

  // API del módulo (export default)
  const API = {
    redrawPanel,
    focusListItem,
    onListArrows,
    buildInfoRow,
    buildSection,
    buildSliderRow,
    buildVec3Row,
    buildTextRow,
    buildSelectRow,
    buildCheckboxRow,
    buildColorRow,
    escapeHtml,
    formatCount,
    formatBytes,
    fmtLen,
    fmtVec
  };
  export default API;
  export { redrawPanel, focusListItem, onListArrows, buildInfoRow, buildSection, buildSliderRow, buildVec3Row, buildTextRow, buildSelectRow, buildCheckboxRow, buildColorRow, escapeHtml, formatCount, formatBytes, fmtLen, fmtVec };
