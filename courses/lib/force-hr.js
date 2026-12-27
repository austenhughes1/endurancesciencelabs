// ════════════════════════════════════════════════════════════════
// courses/lib/force-hr.js
//
// The arithmetic behind Module 4 lesson 11's build (docs/courses.md, "Force and
// heart rate"): steady stretches of running in a sheet, with body weight over
// contact time and the Kram-Taylor power worked out in every row, part 2's
// correlations across every pace, and part 3's correlation at one pace with its
// 95% interval and the smallest correlation the stretches can show.
//
// Three tabs: Stretches, One pace and Results. The formulas are here, not in
// the lesson's data, so the made-up runner's sheet and a runner's own are laid
// out the same. The lesson's data gives only
// the made-up runner's numbers (example()); a runner's synced runs give theirs
// (fromRuns()). build() makes the sheet; read() takes its results back.
//
// Pure. Browser: window.CourseForceHr. Node: require('./force-hr.js').
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var TABS = ['Stretches', 'One pace', 'Results'];
var MAX_ROWS = 300;              // stretches in a sheet: the newest ones
var MIN_SEC = 600;               // a synced run of at least 10 minutes
var CLIMB_M_PER_KM = 10;         // flat enough: at most 1% of climb on average
var BAND = 0.02;                 // "the same pace": within 2%
var KT_C = 0.262;                // J/N, Roberts et al.'s human cost coefficient (lesson 4)
var G = 9.81;
var LB_KG = 0.4536;

// Stretches: the data in A to G, the worked columns in H to J. One pace: the
// stretches at the chosen pace in A to C. Results: the settings and parts 2 and
// 3, a label in A and the value in B, so they're all in view at once.
var HEAD = ['Date', 'Pace (per mile)', 'Speed (m/s)', 'Contact time (ms)', 'Heart rate (bpm)', 'Minutes into run', 'Temperature (°F)',
  'Body weight ÷ contact time (N/s)', 'Kram-Taylor power (W)', 'At the chosen pace'];
var COL = { date: 0, pace: 1, speed: 2, contact: 3, hr: 4, minutes: 5, temp: 6, x: 7, power: 8, at: 9 };
var ONE_HEAD = ['Date', 'Contact time (ms)', 'Heart rate (bpm)'];

// The Results tab, row by row: [name, row, label, value]. The value is a
// number the learner can change, or a formula. Rows count from 1, the
// headings' row.
function results(o) {
  o = o || {};
  return [
    [null, 1, 'What', 'Value'],
    ['weight', 2, 'Body weight (lb)', num(o.weightLb)],
    ['mass', 3, 'Body mass (kg)', '=B2*' + LB_KG],
    ['speed', 4, 'The chosen pace (m/s)', num(o.speed)],
    ['rest', 5, 'Resting heart rate (bpm)', num(o.restHr)],
    ['split', 6, 'Early: before minute', num(o.split == null ? 30 : o.split)],
    [null, 8, 'Part 2: every pace', ''],
    ['n', 9, 'Stretches', '=COUNT(Stretches!H:H)'],
    ['rHX', 10, 'r, heart rate, X', '=CORREL(Stretches!E:E,Stretches!H:H)'],
    ['rHv', 11, 'r, heart rate, speed', '=CORREL(Stretches!E:E,Stretches!C:C)'],
    ['rXv', 12, 'r, X and speed', '=CORREL(Stretches!H:H,Stretches!C:C)'],
    ['slope', 13, 'Slope, bpm per N/s of X', '=SLOPE(Stretches!E:E,Stretches!H:H)'],
    ['propSlope', 14, 'Slope if in proportion', '=IF(B5>0,(AVERAGE(Stretches!E:E)-B5)/AVERAGE(Stretches!H:H),"")'],
    ['early', 15, 'Heart rate early (bpm)', '=AVERAGEIFS(Stretches!E:E,Stretches!J:J,"yes",Stretches!F:F,"<"&B6)'],
    ['late', 16, 'Heart rate later (bpm)', '=AVERAGEIFS(Stretches!E:E,Stretches!J:J,"yes",Stretches!F:F,">="&B6)'],
    [null, 18, 'Part 3: one pace', ''],
    ['oneN', 19, 'Stretches at this pace', "=COUNT('One pace'!C:C)"],
    ['r', 20, 'r, heart rate, contact', "=CORREL('One pace'!B:B,'One pace'!C:C)"],
    ['lo', 21, '95% interval, low end', '=FISHERINV(FISHER(B20)-1.96/SQRT(B19-3))'],
    ['hi', 22, '95% interval, high end', '=FISHERINV(FISHER(B20)+1.96/SQRT(B19-3))'],
    ['least', 23, 'Smallest r they can show', '=2/SQRT(B19)'],
    ['sd', 24, 'SD of heart rate (bpm)', "=STDEV('One pace'!C:C)"],
    ['oneSlope', 25, 'Slope, bpm per ms', "=SLOPE('One pace'!C:C,'One pace'!B:B)"]
  ];
}
// Where each result is: { weight: 'B2', ... }.
var AT = {};
results().forEach(function (x) { if (x[0]) AT[x[0]] = 'B' + x[1]; });

function num(v) { return v === null || v === undefined || v === '' || !isFinite(Number(v)) ? '' : String(v); }
function pos(v) { var n = Number(v); return v !== null && v !== '' && isFinite(n) && n > 0 ? n : null; }
function round(v, dp) { var p = Math.pow(10, dp); return Math.round(v * p) / p; }
function col(c) { return String.fromCharCode(65 + c); }

// "2026-10-06" from a time in ms, in the browser's time zone.
function dayText(ts) {
  var d = new Date(ts);
  return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate();
}

// "8:30" from a speed in m/s.
function paceText(speed) {
  var s = Math.round(1609.344 / speed);
  return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60);
}

// The lesson's made-up runner, from its widgetData: { runner: { label, weightLb,
// restHr, rows } }, rows tab-separated, one stretch a line, in HEAD's first
// seven columns. Null when there's nothing usable.
function example(data) {
  var x = data && typeof data === 'object' && !Array.isArray(data) ? data.runner : null;
  if (!x || typeof x !== 'object' || typeof x.rows !== 'string') return null;
  var rows = x.rows.replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim(); }).slice(0, MAX_ROWS).map(function (line) {
    var c = line.split('\t').map(function (s) { return s.trim().slice(0, 40); });
    return [c[0] || '', c[1] || '', pos(c[2]), pos(c[3]), pos(c[4]), c[5] === undefined || c[5] === '' || !isFinite(Number(c[5])) ? null : Number(c[5]),
      c[6] === undefined || c[6] === '' || !isFinite(Number(c[6])) ? null : Number(c[6])];
  }).filter(function (r) { return r[2] !== null && r[3] !== null && r[4] !== null; });
  if (!rows.length) return null;
  return { label: typeof x.label === 'string' && x.label.trim() ? x.label.trim().slice(0, 80) : 'The made-up runner',
    weightLb: pos(x.weightLb), restHr: pos(x.restHr), rows: rows };
}

// The stretches a runner's synced runs give: each steady run of 10 minutes or
// more with a contact time, a heart rate and a pace, not a Lever run (support
// changes body weight), not excluded in Training Analysis, and outdoors only
// when it's flat. A run is one stretch: its whole-run averages, with no minute
// into the run or temperature. The newest MAX_ROWS, oldest first.
// runs: RunData's runs ({ ts, paceSec, durSec, gct, avgHr, type, lever, _excl,
// ascentM, distMi }). Returns { rows, runs, left }, left counting what was
// left out and why.
function fromRuns(runs) {
  var left = { short: 0, noContact: 0, noHr: 0, lever: 0, excluded: 0, hilly: 0 }, keep = [];
  (runs || []).forEach(function (r) {
    if (!r || !pos(r.ts) || !pos(r.paceSec) || r.paceSec < 180 || r.paceSec > 1200) return;
    if (r._excl) { left.excluded++; return; }
    if (r.lever) { left.lever++; return; }
    if (!(pos(r.durSec) >= MIN_SEC)) { left.short++; return; }
    if (!pos(r.gct)) { left.noContact++; return; }
    if (!pos(r.avgHr)) { left.noHr++; return; }
    var indoor = /treadmill|virtual|indoor/i.test(r.type || '');
    var km = pos(r.distMi) ? r.distMi * 1.609344 : null;
    if (!indoor && km && r.ascentM != null && r.ascentM / km > CLIMB_M_PER_KM) { left.hilly++; return; }
    keep.push(r);
  });
  keep.sort(function (a, b) { return a.ts - b.ts; });
  if (keep.length > MAX_ROWS) keep = keep.slice(keep.length - MAX_ROWS);
  var rows = keep.map(function (r) {
    return [dayText(r.ts), paceText(1609.344 / r.paceSec), round(1609.344 / r.paceSec, 2), Math.round(r.gct), Math.round(r.avgHr), null, null];
  });
  return { rows: rows, runs: keep, left: left };
}

// The speed with the most stretches within 2% of it: of the stretches'
// own speeds, the one that gathers most; of those, the one whose stretches
// sit closest together, then the one nearest their middle. Null with no speeds.
function commonSpeed(rows) { return commonValue(rows.map(function (r) { return r[2]; }), BAND, 2); }
// The same rule for any list of values (a cadence, say): null with none above 0.
function commonValue(values, band, dp) {
  var sp = values.filter(function (v) { return v > 0; }), best = null;
  sp.forEach(function (c) {
    var near = sp.filter(function (v) { return Math.abs(v / c - 1) <= band; });
    var mean = near.reduce(function (s, v) { return s + v; }, 0) / near.length;
    var spread = near.reduce(function (s, v) { return s + (v - mean) * (v - mean); }, 0);
    var off = Math.abs(c - mean);
    if (!best || near.length > best.n || (near.length === best.n && (spread < best.spread - 1e-12 || (Math.abs(spread - best.spread) <= 1e-12 && off < best.off)))) best = { n: near.length, spread: spread, off: off, at: c };
  });
  return best ? round(best.at, dp) : null;
}

// The sheet: { tabs: [{ name, cells }], graphs }, cells as typed text.
// o: { rows, weightLb, restHr, speed, split }.
function build(o) {
  var rows = o.rows || [], n = rows.length;
  var a = [HEAD.slice()];
  rows.forEach(function (r, k) {
    var i = k + 2;
    a.push([r[0], r[1], num(r[2]), num(r[3]), num(r[4]), num(r[5]), num(r[6]),
      '=IF(D' + i + '>0,Results!$B$3*' + G + '/(D' + i + '/1000),"")',
      '=IF(H' + i + '="","",' + KT_C + '*H' + i + ')',
      '=IF(AND(C' + i + '>0,D' + i + '>0,E' + i + '>0,ABS(C' + i + '/Results!$B$4-1)<=' + BAND + '),"yes","")']);
  });
  var b = [ONE_HEAD.slice()];
  for (var i = 2; i <= n + 1; i++) {
    b.push(['=IF(Stretches!$J' + i + '="yes",Stretches!A' + i + ',"")', '=IF(Stretches!$J' + i + '="yes",Stretches!D' + i + ',"")',
      '=IF(Stretches!$J' + i + '="yes",Stretches!E' + i + ',"")']);
  }
  var c = [];
  results(o).forEach(function (x) { while (c.length < x[1]) c.push([]); c[x[1] - 1] = x[3] === '' ? [x[2]] : [x[2], x[3]]; });
  var graphs = {};
  graphs[TABS[0]] = { x: COL.x, ys: [COL.hr], dots: true, fit: true };
  graphs[TABS[1]] = { x: 1, ys: [2], dots: true, fit: true };
  return { tabs: [{ name: TABS[0], cells: a }, { name: TABS[1], cells: b }, { name: TABS[2], cells: c }], graphs: graphs };
}

// The results' values from a computed sheet (CourseSheet.compute's values):
// { weight, mass, ... }, each a number, or null when the cell is empty, text or
// an error.
function read(values) {
  var t = values && values[2], out = {};
  results().forEach(function (x) {
    if (!x[0]) return;
    var row = t && t[x[1] - 1], v = row ? row[1] : null;
    out[x[0]] = typeof v === 'number' && isFinite(v) ? v : null;
  });
  return out;
}

// What part 3's result says: 'negative' or 'positive' when the 95% interval
// leaves zero out, 'none' when it holds zero, null without a result.
function verdict(v) {
  if (!v || v.r === null || v.lo === null || v.hi === null || !(v.oneN >= 4)) return null;
  return v.hi < 0 ? 'negative' : v.lo > 0 ? 'positive' : 'none';
}

// The same numbers worked out directly, for the suite to check the sheet by.
function correl(xs, ys) {
  var n = xs.length, mx = 0, my = 0, i;
  for (i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
  mx /= n; my /= n;
  var sxx = 0, syy = 0, sxy = 0;
  for (i = 0; i < n; i++) { sxx += (xs[i] - mx) * (xs[i] - mx); syy += (ys[i] - my) * (ys[i] - my); sxy += (xs[i] - mx) * (ys[i] - my); }
  return sxy / Math.sqrt(sxx * syy);
}
function interval(r, n) {
  var z = 0.5 * Math.log((1 + r) / (1 - r)), h = 1.96 / Math.sqrt(n - 3);
  return [Math.tanh(z - h), Math.tanh(z + h)];
}

var api = { TABS: TABS, HEAD: HEAD, COL: COL, ONE_HEAD: ONE_HEAD, MAX_ROWS: MAX_ROWS, BAND: BAND, KT_C: KT_C, LB_KG: LB_KG,
  results: results, AT: AT, col: col, paceText: paceText, example: example, fromRuns: fromRuns,
  commonSpeed: commonSpeed, commonValue: commonValue, dayText: dayText, num: num, pos: pos, round: round, build: build, read: read, verdict: verdict, correl: correl, interval: interval };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseForceHr = api;
})(this);
