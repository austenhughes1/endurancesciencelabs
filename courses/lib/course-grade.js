// ════════════════════════════════════════════════════════════════
// courses/lib/course-grade.js
//
// Course tests (docs/courses.md, "Tests"): which questions a test draws, the
// order its options show in, how each answer is marked, whether the attempt
// passes, and how many attempts are left. Pure; no DOM.
// Browser: window.CourseGrade. Node: require('./course-grade.js').
// Tested by courses/course-grade.test.js.
//
//   numeric      every part within tolerance: |x - answer| <= abs, or <= rel * |answer|;
//                or the answer correctly rounded to the digits typed, if that is within 5%
//                (two significant figures always are). The sign counts only when the part
//                says `signed: true`, and the page then says so beside its box
//   mc           the chosen index equals `correct`
//   derivation,  self-marked: right when the learner ticks every rubric item
//   short
//   pass rules   { rule: 'count', need } or { rule: 'groups', groups: [{ group, need: 'all' | n }] }
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var SELF_MARKED = { derivation: true, short: true };

// A typed answer -> number, or NaN. Plain numbers with optional thousands
// separators (1,498), a leading sign (the Unicode minus too), surrounding spaces.
var NUM_RE = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?(?:[eE][+-]?\d+)?$/;
function parseNumber(text) {
  if (typeof text === 'number') return isFinite(text) ? text : NaN;
  var s = String(text == null ? '' : text).trim().replace(/−/g, '-');
  if (!s || !NUM_RE.test(s) || !/\d/.test(s.split(/[eE]/)[0])) return NaN;
  var v = Number(s.replace(/,/g, ''));
  return isFinite(v) ? v : NaN;
}

function tolerance(part, defaults) {
  if (part && part.tolerance) return part.tolerance;
  return (defaults && defaults.tolerance) || null;
}

// Within tolerance. A hair of slack (1e-9 relative) keeps a typed value that
// sits exactly on the boundary from failing on floating-point rounding.
function withinTolerance(x, answer, tol) {
  if (typeof x !== 'number' || !isFinite(x) || !tol) return false;
  var slack = 1e-9 * Math.max(1, Math.abs(answer));
  var d = Math.abs(x - answer);
  if (typeof tol.abs === 'number' && d <= tol.abs + slack) return true;
  if (typeof tol.rel === 'number' && d <= tol.rel * Math.abs(answer) + slack) return true;
  return false;
}

// The size of the last digit someone typed: 0.09 -> 0.01, 11 -> 1. Trailing zeros of a
// whole number count as rounding only down to two figures: 1500 -> 100, 600 -> 10, 50 -> 1.
function typedStep(text) {
  var s = String(text == null ? '' : text).trim().replace(/−/g, '-').replace(/^[+-]/, '').replace(/,/g, '');
  var m = /^(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m || !(m[1] || m[2])) return NaN;
  var exp = m[3] ? Number(m[3]) : 0;
  if (m[2]) return Math.pow(10, exp - m[2].length);
  var whole = m[1].replace(/^0+/, ''), zeros = /0*$/.exec(whole)[0].length;
  return Math.pow(10, exp + Math.max(0, Math.min(zeros, whole.length - 2)));
}

// True when the typed text is the answer rounded to the digits typed, and that rounding
// moved it by 5% at most. Rounding to two significant figures never moves a number further,
// so "two significant figures are enough" holds for every part; 0.09 for 0.0933 is right too,
// and 0.1 for 0.0933 is not.
var ROUNDED_MAX_REL = 0.05;
function roundedRight(text, x, answer) {
  var step = typedStep(text);
  if (!isFinite(x) || !isFinite(step) || typeof answer !== 'number') return false;
  var d = Math.abs(x - answer), slack = 1e-9 * Math.abs(answer);
  return d <= step / 2 + slack && d <= ROUNDED_MAX_REL * Math.abs(answer) + slack;
}

// One typed part -> right or wrong. Without `signed: true` only the size is compared.
function partRight(raw, part, tol) {
  var x = parseNumber(raw), answer = part.answer;
  if (!isFinite(x) || typeof answer !== 'number') return false;
  if (part.signed !== true) { x = Math.abs(x); answer = Math.abs(answer); }
  return withinTolerance(x, answer, tol) || roundedRight(raw, x, answer);
}

// A question in the test, plus its response -> the verdict.
//   response: numeric { parts: { partId: text } }; mc { choice: index }; others { text }
//   ticks:    self-marked only, one boolean per rubric item (null before marking)
// -> { type, right: true|false, pending: bool (self-marked and not yet marked), parts?: [...] }
function gradeQuestion(q, response, ticks, defaults) {
  response = response || {};
  if (q.type === 'numeric') {
    var parts = (q.parts || []).map(function (p) {
      var raw = response.parts ? response.parts[p.id] : '';
      var x = parseNumber(raw);
      return { id: p.id, raw: raw == null ? '' : String(raw), value: isFinite(x) ? x : null,
        right: partRight(raw, p, tolerance(p, defaults)), answer: p.answer, unit: p.unit || '' };
    });
    return { type: 'numeric', parts: parts, right: parts.length > 0 && parts.every(function (p) { return p.right; }), pending: false };
  }
  if (q.type === 'mc') {
    var choice = (typeof response.choice === 'number') ? response.choice : null;
    return { type: 'mc', choice: choice, right: choice !== null && choice === q.correct, pending: false };
  }
  if (SELF_MARKED[q.type]) {
    var n = (q.rubric || []).length;
    var marked = Array.isArray(ticks) && ticks.length === n;
    return { type: q.type, right: marked && n > 0 && ticks.every(Boolean), pending: !marked };
  }
  return { type: q.type, right: false, pending: false };
}

function questionOrder(a, b) {
  var ao = typeof a.order === 'number' ? a.order : 0, bo = typeof b.order === 'number' ? b.order : 0;
  return ao - bo;
}

// The hint a test shows for a question: only on a test with hints: true, and only a non-blank
// string. Opening one changes nothing about grading.
function hintFor(test, q) {
  if (!test || test.hints !== true || !q || typeof q.hint !== 'string' || !q.hint.trim()) return null;
  return q.hint;
}

// The questions a test is drawn from, in file order.
function poolFor(test, questions) {
  var tag = test && test.select ? test.select.tag : null;
  return (questions || []).filter(function (q) { return Array.isArray(q.tags) && q.tags.indexOf(tag) !== -1; })
    .slice().sort(questionOrder);
}

// `count` items of a list without replacement, in the order drawn. rng() is in [0, 1).
function draw(list, count, rng) {
  var a = list.slice();
  for (var i = 0; i < count; i++) {
    var j = i + Math.floor(rng() * (a.length - i));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a.slice(0, count);
}

// The questions for one attempt. fixed: the whole pool in file order. random:
// `count` drawn without replacement, in the order drawn.
function selectQuestions(test, questions, rng) {
  var pool = poolFor(test, questions);
  if (!test.select || test.select.order !== 'random') return pool;
  return draw(pool, Math.min(test.select.count || pool.length, pool.length), rng || Math.random);
}

function fileOrder(q) { return (q.options || []).map(function (_, k) { return k; }); }

// The order one attempt shows each multiple-choice question's options in:
// { questionId: [option index, ...] }, drawn once and kept with the attempt. Answers stay
// indexes into the question's own list, so marking never depends on it.
function drawOptionOrder(questions, rng) {
  var out = {};
  (questions || []).forEach(function (q) {
    if (q.type === 'mc') out[q.id] = draw(fileOrder(q), q.options.length, rng || Math.random);
  });
  return out;
}

// The order to show a question's options in: the one kept with its attempt, or the file's when
// none was kept (an attempt from before options were shuffled) or it no longer fits the question.
function optionOrder(q, kept) {
  var file = fileOrder(q), order = kept && kept[q.id];
  var fits = Array.isArray(order) && order.length === file.length && file.every(function (k) { return order.indexOf(k) !== -1; });
  return fits ? order.slice() : file;
}

// Every test can be taken this many times. An attempt counts once it is submitted.
var MAX_ATTEMPTS = 10;

// attempts: the learner's saved attempts, [{ data: { moduleId, testId } }] -> { used, left } for one test.
function attemptCount(attempts, moduleId, testId) {
  var used = (attempts || []).filter(function (a) { return a.data.moduleId === moduleId && a.data.testId === testId; }).length;
  return { used: used, left: Math.max(0, MAX_ATTEMPTS - used) };
}

// items: [{ question, verdict }] for one attempt -> { score, total, passed, pending, groups? }
function evaluatePass(test, items) {
  var total = items.length;
  var score = items.filter(function (it) { return it.verdict && it.verdict.right; }).length;
  var pending = items.some(function (it) { return it.verdict && it.verdict.pending; });
  var rule = test.pass || {};
  var passed = false, groups = null;
  if (rule.rule === 'count') {
    passed = score >= rule.need;
  } else if (rule.rule === 'groups') {
    groups = (rule.groups || []).map(function (g) {
      var inGroup = items.filter(function (it) { return it.question.group === g.group; });
      var right = inGroup.filter(function (it) { return it.verdict && it.verdict.right; }).length;
      var need = g.need === 'all' ? inGroup.length : g.need;
      return { group: g.group, right: right, total: inGroup.length, need: need, met: inGroup.length > 0 && right >= need };
    });
    passed = groups.length > 0 && groups.every(function (g) { return g.met; });
  }
  return { score: score, total: total, passed: !pending && passed, pending: pending, groups: groups };
}

// What a passed test does to the module: skip -> 'skipped', exit -> 'passed'.
// An existing 'passed' is never lowered to 'skipped'.
function moduleStatusAfter(testId, passed, current) {
  if (!passed) return current || null;
  if (testId === 'exit') return 'passed';
  if (testId === 'skip') return current === 'passed' ? 'passed' : 'skipped';
  return current || null;
}

var api = { parseNumber: parseNumber, tolerance: tolerance, withinTolerance: withinTolerance, typedStep: typedStep, partRight: partRight, gradeQuestion: gradeQuestion,
  poolFor: poolFor, hintFor: hintFor, selectQuestions: selectQuestions, drawOptionOrder: drawOptionOrder, optionOrder: optionOrder,
  attemptCount: attemptCount, evaluatePass: evaluatePass, moduleStatusAfter: moduleStatusAfter, SELF_MARKED: SELF_MARKED, MAX_ATTEMPTS: MAX_ATTEMPTS };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseGrade = api;
})(this);
