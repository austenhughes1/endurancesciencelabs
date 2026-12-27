// ════════════════════════════════════════════════════════════════
// courses/spring-mass.test.js
//
// The spring-mass runner (courses/lib/spring-mass.js) against the numbers
// Module 3 lesson 11 gives: checkpoint 1 (McMahon and Cheng's runner),
// checkpoint 2 (Seyfarth et al.'s steps before falling), the map's counts at
// four speeds, part B's three ways to brake 10% less; and the lesson's 1 ms
// spreadsheet, computed by the course's own sheet (courses/lib/sheet.js),
// against the same sums in euler() and against the lesson's spreadsheet
// numbers. Every runner here is the lesson's model runner, not a person.
//   node courses/spring-mass.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var M = require('./lib/spring-mass.js');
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
function pct(a, b) { return (b / a - 1) * 100; }

// ── checkpoint 1: 72 kg, 1.0 m leg, lands at 1.6 and 0.245 √(gL0), leg 0.50 rad from upright ──
var g = 9.81, m = 72, L0 = 1, BW = m * g;
var man = { m: m, L0: L0, g: g, alpha: 90 - 0.5 * 180 / Math.PI, vx: 1.6 * Math.sqrt(g * L0), vy: 0.245 * Math.sqrt(g * L0) };
man.k = M.mirror(man, 'k', 10 * BW / L0, 25 * BW / L0);
var c1 = M.contact(Object.assign({}, man, { track: true }));
close('checkpoint 1: K_LEG 15.494', man.k * L0 / BW, 15.494, 0.0005);
close('checkpoint 1: peak vertical force 2.864 BW', c1.peakFv / BW, 2.864, 0.0005);
close('checkpoint 1: the body sinks 6.25 cm', c1.sink * 100, 6.25, 0.005);
close('checkpoint 1: peak forward-and-back ±0.555 BW', c1.peakFh / BW, 0.555, 0.0005);
close('checkpoint 1: braking mirrors push-off', -c1.minFh / BW, c1.peakFh / BW, 1e-5);
close('checkpoint 1: contact time 0.198 s', c1.tc, 0.198, 0.0005);
close('checkpoint 1: take-off mirrors landing', c1.vy, man.vy, 1e-8);
eq('checkpoint 1: it takes off', c1.end, 'takeoff');
ok('checkpoint 1: the curve is sampled', c1.samples.length > 50 && c1.samples[0][0] === 0);
close('part B: 169 steps a minute', M.step(man).rate, 169, 0.5);
close('part B: 0.35 m/s lost by mid-contact', man.vx - c1.vxMin, 0.35, 0.005);
close('part B: a braking impulse of 25.2 N·s', c1.impulse, 25.2, 0.05);

// ── checkpoint 2: 80 kg, 1 m leg, first apex 1 m, 5 m/s, 20 kN/m, at most 24 steps ──
var seyfarth = { m: 80, L0: 1, k: 20000, apex: 1, vx: 5, max: 24 };
[[65, 6], [66, 15], [66.5, 24], [67.5, 24], [68.5, 24], [69, 3], [70, 1]].forEach(function (x) {
  eq('checkpoint 2: ' + x[0] + '° lasts ' + x[1] + ' steps', M.steps(Object.assign({ alpha: x[0] }, seyfarth)).steps, x[1]);
});
eq('checkpoint 2: 24 steps ends at the most', M.steps(Object.assign({ alpha: 67 }, seyfarth)).why, 'max');
var flat = M.steps(Object.assign({ alpha: 50 }, seyfarth, { vx: 1 }));
ok('a leg planted far ahead at low speed throws the body backward', flat.steps === 0 && flat.why === 'backward');
eq('an apex below the landing height is a fall', M.steps(Object.assign({}, seyfarth, { alpha: 80, apex: 0.9 })).why, 'low');

// ── the map: 62 to 74°, 8 to 45 kN/m ──
[[5, 78], [4, 27], [3.5, 5], [3, 0]].forEach(function (x) {
  var r = M.map({ m: 80, L0: 1, apex: 1, vx: x[0], a1: 62, a2: 74, da: 1, k1: 8, k2: 45, dk: 1, max: 24 });
  eq('the map at ' + x[0] + ' m/s: ' + x[1] + ' of 494 pairs last 24 steps', [r.lasting, r.angles.length * r.ks.length], [x[1], 494]);
});
close('Seyfarth et al.’s rule at 68°', M.rule(68), 1600 / (1 - Math.sin(68 * Math.PI / 180)), 1e-9);

// ── part B: three ways to brake 10% less, against the lesson's table ──
[['flight', 1.7, -5.9, 0, 3.4, 13.8, -7], ['k', 0.4, -1.7, -16.4, 8.9, 0, -2], ['neither', 1.0, -3.7, -8.7, 6.3, 6.3, -4]].forEach(function (x) {
  var r = M.brakeLess(man, x[0], 0.1), b = r.base, n = r.now;
  close(x[0] + ': leg closer to upright by ' + x[1] + '°', r.alpha - man.alpha, x[1], 0.05);
  close(x[0] + ': contact time ' + x[2] + '%', pct(b.c.tc, n.c.tc), x[2], 0.05);
  close(x[0] + ': flight time ' + x[3] + '%', pct(b.flight, n.flight), x[3], 0.05);
  close(x[0] + ': step rate ' + x[4] + '%', pct(b.rate, n.rate), x[4], 0.05);
  close(x[0] + ': leg stiffness ' + x[5] + '%', pct(man.k, r.k), x[5], 0.05);
  close(x[0] + ': braking per km about ' + x[6] + '%', pct(b.impulse * b.rate, n.impulse * n.rate), x[6], 0.5);
  close(x[0] + ': braking per step 10% less', n.impulse / b.impulse, 0.9, 1e-4);
});

// ── the lesson's spreadsheet: one contact at 1 ms ──
var sheet = M.contactSheet();
eq('two tabs', sheet.tabs.map(function (t) { return t.name; }), ['Contact', 'Results']);
eq('the headings', sheet.tabs[0].cells[0], M.CHEAD);
eq('a row for each millisecond of 0.3 s', sheet.tabs[0].cells.length, M.SHEET_ROWS + 1);
eq('row 3 moves speed first, then position with the new speed', sheet.tabs[0].cells[2].slice(0, 5),
  ['=A2+Results!$B$10', '=B2+D3*Results!$B$10', '=C2+E3*Results!$B$10', '=D2+H2*Results!$B$10', '=E2+I2*Results!$B$10']);
eq('the settings start as checkpoint 1', sheet.tabs[1].cells.slice(1, 10).map(function (r) { return r[1]; }),
  ['72', '1', '9.81', '15.49', '=B5*B2*B4/B3', '=90-DEGREES(0.5)', '=1.6*SQRT(B4*B3)', '=0.245*SQRT(B4*B3)', '0.001']);
var res = S.compute({ tabs: sheet.tabs }), v = M.readContact(res.values);
ok('no errors in the sheet', res.values.every(function (t) { return t.every(function (r) { return (r || []).every(function (c) { return !(c && typeof c === 'object' && c.error); }); }); }));
close('the sheet: contact time 0.199 s', v.tc, 0.199, 1e-9);
close('the sheet: peak vertical force 2.87 BW', v.peak, 2.87, 0.005);
close('the sheet: the body sinks 6.3 cm', v.sink, 6.3, 0.05);
close('the sheet: peak push-off 0.557 BW', v.push, 0.557, 0.0005);
close('the sheet: peak braking about 0.556 BW', -v.brake, 0.556, 0.001);
var base = { m: 72, L0: 1, g: g, K: 15.49, alpha: 90 - 0.5 * 180 / Math.PI, vx: 1.6 * Math.sqrt(g), vy: 0.245 * Math.sqrt(g), dt: 0.001 };
var e = M.euler(base);
['tc', 'peak', 'sink', 'brake', 'push', 'vyTo', 'gap', 'lost', 'impulse', 'flight', 'rate'].forEach(function (k) {
  close('euler() is the sheet: ' + k, e[k], v[k], 1e-9);
});
eq('the start rows start empty', [v.sRate, v.dKm], [null, null]);
function withCells(list) { var c = JSON.parse(JSON.stringify(sheet)); list.forEach(function (x) { c.tabs[1].cells[x[0] - 1][1] = x[1]; }); return M.readContact(S.compute({ tabs: c.tabs }).values); }
var started = withCells([[26, String(v.alpha)], [27, String(v.tc)], [28, String(v.flight)], [29, String(v.rate)], [30, '15.49'], [31, String(v.impulse)]]);
eq('against itself, nothing changes', [started.dAlpha, started.dTc, started.dRate, started.dK, started.dStep, started.dKm], [0, 0, 0, 0, 0, 0]);
var stiffer = withCells([[5, '17']]);
ok('a stiffer leg: a shorter contact and a higher peak', stiffer.tc < v.tc && stiffer.peak > v.peak);
ok('a stiffer leg leaves faster than it landed', stiffer.gap > 0);

// ── the sheet's buttons: mirror searches, and part B through the sheet ──
base.K = M.sheetMirror(base, 'K');
close('the 1 ms sheet mirrors at K_LEG about 15.46', base.K, 15.46, 0.01);
close('after the search, take-off mirrors landing', M.euler(base).gap, 0, 1e-8);
var b0 = M.euler(base);
function viaSheet(mode, hi) {
  function f(al) {
    var q = Object.assign({}, base, { alpha: al });
    if (mode === 'flight') q.K = M.sheetMirror(q, 'K');
    else if (mode === 'k') q.vy = M.sheetMirror(q, 'vy');
    else { var r = M.sheetFollow(q, base.K, b0.rate); if (!r) return null; q.vy = r.vy; q.K = r.K; }
    if (q.K === null || q.vy === null) return null;
    var ee = M.euler(q);
    return ee && { q: q, e: ee };
  }
  var al = M.root(function (a) { var r = f(a); return r ? r.e.impulse - 0.9 * b0.impulse : NaN; }, base.alpha, base.alpha + hi, 1e-9);
  return al === null ? null : f(al);
}
[['flight', 2.5, 1.7, 3.4, 13.8], ['k', 1.5, 0.4, 8.9, 0], ['neither', 1.5, 1.0, 6.3, 6.3]].forEach(function (x) {
  var r = viaSheet(x[0], x[1]);
  ok(x[0] + ' through the sheet: found', !!r);
  if (!r) return;
  close(x[0] + ' through the sheet: the angle comes close', r.q.alpha - base.alpha, x[2], 0.1);
  close(x[0] + ' through the sheet: the step rate comes close', pct(b0.rate, r.e.rate), x[3], 0.3);
  close(x[0] + ' through the sheet: the stiffness comes close', pct(base.K, r.q.K), x[4], 0.3);
});
eq('no mirror between the ends, none found', M.sheetMirror(Object.assign({}, base, { K: 15.49, alpha: 89 }), 'vy'), null);

// ── in a browser it lands on window, not on a function inside it ──
(function () {
  var vm = require('vm'), fs = require('fs'), path = require('path'), w = {};
  vm.createContext(w);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'lib', 'spring-mass.js'), 'utf8'), w);
  ok('a page gets window.CourseSpringMass', w.CourseSpringMass && typeof w.CourseSpringMass.steps === 'function' && typeof w.CourseSpringMass.root === 'function');
})();

console.log((failures ? 'FAILED ' + failures + ' of ' : 'spring-mass: all ') + checks + ' checks' + (failures ? '' : ' passed'));
process.exit(failures ? 1 : 0);
