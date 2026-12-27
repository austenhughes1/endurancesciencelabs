// ════════════════════════════════════════════════════════════════
// courses/course-import.test.js
//
// The import page's pure half (courses/lib/course-import.js): the folder
// becomes a package, the package becomes Firestore documents, and the plan
// writes only what differs. Against the made-up fixture course and a
// stand-in for what Firestore holds.
//   node courses/course-import.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var I = require('./lib/course-import.js');
var F = require('./test-fixture/load.js');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + label + ': got ' + g + ', want ' + w); }
}

var COURSE = F.files('practice-course');
var MODULE_ONLY = F.files('practice-course/module-00');

// Apply ops to a stand-in store: { path: data }. Every write is stamped like the page's.
function apply(store, ops) {
  ops.forEach(function (op) {
    if (op.type === 'set') store[op.path] = Object.assign(JSON.parse(JSON.stringify(op.data)), { importedAt: { seconds: 1 } }, op.bytes ? { data: Buffer.from(op.bytes) } : {});
    else delete store[op.path];
  });
  return store;
}
// What the import page reads back for a course: the `existing` argument.
function existingFrom(store, courseId) {
  var base = 'courses/' + courseId;
  var out = { course: store[base] ? shuffle(store[base]) : null, modules: {} };
  Object.keys(store).forEach(function (p) {
    var m = new RegExp('^' + base + '/modules/([^/]+)(?:/(lessons|questions|papers)/([^/]+))?$').exec(p);
    if (!m) return;
    var e = out.modules[m[1]] = out.modules[m[1]] || { data: null, lessons: {}, questions: {}, papers: {} };
    if (!m[2]) e.data = shuffle(store[p]);
    else e[m[2]][m[3]] = shuffle(store[p]);
  });
  return out;
}
// Firestore hands maps back in its own key order.
function shuffle(v) {
  if (Array.isArray(v)) return v.map(shuffle);
  if (v && typeof v === 'object') { var o = {}; Object.keys(v).reverse().forEach(function (k) { o[k] = shuffle(v[k]); }); return o; }
  return v;
}
function plan(files, store) {
  var docs = I.docsFor(I.buildPackage(files));
  return I.planImport(docs, existingFrom(store, docs.courseId));
}
function edit(files, suffix, fn) { return files.map(function (f) { return f.path.slice(-suffix.length) === suffix ? { path: f.path, text: fn(f.text) } : f; }); }

// ── buildPackage ──
var pkg = I.buildPackage(COURSE);
eq('package: course.json found', pkg.course && pkg.course.file, 'practice-course/course.json');
eq('package: one module, by folder', pkg.modules.map(function (m) { return m.dir; }), ['practice-course/module-00']);
eq('package: module files keyed inside the module folder', Object.keys(pkg.modules[0].files).sort(), ['equations.json', 'lessons/01-pretend-maths.md', 'lessons/02-pretend-build.md', 'module.json', 'questions.json']);
eq('package: equations.json read', [pkg.modules[0].equations.file, pkg.modules[0].equations.data.equations.length], ['practice-course/module-00/equations.json', 3]);
eq('package: equations.json that is not JSON', I.buildPackage(edit(COURSE, 'equations.json', function () { return '{ nope'; })).errors.map(function (e) { return e.file + ' ' + e.field; }),
  ['practice-course/module-00/equations.json (json)']);
eq('package: no errors', pkg.errors, []);
var dotted = I.buildPackage(COURSE.concat([{ path: 'practice-course/.DS_Store', text: 'x' }, { path: 'practice-course/module-00/.git/HEAD', text: 'x' }]));
eq('package: hidden files ignored', Object.keys(dotted.modules[0].files).length, 5);
eq('package: Windows separators and ./ handled', I.buildPackage(COURSE.map(function (f) { return { path: './' + f.path.replace(/\//g, '\\'), text: f.text }; })).modules[0].dir, 'practice-course/module-00');
var mo = I.buildPackage(MODULE_ONLY);
eq('package: a module folder alone', [mo.course, mo.modules[0].dir], [null, 'module-00']);
eq('package: a BOM is fine', I.buildPackage(edit(COURSE, 'course.json', function (t) { return '﻿' + t; })).errors, []);

// ── docsFor ──
var docs = I.docsFor(pkg);
var m0 = docs.modules[0];
eq('docs: course id', docs.courseId, 'practice-course');
eq('docs: lesson doc fields', Object.keys(m0.lessons.l02).sort(), ['bodyMd', 'order', 'sources', 'title', 'widget']);
eq('docs: lesson order and widget', [m0.lessons.l01.order, m0.lessons.l02.order, m0.lessons.l01.widget, m0.lessons.l02.widget], [0, 1, null, 'stride-calculator']);
eq('docs: lesson body from its file', /^Pretend build lesson\./.test(m0.lessons.l02.bodyMd), true);
eq('docs: module doc keeps lesson entries without bodies', [m0.data.lessons.length, 'bodyMd' in m0.data.lessons[0]], [2, false]);
eq('docs: numericDefaults travel on the module doc', m0.data.numericDefaults, { tolerance: { rel: 0.02 } });
eq('docs: equations travel on the module doc', [m0.data.equations.map(function (e) { return e.id; }), m0.data.equationConstants], [['pretend-step-time', 'pretend-weight', 'pretend-energy'],
  [{ id: 'g', value: 9.81, tex: 'g', name: 'Pretend gravity', unit: 'm/s²' }]]);
eq('docs: the runner\'s numbers travel too', [m0.data.equationMetrics.map(function (k) { return k.id; }), m0.data.equationDerived.map(function (k) { return k.id; }),
  m0.data.equations[2].vars[1].from], [['weight_lb', 'pace_mi'], ['mass_kg'], { expr: '1609.344 / pace_mi', label: 'Use pretend pace instead' }]);
var noRun = I.docsFor(I.buildPackage(F.withJson(COURSE, 'module-00/equations.json', function (d) { delete d.metrics; delete d.derived; }))).modules[0].data;
eq('docs: no metrics or derived in equations.json, no fields for them', ['equationMetrics' in noRun, 'equationDerived' in noRun, 'equationConstants' in noRun], [false, false, true]);
var noEq = I.docsFor(I.buildPackage(COURSE.filter(function (f) { return !/equations\.json$/.test(f.path); }))).modules[0].data;
eq('docs: no equations.json, no equation fields', ['equations' in noEq, 'equationConstants' in noEq], [false, false]);
eq('docs: questions keep answers and file order', [m0.questions['q-mc'].correct, m0.questions['q-num'].order, m0.questions['q-short'].order], [1, 0, 3]);
eq('docs: hints travel (the switch on the test, the text on the question)',
  [m0.data.tests.filter(function (t) { return t.id === 'exit'; })[0].hints, m0.questions['q-num'].hint],
  [true, 'Pretend hint: use $DF = t_c/(2\\,T_{step})$.']);
eq('docs: CRLF lesson bodies stored with LF', I.docsFor(I.buildPackage(edit(COURSE, '02-pretend-build.md', function (t) { return t.replace(/\n/g, '\r\n'); }))).modules[0].lessons.l02.bodyMd, m0.lessons.l02.bodyMd);

// ── First import ──
var store = {};
var p1 = plan(COURSE, store);
eq('first import: no errors', p1.errors, []);
eq('first import: course new', p1.course.status, 'new');
eq('first import: module new', [p1.modules[0].status, p1.modules[0].versionFrom, p1.modules[0].versionTo], ['new', null, 'fixture.1']);
eq('first import: 1 course + 1 module + 2 lessons + 4 questions', p1.ops.length, 8);
eq('first import: lessons added', p1.modules[0].lessons.added, ['l01', 'l02']);
eq('first import: counts', [p1.modules[0].lessonCount, p1.modules[0].questionCount, p1.modules[0].equationCount], [2, 4, 3]);
eq('first import: equations added', p1.modules[0].equations.added, ['pretend-step-time', 'pretend-weight', 'pretend-energy']);
eq('every write is under courses/, never users/', p1.ops.every(function (o) { return o.path.indexOf('courses/practice-course') === 0; }), true);
apply(store, p1.ops);
store['users/someone/courseState/practice-course'] = { lessonsDone: { 'module-00/l01': 1 } };

// ── The same package again changes nothing ──
var p2 = plan(COURSE, store);
eq('second import: no ops', p2.ops.length, 0);
eq('second import: all unchanged', [p2.course.status, p2.modules[0].status], ['unchanged', 'unchanged']);
eq('second import: lessons unchanged', p2.modules[0].lessons.unchanged, ['l01', 'l02']);
eq('second import: equations unchanged', p2.modules[0].equations.unchanged, ['pretend-step-time', 'pretend-weight', 'pretend-energy']);
// A lesson's widgetData (made-up values) goes into that lesson's doc only.
var WD = { tabs: { Curve: 'Time\tForce\n0\t0\n5\t400' }, settings: { mass: '60', time: 'ms' }, credit: { text: 'Made up.', links: [] } };
var withWd = F.withJson(COURSE, 'module-00/module.json', function (d) { d.lessons[1].widgetData = 'data/l02-example.json'; })
  .concat([{ path: 'practice-course/module-00/data/l02-example.json', text: JSON.stringify(WD, null, 2) }]);
var wdDocs = I.docsFor(I.buildPackage(withWd)).modules[0];
eq('widgetData: parsed into the lesson doc', wdDocs.lessons.l02.widgetData, WD);
eq('widgetData: a lesson without it gets no field', 'widgetData' in wdDocs.lessons.l01, false);
var pw = plan(withWd, store);
eq('widgetData: the lesson and the module doc (its lesson list names the file)', pw.ops.map(function (o) { return o.type + ' ' + o.path; }).sort(),
  ['set courses/practice-course/modules/module-00', 'set courses/practice-course/modules/module-00/lessons/l02']);
var wdStore = apply(JSON.parse(JSON.stringify(store)), pw.ops);
eq('widgetData: the same again changes nothing, whatever order Firestore keeps', plan(withWd, wdStore).ops.length, 0);
var wdEdited = withWd.map(function (f) { return /l02-example\.json$/.test(f.path) ? { path: f.path, text: JSON.stringify(Object.assign({}, WD, { settings: { mass: '61', time: 'ms' } })) } : f; });
eq('widgetData: a change to the file rewrites that lesson only', plan(wdEdited, wdStore).ops.map(function (o) { return o.path; }), ['courses/practice-course/modules/module-00/lessons/l02']);
// A lesson's blocks are part of its module.json entry, so they go into the module doc only.
var BL = [{ id: 'page', write: 'Your page', words: 300 }];
var withBl = F.withJson(COURSE, 'module-00/module.json', function (d) { d.lessons[1].blocks = BL; });
var blDocs = I.docsFor(I.buildPackage(withBl)).modules[0];
eq('blocks: in the module doc’s lesson list', blDocs.data.lessons[1].blocks, BL);
eq('blocks: not in the lesson doc', 'blocks' in blDocs.lessons.l02, false);
eq('blocks: the module doc is rewritten, the lessons aren’t', plan(withBl, store).ops.map(function (o) { return o.type + ' ' + o.path; }), ['set courses/practice-course/modules/module-00']);
var eqEdited = F.withJson(COURSE, 'module-00/equations.json', function (d) { d.equations[1].title = 'Pretend weight, renamed'; d.equations.shift(); });
var pe = plan(eqEdited, store);
eq('edited equations: the module doc only', pe.ops.map(function (o) { return o.type + ' ' + o.path; }), ['set courses/practice-course/modules/module-00']);
eq('edited equations: named in the plan', [pe.modules[0].status, pe.modules[0].equations.changed, pe.modules[0].equations.removed, pe.modules[0].equationCount],
  ['changed', ['pretend-weight'], ['pretend-step-time'], 2]);

// ── An edited lesson rewrites only that lesson ──
var edited = edit(COURSE, '02-pretend-build.md', function (t) { return t + '\nOne more pretend line.\n'; });
var p3 = plan(edited, store);
eq('edited lesson: one op', p3.ops.map(function (o) { return o.type + ' ' + o.path; }), ['set courses/practice-course/modules/module-00/lessons/l02']);
eq('edited lesson: reported as changed', [p3.modules[0].status, p3.modules[0].lessons.changed], ['changed', ['l02']]);
apply(store, p3.ops);
eq('edited lesson: then nothing again', plan(edited, store).ops.length, 0);

// ── A bumped contentVersion rewrites the module doc ──
var bumped = F.withJson(edited, 'module-00/module.json', function (d) { d.contentVersion = 'fixture.2'; });
var p4 = plan(bumped, store);
eq('version bump: module doc only', p4.ops.map(function (o) { return o.path; }), ['courses/practice-course/modules/module-00']);
eq('version bump: from and to', [p4.modules[0].versionFrom, p4.modules[0].versionTo], ['fixture.1', 'fixture.2']);

// ── A question rewritten under a new id: the old one is kept, retired ──
var rewritten = F.withJson(bumped, 'module-00/questions.json', function (d) {
  var now = JSON.parse(JSON.stringify(d.questions[0])), old = d.questions[0];
  now.id = 'q-num2'; now.prompt = 'The same question with new numbers.';
  d.questions[0] = now; old.tags = []; old.retired = true; d.questions.push(old);
});
var pr = plan(rewritten, JSON.parse(JSON.stringify(store)));
eq('rewritten: one added, one changed, nothing deleted', [pr.modules[0].questions.added, pr.modules[0].questions.changed, pr.modules[0].questions.removed], [['q-num2'], ['q-num'], []]);
eq('rewritten: the old question keeps its text and key', pr.ops.filter(function (o) { return /questions\/q-num$/.test(o.path); }).map(function (o) { return [o.type, o.data.retired, o.data.prompt === m0.questions['q-num'].prompt, o.data.parts[0].answer === m0.questions['q-num'].parts[0].answer]; }), [['set', true, true, true]]);

// ── A lesson and a question removed from the package are deleted ──
var trimmed = F.withJson(F.withJson(bumped, 'module-00/module.json', function (d) {
  d.lessons = d.lessons.slice(0, 1); d.build.lessonId = 'l01';
}), 'module-00/questions.json', function (d) { d.questions = d.questions.filter(function (q) { return q.id !== 'q-short'; }); });
var p5 = plan(trimmed, store);
eq('removed: deletes', p5.ops.filter(function (o) { return o.type === 'delete'; }).map(function (o) { return o.path.split('/').slice(-2).join('/'); }), ['lessons/l02', 'questions/q-short']);
eq('removed: reported', [p5.modules[0].lessons.removed, p5.modules[0].questions.removed], [['l02'], ['q-short']]);
apply(store, p5.ops);
eq('removed: progress under users/ untouched', store['users/someone/courseState/practice-course'], { lessonsDone: { 'module-00/l01': 1 } });

// ── A module folder alone ──
eq('module alone, course not stored: refused', plan(MODULE_ONLY, {}).errors[0].message.indexOf('not in Firestore yet') !== -1, true);
eq('module alone, course not stored: no ops', plan(MODULE_ONLY, {}).ops.length, 0);
var pm = plan(MODULE_ONLY, store);
eq('module alone, course stored: no errors', pm.errors, []);
eq('module alone: course not planned', pm.course, null);
eq('module alone: restores the deleted lesson and question', pm.ops.filter(function (o) { return /lessons\/l02$|questions\/q-short$/.test(o.path); }).length, 2);
var other = F.withJson(MODULE_ONLY, 'module.json', function (d) { d.id = 'module-09'; });
other = F.withJson(other, 'questions.json', function (d) { d.moduleId = 'module-09'; });
eq('module alone, not in the stored course list: refused', /not in the stored course's module list/.test(plan(other, store).errors[0].message), true);

// ── Papers ──
var PP = 'practice-course/module-00/papers/';
var small = F.paper(PP + 'madeup2002.pdf', 'pretend paper, first copy');
var big = F.paper(PP + 'fake2001.pdf', 1600000);
var withPapers = COURSE.concat([small, big]);
var pk = I.buildPackage(withPapers);
eq('papers: found in the module folder', pk.modules[0].papers.map(function (p) { return [p.readingId, p.name, p.size]; }), [['fake2001', 'fake2001.pdf', 1600000], ['madeup2002', 'madeup2002.pdf', small.bytes.length]]);
eq('papers: not among the text files', Object.keys(pk.modules[0].files).some(function (k) { return /\.pdf$/.test(k); }), false);
eq('papers: none outside a module', pk.strayPapers, []);
eq('papers: one outside a module is set aside', I.buildPackage(COURSE.concat([F.paper('practice-course/papers/madeup2002.pdf')])).strayPapers, ['practice-course/papers/madeup2002.pdf']);
var pd = I.docsFor(pk).modules[0].papers;
eq('papers: chunks of at most 750,000 bytes', pd.fake2001.chunks.map(function (c) { return c.length; }), [750000, 750000, 100000]);
eq('papers: chunks put back are the file', Buffer.concat(pd.fake2001.chunks.map(function (c) { return Buffer.from(c); })).equals(Buffer.from(big.bytes)), true);
eq('papers: meta', pd.madeup2002.meta, { readingId: 'madeup2002', fileName: 'madeup2002.pdf', contentType: 'application/pdf', size: small.bytes.length, sha256: small.sha256, chunks: 1 });
eq('papers: a module without papers has none in its docs', I.docsFor(I.buildPackage(COURSE)).modules[0].papers, null);
eq('chunk ids carry the hash', I.chunkId('abcdef0123456789ffff', 7), 'abcdef0123456789-007');

var ps = {};
apply(ps, plan(COURSE, ps).ops);
var q1 = plan(withPapers, ps);
var mPath = 'courses/practice-course/modules/module-00';
function short(o) { return o.type + ' ' + o.path.slice(mPath.length + 1); }
eq('papers, first import: chunks then the paper doc', q1.ops.map(short), [
  'set papers/fake2001/chunks/' + I.chunkId(big.sha256, 0), 'set papers/fake2001/chunks/' + I.chunkId(big.sha256, 1), 'set papers/fake2001/chunks/' + I.chunkId(big.sha256, 2), 'set papers/fake2001',
  'set papers/madeup2002/chunks/' + I.chunkId(small.sha256, 0), 'set papers/madeup2002']);
eq('papers, first import: reported', [q1.modules[0].status, q1.modules[0].papers.added, q1.modules[0].paperCount, q1.modules[0].paperBytes], ['changed', ['fake2001', 'madeup2002'], 2, 1600000 + small.bytes.length]);
eq('papers, first import: chunk docs say where they sit', q1.ops[1].data, { i: 1, of: 3, sha256: big.sha256 });
apply(ps, q1.ops);
eq('papers, same files again: nothing', plan(withPapers, ps).ops.length, 0);
eq('papers, a folder without papers keeps the stored ones', [plan(COURSE, ps).ops.length, plan(COURSE, ps).modules[0].papers.unchanged], [0, ['fake2001', 'madeup2002']]);

var small2 = F.paper(PP + 'madeup2002.pdf', 'pretend paper, second copy');
var q2 = plan(COURSE.concat([small2, big]), ps);
eq('papers, a new copy: new chunk, paper doc, then the old chunk goes', q2.ops.map(short), [
  'set papers/madeup2002/chunks/' + I.chunkId(small2.sha256, 0), 'set papers/madeup2002', 'delete papers/madeup2002/chunks/' + I.chunkId(small.sha256, 0)]);
eq('papers, a new copy: reported', [q2.modules[0].papers.changed, q2.modules[0].papers.unchanged], [['madeup2002'], ['fake2001']]);
apply(ps, q2.ops);
eq('papers, a new copy: only its chunk is left', Object.keys(ps).filter(function (k) { return k.indexOf('/papers/madeup2002/chunks/') !== -1; }), [mPath + '/papers/madeup2002/chunks/' + I.chunkId(small2.sha256, 0)]);

var q3 = plan(COURSE.concat([big]), ps);
eq('papers, left out of a folder with papers: deleted, chunks first', q3.ops.map(short), ['delete papers/madeup2002/chunks/' + I.chunkId(small2.sha256, 0), 'delete papers/madeup2002']);
var noReading = F.withJson(COURSE, 'module-00/module.json', function (d) {
  d.readings = d.readings.filter(function (r) { return r.id !== 'fake2001'; });
  d.sources = d.sources.filter(function (r) { return r.id !== 'fake2001'; });
  d.lessons.forEach(function (l) { l.sources = (l.sources || []).filter(function (x) { return x !== 'fake2001'; }); });
});
var q4 = plan(noReading, ps);
eq('papers, reading removed (no papers in the folder): its paper goes', q4.ops.filter(function (o) { return o.path.indexOf('/papers/') !== -1; }).map(short),
  ['delete papers/fake2001/chunks/' + I.chunkId(big.sha256, 0), 'delete papers/fake2001/chunks/' + I.chunkId(big.sha256, 1), 'delete papers/fake2001/chunks/' + I.chunkId(big.sha256, 2), 'delete papers/fake2001']);
eq('papers, reading removed: the other paper stays', q4.modules[0].papers.unchanged, ['madeup2002']);

var sized = [{ bytes: new Uint8Array(750000) }, { bytes: new Uint8Array(750000) }, { type: 'set' }, { bytes: new Uint8Array(5000000) }, { bytes: new Uint8Array(10) }];
eq('batches: paper bytes capped per batch', I.batches(sized, 400, 1600000).map(function (b) { return b.length; }), [3, 1, 1]);
eq('batches: an op over the cap goes alone', I.batches(sized).map(function (b) { return b.length; }), [3, 1, 1]);
var five = []; for (var j = 0; j < 6; j++) five.push({ bytes: new Uint8Array(750000) });
eq('batches: default cap 4,000,000 bytes: five chunks, then one', I.batches(five).map(function (b) { return b.length; }), [5, 1]);

// ── Helpers ──
eq('canon ignores key order', I.canon({ b: 1, a: [{ y: 2, x: 1 }] }), I.canon({ a: [{ x: 1, y: 2 }], b: 1 }));
eq('canon ignores importedAt', I.same({ a: 1, importedAt: { seconds: 5 } }, { a: 1 }), true);
eq('canon sees array order', I.same({ a: [1, 2] }, { a: [2, 1] }), false);
var many = []; for (var i = 0; i < 950; i++) many.push(i);
eq('batches of 400', I.batches(many).map(function (b) { return b.length; }), [400, 400, 150]);
eq('no ops, no batches', I.batches([]).length, 0);

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
