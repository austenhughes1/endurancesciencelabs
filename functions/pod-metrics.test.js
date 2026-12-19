// ════════════════════════════════════════════════════════════════
// functions/pod-metrics.test.js
//
// The pod-run maths in functions/pod-metrics.js: flight % and flight ms from
// the pod's GCT and cadence, the data field's swing % converted to flight %,
// GCT symmetry, the run summary, the chart series and the lap rows. Pure:
// no Firebase. Run with plain node:
//
//   node functions/pod-metrics.test.js
//
// All values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var pm = require('./pod-metrics');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; console.log('  FAIL ' + label + ': got ' + a + ', want ' + b); }
}
function near(label, got, want, tol) {
  checks++;
  if (typeof got !== 'number' || Math.abs(got - want) > (tol || 1e-9)) { failures++; console.log('  FAIL ' + label + ': got ' + got + ', want ' + want); }
}
function section(name, fn) {
  console.log(name);
  try { fn(); } catch (e) { failures++; checks++; console.log('  FAIL threw: ' + (e && e.stack || e)); }
}
function r1(v) { return Math.round(v * 10) / 10; }

section('flight % = 100 × (1 − gct × cadence / 60000)', function () {
  near('240 ms at 180 spm -> 28 %', pm.flightPct(240, 180), 28);
  near('210 ms at 186 spm -> 34.9 %', pm.flightPct(210, 186), 34.9);
  near('300 ms at 160 spm -> 20 %', pm.flightPct(300, 160), 20);
  eq('no gct, no cadence, or 0 -> null', [pm.flightPct(null, 180), pm.flightPct(240, null), pm.flightPct(0, 180), pm.flightPct(240, 0)], [null, null, null, null]);
});

section('flight per step in ms = 60000 / cadence − gct', function () {
  near('240 ms at 180 spm -> 93.3 ms', pm.flightMs(240, 180), 60000 / 180 - 240);
  near('250 ms at 160 spm -> 125 ms', pm.flightMs(250, 160), 125);
  eq('missing -> null', [pm.flightMs(null, 180), pm.flightMs(240, undefined)], [null, null]);
  // flight ms over the step's time is flight %
  near('flight ms / step ms = flight %', 100 * pm.flightMs(232, 176) / (60000 / 176), pm.flightPct(232, 176));
});

section("the field's Flight Time is swing % of a stride: flight % = 2 × swingPct / 100 − 100", function () {
  near('66.5 % swing (stored 6650) -> 33 % flight', pm.flightFromSwing(6650), 33);
  near('64 % swing (stored 6400) -> 28 % flight', pm.flightFromSwing(6400), 28);
  near('50 % swing -> 0 % flight', pm.flightFromSwing(5000), 0);
  eq('missing -> null', pm.flightFromSwing(null), null);
  // The field writes (1 − gct × cadence / 120000) × 100 (tbrGarminIQView.mc); converted, that is exactly
  // the flight % computed from the same gct and cadence.
  [[240, 180], [210, 186], [262, 168], [199, 192]].forEach(function (p) {
    var swingX100 = (1 - p[0] * p[1] / 120000) * 100 * 100;
    near('the conversion is exact at ' + p[0] + ' ms, ' + p[1] + ' spm', pm.flightFromSwing(swingX100), pm.flightPct(p[0], p[1]), 1e-9);
  });
});

section('GCT symmetry = L / (L + R) × 100, 50 is even', function () {
  near('250 / 240', pm.symmetryPct(250, 240), 100 * 250 / 490);
  near('even', pm.symmetryPct(230, 230), 50);
  eq('a foot missing or 0 -> null', [pm.symmetryPct(250, null), pm.symmetryPct(0, 240)], [null, null]);
  eq('the pod GCT is the mean of both feet, both needed', [pm.podGct(250, 240), pm.podGct(250, null)], [245, null]);
});

section('running gate: cadence ≥ 140 spm and speed ≥ 2.0 m/s (where speed is known)', function () {
  eq('running', pm.running(170, 300), true);
  eq('cadence 139', pm.running(139, 300), false);
  eq('speed 1.99 m/s', pm.running(170, 199), false);
  eq('no speed (some treadmill runs)', pm.running(170, null), true);
  eq('no cadence', pm.running(null, 300), false);
});

// A made-up 6-bin series: two running bins with pods, one walking bin, one with only the left pod and the
// field's swing %, one pause, one with no pod cadence.
var SERIES = {
  podGctL: [250, 240, 400, 236, null, 230],
  podGctR: [240, 240, 410, null, null, 232],
  podCad: [176, 180, 110, 178, null, null],
  podSrc: [3, 3, 3, 1, null, 3],
  speed: [330, 340, 120, 335, null, 338],
  swingPct: [6720, 6800, null, 6650, null, 6700],
  formScore: [9500, 9240, null, 8800, null, 9100],
  gctBalL: [5104, 4998, null, 5050, null, null],
  gct: [262, 255, null, 250, null, 248],
  cadence: [176, 180, 110, 178, null, 179],
};

section('derive: flight from the pods while running, else from the field', function () {
  var d = pm.derive(SERIES);
  eq('length', d.len, 6);
  eq('pod GCT per bin', d.gct, [245, 240, 405, null, null, 231]);
  eq('flight source', d.flightSrc, ['pod', 'pod', null, 'field', null, 'field']);
  near('bin 0 flight %', d.flight[0], pm.flightPct(245, 176));
  near('bin 1 flight %', d.flight[1], 28);
  eq('walking bin has pods but no flight', [d.flight[2], d.flightMs[2]], [null, null]);
  near('one pod only: the field value, converted', d.flight[3], 33);
  eq('no flight ms from the field value', d.flightMs[3], null);
  near('no pod cadence: the field value, converted', d.flight[5], 34);
  eq('pause stays empty', [d.flight[4], d.sym[4], d.score[4]], [null, null, null]);
  near('pod symmetry', d.sym[0], 100 * 250 / 490);
  eq("Garmin's balance / 100", d.symGarmin.slice(0, 2), [51.04, 49.98]);
  eq('Form Score as stored / 100, never filled in', d.score, [95, 92.4, null, 88, null, 91]);
});

section('summary: the mean of the bins that have each value', function () {
  var s = pm.summary(SERIES);
  eq('gct L / R', [s.gctL, s.gctR], [r1((250 + 240 + 400 + 236 + 230) / 5), r1((240 + 240 + 410 + 232) / 4)]);
  eq('pod cadence', s.cad, r1((176 + 180 + 110 + 178) / 4));
  var d = pm.derive(SERIES);
  eq('flight', s.flight, r1((d.flight[0] + d.flight[1] + d.flight[3] + d.flight[5]) / 4));
  eq('score', s.score, r1((95 + 92.4 + 88 + 91) / 4));
  var sy = [0, 1, 2, 5].map(function (i) { return d.sym[i]; });
  eq('symmetry', s.sym, Math.round(sy.reduce(function (a, b) { return a + b; }, 0) / 4 * 100) / 100);
  eq('an empty series', pm.summary({}), { gctL: null, gctR: null, cad: null, sym: null, flight: null, score: null, dropped: { L: 0, R: 0 } });
});

section('podFields: hasPod on every file doc, the summary only with pod values', function () {
  eq('pod values', Object.keys(pm.podFields(SERIES)), ['hasPod', 'pod']);
  eq('pod values -> true', pm.podFields(SERIES).hasPod, true);
  eq('only the data field, no pods (a strap run)', pm.podFields({ podGctL: [null, null], podCad: [null, null], formScore: [9000, 9100] }), { hasPod: false });
  eq('no data field', pm.podFields({ hr: [140] }), { hasPod: false });
  eq('pod cadence alone counts', pm.podFields({ podCad: [null, 170] }).hasPod, true);
  eq('hasPodValues on a null series', pm.hasPodValues(null), false);
});

section('runType and lap types', function () {
  eq('types', ['treadmill_running', 'indoor_running', 'virtual_run', 'running', 'trail_running', null].map(pm.runType),
    ['treadmill', 'treadmill', 'treadmill', 'outdoor', 'outdoor', 'outdoor']);
  eq('lap types', [0, 1, 2, '1', null, '', 255, 'x'].map(pm.lapTypeName), ['easy', 'rep', 'one', 'rep', null, null, null, null]);
});

// Made-up: 30 bins at 180 spm (a step is 333 ms) and 4 m/s, L about 240 and R
// about 237, then walking. Bin 5 has both feet past a whole step; bin 10 a burst
// on the right pod; bin 11 the right foot past a whole step; bin 15 a low left
// reading; bins 20-24 a faster stretch, both feet shorter together.
var OUT = (function () {
  var o = { podGctL: [], podGctR: [], podCad: [], speed: [], swingPct: [] };
  for (var i = 0; i < 33; i++) {
    var walk = i >= 30, fast = i >= 20 && i <= 24;
    o.podGctL.push(walk ? 400 : fast ? 192 : 240 + i % 3);
    o.podGctR.push(walk ? 300 : fast ? 189 : 236 + (i % 2) * 2);
    o.podCad.push(walk ? 110 : 180);
    o.speed.push(walk ? 130 : 400);
    o.swingPct.push(6700);
  }
  o.podGctL[5] = 340; o.podGctR[5] = 338;
  o.podGctR[10] = 330;
  o.podGctR[11] = 345;
  o.podGctL[15] = 170;
  return o;
})();

section('readings left out: impossible contact, or one foot out of line with its neighbours', function () {
  var outs = pm.podOutliers(OUT.podGctL, OUT.podGctR, OUT.podCad, OUT.speed);
  var hit = []; outs.forEach(function (o, i) { if (o) hit.push(i + ':' + o); });
  eq('the bins and feet left out', hit, ['5:LR', '10:R', '11:R', '15:L']);
  eq('a faster stretch moves both feet: kept', outs.slice(19, 26), [null, null, null, null, null, null, null]);
  eq('walking is left as recorded', outs.slice(30), [null, null, null]);
  var d = pm.derive(OUT);
  eq('the dropped foot is null, the other kept', [d.gctL[10], d.gctR[10], d.gctL[15], d.gctR[15]], [OUT.podGctL[10], null, null, OUT.podGctR[15]]);
  eq('no balance, pod GCT or flight in a bin with a foot left out, not even the field\'s', [d.sym[10], d.gct[10], d.flight[10], d.flightSrc[10]], [null, null, null, null]);
  eq('pod cadence is kept', d.cad[10], 180);
  eq('counts per foot', d.dropped, { L: 2, R: 3 });
  var s = pm.summary(OUT);
  eq('the summary carries the counts', s.dropped, { L: 2, R: 3 });
  var keptR = OUT.podGctR.filter(function (v, i) { return [5, 10, 11].indexOf(i) < 0; });
  eq('averages skip what was left out', s.gctR, r1(keptR.reduce(function (a, b) { return a + b; }, 0) / keptR.length));
  var shift = pm.podOutliers(OUT.podGctL.map(function (v, i) { return i === 10 ? 275 : v; }), OUT.podGctR.map(function (v, i) { return i === 10 ? 205 : v; }), OUT.podCad, OUT.speed);
  eq('balance 7 points off, but each foot only about 14 % from its neighbours: kept', shift[10], null);
  eq('a check needs four running neighbours', pm.podOutliers([240, 240, 170], [236, 236, 236], [180, 180, 180], [400, 400, 400]), [null, null, null]);
  eq('even then, a foot past a whole step is left out', pm.podOutliers([240, 240, 340], [236, 236, 236], [180, 180, 180], [400, 400, 400]), [null, null, 'L']);
});

section('readings left out second by second: one foot out of line, not both together', function () {
  // Made-up: 80 s at 190 spm and 4.5 m/s, L about 185 and R about 170; then
  // from second 50 a faster stretch, both feet 25 % shorter at once; then walking.
  var L = [], R = [], C = [], V = [];
  for (var i = 0; i < 90; i++) {
    var fast = i >= 50 && i < 80, walk = i >= 80;
    L.push(walk ? 420 : Math.round((185 + i % 4) * (fast ? 0.75 : 1)));
    R.push(walk ? 300 : Math.round((170 + i % 3) * (fast ? 0.75 : 1)));
    C.push(walk ? 110 : 190); V.push(walk ? 130 : 450);
  }
  R[10] = 120;   // a stride at the toe-off floor
  R[20] = 430;   // toe-off found late
  R[25] = 0;     // no plausible stride that second
  L[30] = 262;   // a single high second on the left
  var outs = pm.podSecondOutliers(L, R, C, V);
  var hit = []; outs.forEach(function (o, i) { if (o) hit.push(i + ':' + o); });
  eq('the seconds and feet left out', hit, ['10:R', '20:R', '30:L']);
  eq('both feet 25 % shorter together, right at the change: kept', outs.slice(48, 56), [null, null, null, null, null, null, null, null]);
  eq('an empty second is not counted', outs[25], null);
  eq('walking is left as recorded', outs.slice(80), new Array(10).fill(null));
  eq('fewer than ten neighbours: no check', pm.podSecondOutliers([185, 185, 120], [170, 170, 170], [190, 190, 190], [450, 450, 450]), [null, null, null]);
});

var DOC = {
  activityId: '9001', startTs: 1800000000000, subType: 'treadmill_running', title: 'Made-up intervals',
  deviceName: 'Forerunner 000', distM: 1500, durSec: 30, step: 5, n: 6, series: SERIES,
  laps: [
    { startSec: 0, durSec: 10, distM: 500, lapPodGct: 245, lapFormScore: 94.5, lapType: 1 },
    { startSec: 10, durSec: 10, distM: 300, lapPodGct: null, lapFormScore: null, lapType: 0 },
    { startSec: 20, durSec: 10, distM: 700, lapPodGct: 231, lapFormScore: 91, lapType: 2 },
  ],
  session: { avgHr: 150, formDrift: -1.2, repDrift: 0.4, recoveryDrift: null, easyDrift: 2.5 },
};

section('lap rows: window to the next lap, pod GCT, flight % and pod cadence from the bins in it', function () {
  var laps = pm.lapRows(DOC, pm.derive(SERIES));
  var d = pm.derive(SERIES);
  eq('lap 1', laps[0], { lap: 1, type: 'rep', startSec: 0, endSec: 10, durSec: 10, distM: 500, podGct: r1(((250 + 240) / 2 + 240) / 2), cad: 178, formScore: 94.5,
    flight: r1((d.flight[0] + d.flight[1]) / 2) });
  eq('lap pod GCT from the bins, not the field (the walking bin counts; a one-pod bin has none)', [laps[1].podGct, laps[2].podGct], [405, 231]);
  eq('a lap without a start keeps the field\'s pod GCT', pm.lapRows({ step: 5, laps: [{ durSec: 5, lapPodGct: 250 }] }, d)[0].podGct, 250);
  eq('lap 2: pod cadence over every bin with one, the walking bin too (as the summary)', laps[1].cad, r1((110 + 178) / 2));
  eq('lap 3: no pod cadence in its bins', laps[2].cad, null);
  eq('a lap without a start has no cadence', pm.lapRows({ step: 5, laps: [{ durSec: 5 }] }, d)[0].cad, null);
  eq('lap 2: walking and the one-pod bin', [laps[1].type, laps[1].flight, laps[1].endSec], ['easy', 33, 20]);
  eq('lap 3 runs to the end of the series', [laps[2].type, laps[2].endSec, laps[2].flight], ['one', 30, 34]);
  eq('a lap without a start has no flight', pm.lapRows({ step: 5, laps: [{ durSec: 5 }] }, d)[0].flight, null);
});

section('detail: what the charts get', function () {
  var x = pm.detail(DOC);
  eq('identity', [x.activityId, x.type, x.step, x.n, x.title, x.deviceName], ['9001', 'treadmill', 5, 6, 'Made-up intervals', 'Forerunner 000']);
  eq('drifts', x.drifts, { form: -1.2, rep: 0.4, recovery: null, easy: 2.5 });
  eq('series keys', Object.keys(x.series), ['gctL', 'gctR', 'gctGarmin', 'cad', 'cadGarmin', 'sym', 'symGarmin', 'flight', 'flightMs', 'flightSrc', 'score', 'speed']);
  eq("Garmin's own GCT and cadence as references", [x.series.gctGarmin, x.series.cadGarmin], [SERIES.gct, SERIES.cadence]);
  eq('flight rounded to 0.1 %', x.series.flight, [r1(pm.flightPct(245, 176)), 28, null, 33, null, 34]);
  eq('the summary comes from the series, never the stored one', pm.detail(Object.assign({}, DOC, { pod: { score: 1 } })).pod, pm.summary(SERIES));
  eq('laps', x.laps.length, 3);
});

section('row: one table row', function () {
  var r = pm.row('u-a', DOC, pm.summary(SERIES));
  eq('row', Object.keys(r), ['uid', 'activityId', 'startTs', 'type', 'deviceName', 'distM', 'durSec', 'gctL', 'gctR', 'cad', 'sym', 'flight', 'score', 'drifts']);
  eq('values', [r.uid, r.type, r.distM, r.durSec, r.drifts.easy], ['u-a', 'treadmill', 1500, 30, 2.5]);
  eq('no summary -> nulls', pm.row('u-a', { activityId: 1 }, null).gctL, null);
});

console.log('\n' + checks + ' checks, ' + (checks - failures) + ' passed, ' + failures + ' failed');
if (failures) process.exit(1);
