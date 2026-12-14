// ════════════════════════════════════════════════════════════════
// courses/lib/course-grade.js
//
// Course tests (docs/courses.md, "Tests"): which questions a test draws, how
// each answer is marked, and whether the attempt passes. Pure; no DOM.
// Browser: window.CourseGrade. Node: require('./course-grade.js').
// Tested by courses/course-grade.test.js.
//
//   numeric      every part within tolerance: |x - answer| <= abs, or <= rel * |answer|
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
        right: withinTolerance(x, p.answer, tolerance(p, defaults)), answer: p.answer, unit: p.unit || '' };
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

// The questions for one attempt. fixed: the whole pool in file order. random:
// `count` drawn without replacement, in the order drawn. rng() is in [0, 1).
function selectQuestions(test, questions, rng) {
  var pool = poolFor(test, questions);
  if (!test.select || test.select.order !== 'random') return pool;
  rng = rng || Math.random;
  var count = Math.min(test.select.count || pool.length, pool.length);
  var a = pool.slice();
  for (var i = 0; i < count; i++) {
    var j = i + Math.floor(rng() * (a.length - i));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a.slice(0, count);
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

var api = { parseNumber: parseNumber, tolerance: tolerance, withinTolerance: withinTolerance, gradeQuestion: gradeQuestion,
  poolFor: poolFor, hintFor: hintFor, selectQuestions: selectQuestions, evaluatePass: evaluatePass, moduleStatusAfter: moduleStatusAfter, SELF_MARKED: SELF_MARKED };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseGrade = api;
})(this);
