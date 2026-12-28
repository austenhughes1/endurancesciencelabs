// ════════════════════════════════════════════════════════════════
// courses/stiffness.test.js
//
// Module 3 lesson 11's part C sheet (courses/lib/stiffness.js): the sheet it
// lays out, computed by the course's own spreadsheet (courses/lib/sheet.js),
// against Morin et al.'s method worked out directly; lesson 6's worked runner
// and its range; the runs a runner's sheet takes and leaves out; the cadence
// it picks; and what step 7's comparison is said to mean. Every stretch and
// run here is made up.
//   node courses/stiffness.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var K = require('./lib/stiffness.js');
var S = require('./lib/sheet.js');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function close(label, got, want, tol) {
  checks++;
  if (!(typeof got === 'number' && Math.abs(got - want) <= tol)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + want + ' ± ' + tol); }
}
function ok(label, cond) { checks++; if (!cond) { failures++; console.log('  FAIL ' + label); } }
function mean(a) { return a.reduce(function (s, x) { return s + x; }, 0) / a.length; }
function sd(a) { var m = mean(a); return Math.sqrt(a.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / (a.length - 1)); }
function correl(xs, ys) {
  var mx = mean(xs), my = mean(ys), sxy = 0, sxx = 0, syy = 0;
  xs.forEach(function (x, i) { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) * (x - mx); syy += (ys[i] - my) * (ys[i] - my); });
  return sxy / Math.sqrt(sxx * syy);
}
function slope(ys, xs) { var mx = mean(xs), my = mean(ys), sxy = 0, sxx = 0; xs.forEach(function (x, i) { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) * (x - mx); }); return sxy / sxx; }
function computed(sheet) { return S.compute({ tabs: sheet.tabs }); }
function cell(res, tab, a) { var p = S.parseAddr(a), row = res.values[tab][p.r]; return row ? row[p.c] : null; }

// ── lesson 6's worked runner: 70 kg, 4 m/s, 0.22 s contact, 0.12 s flight, 0.93 m leg ──
var W6 = 70 / K.LB_KG, CAD6 = 60 / 0.34;
var s6 = K.build({ rows: [['2026-10-01', 'easy', 4, CAD6, 220, 8.5]], weightLb: W6, legM: 0.93, cadence: 176 });
var r6 = computed(s6), v6 = K.read(r6.values);
close('lesson 6: flight time 120 ms', cell(r6, 0, 'H2'), 120, 1e-6);
close('lesson 6: peak force 2.43 BW', cell(r6, 0, 'I2'), 2.43, 0.005);
close('lesson 6: the body sinks 5.74 cm', cell(r6, 0, 'J2'), 5.74, 0.005);
close('lesson 6: the leg shortens 16.81 cm', cell(r6, 0, 'K2'), 16.81, 0.005);
close('lesson 6: vertical stiffness 29.0 kN/m', cell(r6, 0, 'L2'), 29.02, 0.01);
close('lesson 6: leg stiffness 9.92 kN/m', cell(r6, 0, 'M2'), 9.92, 0.005);
close('lesson 6: 7% shorter contact, 19% higher', v6.klShort / v6.klEasy - 1, 0.188, 0.001);
close('lesson 6: 7% longer contact, 15% lower', v6.klLong / v6.klEasy - 1, -0.151, 0.001);
var m6 = K.morin(70, 4, CAD6, 0.22, 0.93);
close('morin() agrees with the sheet: leg', m6.kLeg, cell(r6, 0, 'M2'), 1e-9);
close('morin() agrees with the sheet: vertical', m6.kVert, cell(r6, 0, 'L2'), 1e-9);

// ── made-up stretches: date, kind, speed, cadence, contact, vertical oscillation ──
var rows = [
  ['2026-10-01', 'easy', 3.00, 166, 262, 8.1], ['2026-10-03', 'easy', 3.02, 165, 258, 8.4], ['2026-10-05', 'Easy', 2.98, 167, 266, 7.9],
  ['2026-10-07', 'easy', 3.01, 166, 255, 8.6], ['2026-10-09', 'workout', 4.20, 176, 210, 9.3], ['2026-10-09', 'workout', 4.22, 177, 208, 9.4],
  ['2026-10-09', 'workout', 4.18, 175, 214, 9.1], ['2026-10-11', '', 3.30, 168, 248, 8.7], ['2026-10-12', '', 3.55, 170, 236, 9.0],
  ['2026-10-13', '', 3.31, 169, 250, 8.5], ['2026-10-14', 'easy', 2.99, 0, 260, 8.0]
];
var W = 154.3, MASS = W * K.LB_KG, LEG = 0.95, CAD = K.commonCadence(rows);
var sheet = K.build({ rows: rows, weightLb: W, legM: LEG, cadence: CAD });
var res = computed(sheet), got = K.read(res.values);

// ── the layout ──
eq('three tabs', sheet.tabs.map(function (t) { return t.name; }), ['Stretches', 'One cadence', 'Results']);
eq('the headings', sheet.tabs[0].cells[0], K.HEAD);
eq('a row: the data as typed, pace from speed', sheet.tabs[0].cells[1].slice(0, 7), ['2026-10-01', 'easy', '8:56', '3', '166', '262', '8.1']);
ok('every row of H to Q is a formula', sheet.tabs[0].cells.slice(1).every(function (r) { return r.slice(7).every(function (c) { return /^=/.test(c); }); }));
eq('One cadence: a row for every stretch', sheet.tabs[1].cells.length, rows.length + 1);
eq('Results: the settings', sheet.tabs[2].cells.slice(0, 6), [['What', 'Value'], ['Body weight (lb)', '154.3'], ['Body mass (kg)', '=B2*0.4536'], ['Leg length (m)', '0.95'], ['Contact error, each way', '0.07'], ['The chosen cadence (spm)', String(CAD)]]);
eq('AT names the cells', [K.AT.leg, K.AT.cadence, K.AT.klEasy, K.AT.sd, K.AT.diff], ['B4', 'B6', 'B17', 'B30', 'B31']);
eq('graphs: stiffness against speed, bounce against flight', [sheet.graphs.Stretches, sheet.graphs['One cadence']], [{ x: 3, ys: [11, 12], dots: true, fit: true }, { x: 1, ys: [2], dots: true, fit: true }]);
ok('no errors anywhere', res.values.every(function (t) { return t.every(function (r) { return (r || []).every(function (c) { return !(c && typeof c === 'object' && c.error); }); }); }));

// ── every row against the method worked out directly ──
var direct = rows.map(function (r) { return r[3] > 0 ? K.morin(MASS, r[2], r[3], r[4] / 1000, LEG) : null; });
direct.forEach(function (d, k) {
  var i = k + 2;
  if (!d) { eq('row ' + i + ': no cadence, nothing worked out', [cell(res, 0, 'H' + i), cell(res, 0, 'M' + i)], ['', '']); return; }
  close('row ' + i + ': flight', cell(res, 0, 'H' + i), d.tf * 1000, 1e-9);
  close('row ' + i + ': leg stiffness', cell(res, 0, 'M' + i), d.kLeg, 1e-9);
  close('row ' + i + ': vertical stiffness', cell(res, 0, 'L' + i), d.kVert, 1e-9);
});

// ── the results against direct sums ──
function pick(kind) { return rows.map(function (r, k) { return { r: r, d: direct[k] }; }).filter(function (x) { return x.d && x.r[1].toLowerCase() === kind; }); }
var easy = pick('easy'), work = pick('workout');
eq('counts: a row with no cadence isn’t one', [got.nEasy, got.nWork], [4, 3]);
close('easy speed', got.vEasy, mean(easy.map(function (x) { return x.r[2]; })), 1e-9);
close('workout cadence', got.cWork, mean(work.map(function (x) { return x.r[3]; })), 1e-9);
close('easy vertical stiffness', got.kvEasy, mean(easy.map(function (x) { return x.d.kVert; })), 1e-9);
close('workout leg stiffness', got.klWork, mean(work.map(function (x) { return x.d.kLeg; })), 1e-9);
var all = direct.filter(Boolean), allRows = rows.filter(function (r, k) { return direct[k]; });
close('r, vertical stiffness and speed', got.rVert, correl(all.map(function (d) { return d.kVert; }), allRows.map(function (r) { return r[2]; })), 1e-9);
close('r, leg stiffness and speed', got.rLeg, correl(all.map(function (d) { return d.kLeg; }), allRows.map(function (r) { return r[2]; })), 1e-9);
var at = rows.map(function (r, k) { return { r: r, d: direct[k] }; }).filter(function (x) { return x.d && x.r[5] > 0 && Math.abs(x.r[3] / CAD - 1) <= 0.02; });
eq('one cadence: the stretches within 2%', got.oneN, at.length);
close('r, flight and bounce', got.rBounce, correl(at.map(function (x) { return x.d.tf; }), at.map(function (x) { return x.r[5]; })), 1e-9);
close('bounce per 10 ms of flight', got.bounce, 10 * slope(at.map(function (x) { return x.r[5]; }), at.map(function (x) { return x.d.tf * 1000; })), 1e-9);
close('spread of easy leg stiffness', got.sd, sd(easy.map(function (x) { return x.d.kLeg; })), 1e-9);
close('workout minus easy', got.diff, got.klWork - got.klEasy, 1e-12);
ok('vertical stiffness rises with speed in these stretches', got.kvWork > got.kvEasy && got.rVert > 0.9);

// ── changing a setting ──
function withResult(sheet0, r, raw) { var c = JSON.parse(JSON.stringify(sheet0)); c.tabs[2].cells[r - 1][1] = raw; return K.read(computed(c).values); }
var noLeg = withResult(sheet, 4, '');
eq('no leg length: vertical stiffness, but no leg stiffness', [noLeg.kvEasy !== null, noLeg.klEasy, noLeg.sd, noLeg.diff], [true, null, null, null]);
var tenPct = withResult(sheet, 5, '0.1');
ok('a 10% error widens the range', tenPct.klShort > got.klShort && tenPct.klLong < got.klLong);
var heavier = withResult(sheet, 2, '176.4');
close('stiffness scales with body weight', heavier.klEasy / got.klEasy, 176.4 / 154.3, 1e-9);
var noCad = withResult(sheet, 6, '');
eq('no chosen cadence: no stretches at it', noCad.oneN, 0);

// ── step 7 ──
eq('within the spread', K.verdict({ nEasy: 4, nWork: 2, diff: 0.2, sd: 0.4 }), 'within');
eq('beyond the spread', K.verdict({ nEasy: 4, nWork: 2, diff: -0.9, sd: 0.4 }), 'beyond');
eq('two easy stretches aren’t enough', K.verdict({ nEasy: 2, nWork: 2, diff: 0.2, sd: 0.4 }), null);
eq('no workout, no verdict', K.verdict({ nEasy: 4, nWork: 0, diff: null, sd: 0.4 }), null);
eq('the made-up rows: within', K.verdict(got), Math.abs(got.diff) <= got.sd ? 'within' : 'beyond');

// ── the made-up runner from widgetData ──
var ex = K.example({ runner: { label: ' A runner ', weightLb: 150, legM: 0.9, rows: '2026-10-01\teasy\t3.0\t166\t262\t8.1\r\n\nbad\trow\n2026-10-02\t\t3.3\t168\t248\t' } });
eq('example: label, weight, leg', [ex.label, ex.weightLb, ex.legM], ['A runner', 150, 0.9]);
eq('example: rows, bad ones dropped, no oscillation kept as null', ex.rows, [['2026-10-01', 'easy', 3, 166, 262, 8.1], ['2026-10-02', '', 3.3, 168, 248, null]]);
eq('example: nothing usable', [K.example(null), K.example({ runner: { rows: 'x' } }), K.example([])], [null, null, null]);

// ── a runner's own runs ──
var DAY = 864e5, T0 = Date.UTC(2026, 9, 1, 12);
function run(i, o) { return Object.assign({ id: 'r' + i, ts: T0 + i * DAY, paceSec: 536, durSec: 2400, gct: 255, cadence: 167, vo: 8.4, type: 'running', distMi: 5, ascentM: 20 }, o || {}); }
var mine = K.fromRuns([run(1), run(2, { cadence: null }), run(3, { gct: null }), run(4, { durSec: 300 }), run(5, { lever: true }), run(6, { _excl: true }),
  run(7, { ascentM: 200 }), run(8, { type: 'treadmill_running', ascentM: 200 }), run(9, { vo: null }), run(10, { cadence: 84 })]);
eq('runs kept', mine.runs.map(function (r) { return r.id; }), ['r1', 'r8', 'r9']);
eq('runs left out, and why', mine.left, { short: 1, noContact: 1, noCadence: 2, lever: 1, excluded: 1, hilly: 1 });
eq('a run’s row: no kind, speed, cadence, contact, oscillation', mine.rows[0].slice(1), ['', 3, 167, 255, 8.4]);
eq('no oscillation stays empty', mine.rows[2][5], null);
var mineSheet = K.build({ rows: mine.rows, weightLb: null, legM: null, cadence: K.commonCadence(mine.rows) });
var mv = K.read(computed(mineSheet).values);
eq('own runs, nothing marked: no easy or workout', [mv.nEasy, mv.nWork, mv.kvEasy], [0, 0, null]);
eq('own runs: the cadence most share', mv.cadence, 167);

// Nothing marked yet, no leg length: the Results tab shows no errors, and each
// cell that's waiting says what it waits for.
function resultsCells(sheet) { var t = computed(sheet).values[2] || []; return t.map(function (row) { return row ? row[1] : null; }); }
function errorsIn(cells) { return cells.filter(function (v) { return v && typeof v === 'object' && v.error; }).length; }
var many = K.fromRuns([1, 2, 3, 4, 5, 6].map(function (i) { return run(i, { paceSec: 480 + i * 10, gct: 240 + i, cadence: 166 + (i % 2) }); }));
var bare = resultsCells(K.build({ rows: many.rows, weightLb: 150, legM: null, cadence: K.commonCadence(many.rows) }));
eq('own runs, nothing marked, no leg: no errors in Results', errorsIn(bare), 0);
eq('easy and workout cells ask for marks', [bare[10], bare[11], bare[14], bare[15]],
  ['mark easy rows in Stretches B', 'mark workout rows in Stretches B', 'mark easy rows in Stretches B', 'mark workout rows in Stretches B']);
eq('leg cells ask for the leg length', [bare[16], bare[17], bare[19], bare[27], bare[28], bare[29], bare[30]],
  ['type your leg length in B4', 'type your leg length in B4', 'type your leg length in B4', 'type your leg length in B4', 'type your leg length in B4', 'type your leg length in B4', 'type your leg length in B4']);
ok('vertical stiffness against speed still works unmarked', typeof bare[18] === 'number');
eq('one cadence, every bounce the same: says so', bare[23], 'no spread to fit');
var withLeg = resultsCells(K.build({ rows: many.rows, weightLb: 150, legM: 0.95, cadence: K.commonCadence(many.rows) }));
eq('with a leg length, still nothing marked: no errors', errorsIn(withLeg), 0);
eq('with a leg length: leg cells ask for marks', [withLeg[16], withLeg[27], withLeg[29], withLeg[30]],
  ['mark easy rows in Stretches B', 'mark easy rows in Stretches B', 'mark easy rows in Stretches B', 'mark easy and workout rows']);
ok('with a leg length: leg stiffness against speed works', typeof withLeg[19] === 'number');
var varied = K.fromRuns([1, 2, 3, 4, 5, 6].map(function (i) { return run(i, { paceSec: 480 + i * 10, gct: 240 + i, cadence: 166 + (i % 2), vo: 8 + i / 10 }); }));
var vr = K.read(computed(K.build({ rows: varied.rows, weightLb: 150, legM: 0.95, cadence: K.commonCadence(varied.rows) })).values);
ok('one cadence with varied bounce: r and slope are numbers', typeof vr.rBounce === 'number' && typeof vr.bounce === 'number');
var marked = many.rows.map(function (r, k) { return [r[0], k < 4 ? 'easy' : 'workout'].concat(r.slice(2)); });
var mk = K.read(computed(K.build({ rows: marked, weightLb: 150, legM: 0.95, cadence: K.commonCadence(marked) })).values);
eq('marked: counts', [mk.nEasy, mk.nWork], [4, 2]);
ok('marked: averages, spread and difference are numbers', [mk.kvEasy, mk.kvWork, mk.klEasy, mk.klWork, mk.klShort, mk.klLong, mk.sd, mk.diff].every(function (v) { return typeof v === 'number'; }));
var few = resultsCells(K.build({ rows: marked.slice(0, 2), weightLb: 150, legM: 0.95, cadence: 166 }));
eq('two stretches: the fits say they need three, no errors', [errorsIn(few), few[18], few[19]], [0, 'needs 3 or more stretches', 'needs 3 or more stretches']);

// A sheet saved with the old formulas: unchanged ones are brought up to date,
// one the learner edited is kept.
var savedTabs = K.build({ rows: many.rows, weightLb: 150, legM: null, cadence: 167 }).tabs;
Object.keys(K.OLD_RESULTS).forEach(function (r) { savedTabs[2].cells[r - 1][1] = K.OLD_RESULTS[r]; });
savedTabs[2].cells[29][1] = '=STDEV(Stretches!Q2:Q5)';
eq('old saved sheet: shows the errors this fixes', errorsIn(computed({ tabs: savedTabs }).values[2].map(function (row) { return row ? row[1] : null; })) > 0, true);
eq('upgrade: every unchanged old formula replaced, the edited one kept', K.upgrade(savedTabs), Object.keys(K.OLD_RESULTS).length - 1);
eq('upgrade: the learner’s own formula stays', savedTabs[2].cells[29][1], '=STDEV(Stretches!Q2:Q5)');
eq('upgrade: then no errors but the learner’s own', errorsIn(computed({ tabs: savedTabs }).values[2].map(function (row) { return row ? row[1] : null; })), 1);
eq('upgrade: a second time changes nothing', K.upgrade(savedTabs), 0);
eq('upgrade: nothing to upgrade', [K.upgrade(null), K.upgrade([])], [0, 0]);

// ── the cadence it picks ──
eq('the cadence most stretches share', K.commonCadence([[0, 0, 0, 166], [0, 0, 0, 167], [0, 0, 0, 165], [0, 0, 0, 178], [0, 0, 0, 180]]), 166);
eq('no cadences, none', K.commonCadence([]), null);

console.log((failures ? 'FAILED ' + failures + ' of ' : 'stiffness: all ') + checks + ' checks' + (failures ? '' : ' passed'));
process.exit(failures ? 1 : 0);
