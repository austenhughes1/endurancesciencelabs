// ════════════════════════════════════════════════════════════════
// courses/lib/stiffness.js
//
// The arithmetic behind Module 3 lesson 11's part C (docs/courses.md,
// "Stiffness from your watch"): steady stretches of running in a sheet, with
// Morin et al.'s sine-wave method (lesson 6) worked out in every row: flight
// time from cadence, peak force, how far the body sinks, how much the leg
// shortens, vertical and leg stiffness, and leg stiffness again with contact
// time shorter and longer by the error between two devices. The Results tab
// compares easy stretches with workout ones (step 4), flight time with bounce
// at one cadence (step 5), and the difference with the spread of the easy
// runs (steps 6 and 7).
//
// Three tabs: Stretches, One cadence and Results. As in lib/force-hr.js, the
// formulas are here, so the made-up runner's sheet and a runner's own are laid
// out the same; the lesson's data gives only the made-up runner's numbers
// (example()), a runner's synced runs give theirs (fromRuns()).
//
// Pure. Browser: window.CourseStiffness (after lib/force-hr.js).
// Node: require('./stiffness.js').
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var FH = typeof module !== 'undefined' && module.exports ? require('./force-hr.js') : root.CourseForceHr;
var num = FH.num, pos = FH.pos, round = FH.round, paceText = FH.paceText;

var TABS = ['Stretches', 'One cadence', 'Results'];
var MAX_ROWS = 300;              // stretches in a sheet: the newest ones
var MIN_SEC = 600;               // a synced run of at least 10 minutes
var CLIMB_M_PER_KM = 10;         // flat enough: at most 1% of climb on average
var BAND = 0.02;                 // "the same cadence": within 2%
var ERR = 0.07;                  // contact time each way: about the gap between two devices (lesson 6)
var G = 9.81;
var LB_KG = 0.4536;

// Stretches: the data in A to G, the method in H to O, the marks in P and Q.
var HEAD = ['Date', 'Kind (easy or workout)', 'Pace (per mile)', 'Speed (m/s)', 'Cadence (spm)', 'Contact time (ms)', 'Vertical oscillation (cm)',
  'Flight time (ms)', 'Peak force (BW)', 'Body sinks (cm)', 'Leg shortens (cm)', 'Vertical stiffness (kN/m)', 'Leg stiffness (kN/m)',
  'Leg stiffness, contact shorter (kN/m)', 'Leg stiffness, contact longer (kN/m)', 'At the chosen cadence', 'Easy leg stiffness (kN/m)'];
var COL = { date: 0, kind: 1, pace: 2, speed: 3, cadence: 4, contact: 5, vo: 6, flight: 7, peak: 8, sink: 9, shorten: 10,
  kVert: 11, kLeg: 12, kShort: 13, kLong: 14, at: 15, easy: 16 };
var ONE_HEAD = ['Date', 'Flight time (ms)', 'Vertical oscillation (cm)'];

// The Results tab, row by row: [name, row, label, value].
function results(o) {
  o = o || {};
  var S = 'Stretches!';
  // A cell that's waiting on something says what, not #DIV/0!: rows marked
  // easy or workout in Stretches B (B9, B10), the leg length (B4) for leg
  // stiffness, enough stretches for a fit or a spread.
  var MARK = { easy: '"mark easy rows in Stretches B"', workout: '"mark workout rows in Stretches B"' }, LEG = '"type your leg length in B4"';
  function avg(c, kind, leg) {
    var a = 'AVERAGEIFS(' + S + c + ':' + c + ',' + S + 'B:B,"' + kind + '",' + S + 'I:I,">0")';
    var marked = 'IF(' + (kind === 'easy' ? 'B9' : 'B10') + '>0,' + a + ',' + MARK[kind] + ')';
    return '=' + (leg ? 'IF(B4>0,' + marked + ',' + LEG + ')' : marked);
  }
  return [
    [null, 1, 'What', 'Value'],
    ['weight', 2, 'Body weight (lb)', num(o.weightLb)],
    ['mass', 3, 'Body mass (kg)', '=B2*' + LB_KG],
    ['leg', 4, 'Leg length (m)', num(o.legM)],
    ['err', 5, 'Contact error, each way', num(o.err == null ? ERR : o.err)],
    ['cadence', 6, 'The chosen cadence (spm)', num(o.cadence)],
    [null, 8, 'Step 4: easy and workout', ''],
    ['nEasy', 9, 'Easy stretches', '=COUNTIFS(' + S + 'B:B,"easy",' + S + 'I:I,">0")'],
    ['nWork', 10, 'Workout stretches', '=COUNTIFS(' + S + 'B:B,"workout",' + S + 'I:I,">0")'],
    ['vEasy', 11, 'Speed, easy (m/s)', avg('D', 'easy')],
    ['vWork', 12, 'Speed, workout (m/s)', avg('D', 'workout')],
    ['cEasy', 13, 'Cadence, easy (spm)', avg('E', 'easy')],
    ['cWork', 14, 'Cadence, workout (spm)', avg('E', 'workout')],
    ['kvEasy', 15, 'Vertical, easy (kN/m)', avg('L', 'easy')],
    ['kvWork', 16, 'Vertical, workout (kN/m)', avg('L', 'workout')],
    ['klEasy', 17, 'Leg, easy (kN/m)', avg('M', 'easy', true)],
    ['klWork', 18, 'Leg, workout (kN/m)', avg('M', 'workout', true)],
    ['rVert', 19, 'r, vertical, speed', '=IF(COUNT(' + S + 'L:L)>=3,CORREL(' + S + 'L:L,' + S + 'D:D),"needs 3 or more stretches")'],
    ['rLeg', 20, 'r, leg, speed', '=IF(B4>0,IF(COUNT(' + S + 'M:M)>=3,CORREL(' + S + 'M:M,' + S + 'D:D),"needs 3 or more stretches"),' + LEG + ')'],
    [null, 22, 'Step 5: one cadence', ''],
    ['oneN', 23, 'Stretches at it', "=COUNT('One cadence'!B:B)"],
    ['rBounce', 24, 'r, flight, bounce', '=IF(B23>=3,IF(AND(STDEV(\'One cadence\'!B:B)>0,STDEV(\'One cadence\'!C:C)>0),CORREL(\'One cadence\'!B:B,\'One cadence\'!C:C),"no spread to fit"),"needs 3 or more at B6")'],
    ['bounce', 25, 'Bounce per 10 ms (cm)', '=IF(B23>=3,IF(STDEV(\'One cadence\'!B:B)>0,10*SLOPE(\'One cadence\'!C:C,\'One cadence\'!B:B),"no spread to fit"),"needs 3 or more at B6")'],
    [null, 27, 'Steps 6 and 7', ''],
    ['klShort', 28, 'Leg, easy, contact short', avg('N', 'easy', true)],
    ['klLong', 29, 'Leg, easy, contact long', avg('O', 'easy', true)],
    ['sd', 30, 'Spread of easy (SD)', '=IF(B4>0,IF(COUNT(' + S + 'Q:Q)>=2,STDEV(' + S + 'Q:Q),' + MARK.easy + '),' + LEG + ')'],
    ['diff', 31, 'Workout minus easy', '=IF(COUNT(B17,B18)=2,B18-B17,IF(B4>0,"mark easy and workout rows",' + LEG + '))']
  ];
}
var AT = {};
results().forEach(function (x) { if (x[0]) AT[x[0]] = 'B' + x[1]; });

// Results formulas as they were before the waiting cells said what they wait
// for (2026-12-28), by row. A saved sheet still holding one of these exactly
// gets today's; a formula the learner changed is left alone.
var OLD_RESULTS = (function () {
  var S = 'Stretches!', o = {};
  function avg(c, kind) { return '=AVERAGEIFS(' + S + c + ':' + c + ',' + S + 'B:B,"' + kind + '",' + S + 'I:I,">0")'; }
  [[11, 'D', 'easy'], [12, 'D', 'workout'], [13, 'E', 'easy'], [14, 'E', 'workout'], [15, 'L', 'easy'], [16, 'L', 'workout'],
    [17, 'M', 'easy'], [18, 'M', 'workout'], [28, 'N', 'easy'], [29, 'O', 'easy']].forEach(function (x) { o[x[0]] = avg(x[1], x[2]); });
  o[19] = '=CORREL(' + S + 'L:L,' + S + 'D:D)';
  o[20] = '=CORREL(' + S + 'M:M,' + S + 'D:D)';
  o[24] = "=CORREL('One cadence'!B:B,'One cadence'!C:C)";
  o[25] = "=10*SLOPE('One cadence'!C:C,'One cadence'!B:B)";
  o[30] = '=STDEV(' + S + 'Q:Q)';
  o[31] = '=IF(AND(B9>0,B10>0),B18-B17,"")';
  return o;
})();

// A saved sheet's tabs ([{ name, cells }]) brought up to date in place.
// Returns how many cells changed.
function upgrade(tabs) {
  var t = tabs && tabs[2], cells = t && t.cells, n = 0;
  if (!Array.isArray(cells)) return 0;
  results().forEach(function (x) {
    var old = OLD_RESULTS[x[1]], row = cells[x[1] - 1];
    if (old && Array.isArray(row) && row[1] === old) { row[1] = x[3]; n++; }
  });
  return n;
}

// The lesson's made-up runner, from its widgetData: { runner: { label,
// weightLb, legM, rows } }, rows tab-separated, one stretch a line: date, kind,
// speed (m/s), cadence (spm), contact time (ms), vertical oscillation (cm).
// Null when there's nothing usable.
function example(data) {
  var x = data && typeof data === 'object' && !Array.isArray(data) ? data.runner : null;
  if (!x || typeof x !== 'object' || typeof x.rows !== 'string') return null;
  var rows = x.rows.replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim(); }).slice(0, MAX_ROWS).map(function (line) {
    var c = line.split('\t').map(function (s) { return s.trim().slice(0, 40); });
    return [c[0] || '', c[1] || '', pos(c[2]), pos(c[3]), pos(c[4]), pos(c[5])];
  }).filter(function (r) { return r[2] !== null && r[3] !== null && r[4] !== null; });
  if (!rows.length) return null;
  return { label: typeof x.label === 'string' && x.label.trim() ? x.label.trim().slice(0, 80) : 'The made-up runner',
    weightLb: pos(x.weightLb), legM: pos(x.legM), rows: rows };
}

// The stretches a runner's synced runs give: each steady run of 10 minutes or
// more with a pace, a cadence and a contact time, not a Lever run, not
// excluded in Training Analysis, and outdoors only when it's flat. A run is
// one stretch, its whole-run averages, with no kind: the learner marks easy
// and workout. The newest MAX_ROWS, oldest first. Returns { rows, runs, left }.
function fromRuns(runs) {
  var left = { short: 0, noContact: 0, noCadence: 0, lever: 0, excluded: 0, hilly: 0 }, keep = [];
  (runs || []).forEach(function (r) {
    if (!r || !pos(r.ts) || !pos(r.paceSec) || r.paceSec < 180 || r.paceSec > 1200) return;
    if (r._excl) { left.excluded++; return; }
    if (r.lever) { left.lever++; return; }
    if (!(pos(r.durSec) >= MIN_SEC)) { left.short++; return; }
    if (!pos(r.gct)) { left.noContact++; return; }
    if (!(pos(r.cadence) >= 100)) { left.noCadence++; return; }
    var indoor = /treadmill|virtual|indoor/i.test(r.type || '');
    var km = pos(r.distMi) ? r.distMi * 1.609344 : null;
    if (!indoor && km && r.ascentM != null && r.ascentM / km > CLIMB_M_PER_KM) { left.hilly++; return; }
    keep.push(r);
  });
  keep.sort(function (a, b) { return a.ts - b.ts; });
  if (keep.length > MAX_ROWS) keep = keep.slice(keep.length - MAX_ROWS);
  var rows = keep.map(function (r) {
    return [FH.dayText(r.ts), '', round(1609.344 / r.paceSec, 2), Math.round(r.cadence), Math.round(r.gct), pos(r.vo) ? round(r.vo, 1) : null];
  });
  return { rows: rows, runs: keep, left: left };
}

// The cadence with the most stretches within 2% of it (lib/force-hr.js's rule).
function commonCadence(rows) { return FH.commonValue(rows.map(function (r) { return r[3]; }), BAND, 0); }

// Leg stiffness in kN/m with contact time c (an expression, in s) and the
// row's own step time: the step time stays, so flight takes up the difference
// (a watch that misreads contact still counts steps right).
function legAt(i, c) {
  var T = '(60/E' + i + ')', L = 'Results!$B$4';
  return 'Results!$B$3*' + G + '*PI()*' + T + '/(2*' + c + ')/(' + L + '-SQRT(' + L + '^2-(D' + i + '*' + c + '/2)^2)+' + G + '*' + T + '*' + c + '/(2*PI())-' + G + '*' + c + '^2/8)/1000';
}

// The sheet: { tabs: [{ name, cells }], graphs }, cells as typed text.
// o: { rows, weightLb, legM, cadence, err }.
function build(o) {
  var rows = o.rows || [], n = rows.length;
  var a = [HEAD.slice()];
  rows.forEach(function (r, k) {
    var i = k + 2, cs = '(F' + i + '/1000*(1-Results!$B$5))', cl = '(F' + i + '/1000*(1+Results!$B$5))';
    a.push([r[0], r[1], r[2] ? paceText(r[2]) : '', num(r[2]), num(r[3]), num(r[4]), num(r[5]),
      '=IF(AND(E' + i + '>0,F' + i + '>0),60000/E' + i + '-F' + i + ',"")',
      '=IF(H' + i + '="","",IF(H' + i + '>0,PI()/2*(H' + i + '/F' + i + '+1),""))',
      '=IF(I' + i + '="","",100*' + G + '*(F' + i + '/1000)^2*(I' + i + '/PI()^2-1/8))',
      '=IF(OR(J' + i + '="",D' + i + '<=0,Results!$B$4<=0),"",100*(Results!$B$4-SQRT(Results!$B$4^2-(D' + i + '*F' + i + '/2000)^2))+J' + i + ')',
      '=IF(J' + i + '="","",I' + i + '*Results!$B$3*' + G + '/(J' + i + '/100)/1000)',
      '=IF(K' + i + '="","",I' + i + '*Results!$B$3*' + G + '/(K' + i + '/100)/1000)',
      '=IF(M' + i + '="","",' + legAt(i, cs) + ')',
      '=IF(M' + i + '="","",IF(60/E' + i + '<=' + cl + ',"",' + legAt(i, cl) + '))',
      '=IF(Results!$B$6>0,IF(AND(E' + i + '>0,G' + i + '>0,H' + i + '<>"",ABS(E' + i + '/Results!$B$6-1)<=' + BAND + '),"yes",""),"")',
      '=IF(AND(B' + i + '="easy",M' + i + '<>""),M' + i + ',"")']);
  });
  var b = [ONE_HEAD.slice()];
  for (var i = 2; i <= n + 1; i++) {
    b.push(['=IF(Stretches!$P' + i + '="yes",Stretches!A' + i + ',"")', '=IF(Stretches!$P' + i + '="yes",Stretches!H' + i + ',"")',
      '=IF(Stretches!$P' + i + '="yes",Stretches!G' + i + ',"")']);
  }
  var c = [];
  results(o).forEach(function (x) { while (c.length < x[1]) c.push([]); c[x[1] - 1] = x[3] === '' ? [x[2]] : [x[2], x[3]]; });
  var graphs = {};
  graphs[TABS[0]] = { x: COL.speed, ys: [COL.kVert, COL.kLeg], dots: true, fit: true };
  graphs[TABS[1]] = { x: 1, ys: [2], dots: true, fit: true };
  return { tabs: [{ name: TABS[0], cells: a }, { name: TABS[1], cells: b }, { name: TABS[2], cells: c }], graphs: graphs };
}

// The results' values from a computed sheet: { weight, mass, ... }, each a
// number, or null when the cell is empty, text or an error.
function read(values) {
  var t = values && values[2], out = {};
  results().forEach(function (x) {
    if (!x[0]) return;
    var row = t && t[x[1] - 1], v = row ? row[1] : null;
    out[x[0]] = typeof v === 'number' && isFinite(v) ? v : null;
  });
  return out;
}

// Step 7: 'within' when the workout's leg stiffness differs from the easy
// runs' by no more than their spread, 'beyond' when by more, null without
// three easy stretches and a workout one.
function verdict(v) {
  if (!v || !(v.nEasy >= 3) || !(v.nWork >= 1) || v.diff === null || v.sd === null) return null;
  return Math.abs(v.diff) <= v.sd ? 'within' : 'beyond';
}

// The method for one stretch, worked out directly, for the suite to check the
// sheet by. m kg, v m/s, cadence spm, tc s, L m: { tf, bw, dy, dL, kVert, kLeg } (SI, kN/m).
function morin(m, v, cadence, tc, L) {
  var T = 60 / cadence, tf = T - tc, bw = Math.PI / 2 * (tf / tc + 1), F = bw * m * G;
  var dy = F * tc * tc / (m * Math.PI * Math.PI) - G * tc * tc / 8;
  var dL = L - Math.sqrt(L * L - Math.pow(v * tc / 2, 2)) + dy;
  return { tf: tf, bw: bw, dy: dy, dL: dL, kVert: F / dy / 1000, kLeg: F / dL / 1000 };
}

var api = { TABS: TABS, HEAD: HEAD, COL: COL, ONE_HEAD: ONE_HEAD, MAX_ROWS: MAX_ROWS, BAND: BAND, ERR: ERR, LB_KG: LB_KG,
  results: results, AT: AT, upgrade: upgrade, OLD_RESULTS: OLD_RESULTS, example: example, fromRuns: fromRuns, commonCadence: commonCadence, build: build, read: read,
  verdict: verdict, morin: morin };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseStiffness = api;
})(this);
