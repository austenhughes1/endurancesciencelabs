// ════════════════════════════════════════════════════════════════
// courses/lib/force-curve.js
//
// The "force-curve-check" widget's arithmetic (docs/courses.md, "Force curve
// check"): Module 2's build lesson, done in the learner's own spreadsheet and
// checked here. From digitized points of one contact it adds up force minus
// body weight into vertical speed and speed into height (the trapezoid rule,
// the same sums the lesson asks for), works out both starting speeds, the
// braking and push-off areas and the two steady-running checks; it fits the
// straight line for Part 2; and it compares the learner's answers with its
// own, naming the usual slips.
//
//   parseRows(text)                    -> { rows, skipped, error }
//   points(rows, col, opts)            -> [{ t (s), f (N) }] sorted, + .reordered
//   vertical(pts, opts)                -> sums, starts, lowest point, Rule 1
//   foreAft(pts, opts)                 -> braking, push-off, difference, Rule 2
//   fitLine(pts)                       -> { n, slope, intercept }
//   cutRate(rows, ref, cut)            -> where the line is cut% below its value at ref
//   warnings(rows, opts, vert, fore)   -> what the curve's own numbers suggest is wrong
//   compare(kind, yours, page, alts)   -> { status, note }
//
// Units inside: seconds, newtons, kilograms, m/s. g is 9.81, as in the lessons.
// Pure. Browser: window.CourseForceCurve. Node: require('./force-curve.js').
// Tested by courses/force-curve.test.js.
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var G = 9.81;
var MAX_ROWS = 2000;
var RULE1_TOL = 0.03;     // Rule 1: impulse within 3% of body weight x step time
var RULE2_TOL = 0.03;     // Rule 2: push-off and braking within 0.03 m/s (lesson 2's air resistance at 4.5 m/s)

function num(s) {
  var v = Number(s);
  return s !== '' && isFinite(v) ? v : NaN;
}

// ── pasted points ─────────────────────────────────────────────────
// One row per line. A tab or a semicolon separates cells (a spreadsheet's
// copy, or a European CSV, where a comma is the decimal point); otherwise a
// comma or spaces do. A line that is not all numbers (a header) is skipped
// and counted.
function parseRows(text) {
  var rows = [], skipped = 0;
  var lines = String(text || '').split(/\r\n|\r|\n/);
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (!line) continue;
    var cells = /[\t;]/.test(line)
      ? line.split(/\s*[\t;]\s*/).map(function (c) { return c.replace(',', '.'); })
      : line.split(/\s*,\s*|\s+/);
    cells = cells.filter(function (c) { return c !== ''; });
    var vals = cells.map(num);
    if (vals.length < 2 || vals.some(function (v) { return v !== v; })) { skipped++; continue; }
    rows.push(vals);
    if (rows.length > MAX_ROWS) return { rows: [], skipped: skipped, error: 'More than ' + MAX_ROWS + ' rows. Points every 2 to 5 ms are plenty.' };
  }
  return { rows: rows, skipped: skipped, error: null };
}

// Rows -> points in seconds and newtons, in time order. col: which column is
// the force (1 or 2). opts: { time: 'ms'|'s', force: 'bw'|'n', mass, flip }.
function points(rows, col, opts) {
  var ts = opts.time === 's' ? 1 : 0.001;
  var fs = opts.force === 'bw' ? opts.mass * G : 1;
  var sign = opts.flip ? -1 : 1;
  var out = [];
  rows.forEach(function (r, i) {
    if (r.length > col) out.push({ t: r[0] * ts, f: sign * r[col] * fs, i: i });
  });
  var reordered = out.some(function (p, k) { return k > 0 && p.t < out[k - 1].t; });
  out.sort(function (a, b) { return a.t - b.t || a.i - b.i; });
  out.forEach(function (p) { delete p.i; });
  out.reordered = reordered;
  return out;
}

// Running total by the trapezoid rule: out[0] = 0, out[k] = out[k-1] +
// (y[k-1] + y[k]) / 2 x (t[k] - t[k-1]).
function runningTotal(t, y) {
  var out = [0];
  for (var k = 1; k < t.length; k++) out.push(out[k - 1] + (y[k - 1] + y[k]) / 2 * (t[k] - t[k - 1]));
  return out;
}

// ── vertical ──────────────────────────────────────────────────────
// pts in seconds and newtons. opts: { mass, stepTime (s, optional), start:
// 'simple'|'exact' }. Every column the lesson builds, both starting speeds,
// the lowest point and Rule 1 when the step time is known.
function vertical(pts, opts) {
  var m = opts.mass, W = m * G;
  if (!(m > 0)) return { ok: false, reason: 'mass', message: 'Enter a body mass.' };
  if (pts.length < 3) return { ok: false, reason: 'few', message: 'Paste at least three points.' };
  var t0 = pts[0].t;
  var t = pts.map(function (p) { return p.t - t0; });
  var f = pts.map(function (p) { return p.f; });
  var tc = t[t.length - 1];
  if (!(tc > 0)) return { ok: false, reason: 'time', message: 'The points all have the same time.' };
  var net = f.map(function (x) { return x - W; });
  var acc = net.map(function (x) { return x / m; });
  var dv = runningTotal(t, acc);                 // speed change so far, m/s
  var h0 = runningTotal(t, dv);                  // height so far starting from zero speed, m
  var J = runningTotal(t, f)[t.length - 1];      // vertical impulse, N·s
  var dV = dv[dv.length - 1];

  var T = opts.stepTime > 0 ? opts.stepTime : null;
  var tf = T === null ? null : T - tc;
  var starts = { simple: -dV / 2, exact: null };
  var problem = null;
  if (T !== null && tf < 0) problem = 'The step time is shorter than the contact on the curve (' + Math.round(tc * 1000) + ' ms).';
  else if (T !== null) starts.exact = -(h0[h0.length - 1] + dV * tf - G * tf * tf / 2) / T;

  function path(v0) {
    if (v0 === null) return null;
    var v = dv.map(function (x) { return v0 + x; });
    var h = h0.map(function (x, k) { return x + v0 * t[k]; });
    var low = 0;
    for (var k = 1; k < h.length; k++) if (h[k] < h[low]) low = k;
    return { v0: v0, v: v, h: h, takeoff: v[v.length - 1], lowAt: t[low], sink: Math.max(0, -h[low]), end: h[h.length - 1] };
  }
  var paths = { simple: path(starts.simple), exact: path(starts.exact) };
  var start = opts.start === 'exact' && paths.exact ? 'exact' : 'simple';

  var rule1 = null;
  if (T !== null && tf >= 0) {
    var want = W * T, diff = J / want - 1;
    rule1 = { impulse: J, want: want, diff: diff, ok: Math.abs(diff) <= RULE1_TOL, flight: tf, dvWant: G * tf };
  }
  return {
    ok: true, problem: problem,
    t: t, f: f, net: net, acc: acc, dv: dv, h0: h0,
    contact: tc, change: dV, impulse: J, weight: W,
    noWeight: dV + G * tc,                        // the change with body weight left in (Cavanagh and Lafortune's slip)
    stepTime: T, flight: tf,
    start: start, starts: starts, paths: paths, path: paths[start],
    rule1: rule1
  };
}

// ── forward-and-back ──────────────────────────────────────────────
// pts in seconds and newtons, braking negative. The braking and push-off
// areas split each slice at the point where the force crosses zero (a
// straight line between the two points). bySlice: the same areas with each
// slice given whole to the sign of its area, the way a spreadsheet's SUMIF
// on the slices would add them up; the difference is the same either way.
function foreAft(pts, opts) {
  var m = opts.mass;
  if (!(m > 0)) return { ok: false, reason: 'mass', message: 'Enter a body mass.' };
  if (pts.length < 3) return { ok: false, reason: 'few', message: 'Paste at least three points.' };
  var t0 = pts[0].t;
  var t = pts.map(function (p) { return p.t - t0; });
  var f = pts.map(function (p) { return p.f; });
  if (!(t[t.length - 1] > 0)) return { ok: false, reason: 'time', message: 'The points all have the same time.' };
  var acc = f.map(function (x) { return x / m; });
  var dv = runningTotal(t, acc);
  var brake = 0, push = 0, brakeS = 0, pushS = 0;
  for (var k = 1; k < t.length; k++) {
    var a = acc[k - 1], b = acc[k], w = t[k] - t[k - 1];
    var slice = (a + b) / 2 * w;
    if (slice < 0) brakeS -= slice; else pushS += slice;
    if (a * b < 0) {
      var tx = w * a / (a - b);                  // time from t[k-1] to the crossing
      var left = a * tx / 2, right = b * (w - tx) / 2;
      if (left < 0) { brake -= left; push += right; } else { push += left; brake -= right; }
    } else if (a + b < 0) brake -= slice;
    else push += slice;
  }
  var diff = dv[dv.length - 1];
  return {
    ok: true, t: t, f: f, acc: acc, dv: dv,
    contact: t[t.length - 1], braking: brake, pushOff: push, diff: diff,
    bySlice: { braking: brakeS, pushOff: pushS },
    rule2: { diff: diff, ok: Math.abs(Math.round(diff * 100) / 100) <= RULE2_TOL }
  };
}

// ── things worth a second look ────────────────────────────────────
// What a curve's own numbers suggest went wrong with the units or the paste.
function warnings(rows, opts, vert, fore) {
  var out = [];
  var tMax = 0;
  rows.forEach(function (r) { if (r[0] > tMax) tMax = r[0]; });
  if (opts.time === 'ms' && rows.length && tMax < 3) out.push('The times only reach ' + tMax + '. If they’re in seconds, choose seconds.');
  if (opts.time === 's' && tMax > 3) out.push('The times reach ' + tMax + '. If they’re in milliseconds, choose milliseconds.');
  if (vert && vert.ok) {
    var peak = Math.max.apply(null, vert.f) / vert.weight;
    if (vert.contact < 0.08 || vert.contact > 0.5) out.push('The contact on the curve lasts ' + Math.round(vert.contact * 1000) + ' ms. Running contacts last about 150 to 300 ms: check the time column.');
    if (opts.force === 'n' && peak > 6) out.push('The vertical peak comes to ' + peak.toFixed(1) + ' body weights. If the body mass is right, the curve may not be in newtons.');
    if (opts.force === 'n' && peak < 0.5) out.push('The vertical peak comes to ' + peak.toFixed(2) + ' body weights. A curve this small is probably in body weights, not newtons.');
    if (opts.force === 'bw' && peak > 6) out.push('The vertical peak is ' + peak.toFixed(0) + ' body weights. A curve this big is probably in newtons.');
  }
  if (fore && fore.ok && (fore.braking > 1 || fore.pushOff > 1)) out.push('Braking or push-off comes to more than 1 m/s. Check the units and the body mass.');
  if (fore && fore.ok && fore.f.length > 2) {
    var half = Math.floor(fore.f.length / 3), early = 0, late = 0;
    for (var i = 0; i < half; i++) { early += fore.f[i]; late += fore.f[fore.f.length - 1 - i]; }
    if (early > 0 && late < 0) {
      out.push(opts.flip ? 'With the box ticked, the forward-and-back force starts positive and ends negative. If braking is drawn downward on this curve, untick it.'
        : 'The forward-and-back force starts positive and ends negative. If braking is drawn upward on this curve, tick that box.');
    }
  }
  return out;
}

// ── Part 2: a straight line through the points ────────────────────
// Least squares; with two points, the line through them.
function fitLine(pts) {
  var n = pts.length;
  if (n < 2) return null;
  var sx = 0, sy = 0;
  pts.forEach(function (p) { sx += p.x; sy += p.y; });
  var mx = sx / n, my = sy / n, sxx = 0, sxy = 0;
  pts.forEach(function (p) { sxx += (p.x - mx) * (p.x - mx); sxy += (p.x - mx) * (p.y - my); });
  if (!(sxx > 0)) return null;
  var slope = sxy / sxx;
  return { n: n, slope: slope, intercept: my - slope * mx };
}

// rows: [[rate, braking], ...]. Where the line comes to cut% below its own
// value at the reference rate, and how much quicker that is. fromTable: the
// same worked from the table's braking at the reference rate (when the rate
// is one of the rows), the usual slip.
function cutRate(rows, ref, cut) {
  var pts = rows.filter(function (r) { return r.length >= 2; }).map(function (r) { return { x: r[0], y: r[1] }; });
  if (pts.length < 2) return { ok: false, message: 'Enter at least two rows: a step rate and its braking.' };
  if (!(ref > 0)) return { ok: false, message: 'Enter the step rate to start from.' };
  if (!(cut > 0 && cut < 100)) return { ok: false, message: 'Enter the cut as a percentage between 0 and 100.' };
  var line = fitLine(pts);
  if (!line) return { ok: false, message: 'The rows need at least two different step rates.' };
  if (line.slope === 0) return { ok: false, message: 'The line is flat: braking doesn’t change with step rate in these numbers.' };
  function solve(y0) {
    var target = y0 * (1 - cut / 100), x = (target - line.intercept) / line.slope;
    return { at: y0, target: target, rate: x, quicker: (x / ref - 1) * 100 };
  }
  var atRef = line.intercept + line.slope * ref;
  var out = solve(atRef);
  var row = pts.filter(function (p) { return p.x === ref; })[0];
  return {
    ok: true, points: pts, line: line, ref: ref, cut: cut,
    atRef: atRef, target: out.target, rate: out.rate, quicker: out.quicker,
    fromTable: row && Math.abs(row.y - atRef) > 1e-12 ? solve(row.y) : null
  };
}

// ── comparing an answer ───────────────────────────────────────────
// kind: how close counts ({ rel, abs }) and whether the sign matters.
var KINDS = {
  speed: { rel: 0.02, abs: 0.005, signed: true },
  speedSize: { rel: 0.02, abs: 0.005, signed: false },
  diff: { rel: 0.02, abs: 0.005, signed: true },
  cm: { rel: 0.02, abs: 0.05, signed: false },
  impulse: { rel: 0.02, abs: 0.5, signed: false },
  rate: { rel: 0.005, abs: 0, signed: false },
  pct: { rel: 0.02, abs: 0.3, signed: true }
};
function within(kind, a, b) {
  var k = KINDS[kind];
  return Math.abs(a - b) <= Math.max(k.rel * Math.abs(b), k.abs) + 1e-12;
}
// yours: what was typed (a string or a number). page: the page's value.
// alts: [{ value, note }]: other values a common slip gives, checked first
// after a match. Returns { status: 'empty'|'bad'|'match'|'off', note }.
function compare(kind, yours, page, alts) {
  var s = String(yours == null ? '' : yours).trim().replace(/,/g, '').replace(/^\+/, '').replace(/^[−–]/, '-');
  if (s === '') return { status: 'empty', note: '' };
  var y = Number(s);
  if (!isFinite(y)) return { status: 'bad', note: 'That isn’t a number.' };
  if (page === null || page === undefined || !isFinite(page)) return { status: 'empty', note: '' };
  var k = KINDS[kind];
  var a = k.signed ? y : Math.abs(y), p = k.signed ? page : Math.abs(page);
  if (within(kind, a, p)) return { status: 'match', note: 'Matches.' };
  var list = (alts || []).slice();
  if (k.signed && page !== 0) list.push({ value: -page, note: 'Right size, wrong sign.' });
  [[1000, 'It’s about 1,000 times too big. Were the times still in milliseconds?'],
   [0.001, 'It’s about 1,000 times too small. Were the times in seconds, read as milliseconds?']].forEach(function (x) {
    list.push({ value: page * x[0], note: x[1] });
  });
  for (var i = 0; i < list.length; i++) {
    var v = k.signed ? list[i].value : Math.abs(list[i].value);
    if (v !== null && isFinite(v) && within(kind, a, v)) return { status: 'off', note: list[i].note };
  }
  var how = 'Doesn’t match: yours is ';
  if (p !== 0 && a / p > 0) {
    var r = a / p;
    how += r >= 2 ? 'more than twice as big.' : r <= 0.5 ? 'less than half as big.'
      : 'about ' + Math.max(1, Math.round(Math.abs(r - 1) * 100)) + '% ' + (r > 1 ? 'higher.' : 'lower.');
  } else how += a > p ? 'higher.' : 'lower.';
  return { status: 'off', note: how };
}

var api = {
  G: G, RULE1_TOL: RULE1_TOL, RULE2_TOL: RULE2_TOL, MAX_ROWS: MAX_ROWS,
  parseRows: parseRows, points: points, runningTotal: runningTotal,
  vertical: vertical, foreAft: foreAft, warnings: warnings,
  fitLine: fitLine, cutRate: cutRate, compare: compare
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseForceCurve = api;
})(this);
