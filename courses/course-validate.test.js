// ════════════════════════════════════════════════════════════════
// courses/course-validate.test.js
//
// The content validator (courses/lib/course-validate.js), against the
// made-up fixture course and broken copies of it. Each broken copy must be
// refused with a message naming the file and the field.
//   node courses/course-validate.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var V = require('./lib/course-validate.js');
var I = require('./lib/course-import.js');
var F = require('./test-fixture/load.js');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + label + ': got ' + g + ', want ' + w); }
}
function run(files) { return V.validatePackage(I.buildPackage(files)); }

var COURSE = F.files('practice-course');
var MODULE_ONLY = F.files('practice-course/module-00');

// ── The fixture is valid ──
var good = run(COURSE);
eq('fixture course: no errors', good.errors.map(V.formatProblem), []);
eq('fixture course: no warnings', good.warnings.map(V.formatProblem), []);
eq('fixture module folder alone: no errors', run(MODULE_ONLY).errors.map(V.formatProblem), []);
eq('fixture: an unknown widget id is allowed', run(F.withJson(COURSE, 'module-00/module.json', function (d) { d.lessons[1].widget = 'future-widget'; d.build.widget = 'future-widget'; })).errors.length, 0);

// expect(label, files, file suffix, field, message pattern)
function expect(label, files, fileSuffix, field, pattern) {
  var r = run(files);
  var hit = r.errors.filter(function (e) {
    return e.file.slice(-fileSuffix.length) === fileSuffix && e.field === field && (!pattern || pattern.test(e.message));
  });
  checks++;
  if (!hit.length) {
    failures++;
    console.log('  FAIL ' + label + ': no error on ' + fileSuffix + ' ' + field + (pattern ? ' ' + pattern : '') + '; got:\n    ' + (r.errors.map(V.formatProblem).join('\n    ') || '(no errors)'));
  }
}
function mod(fn) { return F.withJson(COURSE, 'module-00/module.json', fn); }
function qs(fn) { return F.withJson(COURSE, 'module-00/questions.json', fn); }
function course(fn) { return F.withJson(COURSE, 'practice-course/course.json', fn); }

// ── Unknown schema ──
expect('course schema 2', course(function (d) { d.schema = 2; }), 'course.json', 'schema', /unknown schema 2/);
expect('module schema missing', mod(function (d) { delete d.schema; }), 'module.json', 'schema', /unknown schema/);
expect('questions schema "1"', qs(function (d) { d.schema = '1'; }), 'questions.json', 'schema', /unknown schema "1"/);

// ── Missing required fields ──
expect('course id missing', course(function (d) { delete d.id; }), 'course.json', 'id', /missing/);
expect('course title empty', course(function (d) { d.title = '  '; }), 'course.json', 'title', /non-empty string/);
expect('course module status missing', course(function (d) { delete d.modules[0].status; }), 'course.json', 'modules[0].status', /one of planned, draft, ready/);
expect('course module doneWhen missing', course(function (d) { delete d.modules[1].doneWhen; }), 'course.json', 'modules[1].doneWhen', /missing/);
expect('module title missing', mod(function (d) { delete d.title; }), 'module.json', 'title', /missing/);
expect('module contentVersion missing', mod(function (d) { delete d.contentVersion; }), 'module.json', 'contentVersion', /missing/);
expect('module lessons not a list', mod(function (d) { d.lessons = {}; }), 'module.json', 'lessons', /a list/);
expect('lesson title missing', mod(function (d) { delete d.lessons[0].title; }), 'module.json', 'lessons[0].title', /missing/);
expect('reading role wrong', mod(function (d) { d.readings[0].role = 'main'; }), 'module.json', 'readings[0].role', /not "main"/);
expect('reading paperTemplate missing', mod(function (d) { delete d.readings[1].paperTemplate; }), 'module.json', 'readings[1].paperTemplate', /missing/);
expect('test closedBook missing', mod(function (d) { delete d.tests[0].closedBook; }), 'module.json', 'tests[0].closedBook', /missing/);
expect('random test count missing', mod(function (d) { delete d.tests[1].select.count; }), 'module.json', 'tests[1].select.count', /count/);
expect('question prompt missing', qs(function (d) { delete d.questions[0].prompt; }), 'questions.json', 'questions[0].prompt', /missing/);
expect('question type unknown', qs(function (d) { d.questions[1].type = 'essay'; }), 'questions.json', 'questions[1].type', /not "essay"/);
expect('derivation rubric missing', qs(function (d) { delete d.questions[2].rubric; }), 'questions.json', 'questions[2].rubric', /missing/);
expect('short rubric empty', qs(function (d) { d.questions[3].rubric = []; }), 'questions.json', 'questions[3].rubric', /not be empty/);
expect('source howRead unknown', mod(function (d) { d.sources[0].howRead = 'skimmed'; }), 'module.json', 'sources[0].howRead', /not "skimmed"/);
expect('media url not a link', mod(function (d) { d.media[0].url = 'javascript:alert(1)'; }), 'module.json', 'media[0].url', /http\(s\)/);
expect('reading freeUrl not a link', mod(function (d) { d.readings[0].freeUrl = 'ftp://x'; }), 'module.json', 'readings[0].freeUrl', /http\(s\)/);
expect('media delivery not link', mod(function (d) { d.media[0].delivery = 'hosted'; }), 'module.json', 'media[0].delivery', /not "hosted"/);

// ── Duplicate ids ──
expect('duplicate lesson id', mod(function (d) { d.lessons[1].id = 'l01'; }), 'module.json', 'lessons[1].id', /duplicate id "l01"/);
expect('duplicate question id', qs(function (d) { d.questions[3].id = 'q-num'; }), 'questions.json', 'questions[3].id', /duplicate id "q-num"/);
expect('duplicate module id in the course', course(function (d) { d.modules[1].id = 'module-00'; }), 'course.json', 'modules[1].id', /duplicate/);
expect('duplicate module number', course(function (d) { d.modules[1].number = 0; }), 'course.json', 'modules[1].number', /duplicate module number 0/);
expect('duplicate test id', mod(function (d) { d.tests[1].id = 'skip'; }), 'module.json', 'tests[1].id', /duplicate/);
expect('duplicate part id', qs(function (d) { d.questions[0].parts[1].id = 'flight_t'; }), 'questions.json', 'questions[0].parts[1].id', /duplicate/);
expect('duplicate source id', mod(function (d) { d.sources[1].id = 'fake2001'; }), 'module.json', 'sources[1].id', /duplicate/);
expect('bad lesson id', mod(function (d) { d.lessons[0].id = 'Lesson_1'; }), 'module.json', 'lessons[0].id', /lower-case/);
expect('reserved lesson id', mod(function (d) { d.lessons[0].id = 'test'; }), 'module.json', 'lessons[0].id', /reserved/);

// ── Lesson files ──
expect('lesson file absent', mod(function (d) { d.lessons[0].file = 'lessons/99-missing.md'; }), 'module.json', 'lessons[0].file', /not in the module folder/);
expect('lesson file empty', COURSE.map(function (f) { return /01-pretend-maths\.md$/.test(f.path) ? { path: f.path, text: ' \n\n' } : f; }),
  'lessons/01-pretend-maths.md', '(body)', /empty/);
expect('lesson file not valid JSON neighbour', COURSE.map(function (f) { return /questions\.json$/.test(f.path) ? { path: f.path, text: '{ nope' } : f; }),
  'questions.json', '(json)', /not valid JSON/);

// ── Pointers that point at nothing ──
expect('question lesson unknown', qs(function (d) { d.questions[0].lesson = 'l99'; }), 'questions.json', 'questions[0].lesson', /"l99"/);
expect('question tag unknown', qs(function (d) { d.questions[1].tags = ['skip', 'final']; }), 'questions.json', 'questions[1].tags[1]', /"final"/);
expect('question with no tags', qs(function (d) { d.questions[1].tags = []; }), 'questions.json', 'questions[1].tags', /non-empty/);
// Retired: in no test, kept for the attempts already taken.
function retire(tags, retired) {
  return function (d) { d.questions.push(Object.assign(JSON.parse(JSON.stringify(d.questions[0])), { id: 'q-old', tags: tags, retired: retired })); };
}
var old = run(qs(retire([], true)));
eq('a retired question in no test passes, with no warning', [old.errors.length, old.warnings.length], [0, 0]);
expect('a retired question still in a test', qs(retire(['exit'], true)), 'questions.json', 'questions[4].tags', /retired/);
expect('retired is true or false', qs(retire([], 'yes')), 'questions.json', 'questions[4].retired', /true or false/);
expect('a question that is not retired needs a test', qs(retire([], false)), 'questions.json', 'questions[4].tags', /non-empty/);
expect('a retired question does not fill a draw', F.withJson(qs(retire([], true)), 'module-00/module.json', function (d) { d.tests[1].select.count = 4; }), 'module.json', 'tests[1].select.count', /only 3/);
expect('lesson source unknown', mod(function (d) { d.lessons[1].sources.push('ghost1999'); }), 'module.json', 'lessons[1].sources[2]', /"ghost1999"/);
expect('reading not in the source ledger', mod(function (d) { d.sources.splice(1, 1); d.lessons[1].sources = ['fake2001']; }), 'module.json', 'readings[1].id', /no entry in sources/);
expect('reading sources unknown', mod(function (d) { d.readings[0].sources = ['ghost1999']; }), 'module.json', 'readings[0].sources[0]', /"ghost1999"/);
expect('build lesson unknown', mod(function (d) { d.build.lessonId = 'l09'; }), 'module.json', 'build.lessonId', /"l09"/);
expect('questions.json for another module', qs(function (d) { d.moduleId = 'module-07'; }), 'questions.json', 'moduleId', /does not match/);
expect('module not listed in the course', mod(function (d) { d.id = 'module-05'; }), 'module.json', 'id', /not listed/);
expect('module for another course', mod(function (d) { d.courseId = 'other-course'; }), 'module.json', 'courseId', /not this course/);
expect('module number disagrees with the course', mod(function (d) { d.number = 4; }), 'module.json', 'number', /in the course/);

// ── Tests that cannot be drawn or passed ──
expect('random test draws more than the pool', mod(function (d) { d.tests[1].select.count = 4; }), 'module.json', 'tests[1].select.count', /only 3/);
expect('test tag with no questions', F.withJson(qs(function (d) { d.questions.forEach(function (q) { q.tags = q.tags.filter(function (t) { return t !== 'skip'; }); if (!q.tags.length) q.tags = ['exit']; }); }), 'x', function () {}),
  'module.json', 'tests[0].select.tag', /no question/);
expect('count rule needs more than an attempt has', mod(function (d) { d.tests[1].pass.need = 4; }), 'module.json', 'tests[1].pass.need', /only 3/);
expect('groups rule names a group with no questions', mod(function (d) { d.tests[0].pass.groups.push({ group: 'C', need: 1 }); }), 'module.json', 'tests[0].pass.groups[2].group', /group "C"/);
expect('groups rule needs more than the group has', mod(function (d) { d.tests[0].pass.groups[1].need = 2; }), 'module.json', 'tests[0].pass.groups[1].need', /has 1/);
expect('groups need neither "all" nor a number', mod(function (d) { d.tests[0].pass.groups[0].need = 'most'; }), 'module.json', 'tests[0].pass.groups[0].need', /"all"/);
expect('pass rule unknown', mod(function (d) { d.tests[1].pass.rule = 'vibes'; }), 'module.json', 'tests[1].pass.rule', /not "vibes"/);

// ── mc and numeric ──
expect('mc correct out of range', qs(function (d) { d.questions[1].correct = 3; }), 'questions.json', 'questions[1].correct', /0 to 2, not 3/);
expect('mc correct negative', qs(function (d) { d.questions[1].correct = -1; }), 'questions.json', 'questions[1].correct', /not -1/);
expect('mc correct not a number', qs(function (d) { d.questions[1].correct = '1'; }), 'questions.json', 'questions[1].correct', /not "1"/);
['None of the above', 'All of the above.', 'two of these options above', 'Any of the answers below'].forEach(function (text) {
  expect('mc option that depends on its place: ' + text, qs(function (d) { d.questions[1].options[2] = text; }), 'questions.json', 'questions[1].options[2]', /new order/);
});
eq('mc: "above" on its own is allowed', run(qs(function (d) { d.questions[1].options[2] = 'The foot is above the knee, and most of the push is below it'; })).errors.length, 0);
expect('mc with one option', qs(function (d) { d.questions[1].options = ['Only']; d.questions[1].correct = 0; }), 'questions.json', 'questions[1].options', /two options/);
expect('numeric answer not finite', qs(function (d) { d.questions[0].parts[0].answer = '0.25'; }), 'questions.json', 'questions[0].parts[0].answer', /finite/);
expect('numeric answer missing', qs(function (d) { delete d.questions[0].parts[1].answer; }), 'questions.json', 'questions[0].parts[1].answer', /missing/);
expect('numeric part with no tolerance and no default', qs(function (d) { delete d.numericDefaults; }), 'questions.json', 'questions[0].parts[0].tolerance', /numericDefaults/);
expect('numeric tolerance negative', qs(function (d) { d.questions[0].parts[1].tolerance = { abs: -1 }; }), 'questions.json', 'questions[0].parts[1].tolerance.abs', /zero or more/);
expect('numeric tolerance empty', qs(function (d) { d.questions[0].parts[1].tolerance = {}; }), 'questions.json', 'questions[0].parts[1].tolerance', /rel or abs/);
expect('numeric signed not a boolean', qs(function (d) { d.questions[0].parts[0].signed = 'yes'; }), 'questions.json', 'questions[0].parts[0].signed', /true or false/);
expect('numeric with no parts', qs(function (d) { d.questions[0].parts = []; }), 'questions.json', 'questions[0].parts', /at least one part/);
expect('followUp rubric missing', qs(function (d) { delete d.questions[0].followUp.rubric; }), 'questions.json', 'questions[0].followUp.rubric', /missing/);

// ── Firestore shape ──
expect('a list inside a list', qs(function (d) { d.questions[1].options = [['a'], 'b']; }), 'questions.json', 'questions[1].options[0]', /inside a list/);

// ── Package shape ──
expect('empty folder', [], '(folder)', '(top)', /no course\.json or module\.json/);
expect('two course.json files', COURSE.concat([{ path: 'other/course.json', text: '{}' }]), 'other/course.json, practice-course/course.json', '(folder)', /more than one/);
expect('module.json with no questions.json while it has tests', COURSE.filter(function (f) { return !/questions\.json$/.test(f.path); }), 'module-00/questions.json', '(file)', /has tests/);
expect('a module outside the course folder', COURSE.concat(MODULE_ONLY.map(function (f) { return { path: 'elsewhere/' + f.path, text: f.text }; })), 'elsewhere/module-00/module.json', '(folder)', /outside the course folder/);

// ── Warnings do not block ──
// ── Papers ──
var P = 'practice-course/module-00/papers/';
eq('papers: one named after a reading is fine', run(COURSE.concat([F.paper(P + 'madeup2002.pdf'), F.paper(P + 'fake2001.pdf')])).errors.map(V.formatProblem), []);
expect('papers: a name that is no reading', COURSE.concat([F.paper(P + 'nobody1999.pdf')]), 'papers/nobody1999.pdf', '(name)', /no reading "nobody1999"/);
expect('papers: an upper-case name', COURSE.concat([F.paper(P + 'Madeup2002.pdf')]), 'papers/Madeup2002.pdf', '(name)', /lower case/);
expect('papers: a file that is not a PDF', COURSE.concat([F.paper(P + 'madeup2002.pdf', '<html>not a paper</html>', true)]), 'papers/madeup2002.pdf', '(file)', /not a PDF/);
expect('papers: an empty file', COURSE.concat([F.paper(P + 'madeup2002.pdf', '', true)]), 'papers/madeup2002.pdf', '(file)', /empty/);
var noHash = F.paper(P + 'madeup2002.pdf'); noHash.sha256 = null;
expect('papers: no fingerprint', COURSE.concat([noHash]), 'papers/madeup2002.pdf', '(file)', /SHA-256/);
expect('papers: over 40 MB', COURSE.concat([F.paper(P + 'madeup2002.pdf', V.MAX_PAPER_BYTES + 1)]), 'papers/madeup2002.pdf', '(file)', /over 40 MB/);
var head = F.paper(P + 'madeup2002.pdf', 'x'); head.size = V.MAX_PAPER_BYTES + 5; head.sha256 = null;
var tooBig = run(COURSE.concat([head])).errors.map(V.formatProblem);
eq('papers: one too large to read whole is named once, by size', tooBig, ['practice-course/module-00/papers/madeup2002.pdf: (file): over 40 MB: too large to store']);
var stray = run(COURSE.concat([F.paper('practice-course/papers/madeup2002.pdf')]));
eq('papers: one outside a module folder is a warning', [stray.errors.length, stray.warnings.map(function (w) { return w.file; })], [0, ['practice-course/papers/madeup2002.pdf']]);
expect('lesson id "paper" is reserved', mod(function (d) { d.lessons[0].id = 'paper'; }), 'module-00/module.json', 'lessons[0].id', /reserved/);

var warned = run(mod(function (d) { d.status = 'ready'; }));
eq('status disagreeing with the course is a warning, not an error', [warned.errors.length, warned.warnings.length > 0, warned.warnings[0].field], [0, true, 'status']);

var negative = run(qs(function (d) { d.questions[0].parts[0].answer = -0.25; }));
eq('negative answer without signed: a warning, not an error', [negative.errors.length, negative.warnings.map(function (w) { return w.field; })], [0, ['questions[0].parts[0].signed']]);
eq('negative answer with signed: true: no warning', run(qs(function (d) { d.questions[0].parts[0].answer = -0.25; d.questions[0].parts[0].signed = true; })).warnings.length, 0);

// Time estimates are not used: each weeks or minutes field is a warning naming it, never an error
var timed = run(F.withJson(mod(function (d) { d.weeks = '3'; d.lessons[0].minutes = 35; }), 'course.json',
  function (d) { d.modules[0].weeks = '3, or skip by test'; }));
eq('time estimates: warnings, not errors', timed.errors.map(V.formatProblem), []);
eq('time estimates: one warning per field, by file and field', timed.warnings.map(function (w) { return w.file.replace(/^practice-course\//, '') + ' ' + w.field; }).sort(),
  ['course.json modules[0].weeks', 'module-00/module.json lessons[0].minutes', 'module-00/module.json weeks']);
eq('time estimates: the message says to remove it', /no time estimates; remove it/.test(timed.warnings[0].message), true);
var weekly = run(F.withJson(COURSE, 'course.json', function (d) { d.weeklyRhythm = ['Four paper sessions.']; }));
eq('weekly plan: a warning on weeklyRhythm, not an error', [weekly.errors.length, weekly.warnings.map(function (w) { return w.field; })], [0, ['weeklyRhythm']]);
// Hints: a string on a question, a boolean on a test; hints on with questions lacking one is a warning
expect('hint must be a string', qs(function (d) { d.questions[0].hint = 3; }), 'module-00/questions.json', 'questions[0].hint', /string/);
expect('hints must be true or false', mod(function (d) { d.tests[1].hints = 'yes'; }), 'module-00/module.json', 'tests[1].hints', /bool|true|false/);
var halfHinted = run(qs(function (d) { delete d.questions[3].hint; }));
eq('hints on, one exit question without a hint: a warning naming it', [halfHinted.errors.length, halfHinted.warnings.map(function (w) { return w.field + ': ' + w.message; })],
  [0, ['tests[1].hints: hints are on but 1 of 3 questions have none: q-short']]);
var unhinted = run(qs(function (d) { d.questions.forEach(function (q) { delete q.hint; }); }));
eq('hints on, no question with a hint: one warning', unhinted.warnings.map(function (w) { return w.message; }), ['hints are on but no question tagged "exit" has a hint']);
var docsTimed = I.docsFor(I.buildPackage(mod(function (d) { d.lessons[0].minutes = 35; })));
eq('time estimates: a lesson doc never carries minutes', 'minutes' in docsTimed.modules[0].lessons.l01, false);

// ── equations.json ──
function eqs(fn) { return F.withJson(COURSE, 'module-00/equations.json', fn); }
var E = 'module-00/equations.json';
expect('equations: schema', eqs(function (d) { delete d.schema; }), E, 'schema', /unknown schema/);
expect('equations: moduleId must match', eqs(function (d) { d.moduleId = 'module-09'; }), E, 'moduleId', /does not match module.json id "module-00"/);
expect('equations: a list of equations', eqs(function (d) { d.equations = {}; }), E, 'equations', /must be a list/);
expect('equations: ids unique', eqs(function (d) { d.equations[1].id = d.equations[0].id; }), E, 'equations[1].id', /duplicate id/);
expect('equations: ids route-safe', eqs(function (d) { d.equations[0].id = 'Step Time'; }), E, 'equations[0].id', /lower-case/);
expect('equations: the lesson must be the module\'s', eqs(function (d) { d.equations[0].lesson = 'l09'; }), E, 'equations[0].lesson', /not in module.json lessons/);
expect('equations: a display equation', eqs(function (d) { delete d.equations[0].tex; }), E, 'equations[0].tex', /missing/);
expect('equations: a variable needs a name', eqs(function (d) { delete d.equations[0].vars[1].name; }), E, 'equations[0].vars[1].name', /missing/);
expect('equations: two variables at least', eqs(function (d) { d.equations[0].vars = d.equations[0].vars.slice(0, 1); }), E, 'equations[0].vars', /at least two variables/);
expect('equations: variable ids unique', eqs(function (d) { d.equations[1].vars[1].id = 'm'; }), E, 'equations[1].vars[1].id', /duplicate id "m"/);
expect('equations: something to find', eqs(function (d) { d.equations[0].solve = []; }), E, 'equations[0].solve', /at least one/);
expect('equations: a form needs an expression', eqs(function (d) { delete d.equations[0].solve[1].expr; }), E, 'equations[0].solve[1].expr', /missing/);
expect('equations: also is a list', eqs(function (d) { d.equations[0].also = { name: 'x' }; }), E, 'equations[0].also', /must be a list/);
expect('equations: note levels', eqs(function (d) { d.equations[1].notes[0].level = 'loud'; }), E, 'equations[1].notes[0].level', /must be one of info, warn/);
expect('equations: decimal places 0 to 6', eqs(function (d) { d.equations[0].vars[1].dp = 9; }), E, 'equations[0].vars[1].dp', /0 to 6/);
expect('equations: a constant needs a value', eqs(function (d) { delete d.constants[0].value; }), E, 'constants[0].value', /missing/);
expect('equations: a constant cannot be a function name', eqs(function (d) { d.constants[0].id = 'sqrt'; }), E, 'constants[0].id', /function or constant/);
expect('equations: a wrong rearrangement, with the full path', eqs(function (d) { d.equations[1].solve[1].expr = 'W * g'; }), E, 'equations[1].solve[1].expr', /check the rearrangement/);
expect('equations: a name the equation lacks', eqs(function (d) { d.equations[1].solve[0].expr = 'mass * g'; }), E, 'equations[1].solve[0].expr', /unknown name "mass"/);
expect('equations: a missing constant', eqs(function (d) { d.constants = []; }), E, 'equations[1].solve[0].expr', /unknown name "g"/);
expect('equations: module id "equations" is the sheet\'s', mod(function (d) { d.id = 'equations'; }), 'module-00/module.json', 'id', /equation sheet/);
expect('equations: none in module.json', mod(function (d) { d.equations = []; }), 'module-00/module.json', 'equations', /belongs in equations.json/);
var spare = run(eqs(function (d) { d.equations[0].vars.push({ id: 'spare', tex: 's', name: 'Spare', example: 1 }); }));
eq('equations: an unused variable is a warning with its path', [spare.errors.length, spare.warnings.map(V.formatProblem)],
  [0, ['practice-course/module-00/equations.json: equations[0].vars[2]: spare is not used by any expression']]);
var emptySheet = run(eqs(function (d) { d.equations = []; delete d.metrics; delete d.derived; }));
eq('equations: an empty list is a warning', [emptySheet.errors.length, emptySheet.warnings.map(function (w) { return w.field; })], [0, ['equations']]);
eq('equations: none at all is fine', run(COURSE.filter(function (f) { return !/equations\.json$/.test(f.path); })).errors.length, 0);

// ── Messages name the file and field ──
// ── equations.json: the runner's numbers ──
expect('metrics: a list', eqs(function (d) { d.metrics = {}; }), E, 'metrics', /must be a list/);
expect('metrics: an example to start from', eqs(function (d) { delete d.metrics[0].example; }), E, 'metrics[0].example', /missing/);
expect('metrics: known kinds', eqs(function (d) { d.metrics[1].kind = 'tempo'; }), E, 'metrics[1].kind', /must be one of pace/);
expect('metrics: a pace\'s unit', eqs(function (d) { d.metrics[1].unit = '/mi'; }), E, 'metrics[1].unit', /"min\/" and the distance/);
expect('metrics: a pace in seconds', eqs(function (d) { d.metrics[1].example = 0; }), E, 'metrics[1].example', /more than 0/);
expect('metrics: not a constant\'s name', eqs(function (d) { d.metrics[0].id = 'g'; }), E, 'metrics[0].id', /already a constant/);
expect('metrics: not a variable\'s name', eqs(function (d) { d.metrics[1].id = 'v'; }), E, 'metrics[1].id', /also a variable of an equation/);
expect('metrics: ids unique across metrics and derived', eqs(function (d) { d.derived[0].id = 'weight_lb'; }), E, 'derived[0].id', /already a metric/);
expect('derived: from metrics and constants only', eqs(function (d) { d.derived[0].expr = '0.4536 * m'; }), E, 'derived[0].expr', /uses "m": a derived quantity is worked out from the metrics and constants only/);
expect('derived: an expression that reads', eqs(function (d) { d.derived[0].expr = '0.4536 *'; }), E, 'derived[0].expr', /expected a number/);
expect('derived: a number at the examples', eqs(function (d) { d.derived[0].expr = 'sqrt(0 - weight_lb)'; }), E, 'derived[0].expr', /gives no number/);
expect('derived: decimal places 0 to 6', eqs(function (d) { d.derived[0].dp = 7; }), E, 'derived[0].dp', /0 to 6/);
expect('from: an object', eqs(function (d) { d.equations[2].vars[0].from = 'mass_kg'; }), E, 'equations[2].vars[0].from', /must be an object/);
expect('from: an expression', eqs(function (d) { d.equations[2].vars[0].from = {}; }), E, 'equations[2].vars[0].from.expr', /missing/);
expect('from: estimate is true or false', eqs(function (d) { d.equations[2].vars[0].from.estimate = 'yes'; }), E, 'equations[2].vars[0].from.estimate', /true or false/);
expect('from: a wrong conversion, with the full path', eqs(function (d) { d.equations[2].vars[1].from.expr = '1000 / pace_mi'; }), E, 'equations[2].vars[1].from.expr',
  /gives 2\.48756 for v from the metrics' examples, more than 2% from its starting value 4/);
expect('from: names the module has', eqs(function (d) { d.equations[2].vars[0].from.expr = 'mass_lb'; }), E, 'equations[2].vars[0].from.expr', /unknown name "mass_lb"/);
expect('from: none in module.json', mod(function (d) { d.equationMetrics = []; }), 'module-00/module.json', 'equationMetrics', /belongs in equations.json/);
var unusedRun = run(eqs(function (d) { delete d.equations[2].vars[1].from; d.equations[2].vars[0].from = { expr: '0.4536 * weight_lb' }; }));
eq('runner numbers nothing uses are warnings', [unusedRun.errors.length, unusedRun.warnings.map(V.formatProblem)], [0, [
  'practice-course/module-00/equations.json: metrics[1]: pace_mi is not used by any derived quantity or from',
  'practice-course/module-00/equations.json: derived[0]: mass_kg is not used by any from']]);

// ── A lesson's widgetData (made-up values) ──
function withData(text, fn) {
  var files = F.withJson(COURSE, 'module-00/module.json', function (d) { d.lessons[1].widgetData = 'data/l02-example.json'; if (fn) fn(d); });
  if (text !== null) files.push({ path: 'practice-course/module-00/data/l02-example.json', text: text });
  return files;
}
var wdOk = run(withData(JSON.stringify({ tabs: { Curve: 'Time\tForce\n0\t0' }, settings: { mass: '60' } })));
eq('widgetData: a JSON object in the module folder is fine', [wdOk.errors.map(V.formatProblem), wdOk.warnings.map(V.formatProblem)], [[], []]);
expect('widgetData: not a .json file', withData('{}', function (d) { d.lessons[1].widgetData = 'data/l02.txt'; }), 'module-00/module.json', 'lessons[1].widgetData', /must name a \.json file/);
expect('widgetData: the file is missing', withData(null), 'module-00/module.json', 'lessons[1].widgetData', /is not in the module folder/);
expect('widgetData: not JSON', withData('{ tabs: '), 'module-00/data/l02-example.json', '(file)', /not valid JSON/);
expect('widgetData: a list, not an object', withData('[1, 2]'), 'module-00/data/l02-example.json', '(file)', /must be a JSON object/);
expect('widgetData: a list inside a list', withData(JSON.stringify({ rows: [[0, 1], [2, 3]] })), 'module-00/data/l02-example.json', '(file)', /list inside a list/);
expect('widgetData: a list inside a list, deeper down', withData(JSON.stringify({ a: { b: [{ c: [[1]] }] } })), 'module-00/data/l02-example.json', '(file)', /list inside a list/);
expect('widgetData: too big', withData(JSON.stringify({ t: new Array(200002).join('x') })), 'module-00/data/l02-example.json', '(file)', /over 200 KB/);
var wdNoWidget = run(withData('{}', function (d) { delete d.lessons[1].widget; }));
eq('widgetData: without a widget it is a warning, not an error', [wdNoWidget.errors.length, wdNoWidget.warnings.map(V.formatProblem)], [0, ['practice-course/module-00/module.json: lessons[1].widgetData: the lesson names no widget, so nothing reads this']]);

// ── A lesson's blocks: a tool or a box to write in (made-up text) ──
function withBlocks(blocks, body) {
  return F.withJson(COURSE, 'module-00/module.json', function (d) { d.lessons[1].blocks = blocks; }).map(function (f) {
    return /02-pretend-build\.md$/.test(f.path) ? { path: f.path, text: body === undefined ? f.text + '\n## Pretend part two\n\nMore pretend text.\n' : body } : f;
  });
}
var blOk = run(withBlocks([{ id: 'sim', tool: 'stride-calculator', before: 'Pretend part two' }, { id: 'page', write: 'Your page', hint: 'Say *why*.', words: 300 }]));
eq('blocks: a tool before a heading and a box after the text are fine', [blOk.errors.map(V.formatProblem), blOk.warnings.map(V.formatProblem)], [[], []]);
expect('blocks: not a list', withBlocks({}), 'module-00/module.json', 'lessons[1].blocks', /must be a list/);
expect('blocks: a bad id', withBlocks([{ id: 'Part D', write: 'x' }]), 'module-00/module.json', 'lessons[1].blocks[0].id', /lowercase/);
expect('blocks: the same id twice', withBlocks([{ id: 'a', write: 'x' }, { id: 'a', write: 'y' }]), 'module-00/module.json', 'lessons[1].blocks[1].id', /duplicate/);
expect('blocks: neither tool nor write', withBlocks([{ id: 'a' }]), 'module-00/module.json', 'lessons[1].blocks[0]', /exactly one of tool/);
expect('blocks: both tool and write', withBlocks([{ id: 'a', tool: 't', write: 'w' }]), 'module-00/module.json', 'lessons[1].blocks[0]', /exactly one of tool/);
expect('blocks: a heading the lesson lacks', withBlocks([{ id: 'a', write: 'w', before: 'No such part' }]), 'module-00/module.json', 'lessons[1].blocks[0].before', /has no "## No such part" heading/);
expect('blocks: a hint on a tool', withBlocks([{ id: 'a', tool: 't', hint: 'h' }]), 'module-00/module.json', 'lessons[1].blocks[0].hint', /only a box to write in/);
expect('blocks: words out of range', withBlocks([{ id: 'a', write: 'w', words: 5 }]), 'module-00/module.json', 'lessons[1].blocks[0].words', /20 to 2,000/);
expect('blocks: an unknown field', withBlocks([{ id: 'a', write: 'w', after: 'x' }]), 'module-00/module.json', 'lessons[1].blocks[0].after', /not a block field/);
expect('blocks: too many', withBlocks([1, 2, 3, 4, 5, 6, 7].map(function (n) { return { id: 'b' + n, write: 'w' }; })), 'module-00/module.json', 'lessons[1].blocks', /at most 6/);

var one = run(qs(function (d) { d.questions[1].correct = 9; })).errors[0];
eq('formatted problem: file, field and message', V.formatProblem(one), 'practice-course/module-00/questions.json: questions[1].correct: must be an option index from 0 to 2, not 9');

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
