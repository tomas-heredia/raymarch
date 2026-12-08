// ============================================================================
// Filas del inspector (DOM armado a mano) y formatos de números para la UI. Sin estado: cada fila
// recibe su valor y un onChange. Lo usan app.js y full-glsl-export.js (window.SDFUI).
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

    const lbl = document.createElement('span');
    lbl.className = 'control-label';
    lbl.textContent = label;
    lbl.title = label;

    const wrap = document.createElement('div');
    wrap.className = 'control-inputs';

    const range = document.createElement('input');
    range.type = 'range';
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
    row.appendChild(lbl);
    row.appendChild(wrap);
    return row;
  }

  function buildVec3Row(label, vecObj, step, onChange) {
    const row = document.createElement('div');
    row.className = 'control-row';

    const lbl = document.createElement('span');
    lbl.className = 'control-label';
    lbl.textContent = label;
    lbl.title = label;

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

    row.appendChild(lbl);
    row.appendChild(grid);
    return row;
  }

  function buildTextRow(label, value, onChange) {
    const row = document.createElement('div');
    row.className = 'control-row';

    const lbl = document.createElement('span');
    lbl.className = 'control-label';
    lbl.textContent = label;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'text-input';
    inp.value = value;
    inp.addEventListener('input', () => onChange(inp.value));

    row.appendChild(lbl);
    row.appendChild(inp);
    return row;
  }

  function buildSelectRow(label, value, options, onChange) {
    const row = document.createElement('div');
    row.className = 'control-row';

    const lbl = document.createElement('span');
    lbl.className = 'control-label';
    lbl.textContent = label;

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

    row.appendChild(lbl);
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

    const lbl = document.createElement('span');
    lbl.className = 'control-label';
    lbl.textContent = label;

    const wrap = document.createElement('div');
    wrap.className = 'control-inputs';

    const col = document.createElement('input');
    col.type = 'color';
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
    row.appendChild(lbl);
    row.appendChild(wrap);
    return row;
  }

  // API del módulo. También queda en window.SDFUI mientras haya scripts clásicos que la lean.
  const API = {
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
  window.SDFUI = API;
  export default API;
  export { buildInfoRow, buildSection, buildSliderRow, buildVec3Row, buildTextRow, buildSelectRow, buildCheckboxRow, buildColorRow, escapeHtml, formatCount, formatBytes, fmtLen, fmtVec };
