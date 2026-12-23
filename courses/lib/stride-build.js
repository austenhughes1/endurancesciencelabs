// ════════════════════════════════════════════════════════════════
// courses/lib/stride-build.js
//
// The "stride-build" widget's checks (docs/courses.md, "Stride build"):
// Module 0's build lesson. The learner writes the stride formulas in a sheet
// (courses/sheet.js) that starts with the lesson's check cases and some real
// recordings (the lesson's widgetData), fills them down, and this file checks
// every row against the stride model (courses/lib/stride-model.js): right,
// close (rounded along the way), or wrong, and for a wrong one the slip it
// looks like. Pure; no DOM. Browser: window.CourseStrideBuild (after
// CourseStride). Node: require('./stride-build.js'). Tested by
// courses/stride-build.test.js.
//
// The columns are found by their headings in row 1, and where a heading
// isn't there, by where the starting sheet puts them:
//   A Recording · B Mass (kg) · C Cadence (steps/min) · D Contact time (s)
//   E Step time (s) · F Flight time (s) · G Duty factor (fraction)
//   H Peak force (body weights) · I Peak force (N)
//   J Measured peak (body weights), the treadmill's, if there is one
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var Stride = (typeof module !== 'undefined' && module.exports) ? require('./stride-model.js') : root.CourseStride;
var G = Stride.G;
var RIGHT = 0.005;   // within 0.5%: right
var CLOSE = 0.02;    // within 2%: close, most likely rounded along the way
var TAB = 'Stride';
var EX_COLS = 26, EX_ROWS = 1000, EX_CELL = 2000;

// In the order they're looked for: the measured peak before the estimate, so
// "Treadmill's peak (BW)" isn't taken for "Peak force (BW)".
var COLS = [
  { key: 'label',   at: 0, test: function (h) { return /^(recording|run|case|runner)/.test(h); } },
  { key: 'mass',    at: 1, test: function (h) { return /^(body )?mass/.test(h); } },
  { key: 'cadence', at: 2, test: function (h) { return /^cadence/.test(h); } },
  { key: 'contact', at: 3, test: function (h) { return /^(ground )?contact/.test(h); } },
  { key: 'step',    at: 4, test: function (h) { return /^step\b/.test(h) && !/rate|length/.test(h); } },
  { key: 'flight',  at: 5, test: function (h) { return /^flight/.test(h); } },
  { key: 'duty',    at: 6, test: function (h) { return /^duty/.test(h); } },
  { key: 'plate',   at: 9, test: function (h) { return /treadmill|plate|measured/.test(h); } },
  { key: 'peakBW',  at: 7, test: function (h) { return /^(half-sine |estimated )?peak/.test(h) && /\(bw\)|body weight/.test(h); } },
  { key: 'peakN',   at: 8, test: function (h) { return /^(half-sine |estimated )?peak/.test(h) && /\(n\)|newton/.test(h); } }
];
var OUTPUTS = [
  { key: 'step',   label: 'Step time',   unit: 's' },
  { key: 'flight', label: 'Flight time', unit: 's' },
  { key: 'duty',   label: 'Duty factor', unit: '' },
  { key: 'peakBW', label: 'Peak force',  unit: 'body weights' },
  { key: 'peakN',  label: 'Peak force',  unit: 'N' }
];

function colName(c) { return String.fromCharCode(65 + c); }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function isErr(v) { return v !== null && typeof v === 'object' && typeof v.error === 'string'; }
function blank(v) { return v === null || v === undefined || v === ''; }
function near(v, want, tol) {
  if (!isNum(v) || !isNum(want)) return false;
  if (want === 0) return Math.abs(v) < 1e-9;
  return Math.abs(v - want) <= tol * Math.abs(want);
}

// columns(head) -> { cols: { label, mass, ..., plate: column index or -1 }, found: { key: true when its heading was found } }
function columns(head) {
  head = Array.isArray(head) ? head : [];
  var out = {}, found = {}, taken = {};
  COLS.forEach(function (k) {
    for (var c = 0; c < head.length && c < EX_COLS; c++) {
      var h = typeof head[c] === 'string' ? head[c].trim().toLowerCase().replace(/[’']/g, "'") : '';
      if (h && !taken[c] && k.test(h)) { out[k.key] = c; found[k.key] = true; taken[c] = true; return; }
    }
  });
  // A heading that isn't there: where the starting sheet has it, unless
  // another heading took that column (then the check can't read it: -1).
  COLS.forEach(function (k) {
    if (out[k.key] !== undefined) return;
    out[k.key] = taken[k.at] ? -1 : k.at;
    if (!taken[k.at]) taken[k.at] = true;
  });
  return { cols: out, found: found };
}

// The slips each column is checked for, as [id, value it would give, what to say].
// `l` holds the learner's own numbers from the columns before, where they're numbers.
// The right formula on a wrong column before it comes first: fix that one first.
function CARRIED(what) { return 'That’s the right formula, but it uses your ' + what + ', which is off. Fix that column first.'; }
function slips(key, x, l) {
  var T = x.step, tc = x.contact, m = x.mass, out = [];
  var off = function (k) { return isNum(l[k]) && !near(l[k], x[k], RIGHT); };
  if (key === 'step') {
    out.push(['per-second', x.cadence / 60, 'That’s steps per second. Step time is seconds per step: 60 divided by cadence.']);
    out.push(['stride', 120 / x.cadence, 'That’s a stride, two steps. Step time is one step: 60 divided by cadence.']);
    out.push(['minutes', 1 / x.cadence, 'That’s in minutes. For seconds, it’s 60 divided by cadence.']);
  } else if (key === 'flight') {
    if (off('step')) out.push(['carried', l.step - tc, CARRIED('step time')]);
    out.push(['flipped', tc - T, 'That’s contact time minus step time. Flight time is step time minus contact time.']);
    out.push(['stride', 2 * T - tc, 'That takes contact time from a stride. Use step time: the flight after one contact.']);
  } else if (key === 'duty') {
    if (off('step')) out.push(['carried', tc / (2 * l.step), CARRIED('step time')]);
    out.push(['one-step', tc / T, 'That’s contact time over one step. Duty factor is over a stride, two steps: contact time ÷ (2 × step time).']);
    out.push(['percent', 100 * tc / (2 * T), 'That’s a percentage. Give it as a fraction, like 0.36.']);
    out.push(['flight', (T - tc) / (2 * T), 'That’s flight time over a stride. Duty factor is contact time over a stride.']);
  } else if (key === 'peakBW') {
    if (off('step')) out.push(['carried', (Math.PI / 2) * l.step / tc, CARRIED('step time')]);
    if (off('flight')) out.push(['carried-flight', (Math.PI / 2) * (l.flight / tc + 1), CARRIED('flight time')]);
    out.push(['mean', T / tc, 'That’s the average force over contact. The half-sine’s peak is π/2 times it.']);
    out.push(['no-one', (Math.PI / 2) * (T - tc) / tc, 'That’s π/2 × flight time ÷ contact time. The formula adds 1 before multiplying: π/2 × (flight time ÷ contact time + 1).']);
    out.push(['pi', Math.PI * T / tc, 'That’s π times the ratio. The half-sine’s peak is π/2 times it.']);
    if (isNum(m)) out.push(['newtons', x.peakBW * m * G, 'That looks like newtons. This column is in body weights.']);
  } else if (key === 'peakN') {
    if (off('peakBW')) out.push(['carried', l.peakBW * m * G, CARRIED('peak in body weights')]);
    out.push(['no-g', x.peakBW * m, 'That’s body weights times mass, with no g. Multiply by 9.81 too.']);
    out.push(['g10', x.peakBW * m * 10, 'That uses g = 10. The lesson uses 9.81.']);
    out.push(['bw', x.peakBW, 'That’s in body weights. For newtons, multiply by mass × 9.81.']);
    out.push(['mean', (T / tc) * m * G, 'That’s the average force over contact, in newtons. The half-sine’s peak is π/2 times it.']);
  }
  return out;
}

// One cell against what the model gives.
function judge(key, v, x, l) {
  if (blank(v)) return { state: 'empty' };
  if (isErr(v)) return { state: 'error', error: v.error };
  if (!isNum(v)) return { state: 'text' };
  var want = x[key];
  if (near(v, want, RIGHT)) return { state: 'right', value: v };
  var list = slips(key, x, l);
  for (var i = 0; i < list.length; i++) {
    if (near(v, list[i][1], RIGHT)) return { state: 'wrong', value: v, slip: { id: list[i][0], text: list[i][2] } };
  }
  if (near(v, want, CLOSE)) return { state: 'close', value: v, slip: { id: 'rounded', text: 'Close, but not exact. Did a number get rounded along the way? Let the sheet carry every digit and round only what you write down.' } };
  return { state: 'wrong', value: v, slip: null };
}

// check(values, cols?) -> { cols, found, rows, outputs, right, of }
//   values: the tab's computed values, rows of cells (numbers, text, null, or { error })
//   rows: every row below the headings with a cadence or a contact time in it:
//     { r, label, mass, cadence, contact, note, model: { step, flight, duty, peakBW, peakN } | null,
//       cells: { step: { state, value, slip }, ... }, plate }
//     note: null, 'missing' (one of the two inputs), 'invalid', 'ms' (contact time in
//     milliseconds), 'no-flight' (contact as long as a step: no peak to check), 'no-mass'
//     state: right, close, wrong, empty, error, text, or 'na' (nothing to check)
//   outputs: { key: { right, close, wrong, empty, error, text, of, slips: [{ id, text, rows: [r] }] } }
//   right, of: cells right, out of cells there was something to check
function check(values, given) {
  values = Array.isArray(values) ? values : [];
  var cf = given ? { cols: given, found: {} } : columns(values[0] || []);
  var cols = cf.cols, rows = [];
  var outputs = {};
  OUTPUTS.forEach(function (o) { outputs[o.key] = { right: 0, close: 0, wrong: 0, empty: 0, error: 0, text: 0, of: 0, slips: [] }; });
  function at(row, k) { return cols[k] >= 0 && row ? row[cols[k]] : null; }
  for (var r = 1; r < values.length; r++) {
    var row = values[r] || [], cad = at(row, 'cadence'), con = at(row, 'contact');
    if (!isNum(cad) && !isNum(con)) continue;
    var mass = at(row, 'mass'), label = at(row, 'label'), plate = at(row, 'plate');
    var item = { r: r, label: typeof label === 'string' ? label : (isNum(label) ? String(label) : ''), mass: isNum(mass) ? mass : null,
      cadence: isNum(cad) ? cad : null, contact: isNum(con) ? con : null, note: null, model: null, cells: {}, plate: isNum(plate) ? plate : null };
    rows.push(item);
    if (!isNum(cad) || !isNum(con)) { item.note = 'missing'; continue; }
    if (cad <= 0 || con <= 0 || (item.mass !== null && item.mass <= 0)) { item.note = 'invalid'; continue; }
    if (con > 2) { item.note = 'ms'; continue; }
    var res = Stride.compute({ cadence: cad, contactMs: con * 1000, massKg: item.mass });
    var x = { cadence: cad, contact: con, mass: item.mass, step: 60 / cad };
    x.flight = x.step - con; x.duty = con / (2 * x.step);
    if (res.ok) { x.peakBW = res.peakBW; x.peakN = res.peakN; }
    else { x.peakBW = null; x.peakN = null; item.note = 'no-flight'; }
    if (res.ok && item.mass === null) item.note = 'no-mass';
    item.model = { step: x.step, flight: x.flight, duty: x.duty, peakBW: x.peakBW, peakN: x.peakN };
    var l = {};
    OUTPUTS.forEach(function (o) {
      var v = at(row, o.key), j;
      if (x[o.key] === null) j = { state: 'na', value: isNum(v) ? v : null };
      else j = judge(o.key, v, x, l);
      item.cells[o.key] = j;
      if (isNum(v)) l[o.key] = v;
      if (j.state === 'na') return;
      var s = outputs[o.key];
      s.of++; s[j.state]++;
      if (j.slip) {
        var g = s.slips.filter(function (y) { return y.id === j.slip.id; })[0];
        if (!g) s.slips.push(g = { id: j.slip.id, text: j.slip.text, rows: [] });
        g.rows.push(r);
      }
    });
  }
  var right = 0, of = 0;
  OUTPUTS.forEach(function (o) { right += outputs[o.key].right; of += outputs[o.key].of; });
  return { cols: cols, found: cf.found, rows: rows, outputs: outputs, right: right, of: of };
}

// The page's own formulas for row r (0-based), from the columns in use; null
// for one that needs a column the sheet can't find.
function formulas(cols, r) {
  var n = r + 1;
  function a(k) { return colName(cols[k]) + n; }
  function f(keys, make) { return keys.every(function (k) { return cols[k] >= 0; }) ? make() : null; }
  return {
    step: f(['cadence'], function () { return '=60/' + a('cadence'); }),
    flight: f(['step', 'contact'], function () { return '=' + a('step') + '-' + a('contact'); }),
    duty: f(['contact', 'step'], function () { return '=' + a('contact') + '/(2*' + a('step') + ')'; }),
    peakBW: f(['step', 'contact'], function () { return '=PI()/2*' + a('step') + '/' + a('contact'); }),
    peakN: f(['peakBW', 'mass'], function () { return '=' + a('peakBW') + '*' + a('mass') + '*9.81'; })
  };
}

// How far the half-sine reads from a measured peak, in percent (negative: low).
function reads(estimate, measured) {
  return isNum(estimate) && isNum(measured) && measured > 0 ? (estimate / measured - 1) * 100 : null;
}

// The lesson's starting sheet (its widgetData):
//   { tabs: { Stride: "rows, tab-separated, one a line" }, graphs: { Stride: { x, ys, dots, fit } },
//     credit: { text, links: [{ label, url }] } }
// -> { cells: rows of strings, graph: { x, ys, dots, fit } | null, credit: { text, links } | null } or null.
// Only well-formed parts are kept.
function example(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  var tabs = data.tabs && typeof data.tabs === 'object' ? data.tabs : {};
  var t = tabs[TAB];
  if (typeof t !== 'string' || !t.trim()) return null;
  var out = { cells: t.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n').slice(0, EX_ROWS).map(function (line) {
    return line.split('\t').slice(0, EX_COLS).map(function (c) { return c.trim().slice(0, EX_CELL); });
  }), graph: null, credit: null, before: beforeOf(data.before && data.before[TAB]) };
  var g = data.graphs && typeof data.graphs === 'object' ? data.graphs[TAB] : null;
  if (g && typeof g === 'object' && g.x >= 0 && g.x < EX_COLS && Math.floor(g.x) === g.x) {
    out.graph = { x: g.x, ys: (Array.isArray(g.ys) ? g.ys : []).filter(function (c) { return c >= 0 && c < EX_COLS && Math.floor(c) === c; }).slice(0, 3),
      dots: !!g.dots, fit: !!g.fit };
  }
  var c = data.credit;
  if (c && typeof c === 'object' && typeof c.text === 'string' && c.text.trim()) {
    out.credit = { text: c.text.trim(), links: (Array.isArray(c.links) ? c.links : []).filter(function (x) {
      return x && typeof x.label === 'string' && x.label.trim() && typeof x.url === 'string' && /^https?:\/\/[^\s]+$/.test(x.url);
    }).map(function (x) { return { label: x.label.trim(), url: x.url }; }) };
  }
  return out;
}

// Earlier starting texts by address ({ C1: ['Old heading'] }), so a save
// can have them replaced by the new ones.
function beforeOf(b) {
  var out = {};
  if (!b || typeof b !== 'object' || Array.isArray(b)) return out;
  Object.keys(b).forEach(function (a) {
    if (!/^[A-Z][1-9][0-9]{0,2}$/.test(a) || !Array.isArray(b[a])) return;
    var l = b[a].filter(function (x) { return typeof x === 'string' && x.trim(); }).slice(0, 10).map(function (x) { return x.slice(0, 200); });
    if (l.length) out[a] = l;
  });
  return out;
}

var api = {
  TAB: TAB, RIGHT: RIGHT, CLOSE: CLOSE, OUTPUTS: OUTPUTS,
  columns: columns, check: check, formulas: formulas, reads: reads, example: example, colName: colName
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseStrideBuild = api;
})(this);
