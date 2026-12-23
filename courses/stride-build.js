// ════════════════════════════════════════════════════════════════
// courses/stride-build.js
//
// The "stride-build" widget (docs/courses.md, "Stride build"): Module 0's
// build lesson. The stride calculator as before, and under it a sheet
// (courses/sheet.js) that starts with the lesson's check cases and real
// treadmill recordings (ctx.data, the lesson's widgetData, with a credit), so
// nothing outside the page is needed. It isn't a test: the starting sheet
// has the five formulas in every row already, the lesson's How to use this
// says what each one does and why, and they're listed beside the sheet. A
// learner who changes one, or adds a row of their own, can have the sheet
// checked: every row against the stride model, and for a wrong column, the
// slip it looks like. They can open the page's own numbers at any time.
//
// Nothing here reads runs. The sheet is saved with the learner's course
// progress (courseState.builds["module-00/l07"]): its cells as one JSON
// string (arrays of arrays can't go in Firestore), its graph, and whether
// they've checked and opened the page's numbers.
// The arithmetic is courses/lib/stride-build.js, courses/lib/stride-model.js
// and courses/lib/sheet.js.
//
// ctx: { data, saved, save(make, statusEl, now) } from app.js.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

var B = window.CourseStrideBuild;
var MINUS = '−';
var SHEET_MAX = 700000;   // characters of saved cells; the progress document holds 1 MiB
var HEAD = ['Recording', 'Mass (kg)', 'Cadence (steps/min)', 'Contact time (s)', 'Step time (s)', 'Flight time (s)', 'Duty factor (fraction)', 'Peak force (body weights)', 'Peak force (N)'];
var S = window.CourseSheet;
var DP = { step: 3, flight: 3, duty: 3, peakBW: 2, peakN: 0 };
var seq = 0;

function esc(s) { return esLabs.escapeHtml(s == null ? '' : String(s)); }
// A number for the page: en-US grouping, a real minus sign, no "-0".
function fmt(v, dp) {
  var r = Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  if (/^-[0.,]+$/.test(r)) r = r.slice(1);
  return r.charAt(0) === '-' ? MINUS + r.slice(1) : r;
}
// "row 4", "rows 4 and 9", "rows 4, 9 and 12", "rows 4, 9, 12 and 3 more"
function rowList(rs) {
  var n = rs.map(function (r) { return r + 1; });
  if (n.length === 1) return 'row ' + n[0];
  if (n.length <= 4) return 'rows ' + n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
  return 'rows ' + n.slice(0, 3).join(', ') + ' and ' + (n.length - 3) + ' more';
}
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
// "peak force in newtons", "duty factor": a column in a sentence.
function colWords(o) { return o.label.toLowerCase() + (o.unit === 'N' ? ' in newtons' : o.unit === 'body weights' ? ' in body weights' : ''); }

// The sheet as saved, or the lesson's starting sheet, or just the headings.
function restore(saved, ex) {
  var sv = saved && saved.sheet;
  if (sv && Array.isArray(sv.tabs) && sv.tabs[0]) {
    var cells = [];
    try { cells = JSON.parse(typeof sv.tabs[0].cells === 'string' ? sv.tabs[0].cells : '[]'); } catch (e) { cells = []; }
    var g = Array.isArray(sv.graphs) ? sv.graphs[0] : null;
    cells = Array.isArray(cells) ? cells : [];
    // Topped up from the lesson's starting sheet: a sheet with nothing to
    // work on gets all of it, and a save from an earlier starting sheet its
    // new headings (S.topUp). The learner's numbers and formulas stay.
    if (ex) S.topUp(cells, ex.cells, { newer: saved.exSig !== S.signature(ex.cells), before: ex.before }).forEach(function (x) {
      while (cells.length <= x.r) cells.push([]);
      var row = cells[x.r];
      while (row.length <= x.c) row.push('');
      row[x.c] = x.raw;
    });
    return { cells: cells, graph: g && typeof g === 'object' ? g : (ex ? ex.graph : null) };
  }
  if (ex) return { cells: JSON.parse(JSON.stringify(ex.cells)), graph: ex.graph };
  return { cells: [HEAD.slice()], graph: null };
}

// The five formulas, as How to use this gives them, in the starting sheet's
// columns (E to I): what's in row 2 of a starting sheet, or, with none,
// what to type there; and how to copy them down.
function steps(filled) {
  var cols = B.columns([]).cols, f = B.formulas(cols, 1);
  return '<div class="crs-sb-steps"><p class="crs-sb-steps-h">' + (filled ? 'What’s in each column, in row 2:' : 'In row 2, type:') + '</p>' +
    '<table class="esl-table crs-sb-table crs-sb-ftable"><tbody>' + B.OUTPUTS.map(function (o) {
      return '<tr><th scope="row">' + B.colName(cols[o.key]) + '2 · ' + esc(cap(colWords(o))) + '</th><td><span class="esl-code">' + esc(f[o.key]) + '</span></td></tr>';
    }).join('') + '</tbody></table>' +
    (filled
      ? '<p class="esl-small crs-sb-hint">Every row below has the same five, each using its own row’s numbers, so row 4’s step time is =60/C4. To add a recording of your own, type it in row 7, then select E6 to I6 and press <strong>Fill down</strong> under the sheet. On a phone, tap E6 and press Fill down, then do the same for F6, G6, H6 and I6.</p></div>'
      : '<p class="esl-small crs-sb-hint">Then select E2 to I2 and press <strong>Fill down</strong> under the sheet: it copies all five down to the last row with numbers in it. On a phone, tap E2 and press Fill down, then do the same for F2, G2, H2 and I2.</p></div>');
}

function mount(host, ctx) {
  var ex = B.example(ctx.data), init = restore(ctx.saved, ex);
  // Whether the starting sheet comes with its formulas (row 2, column E).
  var full = !!(ex && ex.cells[1] && S.classify(ex.cells[1][4]).kind === 'formula');
  var st = { checked: !!(ctx.saved && ctx.saved.checked), shown: !!(ctx.saved && ctx.saved.shown) };
  var id = 'crs-sb-' + (++seq), sh = null, live = false, tooBig = false;

  host.innerHTML =
    '<div data-part="calc"></div>' +
    '<section class="crs-widget crs-sb" aria-labelledby="' + id + '-t">' +
      '<h2 class="crs-widget-title" id="' + id + '-t">Build it yourself</h2>' +
      '<p class="crs-widget-sub">' + (full
        ? 'The sheet already has everything in it: the lesson’s two cases in rows 2 and 3, three real treadmill recordings in rows 4 to 6, and the calculation, worked out, in columns E to I. How to use this, in the lesson above, goes through it a column at a time and says why each formula is what it is. Click any cell to see its formula in the bar above the grid.'
        : ex ? 'The sheet already has the numbers: the lesson’s two cases in rows 2 and 3, and three real treadmill recordings in rows 4 to 6. Columns E to I are where you build the calculation. How to use this, in the lesson above, takes you through it a column at a time and says why each formula is what it is.'
        : 'Put a recording on each row: mass, cadence, and contact time in seconds, in columns B to D. Columns E to I are where you build the calculation. How to use this, in the lesson above, takes you through it a column at a time and says why each formula is what it is.') +
        ' The formulas are here too, so they’re next to the sheet.</p>' +
      (ex && ex.credit ? '<p class="esl-small crs-sb-credit">' + esc(ex.credit.text) + ex.credit.links.map(function (l) {
        return ' <a class="esl-link" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label) + '</a>';
      }).join(' ·') + '</p>' : '') +
      (ex ? '<div class="crs-actions crs-sb-exrow"><button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="example">Put the starting sheet back</button>' +
        '<span class="esl-small" data-part="exnote" role="status"></span></div>' : '') +
      steps(full) +
      '<div data-part="sheet"></div>' +
      '<div class="crs-actions crs-sb-checkrow"><button type="button" class="esl-btn" data-act="check">Check my sheet</button>' +
        '<span class="esl-small" data-part="checkmsg" role="status"></span></div>' +
      '<p class="esl-small crs-sb-hint">' + (full ? 'If you change a formula or add a row of your own, this goes through every row and, for a column that’s off, says what most likely went wrong.' : 'If your numbers don’t match the lesson’s table, this finds the column that’s off and says what most likely went wrong.') + '</p>' +
      '<div data-part="results" aria-live="polite"></div>' +
      '<div class="crs-sb-sec">' +
        '<button type="button" class="esl-btn esl-btn--outline" data-act="show" aria-expanded="false" aria-controls="' + id + '-rev">Show the page’s numbers</button>' +
        '<div id="' + id + '-rev" data-part="reveal" hidden></div>' +
      '</div>' +
      '<div class="crs-actions crs-sb-foot"><span class="esl-small crs-sb-bad" data-part="big" hidden>The sheet is too big to save, so the version saved last is kept. Clear some rows and it’ll save again.</span>' +
        '<span class="esl-small" data-part="status" role="status">' + (ctx.saved ? 'Saved' : 'Not saved yet') + '</span></div>' +
    '</section>';

  function q(sel) { return host.querySelector(sel); }
  function part(name) { return q('[data-part="' + name + '"]'); }

  // What's saved: the sheet's cells as one string, its graph, and the two flags.
  function snapshot() {
    var out = { checked: st.checked, shown: st.shown };
    if (ex) out.exSig = S.signature(ex.cells);
    if (!sh) return out;
    var ss = sh.state(), cells = JSON.stringify(ss.tabs[0].cells);
    tooBig = cells.length > SHEET_MAX;
    if (!tooBig) out.sheet = { tabs: [{ name: B.TAB, cells: cells }], active: 0, graphs: [ss.graphs[B.TAB] || null] };
    setTimeout(function () { var el = part('big'); if (el) el.hidden = !tooBig; }, 0);
    return out;
  }
  function changed() { ctx.save(snapshot, part('status'), false); }
  function values() { var r = sh && sh.result(); return r && r.values ? r.values[0] || [] : []; }

  // ── the check ──
  function cellWord(n) { return n === 1 ? 'cell' : 'cells'; }
  function results() {
    var el = part('results');
    if (!st.checked) { el.innerHTML = ''; part('checkmsg').textContent = ''; return; }
    var c = B.check(values()), html = '';
    var missingCols = B.OUTPUTS.concat([{ key: 'cadence', label: 'Cadence' }, { key: 'contact', label: 'Contact time' }]).filter(function (o) { return c.cols[o.key] < 0; });
    if (!c.rows.length) {
      part('checkmsg').textContent = '';
      el.innerHTML = '<div class="esl-callout esl-callout--warn crs-sb-res" role="status">There’s no row with a cadence and a contact time in it yet' +
        (missingCols.length ? ', and the sheet can’t find a column for ' + missingCols.map(colWords).join(', ') + '. Put the headings back in row 1.' : '. Put them in columns C and D, under the headings in row 1.') + '</div>';
      return;
    }
    var good = c.of > 0 && c.right === c.of;
    part('checkmsg').textContent = good ? 'Everything matches.' : c.of ? 'What to change is below.' : '';
    var first = c.rows.filter(function (r) { return r.model; }).map(function (r) { return r.r; })[0];
    var blankAll = c.of > 0 && B.OUTPUTS.every(function (o) { var s = c.outputs[o.key]; return s.empty === s.of; });
    html += '<p class="crs-sb-total ' + (good ? 'crs-sb-ok' : '') + '">' + (good ? '&#10003; ' : '') +
      (blankAll ? 'Nothing in the five columns yet. Write the formulas in row ' + (first + 1) + ', then fill them down.'
        : c.of ? (good ? 'All ' + c.of + ' ' + cellWord(c.of) + ' match.' : c.right + ' of ' + c.of + ' ' + cellWord(c.of) + ' match.') : 'Nothing to check yet.') + '</p>';

    // Rows the page can't check, or can only partly check.
    var notes = [];
    c.rows.forEach(function (r) {
      var at = 'Row ' + (r.r + 1) + (r.label ? ' (' + r.label + ')' : '') + ': ';
      if (r.note === 'missing') notes.push(at + (r.cadence === null ? 'there’s a contact time but no cadence' : 'there’s a cadence but no contact time') + ', so it isn’t checked.');
      else if (r.note === 'invalid') notes.push(at + 'a cadence, contact time or mass isn’t above zero, so it isn’t checked.');
      else if (r.note === 'ms') notes.push(at + 'the contact time looks like milliseconds (' + fmt(r.contact, 0) + '). The formulas use seconds, so type ' + fmt(r.contact / 1000, 3) + '.');
      else if (r.note === 'no-flight') notes.push(at + 'contact time is as long as a step or longer, so there’s no flight and the half-sine model doesn’t apply. Only step time, flight time and duty factor are checked.');
      else if (r.note === 'no-mass') notes.push(at + 'there’s no mass, so the peak in newtons isn’t checked.');
    });
    if (missingCols.length) notes.push('The sheet can’t find a column for ' + missingCols.map(colWords).join(', ') + '. Put the headings back in row 1.');
    if (notes.length) html += '<div class="esl-callout esl-callout--warn crs-sb-res" role="status"><ul class="crs-sb-ul">' + notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></div>';

    if (blankAll) { el.innerHTML = html; return; }
    html += '<ul class="crs-sb-cols">' + B.OUTPUTS.map(function (o) {
      var s = c.outputs[o.key], col = c.cols[o.key];
      if (col < 0 || !s.of) return '';
      var name = cap(colWords(o)) + ' (column ' + B.colName(col) + ')';
      var all = s.right === s.of, lines = [];
      var by = function (state) { return c.rows.filter(function (r) { return r.cells[o.key] && r.cells[o.key].state === state; }).map(function (r) { return r.r; }); };
      var empty = by('empty');
      if (s.empty === s.of) lines.push('Empty. Write the formula in row ' + (first + 1) + ', then fill it down.');
      else if (s.empty) lines.push(cap(rowList(empty)) + (s.empty === 1 ? ' is' : ' are') + ' empty. ' + (empty[0] === first ? 'Write the formula in row ' + (first + 1) + ', then fill it down.' : 'Fill the formula down from row ' + (first + 1) + '.'));
      if (s.error) lines.push(cap(rowList(by('error'))) + ' show' + (s.error === 1 ? 's' : '') + ' an error. Select ' + (s.error === 1 ? 'it' : 'one') + ' to see why.');
      if (s.text) lines.push(cap(rowList(by('text'))) + ' hold' + (s.text === 1 ? 's' : '') + ' text, not a number.');
      s.slips.forEach(function (g) { lines.push(cap(rowList(g.rows)) + ': ' + g.text); });
      var plain = c.rows.filter(function (r) { var x = r.cells[o.key]; return x && x.state === 'wrong' && !x.slip; }).map(function (r) { return r.r; });
      if (plain.length) lines.push(cap(rowList(plain)) + (plain.length === 1 ? ' is' : ' are') + ' off, and not by a slip the page knows. Compare the formula with the one in How to use this.');
      return '<li class="crs-sb-col"><p class="crs-sb-colhead ' + (all ? 'crs-sb-ok' : '') + '">' + (all ? '&#10003; ' : '') + esc(name) + ': ' +
        (all ? (s.of === 1 ? 'matches.' : 'matches in all ' + s.of + ' rows.') : s.right + ' of ' + s.of + ' match.') + '</p>' +
        (lines.length ? '<ul class="crs-sb-ul">' + lines.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</li>';
    }).join('') + '</ul>';
    el.innerHTML = html;
  }

  // ── the page's numbers ──
  function reveal() {
    var el = part('reveal'), c = B.check(values());
    var rows = c.rows.filter(function (r) { return r.model; });
    if (!rows.length) { el.innerHTML = '<p class="esl-small crs-sb-hint">There’s no row with a cadence and a contact time in seconds to work out yet.</p>'; return; }
    var plate = rows.some(function (r) { return r.plate !== null && r.model.peakBW !== null; });
    var html = '';
    html += '<h3 class="crs-sb-h">The page’s numbers</h3>' +
      '<div class="esl-table-wrap crs-sb-tw"><table class="esl-table crs-sb-table"><thead><tr><th scope="col">Row</th><th scope="col">Recording</th>' +
      '<th scope="col" class="num">Step (s)</th><th scope="col" class="num">Flight (s)</th><th scope="col" class="num">Duty factor</th>' +
      '<th scope="col" class="num">Peak force (BW)</th><th scope="col" class="num">Peak force (N)</th>' +
      (plate ? '<th scope="col" class="num">Measured peak (BW)</th><th scope="col" class="num">Half-sine reads</th>' : '') + '</tr></thead><tbody>' +
      rows.map(function (r) {
        var m = r.model, d = B.reads(m.peakBW, r.plate);
        return '<tr><td class="num">' + (r.r + 1) + '</td><th scope="row">' + esc(r.label || '—') + '</th>' +
          ['step', 'flight', 'duty', 'peakBW', 'peakN'].map(function (k) { return '<td class="num">' + (m[k] === null ? '—' : fmt(m[k], DP[k])) + '</td>'; }).join('') +
          (plate ? '<td class="num">' + (r.plate === null ? '—' : fmt(r.plate, 2)) + '</td><td class="num">' + (d === null ? '—' : (d < 0 ? fmt(-d, 0) + '% low' : fmt(d, 0) + '% high')) + '</td>' : '') + '</tr>';
      }).join('') + '</tbody></table></div>';
    if (rows.some(function (r) { return r.note === 'no-flight'; })) html += '<p class="esl-small crs-sb-hint">A dash under peak force: that row has no flight, so the half-sine model doesn’t apply.</p>';
    el.innerHTML = html;
  }
  function showReveal(on) {
    var b = q('[data-act="show"]'), el = part('reveal');
    st.shown = on;
    b.setAttribute('aria-expanded', on ? 'true' : 'false');
    b.textContent = on ? 'Hide the page’s numbers' : 'Show the page’s numbers';
    el.hidden = !on;
    if (on) reveal();
  }

  // ── the sheet ──
  sh = CourseSheetView.mount(part('sheet'), {
    id: id + '-sh', label: 'The sheet', tabs: [{ name: B.TAB, cells: init.cells }], active: 0,
    graphs: init.graph ? (function () { var o = {}; o[B.TAB] = init.graph; return o; })() : {}, start: { r: 1, c: 4 },
    onChange: function () { if (live) changed(); },
    onCompute: function () { if (!live) return; results(); if (st.shown) reveal(); }
  });
  CourseWidgets.render('stride-calculator', part('calc'));

  host.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b || !host.contains(b)) return;
    var act = b.getAttribute('data-act');
    if (act === 'check') {
      st.checked = true;
      results();
      changed();
    } else if (act === 'show') {
      showReveal(!st.shown);
      changed();
    } else if (act === 'example' && ex) {
      var list = [];
      ex.cells.forEach(function (row, r) { row.forEach(function (v, c) { if (v !== '') list.push({ r: r, c: c, raw: v }); }); });
      var n = sh.putCells(0, list);
      part('exnote').textContent = n ? (n === 1 ? 'Put back 1 cell. Undo takes it back.' : 'Put back ' + n + ' cells. Undo takes them back.') : 'The starting sheet is all there.';
    }
  });

  live = true;
  results();
  if (st.shown) showReveal(true);
}

window.CourseStrideBuildView = { mount: mount };
})();
