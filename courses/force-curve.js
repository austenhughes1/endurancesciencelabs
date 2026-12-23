// ════════════════════════════════════════════════════════════════
// courses/force-curve.js
//
// The "force-curve-check" widget (docs/courses.md, "Force curve check"):
// Module 2's build lesson. A spreadsheet with a graph (courses/sheet.js),
// tabs Curve and Step rate. The lesson gives the tool an example to start
// from (ctx.data, the lesson's widgetData: one real step and both studies'
// tables, with its settings and a credit), so nothing outside the page is
// needed; a learner can paste their own points over it. It isn't a test: the
// starting sheet has every formula in it already, the lesson's How to use
// this says what each one does and why, and the example's guide lists them
// beside the sheet (and Part 2's beside the cards). Each answer box says
// what it's asking for and, from the example, which cell holds it; the
// learner types the number or the cell (=L2) and can check it. The page
// reads the points from the columns the learner names. The
// page's own numbers open at any time: a summary, the two steady-running
// checks, the first slice worked out step by step, the charts and every
// column (with a CSV download).
// Part 2's two studies get a card each: rows of step rate and braking, a
// straight line, and where it comes to 10% less braking, checked the same
// way; a card can put its rows in the Step rate tab. Part 3 is the lesson's
// write-up, a text box saved with the rest.
//
// Nothing here reads runs. Everything typed is saved with the learner's
// course progress (courseState.builds["module-02/l10"]), as typed; each tab's
// cells as one JSON string (arrays of arrays can't go in Firestore, and a
// merge would keep cleared cells of a map). Saves from before the sheet
// (the vert and fore boxes' text) are moved into the Curve tab.
// The arithmetic is courses/lib/force-curve.js and courses/lib/sheet.js.
//
// ctx: { data, saved, save(make, statusEl, now) } from app.js.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

var L = window.CourseForceCurve;
var S = window.CourseSheet;
var MINUS = '−';
var TABS = ['Curve', 'Step rate'];
var SHEET_MAX = 700000;   // characters of saved cells; the progress document holds 1 MiB
var NOTES_MAX = 20000;    // characters of the write-up
var seq = 0;

function esc(s) { return esLabs.escapeHtml(s == null ? '' : String(s)); }
// A number for the page: en-US grouping, a real minus sign, no "-0".
function fmt(v, dp, plus) {
  if (v === null || v === undefined || !isFinite(v)) return '—';
  var r = Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  if (/^-[0.,]+$/.test(r)) r = r.slice(1);
  if (r.charAt(0) === '-') return MINUS + r.slice(1);
  return plus && /[1-9]/.test(r) ? '+' + r : r;
}
// "+ 4.41" or "− 4.41": the next term of a sum written out.
function term(v, dp) { return (v < 0 ? MINUS + ' ' : '+ ') + fmt(Math.abs(v), dp); }
function readNum(s) {
  s = String(s == null ? '' : s).trim().replace(/,/g, '');
  if (!s) return null;
  var v = Number(s);
  return isFinite(v) ? v : NaN;
}
// Decimals that show n significant figures of x.
function sigDp(x, n) { return x && isFinite(x) ? Math.max(0, (n || 4) - 1 - Math.floor(Math.log10(Math.abs(x)))) : 2; }
// Up to maxDp decimals, as few as the number needs: 84.5, 100, 0.25.
function short(v, maxDp) {
  var r = Number(Number(v).toFixed(maxDp));
  return fmt(r, (String(r).split('.')[1] || '').length);
}
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
// The example's guide for one tab: the cells to type in, in order, as the
// lesson's How to use this gives them. Empty when the example has none.
// The example's formulas, cell by cell: a map of what's in the sheet.
// Open, as what to type, when the example has no formulas yet.
function guideBox(ex, tab, full, hint) {
  var rows = ex && ex.guide && ex.guide[tab];
  if (!rows || !rows.length) return '';
  return '<details class="crs-fc-guide"' + (full ? '' : ' open') + '><summary class="crs-fc-guide-h">' + (full ? 'What’s in each cell of the ' + esc(tab) + ' tab' : 'The formulas, cell by cell') + '</summary>' +
    '<table class="esl-table crs-fc-gtable"><tbody>' + rows.map(function (g) {
      return '<tr><th scope="row"><span class="crs-fc-gcell">' + esc(g.cell) + '</span> ' + esc(g.what) + '</th>' +
        '<td><span class="esl-code">' + esc(g.type) + '</span>' + (g.fill ? ' <span class="crs-fc-gfill">' + (full ? 'and in every row below' : 'then Fill down') + '</span>' : '') + '</td></tr>';
    }).join('') + '</tbody></table>' +
    '<p class="esl-small crs-fc-hint">' + hint + '</p></details>';
}

// ── what the learner types ────────────────────────────────────────
// what: what the box is asking for, shown under it with the cell the
// example has it in.
var ANSWERS = [
  { key: 'dvz', group: 'v', label: 'Change in vertical speed across contact', unit: 'm/s', kind: 'speed',
    what: 'How much the ground changed the body’s up-and-down speed, from landing to toe-off.' },
  { key: 'v0', group: 'v', label: 'Starting speed', unit: 'm/s', kind: 'speed',
    what: 'The body’s up-and-down speed as the foot lands, the one your sheet uses. It’s below zero, because the body’s moving down.' },
  { key: 'sink', group: 'v', label: 'How far the body sank', unit: 'cm', kind: 'cm',
    what: 'How far the body dropped from landing to its lowest point, before the ground pushed it back up.' },
  { key: 'jz', group: 'v', label: 'Vertical impulse', unit: 'N·s', kind: 'impulse',
    what: 'The whole vertical force added up over the contact. The first check compares it with body weight times step time.' },
  { key: 'brake', group: 'f', label: 'Braking', unit: 'm/s', kind: 'speedSize',
    what: 'How much forward speed the runner lost while the foot was braking, as a positive number.' },
  { key: 'push', group: 'f', label: 'Push-off', unit: 'm/s', kind: 'speedSize',
    what: 'How much forward speed the runner won back in push-off, as a positive number.' },
  { key: 'net', group: 'f', label: 'Push-off minus braking', unit: 'm/s', kind: 'diff',
    what: 'What’s left of push-off once braking is taken off. Close to zero means the runner held their speed: that’s the second check.' }
];
// Part 2's two answers in each card.
var FIT_WHAT = {
  rate: 'The step rate where braking comes down by that much, read off the straight line through the study’s rows.',
  pct: 'How much quicker that step rate is than the one you start from, as a percentage.'
};
// "It’s in L2 on the Curve tab.", when the example says where. How to
// fill the box in is said once, above the boxes.
function cellHint(cell, tab) {
  return cell ? ' It’s in ' + cell + ' on the ' + tab + ' tab.' : '';
}
var FITS = [
  { id: 'a', title: 'Heiderscheit et al. 2011', rateCols: null,
    hint: 'This study gives step rate as a change from normal: normal is 100 and 5% quicker is 105, and you start from 100.' },
  { id: 'b', title: 'Lieberman et al. 2015', rateCols: ['Asked for', 'Measured'],
    hint: 'Its rows are the table’s three columns: asked for, measured and braking. Choose which step rates the line uses.' }
];

function defaults() {
  var fits = {};
  FITS.forEach(function (f) { fits[f.id] = { rows: '', cut: '10', col: 1, by: {}, checked: false, shown: false }; });
  return { widget: 'force-curve-check', cols: { time: 'A', vert: 'B', fore: 'C', foreTime: 'A' }, time: 'ms', force: 'bw', mass: '', step: '', flip: false,
    start: 'simple', ans: {}, checked: false, shown: false, fits: fits, notes: '' };
}
// The lesson's example as the sheet's tabs, or null when it has none.
function exampleTabs(ex) {
  if (!ex || !TABS.some(function (n) { return ex.tabs[n]; })) return null;
  return TABS.map(function (name) { return { name: name, cells: JSON.parse(JSON.stringify(ex.tabs[name] || [])) }; });
}
// The example's settings and columns into st.
function useSettings(st, ex) {
  ['time', 'force', 'mass', 'step', 'start'].forEach(function (k) { if (ex.settings[k] !== undefined) st[k] = ex.settings[k]; });
  if (typeof ex.settings.flip === 'boolean') st.flip = ex.settings.flip;
  if (ex.cols) st.cols = JSON.parse(JSON.stringify(ex.cols));
}
// Part 2's rows, cut and starting rates into each card that has no rows.
function useFits(st, ex) {
  FITS.forEach(function (f) {
    var e = ex.fits[f.id], d = st.fits[f.id];
    if (!e || String(d.rows || '').trim()) return;
    if (e.rows !== undefined) d.rows = e.rows;
    if (e.col !== undefined) d.col = e.col;
    if (e.cut !== undefined) d.cut = e.cut;
    Object.keys(e.by).forEach(function (c) { d.by[c] = d.by[c] || { ref: '', rate: '', pct: '' }; d.by[c].ref = e.by[c]; });
    d.checked = false;
  });
}
function colOk(v, blank) { return typeof v === 'string' && (/^[A-Z]$/.test(v) || (blank && v === '')); }
// The sheet as saved, or, from a save before there was one, the two boxes'
// points put in the Curve tab: three columns as pasted, or each curve with its
// own time column (A and B, D and E).
// Which starting sheet a save was last topped up from.
function exSig(ex) { return S.signature(ex.tabs); }
function restoreSheet(saved, ex) {
  var sv = saved && saved.sheet;
  if (sv && Array.isArray(sv.tabs)) {
    var graphs = {};
    (Array.isArray(sv.graphs) ? sv.graphs : []).forEach(function (g, k) { if (g && TABS[k]) graphs[TABS[k]] = g; });
    var res = { tabs: TABS.map(function (name, k) {
      var t = sv.tabs.filter(function (x) { return x && x.name === name; })[0] || sv.tabs[k], cells = [];
      try { cells = JSON.parse(t && typeof t.cells === 'string' ? t.cells : '[]'); } catch (e) { cells = []; }
      return { name: name, cells: Array.isArray(cells) ? cells : [] };
    }), active: sv.active === 1 ? 1 : 0, graphs: graphs, cols: null };
    // Topped up from the lesson's starting sheet: a tab with nothing to work
    // on gets all of it, and a save from an earlier starting sheet its new
    // headings and labels, and its formulas in empty cells while the sample
    // is still there (S.topUp). The learner's numbers and formulas stay.
    if (ex) {
      var newer = saved.exSig !== exSig(ex);
      res.tabs.forEach(function (t) {
        var exCells = ex.tabs[t.name];
        if (!exCells) return;
        var list = S.topUp(t.cells, exCells, { newer: newer, before: ex.before[t.name] });
        list.forEach(function (x) { while (t.cells.length <= x.r) t.cells.push([]); var row = t.cells[x.r]; while (row.length <= x.c) row.push(''); row[x.c] = x.raw; });
        if (t.name === TABS[0] && list.some(function (x) { return S.classify(x.raw).kind === 'number'; })) res.filled = true;
        if (t.name === TABS[0] && list.some(function (x) { return S.classify(x.raw).kind === 'formula'; })) res.formulas = true;
        if (list.length && !graphs[t.name] && ex.graphs[t.name]) graphs[t.name] = JSON.parse(JSON.stringify(ex.graphs[t.name]));
      });
    }
    return res;
  }
  var cells = [['Time', 'Vertical force', 'Forward-and-back force']], cols = null;
  var hasOld = saved && (String(saved.vert || '').trim() || String(saved.fore || '').trim()), exTabs = hasOld ? null : exampleTabs(ex);
  if (exTabs) return { tabs: exTabs, active: 0, graphs: JSON.parse(JSON.stringify(ex.graphs)), cols: null, fromExample: true };
  if (hasOld) {
    var pv = L.parseRows(saved.vert || ''), pf = L.parseRows(saved.fore || '');
    if (!String(saved.fore || '').trim() && pv.rows.some(function (r) { return r.length >= 3; })) {
      pv.rows.forEach(function (r) { cells.push([String(r[0]), String(r[1]), r.length >= 3 ? String(r[2]) : '']); });
    } else {
      cells[0] = ['Time', 'Vertical force', '', 'Time', 'Forward-and-back force'];
      for (var i = 0; i < Math.max(pv.rows.length, pf.rows.length); i++) {
        var a = pv.rows[i], b = pf.rows[i];
        cells.push([a ? String(a[0]) : '', a ? String(a[1]) : '', '', b ? String(b[0]) : '', b ? String(b[1]) : '']);
      }
      cols = { time: 'A', vert: 'B', fore: pf.rows.length ? 'E' : '', foreTime: 'D' };
    }
  }
  return { tabs: [{ name: TABS[0], cells: cells }, { name: TABS[1], cells: [] }], active: 0, graphs: {}, cols: cols };
}
function restore(saved) {
  var st = defaults();
  if (!saved) return st;
  ['time', 'force', 'mass', 'step', 'start'].forEach(function (k) { if (typeof saved[k] === 'string') st[k] = saved[k]; });
  if (saved.cols) ['time', 'vert', 'fore', 'foreTime'].forEach(function (k) { if (colOk(saved.cols[k], k === 'fore')) st.cols[k] = saved.cols[k]; });
  st.flip = !!saved.flip; st.checked = !!saved.checked; st.shown = !!saved.shown;
  if (typeof saved.notes === 'string') st.notes = saved.notes.slice(0, NOTES_MAX);
  if (saved.ans) ANSWERS.forEach(function (a) { if (typeof saved.ans[a.key] === 'string') st.ans[a.key] = saved.ans[a.key]; });
  FITS.forEach(function (f) {
    var s = saved.fits && saved.fits[f.id], d = st.fits[f.id];
    if (!s) return;
    if (typeof s.rows === 'string') d.rows = s.rows;
    if (typeof s.cut === 'string') d.cut = s.cut;
    if (s.col === 0 || s.col === 1) d.col = s.col;
    d.checked = !!s.checked; d.shown = !!s.shown;
    Object.keys(s.by || {}).forEach(function (c) {
      var b = s.by[c] || {};
      d.by[c] = { ref: String(b.ref || ''), rate: String(b.rate || ''), pct: String(b.pct || '') };
    });
  });
  return st;
}

// ── the page's numbers, from what's typed ─────────────────────────
// The points: rows of the Curve tab with a number in both columns. A row
// left out counts only if one of its two cells holds a number or an error:
// headings aren't worth a mention.
function sheetPoints(res, ct, cf) {
  var p = S.pairs(res, 0, ct, cf), vals = res.values[0] || [];
  p.skipped = p.skipped.filter(function (r) {
    var a = vals[r] && vals[r][ct], b = vals[r] && vals[r][cf];
    return typeof a === 'number' || typeof b === 'number' || S.isErr(a) || S.isErr(b);
  });
  return p;
}
function compute(st, res) {
  var mass = readNum(st.mass), stepMs = readNum(st.step);
  var ct = S.colIndex(st.cols.time), cv = S.colIndex(st.cols.vert), cf = st.cols.fore ? S.colIndex(st.cols.fore) : -1, cft = S.colIndex(st.cols.foreTime);
  var none = { rows: [], rowIndex: [], skipped: [] };
  var pv = res && cv !== ct ? sheetPoints(res, ct, cv) : none, pf = res && cf >= 0 && cf !== cft ? sheetPoints(res, cft, cf) : none;
  var unit = { time: st.time, force: st.force, mass: mass > 0 ? mass : 0 };
  var M = { pv: pv, pf: pf, fRows: pf.rows, mass: mass, stepMs: stepMs, vert: null, fore: null, notes: [] };
  if (cv === ct) M.notes.push('Time and vertical force are both column ' + st.cols.time + '. Choose the column each one is in.');
  if (cf >= 0 && cf === cft) M.notes.push('The forward-and-back force and its time are both column ' + st.cols.fore + '. Choose the column each one is in.');
  if (pv.rows.length) {
    M.vpts = L.points(pv.rows, 1, unit);
    M.vert = L.vertical(M.vpts, { mass: mass, stepTime: stepMs > 0 ? stepMs / 1000 : null, start: st.start });
    if (M.vpts.reordered) M.notes.push('The vertical points aren’t in time order, so the page sorted them. Sort yours the same way, or the sums won’t match.');
  }
  if (pf.rows.length) {
    M.fpts = L.points(pf.rows, 1, { time: st.time, force: st.force, mass: unit.mass, flip: st.flip });
    M.fore = L.foreAft(M.fpts, { mass: mass });
    if (M.fpts.reordered) M.notes.push('The forward-and-back points aren’t in time order, so the page sorted them. Sort yours the same way.');
  }
  if (stepMs !== null && !(stepMs > 0)) M.notes.push('The step time isn’t a positive number, so the page leaves it out.');
  if (M.vert && M.vert.ok && M.vert.problem) M.notes.push(M.vert.problem + ' The page uses the simple starting speed until that’s fixed.');
  M.notes = M.notes.concat(L.warnings(pv.rows.length ? pv.rows : pf.rows, { time: st.time, force: st.force, flip: st.flip }, M.vert, M.fore));
  return M;
}
function ready(r) { return !!(r && r.ok); }

// The page's value for one answer, the slips worth naming, and any other
// value that also counts as right.
function pageAnswer(key, M) {
  var v = ready(M.vert) ? M.vert : null, f = ready(M.fore) ? M.fore : null;
  var other = v && (v.start === 'exact' ? 'simple' : 'exact');
  var otherPath = v && v.paths[other];
  switch (key) {
  case 'dvz': return v && { value: v.change, alts: [
    { value: v.noWeight, note: 'That’s the change with body weight left in. Subtract the weight before you add up.' }] };
  case 'v0': return v && { value: v.path.v0, alts: [
    { value: -v.path.v0, note: 'Right size, wrong sign: the body’s falling when the foot lands, so the starting speed is negative.' }]
    .concat(otherPath ? [{ value: otherPath.v0, note: 'That’s the starting speed for the ' + other + ' choice. You picked the ' + v.start + ' one above.' }] : []) };
  case 'sink': return v && { value: v.path.sink * 100, alts: [
    { value: v.path.sink, note: 'That looks like meters. The box asks for centimeters.' }]
    .concat(otherPath ? [{ value: otherPath.sink * 100, note: 'That’s how far it sinks with the ' + other + ' starting speed. You picked the ' + v.start + ' one above.' }] : []) };
  case 'jz': return v && { value: v.impulse, alts: [
    { value: v.impulse - v.weight * v.contact, note: 'That’s the impulse of force minus body weight. The first check uses the whole force.' },
    { value: v.impulse / v.weight, note: 'That looks like body-weight-seconds. Multiply by body weight in newtons for N·s.' }] };
  case 'brake': return f && { value: f.braking, also: f.bySlice.braking, alts: [
    { value: f.braking * M.mass, note: 'That looks like N·s. Divide by body mass for m/s.' }] };
  case 'push': return f && { value: f.pushOff, also: f.bySlice.pushOff, alts: [
    { value: f.pushOff * M.mass, note: 'That looks like N·s. Divide by body mass for m/s.' }] };
  case 'net': return f && { value: f.diff, alts: [
    { value: f.diff * M.mass, note: 'That looks like N·s. Divide by body mass for m/s.' }] };
  }
  return null;
}
// y: an answer as resolveAnswer gives it, { text } or { bad }.
function check(kind, y, pa) {
  if (!pa) return { status: 'none', note: '' };
  if (y.bad) return { status: 'bad', note: y.bad };
  var yours = y.text;
  var r = L.compare(kind, yours, pa.value, pa.alts);
  if (r.status === 'off' && pa.also !== undefined && L.compare(kind, yours, pa.also, []).status === 'match') {
    return { status: 'match', note: 'Matches, adding up whole slices by their sign.' };
  }
  return r;
}
function resultHtml(r) {
  if (r.status === 'match') return '<span class="crs-fc-res crs-fc-res--ok">&#10003; ' + esc(r.note) + '</span>';
  if (r.status === 'off') return '<span class="crs-fc-res crs-fc-res--off">&#10007; ' + esc(r.note) + '</span>';
  if (r.status === 'bad') return '<span class="crs-fc-res crs-fc-res--bad">' + esc(r.note) + '</span>';
  return '';
}

// ── charts ────────────────────────────────────────────────────────
function niceTicks(lo, hi, n) {
  if (hi === lo) { hi = lo + 1; }
  var span = hi - lo, step = Math.pow(10, Math.floor(Math.log10(span / n)));
  [1, 2, 5, 10].some(function (m) { if (span / (step * m) <= n) { step *= m; return true; } return false; });
  var out = [];
  for (var v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return { ticks: out, step: step };
}
function decimalsOf(step) {
  for (var dp = 0; dp < 8; dp++) if (Math.abs(Math.round(step * Math.pow(10, dp)) - step * Math.pow(10, dp)) < 1e-6) return dp;
  return 8;
}

// One chart of y against time (ms). o: { w, h, xs, ys, title, unit, tone:
// 'up' | 'brake' (the colour below zero is gray for 'up', the braking colour
// for 'brake'), polarity, marks: [{ i, label, place }], xAxis, id, xMax }.
function chart(o) {
  var m = { l: 46, r: 14, t: 26, b: o.xAxis ? 34 : 12 };
  var W = o.w, H = o.h, pw = W - m.l - m.r, ph = H - m.t - m.b;
  var xMax = o.xMax || o.xs[o.xs.length - 1] || 1;
  var lo = Math.min(0, Math.min.apply(null, o.ys)), hi = Math.max(0, Math.max.apply(null, o.ys));
  // Room above and below the curve, in pixels: more where a label sits.
  var marked = (o.marks || []).length || (o.labels || []).length, padPx = marked ? 24 : 8;
  var span = (hi - lo) || 1, per = span / Math.max(20, ph - 2 * padPx);
  var y0 = lo - padPx * per, y1 = hi + padPx * per;
  var yt = niceTicks(y0, y1, 4), dp = decimalsOf(yt.step);
  function X(x) { return m.l + x / xMax * pw; }
  function Y(y) { return m.t + (y1 - y) / (y1 - y0) * ph; }
  var zy = Y(0).toFixed(1), id = o.id;
  var line = o.xs.map(function (x, k) { return (k ? 'L' : 'M') + X(x).toFixed(1) + ',' + Y(o.ys[k]).toFixed(1); }).join('');
  var area = line + 'L' + X(o.xs[o.xs.length - 1]).toFixed(1) + ',' + zy + 'L' + X(o.xs[0]).toFixed(1) + ',' + zy + 'Z';
  var s = '<svg class="crs-fc-svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">';
  s += '<text class="crs-fc-ctitle" x="0" y="14">' + esc(o.title) + '</text>';
  if (o.polarity) {
    s += '<defs><clipPath id="' + id + '-p"><rect x="0" y="0" width="' + W + '" height="' + zy + '"/></clipPath>' +
      '<clipPath id="' + id + '-n"><rect x="0" y="' + zy + '" width="' + W + '" height="' + (H - zy) + '"/></clipPath></defs>';
  }
  yt.ticks.forEach(function (v) {
    var y = Y(v).toFixed(1);
    s += '<line class="' + (v === 0 ? 'crs-fc-zero' : 'crs-fc-grid') + '" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y + '" y2="' + y + '"/>' +
      '<text class="crs-fc-tick" x="' + (m.l - 6) + '" y="' + y + '" dy="0.32em" text-anchor="end">' + fmt(v, dp) + '</text>';
  });
  if (o.polarity) {
    var neg = o.tone === 'brake' ? 'brake' : 'down';
    s += '<path class="crs-fc-fill crs-fc-fill--up" clip-path="url(#' + id + '-p)" d="' + area + '"/>' +
      '<path class="crs-fc-fill crs-fc-fill--' + neg + '" clip-path="url(#' + id + '-n)" d="' + area + '"/>' +
      '<path class="crs-fc-line crs-fc-line--up" clip-path="url(#' + id + '-p)" d="' + line + '"/>' +
      '<path class="crs-fc-line crs-fc-line--' + neg + '" clip-path="url(#' + id + '-n)" d="' + line + '"/>';
  } else {
    s += '<path class="crs-fc-line crs-fc-line--up" d="' + line + '"/>';
  }
  (o.labels || []).forEach(function (lb) {
    s += '<text class="crs-fc-label" x="' + X(lb.x).toFixed(1) + '" y="' + Y(lb.y).toFixed(1) + '" dy="' + (lb.dy || 0) + '" text-anchor="' + (lb.anchor || 'middle') + '">' + esc(lb.text) + '</text>';
  });
  (o.marks || []).forEach(function (mk) {
    var cx = X(o.xs[mk.i]), cy = Y(o.ys[mk.i]);
    var anchor = cx < m.l + 60 ? 'start' : cx > W - m.r - 60 ? 'end' : 'middle';
    var dx = anchor === 'start' ? 8 : anchor === 'end' ? -8 : 0;
    // Away from the curve: over the label's own width, below when the curve
    // climbs further above the point than it drops below it.
    if (!mk.place) {
      var tw = mk.label.length * 6.5, left = anchor === 'start' ? cx : anchor === 'end' ? cx - tw : cx - tw / 2;
      var up = 0, down = 0;
      o.xs.forEach(function (x, k) {
        var px = X(x);
        if (px >= left - 4 && px <= left + tw + 12) { up = Math.max(up, o.ys[k] - o.ys[mk.i]); down = Math.max(down, o.ys[mk.i] - o.ys[k]); }
      });
      mk.place = up >= down ? 'below' : 'above';
    }
    s += '<circle class="crs-fc-dot" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="4"/>' +
      '<text class="crs-fc-label" x="' + (cx + dx).toFixed(1) + '" y="' + cy.toFixed(1) + '" dy="' + (mk.place === 'below' ? '1.3em' : '-0.7em') + '" text-anchor="' + anchor + '">' + esc(mk.label) + '</text>';
  });
  s += '<line class="crs-fc-cross" data-cross x1="0" x2="0" y1="' + m.t + '" y2="' + (H - m.b) + '" visibility="hidden"/>';
  if (o.xAxis) {
    niceTicks(0, xMax, Math.max(3, Math.floor(pw / 70))).ticks.forEach(function (v) {
      s += '<text class="crs-fc-tick" x="' + X(v).toFixed(1) + '" y="' + (H - m.b + 14) + '" text-anchor="middle">' + fmt(v, 0) + '</text>';
    });
    s += '<text class="crs-fc-tick" x="' + (m.l + pw / 2) + '" y="' + (H - 4) + '" text-anchor="middle">' + esc(o.xAxis) + '</text>';
  }
  return { svg: s + '</svg>', X: X, m: m };
}

// A stack of charts on one time base with a crosshair that snaps to the
// nearest point, and a tooltip listing every chart's value there. Arrow keys
// move it too.
function plotStack(host, xs, charts, tipRows, label) {
  var w = Math.max(260, Math.floor(host.clientWidth || 600));
  var drawn = charts.map(function (c, k) {
    return chart(Object.assign({ w: w, xs: xs, xMax: xs[xs.length - 1], xAxis: k === charts.length - 1 ? 'Time since the foot landed (ms)' : null }, c));
  });
  host.innerHTML = '<div class="crs-fc-plot" tabindex="0" role="img" aria-label="' + esc(label) + '">' +
    drawn.map(function (d) { return d.svg; }).join('') + '<div class="crs-fc-tip" hidden></div></div>';
  var plot = host.firstChild, tip = plot.querySelector('.crs-fc-tip'), at = -1;
  var X = drawn[0].X, m = drawn[0].m;
  function show(i) {
    at = Math.max(0, Math.min(xs.length - 1, i));
    var px = X(xs[at]);
    plot.querySelectorAll('[data-cross]').forEach(function (ln) { ln.setAttribute('x1', px); ln.setAttribute('x2', px); ln.setAttribute('visibility', 'visible'); });
    tip.textContent = '';
    var head = document.createElement('div');
    head.className = 'crs-fc-tip-head';
    head.textContent = fmt(xs[at], 1) + ' ms';
    tip.appendChild(head);
    tipRows(at).forEach(function (row) {
      var d = document.createElement('div'), key = document.createElement('span'), b = document.createElement('strong');
      key.className = 'crs-fc-key crs-fc-key--' + row.tone;
      b.textContent = row.value;
      d.appendChild(key); d.appendChild(b); d.appendChild(document.createTextNode(' ' + row.unit + ' ' + row.label));
      tip.appendChild(d);
    });
    tip.hidden = false;
    var tw = tip.offsetWidth;
    tip.style.left = (px + 12 + tw > w ? Math.max(0, px - 12 - tw) : px + 12) + 'px';
    tip.style.top = m.t + 'px';
  }
  function hide() {
    at = -1; tip.hidden = true;
    plot.querySelectorAll('[data-cross]').forEach(function (ln) { ln.setAttribute('visibility', 'hidden'); });
  }
  function nearest(clientX) {
    var px = clientX - plot.getBoundingClientRect().left, best = 0;
    for (var k = 1; k < xs.length; k++) if (Math.abs(X(xs[k]) - px) < Math.abs(X(xs[best]) - px)) best = k;
    return best;
  }
  plot.addEventListener('pointermove', function (e) { show(nearest(e.clientX)); });
  plot.addEventListener('pointerleave', hide);
  plot.addEventListener('blur', hide);
  plot.addEventListener('keydown', function (e) {
    var step = e.shiftKey ? 10 : 1;
    if (e.key === 'ArrowRight') show(at < 0 ? 0 : at + step);
    else if (e.key === 'ArrowLeft') show(at < 0 ? xs.length - 1 : at - step);
    else if (e.key === 'Home') show(0);
    else if (e.key === 'End') show(xs.length - 1);
    else if (e.key === 'Escape') hide();
    else return;
    e.preventDefault();
  });
}

// Part 2: the rows as dots, the line, and where it reaches the cut.
function fitChart(host, r, rateName) {
  var w = Math.max(260, Math.floor(host.clientWidth || 600)), H = 230;
  var m = { l: 56, r: 16, t: 14, b: 36 }, pw = w - m.l - m.r, ph = H - m.t - m.b;
  var xsAll = r.points.map(function (p) { return p.x; }).concat([r.rate, r.ref]);
  var ysAll = r.points.map(function (p) { return p.y; }).concat([r.target, r.atRef]);
  var xlo = Math.min.apply(null, xsAll), xhi = Math.max.apply(null, xsAll), ylo = Math.min.apply(null, ysAll), yhi = Math.max.apply(null, ysAll);
  var xp = (xhi - xlo) * 0.06 || 1, yp = (yhi - ylo) * 0.12 || Math.abs(yhi) * 0.1 || 1;
  var xt = niceTicks(xlo - xp, xhi + xp, Math.max(3, Math.floor(pw / 70))), yt = niceTicks(ylo - yp, yhi + yp, 4);
  var x0 = Math.min(xt.ticks[0], xlo - xp), x1 = Math.max(xt.ticks[xt.ticks.length - 1], xhi + xp);
  var y0 = Math.min(yt.ticks[0], ylo - yp), y1 = Math.max(yt.ticks[yt.ticks.length - 1], yhi + yp);
  function X(x) { return m.l + (x - x0) / (x1 - x0) * pw; }
  function Y(y) { return m.t + (y1 - y) / (y1 - y0) * ph; }
  var ydp = decimalsOf(yt.step), xdp = decimalsOf(xt.step);
  var s = '<svg class="crs-fc-svg" width="' + w + '" height="' + H + '" viewBox="0 0 ' + w + ' ' + H + '" role="img" aria-label="' +
    esc('The rows as dots and the straight line through them. Braking comes to ' + r.cut + '% less at a step rate of ' + fmt(r.rate, 2) + '.') + '">';
  yt.ticks.forEach(function (v) {
    var y = Y(v).toFixed(1);
    s += '<line class="crs-fc-grid" x1="' + m.l + '" x2="' + (w - m.r) + '" y1="' + y + '" y2="' + y + '"/>' +
      '<text class="crs-fc-tick" x="' + (m.l - 6) + '" y="' + y + '" dy="0.32em" text-anchor="end">' + fmt(v, ydp) + '</text>';
  });
  xt.ticks.forEach(function (v) {
    s += '<text class="crs-fc-tick" x="' + X(v).toFixed(1) + '" y="' + (H - m.b + 14) + '" text-anchor="middle">' + fmt(v, xdp) + '</text>';
  });
  s += '<text class="crs-fc-tick" x="' + (m.l + pw / 2) + '" y="' + (H - 4) + '" text-anchor="middle">' + esc(rateName) + '</text>';
  var ty = Y(r.target).toFixed(1);
  s += '<line class="crs-fc-ref" x1="' + m.l + '" x2="' + (w - m.r) + '" y1="' + ty + '" y2="' + ty + '"/>' +
    '<text class="crs-fc-label" x="' + (m.l + 6) + '" y="' + ty + '" dy="1.3em" text-anchor="start">' + esc(r.cut + '% less: ' + fmt(r.target, sigDp(r.target))) + '</text>';
  var lx0 = x0, lx1 = x1;
  s += '<path class="crs-fc-line crs-fc-line--up" d="M' + X(lx0).toFixed(1) + ',' + Y(r.line.intercept + r.line.slope * lx0).toFixed(1) +
    'L' + X(lx1).toFixed(1) + ',' + Y(r.line.intercept + r.line.slope * lx1).toFixed(1) + '"/>';
  r.points.forEach(function (p) {
    s += '<circle class="crs-fc-dot crs-fc-dot--row" cx="' + X(p.x).toFixed(1) + '" cy="' + Y(p.y).toFixed(1) + '" r="4"><title>' + esc(fmt(p.x, 2) + ': ' + fmt(p.y, sigDp(p.y))) + '</title></circle>';
  });
  // The rate goes on the side of the dot the line isn't: above and right for a falling line.
  var cx = X(r.rate), right = cx < w - m.r - 60, up = r.line.slope < 0 ? right : !right;
  s += '<circle class="crs-fc-dot" cx="' + cx.toFixed(1) + '" cy="' + ty + '" r="5"/>' +
    '<text class="crs-fc-label" x="' + (cx + (right ? 8 : -8)).toFixed(1) + '" y="' + ty + '" dy="' + (up ? '-0.8em' : '1.4em') + '" text-anchor="' + (right ? 'start' : 'end') + '">' + esc(fmt(r.rate, 2)) + '</text>';
  host.innerHTML = s + '</svg>';
}

// ── CSV ───────────────────────────────────────────────────────────
function csvNum(v, dp) { return isFinite(v) ? Number(v).toFixed(dp) : ''; }
function download(name, text) {
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}

// ── the widget ────────────────────────────────────────────────────
function mount(host, ctx) {
  var ex = L.example(ctx.data);
  var id = 'crs-fc-' + (++seq), st = restore(ctx.saved), init = restoreSheet(ctx.saved, ex);
  if (init.cols) st.cols = init.cols;
  // Nothing saved, or a save with no points: the example, with its settings.
  if (init.fromExample || init.filled) useSettings(st, ex);
  // A save that's just had the example's formulas put in uses the example's
  // starting speed, the one those formulas use.
  else if (init.formulas && ex.settings.start) st.start = ex.settings.start;
  // A card with no rows always gets the study's rows back.
  if (ex) { useFits(st, ex); st.exSig = exSig(ex); }
  var M = null, sh = null, live = false, sig = '', tooBig = false;
  // Whether the example comes with its formulas (D2 on the Curve tab).
  var full = !!(ex && ex.tabs[TABS[0]] && ex.tabs[TABS[0]][1] && S.classify(ex.tabs[TABS[0]][1][3]).kind === 'formula');

  function seg(name, items, on) {
    return '<div class="esl-seg" role="group" aria-labelledby="' + id + '-' + name + '-l" data-seg="' + name + '">' + items.map(function (x) {
      return '<button type="button" data-v="' + x[0] + '" aria-pressed="' + (x[0] === on) + '">' + esc(x[1]) + '</button>';
    }).join('') + '</div>';
  }
  function answerField(a) {
    var fid = id + '-a-' + a.key;
    return '<div class="esl-field"><label class="esl-label" for="' + fid + '">' + esc(a.label) + ' <span class="esl-unit">' + esc(a.unit) + '</span></label>' +
      '<input class="esl-input esl-input--sm" id="' + fid + '" data-ans="' + a.key + '" inputmode="decimal" autocomplete="off" value="' + esc(st.ans[a.key] || '') + '" aria-describedby="' + fid + '-h">' +
      '<p class="esl-small crs-fc-ahint" id="' + fid + '-h">' + esc(a.what + cellHint(ex && ex.answers[a.key], TABS[0])) + '</p>' +
      '<p class="crs-fc-resline" data-res="' + a.key + '" aria-live="polite"></p></div>';
  }
  function fitCard(f) {
    var d = st.fits[f.id], fid = id + '-f' + f.id, by = d.by[d.col] || {};
    function inp(name, label, unit, value) {
      var answer = name === 'rate' || name === 'pct', hid = fid + '-' + name + '-h';
      return '<div class="esl-field"><label class="esl-label" for="' + fid + '-' + name + '">' + esc(label) + (unit ? ' <span class="esl-unit">' + esc(unit) + '</span>' : '') + '</label>' +
        '<input class="esl-input esl-input--sm" id="' + fid + '-' + name + '" data-f="' + name + '" inputmode="decimal" autocomplete="off" value="' + esc(value || '') + '"' + (answer ? ' aria-describedby="' + hid + '"' : '') + '>' +
        (answer ? '<p class="esl-small crs-fc-ahint" id="' + hid + '">' + esc(FIT_WHAT[name] + cellHint(ex && ex.answers[f.id + '.' + name], TABS[1])) + '</p>' +
          '<p class="crs-fc-resline" data-fres="' + name + '" aria-live="polite"></p>' : '') + '</div>';
    }
    return '<div class="crs-fc-fit" data-fit="' + f.id + '">' +
      '<h4 class="crs-fc-h4">' + esc(f.title) + '</h4><p class="esl-small crs-fc-hint">' + esc(f.hint) + '</p>' +
      '<div class="crs-fc-grid2">' +
        '<div class="esl-field"><label class="esl-label" for="' + fid + '-rows">Step rate and braking <span class="esl-unit">one row per line</span></label>' +
          '<textarea class="esl-textarea crs-fc-data" id="' + fid + '-rows" data-f="rows" rows="5" spellcheck="false" autocomplete="off">' + esc(d.rows) + '</textarea>' +
          '<p class="esl-small" data-f="status"></p></div>' +
        '<div class="crs-fc-stack">' +
          (f.rateCols ? '<div class="esl-field" data-f="colwrap" hidden><span class="esl-label" id="' + id + '-col' + f.id + '-l">Step rates the line uses</span>' +
            seg('col' + f.id, [[1, f.rateCols[0]], [2, f.rateCols[1]]].map(function (x) { return [String(x[0] - 1), x[1]]; }), String(d.col === 0 ? 0 : 1)) + '</div>' : '') +
          inp('ref', 'Start from the step rate', '', by.ref) +
          inp('cut', 'Cut braking by', '%', d.cut) +
        '</div>' +
      '</div>' +
      '<div class="crs-fc-grid2 crs-fc-fit-ans">' + inp('rate', 'Step rate with that much less braking', '', by.rate) + inp('pct', 'How much quicker that is', '%', by.pct) + '</div>' +
      '<div class="crs-actions"><button type="button" class="esl-btn esl-btn--sm" data-f="check">Check</button>' +
        '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-f="show" aria-expanded="false">Show the page’s numbers</button>' +
        '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-f="tosheet">Put these rows in the sheet</button>' +
        '<span class="esl-small" data-f="msg" role="status"></span></div>' +
      '<div data-f="reveal" hidden></div>' +
    '</div>';
  }

  function colField(key, label) {
    return '<div class="esl-field crs-fc-colf"><label class="esl-label" for="' + id + '-col-' + key + '">' + esc(label) + ' <span class="esl-unit">column</span></label>' +
      '<select class="esl-select esl-select--sm" id="' + id + '-col-' + key + '" data-col="' + key + '"></select></div>';
  }
  host.innerHTML =
    '<section class="crs-widget crs-fc" aria-labelledby="' + id + '-t">' +
      '<h2 class="crs-widget-title" id="' + id + '-t">Work it out here</h2>' +
      '<p class="crs-widget-sub">' + (full
        ? 'The sheet already has the real step, both studies’ tables and every formula, all worked out. How to use this, in the lesson above, goes through each formula and says why it’s what it is. Under the sheet, each answer box says what it’s asking for and which cell has it.'
        : ex ? 'The sheet already has the real step and both studies’ tables, so you can start on the sums straight away. How to use this, in the lesson above, takes you through every formula and says why it’s what it is.'
        : 'Paste your points into the sheet and do the sums there. How to use this, in the lesson above, takes you through every formula and says why it’s what it is.') +
        ' The tool can check your answers and show you its own numbers at any time.</p>' +

      '<h3 class="crs-fc-h">The sheet</h3>' +
      '<p class="esl-small crs-fc-hint">' + (full
        ? 'There’s a tab for each part. Curve has one real step in columns A to C and the formulas that work it out from column D on, and the settings under Part 1 match it. Step rate has both studies’ tables and their formulas. Click any cell to see its formula in the bar above the grid. Change one and everything that uses it follows. The graph under the sheet draws any column against another.'
        : ex ? 'There’s a tab for each part. Curve starts with one real step in columns A to C, and the settings under Part 1 match it. Step rate has both studies’ tables. Where the lesson has you type, the cells to fill have headings or labels already. The graph under the sheet draws any column against another.'
        : 'There’s a tab for each part. On Curve, put time, vertical force and forward-and-back force in columns A, B and C, under the headings in row 1, and start your own columns at D. If your points are somewhere else, say where under Part 1. The graph under the sheet draws any column against another.') + '</p>' +
      (ex && ex.credit ? '<p class="esl-small crs-fc-credit">' + esc(ex.credit.text) + ex.credit.links.map(function (l) {
        return ' <a class="esl-link" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label) + '</a>';
      }).join(' ·') + '</p>' : '') +
      (ex ? '<div class="crs-actions crs-fc-exrow"><button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="example">Put the example step back</button>' +
        '<span class="esl-small" data-part="exnote" role="status"></span></div>' : '') +
      guideBox(ex, 'Curve', full, full ? 'Each one is already in its cell. Where it says <strong>and in every row below</strong>, the same formula goes down the column to the step’s last row, with its row numbers moved, so each row uses its own numbers.'
        : 'Type each one in its cell on the Curve tab and press Enter. Where it says <strong>then Fill down</strong>, click that cell and press <strong>Fill down</strong> under the sheet: it copies the formula down to the step’s last row and moves the row numbers as it goes.') +
      '<div data-part="sheet"></div>' +

      '<h3 class="crs-fc-h crs-fc-sec">Part 1: your curve</h3>' +
      '<p class="esl-small crs-fc-hint">Where your points are on the Curve tab. The two curves can each have their own time column.</p>' +
      '<div class="crs-fc-set">' + colField('time', 'Time') + colField('vert', 'Vertical force') + colField('fore', 'Forward-and-back force') + colField('foreTime', 'Forward-and-back time') + '</div>' +
      '<p class="esl-small crs-fc-box" data-box="vert" aria-live="polite"></p><p class="esl-small crs-fc-box" data-box="fore" aria-live="polite"></p>' +
      '<div class="crs-fc-set">' +
        '<div class="esl-field"><span class="esl-label" id="' + id + '-time-l">Time is in</span>' + seg('time', [['ms', 'Milliseconds'], ['s', 'Seconds']], st.time) + '</div>' +
        '<div class="esl-field"><span class="esl-label" id="' + id + '-force-l">Force is in</span>' + seg('force', [['bw', 'Body weights'], ['n', 'Newtons']], st.force) + '</div>' +
        '<div class="esl-field crs-fc-num"><label class="esl-label" for="' + id + '-mass">Body mass <span class="esl-unit">kg</span></label>' +
          '<input class="esl-input esl-input--sm" id="' + id + '-mass" data-in="mass" inputmode="decimal" autocomplete="off" value="' + esc(st.mass) + '" aria-describedby="' + id + '-mass-h"></div>' +
        '<div class="esl-field crs-fc-num"><label class="esl-label" for="' + id + '-step">Step time <span class="esl-unit">ms, if you know it</span></label>' +
          '<input class="esl-input esl-input--sm" id="' + id + '-step" data-in="step" inputmode="decimal" autocomplete="off" value="' + esc(st.step) + '" aria-describedby="' + id + '-step-h"></div>' +
      '</div>' +
      '<p class="esl-small crs-fc-hint" id="' + id + '-mass-h">For a curve in newtons, use the runner’s own mass. For one in body weights, any mass works.</p>' +
      '<p class="esl-small crs-fc-hint" id="' + id + '-step-h">The step time is one contact and one flight: 60,000 ÷ steps per minute. The exact starting speed and the first check need it.</p>' +
      '<label class="crs-fc-check"><input type="checkbox" data-in="flip"' + (st.flip ? ' checked' : '') + '> Braking is drawn upward on this curve</label>' +
      '<div data-part="notes"></div>' +

      '<h3 class="crs-fc-h crs-fc-sec">Your answers</h3>' +
      '<p class="esl-small crs-fc-hint">' + (ex && Object.keys(ex.answers).length ? 'Under each box: what it’s asking for, and the cell on the Curve tab that has it. Type the number you see there, or the cell itself, like =L2, so the box follows the sheet. Leave a box empty to skip it.' : 'Point each box at the cell its answer is in on the Curve tab, like =L2, or type the number. Leave a box empty to skip it.') + '</p>' +
      '<div class="esl-field crs-fc-startf"><span class="esl-label" id="' + id + '-start-l">The starting speed you used</span>' + seg('start', [['simple', 'Simple'], ['exact', 'Exact']], st.start) +
        '<p class="esl-small" data-part="startnote"></p></div>' +
      '<div class="crs-fc-ans">' +
        '<fieldset><legend class="crs-fc-legend">Vertical</legend>' + ANSWERS.filter(function (a) { return a.group === 'v'; }).map(answerField).join('') + '</fieldset>' +
        '<fieldset><legend class="crs-fc-legend">Forward-and-back</legend>' + ANSWERS.filter(function (a) { return a.group === 'f'; }).map(answerField).join('') + '</fieldset>' +
      '</div>' +
      '<div class="crs-actions"><button type="button" class="esl-btn" data-act="check">Check my answers</button>' +
        '<span class="esl-small" data-part="checkmsg" role="status"></span></div>' +
      '<p class="esl-small crs-fc-hint">If a number doesn’t match the page’s, this says what most likely went wrong.</p>' +

      '<div class="crs-fc-sec">' +
        '<button type="button" class="esl-btn esl-btn--outline" data-act="show" aria-expanded="false" aria-controls="' + id + '-rev">Show the page’s numbers</button>' +
        '<div id="' + id + '-rev" data-part="reveal" hidden></div>' +
      '</div>' +

      '<h3 class="crs-fc-h crs-fc-sec">Part 2: what would 10% less braking take?</h3>' +
      '<p class="esl-small crs-fc-hint">For each study, the line through its rows and the step rate where braking comes to 10% less than at the rate you start from. ' + (ex && Object.keys(ex.answers).length ? 'The sheet’s Step rate tab works both out, and each answer box says which cell has its number: type the number, or the cell, like =C6.' : 'Work them out on the sheet’s Step rate tab, then point each answer at its cell there, like =C6.') + '</p>' +
      guideBox(ex, 'Step rate', full, full ? 'Each one is already in its cell.' : 'Type each one in its cell on the Step rate tab and press Enter.') +
      FITS.map(fitCard).join('') +

      '<h3 class="crs-fc-h crs-fc-sec">Part 3: your write-up</h3>' +
      '<p class="esl-small crs-fc-hint" id="' + id + '-notes-h">For each study, what else changed at that rate and what the answer doesn’t tell you. Then your page on whether cutting braking is worth anything. It saves with the rest of the tool.</p>' +
      '<div class="esl-field crs-fc-startf"><label class="esl-label" for="' + id + '-notes">Your write-up</label>' +
        '<textarea class="esl-textarea crs-fc-writeup" id="' + id + '-notes" data-notes rows="12" maxlength="' + NOTES_MAX + '" aria-describedby="' + id + '-notes-h">' + esc(st.notes) + '</textarea></div>' +

      '<div class="crs-actions crs-fc-foot"><span class="esl-small crs-fc-res--bad" data-part="big" hidden>The sheet is too big to save, so the version saved last is kept. Clear some rows and it’ll save again.</span>' +
        '<span class="esl-small" data-part="status" role="status">' + (ctx.saved ? 'Saved' : 'Not saved yet') + '</span></div>' +
    '</section>';

  function q(sel) { return host.querySelector(sel); }
  function part(name) { return q('[data-part="' + name + '"]'); }
  function alive() { return document.body.contains(host) && !!part('reveal'); }
  // What's saved: the settings and answers, and the sheet with each tab's
  // cells as one string. A sheet too big for the progress document is left
  // as it was last saved, and the page says so.
  function snapshot() {
    var out = JSON.parse(JSON.stringify(st));
    if (!sh) return out;
    var ss = sh.state(), size = 0;
    var tabs = ss.tabs.map(function (t) { var cells = JSON.stringify(t.cells); size += cells.length; return { name: t.name, cells: cells }; });
    tooBig = size > SHEET_MAX;
    if (!tooBig) out.sheet = { tabs: tabs, active: ss.active, graphs: TABS.map(function (n) { return ss.graphs[n] || null; }) };
    setTimeout(bigNote, 0);
    return out;
  }
  function bigNote() {
    var el = part('big');
    if (el) el.hidden = !tooBig;
  }
  function changed() { ctx.save(snapshot, part('status'), false); }
  // An answer as typed, or, typed as =D48, the number in that cell (on tab).
  function resolveAnswer(text, tab) {
    var s = String(text == null ? '' : text).trim();
    if (s.charAt(0) !== '=' || !sh) return { text: s };
    var v = sh.evalIn(tab, s);
    if (v === null) return { bad: 'That cell is empty.', formula: true };
    if (S.isErr(v)) return { bad: 'That gives ' + v.error + ': ' + S.explain(v, tab, TABS).replace(/^./, function (c) { return c.toLowerCase(); }), formula: true };
    if (typeof v !== 'number') return { bad: 'That cell holds text, not a number.', formula: true };
    return { text: String(v), value: v, formula: true };
  }
  function previewHtml(y) {
    if (!y.formula) return '';
    if (y.bad) return '<span class="crs-fc-res crs-fc-res--bad">' + esc(y.bad) + '</span>';
    return '<span class="crs-fc-eq">= ' + esc(fmt(y.value, Math.min(6, sigDp(y.value, 4)))) + '</span>';
  }

  // ── Part 1 ──
  // "row 4", "rows 4 and 9", "rows 4, 9 and 12", "rows 4, 9, 12 and 3 more"
  function rowList(rs) {
    var n = rs.map(function (r) { return r + 1; });
    if (n.length === 1) return 'row ' + n[0];
    if (n.length <= 3) return 'rows ' + n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
    return 'rows ' + n.slice(0, 3).join(', ') + ' and ' + (n.length - 3) + ' more';
  }
  function boxText(name, p, unit, tc, fc) {
    var head = '<strong>' + esc(name) + ':</strong> ';
    if (!fc) return head + 'not in the sheet. Choose its column above to check it.';
    if (!p.rows.length) return head + esc('no rows with a number in both ' + tc + ' and ' + fc + ' yet.');
    var ts = p.rows.map(function (r) { return r[0]; });
    var s = plural(p.rows.length, 'point') + ' from ' + tc + ' and ' + fc + ', ' + fmt(Math.min.apply(null, ts), unit === 's' ? 3 : 0) + ' to ' + fmt(Math.max.apply(null, ts), unit === 's' ? 3 : 0) + ' ' + (unit === 's' ? 's' : 'ms');
    if (p.skipped.length) s += '. ' + rowList(p.skipped).replace(/^./, function (c) { return c.toUpperCase(); }) + (p.skipped.length === 1 ? ' is' : ' are') + ' left out: one of the two cells isn’t a number';
    return head + esc(s + '.');
  }
  function colOptions(sel, blank) {
    var hs = sh ? sh.headers(0) : [], h = blank ? '<option value=""' + (sel === '' ? ' selected' : '') + '>Not in the sheet</option>' : '';
    for (var c = 0; c < S.MAX_COLS; c++) {
      var L2 = S.colName(c);
      h += '<option value="' + L2 + '"' + (L2 === sel ? ' selected' : '') + '>' + esc(L2 + (hs[c] ? ' · ' + hs[c] : '')) + '</option>';
    }
    return h;
  }
  var colSig = null;
  function drawCols() {
    var s2 = sh ? sh.headers(0).join('\u0001') : '';
    if (s2 === colSig) return;
    if (host.querySelector('[data-col]:focus')) return;
    colSig = s2;
    ['time', 'vert', 'fore', 'foreTime'].forEach(function (k) { q('[data-col="' + k + '"]').innerHTML = colOptions(st.cols[k], k === 'fore'); });
  }
  function drawInputs() {
    drawCols();
    q('[data-box="vert"]').innerHTML = boxText('Vertical', M.pv, st.time, st.cols.time, st.cols.vert);
    q('[data-box="fore"]').innerHTML = boxText('Forward-and-back', M.pf, st.time, st.cols.foreTime, st.cols.fore);
    var notes = M.notes.slice();
    if ((M.pv.rows.length || M.fRows.length) && !(M.mass > 0)) notes.unshift('Enter a body mass to work out the speeds.');
    part('notes').innerHTML = notes.length ? '<div class="esl-callout esl-callout--warn crs-fc-notes" role="status"><ul class="crs-fc-ul">' +
      notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></div>' : '';
    var exactOk = ready(M.vert) && M.vert.starts.exact !== null;
    var exBtn = q('[data-seg="start"] [data-v="exact"]');
    exBtn.disabled = !exactOk && st.start !== 'exact';
    part('startnote').textContent = st.start === 'exact' && ready(M.vert) && M.vert.starts.exact === null
      ? 'The exact starting speed needs a step time longer than the contact. Until then the page checks against the simple one.'
      : st.start === 'simple' && !exactOk ? 'The exact choice needs the step time.' : '';
    var can = ready(M.vert) || ready(M.fore);
    q('[data-act="show"]').disabled = !can && !st.shown;
  }
  function drawResults() {
    var n = 0, hit = 0, any = ready(M.vert) || ready(M.fore);
    ANSWERS.forEach(function (a) {
      var el = q('[data-res="' + a.key + '"]'), y = resolveAnswer(st.ans[a.key], 0), pre = previewHtml(y);
      if (!st.checked) { el.innerHTML = pre; return; }
      var pa = pageAnswer(a.key, M), r = check(a.kind, y, pa);
      if (r.status === 'match' || r.status === 'off') { n++; if (r.status === 'match') hit++; }
      el.innerHTML = !pa && String(st.ans[a.key] || '').trim() ? (y.bad ? pre : (y.formula ? pre + ' ' : '') + '<span class="crs-fc-res crs-fc-res--bad">' + esc(a.group === 'v' ? 'The page needs the vertical points and a body mass for this one.' : 'The page needs the forward-and-back points and a body mass for this one.') + '</span>')
        : y.bad ? pre : (y.formula ? pre + ' ' : '') + resultHtml(r);
    });
    part('checkmsg').textContent = !st.checked ? '' : !any ? 'Paste your points and enter a body mass, then check.'
      : n ? hit + ' of ' + n + ' match.' : 'Type at least one answer, then check.';
  }

  function summaryRow(label, unit, page, dp, key, plus) {
    var yours = '';
    if (key && String(st.ans[key] || '').trim()) {
      var y = resolveAnswer(st.ans[key], 0), r = check(ANSWERS.filter(function (a) { return a.key === key; })[0].kind, y, pageAnswer(key, M));
      yours = esc(y.formula && !y.bad ? fmt(y.value, Math.min(6, sigDp(y.value, 4))) : st.ans[key]) + ' ' + (r.status === 'match' ? '<span class="crs-fc-res--ok" aria-label="matches">&#10003;</span>' : r.status === 'off' ? '<span class="crs-fc-res--off" aria-label="doesn’t match">&#10007;</span>' : '');
    }
    return '<tr><th scope="row">' + esc(label) + ' <span class="esl-unit">' + esc(unit) + '</span></th><td class="num">' + fmt(page, dp, plus) + '</td><td class="num">' + yours + '</td></tr>';
  }
  function drawReveal() {
    var box = part('reveal'), btn = q('[data-act="show"]');
    btn.setAttribute('aria-expanded', st.shown ? 'true' : 'false');
    btn.textContent = st.shown ? 'Hide the page’s numbers' : 'Show the page’s numbers';
    box.hidden = !st.shown;
    if (!st.shown) { box.innerHTML = ''; return; }
    var v = ready(M.vert) ? M.vert : null, f = ready(M.fore) ? M.fore : null;
    if (!v && !f) {
      var why = (M.vert && M.vert.message) || (M.fore && M.fore.message) || 'Paste your points first.';
      box.innerHTML = '<p class="esl-small">' + esc(why) + '</p>';
      return;
    }
    var html = '', rows = '';
    if (v) {
      var p = v.path, other = v.start === 'exact' ? 'simple' : 'exact';
      rows += '<tr class="crs-fc-trh"><th scope="rowgroup" colspan="3">Vertical</th></tr>' +
        summaryRow('Contact time', 'ms', v.contact * 1000, 0) +
        summaryRow('Change in vertical speed', 'm/s', v.change, 3, 'dvz', true) +
        summaryRow('Starting speed, ' + v.start + ' (used)', 'm/s', p.v0, 3, 'v0') +
        (v.paths[other] ? summaryRow('Starting speed, ' + other, 'm/s', v.paths[other].v0, 3) : '') +
        summaryRow('Take-off speed', 'm/s', p.takeoff, 3, null, true) +
        summaryRow('How far the body sank', 'cm', p.sink * 100, 2, 'sink') +
        summaryRow('Lowest point, at', 'ms', p.lowAt * 1000, 0) +
        summaryRow('Height at take-off', 'cm', p.end * 100, 2, null, true) +
        summaryRow('Vertical impulse', 'N·s', v.impulse, 1, 'jz') +
        (v.rule1 ? summaryRow('Body weight × step time', 'N·s', v.rule1.want, 1) + summaryRow('Flight time', 'ms', v.flight * 1000, 0) : '');
    }
    if (f) {
      rows += '<tr class="crs-fc-trh"><th scope="rowgroup" colspan="3">Forward-and-back</th></tr>' +
        summaryRow('Braking', 'm/s', f.braking, 3, 'brake') +
        summaryRow('Push-off', 'm/s', f.pushOff, 3, 'push') +
        summaryRow('Push-off minus braking', 'm/s', f.diff, 3, 'net', true);
    }
    html += '<div class="esl-table-wrap crs-fc-tw"><table class="esl-table"><thead><tr><th scope="col">What</th><th scope="col" class="num">The page</th><th scope="col" class="num">Yours</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    if (f && Math.abs(f.bySlice.braking - f.braking) >= 0.0005) {
      html += '<p class="esl-small crs-fc-hint">The page splits the slice where the force crosses zero. Giving each slice whole to braking or push-off by its sign gives ' +
        fmt(f.bySlice.braking, 3) + ' and ' + fmt(f.bySlice.pushOff, 3) + ' m/s, and that counts as a match too. The difference is the same either way.</p>';
    }

    // the two checks
    html += '<h4 class="crs-fc-h4 crs-fc-sub">The two steady-running checks</h4>';
    if (v) {
      if (v.rule1) {
        var r1 = v.rule1, pct = Math.abs(r1.diff * 100);
        html += '<div class="esl-callout ' + (r1.ok ? 'esl-callout--good' : 'esl-callout--warn') + ' crs-fc-rule"><p class="esl-callout-title">' + (r1.ok ? '&#10003; ' : '&#9888; ') + 'Rule 1: on average, the ground holds up body weight</p>' +
          'The vertical impulse comes to ' + fmt(r1.impulse, 1) + ' N·s, and body weight × step time is ' + fmt(r1.want, 1) + ' N·s. ' +
          (pct < 0.05 ? 'They’re the same.' : 'The impulse is ' + fmt(pct, 1) + '% ' + (r1.diff > 0 ? 'higher' : 'lower') + (r1.ok ? ', so they agree to within 3%.' :
            ', more than 3%, so something’s off. That doesn’t mean you got it wrong: finding out why is the exercise.')) +
          ' Put another way, the vertical speed changes by ' + fmt(v.change, 3) + ' m/s across contact, and a steady step with ' + fmt(v.flight * 1000, 0) + ' ms of flight needs 9.81 × ' + fmt(v.flight, 4) + ' = ' + fmt(r1.dvWant, 3) + ' m/s.</div>';
      } else {
        html += '<div class="esl-callout crs-fc-rule"><p class="esl-callout-title">Rule 1: on average, the ground holds up body weight</p>Add the step time above to run this check.</div>';
      }
    }
    if (f) {
      html += '<div class="esl-callout ' + (f.rule2.ok ? 'esl-callout--good' : 'esl-callout--warn') + ' crs-fc-rule"><p class="esl-callout-title">' + (f.rule2.ok ? '&#10003; ' : '&#9888; ') + 'Rule 2: braking and push-off match</p>' +
        'Push-off minus braking comes to ' + fmt(f.diff, 3, true) + ' m/s. ' +
        (f.rule2.ok ? 'That’s within a few hundredths (0.03 m/s), so they match.' : 'That’s more than a few hundredths (0.03 m/s), so they don’t match. Finding out why is the exercise.') + '</div>';
    }

    // the first slice, step by step
    html += '<h4 class="crs-fc-h4 crs-fc-sub">The first slice, step by step</h4>';
    if (v) {
      var dt = v.t[1] - v.t[0], vp = v.path;
      html += '<ol class="crs-fc-steps">' +
        '<li><strong>Acceleration</strong> = (force ' + MINUS + ' body weight) ÷ mass. Body weight is ' + fmt(M.mass, 1) + ' × 9.81 = ' + fmt(v.weight, 1) + ' N. At ' + fmt(v.t[0] * 1000, 1) + ' ms: (' + fmt(v.f[0], 1) + ' ' + MINUS + ' ' + fmt(v.weight, 1) + ') ÷ ' + fmt(M.mass, 1) + ' = ' + fmt(v.acc[0], 3) + ' m/s². At ' + fmt(v.t[1] * 1000, 1) + ' ms: ' + fmt(v.acc[1], 3) + ' m/s².</li>' +
        '<li><strong>Speed change</strong> = average acceleration × time gap: (' + fmt(v.acc[0], 3) + ' ' + term(v.acc[1], 3) + ') ÷ 2 × ' + fmt(dt, 4) + ' s = ' + fmt(v.dv[1], 4) + ' m/s. Each row adds its own slice to the total before it.</li>' +
        '<li><strong>Speed</strong> = starting speed + speed change so far: ' + fmt(vp.v0, 3) + ' ' + term(v.dv[1], 4) + ' = ' + fmt(vp.v[1], 4) + ' m/s.</li>' +
        '<li><strong>Height</strong> = average speed × time gap, added up the same way: (' + fmt(vp.v[0], 4) + ' ' + term(vp.v[1], 4) + ') ÷ 2 × ' + fmt(dt, 4) + ' s = ' + fmt(vp.h[1] * 100, 3) + ' cm.</li>' +
      '</ol>';
    }
    if (f) {
      var fdt = f.t[1] - f.t[0];
      html += '<p class="esl-small">Forward-and-back: acceleration = force ÷ mass, so (' + fmt(f.acc[0], 3) + ' ' + term(f.acc[1], 3) + ') ÷ 2 × ' + fmt(fdt, 4) + ' s = ' + fmt(f.dv[1], 4) + ' m/s for the first slice.</p>';
    }

    // charts and columns
    html += '<h4 class="crs-fc-h4 crs-fc-sub">The charts</h4>';
    if (v) html += '<p class="esl-small crs-fc-hint">Move along a chart, or use the arrow keys on it, to read every chart at one moment.</p><div data-chart="vert"></div>';
    if (f) html += '<div data-chart="fore" class="crs-fc-chart2"></div>';
    html += '<h4 class="crs-fc-h4 crs-fc-sub">Every column</h4>';
    if (v) {
      html += '<p class="esl-small">Vertical, with the ' + v.start + ' starting speed.</p><div class="esl-table-wrap crs-fc-scroll"><table class="esl-table crs-fc-cols"><thead><tr>' +
        ['Time (ms)', 'Force (N)', 'Force ' + MINUS + ' weight (N)', 'Acceleration (m/s²)', 'Speed change so far (m/s)', 'Speed (m/s)', 'Height (cm)'].map(function (h) { return '<th scope="col" class="num">' + esc(h) + '</th>'; }).join('') +
        '</tr></thead><tbody>' + v.t.map(function (t, k) {
          return '<tr><td class="num">' + fmt(t * 1000, 1) + '</td><td class="num">' + fmt(v.f[k], 1) + '</td><td class="num">' + fmt(v.net[k], 1) + '</td><td class="num">' + fmt(v.acc[k], 3) +
            '</td><td class="num">' + fmt(v.dv[k], 4) + '</td><td class="num">' + fmt(vp.v[k], 4) + '</td><td class="num">' + fmt(vp.h[k] * 100, 3) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (f) {
      html += '<p class="esl-small">Forward-and-back' + (st.flip ? ', flipped so braking is negative' : '') + '.</p><div class="esl-table-wrap crs-fc-scroll"><table class="esl-table crs-fc-cols"><thead><tr>' +
        ['Time (ms)', 'Force (N)', 'Acceleration (m/s²)', 'Speed change so far (m/s)'].map(function (h) { return '<th scope="col" class="num">' + esc(h) + '</th>'; }).join('') +
        '</tr></thead><tbody>' + f.t.map(function (t, k) {
          return '<tr><td class="num">' + fmt(t * 1000, 1) + '</td><td class="num">' + fmt(f.f[k], 1) + '</td><td class="num">' + fmt(f.acc[k], 3) + '</td><td class="num">' + fmt(f.dv[k], 4) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '<div class="crs-actions">' + (v ? '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="csv-v">Download the vertical columns (CSV)</button>' : '') +
      (f ? '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="csv-f">Download the forward-and-back columns (CSV)</button>' : '') + '</div>';
    box.innerHTML = html;
    drawCharts();
  }
  function drawCharts() {
    if (!st.shown || !M) return;
    var v = ready(M.vert) ? M.vert : null, f = ready(M.fore) ? M.fore : null;
    var vh = q('[data-chart="vert"]'), fh = q('[data-chart="fore"]');
    if (v && vh) {
      var p = v.path, ms = v.t.map(function (t) { return t * 1000; });
      var netBW = v.net.map(function (x) { return x / v.weight; }), cm = p.h.map(function (x) { return x * 100; });
      var low = 0; cm.forEach(function (x, k) { if (x < cm[low]) low = k; });
      plotStack(vh, ms, [
        { id: id + '-c1', h: 150, ys: netBW, title: '1. Force minus body weight (body weights)', polarity: true, tone: 'up' },
        { id: id + '-c2', h: 150, ys: p.v, title: '2. Add it up: vertical speed (m/s)', marks: [
          { i: 0, label: 'lands at ' + fmt(p.v0, 2) },
          { i: p.v.length - 1, label: 'leaves at ' + fmt(p.takeoff, 2, true) }] },
        { id: id + '-c3', h: 170, ys: cm, title: '3. Add that up: height (cm)', marks: [
          { i: low, label: 'lowest: ' + fmt(-cm[low], 2) + ' cm down', place: 'below' }] }
      ], function (k) {
        return [
          { tone: netBW[k] >= 0 ? 'up' : 'down', value: fmt(netBW[k], 2, true), unit: 'BW', label: 'force minus weight' },
          { tone: 'up', value: fmt(p.v[k], 3), unit: 'm/s', label: 'vertical speed' },
          { tone: 'up', value: fmt(cm[k], 2), unit: 'cm', label: 'height' }];
      }, 'Three charts of one contact, ' + fmt(v.contact * 1000, 0) + ' ms. Force minus body weight. Vertical speed, from ' + fmt(p.v0, 2) + ' m/s at landing to ' + fmt(p.takeoff, 2, true) +
        ' at take-off. Height, sinking ' + fmt(p.sink * 100, 2) + ' cm at ' + fmt(p.lowAt * 1000, 0) + ' ms and ending ' + fmt(p.end * 100, 2) + ' cm from where it started. Every value is in the columns below.');
    }
    if (f && fh) {
      var W = M.mass * L.G, fms = f.t.map(function (t) { return t * 1000; }), fBW = f.f.map(function (x) { return x / W; }), dv = f.dv;
      var lo = 0, hi = 0; fBW.forEach(function (x, k) { if (x < fBW[lo]) lo = k; if (x > fBW[hi]) hi = k; });
      var labels = [];
      if (fBW[lo] < 0) labels.push({ x: fms[lo], y: fBW[lo] / 2, dy: '0.35em', text: 'braking ' + fmt(f.braking, 3) + ' m/s' });
      if (fBW[hi] > 0) labels.push({ x: fms[hi], y: fBW[hi] / 2, dy: '0.35em', text: 'push-off ' + fmt(f.pushOff, 3) + ' m/s' });
      plotStack(fh, fms, [{ id: id + '-c4', h: 190, ys: fBW, title: '4. Forward-and-back force (body weights)', polarity: true, tone: 'brake', labels: labels }], function (k) {
        return [
          { tone: fBW[k] >= 0 ? 'up' : 'brake', value: fmt(fBW[k], 3, true), unit: 'BW', label: fBW[k] >= 0 ? 'pushing off' : 'braking' },
          { tone: 'up', value: fmt(dv[k], 3, true), unit: 'm/s', label: 'speed change so far' }];
      }, 'Forward-and-back force through contact: braking ' + fmt(f.braking, 3) + ' m/s, push-off ' + fmt(f.pushOff, 3) + ' m/s, a difference of ' + fmt(f.diff, 3, true) + ' m/s. Every value is in the columns below.');
    }
    FITS.forEach(function (fc) { drawFitChart(fc); });
  }
  function csv(which) {
    var v = M.vert, f = M.fore, lines;
    if (which === 'v' && ready(v)) {
      lines = ['time_ms,force_N,force_minus_weight_N,acceleration_m_s2,speed_change_m_s,speed_m_s,height_cm'].concat(v.t.map(function (t, k) {
        return [csvNum(t * 1000, 3), csvNum(v.f[k], 3), csvNum(v.net[k], 3), csvNum(v.acc[k], 5), csvNum(v.dv[k], 6), csvNum(v.path.v[k], 6), csvNum(v.path.h[k] * 100, 5)].join(',');
      }));
      download('lesson-10-vertical.csv', lines.join('\n') + '\n');
    } else if (which === 'f' && ready(f)) {
      lines = ['time_ms,force_N,acceleration_m_s2,speed_change_m_s'].concat(f.t.map(function (t, k) {
        return [csvNum(t * 1000, 3), csvNum(f.f[k], 3), csvNum(f.acc[k], 5), csvNum(f.dv[k], 6)].join(',');
      }));
      download('lesson-10-forward-and-back.csv', lines.join('\n') + '\n');
    }
  }

  // ── Part 2 ──
  function fitEl(fid, name) { return q('[data-fit="' + fid + '"] [data-f="' + name + '"]'); }
  function fitModel(fc) {
    var d = st.fits[fc.id], p = L.parseRows(d.rows), three = !!fc.rateCols && p.rows.some(function (r) { return r.length >= 3; });
    var col = three ? d.col : 0;
    var rows = p.rows.map(function (r) { return three && r.length >= 3 ? [r[col], r[r.length - 1]] : [r[0], r[r.length - 1]]; });
    var by = d.by[d.col] || {};
    var res = L.cutRate(rows, readNum(by.ref), readNum(d.cut));
    return { p: p, three: three, rows: rows, by: by, res: res };
  }
  function fitChecks(F, d, fc) {
    var r = F.res;
    if (!r.ok) return null;
    var alt = [];
    if (F.three) {
      var oc = d.col === 0 ? 1 : 0, ob = d.by[oc] || {};
      var orows = L.parseRows(d.rows).rows.filter(function (x) { return x.length >= 3; }).map(function (x) { return [x[oc], x[x.length - 1]]; });
      var o = L.cutRate(orows, readNum(ob.ref) > 0 ? readNum(ob.ref) : r.ref, readNum(d.cut));
      if (o.ok) alt = [{ rate: o.rate, pct: o.quicker, note: 'That’s the answer with the other step rates (' + fc.rateCols[oc].toLowerCase() + '). The line here uses the ' + fc.rateCols[d.col].toLowerCase() + ' ones.' }];
    }
    var tableAlt = r.fromTable ? 'That’s ' + d.cut + '% below the table’s own braking at the starting rate. The lesson asks for ' + d.cut + '% below the line’s value there.' : null;
    var yr = resolveAnswer(F.by.rate, 1), yp = resolveAnswer(F.by.pct, 1);
    return {
      rate: yr.bad ? { status: 'bad', note: yr.bad } : L.compare('rate', yr.text, r.rate, alt.map(function (a) { return { value: a.rate, note: a.note }; })
        .concat(tableAlt ? [{ value: r.fromTable.rate, note: tableAlt }] : [])),
      pct: yp.bad ? { status: 'bad', note: yp.bad } : L.compare('pct', yp.text, r.quicker, alt.map(function (a) { return { value: a.pct, note: a.note }; })
        .concat(tableAlt ? [{ value: r.fromTable.quicker, note: tableAlt }] : [])
        .concat([{ value: r.rate - r.ref, note: 'That’s the change in step rate, not a percentage of the rate you started from.' }]))
    };
  }
  function drawFit(fc) {
    var d = st.fits[fc.id], F = fitModel(fc), r = F.res;
    var status = F.p.error ? F.p.error : F.p.rows.length ? plural(F.p.rows.length, 'row') + (F.p.skipped ? ' (' + plural(F.p.skipped, 'line') + ' of text left out)' : '') + '.' : '';
    fitEl(fc.id, 'status').textContent = status;
    var wrap = fitEl(fc.id, 'colwrap');
    if (wrap) wrap.hidden = !F.three;
    var c = d.checked ? fitChecks(F, d, fc) : null;
    ['rate', 'pct'].forEach(function (k) {
      var y = resolveAnswer(F.by[k], 1), pre = previewHtml(y);
      q('[data-fit="' + fc.id + '"] [data-fres="' + k + '"]').innerHTML = c && !y.bad ? (pre ? pre + ' ' : '') + resultHtml(c[k]) : pre;
    });
    fitEl(fc.id, 'tosheet').disabled = !F.p.rows.length;
    var msg = '';
    if (d.checked && !r.ok) msg = r.message;
    else if (c) { var n = ['rate', 'pct'].filter(function (k) { return c[k].status === 'match' || c[k].status === 'off'; }).length; msg = n ? '' : 'Type your answers, then check.'; }
    fitEl(fc.id, 'msg').textContent = msg;
    var btn = fitEl(fc.id, 'show'), box = fitEl(fc.id, 'reveal');
    btn.setAttribute('aria-expanded', d.shown ? 'true' : 'false');
    btn.textContent = d.shown ? 'Hide the page’s numbers' : 'Show the page’s numbers';
    btn.disabled = !r.ok && !d.shown;
    box.hidden = !d.shown;
    if (!d.shown) { box.innerHTML = ''; return; }
    if (!r.ok) { box.innerHTML = '<p class="esl-small">' + esc(r.message) + '</p>'; return; }
    var bdp = sigDp(r.atRef), idp = sigDp(r.line.intercept), sdp = sigDp(r.line.slope);
    function row(label, val) { return '<tr><th scope="row">' + esc(label) + '</th><td class="num">' + val + '</td></tr>'; }
    box.innerHTML = '<div class="esl-table-wrap crs-fc-tw"><table class="esl-table"><tbody>' +
      row('The line: braking = intercept + slope × rate', fmt(r.line.intercept, idp) + ' ' + term(r.line.slope, sdp) + ' × rate') +
      row('Braking on the line at ' + short(r.ref, 2), fmt(r.atRef, bdp)) +
      row(r.cut + '% less than that', fmt(r.target, bdp)) +
      row('Step rate where the line gets there', fmt(r.rate, 2)) +
      row('How much quicker than ' + short(r.ref, 2), fmt(r.quicker, 2, true) + '%') +
      '</tbody></table></div>' +
      '<p class="esl-small crs-fc-hint">Step rate = (' + fmt(r.target, bdp) + ' ' + MINUS + ' ' + fmt(r.line.intercept, idp) + ') ÷ ' + (r.line.slope < 0 ? '(' + fmt(r.line.slope, sdp) + ')' : fmt(r.line.slope, sdp)) + ' = ' + fmt(r.rate, 2) +
      ', and ' + fmt(r.rate, 2) + ' ÷ ' + short(r.ref, 2) + ' ' + MINUS + ' 1 = ' + fmt(r.quicker, 2, true) + '%.' +
      (r.points.length === 2 ? ' With two rows, the line goes through both, so this is reading between them.' : '') + '</p>' +
      '<div data-fchart></div>';
    drawFitChart(fc);
  }
  function drawFitChart(fc) {
    var d = st.fits[fc.id];
    if (!d.shown) return;
    var el = q('[data-fit="' + fc.id + '"] [data-fchart]'), F = fitModel(fc);
    if (el && F.res.ok) fitChart(el, F.res, F.three && fc.rateCols ? 'Step rate, ' + fc.rateCols[d.col].toLowerCase() : 'Step rate');
  }

  // ── Part 2 rows into the sheet ──
  function toSheet(fc) {
    var F = fitModel(fc);
    if (!F.p.rows.length || !sh) return;
    var head = F.three ? ['Asked for', 'Measured', 'Braking'] : ['Step rate', 'Braking'];
    var rows = [[fc.title], head].concat(F.p.rows.map(function (r) {
      return F.three ? [String(r[0]), String(r[1]), String(r[r.length - 1])] : [String(r[0]), String(r[r.length - 1])];
    }));
    var c = sh.firstEmptyCols(1, head.length + 1);
    if (c > 0) c += 1;
    if (c < 0 || c + head.length > S.MAX_COLS) { fitEl(fc.id, 'msg').textContent = 'There’s no room left on the Step rate tab. Clear some columns first.'; return; }
    sh.setBlock(1, 0, c, rows);
    fitEl(fc.id, 'msg').textContent = 'They’re on the Step rate tab, in ' + S.addr(0, c) + ':' + S.addr(rows.length - 1, c + head.length - 1) + '.';
  }

  // ── wiring ──
  // What the checks depend on: the points and the answers' values. A change
  // anywhere else in the sheet leaves a check standing.
  function signature() {
    return JSON.stringify([M.pv.rows, M.pf.rows, ANSWERS.map(function (a) { return resolveAnswer(st.ans[a.key], 0); })]);
  }
  var fitSig = {};
  function fitSignature(fc) { var d = st.fits[fc.id], by = d.by[d.col] || {}; return JSON.stringify([resolveAnswer(by.rate, 1), resolveAnswer(by.pct, 1)]); }
  function recompute() { M = compute(st, sh ? sh.result() : null); sig = signature(); drawInputs(); drawResults(); drawReveal(); }
  function sheetChanged() {
    var before = sig;
    M = compute(st, sh.result());
    sig = signature();
    drawInputs();
    if (sig !== before && st.checked) staleResults(); else drawResults();
    if (sig !== before && st.shown) drawReveal();
    FITS.forEach(function (fc) {
      var s2 = fitSignature(fc);
      if (s2 !== fitSig[fc.id] && st.fits[fc.id].checked) st.fits[fc.id].checked = false;
      fitSig[fc.id] = s2;
      drawFit(fc);
    });
  }
  // The example's step back in its columns of the Curve tab, and its headings
  // and labels further right (one change, so Undo takes it back), with the
  // settings and columns that go with it. The learner's own formulas, the
  // Step rate tab, Part 2, the answers and the write-up stay as they are.
  function putExample() {
    var tabsEx = exampleTabs(ex);
    if (!tabsEx || !ex.tabs[TABS[0]]) return;
    live = false;
    sh.showTab(0);
    var n = sh.putCells(0, L.putBack(sh.state().tabs[0].cells, tabsEx[0].cells, L.dataWidth(ex)));
    live = true;
    useSettings(st, ex);
    q('[data-in="mass"]').value = st.mass;
    q('[data-in="step"]').value = st.step;
    q('[data-in="flip"]').checked = st.flip;
    ['time', 'force', 'start'].forEach(function (name) {
      q('[data-seg="' + name + '"]').querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x.getAttribute('data-v') === st[name] ? 'true' : 'false'); });
    });
    colSig = '';
    if (st.checked) staleResults();
    recompute();
    if (st.shown) drawReveal();
    changed();
    part('exnote').textContent = n ? 'The example step is back on the Curve tab, with its settings, formulas, headings and labels. Anything you added in other cells is as it was. The sheet’s Undo takes it back.' : 'The Curve tab already has the example step.';
  }
  function staleResults() {
    if (!st.checked) return;
    st.checked = false;
    drawResults();
    part('checkmsg').textContent = 'Changed since you checked. Check again.';
  }
  host.addEventListener('input', function (e) {
    var t = e.target;
    if (t.hasAttribute('data-notes')) { st.notes = t.value.slice(0, NOTES_MAX); changed(); return; }
    var inKey = t.getAttribute('data-in'), ansKey = t.getAttribute('data-ans'), fKey = t.getAttribute('data-f'), colKey = t.getAttribute('data-col');
    if (inKey || colKey) {
      if (colKey) st.cols[colKey] = t.value;
      else st[inKey] = inKey === 'flip' ? !!t.checked : t.value;
      M = compute(st, sh.result()); sig = signature(); drawInputs();
      if (st.checked) staleResults();
      drawReveal();
    } else if (ansKey) {
      st.ans[ansKey] = t.value;
      sig = signature();
      if (st.checked) staleResults(); else drawResults();
      if (st.shown) drawReveal();
    } else if (fKey) {
      var card = t.closest('[data-fit]'), fid = card.getAttribute('data-fit'), d = st.fits[fid];
      if (fKey === 'rows' || fKey === 'cut') d[fKey] = t.value;
      else { d.by[d.col] = d.by[d.col] || { ref: '', rate: '', pct: '' }; d.by[d.col][fKey] = t.value; }
      if (d.checked) d.checked = false;
      var fc0 = FITS.filter(function (f) { return f.id === fid; })[0];
      fitSig[fid] = fitSignature(fc0);
      drawFit(fc0);
    } else return;
    changed();
  });
  host.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b || !host.contains(b)) return;
    var segEl = b.closest('[data-seg]');
    if (segEl) {
      var name = segEl.getAttribute('data-seg'), val = b.getAttribute('data-v');
      segEl.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      if (name.indexOf('col') === 0) {
        var fid = name.slice(3), d = st.fits[fid];
        d.col = Number(val); d.checked = false;
        var by = d.by[d.col] || {};
        ['ref', 'rate', 'pct'].forEach(function (k) { fitEl(fid, k).value = by[k] || ''; });
        drawFit(FITS.filter(function (f) { return f.id === fid; })[0]);
      } else {
        st[name] = val;
        recompute();
        if (st.checked) staleResults();
      }
      changed();
      return;
    }
    var act = b.getAttribute('data-act');
    if (act === 'check') { st.checked = true; drawResults(); if (st.shown) drawReveal(); changed(); }
    else if (act === 'example') putExample();
    else if (act === 'show') { st.shown = !st.shown; drawReveal(); changed(); }
    else if (act === 'csv-v') csv('v');
    else if (act === 'csv-f') csv('f');
    var fAct = b.getAttribute('data-f');
    if (fAct === 'tosheet') { toSheet(FITS.filter(function (f) { return f.id === b.closest('[data-fit]').getAttribute('data-fit'); })[0]); return; }
    if (fAct === 'check' || fAct === 'show') {
      var fc = FITS.filter(function (f) { return f.id === b.closest('[data-fit]').getAttribute('data-fit'); })[0], fd = st.fits[fc.id];
      if (fAct === 'check') fd.checked = true; else fd.shown = !fd.shown;
      drawFit(fc);
      changed();
    }
  });
  // Charts are drawn to the width they have.
  var lastW = 0, raf = 0;
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(function () {
      if (!alive()) { ro.disconnect(); return; }
      var w = host.clientWidth;
      if (Math.abs(w - lastW) < 8) return;
      lastW = w;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () { drawCharts(); if (sh) sh.redraw(); });
    });
    ro.observe(host);
  }

  sh = CourseSheetView.mount(part('sheet'), {
    id: id + '-sh', label: 'The sheet', tabs: init.tabs, active: init.active, graphs: init.graphs, start: { r: 1, c: 0 },
    onChange: function () { if (live) changed(); },
    onCompute: function () { if (live) sheetChanged(); }
  });
  live = true;
  recompute();
  FITS.forEach(function (fc) { fitSig[fc.id] = fitSignature(fc); drawFit(fc); });
  lastW = host.clientWidth;
}

window.CourseForceCurveView = { mount: mount };
})();
