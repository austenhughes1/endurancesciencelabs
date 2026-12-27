// ════════════════════════════════════════════════════════════════
// courses/force-hr.test.js
//
// Module 4 lesson 11's build sheet (courses/lib/force-hr.js): the sheet it
// lays out, computed by the course's own spreadsheet (courses/lib/sheet.js),
// against the same numbers worked out directly; the lesson's worked check; the
// runs a runner's sheet takes and leaves out; the pace it picks; and what
// part 3's result is said to mean. Every stretch and run here is made up.
//   node courses/force-hr.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var F = require('./lib/force-hr.js');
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
function slope(ys, xs) { var mx = mean(xs), my = mean(ys), sxy = 0, sxx = 0; xs.forEach(function (x, i) { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) * (x - mx); }); return sxy / sxx; }
function computed(sheet) { return S.compute({ tabs: sheet.tabs }); }
function cell(res, tab, a) { var p = S.parseAddr(a), row = res.values[tab][p.r]; return row ? row[p.c] : null; }

// ── made-up stretches: date, pace, speed, contact, heart rate, minute, temperature ──
var rows = [
  ['2026-10-01', '', 3.00, 270, 146, 10, 60], ['2026-10-02', '', 3.02, 268, 149, 40, 62], ['2026-10-03', '', 2.98, 274, 151, 50, 58],
  ['2026-10-04', '', 3.01, 266, 144, 5, 55], ['2026-10-05', '', 2.99, 272, 150, 35, 57], ['2026-10-06', '', 3.03, 269, 147, 20, 52],
  ['2026-10-07', '', 3.50, 250, 156, 15, 60], ['2026-10-08', '', 3.52, 252, 159, 45, 61], ['2026-10-09', '', 4.00, 232, 166, 20, 50],
  ['2026-10-10', '', 4.05, 230, 169, 30, 48], ['2026-10-11', '', 2.70, 282, 140, 12, 49], ['2026-10-12', '', 3.25, 262, 152, 25, 47]
].map(function (r) { r[1] = F.paceText(r[2]); return r; });
var W = 154.3, MASS = W * F.LB_KG, REST = 50, SPEED = F.commonSpeed(rows);
var sheet = F.build({ rows: rows, weightLb: W, restHr: REST, speed: SPEED });
var res = computed(sheet), got = F.read(res.values);

// ── the layout ──
eq('three tabs', sheet.tabs.map(function (t) { return t.name; }), ['Stretches', 'One pace', 'Results']);
eq('the headings', sheet.tabs[0].cells[0], F.HEAD);
eq('Results: a label and a value on each row', sheet.tabs[2].cells.slice(0, 6), [['What', 'Value'], ['Body weight (lb)', '154.3'], ['Body mass (kg)', '=B2*0.4536'], ['The chosen pace (m/s)', '3.01'], ['Resting heart rate (bpm)', '50'], ['Early: before minute', '30']]);
eq('where the results are', [F.AT.rHX, F.AT.early, F.AT.r, F.AT.least], ['B10', 'B15', 'B20', 'B23']);
eq('the pace column reads as a pace', rows[0][1], '8:56');
eq('row 2’s worked columns', sheet.tabs[0].cells[1].slice(7, 10), ['=IF(D2>0,Results!$B$3*9.81/(D2/1000),"")', '=IF(H2="","",0.262*H2)', '=IF(AND(C2>0,D2>0,E2>0,ABS(C2/Results!$B$4-1)<=0.02),"yes","")']);
eq('the graphs: heart rate against body weight ÷ contact, then against contact', [sheet.graphs.Stretches, sheet.graphs['One pace']], [{ x: 7, ys: [4], dots: true, fit: true }, { x: 1, ys: [2], dots: true, fit: true }]);
ok('every formula in both tabs is one the sheet reads', sheet.tabs.every(function (t) {
  return t.cells.every(function (line) { return line.every(function (raw) { var k = S.classify(raw); return k.kind !== 'formula' || !S.parse(raw.slice(1)).error; }); });
}));
ok('no cell in the sheet shows an error', res.values.every(function (t) { return t.every(function (line) { return (line || []).every(function (v) { return !S.isErr(v); }); }); }));

// ── part 1: the lesson's worked check (70 kg; 0.30, 0.25, 0.20 s) ──
var check = F.build({ rows: [['', '', 3, 300, 150], ['', '', 3, 250, 150], ['', '', 3, 200, 150]], weightLb: 70 / F.LB_KG, speed: 3 }), cres = computed(check);
eq('body weight ÷ contact time, rounded as the lesson gives it', ['H2', 'H3', 'H4'].map(function (a) { return Math.round(cell(cres, 0, a)); }), [2289, 2747, 3434]);
eq('the Kram-Taylor power, rounded as the lesson gives it', ['I2', 'I3', 'I4'].map(function (a) { return Math.round(cell(cres, 0, a)); }), [600, 720, 900]);
close('body mass from 154.3 lb', cell(res, 2, 'B3'), 69.99048, 1e-9);

// ── part 2 against the same numbers worked out directly ──
var X = rows.map(function (r) { return MASS * 9.81 / (r[3] / 1000); }), HR = rows.map(function (r) { return r[4]; }), V = rows.map(function (r) { return r[2]; });
eq('the chosen pace: the middle of the speeds most stretches sit within 2% of', SPEED, 3.01);
eq('stretches', got.n, 12);
close('r, heart rate and body weight ÷ contact', got.rHX, F.correl(HR, X), 1e-12);
close('r, heart rate, speed', got.rHv, F.correl(HR, V), 1e-12);
close('r, body weight ÷ contact and speed', got.rXv, F.correl(X, V), 1e-12);
close('the slope', got.slope, slope(HR, X), 1e-12);
close('the slope if heart rate above rest rose in proportion', got.propSlope, (mean(HR) - REST) / mean(X), 1e-12);
var at = rows.filter(function (r) { return Math.abs(r[2] / SPEED - 1) <= 0.02; });
close('heart rate at the pace, early', got.early, mean(at.filter(function (r) { return r[5] < 30; }).map(function (r) { return r[4]; })), 1e-12);
close('heart rate at the pace, later', got.late, mean(at.filter(function (r) { return r[5] >= 30; }).map(function (r) { return r[4]; })), 1e-12);

// ── part 3 ──
var TC = at.map(function (r) { return r[3]; }), HR1 = at.map(function (r) { return r[4]; }), ci = F.interval(F.correl(TC, HR1), at.length);
eq('stretches at the pace', got.oneN, 6);
eq('they’re the ones the pace column marks', res.values[0].slice(1, 13).map(function (l) { return l[9]; }), ['yes', 'yes', 'yes', 'yes', 'yes', 'yes', '', '', '', '', '', '']);
close('r, heart rate and contact time', got.r, F.correl(TC, HR1), 1e-12);
close('the interval’s low end', got.lo, ci[0], 1e-12);
close('the interval’s high end', got.hi, ci[1], 1e-12);
close('the smallest correlation six stretches can show', got.least, 2 / Math.sqrt(6), 1e-12);
close('day-to-day SD of heart rate', got.sd, sd(HR1), 1e-12);
close('heart rate per ms of contact', got.oneSlope, slope(HR1, TC), 1e-12);
eq('Results shows the pace it uses', got.speed, SPEED);

// ── changing the pace, the weight, a row ──
var changed = JSON.parse(JSON.stringify(sheet));
changed.tabs[2].cells[3][1] = '3.5';                     // Results B4: another pace
var g2 = F.read(computed(changed).values);
eq('another pace: two stretches', g2.oneN, 2);
eq('two stretches: no interval', [g2.lo, g2.hi], [null, null]);
eq('two stretches: no verdict', F.verdict(g2), null);
changed.tabs[0].cells[1][3] = '';                        // D2: a contact time cleared
var g3 = computed(changed);
eq('a row without a contact time leaves body weight ÷ contact empty', cell(g3, 0, 'H2'), '');
ok('and every correlation still works', F.read(g3.values).rHX !== null);
var heavier = JSON.parse(JSON.stringify(sheet));
heavier.tabs[2].cells[1][1] = '176.4';                   // Results B2: another weight
close('body weight ÷ contact follows the weight', cell(computed(heavier), 0, 'H2'), 176.4 * F.LB_KG * 9.81 / 0.270, 1e-9);
var noMinutes = F.build({ rows: rows.map(function (r) { return r.slice(0, 5).concat([null, null]); }), weightLb: W, speed: SPEED });
var g4 = F.read(computed(noMinutes).values);
eq('whole runs (no minute into the run): no early or later heart rate', [g4.early, g4.late], [null, null]);
eq('without a resting heart rate, no proportional slope', g4.propSlope, null);
ok('but the rest is there', g4.rHX !== null && g4.r !== null);

// ── what part 3's result is said to mean ──
eq('an interval below zero: negative', F.verdict({ oneN: 20, r: -0.6, lo: -0.82, hi: -0.21 }), 'negative');
eq('an interval above zero: positive', F.verdict({ oneN: 20, r: 0.6, lo: 0.21, hi: 0.82 }), 'positive');
eq('an interval across zero: none', F.verdict({ oneN: 20, r: 0.3, lo: -0.16, hi: 0.66 }), 'none');
eq('three stretches: no verdict', F.verdict({ oneN: 3, r: 0.9, lo: null, hi: null }), null);

// ── the lesson's data ──
var ex = F.example({ runner: { label: 'Made up', weightLb: 154.3, restHr: 50, rows: '2026-10-06\t8:58\t2.99\t271\t148\t8\t72\n\n2026-10-08\t7:01\t3.82\t233\t164\t20\t75\r\nbad\tline\n2026-10-09\t7:01\t3.82\t233\t164' } });
eq('the made-up runner’s rows: blank and broken lines left out', ex.rows.length, 3);
eq('a row read as numbers', ex.rows[0], ['2026-10-06', '8:58', 2.99, 271, 148, 8, 72]);
eq('a row without a minute or temperature', ex.rows[2].slice(5), [null, null]);
eq('weight and resting heart rate', [ex.weightLb, ex.restHr, ex.label], [154.3, 50, 'Made up']);
eq('no data, no runner', [F.example(null), F.example({}), F.example({ runner: { rows: '' } }), F.example([1])], [null, null, null, null]);

// ── a runner's synced runs ──
var day = 864e5, t0 = Date.UTC(2026, 9, 1, 15);
function run(i, o) { return Object.assign({ id: 'r' + i, ts: t0 + i * day, paceSec: 536, durSec: 2400, gct: 268.4, avgHr: 147.6, type: 'Running', distMi: 4.5, ascentM: 20 }, o || {}); }
var mine = F.fromRuns([
  run(0), run(1, { type: 'Treadmill Running', ascentM: 200 }), run(2, { durSec: 500 }), run(3, { gct: null }), run(4, { avgHr: 0 }),
  run(5, { lever: true }), run(6, { _excl: true }), run(7, { ascentM: 120 }), run(8, { paceSec: 1500 }), run(9, { ts: null })
]);
eq('runs kept: steady, long enough, with contact time and heart rate, flat or on a treadmill', mine.runs.map(function (r) { return r.id; }), ['r0', 'r1']);
eq('and why the others were left out', mine.left, { short: 1, noContact: 1, noHr: 1, lever: 1, excluded: 1, hilly: 1 });
eq('a run as a stretch: its whole-run averages, no minute or temperature', mine.rows[0].slice(1), ['8:56', 3.00, 268, 148, null, null]);
ok('the date is the run’s', /^2026-10-0[12]$/.test(mine.rows[0][0]));
var many = []; for (var i = 0; i < 320; i++) many.push(run(i));
var lots = F.fromRuns(many.reverse());
eq('at most 300 stretches, the newest, oldest first', [lots.rows.length, lots.runs[0].id, lots.runs[299].id], [300, 'r20', 'r319']);
eq('no runs', F.fromRuns(null).rows, []);

// ── the pace it picks ──
eq('the pace most stretches share', F.commonSpeed([[0, 0, 3.0], [0, 0, 3.05], [0, 0, 3.02], [0, 0, 4.0], [0, 0, 4.02]].map(function (r) { return r; })), 3.02);
eq('no speeds, no pace', F.commonSpeed([]), null);

console.log((failures ? 'FAILED ' + failures + ' of ' : 'force-hr: all ') + checks + ' checks' + (failures ? '' : ' passed'));
process.exit(failures ? 1 : 0);
