// ════════════════════════════════════════════════════════════════
// courses/sheet.js
//
// A spreadsheet for a lesson page (docs/courses.md, "Sheet"): tabs, a formula
// bar, and a grid that works the way Excel's does. Type and press Enter, Tab
// or an arrow; F2 edits what's there; Delete clears; Ctrl+C, X, V, Z, Y and D
// (Cmd on a Mac). While a formula is being typed, clicking a cell (or dragging
// across some) puts its address in, and so do the arrow keys after an
// operator; F4 cycles the $ signs. Dragging the square at the corner of the
// selection fills, and double-clicking it fills down as far as the column
// beside it goes. Under the grid, a graph: one column across, up to three up,
// each in its own panel on the same x axis.
//
//   var sh = CourseSheetView.mount(host, { id, tabs: [{ name, cells }], active,
//            graphs, start: { r, c }, label, onChange(), onCompute(result),
//            widths: { tabName: { col: px } }, noGraph: [tabName] })
//   widths sets a column's least width on a tab, for labels below row 1;
//   noGraph names tabs that show no graph (a tab of results, say).
//   sh.state()           -> { tabs: [{ name, cells }] (trimmed), active, graphs }, to save
//   sh.result()          -> the last compute (courses/lib/sheet.js)
//   sh.evalIn(tab, src), sh.headers(tab), sh.setBlock(tab, r, c, rows),
//   sh.putColumns(tab, rows), sh.putCells(tab, [{ r, c, raw }]),
//   sh.firstEmptyCols(tab, width), sh.showTab(i), sh.redraw()
//
// onChange is told when anything that's saved changes; it reads sh.state()
// when it saves. The arithmetic is courses/lib/sheet.js.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

var S = window.CourseSheet;
var COLS = S.MAX_COLS, MIN_ROWS = 40, MORE = 20, WIDE_MAX = 260;
var MINUS = '−';
var seq = 0;

function esc(s) { return esLabs.escapeHtml(s == null ? '' : String(s)); }
function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
function fmt(v, dp) {
  var r = Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  if (/^-[0.,]+$/.test(r)) r = r.slice(1);
  return r.charAt(0) === '-' ? MINUS + r.slice(1) : r;
}
// Round-numbered ticks inside lo..hi: the finest 1, 2 or 5 step that gives at
// most n + 1 of them, so a panel never ends up with a single label.
function niceTicks(lo, hi, n) {
  if (hi === lo) hi = lo + 1;
  var base = Math.pow(10, Math.floor(Math.log10((hi - lo) / n))), step = base, out = [];
  [1, 2, 5, 10, 20].some(function (m) {
    step = base * m;
    out = [];
    for (var k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) out.push(k === 0 ? 0 : k * step);
    return out.length <= n + 1;
  });
  return { ticks: out, step: step };
}
function decimalsOf(step) {
  for (var dp = 0; dp < 8; dp++) if (Math.abs(Math.round(step * Math.pow(10, dp)) - step * Math.pow(10, dp)) < 1e-6) return dp;
  return 8;
}
function download(name, text, type) {
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/csv' }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}
function rangeText(s) { return s.r1 === s.r2 && s.c1 === s.c2 ? S.addr(s.r1, s.c1) : S.addr(s.r1, s.c1) + ':' + S.addr(s.r2, s.c2); }
function cleanCells(cells) {
  return (Array.isArray(cells) ? cells : []).slice(0, S.MAX_ROWS).map(function (row) {
    return (Array.isArray(row) ? row : []).slice(0, COLS).map(function (v) { return v == null ? '' : String(v).slice(0, S.MAX_CELL); });
  });
}

function mount(host, opts) {
  opts = opts || {};
  var id = opts.id || ('crs-sh-' + (++seq));
  var tabs = (opts.tabs && opts.tabs.length ? opts.tabs : [{ name: 'Sheet 1', cells: [] }]).map(function (t) { return { name: String(t.name), cells: cleanCells(t.cells) }; });
  var act = clamp(opts.active | 0, 0, tabs.length - 1);
  var graphs = {};
  Object.keys(opts.graphs || {}).forEach(function (k) {
    var g = opts.graphs[k] || {};
    graphs[k] = { x: clamp(g.x | 0, 0, COLS - 1), ys: (Array.isArray(g.ys) ? g.ys : []).map(Number).filter(function (c) { return c >= 0 && c < COLS; }).slice(0, 3), dots: !!g.dots, fit: !!g.fit };
  });
  var start = opts.start || { r: 0, c: 0 };
  var widths = opts.widths || {}, noGraph = Array.isArray(opts.noGraph) ? opts.noGraph.map(String) : [];
  var pos = {};
  var anchor = { r: start.r, c: start.c }, cur = { r: start.r, c: start.c };
  var result = null, nRows = 0, shown = [], ed = null, drag = null, clip = null, undo = [], redo = [], note = '', hiPrev = null, headSig = '';

  function btn(act2, label, extra) { return '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-sh-act="' + act2 + '"' + (extra || '') + '>' + label + '</button>'; }
  host.innerHTML =
    '<div class="crs-sh" id="' + id + '">' +
      '<div class="crs-sh-tabs" role="tablist" aria-label="' + esc((opts.label || 'The sheet') + ': tabs') + '">' + tabs.map(function (t, k) {
        return '<button type="button" role="tab" class="crs-sh-tab" id="' + id + '-tab' + k + '" data-sh-tab="' + k + '" aria-controls="' + id + '-grid" aria-selected="' + (k === act) + '" tabindex="' + (k === act ? 0 : -1) + '">' + esc(t.name) + '</button>';
      }).join('') + '</div>' +
      '<div class="crs-sh-bar"><label class="crs-sh-addr" for="' + id + '-fx" data-sh="addr">A1</label>' +
        '<input class="crs-sh-fx" id="' + id + '-fx" data-sh="fx" spellcheck="false" autocomplete="off" autocapitalize="off" aria-describedby="' + id + '-msg"></div>' +
      '<div class="crs-sh-wrap" data-sh="wrap">' +
        '<table class="crs-sh-grid" id="' + id + '-grid" role="grid" tabindex="0" aria-label="' + esc(opts.label || 'The sheet') + '" aria-describedby="' + id + '-msg" data-sh="grid"></table>' +
        '<div class="crs-sh-sel" data-sh="sel" hidden></div><div class="crs-sh-cur" data-sh="cur"></div>' +
        '<div class="crs-sh-copy" data-sh="copy" hidden></div><div class="crs-sh-pt" data-sh="pt" hidden></div><div class="crs-sh-fillbox" data-sh="fillbox" hidden></div>' +
        '<div class="crs-sh-handle" data-sh="handle" aria-hidden="true" title="Drag to fill. Double-click to fill down."></div>' +
        '<input class="crs-sh-edit" data-sh="edit" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="The cell’s contents" hidden>' +
      '</div>' +
      '<textarea class="esl-sr-only" data-sh="clip" tabindex="-1" aria-hidden="true"></textarea>' +
      '<p class="crs-sh-msg" id="' + id + '-msg" data-sh="msg" aria-live="polite"></p>' +
      '<div class="crs-sh-tools">' +
        btn('undo', 'Undo', ' aria-keyshortcuts="Control+Z"') + btn('redo', 'Redo', ' aria-keyshortcuts="Control+Y"') +
        btn('fill', 'Fill down', ' aria-keyshortcuts="Control+D"') + btn('csv', 'Download this tab (CSV)') +
      '</div>' +
      '<details class="crs-sh-help"><summary>How the sheet works</summary>' +
        '<ul>' +
          '<li>Click a cell and type. Start with = for a formula: <code>=B2*9.81</code>, <code>=(C2+C3)/2*(A3-A2)/1000</code> or <code>=SUM(D2:D48)</code>. Enter goes down a row and Tab goes across.</li>' +
          '<li>While you’re typing a formula, click a cell to put its address in, or drag across some for a range.</li>' +
          '<li>To copy a formula down a column, drag the small square at the corner of the selection, or double-click it and it fills as far as the column beside it goes. The addresses move a row each time. A $ keeps one fixed, as in <code>$K$1</code>, and F4 puts the $ signs in for you.</li>' +
          '<li>Paste from Excel, Google Sheets, a CSV or a plot digitizer with Ctrl+V (⌘V on a Mac). Ctrl+Z undoes and Ctrl+D copies the cell above down. Another tab’s cell is written <code>\'Step rate\'!B2</code>.</li>' +
          '<li>The functions it knows: ' + esc(S.FUNCTIONS.join(', ')) + '.</li>' +
        '</ul></details>' +
      '<div class="crs-sh-graph">' +
        '<h4 class="crs-sh-h">Graph</h4>' +
        '<div class="crs-sh-gset">' +
          '<div class="esl-field"><label class="esl-label" for="' + id + '-gx">Across the bottom</label><select class="esl-select esl-select--sm" id="' + id + '-gx" data-g="x"></select></div>' +
          '<div class="esl-field"><label class="esl-label" for="' + id + '-gy0">Up the side</label><select class="esl-select esl-select--sm" id="' + id + '-gy0" data-g="y0"></select></div>' +
          '<div class="esl-field"><label class="esl-label" for="' + id + '-gy1">A second graph</label><select class="esl-select esl-select--sm" id="' + id + '-gy1" data-g="y1"></select></div>' +
          '<div class="esl-field"><label class="esl-label" for="' + id + '-gy2">A third</label><select class="esl-select esl-select--sm" id="' + id + '-gy2" data-g="y2"></select></div>' +
          '<div class="esl-field"><span class="esl-label" id="' + id + '-gd-l">Draw</span><div class="esl-seg" role="group" aria-labelledby="' + id + '-gd-l" data-gseg>' +
            '<button type="button" data-gv="0">Lines</button><button type="button" data-gv="1">Dots</button></div></div>' +
          '<label class="crs-sh-fit" data-g="fitwrap"><input type="checkbox" data-g="fit"> Add the straight line that fits best</label>' +
        '</div>' +
        '<div data-g="plot"></div><p class="esl-small crs-sh-gnote" data-g="note"></p>' +
      '</div>' +
    '</div>';

  function q(name) { return host.querySelector('[data-sh="' + name + '"]'); }
  var root = host.firstChild, wrap = q('wrap'), grid = q('grid'), fx = q('fx'), addrEl = q('addr'), msg = q('msg');
  var selBox = q('sel'), curBox = q('cur'), copyBox = q('copy'), ptBox = q('pt'), fillBox = q('fillbox'), handle = q('handle'), edit = q('edit'), clipTa = q('clip');
  function gq(name) { return host.querySelector('[data-g="' + name + '"]'); }

  // ── cells ──
  function rawAt(t, r, c) { var row = tabs[t].cells[r]; var v = row ? row[c] : undefined; return v == null ? '' : String(v); }
  function setRaw(t, r, c, raw) {
    var cells = tabs[t].cells;
    while (cells.length <= r) cells.push([]);
    var row = cells[r];
    while (row.length <= c) row.push('');
    row[c] = raw;
  }
  function valueAt(r, c) { var row = result && result.values[act] && result.values[act][r]; var v = row ? row[c] : undefined; return v === undefined ? null : v; }
  function selRange() { return { r1: Math.min(anchor.r, cur.r), r2: Math.max(anchor.r, cur.r), c1: Math.min(anchor.c, cur.c), c2: Math.max(anchor.c, cur.c) }; }
  function cellEl(r, c) { return grid.tBodies[0].rows[r].cells[c + 1]; }
  function recompute() {
    result = S.compute({ tabs: tabs });
    if (opts.onCompute) opts.onCompute(result);
  }
  function notify() { if (opts.onChange) opts.onChange(); }

  // ── drawing the grid ──
  function rowsHtml(from, to) {
    var h = '';
    for (var r = from; r < to; r++) {
      h += '<tr><th scope="row">' + (r + 1) + '</th>';
      for (var c = 0; c < COLS; c++) h += '<td></td>';
      h += '</tr>';
    }
    return h;
  }
  function buildGrid() {
    var u = S.used(tabs[act].cells);
    nRows = Math.min(S.MAX_ROWS, Math.max(MIN_ROWS, u.rows + MORE, cur.r + MORE, anchor.r + MORE));
    var h = '<thead><tr><th scope="col" class="crs-sh-corner" aria-label="Select all"></th>';
    for (var c = 0; c < COLS; c++) h += '<th scope="col">' + S.colName(c) + '</th>';
    grid.innerHTML = h + '</tr></thead><tbody>' + rowsHtml(0, nRows) + '</tbody>';
    grid.setAttribute('aria-rowcount', nRows + 1);
    grid.setAttribute('aria-colcount', COLS + 1);
    shown = [];
    hiPrev = null;
  }
  function addRows(to) {
    to = Math.min(S.MAX_ROWS, to);
    if (to <= nRows) return;
    grid.tBodies[0].insertAdjacentHTML('beforeend', rowsHtml(nRows, to));
    nRows = to;
    grid.setAttribute('aria-rowcount', nRows + 1);
    paint();
  }
  // Each column as wide as its heading in row 1 needs, up to WIDE_MAX, so a
  // heading and its unit can be read: one style rule for each wide column.
  var colStyle = document.createElement('style'), colSig = null, measure = null;
  root.appendChild(colStyle);
  function sizeCols() {
    var head = (result && result.values[act] && result.values[act][0]) || [], texts = [];
    for (var c = 0; c < COLS; c++) texts.push(typeof head[c] === 'string' ? head[c] : '');
    var sig = act + '\u0002' + texts.join('\u0001');
    if (sig === colSig) return;
    colSig = sig;
    var base = parseFloat(getComputedStyle(root).getPropertyValue('--sh-cell')) || 88, css = '';
    if (!measure) { try { measure = document.createElement('canvas').getContext('2d'); } catch (e) { measure = null; } }
    if (measure) measure.font = '400 12px ' + getComputedStyle(grid).fontFamily;
    var least = widths[tabs[act].name] || {};
    texts.forEach(function (t, c) {
      var w = t ? Math.min(WIDE_MAX, Math.ceil(measure ? measure.measureText(t).width : t.length * 7.3) + 16) : 0;
      if (least[c] > 0) w = Math.max(w, Math.min(WIDE_MAX, least[c]));
      if (w > base) css += '#' + grid.id + ' td:nth-child(' + (c + 2) + '){width:' + w + 'px;min-width:' + w + 'px;max-width:' + w + 'px}';
    });
    colStyle.textContent = css;
  }
  function paint() {
    sizeCols();
    var vals = (result && result.values[act]) || [], tb = grid.tBodies[0];
    for (var r = 0; r < nRows; r++) {
      var row = vals[r], tr = tb.rows[r], prev = shown[r] || (shown[r] = []);
      for (var c = 0; c < COLS; c++) {
        var v = row ? row[c] : undefined, text = S.display(v === undefined ? null : v);
        var kind = typeof v === 'number' ? 'n' : S.isErr(v) ? 'e' : typeof v === 'boolean' ? 'b' : text ? 't' : '';
        // Text runs on into the next cell when that one's empty, as in Excel.
        if (kind === 't' && c < COLS - 1) { var nx = row ? row[c + 1] : undefined; if (nx === undefined || nx === null || nx === '') kind = 'o'; }
        var k = kind + '|' + text;
        if (prev[c] === k) continue;
        prev[c] = k;
        var td = tr.cells[c + 1];
        td.textContent = text;
        td.className = kind ? 'crs-sh-' + kind : '';
      }
    }
  }
  function rectOf(r1, c1, r2, c2) {
    var a = cellEl(r1, c1), b = cellEl(r2, c2), wr = wrap.getBoundingClientRect(), ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    var ox = wrap.scrollLeft - wr.left - wrap.clientLeft, oy = wrap.scrollTop - wr.top - wrap.clientTop;
    return { l: ra.left + ox, t: ra.top + oy, w: rb.right - ra.left, h: rb.bottom - ra.top };
  }
  function place(el, rc) { el.style.left = rc.l + 'px'; el.style.top = rc.t + 'px'; el.style.width = rc.w + 'px'; el.style.height = rc.h + 'px'; }
  function highlight(s) {
    var head = grid.tHead.rows[0], tb = grid.tBodies[0];
    if (hiPrev) {
      for (var c = hiPrev.c1; c <= hiPrev.c2; c++) head.cells[c + 1].classList.remove('crs-sh-hi');
      for (var r = hiPrev.r1; r <= Math.min(hiPrev.r2, nRows - 1); r++) tb.rows[r].cells[0].classList.remove('crs-sh-hi');
    }
    for (c = s.c1; c <= s.c2; c++) head.cells[c + 1].classList.add('crs-sh-hi');
    for (r = s.r1; r <= Math.min(s.r2, nRows - 1); r++) tb.rows[r].cells[0].classList.add('crs-sh-hi');
    hiPrev = s;
  }
  function paintSel() {
    var s = selRange(), single = s.r1 === s.r2 && s.c1 === s.c2;
    selBox.hidden = single;
    var whole = rectOf(s.r1, s.c1, s.r2, s.c2);
    if (!single) place(selBox, whole);
    place(curBox, rectOf(cur.r, cur.c, cur.r, cur.c));
    handle.style.left = (whole.l + whole.w) + 'px';
    handle.style.top = (whole.t + whole.h) + 'px';
    handle.hidden = !!ed;
    var old = grid.querySelector('[aria-selected="true"]');
    if (old) { old.removeAttribute('aria-selected'); old.removeAttribute('id'); }
    var td = cellEl(cur.r, cur.c);
    td.id = id + '-cell';
    td.setAttribute('aria-selected', 'true');
    grid.setAttribute('aria-activedescendant', td.id);
    addrEl.textContent = S.addr(cur.r, cur.c);
    if (!ed) fx.value = rawAt(act, cur.r, cur.c);
    highlight(s);
    status();
  }
  function status() {
    var s = selRange(), v = valueAt(cur.r, cur.c), text = '', bad = false;
    if (note) text = note;
    else if (S.isErr(v)) { text = S.addr(cur.r, cur.c) + ': ' + S.explain(v, act, tabs.map(function (t) { return t.name; })); bad = true; }
    else if (s.r1 !== s.r2 || s.c1 !== s.c2) {
      var n = 0, sum = 0;
      for (var r = s.r1; r <= s.r2; r++) for (var c = s.c1; c <= s.c2; c++) { var x = valueAt(r, c); if (typeof x === 'number') { n++; sum += x; } }
      text = rangeText(s) + (n ? ': ' + n + (n === 1 ? ' number' : ' numbers') + ', adding up to ' + S.general(sum) + (n > 1 ? ', an average of ' + S.general(sum / n) : '') + '.' : ' selected.');
    }
    msg.textContent = text;
    msg.classList.toggle('crs-sh-msg--bad', bad);
  }
  function scrollToCell(r, c) {
    var td = cellEl(r, c), wr = wrap.getBoundingClientRect(), tr = td.getBoundingClientRect();
    var headH = grid.tHead.offsetHeight, headW = grid.tBodies[0].rows[0].cells[0].offsetWidth;
    var top = wr.top + wrap.clientTop + headH, left = wr.left + wrap.clientLeft + headW;
    var bottom = wr.top + wrap.clientTop + wrap.clientHeight, right = wr.left + wrap.clientLeft + wrap.clientWidth;
    if (tr.top < top) wrap.scrollTop -= top - tr.top; else if (tr.bottom > bottom) wrap.scrollTop += tr.bottom - bottom;
    if (tr.left < left) wrap.scrollLeft -= left - tr.left; else if (tr.right > right) wrap.scrollLeft += tr.right - right;
  }
  function select(r, c, extend, noScroll) {
    r = clamp(r, 0, S.MAX_ROWS - 1); c = clamp(c, 0, COLS - 1);
    if (r >= nRows - 2) addRows(r + MORE);
    cur = { r: r, c: c };
    if (!extend) anchor = { r: r, c: c };
    note = '';
    paintSel();
    if (!noScroll) scrollToCell(r, c);
  }
  function selectBlock(r1, c1, r2, c2) {
    if (r2 >= nRows - 2) addRows(r2 + MORE);
    anchor = { r: r2, c: c2 }; cur = { r: r1, c: c1 };
    paintSel();
    scrollToCell(r1, c1);
  }
  function filled(r, c) { return rawAt(act, r, c).trim() !== ''; }
  // Ctrl+arrow: to the end of the run of filled cells, or to the next filled one.
  function jumpFrom(r, c, dr, dc) {
    var lastR = Math.max(nRows - 1, S.used(tabs[act].cells).rows - 1);
    function inb(a, b) { return a >= 0 && b >= 0 && a <= lastR && b < COLS; }
    if (!inb(r + dr, c + dc)) return { r: r, c: c };
    if (filled(r, c) && filled(r + dr, c + dc)) { while (inb(r + dr, c + dc) && filled(r + dr, c + dc)) { r += dr; c += dc; } }
    else { r += dr; c += dc; while (!filled(r, c) && inb(r + dr, c + dc)) { r += dr; c += dc; } }
    return { r: r, c: c };
  }
  function move(dr, dc, extend, jump) {
    var p = jump ? jumpFrom(cur.r, cur.c, dr, dc) : { r: cur.r + dr, c: cur.c + dc };
    select(p.r, p.c, extend);
  }

  // ── changes and undo ──
  function change(t, list) {
    var rec = [];
    list.forEach(function (x) {
      if (x.r < 0 || x.c < 0 || x.r >= S.MAX_ROWS || x.c >= COLS) return;
      var before = rawAt(t, x.r, x.c), after = x.raw == null ? '' : String(x.raw).slice(0, S.MAX_CELL);
      if (before === after) return;
      setRaw(t, x.r, x.c, after);
      rec.push({ r: x.r, c: x.c, b: before, a: after });
    });
    if (!rec.length) return 0;
    undo.push({ t: t, list: rec });
    if (undo.length > 200) undo.shift();
    redo.length = 0;
    changed(t, rec);
    return rec.length;
  }
  function changed(t, rec) {
    var maxR = 0;
    rec.forEach(function (x) { if (x.r > maxR) maxR = x.r; });
    recompute();
    if (t === act) { if (maxR >= nRows - 2) addRows(maxR + MORE); paint(); paintSel(); }
    headersChanged();
    drawGraph();
    tools();
    notify();
  }
  function history(from, to, back) {
    var u = from.pop();
    if (!u) return;
    if (ed) cancelEdit();
    u.list.forEach(function (x) { setRaw(u.t, x.r, x.c, back ? x.b : x.a); });
    to.push(u);
    if (u.t !== act) showTab(u.t);
    var r1 = Infinity, r2 = -1, c1 = Infinity, c2 = -1;
    u.list.forEach(function (x) { r1 = Math.min(r1, x.r); r2 = Math.max(r2, x.r); c1 = Math.min(c1, x.c); c2 = Math.max(c2, x.c); });
    changed(u.t, u.list);
    selectBlock(r1, c1, r2, c2);
    note = (back ? 'Undone: ' : 'Done again: ') + rangeText({ r1: r1, c1: c1, r2: r2, c2: c2 }) + '.';
    status();
  }
  function clearList(s) {
    var out = [];
    for (var r = s.r1; r <= s.r2; r++) for (var c = s.c1; c <= s.c2; c++) if (rawAt(act, r, c) !== '') out.push({ r: r, c: c, raw: '' });
    return out;
  }
  function tools() {
    root.querySelector('[data-sh-act="undo"]').disabled = !undo.length;
    root.querySelector('[data-sh-act="redo"]').disabled = !redo.length;
  }

  // ── editing ──
  function sizeEdit() {
    var min = parseFloat(edit.style.minWidth) || 88;
    edit.style.width = Math.max(min, Math.min(Math.max(min, wrap.clientWidth - 60), edit.value.length * 7.4 + 18)) + 'px';
  }
  function startEdit(mode, text, viaBar) {
    if (ed) return;
    ed = { t: act, r: cur.r, c: cur.c, mode: mode, before: rawAt(act, cur.r, cur.c), el: viaBar ? fx : edit, pt: null };
    var v = text === undefined ? ed.before : text;
    handle.hidden = true;
    fx.value = v;
    if (!viaBar) {
      scrollToCell(cur.r, cur.c);
      var rc = rectOf(cur.r, cur.c, cur.r, cur.c);
      edit.style.left = rc.l + 'px'; edit.style.top = rc.t + 'px'; edit.style.height = rc.h + 'px'; edit.style.minWidth = rc.w + 'px';
      edit.hidden = false;
      edit.value = v;
      sizeEdit();
      edit.focus({ preventScroll: true });
      edit.setSelectionRange(v.length, v.length);
    }
  }
  function endEdit() {
    var e = ed;
    ed = null;
    edit.hidden = true; ptBox.hidden = true; handle.hidden = false;
    return e;
  }
  function tidy(text) { return text.charAt(0) === '=' && text.length > 1 ? '=' + S.normalize(S.complete(text.slice(1))) : text; }
  function commitEdit(dr, dc, noFocus) {
    if (!ed) return;
    var text = tidy(ed.el.value), e = endEdit();
    if (text !== e.before) change(e.t, [{ r: e.r, c: e.c, raw: text }]);
    else fx.value = text;
    if (dr || dc) move(dr, dc, false); else paintSel();
    if (!noFocus) grid.focus({ preventScroll: true });
  }
  function cancelEdit() {
    if (!ed) return;
    endEdit();
    fx.value = rawAt(act, cur.r, cur.c);
    paintSel();
    grid.focus({ preventScroll: true });
  }
  // Pointing: while a formula is typed, a click or an arrow puts in an address.
  function canPoint() {
    if (!ed) return false;
    var el = ed.el, v = el.value;
    if (v.charAt(0) !== '=') return false;
    if (ed.pt) return true;
    if (el.selectionStart !== el.selectionEnd) return false;
    return /[=(,;+\-*/^&<>:]$/.test(v.slice(0, el.selectionStart).replace(/\s+$/, ''));
  }
  function pointTo(a, b, cols) {
    var el = ed.el, v = el.value;
    var r1 = Math.min(a.r, b.r), r2 = Math.max(a.r, b.r), c1 = Math.min(a.c, b.c), c2 = Math.max(a.c, b.c);
    var ref = cols ? S.colName(c1) + ':' + S.colName(c2) : r1 === r2 && c1 === c2 ? S.addr(r1, c1) : S.addr(r1, c1) + ':' + S.addr(r2, c2);
    var s = ed.pt ? ed.pt.s : el.selectionStart, e = ed.pt ? ed.pt.e : el.selectionEnd;
    el.value = v.slice(0, s) + ref + v.slice(e);
    ed.pt = { s: s, e: s + ref.length, a: a, b: b };
    el.setSelectionRange(ed.pt.e, ed.pt.e);
    if (el === edit) { fx.value = el.value; sizeEdit(); } else if (!edit.hidden) edit.value = el.value;
    if (cols) { ptBox.hidden = true; return; }
    place(ptBox, rectOf(r1, c1, r2, c2));
    ptBox.hidden = false;
    scrollToCell(b.r, b.c);
  }
  function editKey(e) {
    if (!ed) return;
    var k = e.key;
    if (k === 'Enter') { e.preventDefault(); commitEdit(e.shiftKey ? -1 : 1, 0); }
    else if (k === 'Tab') { e.preventDefault(); commitEdit(0, e.shiftKey ? -1 : 1); }
    else if (k === 'Escape') { e.preventDefault(); cancelEdit(); }
    else if (k === 'F4') {
      e.preventDefault();
      var tg = S.toggleAbs(ed.el.value, ed.el.selectionStart);
      if (tg) {
        ed.el.value = tg.src; ed.el.setSelectionRange(tg.caret, tg.caret); ed.pt = null; ptBox.hidden = true;
        if (ed.el === edit) { fx.value = tg.src; sizeEdit(); }
      }
    } else if (k === 'F2' && ed.el === edit) { e.preventDefault(); ed.mode = ed.mode === 'enter' ? 'edit' : 'enter'; ed.pt = null; ptBox.hidden = true; }
    else if (/^Arrow/.test(k) && ed.el === edit && ed.mode === 'enter') {
      var d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k];
      e.preventDefault();
      if (canPoint()) {
        var from = ed.pt ? ed.pt.b : { r: ed.r, c: ed.c }, to = { r: clamp(from.r + d[0], 0, S.MAX_ROWS - 1), c: clamp(from.c + d[1], 0, COLS - 1) };
        if (to.r >= nRows - 2) addRows(to.r + MORE);
        pointTo(e.shiftKey && ed.pt ? ed.pt.a : to, to);
      } else commitEdit(d[0], d[1]);
    }
  }
  edit.addEventListener('keydown', editKey);
  fx.addEventListener('keydown', function (e) {
    if (!ed && e.key === 'Enter') { e.preventDefault(); grid.focus({ preventScroll: true }); return; }
    editKey(e);
  });
  edit.addEventListener('input', function () { if (!ed) return; ed.pt = null; ptBox.hidden = true; fx.value = edit.value; sizeEdit(); });
  fx.addEventListener('input', function () { if (!ed) return; ed.pt = null; ptBox.hidden = true; });
  fx.addEventListener('focus', function () {
    if (ed && ed.el === edit) {
      var at = edit.selectionStart;
      ed.el = fx; ed.mode = 'edit'; ed.pt = null; ptBox.hidden = true;
      fx.value = edit.value; edit.hidden = true;
      fx.setSelectionRange(at, at);
    } else if (!ed) startEdit('edit', undefined, true);
  });
  function blurred() {
    setTimeout(function () {
      if (ed && document.activeElement !== ed.el && document.body.contains(host)) commitEdit(0, 0, true);
    }, 0);
  }
  edit.addEventListener('blur', blurred);
  fx.addEventListener('blur', blurred);

  // ── the keyboard on the grid ──
  grid.addEventListener('keydown', function (e) {
    if (ed) return;
    var k = e.key, mod = e.ctrlKey || e.metaKey;
    var arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[k]) { e.preventDefault(); move(arrows[k][0], arrows[k][1], e.shiftKey, mod); return; }
    if (mod && !e.altKey) {
      var l = k.toLowerCase();
      // Copy, cut and paste go through a hidden text box: every browser fires
      // its clipboard events there, and some fire none on a table.
      if (l === 'c' || l === 'x' || l === 'v') { clipTa.value = l === 'v' ? '' : ' '; clipTa.focus({ preventScroll: true }); clipTa.select(); return; }
      if (l === 'z') { e.preventDefault(); if (e.shiftKey) history(redo, undo, false); else history(undo, redo, true); }
      else if (l === 'y') { e.preventDefault(); history(redo, undo, false); }
      else if (l === 'd') { e.preventDefault(); copyDown(); }
      else if (l === 'a') { e.preventDefault(); var u = S.used(tabs[act].cells); selectBlock(0, 0, Math.max(u.rows, 1) - 1, Math.max(u.cols, 1) - 1); }
      else if (k === 'Home') { e.preventDefault(); select(0, 0); }
      return;
    }
    switch (k) {
    case 'Enter': e.preventDefault(); move(e.shiftKey ? -1 : 1, 0); return;
    case 'F2': e.preventDefault(); startEdit('edit'); return;
    case 'Delete': case 'Backspace': e.preventDefault(); change(act, clearList(selRange())); return;
    case 'Escape': copyBox.hidden = true; clip = null; note = ''; status(); return;
    case 'Home': e.preventDefault(); select(cur.r, 0, e.shiftKey); return;
    case 'PageDown': e.preventDefault(); move(20, 0, e.shiftKey); return;
    case 'PageUp': e.preventDefault(); move(-20, 0, e.shiftKey); return;
    }
    if (k.length === 1 && !e.altKey) { e.preventDefault(); startEdit('enter', k); }
  });

  // ── copy, cut and paste ──
  function copySel(dt, cut) {
    var s = selRange(), lines = [], raws = [];
    for (var r = s.r1; r <= s.r2; r++) {
      var out = [], rr = [];
      for (var c = s.c1; c <= s.c2; c++) {
        var v = valueAt(r, c);
        out.push(v === null ? '' : S.isErr(v) ? v.error : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));
        rr.push(rawAt(act, r, c));
      }
      lines.push(out.join('\t'));
      raws.push(rr);
    }
    var text = lines.join('\n');
    dt.setData('text/plain', text);
    if (cut) {
      clip = null; copyBox.hidden = true;
      change(act, clearList(s));
      note = 'Cut ' + rangeText(s) + '.';
    } else {
      clip = { s: s, raws: raws, text: text };
      place(copyBox, rectOf(s.r1, s.c1, s.r2, s.c2));
      copyBox.hidden = false;
      note = 'Copied ' + rangeText(s) + '. Paste with Ctrl+V.';
    }
    status();
  }
  function pasteText(text) {
    var s = selRange(), list = [], h, w, i, j;
    var internal = clip && String(text).replace(/\r/g, '').replace(/\n+$/, '') === clip.text.replace(/\n+$/, '');
    var rows = internal ? clip.raws : S.parsePaste(text);
    if (!rows.length) return;
    h = rows.length; w = Math.max.apply(null, rows.map(function (x) { return x.length; }));
    // One cell pasted onto a selection fills all of it.
    var tileH = h === 1 && w === 1 ? s.r2 - s.r1 + 1 : h, tileW = h === 1 && w === 1 ? s.c2 - s.c1 + 1 : w;
    var lost = s.c1 + tileW > COLS || s.r1 + tileH > S.MAX_ROWS;
    for (i = 0; i < tileH; i++) {
      for (j = 0; j < tileW; j++) {
        var src = rows[i % h][j % w], raw = src == null ? '' : src;
        if (internal) {
          var cl = S.classify(raw);
          if (cl.kind === 'formula') raw = '=' + S.shift(cl.src, s.r1 + i - (clip.s.r1 + i % h), s.c1 + j - (clip.s.c1 + j % w));
        }
        list.push({ r: s.r1 + i, c: s.c1 + j, raw: raw });
      }
    }
    change(act, list);
    var r2 = Math.min(S.MAX_ROWS - 1, s.r1 + tileH - 1), c2 = Math.min(COLS - 1, s.c1 + tileW - 1);
    selectBlock(s.r1, s.c1, r2, c2);
    note = 'Pasted ' + (tileH === 1 ? '1 row' : tileH + ' rows') + ' into ' + rangeText({ r1: s.r1, c1: s.c1, r2: r2, c2: c2 }) + '.' +
      (lost ? ' Some of it went past column ' + S.colName(COLS - 1) + ' or row ' + S.MAX_ROWS.toLocaleString('en-US') + ', so that part was left out.' : '');
    status();
  }
  [grid, clipTa].forEach(function (el) {
    function back() { if (el === clipTa) grid.focus({ preventScroll: true }); }
    el.addEventListener('copy', function (e) { if (ed) return; e.preventDefault(); copySel(e.clipboardData, false); back(); });
    el.addEventListener('cut', function (e) { if (ed) return; e.preventDefault(); copySel(e.clipboardData, true); back(); });
    el.addEventListener('paste', function (e) { if (ed) return; e.preventDefault(); pasteText(e.clipboardData.getData('text/plain')); back(); });
  });
  clipTa.addEventListener('keyup', function () { grid.focus({ preventScroll: true }); });
  clipTa.addEventListener('blur', function () { clipTa.value = ''; });

  // ── filling ──
  function doFill(from, to) {
    var n = change(act, S.fill(tabs[act].cells, from, to));
    selectBlock(to.r1, to.c1, to.r2, to.c2);
    var fresh = to.r2 > from.r2 ? { r1: from.r2 + 1, c1: to.c1, r2: to.r2, c2: to.c2 } : { r1: to.r1, c1: from.c2 + 1, r2: to.r2, c2: to.c2 };
    note = n ? 'Filled ' + rangeText(fresh) + '.' : 'Nothing changed: those cells already held that.';
    status();
  }
  function autoFill() {
    var s = selRange(), r2 = S.fillExtent(tabs[act].cells, s);
    if (r2 <= s.r2) { note = 'There’s nothing in the column beside it to fill along. Drag the square at the corner down instead.'; status(); return; }
    doFill(s, { r1: s.r1, c1: s.c1, r2: r2, c2: s.c2 });
  }
  function copyDown() {
    var s = selRange();
    if (change(act, S.copyDown(tabs[act].cells, s))) { note = 'Copied down into ' + rangeText(s) + '.'; status(); }
  }

  // ── the mouse and the finger ──
  function cellAt(x, y) {
    var el = document.elementFromPoint(x, y), td = el && el.closest ? el.closest('td') : null;
    if (td && grid.contains(td)) return { r: td.parentNode.sectionRowIndex, c: td.cellIndex - 1 };
    return null;
  }
  function edgeScroll(e) {
    var wr = wrap.getBoundingClientRect();
    if (e.clientY > wr.bottom - 24) wrap.scrollTop += 18; else if (e.clientY < wr.top + 40) wrap.scrollTop -= 18;
    if (e.clientX > wr.right - 24) wrap.scrollLeft += 18; else if (e.clientX < wr.left + 56) wrap.scrollLeft -= 18;
  }
  wrap.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || e.target === edit) return;
    if (e.target === handle) {
      if (ed) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      drag = { kind: 'fill', from: selRange(), to: null };
      return;
    }
    var td = e.target.closest('td'), th = e.target.closest('th');
    if (td && grid.contains(td)) {
      var p = { r: td.parentNode.sectionRowIndex, c: td.cellIndex - 1 };
      if (ed && canPoint()) {
        e.preventDefault();
        if (e.shiftKey && ed.pt) pointTo(ed.pt.a, p); else pointTo(p, p);
        drag = { kind: 'point', a: ed.pt.a };
        wrap.setPointerCapture(e.pointerId);
        return;
      }
      if (ed) commitEdit(0, 0, true);
      if (e.pointerType === 'touch') { drag = { kind: 'tap', p: p, x: e.clientX, y: e.clientY }; return; }
      e.preventDefault();
      grid.focus({ preventScroll: true });
      select(p.r, p.c, e.shiftKey, true);
      drag = { kind: 'sel' };
      wrap.setPointerCapture(e.pointerId);
    } else if (th && grid.contains(th)) {
      var inHead = th.parentNode.parentNode === grid.tHead, c = th.cellIndex - 1, r = th.parentNode.sectionRowIndex;
      if (inHead && c >= 0 && ed && canPoint()) { e.preventDefault(); pointTo({ r: 0, c: c }, { r: 0, c: c }, true); return; }
      if (ed) commitEdit(0, 0, true);
      e.preventDefault();
      grid.focus({ preventScroll: true });
      note = '';
      if (inHead && c < 0) { anchor = { r: nRows - 1, c: COLS - 1 }; cur = { r: 0, c: 0 }; }
      else if (inHead) { if (e.shiftKey) { anchor = { r: nRows - 1, c: anchor.c }; cur = { r: 0, c: c }; } else { anchor = { r: nRows - 1, c: c }; cur = { r: 0, c: c }; } }
      else { if (e.shiftKey) { anchor = { r: anchor.r, c: COLS - 1 }; cur = { r: r, c: 0 }; } else { anchor = { r: r, c: COLS - 1 }; cur = { r: r, c: 0 }; } }
      paintSel();
    }
  });
  wrap.addEventListener('pointermove', function (e) {
    if (!drag || drag.kind === 'tap') return;
    edgeScroll(e);
    var p = cellAt(e.clientX, e.clientY);
    if (!p) return;
    if (p.r >= nRows - 2) addRows(p.r + MORE);
    if (drag.kind === 'sel') { if (p.r !== cur.r || p.c !== cur.c) select(p.r, p.c, true, true); }
    else if (drag.kind === 'point' && ed) pointTo(drag.a, p);
    else if (drag.kind === 'fill') {
      var f = drag.from, down = p.r > f.r2 && (p.r - f.r2) >= (p.c - f.c2), right = !down && p.c > f.c2;
      drag.to = down ? { r1: f.r1, c1: f.c1, r2: p.r, c2: f.c2 } : right ? { r1: f.r1, c1: f.c1, r2: f.r2, c2: p.c } : null;
      fillBox.hidden = !drag.to;
      if (drag.to) place(fillBox, rectOf(drag.to.r1, drag.to.c1, drag.to.r2, drag.to.c2));
    }
  });
  function endDrag(e) {
    var d = drag;
    drag = null;
    if (!d) return;
    if (d.kind === 'tap') {
      if (e.type === 'pointerup' && Math.abs(e.clientX - d.x) < 10 && Math.abs(e.clientY - d.y) < 10) { grid.focus({ preventScroll: true }); select(d.p.r, d.p.c, false, true); }
    } else if (d.kind === 'fill') {
      fillBox.hidden = true;
      if (d.to && e.type === 'pointerup') doFill(d.from, d.to);
    }
  }
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);
  wrap.addEventListener('dblclick', function (e) {
    if (e.target === handle) { e.preventDefault(); autoFill(); return; }
    var td = e.target.closest('td');
    if (td && grid.contains(td) && !ed) { e.preventDefault(); select(td.parentNode.sectionRowIndex, td.cellIndex - 1, false, true); startEdit('edit'); }
  });

  // ── tabs and buttons ──
  function showTab(k) {
    k = clamp(k | 0, 0, tabs.length - 1);
    if (k === act) return;
    if (ed) commitEdit(0, 0, true);
    pos[act] = { a: anchor, c: cur, sx: wrap.scrollLeft, sy: wrap.scrollTop };
    act = k;
    root.querySelectorAll('[data-sh-tab]').forEach(function (b) {
      var on = Number(b.getAttribute('data-sh-tab')) === k;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
    var p = pos[k] || { a: start, c: start, sx: 0, sy: 0 };
    anchor = p.a; cur = p.c;
    copyBox.hidden = true; clip = null; note = '';
    buildGrid();
    paint();
    wrap.scrollLeft = p.sx; wrap.scrollTop = p.sy;
    paintSel();
    headSig = '';
    headersChanged();
    drawGraph();
    notify();
  }
  root.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b || !root.contains(b)) return;
    var t = b.getAttribute('data-sh-tab'), a = b.getAttribute('data-sh-act'), gv = b.getAttribute('data-gv');
    if (t !== null) { showTab(Number(t)); return; }
    if (gv !== null) { graphOf(act).dots = gv === '1'; graphUi(); drawGraph(); notify(); return; }
    if (a === 'undo') history(undo, redo, true);
    else if (a === 'redo') history(redo, undo, false);
    else if (a === 'fill') { if (ed) commitEdit(0, 0, true); var s = selRange(); if (s.r1 === s.r2) autoFill(); else copyDown(); }
    else if (a === 'csv') download(String(tabs[act].name).toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.csv', S.toCsv(result, act));
  });
  root.querySelector('[role="tablist"]').addEventListener('keydown', function (e) {
    var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    var k = (act + d + tabs.length) % tabs.length;
    showTab(k);
    root.querySelector('[data-sh-tab="' + k + '"]').focus();
  });

  // ── the graph ──
  function headers(t) {
    var vals = (result && result.values[t]) || [], out = [];
    for (var c = 0; c < COLS; c++) {
      var h = '';
      for (var r = 0; r < vals.length; r++) {
        var v = vals[r] && vals[r][c];
        if (v === null || v === undefined || v === '') continue;
        if (typeof v === 'string') h = v.trim().slice(0, 40);
        break;
      }
      out.push(h);
    }
    return out;
  }
  function graphOf(t) {
    var name = tabs[t].name;
    return graphs[name] || (graphs[name] = { x: 0, ys: [1], dots: false, fit: false });
  }
  function colLabel(c, hs) { return S.colName(c) + (hs[c] ? ' · ' + hs[c] : ''); }
  function graphUi() {
    var g = graphOf(act), hs = headers(act);
    function options(sel, none) {
      var h = none ? '<option value="-1">' + esc(none) + '</option>' : '';
      for (var c = 0; c < COLS; c++) h += '<option value="' + c + '"' + (c === sel ? ' selected' : '') + '>' + esc(colLabel(c, hs)) + '</option>';
      return h;
    }
    gq('x').innerHTML = options(g.x);
    ['Choose a column', 'None', 'None'].forEach(function (none, k) { gq('y' + k).innerHTML = options(g.ys[k] === undefined ? -1 : g.ys[k], none); });
    root.querySelectorAll('[data-gv]').forEach(function (b) { b.setAttribute('aria-pressed', (b.getAttribute('data-gv') === '1') === g.dots ? 'true' : 'false'); });
    gq('fitwrap').hidden = !g.dots;
    gq('fit').checked = g.fit;
    headSig = hs.join('\u0001');
  }
  function headersChanged() {
    var sig = headers(act).join('\u0001');
    if (sig === headSig) return;
    var focused = root.querySelector('.crs-sh-gset select:focus');
    if (!focused) graphUi();
  }
  root.querySelector('.crs-sh-gset').addEventListener('change', function (e) {
    var g = graphOf(act), t = e.target;
    if (t.getAttribute('data-g') === 'fit') g.fit = t.checked;
    else {
      g.x = Number(gq('x').value);
      g.ys = [0, 1, 2].map(function (k) { return Number(gq('y' + k).value); }).filter(function (c) { return c >= 0; });
    }
    drawGraph();
    notify();
  });
  function drawGraph() {
    var panel = root.querySelector('.crs-sh-graph');
    panel.hidden = noGraph.indexOf(tabs[act].name) >= 0;
    if (panel.hidden) return;
    var box = gq('plot'), noteEl = gq('note'), g = graphOf(act), hs = headers(act), vals = (result && result.values[act]) || [];
    var rows = [];
    for (var r = 0; r < vals.length; r++) {
      var row = vals[r] || [], x = row[g.x];
      if (typeof x !== 'number') continue;
      var ys = g.ys.map(function (c) { var y = row[c]; return typeof y === 'number' ? y : null; });
      if (ys.some(function (y) { return y !== null; })) rows.push({ r: r, x: x, ys: ys });
    }
    var panels = g.ys.map(function (c, k) { return { c: c, k: k, pts: rows.filter(function (p) { return p.ys[k] !== null; }) }; }).filter(function (p) { return p.pts.length; });
    var empty = g.ys.filter(function (c) { return !panels.some(function (p) { return p.c === c; }); });
    if (!g.ys.length || !panels.length) {
      box.innerHTML = '';
      noteEl.textContent = !g.ys.length ? 'Choose a column to go up the side.' : 'Nothing to draw yet: no row has a number in column ' + S.colName(g.x) + ' and in ' + g.ys.map(S.colName).join(' or ') + '.';
      return;
    }
    noteEl.textContent = empty.length ? 'Column ' + empty.map(S.colName).join(' and ') + ' has no numbers in rows where ' + S.colName(g.x) + ' has one, so it isn’t drawn.' : '';
    var w = Math.max(260, Math.floor(box.clientWidth || 600)), mL = 58, mR = 16, pw = w - mL - mR;
    var xs = rows.map(function (p) { return p.x; }), xlo = Math.min.apply(null, xs), xhi = Math.max.apply(null, xs);
    if (xlo === xhi) { xlo -= 1; xhi += 1; }
    if (g.dots) { var xp = (xhi - xlo) * 0.05; xlo -= xp; xhi += xp; }
    var xt = niceTicks(xlo, xhi, Math.max(3, Math.floor(pw / 80))), xdp = decimalsOf(xt.step);
    function X(x) { return mL + (x - xlo) / (xhi - xlo) * pw; }
    var xName = hs[g.x] || 'Column ' + S.colName(g.x);
    var drawn = panels.map(function (p, i) {
      var last = i === panels.length - 1, H = last ? 190 : 150, mT = 24, mB = last ? 38 : 10, ph = H - mT - mB;
      var ys = p.pts.map(function (pt) { return pt.ys[p.k]; }), lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
      var fit = null;
      if (g.dots && g.fit && p.pts.length >= 2) {
        var n = p.pts.length, mx = 0, my = 0, sxx = 0, sxy = 0;
        p.pts.forEach(function (pt) { mx += pt.x; my += pt.ys[p.k]; });
        mx /= n; my /= n;
        p.pts.forEach(function (pt) { sxx += (pt.x - mx) * (pt.x - mx); sxy += (pt.x - mx) * (pt.ys[p.k] - my); });
        if (sxx > 0) { var b = sxy / sxx; fit = { a: my - b * mx, b: b }; lo = Math.min(lo, fit.a + b * xlo, fit.a + b * xhi); hi = Math.max(hi, fit.a + b * xlo, fit.a + b * xhi); }
      }
      // Zero is in the picture when the numbers come anywhere near it.
      if (lo > 0 && lo <= hi * 0.5) lo = 0;
      if (hi < 0 && hi >= lo * 0.5) hi = 0;
      if (lo === hi) { var d = Math.abs(lo) * 0.1 || 1; lo -= d; hi += d; }
      var pad = (hi - lo) * 0.08, y0 = lo === 0 ? 0 : lo - pad, y1 = hi === 0 ? 0 : hi + pad;
      var yt = niceTicks(y0, y1, 4), ydp = decimalsOf(yt.step);
      function Y(y) { return mT + (y1 - y) / (y1 - y0) * ph; }
      var title = (hs[p.c] || 'Column ' + S.colName(p.c));
      var s = '<svg class="crs-sh-svg" width="' + w + '" height="' + H + '" viewBox="0 0 ' + w + ' ' + H + '" aria-hidden="true">' +
        '<text class="crs-sh-ctitle" x="0" y="14">' + esc(S.colName(p.c) + ' · ' + title) + '</text>';
      yt.ticks.forEach(function (v) {
        if (v < y0 - 1e-12 || v > y1 + 1e-12) return;
        var y = Y(v).toFixed(1);
        s += '<line class="' + (v === 0 ? 'crs-sh-zero' : 'crs-sh-gline') + '" x1="' + mL + '" x2="' + (w - mR) + '" y1="' + y + '" y2="' + y + '"/>' +
          '<text class="crs-sh-tick" x="' + (mL - 6) + '" y="' + y + '" dy="0.32em" text-anchor="end">' + fmt(v, ydp) + '</text>';
      });
      if (!g.dots) {
        s += '<path class="crs-sh-line" d="' + p.pts.map(function (pt, k) { return (k ? 'L' : 'M') + X(pt.x).toFixed(1) + ',' + Y(pt.ys[p.k]).toFixed(1); }).join('') + '"/>';
        if (p.pts.length === 1) s += '<circle class="crs-sh-dot" cx="' + X(p.pts[0].x).toFixed(1) + '" cy="' + Y(p.pts[0].ys[p.k]).toFixed(1) + '" r="4"/>';
      } else {
        if (fit) s += '<line class="crs-sh-fitline" x1="' + X(xlo).toFixed(1) + '" x2="' + X(xhi).toFixed(1) + '" y1="' + Y(fit.a + fit.b * xlo).toFixed(1) + '" y2="' + Y(fit.a + fit.b * xhi).toFixed(1) + '"/>';
        p.pts.forEach(function (pt) { s += '<circle class="crs-sh-dot" cx="' + X(pt.x).toFixed(1) + '" cy="' + Y(pt.ys[p.k]).toFixed(1) + '" r="4"/>'; });
      }
      s += '<line class="crs-sh-cross" data-cross x1="0" x2="0" y1="' + mT + '" y2="' + (H - mB) + '" visibility="hidden"/>';
      if (last) {
        xt.ticks.forEach(function (v) {
          if (v < xlo - 1e-12 || v > xhi + 1e-12) return;
          s += '<text class="crs-sh-tick" x="' + X(v).toFixed(1) + '" y="' + (H - mB + 15) + '" text-anchor="middle">' + fmt(v, xdp) + '</text>';
        });
        s += '<text class="crs-sh-tick" x="' + (mL + pw / 2) + '" y="' + (H - 4) + '" text-anchor="middle">' + esc(S.colName(g.x) + ' · ' + xName) + '</text>';
      }
      return { svg: s + '</svg>', title: title, p: p };
    });
    var label = 'Graph of ' + drawn.map(function (d) { return 'column ' + S.colName(d.p.c) + ' (' + d.title + ')'; }).join(', ') + ' against column ' + S.colName(g.x) + ' (' + xName + '), ' +
      rows.length + (rows.length === 1 ? ' row' : ' rows') + '. The numbers are in the sheet above.';
    box.innerHTML = '<div class="crs-sh-plot" tabindex="0" role="img" aria-label="' + esc(label) + '">' + drawn.map(function (d) { return d.svg; }).join('') + '<div class="crs-sh-tip" hidden></div></div>';
    var plot = box.firstChild, tip = plot.querySelector('.crs-sh-tip'), at = -1;
    function show(i) {
      at = clamp(i, 0, rows.length - 1);
      var row = rows[at], px = X(row.x);
      plot.querySelectorAll('[data-cross]').forEach(function (ln) { ln.setAttribute('x1', px); ln.setAttribute('x2', px); ln.setAttribute('visibility', 'visible'); });
      tip.textContent = '';
      var head = document.createElement('div');
      head.className = 'crs-sh-tip-head';
      head.textContent = 'Row ' + (row.r + 1) + ' · ' + xName + ' ' + S.general(row.x);
      tip.appendChild(head);
      drawn.forEach(function (d) {
        var line = document.createElement('div'), b = document.createElement('strong'), y = row.ys[d.p.k];
        b.textContent = y === null ? '—' : S.general(y);
        line.appendChild(b);
        line.appendChild(document.createTextNode(' ' + d.title));
        tip.appendChild(line);
      });
      tip.hidden = false;
      var tw = tip.offsetWidth;
      tip.style.left = (px + 12 + tw > w ? Math.max(0, px - 12 - tw) : px + 12) + 'px';
      tip.style.top = '24px';
    }
    function hide() { at = -1; tip.hidden = true; plot.querySelectorAll('[data-cross]').forEach(function (ln) { ln.setAttribute('visibility', 'hidden'); }); }
    plot.addEventListener('pointermove', function (e) {
      var px = e.clientX - plot.getBoundingClientRect().left, best = 0;
      for (var k = 1; k < rows.length; k++) if (Math.abs(X(rows[k].x) - px) < Math.abs(X(rows[best].x) - px)) best = k;
      show(best);
    });
    plot.addEventListener('pointerleave', hide);
    plot.addEventListener('blur', hide);
    plot.addEventListener('keydown', function (e) {
      var step = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowRight') show(at < 0 ? 0 : at + step);
      else if (e.key === 'ArrowLeft') show(at < 0 ? rows.length - 1 : at - step);
      else if (e.key === 'Home') show(0);
      else if (e.key === 'End') show(rows.length - 1);
      else if (e.key === 'Escape') hide();
      else return;
      e.preventDefault();
    });
  }

  // ── start ──
  recompute();
  buildGrid();
  paint();
  paintSel();
  graphUi();
  drawGraph();
  tools();

  return {
    state: function () {
      return { tabs: tabs.map(function (t) { return { name: t.name, cells: S.trim(t.cells) }; }), active: act, graphs: JSON.parse(JSON.stringify(graphs)) };
    },
    result: function () { return result; },
    evalIn: function (t, src) { return S.evalIn(result, t, src); },
    headers: headers,
    activeTab: function () { return act; },
    showTab: showTab,
    // rows typed in at (r, c) of tab t, as one change that Undo takes back.
    setBlock: function (t, r, c, rows) {
      var list = [];
      rows.forEach(function (row, i) { row.forEach(function (v, j) { list.push({ r: r + i, c: c + j, raw: v }); }); });
      if (ed) commitEdit(0, 0, true);
      if (t !== act) showTab(t);
      change(t, list);
      var w = Math.max.apply(null, rows.map(function (x) { return x.length; }));
      selectBlock(r, c, r + rows.length - 1, c + w - 1);
      note = 'Put in ' + rangeText({ r1: r, c1: c, r2: r + rows.length - 1, c2: c + w - 1 }) + '.';
      status();
      root.scrollIntoView({ block: 'start', behavior: esLabs.prefersReducedMotion && esLabs.prefersReducedMotion() ? 'auto' : 'smooth' });
    },
    // rows put in from A1 of tab t, and every other cell in those columns
    // cleared, as one change that Undo takes back. Columns to the right stay.
    // Returns how many cells changed.
    putColumns: function (t, rows) {
      if (ed) commitEdit(0, 0, true);
      var w = Math.max.apply(null, [0].concat(rows.map(function (x) { return x.length; }))), list = [];
      tabs[t].cells.forEach(function (row, r) {
        for (var c = 0; c < w && row && c < row.length; c++) {
          var keep = rows[r] && rows[r][c] != null && String(rows[r][c]) !== '';
          if (row[c] != null && String(row[c]) !== '' && !keep) list.push({ r: r, c: c, raw: '' });
        }
      });
      rows.forEach(function (row, r) { row.forEach(function (v, c) { list.push({ r: r, c: c, raw: v }); }); });
      var n = change(t, list);
      if (n && t === act) { note = 'Put back ' + S.colName(0) + ' to ' + S.colName(w - 1) + '.'; status(); }
      return n;
    },
    // cells ({ r, c, raw }) put in on tab t, every other cell left as it is,
    // as one change that Undo takes back. Returns how many cells changed.
    putCells: function (t, list) {
      if (ed) commitEdit(0, 0, true);
      var n = change(t, list || []);
      if (n && t === act) { note = n === 1 ? 'Put back 1 cell.' : 'Put back ' + n + ' cells.'; status(); }
      return n;
    },
    // The first column from which `width` columns are empty all the way down.
    firstEmptyCols: function (t, width) {
      var cells = tabs[t].cells;
      for (var c = 0; c + width <= COLS; c++) {
        var free = cells.every(function (row) { for (var j = c; j < c + width; j++) if (row && row[j] != null && String(row[j]) !== '') return false; return true; });
        if (free) return c;
      }
      return -1;
    },
    redraw: function () { if (!ed) paintSel(); drawGraph(); }
  };
}

window.CourseSheetView = { mount: mount };
})();
