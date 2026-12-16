// ════════════════════════════════════════════════════════════════
// courses/metric-table.test.js
//
// The metric-table widget's arithmetic (courses/lib/metric-table.js): which
// runs count as repeats, the span it suggests, and the SD and MDC95 against
// hand-worked numbers. Every run here is made up.
//   node courses/metric-table.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var M = require('./lib/metric-table.js');

var failures = 0, checks = 0;
function close(label, got, want, tol) {
  checks++;
  if (!(typeof got === 'number' && Math.abs(got - want) <= tol)) { failures++; console.log('  FAIL ' + label + ': got ' + got + ', want ' + want + ' ± ' + tol); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function ids(list) { return list.map(function (r) { return r.id; }); }

var NOW = new Date(2026, 5, 15, 18, 0).getTime();
function run(daysAgo, over) {
  var d = new Date(2026, 5, 15 - daysAgo, 7, 0);
  return Object.assign({ id: 'r' + daysAgo, ts: d.getTime(), type: 'Running', paceSec: 420, durSec: 2400,
    cadence: 180, gct: 240, vo: 8, vratio: 6.4, stride: 1.25, gctBalL: 50.2 }, over || {});
}
function many(from, n, step, over) { var out = []; for (var i = 0; i < n; i++) out.push(run(from + i * step, over)); return out; }
var TM = { type: 'Treadmill Running', paceSec: 390 };

// ── SD and MDC95, by hand: 178 180 182 179 181 -> mean 180, SS 10, SD sqrt(10/4) ──
var s = M.stats([178, 180, 182, 179, 181]);
eq('n', s.n, 5);
close('mean', s.mean, 180, 1e-12);
close('sample SD (n - 1)', s.sd, Math.sqrt(2.5), 1e-12);
close('MDC95 = 1.96 x sqrt 2 x SD', s.mdc, 4.3827, 0.0001);
eq('a missing value is not a zero', M.stats([null, 178, 180, 182, 179, 181]).n, 5);
eq('four days: a mean but no SD', [M.stats([1, 2, 3, 4]).mean, M.stats([1, 2, 3, 4]).sd, M.stats([1, 2, 3, 4]).mdc], [2.5, null, null]);
eq('no values', M.stats([null, null]), { n: 0, mean: null, sd: null, mdc: null });

// ── which runs can be repeats ──
eq('surfaces', [run(1), run(1, TM), run(1, { type: 'Treadmill Running', lever: true }), run(1, { type: 'Track Running' })].map(M.surfaceOf),
  ['outdoor', 'treadmill', 'lever', 'outdoor']);
var base = many(1, 6, 1);
eq('short, excluded, paceless and cadence-less runs are left out', ids(M.usable(base.concat([
  run(20, { durSec: 599 }), run(21, { _excl: true }), run(22, { paceSec: null }), run(23, { cadence: null })]))), ids(base));
eq('ten minutes is long enough', M.usable([run(1, { durSec: 600 })]).length, 1);
eq('with five days of contact time, a run without it is left out', M.usable(base.concat([run(9, { gct: null })])).length, 6);
eq('without five days of it, cadence-only runs stay', M.usable(many(1, 4, 1).concat(many(5, 6, 1, { gct: null }))).length, 10);

var morning = run(3, { id: 'short', durSec: 900 }), noon = run(3, { id: 'long', durSec: 3000 });
noon.ts += 5 * 36e5;
eq('one run a day, the longest; newest first', ids(M.oneADay([run(4), morning, noon, run(2)])), ['r2', 'long', 'r4']);

var sel = { surface: 'outdoor', paceSec: 420, band: 10 };
eq('the pace band includes its edges', ids(M.matching([run(1, { paceSec: 430 }), run(2, { paceSec: 410 }), run(3, { paceSec: 431 }), run(4, { paceSec: 409 })], sel)), ['r1', 'r2']);
eq('both dates are included', ids(M.matching(many(1, 6, 1), Object.assign({ from: '2026-06-11', to: '2026-06-13' }, sel))), ['r2', 'r3', 'r4']);
eq('another surface never matches', M.matching([run(1, { type: 'Treadmill Running' })], sel).length, 0);

// ── the span ──
eq('the shortest recent span with ten days', M.spanFor(many(1, 30, 2), sel, 10), { from: '2026-05-27', to: '2026-06-14', days: 10 });
eq('fewer than asked: all of them', M.spanFor(many(1, 7, 1), sel, 10).days, 7);
eq('nothing matches', M.spanFor([], sel, 10), null);
[5, 10, 20].forEach(function (n) {
  var pool = many(1, 40, 2), x = M.suggest(pool, n, 10, NOW);
  eq('the suggested span holds exactly ' + n, M.matching(pool, x).length, n);
});

// ── what is suggested ──
eq('no runs', M.suggest([], 10, 10, NOW), null);
eq('four days are not enough', M.suggest(many(1, 4, 1), 10, 10, NOW), null);
eq('the crowded pace, not the odd one', M.suggest(many(1, 10, 2).concat(many(2, 5, 2, { paceSec: 500 })), 10, 10, NOW).paceSec, 420);
eq('a treadmill with as many days wins', M.suggest(many(1, 10, 1).concat(many(1, 10, 4, TM)), 10, 10, NOW).surface, 'treadmill');
eq('but not from last winter', M.suggest(many(1, 10, 1).concat(many(150, 10, 1, TM)), 10, 10, NOW).surface, 'outdoor');
eq('nor with fewer days', M.suggest(many(1, 10, 1).concat(many(1, 6, 1, TM)), 10, 10, NOW).surface, 'outdoor');
eq('Lever runs are never suggested', M.suggest(many(1, 12, 1, { type: 'Treadmill Running', lever: true }), 10, 10, NOW), null);
// Paces 380..398 in steps of 2: only a middle pace has all ten within 10 s either way.
var spread = many(1, 10, 1).map(function (r, i) { r.paceSec = 380 + 2 * i; return r; });
var sp = M.suggest(spread, 10, 10, NOW);
eq('the pace sits in the middle of its runs', [sp.paceSec >= 388 && sp.paceSec <= 390, M.matching(spread, sp).length], [true, 10]);

// ── the table ──
var five = [178, 180, 182, 179, 181].map(function (c, i) { return run(i + 1, { cadence: c, gctBalL: i < 2 ? null : 50 + i }); });
var t = M.rows(five);
eq('six rows without pods, in the lesson\'s order', t.map(function (r) { return r.label; }),
  ['Cadence', 'Contact time', 'Vertical oscillation', 'Vertical ratio', 'Step length', 'Contact-time balance']);
close('cadence SD', t[0].sd, 1.5811, 0.0001);
eq('identical days have no noise', [t[1].sd, t[1].mdc], [0, 0]);
eq('each row counts its own days', [t[5].n, t[5].sd], [3, null]);

// ── pods ──
var podded = many(1, 5, 1);
podded[0].garminActivityId = '77';
M.joinPods(podded, [{ activityId: '77', startTs: 1, gctL: 230, gctR: 234, cad: 181, sym: 49.6, flight: 30, score: 92 },
  { activityId: '78', startTs: podded[1].ts + 59000, gctL: 231, gctR: 235, cad: 181, sym: 49.6, flight: 30, score: null },
  { activityId: '79', startTs: podded[2].ts + 61000, gctL: 232, gctR: 236, cad: 181, sym: 49.6, flight: 30, score: 90 }]);
eq('joined by id, else by a start within a minute', podded.map(function (r) { return r.pod ? r.pod.activityId : null; }), ['77', '78', null, null, null]);
var pt = M.rows(podded);
eq('pod rows follow the watch\'s', [pt.length, pt[6].label, pt[6].n, pt[11].n], [12, 'Pod contact time, left', 2, 1]);
eq('no pod data at all is fine', M.joinPods([run(1)], null)[0].pod, null);

// ── what makes them not repeats ──
eq('one watch, strap always on', M.mixed(many(1, 5, 1, { deviceName: 'Watch A' })), { devices: ['Watch A'], noBalance: 0 });
eq('two recorders', M.mixed([run(1, { deviceName: 'Watch B' }), run(2, { source: 'coros' })]).devices, ['COROS', 'Watch B']);
eq('a strap on only some', M.mixed(five).noBalance, 2);
eq('never a strap is not a mix', M.mixed(many(1, 5, 1, { gctBalL: null })).noBalance, 0);

// ── the Garmin credit ──
eq('each Garmin model once; other sources none', M.garminNames([run(1, { source: 'garmin', deviceName: 'Garmin Watch A' }), run(2, { source: 'garmin', deviceName: 'Watch A' }),
  run(3, { source: 'garmin', deviceName: 'unknown' }), run(4, { source: 'coros', deviceName: 'Watch C' })]), ['Garmin', 'Garmin Watch A']);

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
