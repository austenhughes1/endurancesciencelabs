// ════════════════════════════════════════════════════════════════
// courses/force-curve.test.js
//
// The force-curve-check widget's arithmetic (courses/lib/force-curve.js):
// pasting, the trapezoid sums against hand-worked numbers and against a
// half-sine worked out exactly, both starting speeds, the steady-running
// checks, the Part 2 line, and the notes an answer gets. Every curve here is
// made up; the two Part 2 tables are the published averages the lesson uses.
//   node courses/force-curve.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var F = require('./lib/force-curve.js');
var g = F.G;

var failures = 0, checks = 0;
function close(label, got, want, tol) {
  checks++;
  if (!(typeof got === 'number' && Math.abs(got - want) <= tol)) { failures++; console.log('  FAIL ' + label + ': got ' + got + ', want ' + want + ' ± ' + tol); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function ok(label, cond) { checks++; if (!cond) { failures++; console.log('  FAIL ' + label); } }

// ── pasting ───────────────────────────────────────────────────────
var p = F.parseRows('time_ms\tFz\n0\t0\n4\t0.55\n\n8\t1.2\n');
eq('tab-separated with a header', p.rows, [[0, 0], [4, 0.55], [8, 1.2]]);
eq('the header is counted as skipped', p.skipped, 1);
eq('semicolons with decimal commas', F.parseRows('0;0\n4,5;0,55').rows, [[0, 0], [4.5, 0.55]]);
eq('a spreadsheet copy with decimal commas', F.parseRows('4,5\t0,55').rows, [[4.5, 0.55]]);
eq('commas between cells', F.parseRows('0, 0\n4.5, 0.55, -0.1').rows, [[0, 0], [4.5, 0.55, -0.1]]);
eq('spaces between cells', F.parseRows('  0   0\n4.5 0.55').rows, [[0, 0], [4.5, 0.55]]);
eq('exponents', F.parseRows('1e-3\t2.5E2').rows, [[0.001, 250]]);
eq('a line with one number is skipped', F.parseRows('12\n0\t1').skipped, 1);
eq('a line with a word is skipped', F.parseRows('0\tabc\n0\t1').rows, [[0, 1]]);
eq('nothing pasted', F.parseRows(''), { rows: [], skipped: 0, error: null });
var big = []; for (var i = 0; i <= F.MAX_ROWS; i++) big.push(i + '\t1');
ok('too many rows is refused', !!F.parseRows(big.join('\n')).error);

// ── points: units, order, sign ────────────────────────────────────
var pts = F.points([[8, 1], [0, 0], [4, 2]], 1, { time: 'ms', force: 'bw', mass: 70 });
eq('sorted by time', pts.map(function (x) { return x.t; }), [0, 0.004, 0.008]);
close('body weights to newtons', pts[1].f, 2 * 70 * g, 1e-9);
ok('says when it had to sort', pts.reordered === true);
ok('in order already', F.points([[0, 0], [1, 1]], 1, { time: 's', force: 'n', mass: 70 }).reordered === false);
eq('newtons stay newtons, seconds stay seconds', F.points([[0.1, 500]], 1, { time: 's', force: 'n', mass: 70 }), (function () { var a = [{ t: 0.1, f: 500 }]; a.reordered = false; return a; })());
eq('braking drawn upward is flipped', F.points([[0, 0.3]], 1, { time: 'ms', force: 'bw', mass: 1, flip: true })[0].f, -0.3 * g);
eq('third column, rows without one are left out', F.points([[0, 1, 0.1], [4, 2]], 2, { time: 'ms', force: 'n', mass: 1 }).length, 1);

// ── the trapezoid rule, by hand ───────────────────────────────────
eq('running total', F.runningTotal([0, 1, 3], [2, 4, 0]), [0, 3, 7]);

// Three points, 0.1 s apart: 0, 3 and 1 body weights, 50 kg. Accelerations
// -9.81, 19.62, 0. Speed so far: 0, 0.4905, 1.4715. Height from a standing
// start: 0, 0.024525, 0.122625. Impulse: (0 + 3W)/2 x 0.1 + (3W + W)/2 x 0.1 = 0.35 W.
function bw(rows, mass) { return F.points(rows, 1, { time: 's', force: 'bw', mass: mass }); }
var v = F.vertical(bw([[0, 0], [0.1, 3], [0.2, 1]], 50), { mass: 50, stepTime: 0.35, start: 'exact' });
ok('ok', v.ok);
close('contact time', v.contact, 0.2, 1e-12);
close('speed so far, row 2', v.dv[1], 0.4905, 1e-12);
close('change in vertical speed', v.change, 1.4715, 1e-12);
close('height from a standing start', v.h0[2], 0.122625, 1e-12);
close('vertical impulse', v.impulse, 0.35 * 50 * g, 1e-9);
close('with body weight left in', v.noWeight, 1.4715 + g * 0.2, 1e-12);
close('simple start: minus half the change', v.starts.simple, -0.73575, 1e-12);
// exact: -(0.122625 + 1.4715 x 0.15 - 9.81 x 0.15^2 / 2) / 0.35
close('exact start', v.starts.exact, -0.2329875 / 0.35, 1e-12);
eq('the exact start is the one used', v.start, 'exact');
close('flight time', v.flight, 0.15, 1e-12);
// After the whole step, contact then flight, the body is back where it started.
var pe = v.paths.exact;
close('back at the same height after the step', pe.end + pe.takeoff * v.flight - g * v.flight * v.flight / 2, 0, 1e-12);
close('take-off speed', pe.takeoff, v.starts.exact + 1.4715, 1e-12);
close('height with the start, row 2', pe.h[1], 0.024525 + v.starts.exact * 0.1, 1e-12);
close('Rule 1: impulse against body weight x step time', v.rule1.diff, 0, 1e-12);
ok('Rule 1 passes', v.rule1.ok);
close('Rule 1: the vertical speed change a steady step needs', v.rule1.dvWant, g * 0.15, 1e-12);

var v2 = F.vertical(bw([[0, 0], [0.1, 3], [0.2, 1]], 50), { mass: 50, start: 'exact' });
eq('without a step time: no exact start, no Rule 1', [v2.starts.exact, v2.start, v2.rule1], [null, 'simple', null]);
var v3 = F.vertical(bw([[0, 0], [0.1, 3], [0.2, 1]], 50), { mass: 50, stepTime: 0.15, start: 'exact' });
ok('a step time shorter than the contact is a problem', /shorter/.test(v3.problem) && v3.starts.exact === null && v3.start === 'simple');
ok('no mass', F.vertical(bw([[0, 0], [0.1, 1], [0.2, 0]], 50), { mass: 0 }).reason === 'mass');
ok('two points are not enough', F.vertical(bw([[0, 0], [0.1, 1]], 50), { mass: 50 }).reason === 'few');
ok('all at one time', F.vertical(bw([[0, 0], [0, 1], [0, 0]], 50), { mass: 50 }).reason === 'time');
var off = F.vertical(bw([[0.5, 0], [0.6, 3], [0.7, 1]], 50), { mass: 50, stepTime: 0.35 });
close('times that start late are counted from the first point', off.contact, 0.2, 1e-12);
close('the same change from a late start', off.change, 1.4715, 1e-9);

// ── a half-sine, worked out exactly ───────────────────────────────
// F = A sin(pi t / tc) body weights, tc 0.2 s, step 0.32 s, A chosen so
// Rule 1 holds: A x 2 tc / pi = T. Speed change g (T - tc); symmetric, so
// both starts are -g (T - tc) / 2; lowest at mid-contact.
var tc = 0.2, T = 0.32, A = Math.PI * T / (2 * tc), rows = [];
for (var k = 0; k <= 200; k++) rows.push([k, A * Math.sin(Math.PI * k / 200)]);       // every 1 ms
var hs = F.vertical(F.points(rows, 1, { time: 'ms', force: 'bw', mass: 64 }), { mass: 64, stepTime: T, start: 'exact' });
close('half-sine: speed change', hs.change, g * (T - tc), 2e-4);
close('half-sine: simple start', hs.starts.simple, -g * (T - tc) / 2, 1e-4);
close('half-sine: exact start, the same for a symmetric curve', hs.starts.exact, -g * (T - tc) / 2, 1e-4);
var v0 = -g * (T - tc) / 2, mid = tc / 2;
var lowest = v0 * mid + g * (A * tc / Math.PI * (mid - tc / Math.PI * Math.sin(Math.PI * mid / tc)) - mid * mid / 2);
close('half-sine: how far it sinks', hs.path.sink, -lowest, 2e-5);
close('half-sine: lowest at mid-contact', hs.path.lowAt, mid, 1e-9);
close('half-sine: ends at the height it started', hs.path.end, 0, 2e-5);
close('half-sine: Rule 1', hs.rule1.diff, 0, 1e-4);

// ── forward-and-back ──────────────────────────────────────────────
// One slice that crosses zero: -1 to 3 m/s² over 1 s crosses at 0.25 s.
var x1 = F.foreAft([{ t: 0, f: -1 }, { t: 1, f: 3 }, { t: 2, f: 3 }], { mass: 1 });
close('split at the crossing: braking', x1.braking, 0.125, 1e-12);
close('split at the crossing: push-off', x1.pushOff, 1.125 + 3, 1e-12);
close('the difference is the running total', x1.diff, 4, 1e-12);
close('slice by slice: braking', x1.bySlice.braking, 0, 1e-12);
close('slice by slice: push-off', x1.bySlice.pushOff, 4, 1e-12);
// A full sine, braking first: -B sin(2 pi t / tc) body weights. Braking and
// push-off are each g B tc / pi and cancel.
var B = 0.4, fa = [];
for (k = 0; k <= 200; k++) fa.push([k, -B * Math.sin(2 * Math.PI * k / 200)]);
var s = F.foreAft(F.points(fa, 1, { time: 'ms', force: 'bw', mass: 64 }), { mass: 64 });
close('sine: braking (the trapezoid rule is off by about 0.01% at 1 ms)', s.braking, g * B * tc / Math.PI, 5e-5);
close('sine: push-off', s.pushOff, g * B * tc / Math.PI, 5e-5);
close('sine: difference', s.diff, 0, 1e-9);
ok('sine: Rule 2 passes', s.rule2.ok);
// The same curve shifted up 0.02 body weights: the difference is g x 0.02 x tc.
var up = F.foreAft(F.points(fa.map(function (r) { return [r[0], r[1] + 0.02]; }), 1, { time: 'ms', force: 'bw', mass: 64 }), { mass: 64 });
close('shifted up: difference', up.diff, g * 0.02 * tc, 1e-9);
ok('shifted up: Rule 2 fails', !up.rule2.ok);
// Drawn the other way up and flipped back, it's the same.
var flipped = F.foreAft(F.points(fa.map(function (r) { return [r[0], -r[1]]; }), 1, { time: 'ms', force: 'bw', mass: 64, flip: true }), { mass: 64 });
close('braking drawn upward, flipped', flipped.braking, s.braking, 1e-12);
ok('no mass', F.foreAft([{ t: 0, f: 0 }, { t: 1, f: 1 }, { t: 2, f: 0 }], { mass: null }).reason === 'mass');
// Rule 2 at its edge: a steady 0.015 m/s² over 2 s leaves 0.03 m/s and passes; 0.03 m/s² leaves 0.06 and doesn't.
function steady(a) { return F.foreAft([{ t: 0, f: a }, { t: 1, f: a }, { t: 2, f: a }], { mass: 1 }).rule2.ok; }
eq('0.03 m/s apart passes, 0.06 does not', [steady(0.015), steady(0.03)], [true, false]);

// ── warnings ──────────────────────────────────────────────────────
var wRows = [[0, 0], [0.1, 2], [0.2, 0]];
ok('times that look like seconds', F.warnings(wRows, { time: 'ms' }, null, null).some(function (w) { return /seconds/.test(w); }));
ok('times that look like milliseconds', F.warnings([[0, 0], [100, 2], [200, 0]], { time: 's' }, null, null).some(function (w) { return /milliseconds/.test(w); }));
var vb = F.vertical(F.points([[0, 0], [100, 1500], [200, 0]], 1, { time: 'ms', force: 'bw', mass: 60 }), { mass: 60 });
ok('newtons read as body weights', F.warnings([[0, 0], [100, 1500], [200, 0]], { time: 'ms', force: 'bw' }, vb, null).some(function (w) { return /probably in newtons/.test(w); }));
var vn = F.vertical(F.points([[0, 0], [100, 2.5], [200, 0]], 1, { time: 'ms', force: 'n', mass: 60 }), { mass: 60 });
ok('body weights read as newtons', F.warnings([[0, 0], [100, 2.5], [200, 0]], { time: 'ms', force: 'n' }, vn, null).some(function (w) { return /in body weights/.test(w); }));
var fu = F.foreAft(F.points(fa.map(function (r) { return [r[0], -r[1]]; }), 1, { time: 'ms', force: 'bw', mass: 64 }), { mass: 64 });
ok('braking drawn upward', F.warnings(fa, { time: 'ms', force: 'bw' }, null, fu).some(function (w) { return /drawn upward/.test(w); }));
var fd = F.foreAft(F.points(fa, 1, { time: 'ms', force: 'bw', mass: 64, flip: true }), { mass: 64 });
ok('braking drawn downward but flipped', F.warnings(fa, { time: 'ms', force: 'bw', flip: true }, null, fd).some(function (w) { return /untick/.test(w); }));
eq('a clean curve has none', F.warnings(rows, { time: 'ms', force: 'bw' }, hs, s), []);

// ── Part 2: the line and the 10% cut ──────────────────────────────
var line = F.fitLine([{ x: 1, y: 2 }, { x: 2, y: 4 }, { x: 3, y: 6.5 }]);
close('least-squares slope', line.slope, 2.25, 1e-12);
close('least-squares intercept', line.intercept, -0.333333333333, 1e-9);
eq('one point is not a line', F.fitLine([{ x: 1, y: 2 }]), null);
eq('one rate twice is not a line', F.fitLine([{ x: 1, y: 2 }, { x: 1, y: 3 }]), null);
// Heiderscheit et al. 2011, Table 1: normal 306.0, +5% 274.1. Normal as 100.
var hd = F.cutRate([[100, 306.0], [105, 274.1]], 100, 10);
close('two points: the 10% mark', hd.quicker, 4.796, 0.001);
eq('two points: the table value is the line', hd.fromTable, null);
// Lieberman et al. 2015, Table 2: measured rates, then the rates asked for.
var LB = [[75, 75.7, 0.022], [80, 80.8, 0.021], [85, 84.5, 0.019], [90, 89.2, 0.018], [95, 92.7, 0.017]];
var lm = F.cutRate(LB.map(function (r) { return [r[1], r[2]]; }), 84.5, 10);
close('measured rates: strides per minute', lm.rate, 90.87, 0.01);
close('measured rates: % quicker', lm.quicker, 7.54, 0.01);
close('from the table value at 84.5 instead', lm.fromTable.quicker, 9.02, 0.01);
var la = F.cutRate(LB.map(function (r) { return [r[0], r[2]]; }), 85, 10);
close('rates asked for: strides per minute', la.rate, 92.46, 0.01);
close('rates asked for: % quicker', la.quicker, 8.78, 0.01);
ok('one row', !F.cutRate([[100, 306]], 100, 10).ok);
ok('no reference rate', !F.cutRate([[100, 306], [105, 274]], 0, 10).ok);
ok('a cut of 100%', !F.cutRate([[100, 306], [105, 274]], 100, 100).ok);
ok('a flat line', /flat/.test(F.cutRate([[100, 2], [105, 2]], 100, 10).message));

// ── comparing an answer ───────────────────────────────────────────
eq('within 2%', F.compare('speed', '-0.78', -0.7815).status, 'match');
eq('a typed minus sign', F.compare('speed', '−0.78', -0.7815).status, 'match');
eq('a plus sign and a comma', F.compare('impulse', '+1,240', 1235).status, 'match');
eq('nothing typed', F.compare('speed', '  ', -0.78), { status: 'empty', note: '' });
eq('not a number', F.compare('speed', 'abc', -0.78).status, 'bad');
eq('wrong sign', F.compare('speed', '0.78', -0.78).note, 'Right size, wrong sign.');
ok('times in milliseconds', /milliseconds/.test(F.compare('speed', '1305', 1.305).note));
ok('times in seconds read as milliseconds', /too small/.test(F.compare('speed', '0.0013', 1.305).note));
eq('a slip the caller names', F.compare('speed', '3.27', 1.31, [{ value: 3.27, note: 'Body weight left in.' }]).note, 'Body weight left in.');
eq('a match comes before a slip', F.compare('speed', '1.31', 1.31, [{ value: 1.31, note: 'x' }]).status, 'match');
eq('about how far off', F.compare('speed', '0.8', 0.7).note, 'Doesn’t match: yours is about 14% higher.');
eq('far off', F.compare('cm', '10', 4.25).note, 'Doesn’t match: yours is more than twice as big.');
eq('far off, the other way', F.compare('cm', '1', 4.25).note, 'Doesn’t match: yours is less than half as big.');
eq('sizes ignore the sign', F.compare('cm', '-4.25', 4.25).status, 'match');
eq('a small difference: near zero counts in m/s', F.compare('diff', '0.004', 0.001).status, 'match');
eq('a small difference: the sign counts', F.compare('diff', '-0.09', 0.09).note, 'Right size, wrong sign.');
eq('a rate: 91 for 90.87', F.compare('rate', '91', 90.87).status, 'match');
eq('a rate: 92 for 90.87 is off', F.compare('rate', '92', 90.87).status, 'off');
eq('a percentage: 7.5 for 7.54', F.compare('pct', '7.5', 7.54).status, 'match');
eq('a percentage: 9 for 7.54 is off', F.compare('pct', '9', 7.54).status, 'off');
eq('no page value yet', F.compare('speed', '1', null).status, 'empty');

// ── the lesson's example (made-up values) ─────────────────────────
eq('nothing to start from', [F.example(null), F.example([]), F.example('x'), F.example({}), F.example({ tabs: { Curve: '  ' } })], [null, null, null, null, null]);
var ex = F.example({
  tabs: { Curve: 'Time (ms)\tVertical force (N)\tForward-and-back force (N)\r\n0\t0\t0\n5\t 400 \t-30\n10\t0\t0\n\n', 'Step rate': 'a\tb\n1\t2' },
  settings: { time: 'ms', force: 'n', mass: 70, step: '350', flip: false, cols: { time: 'A', vert: 'B', fore: 'C', foreTime: 'A' } },
  fits: { a: { rows: '100\t300\n105\t270\n', ref: { 1: '100' } }, b: { rows: 'x', col: 1, ref: { 0: '85', 1: 84.5, 2: '9' } }, c: 'no' },
  graphs: { 'Step rate': { x: 1, ys: [2, 2.5, 40, 3, 4, 5], dots: 1, fit: true }, Curve: { x: -1, ys: [1] } },
  credit: { text: ' Made-up step. ', links: [{ label: 'Data', url: 'https://example.org/d' }, { label: 'Bad', url: 'javascript:alert(1)' }, { label: '', url: 'https://example.org' }] }
});
eq('example: a tab as rows of cells, CRLF and blank end lines gone, cells trimmed', ex.tabs.Curve, [['Time (ms)', 'Vertical force (N)', 'Forward-and-back force (N)'], ['0', '0', '0'], ['5', '400', '-30'], ['10', '0', '0']]);
eq('example: the other tab', ex.tabs['Step rate'], [['a', 'b'], ['1', '2']]);
eq('example: settings as text', ex.settings, { time: 'ms', force: 'n', mass: '70', step: '350', flip: false });
eq('example: the columns', ex.cols, { time: 'A', vert: 'B', fore: 'C', foreTime: 'A' });
eq('example: a card’s rows and starting rate', ex.fits.a, { by: { 1: '100' }, rows: '100\t300\n105\t270' });
eq('example: a rate column and both starting rates, nothing else', ex.fits.b, { by: { 0: '85', 1: '84.5' }, rows: 'x', col: 1 });
eq('example: a card that isn’t an object is left out', ex.fits.c, undefined);
eq('example: a graph keeps whole columns inside A to Z, three at most', ex.graphs['Step rate'], { x: 1, ys: [2, 3, 4], dots: true, fit: true });
eq('example: a graph with no column across is left out', ex.graphs.Curve, undefined);
eq('example: the credit keeps only real links', ex.credit, { text: 'Made-up step.', links: [{ label: 'Data', url: 'https://example.org/d' }] });
var bad = F.example({ tabs: { Curve: '1\t2' }, settings: { time: 'min', force: 'kg', mass: '-3', step: 'soon', cols: { time: 'A', vert: 'BB', fore: 'C', foreTime: 'A' } } });
eq('example: settings that aren’t allowed are left out', [bad.settings, bad.cols], [{}, null]);
eq('example: no forward-and-back column is allowed', F.example({ settings: { cols: { time: 'A', vert: 'B', fore: '', foreTime: 'A' } }, tabs: { Curve: '1' } }).cols, { time: 'A', vert: 'B', fore: '', foreTime: 'A' });
var wide = []; for (var wi = 0; wi < 30; wi++) wide.push('x' + wi);
var tall = []; for (var ti = 0; ti < 1005; ti++) tall.push(String(ti));
var big = F.example({ tabs: { Curve: wide.join('\t') + '\n' + new Array(2100).join('y'), 'Step rate': tall.join('\n') } });
eq('example: at most 26 columns, 2,000 characters a cell and 1,000 rows', [big.tabs.Curve[0].length, big.tabs.Curve[1][0].length, big.tabs['Step rate'].length], [26, 2000, 1000]);
eq('example: settings alone are something to start from', F.example({ settings: { mass: '60' } }).settings, { mass: '60' });
// The example's curve goes through the same sums as a pasted one.
var exRows = ex.tabs.Curve.slice(1).map(function (r) { return [Number(r[0]), Number(r[1])]; });
var exV = F.vertical(F.points(exRows, 1, { time: 'ms', force: 'n', mass: 70 }), { mass: 70, start: 'simple' });
close('example: the vertical change of the made-up step', exV.change, ((0 + 400) / 2 * 0.005 + 400 / 2 * 0.005) / 70 - g * 0.01, 1e-12);

// ── the guide and putting the example back (made-up values) ───────
var gx = F.example({ tabs: { Curve: 'Time (ms)\tForce (N)\tFwd (N)\tAccel\n0\t0\t0' },
  settings: { cols: { time: 'A', vert: 'B', fore: 'C', foreTime: 'A' } },
  guide: { Curve: [
    { cell: 'D2', what: ' Acceleration ', type: ' =(B2-70*9.81)/70 ', fill: true },
    { cell: 'E2', what: 'Nothing yet', type: '0' },
    { cell: 'd2', what: 'lower case', type: '=1' }, { cell: 'AA2', what: 'past Z', type: '=1' }, { cell: 'D0', what: 'row 0', type: '=1' },
    { cell: 'F2', what: '', type: '=1' }, { cell: 'F3', what: 'no formula', type: '  ' }, 'x', null,
    { cell: 'G2', what: 'fill only when it is true', type: '=1', fill: 'yes' }
  ], 'Step rate': 'not a list', Empty: [] } });
eq('guide: each kept row trimmed, in order', gx.guide.Curve, [
  { cell: 'D2', what: 'Acceleration', type: '=(B2-70*9.81)/70', fill: true },
  { cell: 'E2', what: 'Nothing yet', type: '0', fill: false },
  { cell: 'G2', what: 'fill only when it is true', type: '=1', fill: false }]);
eq('guide: a tab that isn’t a list, or has nothing, is left out', [gx.guide['Step rate'], gx.guide.Empty], [undefined, undefined]);
var many = []; for (var gi = 0; gi < 70; gi++) many.push({ cell: 'A' + (gi + 1), what: 'x', type: '=1' });
eq('guide: at most ' + F.GUIDE_MAX + ' rows a tab, and long text cut', [F.example({ tabs: { Curve: '1' }, guide: { Curve: many } }).guide.Curve.length,
  F.example({ tabs: { Curve: '1' }, guide: { Curve: [{ cell: 'A1', what: new Array(300).join('w'), type: new Array(400).join('t') }] } }).guide.Curve[0].what.length],
  [F.GUIDE_MAX, 160]);
eq('guide: none given is an empty guide', F.example({ tabs: { Curve: '1' } }).guide, {});
eq('guide: a list where tabs go is no guide', F.example({ tabs: { Curve: '1' }, guide: [{ cell: 'A1', what: 'x', type: '=1' }] }).guide, {});
eq('data width: through the last named column', [F.dataWidth(gx), F.dataWidth(F.example({ tabs: { Curve: '1' }, settings: { cols: { time: 'A', vert: 'B', fore: '', foreTime: 'A' } } })), F.dataWidth(null)], [3, 2, 0]);
eq('data width: all of the first tab when no columns are named', F.dataWidth(F.example({ tabs: { Curve: 'a\tb\n1\t2\t3\t4' } })), 4);
// The learner's sheet: a longer curve pasted over A to C, their own formulas
// in D and F, the heading in D1 typed over.
var mine = [['t', 'f', 'g', 'my head', '', ''], ['0', '1', '2', '=B2*2', '', '=D2'], ['5', '6', '7', '=B3*2'], ['9', '9', '9']];
var exCells = [['t', 'f', 'g', 'Accel', '', 'Label'], ['0', '0', '0'], ['5', '4', '3']];
var pb = F.putBack(mine, exCells, 3);
function applied(cells, list) { var out = cells.map(function (r) { return r.slice(); }); list.forEach(function (x) { while (out.length <= x.r) out.push([]); while (out[x.r].length <= x.c) out[x.r].push(''); out[x.r][x.c] = x.raw; }); return out; }
eq('put back: A to C as the example has them, the extra row cleared', applied(mine, pb).map(function (r) { return r.slice(0, 3); }), [['t', 'f', 'g'], ['0', '0', '0'], ['5', '4', '3'], ['', '', '']]);
eq('put back: headings and labels back, the learner’s own formulas kept', applied(mine, pb).map(function (r) { return [3, 4, 5].map(function (c) { return r[c] || ''; }); }), [['Accel', '', 'Label'], ['=B2*2', '', '=D2'], ['=B3*2', '', ''], ['', '', '']]);
ok('put back: nothing to the right of the data is cleared', pb.every(function (x) { return x.c < 3 || x.raw !== ''; }));
eq('put back: a sheet that already matches needs only the same cells again', applied(applied(mine, pb), F.putBack(applied(mine, pb), exCells, 3)), applied(mine, pb));

// ── earlier starting headings (made-up values) ─────────────────────
var bx = F.example({ tabs: { Curve: 'a' }, before: { Curve: { C1: ['Old', 5, ' '], c1: ['x'], D1: 'not a list', E0: ['x'], F2: ['One', 'Two'] }, Empty: {}, List: [] } });
eq('before: per tab, real addresses with their texts only', bx.before, { Curve: { C1: ['Old'], F2: ['One', 'Two'] } });
eq('before: none given is none', F.example({ tabs: { Curve: 'a' } }).before, {});

// ── where each answer is, and the starting speed (made-up cells) ──
var ax = F.example({ tabs: { Curve: 'a' }, settings: { start: 'exact' },
  answers: { dvz: 'L2', 'a.rate': 'C6', 'b.pct': 'F13', sink: 'l8', jz: 'L0', net: 7, 'Bad key': 'A1', 'a.b.c': 'A1', brake: 'L11 ' } });
eq('answers: real keys with real cell addresses only', ax.answers, { dvz: 'L2', 'a.rate': 'C6', 'b.pct': 'F13' });
eq('answers: the starting speed the formulas use', [ax.settings.start, F.example({ tabs: { Curve: 'a' }, settings: { start: 'fast' } }).settings.start], ['exact', undefined]);
eq('answers: none given is none', F.example({ tabs: { Curve: 'a' } }).answers, {});

console.log((failures ? 'FAILED ' + failures + ' of ' : 'force-curve: all ') + checks + ' checks' + (failures ? '' : ' passed'));
process.exit(failures ? 1 : 0);
