// ════════════════════════════════════════════════════════════════
// courses/stride-build.test.js
//
// The stride-build widget's checks (courses/lib/stride-build.js): the columns
// found from row 1, every row checked against the stride model, each slip it
// names, the page's formulas (run through the sheet engine, they pass the
// check), and the lesson's starting sheet. Made-up numbers only.
//   node courses/stride-build.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var B = require('./lib/stride-build.js');
var S = require('./lib/sheet.js');

var failures = 0, checks = 0;
function ok(label, cond) { checks++; if (!cond) { failures++; console.log('  FAIL ' + label); } }
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function close(label, got, want, tol) {
  checks++;
  if (!(typeof got === 'number' && Math.abs(got - want) <= tol)) { failures++; console.log('  FAIL ' + label + ': got ' + got + ', want ' + want + ' ± ' + tol); }
}

var HEAD = ['Recording', 'Mass (kg)', 'Cadence (steps/min)', 'Contact time (s)', 'Step time (s)', 'Flight time (s)', 'Duty factor', 'Peak force (BW)', 'Peak force (N)', 'Treadmill’s peak (BW)'];

// The model's numbers for a row, to type in as if the learner had.
function model(mass, cad, tc) {
  var T = 60 / cad, bw = Math.PI / 2 * T / tc;
  return { step: T, flight: T - tc, duty: tc / (2 * T), peakBW: bw, peakN: mass === null ? null : bw * mass * 9.81 };
}
function row(label, mass, cad, tc, out, plate) {
  out = out || {};
  return [label, mass, cad, tc, out.step, out.flight, out.duty, out.peakBW, out.peakN, plate === undefined ? null : plate];
}
// One made-up row with one output changed.
function oneRow(key, v) {
  var m = model(70, 180, 0.24), o = Object.assign({}, m);
  o[key] = v;
  return B.check([HEAD, row('A', 70, 180, 0.24, o)]);
}
function slipOf(key, v) { var c = oneRow(key, v).rows[0].cells[key]; return c.slip ? c.state + ':' + c.slip.id : c.state; }

// ── columns ───────────────────────────────────────────────────────
var cs = B.columns(HEAD);
eq('columns: the starting sheet\'s headings', cs.cols, { label: 0, mass: 1, cadence: 2, contact: 3, step: 4, flight: 5, duty: 6, plate: 9, peakBW: 7, peakN: 8 });
ok('columns: every heading found', ['label', 'mass', 'cadence', 'contact', 'step', 'flight', 'duty', 'plate', 'peakBW', 'peakN'].every(function (k) { return cs.found[k]; }));
var moved = B.columns(['Cadence', 'Contact time', 'Mass', '', 'Peak force (N)', 'Step time', 'Duty factor', 'Flight time', 'Peak force (BW)']);
eq('columns: found wherever they are', [moved.cols.cadence, moved.cols.contact, moved.cols.mass, moved.cols.peakN, moved.cols.step, moved.cols.duty, moved.cols.flight, moved.cols.peakBW], [0, 1, 2, 4, 5, 6, 7, 8]);
eq('columns: a missing heading whose column is taken can\'t be read', moved.cols.label, -1);
eq('columns: a missing heading takes its usual column when it\'s free', moved.cols.plate, 9);
eq('columns: no headings at all, the usual columns', B.columns([]).cols, { label: 0, mass: 1, cadence: 2, contact: 3, step: 4, flight: 5, duty: 6, plate: 9, peakBW: 7, peakN: 8 });
eq('columns: the measured peak isn\'t taken for the estimate', B.columns(['', '', '', '', '', '', '', "Treadmill's peak (BW)", 'Peak force (BW)']).cols.peakBW, 8);
eq('columns: "body weights" in words', B.columns(['Peak force in body weights']).cols.peakBW, 0);
eq('columns: case and spaces don\'t matter', B.columns(['  STEP TIME (S) ']).cols.step, 0);
var short = B.columns(['Recording', 'Mass (kg)', 'Cadence', 'Contact (s)', 'Step (s)', 'Flight (s)', 'Duty factor', 'Peak (BW)', 'Peak (N)', 'Measured (BW)']);
eq('columns: the short headings the lesson uses', short.cols, cs.cols);
ok('columns: every short heading found', Object.keys(short.cols).every(function (k) { return short.found[k]; }));
eq('columns: "Steps" and "Step rate" aren\'t step time', [B.columns(['Steps']).found.step, B.columns(['Step rate (spm)']).found.step], [undefined, undefined]);

// ── a right sheet ─────────────────────────────────────────────────
var m1 = model(70, 180, 0.24), m2 = model(60, 170, 0.26);
var good = B.check([HEAD, row('Case 1', 70, 180, 0.24, m1), row('Case 2', 60, 170, 0.26, m2)]);
eq('right: two rows', good.rows.length, 2);
eq('right: all ten cells', [good.right, good.of], [10, 10]);
eq('right: row numbers are the sheet\'s, 0-based', good.rows.map(function (r) { return r.r; }), [1, 2]);
eq('right: labels', good.rows.map(function (r) { return r.label; }), ['Case 1', 'Case 2']);
close('right: the model\'s step time', good.rows[0].model.step, 0.3333, 0.0001);
close('right: the model\'s peak in newtons', good.rows[0].model.peakN, 1498.1, 0.1);
close('right: the second case\'s peak', good.rows[1].model.peakBW, 2.1323, 0.0001);
eq('right: no notes', good.rows.map(function (r) { return r.note; }), [null, null]);
eq('right: per column', B.OUTPUTS.map(function (o) { return good.outputs[o.key].right + '/' + good.outputs[o.key].of; }), ['2/2', '2/2', '2/2', '2/2', '2/2']);
// The lesson's table, as printed (three decimals, two for body weights, newtons to the unit).
var typed = B.check([HEAD, row('Case 1', 70, 180, 0.240, { step: 0.333, flight: 0.093, duty: 0.360, peakBW: 2.18, peakN: 1498 })]);
eq('rounded as the lesson prints it: all right', ['step', 'flight', 'duty', 'peakBW', 'peakN'].map(function (k) { return typed.rows[0].cells[k].state; }), ['right', 'right', 'right', 'right', 'right']);
var two = B.check([HEAD, row('Case 1', 70, 180, 0.240, { step: 0.33, flight: 0.09, duty: 0.36, peakBW: 2.2, peakN: 1500 })]);
eq('rounded to two places: step close, flight off, the rest right', ['step', 'flight', 'duty', 'peakBW', 'peakN'].map(function (k) { return two.rows[0].cells[k].state; }), ['close', 'wrong', 'right', 'close', 'right']);
eq('close says rounding', two.rows[0].cells.step.slip.id, 'rounded');

// ── slips: step time ──────────────────────────────────────────────
eq('step: steps per second', slipOf('step', 180 / 60), 'wrong:per-second');
eq('step: a stride', slipOf('step', 120 / 180), 'wrong:stride');
eq('step: minutes', slipOf('step', 1 / 180), 'wrong:minutes');
eq('step: something else', slipOf('step', 0.5), 'wrong');
eq('step: close', slipOf('step', 0.3333 * 1.01), 'close:rounded');
// ── flight time ───────────────────────────────────────────────────
eq('flight: the wrong way round', slipOf('flight', 0.24 - 60 / 180), 'wrong:flipped');
eq('flight: a stride', slipOf('flight', 120 / 180 - 0.24), 'wrong:stride');
var carried = B.check([HEAD, row('A', 70, 180, 0.24, Object.assign({}, m1, { step: 0.35, flight: 0.35 - 0.24 }))]);
eq('flight: right formula on a wrong step time', carried.rows[0].cells.flight.slip.id, 'carried');
eq('flight: the step time itself is wrong', carried.rows[0].cells.step.state, 'wrong');
// Step time as a stride with every later formula right: each later column is
// put down to step time, not to a slip of its own that gives the same number.
var st2 = 120 / 180, bw2 = Math.PI / 2 * st2 / 0.24;
var chain = B.check([HEAD, row('A', 70, 180, 0.24, { step: st2, flight: st2 - 0.24, duty: 0.24 / (2 * st2), peakBW: bw2, peakN: bw2 * 70 * 9.81 })]);
eq('a wrong step time carried down the row', ['step', 'flight', 'duty', 'peakBW', 'peakN'].map(function (k) { return chain.rows[0].cells[k].slip.id; }), ['stride', 'carried', 'carried', 'carried', 'carried']);
// ── duty factor ───────────────────────────────────────────────────
eq('duty: over one step', slipOf('duty', 0.24 / (60 / 180)), 'wrong:one-step');
eq('duty: a percentage', slipOf('duty', 36), 'wrong:percent');
eq('duty: flight, not contact', slipOf('duty', (60 / 180 - 0.24) / (120 / 180)), 'wrong:flight');
var cd = B.check([HEAD, row('A', 70, 180, 0.24, Object.assign({}, m1, { step: 0.35, duty: 0.24 / 0.7 }))]);
eq('duty: right formula on a wrong step time', cd.rows[0].cells.duty.slip.id, 'carried');
// ── peak, body weights ────────────────────────────────────────────
eq('peak BW: the average over contact', slipOf('peakBW', (60 / 180) / 0.24), 'wrong:mean');
eq('peak BW: no +1', slipOf('peakBW', Math.PI / 2 * (60 / 180 - 0.24) / 0.24), 'wrong:no-one');
eq('peak BW: π, not π/2', slipOf('peakBW', Math.PI * (60 / 180) / 0.24), 'wrong:pi');
eq('peak BW: newtons in the wrong column', slipOf('peakBW', m1.peakN), 'wrong:newtons');
var cb = B.check([HEAD, row('A', 70, 180, 0.24, Object.assign({}, m1, { step: 0.35, peakBW: Math.PI / 2 * 0.35 / 0.24 }))]);
eq('peak BW: right formula on a wrong step time', cb.rows[0].cells.peakBW.slip.id, 'carried');
var cf = B.check([HEAD, row('A', 70, 180, 0.24, Object.assign({}, m1, { flight: 0.1, peakBW: Math.PI / 2 * (0.1 / 0.24 + 1) }))]);
eq('peak BW: right formula on a wrong flight time', cf.rows[0].cells.peakBW.slip.id, 'carried-flight');
// ── peak, newtons ─────────────────────────────────────────────────
eq('peak N: no g', slipOf('peakN', m1.peakBW * 70), 'wrong:no-g');
eq('peak N: g = 10', slipOf('peakN', m1.peakBW * 70 * 10), 'wrong:g10');
eq('peak N: body weights in the wrong column', slipOf('peakN', m1.peakBW), 'wrong:bw');
eq('peak N: the average over contact', slipOf('peakN', (60 / 180) / 0.24 * 70 * 9.81), 'wrong:mean');
var cn = B.check([HEAD, row('A', 70, 180, 0.24, Object.assign({}, m1, { peakBW: 2.5, peakN: 2.5 * 70 * 9.81 }))]);
eq('peak N: right formula on a wrong peak in body weights', cn.rows[0].cells.peakN.slip.id, 'carried');
ok('every slip says something', ['step', 'flight', 'duty', 'peakBW', 'peakN'].every(function (k) {
  var c = oneRow(k, -1).rows[0].cells[k]; return c.state === 'wrong';
}) && typeof oneRow('duty', 36).rows[0].cells.duty.slip.text === 'string' && oneRow('duty', 36).rows[0].cells.duty.slip.text.length > 10);

// ── what isn't a number ───────────────────────────────────────────
var odd = B.check([HEAD, ['A', 70, 180, 0.24, null, '', { error: '#DIV/0!' }, 'two', m1.peakN]]);
eq('empty, empty, error, text', ['step', 'flight', 'duty', 'peakBW'].map(function (k) { return odd.rows[0].cells[k].state; }), ['empty', 'empty', 'error', 'text']);
eq('an error keeps its code', odd.rows[0].cells.duty.error, '#DIV/0!');
eq('counts by kind', [odd.outputs.step.empty, odd.outputs.duty.error, odd.outputs.peakBW.text, odd.outputs.peakN.right], [1, 1, 1, 1]);
eq('right of', [odd.right, odd.of], [1, 5]);

// ── notes ─────────────────────────────────────────────────────────
var notes = B.check([HEAD,
  row('No contact', 70, 180, null),
  row('Milliseconds', 70, 180, 240),
  row('Walk', 70, 100, 0.7, { step: 0.6, flight: -0.1, duty: 0.7 / 1.2, peakBW: 9 }),
  row('No mass', null, 180, 0.24, Object.assign({}, m1, { peakN: 5 })),
  row('Zero', 70, 0, 0.24),
  ['Heading again', 'Mass', 'Cadence', 'Contact'],
  []
]);
eq('notes', notes.rows.map(function (r) { return r.note; }), ['missing', 'ms', 'no-flight', 'no-mass', 'invalid']);
eq('a row with neither input is left out', notes.rows.length, 5);
eq('no flight: step, flight, duty still checked', ['step', 'flight', 'duty'].map(function (k) { return notes.rows[2].cells[k].state; }), ['right', 'right', 'right']);
eq('no flight: no peak to check', [notes.rows[2].cells.peakBW.state, notes.rows[2].cells.peakN.state], ['na', 'na']);
eq('no flight: the peak typed is kept', notes.rows[2].cells.peakBW.value, 9);
eq('no mass: no newtons to check', notes.rows[3].cells.peakN.state, 'na');
eq('no mass: the rest right', ['step', 'flight', 'duty', 'peakBW'].map(function (k) { return notes.rows[3].cells[k].state; }), ['right', 'right', 'right', 'right']);
eq('notes: rows not checked count nothing', notes.outputs.step.of, 2);
eq('notes: no model where there\'s a note before it', [notes.rows[0].model, notes.rows[1].model, notes.rows[4].model], [null, null, null]);

// ── slips grouped by column ───────────────────────────────────────
var many = B.check([HEAD,
  row('A', 70, 180, 0.24, Object.assign({}, m1, { duty: 0.24 / (60 / 180) })),
  row('B', 60, 170, 0.26, Object.assign({}, m2, { duty: 0.26 / (60 / 170) })),
  row('C', 65, 175, 0.25, Object.assign({}, model(65, 175, 0.25), { duty: 25 }))
]);
eq('grouped: one-step on rows 1 and 2, a value with no slip on row 3', many.outputs.duty.slips.map(function (g) { return g.id + ':' + g.rows.join(','); }), ['one-step:1,2']);
eq('grouped: counts', [many.outputs.duty.wrong, many.outputs.duty.right, many.outputs.step.right], [3, 0, 3]);

// ── the measured peak ─────────────────────────────────────────────
var pl = B.check([HEAD, row('R', 70, 160, 0.27, model(70, 160, 0.27), 2.6)]);
eq('the measured peak is read', pl.rows[0].plate, 2.6);
close('reads: low by about 13%', B.reads(pl.rows[0].model.peakBW, 2.6), (Math.PI / 2 * 0.375 / 0.27 / 2.6 - 1) * 100, 1e-9);
eq('reads: nothing to compare', [B.reads(null, 2), B.reads(2, null), B.reads(2, 0)], [null, null, null]);

// ── the page's formulas, run through the sheet engine ─────────────
var f2 = B.formulas(cs.cols, 1);
eq('formulas for row 2', f2, { step: '=60/C2', flight: '=E2-D2', duty: '=D2/(2*E2)', peakBW: '=PI()/2*E2/D2', peakN: '=H2*B2*9.81' });
eq('formulas follow moved columns', B.formulas(moved.cols, 4).step, '=60/A5');
var nomass = B.formulas(B.columns(['', '', 'Cadence', 'Contact time', 'Step time', '', '', 'Peak force (BW)', 'Peak force (N)', 'Body mass']).cols, 1);
eq('formulas: the mass column found where it is', nomass.peakN, '=H2*J2*9.81');
var gone = B.columns(['Cadence', 'Mass', 'Contact', 'Peak (N)', 'Duty factor']).cols;
eq('formulas: none for a column that can\'t be found', [gone.step, B.formulas(gone, 1).flight, B.formulas(gone, 1).step], [-1, null, '=60/A2']);
var cells = [HEAD.slice()];
[['Case 1', '70', '180', '0.24'], ['Case 2', '60', '170', '0.26'], ['Made up', '72', '165', '0.27', '', '', '', '', '', '2.5']].forEach(function (r, i) {
  var f = B.formulas(cs.cols, i + 1);
  var line = r.slice(0, 4).concat([f.step, f.flight, f.duty, f.peakBW, f.peakN]);
  if (r[9]) line.push(r[9]);
  cells.push(line);
});
var res = S.compute({ tabs: [{ name: 'Stride', cells: cells }] });
var run = B.check(res.values[0]);
eq('the page\'s formulas pass every row', [run.right, run.of], [15, 15]);
eq('the measured peak beside them', run.rows[2].plate, 2.5);
// The same, filled down by the sheet's own fill from row 2.
var one = [HEAD.slice(), ['Case 1', '70', '180', '0.24', f2.step, f2.flight, f2.duty, f2.peakBW, f2.peakN], ['Case 2', '60', '170', '0.26']];
['step', 'flight', 'duty', 'peakBW', 'peakN'].forEach(function (k, j) { one[2][4 + j] = S.shift(f2[k], 1, 0); });
var filled = B.check(S.compute({ tabs: [{ name: 'Stride', cells: one }] }).values[0]);
eq('filled down a row, still right', [filled.right, filled.of], [10, 10]);

// ── the starting sheet ────────────────────────────────────────────
var data = {
  tabs: { Stride: 'Recording\tMass (kg)\tCadence (steps/min)\nCase 1\t70\t180\r\nCase 2\t60\t170\n\n' },
  graphs: { Stride: { x: 3, ys: [7, 9, 40, 1.5], dots: true } },
  credit: { text: 'Made-up credit.', links: [{ label: 'One', url: 'https://example.org/a' }, { label: 'Bad', url: 'javascript:alert(1)' }, { label: '', url: 'https://example.org' }] }
};
var ex = B.example(data);
eq('example: rows, line endings, trailing blank lines', ex.cells, [['Recording', 'Mass (kg)', 'Cadence (steps/min)'], ['Case 1', '70', '180'], ['Case 2', '60', '170']]);
eq('example: graph, bad columns dropped', ex.graph, { x: 3, ys: [7, 9], dots: true, fit: false });
eq('example: credit, only good links', ex.credit, { text: 'Made-up credit.', links: [{ label: 'One', url: 'https://example.org/a' }] });
eq('example: nothing', [B.example(null), B.example([]), B.example('x'), B.example({}), B.example({ tabs: { Stride: '  ' } }), B.example({ tabs: { Other: 'a\tb' } })], [null, null, null, null, null, null]);
eq('example: no graph or credit', [B.example({ tabs: { Stride: 'a' } }).graph, B.example({ tabs: { Stride: 'a' } }).credit], [null, null]);
eq('example: a graph with a bad x is dropped', B.example({ tabs: { Stride: 'a' }, graphs: { Stride: { x: 30 } } }).graph, null);
eq('example: cells trimmed and capped', B.example({ tabs: { Stride: ' a \t' + new Array(3000).join('x') } }).cells[0].map(function (c) { return c.length; }), [1, 2000]);
eq('example: 26 columns at most', B.example({ tabs: { Stride: 'a' + new Array(40).join('\tb') } }).cells[0].length, 26);

// ── earlier starting headings, and the fuller headings found (made-up values) ──
var bs = B.example({ tabs: { Stride: 'Recording\tMass (kg)' }, before: { Stride: { C1: ['Cadence'], Z9: ['x', 3], A0: ['no'] } } });
eq('before: the Stride tab’s earlier texts, by real address', bs.before, { C1: ['Cadence'], Z9: ['x'] });
eq('before: none given is none', B.example({ tabs: { Stride: 'a' } }).before, {});
eq('columns: the headings with their units are found where they are',
  B.columns(['Recording', 'Mass (kg)', 'Cadence (steps/min)', 'Contact time (s)', 'Step time (s)', 'Flight time (s)', 'Duty factor (fraction)', 'Peak force (body weights)', 'Peak force (N)', 'Measured peak (body weights)']).cols,
  { label: 0, mass: 1, cadence: 2, contact: 3, step: 4, flight: 5, duty: 6, plate: 9, peakBW: 7, peakN: 8 });

console.log((failures ? 'FAILED ' + failures + ' of ' : 'stride-build: all ') + checks + ' checks' + (failures ? '' : ' passed'));
process.exit(failures ? 1 : 0);
