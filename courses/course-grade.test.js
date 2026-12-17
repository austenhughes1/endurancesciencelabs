// ════════════════════════════════════════════════════════════════
// courses/course-grade.test.js
//
// Course tests (courses/lib/course-grade.js): number entry, tolerance,
// marking each question type, question selection, the order options show in,
// how many attempts are left and the two pass rules.
// Questions come from the made-up fixture course.
//   node courses/course-grade.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var G = require('./lib/course-grade.js');
var Q = require('./test-fixture/practice-course/module-00/questions.json');
var MOD = require('./test-fixture/practice-course/module-00/module.json');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + label + ': got ' + g + ', want ' + w); }
}
var byId = {};
Q.questions.forEach(function (q, i) { var c = JSON.parse(JSON.stringify(q)); c.order = i; byId[q.id] = c; });
var questions = Object.keys(byId).map(function (k) { return byId[k]; });
var defaults = Q.numericDefaults;
var skip = MOD.tests[0], exit = MOD.tests[1];

// ── Number entry ──
[
  ['1498', 1498], [' 1498 ', 1498], ['1,498', 1498], ['1,498.25', 1498.25], ['12,345,678', 12345678],
  ['0.36', 0.36], ['.36', 0.36], ['12.', 12], ['-12', -12], ['+3', 3], ['−12', -12], ['  -0.5\t', -0.5],
  ['1e3', 1000], ['2.5E-2', 0.025], [7, 7]
].forEach(function (c) { eq('parse ' + JSON.stringify(c[0]), G.parseNumber(c[0]), c[1]); });
['', '   ', 'abc', '1,49', '1,4980', '12,34.5', '1.2.3', '12 kg', '5%', '1 498', '--1', '.', '-', 'e5', '.e5', '0x10', 'Infinity', 'NaN', null, undefined, NaN, Infinity]
  .forEach(function (s) { eq('reject ' + JSON.stringify(s), isNaN(G.parseNumber(s)), true); });

// ── Tolerance ──
eq('rel: inside', G.withinTolerance(1.01, 1, { rel: 0.02 }), true);
eq('rel: on the boundary (floating point)', G.withinTolerance(1.02, 1, { rel: 0.02 }), true);
eq('rel: just outside', G.withinTolerance(1.0201, 1, { rel: 0.02 }), false);
eq('rel: negative answer uses |answer|', G.withinTolerance(-11.8, -12, { rel: 0.02 }), true);
eq('rel: zero answer accepts only zero', G.withinTolerance(0.0001, 0, { rel: 0.02 }), false);
eq('abs: inside', G.withinTolerance(12.4, 12, { abs: 0.5 }), true);
eq('abs: on the boundary', G.withinTolerance(12.5, 12, { abs: 0.5 }), true);
eq('abs: outside', G.withinTolerance(12.51, 12, { abs: 0.5 }), false);
eq('abs: boundary of 0.3 around 10.7 (floating point)', G.withinTolerance(11.0, 10.7, { abs: 0.3 }), true);
eq('no tolerance never matches', G.withinTolerance(1, 1, null), false);
eq('not a number never matches', G.withinTolerance(NaN, 1, { abs: 1 }), false);
eq('part tolerance wins over the default', G.tolerance({ tolerance: { abs: 10 } }, defaults), { abs: 10 });
eq('the default applies when a part has none', G.tolerance({}, defaults), { rel: 0.02 });

// ── numeric ──
var num = byId['q-num'];
var vRight = G.gradeQuestion(num, { parts: { flight_t: '0.252', force: '1,505' } }, null, defaults);
eq('numeric: all parts right', vRight.right, true);
eq('numeric: per-part verdicts', vRight.parts.map(function (p) { return p.right; }), [true, true]);
eq('numeric: expected value and unit reported', [vRight.parts[1].answer, vRight.parts[1].unit], [1500, 'N']);
eq('numeric: parsed value kept', vRight.parts[1].value, 1505);
var vOne = G.gradeQuestion(num, { parts: { flight_t: '0.252', force: '1511' } }, null, defaults);
eq('numeric: one part outside its abs tolerance -> wrong', [vOne.right, vOne.parts[1].right], [false, false]);
eq('numeric: the default rel tolerance applies to a part without one', G.gradeQuestion(num, { parts: { flight_t: '0.256', force: '1500' } }, null, defaults).parts[0].right, false);
var vBlank = G.gradeQuestion(num, { parts: { flight_t: '', force: 'abc' } }, null, defaults);
eq('numeric: blank and unparseable are wrong', [vBlank.right, vBlank.parts[0].value, vBlank.parts[1].value, vBlank.parts[1].raw], [false, null, null, 'abc']);
eq('numeric: no response at all is wrong', G.gradeQuestion(num, null, null, defaults).right, false);
eq('numeric: never pending', vRight.pending, false);

// ── rounding: the answer rounded to the digits typed, within 5% ──
[['0.09', 0.01], ['.09', 0.01], ['11', 1], ['1500', 100], ['1,500', 100], ['600', 10], ['50', 1], ['5', 1], ['12.', 1], ['-12', 1],
  ['−0.5', 0.1], ['1.5e3', 100], ['2.5E-2', 0.001]].forEach(function (c) {
  eq('last digit typed in ' + c[0], Number(G.typedStep(c[0]).toPrecision(6)), c[1]); });
var tight = { rel: 0.001 };
function part(raw, answer, signed) { return G.partRight(raw, { answer: answer, signed: signed }, tight); }
[['.09', 0.0933], ['0.093', 0.0933], ['0.0933', 0.0933], ['2.6', 2.56], ['34', 34.3], ['1500', 1498], ['1,500', 1498], ['690', 686.7], ['1.5e3', 1498]]
  .forEach(function (c) { eq('rounded: ' + c[0] + ' for ' + c[1], part(c[0], c[1]), true); });
[['0.1', 0.0933], ['0.094', 0.0933], ['0.092', 0.0933], ['2.5', 2.56], ['7', 7.53], ['8', 7.53], ['1400', 1498], ['50', 52], ['0', 0.0933], ['', 0.0933], ['abc', 0.0933]]
  .forEach(function (c) { eq('not a rounding: ' + JSON.stringify(c[0]) + ' for ' + c[1], part(c[0], c[1]), false); });
// What the page promises: two significant figures are always enough.
var missed = [];
for (var n = 1000; n < 10000; n += 7) [1e-5, 1e-3, 0.1, 1].forEach(function (scale) {
  var a = n * scale, typed = String(Number(a.toPrecision(2)));
  if (!part(typed, a)) missed.push(typed + ' for ' + a);
});
eq('two significant figures are right at every size', missed, []);

// ── sign: counts only on a part that says so ──
eq('sign: ignored when the part does not ask for it', [part('12', -12), part('-12', -12), part('-20', 20)], [true, true, true]);
eq('sign: counts with signed: true', [part('12', -12, true), part('-12', -12, true), part('−12', -12, true), part('-20', 20, true), part('+20', 20, true)], [false, true, true, false, true]);
eq('sign: a rounded negative answer', [part('-0.09', -0.0933, true), part('0.09', -0.0933, true)], [true, false]);

// ── mc ──
var mc = byId['q-mc'];
eq('mc: correct index', G.gradeQuestion(mc, { choice: 1 }).right, true);
eq('mc: wrong index', G.gradeQuestion(mc, { choice: 0 }).right, false);
eq('mc: no choice', G.gradeQuestion(mc, {}).right, false);
eq('mc: index as a string is not a choice', G.gradeQuestion(mc, { choice: '1' }).right, false);

// ── derivation and short: self-marked ──
var der = byId['q-der'], sh = byId['q-short'];
eq('derivation: before marking it is pending and not right', [G.gradeQuestion(der, { text: 'x' }, null).pending, G.gradeQuestion(der, { text: 'x' }, null).right], [true, false]);
eq('derivation: every rubric item ticked -> right', G.gradeQuestion(der, { text: '' }, [true, true]).right, true);
eq('derivation: one item unticked -> wrong', G.gradeQuestion(der, {}, [true, false]).right, false);
eq('derivation: tick count must match the rubric', G.gradeQuestion(der, {}, [true]).pending, true);
eq('short: one item ticked -> right', G.gradeQuestion(sh, {}, [true]).right, true);
eq('short: an empty answer may still be self-marked', G.gradeQuestion(sh, { text: '' }, [true]).pending, false);

// ── Selection ──
eq('pool: tagged questions in file order', G.poolFor(skip, questions).map(function (q) { return q.id; }), ['q-num', 'q-mc', 'q-der']);
eq('fixed: the whole pool, file order', G.selectQuestions(skip, questions.slice().reverse()).map(function (q) { return q.id; }), ['q-num', 'q-mc', 'q-der']);
eq('a retired question is never drawn', G.selectQuestions({ select: { tag: 'exit', count: 99, order: 'random' } }, questions.concat([{ id: 'q-old', type: 'mc', tags: [], retired: true }])).map(function (q) { return q.id; }).indexOf('q-old'), -1);
function seq(values) { var i = 0; return function () { return values[i++ % values.length]; }; }
var drawn = G.selectQuestions(exit, questions, seq([0.99, 0, 0]));
eq('random: draws count', drawn.length, 3);
eq('random: order as drawn', drawn.map(function (q) { return q.id; }), ['q-short', 'q-mc', 'q-num']);
var bigTest = { select: { tag: 't', count: 4, order: 'random' } };
var big = []; for (var i = 0; i < 10; i++) big.push({ id: 'b' + i, tags: ['t'], order: i });
var seenAll = {};
for (var run = 0; run < 200; run++) {
  var d = G.selectQuestions(bigTest, big);
  var ids = d.map(function (q) { return q.id; });
  if (ids.length !== 4 || ids.filter(function (x, k) { return ids.indexOf(x) !== k; }).length) { eq('random: 4 distinct each attempt', ids, 'distinct'); break; }
  ids.forEach(function (x) { seenAll[x] = true; });
}
eq('random: without replacement, 200 attempts', true, true);
eq('random: every question can be drawn', Object.keys(seenAll).length, 10);
eq('random: count above the pool is capped', G.selectQuestions({ select: { tag: 'exit', count: 99, order: 'random' } }, questions).length, 3);

// ── The order options show in ──
var four = { id: 'q-four', type: 'mc', options: ['a', 'b', 'c', 'd'], correct: 2 };
eq('options: drawn for multiple choice only', Object.keys(G.drawOptionOrder(questions)), ['q-mc']);
eq('options: the order drawn', G.drawOptionOrder([four], seq([0.99, 0, 0.5, 0])), { 'q-four': [3, 1, 0, 2] });
eq('options: the question itself is untouched', four.options, ['a', 'b', 'c', 'd']);
var placed = {}, broken = 0;
for (var t = 0; t < 400; t++) {
  var o = G.drawOptionOrder([four])['q-four'];
  if (o.slice().sort().join() !== '0,1,2,3') broken++;
  placed[o.indexOf(four.correct)] = (placed[o.indexOf(four.correct)] || 0) + 1;
}
eq('options: every order holds each option once', broken, 0);
eq('options: the right answer turns up in all four places', Object.keys(placed).sort(), ['0', '1', '2', '3']);
eq('options: no place holds it more than half the time', Object.keys(placed).every(function (k) { return placed[k] < 200; }), true);
eq('options: the order kept with the attempt is the one shown', G.optionOrder(four, { 'q-four': [2, 0, 3, 1] }), [2, 0, 3, 1]);
eq('options: file order without a kept one', [G.optionOrder(four, undefined), G.optionOrder(four, null), G.optionOrder(four, {})], [[0, 1, 2, 3], [0, 1, 2, 3], [0, 1, 2, 3]]);
[['too short', [1, 0]], ['too long', [0, 1, 2, 3, 4]], ['an option twice', [0, 0, 1, 2]], ['an option the question does not have', [0, 1, 2, 4]], ['text', '0123'], ['text in a list', ['0', '1', '2', '3']]].forEach(function (c) {
  eq('options: file order when the kept one is ' + c[0], G.optionOrder(four, { 'q-four': c[1] }), [0, 1, 2, 3]);
});
eq('options: marking goes by the option, not its place', G.optionOrder(four, { 'q-four': [2, 0, 3, 1] }).map(function (k) { return G.gradeQuestion(four, { choice: k }).right; }), [true, false, false, false]);

// ── Attempts left ──
function att(mid, tid, status) { return { id: 'x', data: { moduleId: mid, testId: tid, status: status || 'complete' } }; }
function many(n, mid, tid) { var out = []; while (out.length < n) out.push(att(mid, tid)); return out; }
eq('attempts: ten for every test', G.MAX_ATTEMPTS, 10);
eq('attempts: none used yet', [G.attemptCount([], 'module-00', 'exit'), G.attemptCount(null, 'module-00', 'exit')], [{ used: 0, left: 10 }, { used: 0, left: 10 }]);
eq('attempts: counted per module and per test', G.attemptCount([att('module-00', 'exit'), att('module-00', 'skip'), att('module-01', 'exit'), att('module-00', 'exit')], 'module-00', 'exit'), { used: 2, left: 8 });
eq('attempts: one still being marked counts', G.attemptCount([att('module-00', 'exit', 'marking')], 'module-00', 'exit'), { used: 1, left: 9 });
eq('attempts: the tenth is the last', [G.attemptCount(many(9, 'm', 'exit'), 'm', 'exit').left, G.attemptCount(many(10, 'm', 'exit'), 'm', 'exit').left], [1, 0]);
eq('attempts: never below zero left', G.attemptCount(many(12, 'm', 'exit'), 'm', 'exit'), { used: 12, left: 0 });

// ── Pass rules ──
function items(list) { return list.map(function (x) { return { question: byId[x[0]], verdict: { right: x[1], pending: !!x[2] } }; }); }
var gAll = G.evaluatePass(skip, items([['q-num', true], ['q-mc', true], ['q-der', true]]));
eq('groups: all of A and 1 of B -> pass', [gAll.passed, gAll.score, gAll.total], [true, 3, 3]);
eq('groups: per-group summary', gAll.groups, [{ group: 'A', right: 2, total: 2, need: 2, met: true }, { group: 'B', right: 1, total: 1, need: 1, met: true }]);
eq('groups: one of A wrong -> fail', G.evaluatePass(skip, items([['q-num', false], ['q-mc', true], ['q-der', true]])).passed, false);
eq('groups: B short -> fail', G.evaluatePass(skip, items([['q-num', true], ['q-mc', true], ['q-der', false]])).passed, false);
eq('groups: pending self-mark -> not passed yet', G.evaluatePass(skip, items([['q-num', true], ['q-mc', true], ['q-der', false, true]])), { score: 2, total: 3, passed: false, pending: true,
  groups: [{ group: 'A', right: 2, total: 2, need: 2, met: true }, { group: 'B', right: 0, total: 1, need: 1, met: false }] });
eq('groups: a listed group with no questions in the attempt is not met', G.evaluatePass({ pass: { rule: 'groups', groups: [{ group: 'Z', need: 'all' }] } }, items([['q-num', true]])).passed, false);
eq('count: 2 of 3 -> pass', G.evaluatePass(exit, items([['q-num', true], ['q-mc', false], ['q-short', true]])).passed, true);
eq('count: 1 of 3 -> fail', G.evaluatePass(exit, items([['q-num', true], ['q-mc', false], ['q-short', false]])).passed, false);
eq('count: 3 of 3 -> pass, score 3', G.evaluatePass(exit, items([['q-num', true], ['q-mc', true], ['q-short', true]])).score, 3);
eq('count: no groups summary', G.evaluatePass(exit, items([['q-num', true]])).groups, null);
eq('unknown rule never passes', G.evaluatePass({ pass: { rule: 'vibes' } }, items([['q-num', true]])).passed, false);

// ── Module status after a test ──
eq('skip passed -> skipped', G.moduleStatusAfter('skip', true, null), 'skipped');
eq('exit passed -> passed', G.moduleStatusAfter('exit', true, 'skipped'), 'passed');
eq('skip passed after exit passed stays passed', G.moduleStatusAfter('skip', true, 'passed'), 'passed');
eq('a failed test changes nothing', G.moduleStatusAfter('exit', false, 'skipped'), 'skipped');
eq('another test id changes nothing', G.moduleStatusAfter('quiz', true, null), null);

// ── Hints: only on a test with hints on, only a non-blank string ──
var EXIT = MOD.tests.filter(function (t) { return t.id === 'exit'; })[0], SKIP = MOD.tests.filter(function (t) { return t.id === 'skip'; })[0];
eq('hint: shown on the fixture exit test (hints on)', G.hintFor(EXIT, byId['q-num']), byId['q-num'].hint);
eq('hint: never on the skip test, even for the same question', G.hintFor(SKIP, byId['q-num']), null);
eq('hint: a question without one shows none', G.hintFor(EXIT, byId['q-der']), null);
eq('hint: blank or not a string shows none', [G.hintFor(EXIT, { hint: '   ' }), G.hintFor(EXIT, { hint: 3 })], [null, null]);
eq('hint: hints must be exactly true', G.hintFor({ hints: 'yes' }, byId['q-num']), null);
eq('hint: grading ignores it', G.gradeQuestion(Object.assign({}, byId['q-mc'], { hint: 'x' }), { choice: byId['q-mc'].correct }).right, true);

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
