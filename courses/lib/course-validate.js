// ════════════════════════════════════════════════════════════════
// courses/lib/course-validate.js
//
// Validates a course content package before anything is written
// (docs/courses.md, "Content package"). One pure function, used by the
// import page (/admin/courses/) and by courses/course-validate.test.js.
//
//   validatePackage(pkg) -> { errors: [{ file, field, message }], warnings: [...] }
//
// pkg is what CourseImport.buildPackage makes from the chosen folder:
//   { course: { file, data } | null,
//     modules: [{ dir, module: { file, data }, questions: { file, data } | null,
//                 equations: { file, data } | null,
//                 files: { 'lessons/01-x.md': text, ... } }],
//     errors: [ parse errors from buildPackage ] }
//
// Every error names the file and the field. A widget id is not checked: an
// unknown one renders as "not available yet". An equation's expressions are
// checked by CourseFormula (course-formula.js, loaded first in the browser).
// Browser: window.CourseValidate.
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var CF = typeof module !== 'undefined' && module.exports ? require('./course-formula.js') : root.CourseFormula;
var SCHEMA = 1;
var MODULE_STATUS = ['planned', 'draft', 'ready'];
var QUESTION_TYPES = ['numeric', 'mc', 'derivation', 'short'];
var BY_PLACE = /\bof the(?:se)? (?:(?:options|answers|choices) )?(?:above|below)\b/i; // "none of the above"
var READING_ROLES = ['core', 'extension'];
var READING_ACCESS = ['free', 'paywalled'];
var MEDIA_KINDS = ['lecture', 'podcast', 'book'];
var HOW_READ = ['pdf-full', 'fulltext', 'abstract', 'not-read'];
// Ids appear in hash routes and Firestore doc ids (paper notes join them with "__").
var ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Ids that are only keys inside a document (answer parts, template fields, media).
var KEY_RE = /^[A-Za-z0-9_-]+$/;
// Lesson ids share the route slot with these words.
var RESERVED_LESSON_IDS = ['test', 'attempt', 'paper'];
// Module ids share theirs with the equation sheet's (#/{course}/equations).
var RESERVED_MODULE_IDS = ['equations'];
var NOTE_LEVELS = ['info', 'warn'];
var METRIC_KINDS = ['pace'];
// A paper is stored in chunks, so the cap is about what the page can assemble and show.
var MAX_PAPER_BYTES = 40 * 1024 * 1024;
// Firestore's limit is 1 MiB a document; leave room for the other fields.
var MAX_LESSON_BYTES = 900000;
// A lesson's widgetData is stored in its lesson doc too (docs/courses.md, "Widgets").
var MAX_WIDGET_DATA_BYTES = 200000;

function utf8Bytes(s) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
  return unescape(encodeURIComponent(s)).length;
}

function Checker(errors, warnings) {
  this.errors = errors;
  this.warnings = warnings;
}
Checker.prototype.err = function (file, field, message) { this.errors.push({ file: file, field: field, message: message }); };
Checker.prototype.warn = function (file, field, message) { this.warnings.push({ file: file, field: field, message: message }); };

function isPdf(b) {
  if (!b || b.length < 5) return false;
  for (var i = 0; i < 5; i++) if (b[i] !== '%PDF-'.charCodeAt(i)) return false;
  return true;
}
function arr(v) { return Array.isArray(v) ? v : []; }
function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isStr(v) { return typeof v === 'string' && v.trim() !== ''; }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function isInt(v) { return isNum(v) && Math.floor(v) === v; }
// Firestore stores no list directly inside a list.
function nestedList(v) {
  if (Array.isArray(v)) return v.some(function (x) { return Array.isArray(x) || nestedList(x); });
  if (isObj(v)) return Object.keys(v).some(function (k) { return nestedList(v[k]); });
  return false;
}
// A lesson's widgetData: a JSON file in the module folder that the lesson's
// widget starts from, such as lesson 10's real force step. It goes into the
// lesson doc, so it has to be an object Firestore can hold, and small.
function checkWidgetData(c, f, mod, l, at) {
  if (l.widgetData === undefined || l.widgetData === null) return;
  var field = at + '.widgetData';
  if (!isStr(l.widgetData) || !/\.json$/i.test(l.widgetData)) { c.err(f, field, 'must name a .json file in the module folder, for example data/l10-example.json'); return; }
  var text = mod.files ? mod.files[l.widgetData] : undefined, df = mod.dir + '/' + l.widgetData;
  if (text === undefined) { c.err(f, field, 'file "' + l.widgetData + '" is not in the module folder'); return; }
  var d;
  try { d = JSON.parse(text); } catch (e) { c.err(df, '(file)', 'not valid JSON: ' + e.message); return; }
  if (!isObj(d)) c.err(df, '(file)', 'must be a JSON object');
  else if (nestedList(d)) c.err(df, '(file)', 'has a list inside a list, which Firestore can\'t store; write rows as text');
  var bytes = utf8Bytes(text), body = isStr(l.file) && mod.files ? mod.files[l.file] : undefined;
  if (bytes > MAX_WIDGET_DATA_BYTES) c.err(df, '(file)', 'over 200 KB: too large to store with the lesson');
  else if (body !== undefined && bytes + utf8Bytes(body) > MAX_LESSON_BYTES) c.err(df, '(file)', 'with the lesson\'s text, over 900 KB: too large to store');
  if (!isStr(l.widget)) c.warn(f, field, 'the lesson names no widget, so nothing reads this');
}
// A lesson's blocks (docs/courses.md, "Lesson blocks"): a tool or a box to
// write in, placed before one of the lesson's "## " headings or after its text.
var MAX_BLOCKS = 6, BLOCK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
function checkBlocks(c, f, mod, l, at) {
  if (l.blocks === undefined || l.blocks === null) return;
  var field = at + '.blocks';
  if (!Array.isArray(l.blocks)) { c.err(f, field, 'must be a list'); return; }
  if (l.blocks.length > MAX_BLOCKS) c.err(f, field, 'at most ' + MAX_BLOCKS + ' blocks in a lesson');
  var body = isStr(l.file) && mod.files ? mod.files[l.file] : undefined, heads = [], seen = {};
  if (body !== undefined) String(body).split(/\r?\n/).forEach(function (line) { var m = /^##\s+(.+?)\s*$/.exec(line); if (m) heads.push(m[1].replace(/\s+/g, ' ')); });
  l.blocks.forEach(function (b, i) {
    var bf = field + '[' + i + ']';
    if (!isObj(b)) { c.err(f, bf, 'must be an object'); return; }
    if (!isStr(b.id) || !BLOCK_ID.test(b.id)) c.err(f, bf + '.id', 'must be lowercase letters, digits and dashes, at most 40');
    else if (seen[b.id]) c.err(f, bf + '.id', 'duplicate block id "' + b.id + '"');
    else seen[b.id] = true;
    var tool = b.tool !== undefined, write = b.write !== undefined;
    if (tool === write) c.err(f, bf, 'needs exactly one of tool (a widget id) or write (the box\'s heading)');
    if (tool && !isStr(b.tool)) c.err(f, bf + '.tool', 'must be a widget id');
    if (write && !isStr(b.write)) c.err(f, bf + '.write', 'must be the box\'s heading');
    if (b.hint !== undefined && (!isStr(b.hint) || b.hint.length > 1200)) c.err(f, bf + '.hint', 'must be text of at most 1,200 characters');
    if (b.hint !== undefined && tool) c.err(f, bf + '.hint', 'only a box to write in takes a hint');
    if (b.words !== undefined && (!isInt(b.words) || b.words < 20 || b.words > 2000)) c.err(f, bf + '.words', 'must be a whole number of words from 20 to 2,000');
    if (b.before !== undefined) {
      if (!isStr(b.before)) c.err(f, bf + '.before', 'must name one of the lesson\'s "## " headings');
      else if (body !== undefined && heads.indexOf(b.before.replace(/\s+/g, ' ').trim()) === -1) c.err(f, bf + '.before', 'the lesson has no "## ' + b.before + '" heading');
    }
    Object.keys(b).forEach(function (k) { if (['id', 'tool', 'write', 'hint', 'words', 'before'].indexOf(k) === -1) c.err(f, bf + '.' + k, 'is not a block field (id, tool, write, hint, words, before)'); });
  });
}
function isUrl(v) { return typeof v === 'string' && /^https?:\/\/[^\s]+$/i.test(v); }

// Required fields: kind is 'string' | 'number' | 'int' | 'bool' | 'array' | 'object'.
function need(c, file, obj, prefix, fields) {
  var ok = true;
  Object.keys(fields).forEach(function (k) {
    var kind = fields[k], v = obj ? obj[k] : undefined, name = prefix ? prefix + '.' + k : k;
    var good = kind === 'string' ? isStr(v)
      : kind === 'text' ? typeof v === 'string'
      : kind === 'number' ? isNum(v)
      : kind === 'int' ? isInt(v)
      : kind === 'bool' ? typeof v === 'boolean'
      : kind === 'array' ? Array.isArray(v)
      : kind === 'object' ? isObj(v) : true;
    if (!good) {
      ok = false;
      c.err(file, name, v === undefined ? 'missing' : 'must be ' + ({ string: 'a non-empty string', text: 'a string', number: 'a number',
        int: 'a whole number', bool: 'true or false', array: 'a list', object: 'an object' }[kind]));
    }
  });
  return ok;
}
function optional(c, file, obj, prefix, k, kind) {
  if (!obj || obj[k] === undefined || obj[k] === null) return;
  var f = {}; f[k] = kind;
  need(c, file, obj, prefix, f);
}
// The course shows no time estimates or weekly plan: a weeks, minutes or weeklyRhythm field is a
// warning, so it gets taken out.
function noEstimate(c, file, obj, prefix, k) {
  if (!obj || obj[k] === undefined) return;
  c.warn(file, (prefix ? prefix + '.' : '') + k, 'not used: the course shows no time estimates; remove it');
}
function oneOf(c, file, field, v, list) {
  if (list.indexOf(v) === -1) c.err(file, field, 'must be one of ' + list.join(', ') + (v === undefined ? ' (missing)' : ', not "' + v + '"'));
}
function checkId(c, file, field, v, loose) {
  if (typeof v !== 'string') return;
  if (loose) { if (!KEY_RE.test(v)) c.err(file, field, 'must be letters, digits, "_" and "-", not "' + v + '"'); }
  else if (!ID_RE.test(v)) c.err(file, field, 'must be lower-case letters, digits and single hyphens, not "' + v + '"');
}
// Ids unique within a list; returns the set of ids. loose: a key inside a document.
function uniqueIds(c, file, list, field, loose) {
  var seen = {};
  arr(list).forEach(function (item, i) {
    var id = item && item.id, at = field + '[' + i + '].id';
    if (!isStr(id)) { c.err(file, at, 'missing'); return; }
    checkId(c, file, at, id, loose);
    if (seen[id]) c.err(file, at, 'duplicate id "' + id + '"');
    seen[id] = true;
  });
  return seen;
}
// Firestore stores no array directly inside another array.
function noNestedArrays(c, file, v, path, inArray) {
  if (Array.isArray(v)) {
    if (inArray) { c.err(file, path || '(top)', 'a list directly inside a list cannot be stored'); return; }
    v.forEach(function (x, i) { noNestedArrays(c, file, x, path + '[' + i + ']', true); });
  } else if (isObj(v)) {
    Object.keys(v).forEach(function (k) { noNestedArrays(c, file, v[k], path ? path + '.' + k : k, false); });
  }
}
function checkTolerance(c, file, field, tol) {
  if (!isObj(tol)) { c.err(file, field, 'must be { rel } or { abs }'); return false; }
  var hasRel = tol.rel !== undefined, hasAbs = tol.abs !== undefined;
  if (!hasRel && !hasAbs) { c.err(file, field, 'must have rel or abs'); return false; }
  if (hasRel && !(isNum(tol.rel) && tol.rel >= 0)) c.err(file, field + '.rel', 'must be a number of zero or more');
  if (hasAbs && !(isNum(tol.abs) && tol.abs >= 0)) c.err(file, field + '.abs', 'must be a number of zero or more');
  return true;
}
function stringList(c, file, field, v, nonEmpty) {
  if (!Array.isArray(v)) { c.err(file, field, v === undefined ? 'missing' : 'must be a list'); return; }
  if (nonEmpty && !v.length) c.err(file, field, 'must not be empty');
  v.forEach(function (s, i) { if (!isStr(s)) c.err(file, field + '[' + i + ']', 'must be a non-empty string'); });
}

function validateCourse(c, course) {
  var f = course.file, d = course.data;
  if (!isObj(d)) { c.err(f, '(top)', 'must be a JSON object'); return null; }
  if (d.schema !== SCHEMA) { c.err(f, 'schema', 'unknown schema ' + JSON.stringify(d.schema) + ' (this app reads schema ' + SCHEMA + ')'); return null; }
  need(c, f, d, '', { id: 'string', title: 'string', summary: 'string', contentVersion: 'string', modules: 'array' });
  checkId(c, f, 'id', d.id);
  optional(c, f, d, '', 'subtitle', 'string');
  noEstimate(c, f, d, '', 'weeklyRhythm');   // a weekly study plan: no longer shown
  if (d.paperTemplate !== undefined) {
    if (!Array.isArray(d.paperTemplate)) c.err(f, 'paperTemplate', 'must be a list');
    else {
      uniqueIds(c, f, d.paperTemplate, 'paperTemplate', true);
      d.paperTemplate.forEach(function (p, i) { need(c, f, p, 'paperTemplate[' + i + ']', { label: 'string' }); });
    }
  }
  if (d.guardRails !== undefined) {
    if (!Array.isArray(d.guardRails)) c.err(f, 'guardRails', 'must be a list');
    else {
      uniqueIds(c, f, d.guardRails, 'guardRails', true);
      d.guardRails.forEach(function (g, i) { need(c, f, g, 'guardRails[' + i + ']', { title: 'string', text: 'string' }); });
    }
  }
  var byId = {};
  if (Array.isArray(d.modules)) {
    uniqueIds(c, f, d.modules, 'modules');
    var numbers = {};
    d.modules.forEach(function (m, i) {
      var at = 'modules[' + i + ']';
      need(c, f, m, at, { number: 'int', title: 'string', doneWhen: 'string' });
      noEstimate(c, f, m, at, 'weeks');
      oneOf(c, f, at + '.status', m && m.status, MODULE_STATUS);
      if (m && isInt(m.number)) {
        if (numbers[m.number]) c.err(f, at + '.number', 'duplicate module number ' + m.number);
        numbers[m.number] = true;
      }
      if (m && isStr(m.id)) byId[m.id] = m;
    });
  }
  noNestedArrays(c, f, d, '', false);
  return { id: d.id, modules: byId };
}

function validateModule(c, mod, courseInfo) {
  var f = mod.module.file, d = mod.module.data;
  if (!isObj(d)) { c.err(f, '(top)', 'must be a JSON object'); return; }
  if (d.schema !== SCHEMA) { c.err(f, 'schema', 'unknown schema ' + JSON.stringify(d.schema) + ' (this app reads schema ' + SCHEMA + ')'); return; }
  need(c, f, d, '', { id: 'string', courseId: 'string', number: 'int', title: 'string', contentVersion: 'string',
    summary: 'string', doneWhen: 'string', lessons: 'array', readings: 'array', media: 'array', tests: 'array', sources: 'array' });
  checkId(c, f, 'id', d.id);
  if (RESERVED_MODULE_IDS.indexOf(d.id) !== -1) c.err(f, 'id', '"' + d.id + '" is the equation sheet\'s address; choose another id');
  oneOf(c, f, 'status', d.status, MODULE_STATUS);
  noEstimate(c, f, d, '', 'weeks');
  var eqField = ['equations', 'equationConstants', 'equationMetrics', 'equationDerived'].filter(function (k) { return d[k] !== undefined; })[0];
  if (eqField) c.err(f, eqField, 'belongs in equations.json, beside module.json');
  optional(c, f, d, '', 'authorNote', 'string');
  optional(c, f, d, '', 'memoPrompt', 'string');

  if (courseInfo) {
    if (isStr(d.courseId) && d.courseId !== courseInfo.id) c.err(f, 'courseId', '"' + d.courseId + '" is not this course ("' + courseInfo.id + '")');
    var entry = courseInfo.modules[d.id];
    if (isStr(d.id) && !entry) c.err(f, 'id', 'module "' + d.id + '" is not listed in the course\'s modules');
    else if (entry) {
      if (entry.status !== d.status) c.warn(f, 'status', '"' + d.status + '" here but "' + entry.status + '" in the course\'s module list (the course page uses the list)');
      if (entry.number !== d.number) c.err(f, 'number', d.number + ' here but ' + entry.number + ' in the course\'s module list');
    }
    if (entry && entry.status === 'planned') c.warn(f, 'status', 'the course lists this module as planned, so it stays locked after import');
  }

  // Source ledger first: lessons and readings point into it.
  var sources = Array.isArray(d.sources) ? uniqueIds(c, f, d.sources, 'sources') : {};
  arr(d.sources).forEach(function (s, i) {
    var at = 'sources[' + i + ']';
    if (!isObj(s)) { c.err(f, at, 'must be an object'); return; }
    need(c, f, s, at, { doi: 'string' });
    oneOf(c, f, at + '.howRead', s.howRead, HOW_READ);
    optional(c, f, s, at, 'version', 'string');
    optional(c, f, s, at, 'pages', 'int');
    optional(c, f, s, at, 'readOn', 'string');
    optional(c, f, s, at, 'citation', 'string');
    optional(c, f, s, at, 'note', 'string');
  });
  function checkSourceRefs(list, at) {
    if (list === undefined) return;
    if (!Array.isArray(list)) { c.err(f, at, 'must be a list'); return; }
    list.forEach(function (sid, k) {
      if (!sources[sid]) c.err(f, at + '[' + k + ']', 'source "' + sid + '" is not in sources[]');
    });
  }

  var lessons = Array.isArray(d.lessons) ? uniqueIds(c, f, d.lessons, 'lessons') : {};
  arr(d.lessons).forEach(function (l, i) {
    var at = 'lessons[' + i + ']';
    if (!isObj(l)) { c.err(f, at, 'must be an object'); return; }
    need(c, f, l, at, { file: 'string', title: 'string' });
    noEstimate(c, f, l, at, 'minutes');
    optional(c, f, l, at, 'widget', 'string');
    checkWidgetData(c, f, mod, l, at);
    checkBlocks(c, f, mod, l, at);
    if (RESERVED_LESSON_IDS.indexOf(l.id) !== -1) c.err(f, at + '.id', '"' + l.id + '" is reserved; choose another lesson id');
    checkSourceRefs(l.sources, at + '.sources');
    if (isStr(l.file)) {
      var body = mod.files ? mod.files[l.file] : undefined;
      if (body === undefined) c.err(f, at + '.file', 'file "' + l.file + '" is not in the module folder');
      else if (!String(body).trim()) c.err(mod.dir + '/' + l.file, '(body)', 'the lesson file is empty');
      else if (utf8Bytes(body) > MAX_LESSON_BYTES) c.err(mod.dir + '/' + l.file, '(body)', 'the lesson file is too large to store (over 900 KB)');
    }
  });

  if (Array.isArray(d.readings)) uniqueIds(c, f, d.readings, 'readings');
  arr(d.readings).forEach(function (r, i) {
    var at = 'readings[' + i + ']';
    if (!isObj(r)) { c.err(f, at, 'must be an object'); return; }
    need(c, f, r, at, { citation: 'string', readFor: 'string', paperTemplate: 'bool' });
    oneOf(c, f, at + '.role', r.role, READING_ROLES);
    oneOf(c, f, at + '.access', r.access, READING_ACCESS);
    if (r.doi !== undefined && r.doi !== null && !isStr(r.doi)) c.err(f, at + '.doi', 'must be a non-empty string or null');
    if (r.freeUrl !== undefined && r.freeUrl !== null && !isUrl(r.freeUrl)) c.err(f, at + '.freeUrl', 'must be an http(s) link or null');
    // A reading is a source: its id must be in the ledger (and any sources it lists).
    if (isStr(r.id) && !sources[r.id]) c.err(f, at + '.id', 'reading "' + r.id + '" has no entry in sources[]');
    checkSourceRefs(r.sources, at + '.sources');
  });

  // Papers: module-NN/papers/{readingId}.pdf, the admin's own copies (docs/courses.md, "Papers").
  var readingIds = arr(d.readings).map(function (r) { return isObj(r) ? r.id : null; });
  arr(mod.papers).forEach(function (p) {
    var pf = p.file;
    if (!ID_RE.test(p.readingId)) c.err(pf, '(name)', 'name a paper after its reading id in lower case, for example ' + (readingIds.filter(isStr)[0] || 'winter1983') + '.pdf');
    else if (readingIds.indexOf(p.readingId) === -1) c.err(pf, '(name)', 'module.json has no reading "' + p.readingId + '"; a paper is named after the reading it belongs to');
    if (!p.size) c.err(pf, '(file)', 'the file is empty');
    else if (!isPdf(p.bytes)) c.err(pf, '(file)', 'not a PDF (it does not start with %PDF-)');
    if (p.size > MAX_PAPER_BYTES) c.err(pf, '(file)', 'over 40 MB: too large to store');
    else if (!/^[0-9a-f]{64}$/.test(String(p.sha256 || ''))) c.err(pf, '(file)', 'the page could not fingerprint this file (no SHA-256)');
  });

  if (Array.isArray(d.media)) {
    uniqueIds(c, f, d.media, 'media', true);
    d.media.forEach(function (m, i) {
      var at = 'media[' + i + ']';
      if (!isObj(m)) { c.err(f, at, 'must be an object'); return; }
      need(c, f, m, at, { title: 'string', use: 'string' });
      oneOf(c, f, at + '.kind', m.kind, MEDIA_KINDS);
      oneOf(c, f, at + '.delivery', m.delivery, ['link']);
      if (!isUrl(m.url)) c.err(f, at + '.url', m.url === undefined ? 'missing' : 'must be an http(s) link');
    });
  }

  if (d.build !== undefined && d.build !== null) {
    if (!isObj(d.build)) c.err(f, 'build', 'must be an object');
    else {
      need(c, f, d.build, 'build', { title: 'string', task: 'string' });
      optional(c, f, d.build, 'build', 'widget', 'string');
      if (d.build.lessonId !== undefined && !lessons[d.build.lessonId]) c.err(f, 'build.lessonId', 'lesson "' + d.build.lessonId + '" is not in lessons[]');
    }
  }

  // Tests: shape first; the question pool is checked against questions.json below.
  var tests = Array.isArray(d.tests) ? uniqueIds(c, f, d.tests, 'tests') : {};
  arr(d.tests).forEach(function (t, i) {
    var at = 'tests[' + i + ']';
    if (!isObj(t)) { c.err(f, at, 'must be an object'); return; }
    need(c, f, t, at, { title: 'string', closedBook: 'bool', intro: 'string', select: 'object', pass: 'object', passText: 'string' });
    optional(c, f, t, at, 'hints', 'bool');
    if (isObj(t.select)) {
      need(c, f, t.select, at + '.select', { tag: 'string' });
      oneOf(c, f, at + '.select.order', t.select.order, ['fixed', 'random']);
      if (t.select.order === 'random' && !(isInt(t.select.count) && t.select.count > 0)) c.err(f, at + '.select.count', 'a random test needs a whole-number count above zero');
    }
    if (isObj(t.pass)) {
      oneOf(c, f, at + '.pass.rule', t.pass.rule, ['count', 'groups']);
      if (t.pass.rule === 'count' && !(isInt(t.pass.need) && t.pass.need > 0)) c.err(f, at + '.pass.need', 'must be a whole number above zero');
      if (t.pass.rule === 'groups') {
        if (!Array.isArray(t.pass.groups) || !t.pass.groups.length) c.err(f, at + '.pass.groups', 'must be a non-empty list');
        else t.pass.groups.forEach(function (g, k) {
          var gat = at + '.pass.groups[' + k + ']';
          if (!isObj(g) || !isStr(g.group)) { c.err(f, gat + '.group', 'missing'); return; }
          if (!(g.need === 'all' || (isInt(g.need) && g.need > 0))) c.err(f, gat + '.need', 'must be "all" or a whole number above zero');
        });
      }
    }
  });
  noNestedArrays(c, f, d, '', false);

  // questions.json
  if (!mod.questions) {
    if (arr(d.tests).length) c.err(mod.dir + '/questions.json', '(file)', 'missing: the module has tests');
    return;
  }
  var qf = mod.questions.file, qd = mod.questions.data;
  if (!isObj(qd)) { c.err(qf, '(top)', 'must be a JSON object'); return; }
  if (qd.schema !== SCHEMA) { c.err(qf, 'schema', 'unknown schema ' + JSON.stringify(qd.schema) + ' (this app reads schema ' + SCHEMA + ')'); return; }
  if (!isStr(qd.moduleId)) c.err(qf, 'moduleId', 'missing');
  else if (isStr(d.id) && qd.moduleId !== d.id) c.err(qf, 'moduleId', '"' + qd.moduleId + '" does not match module.json id "' + d.id + '"');
  var defaults = qd.numericDefaults;
  var defaultTol = null;
  if (defaults !== undefined && defaults !== null) {
    if (!isObj(defaults)) c.err(qf, 'numericDefaults', 'must be an object');
    else if (defaults.tolerance !== undefined && checkTolerance(c, qf, 'numericDefaults.tolerance', defaults.tolerance)) defaultTol = defaults.tolerance;
  }
  if (!Array.isArray(qd.questions)) { c.err(qf, 'questions', qd.questions === undefined ? 'missing' : 'must be a list'); return; }
  uniqueIds(c, qf, qd.questions, 'questions');
  qd.questions.forEach(function (q, i) {
    var at = 'questions[' + i + ']';
    if (!isObj(q)) { c.err(qf, at, 'must be an object'); return; }
    need(c, qf, q, at, { prompt: 'string', solution: 'string' });
    optional(c, qf, q, at, 'group', 'string');
    optional(c, qf, q, at, 'hint', 'string');
    oneOf(c, qf, at + '.type', q.type, QUESTION_TYPES);
    if (!isStr(q.lesson)) c.err(qf, at + '.lesson', 'missing');
    else if (!lessons[q.lesson]) c.err(qf, at + '.lesson', 'lesson "' + q.lesson + '" is not in module.json lessons[]');
    optional(c, qf, q, at, 'retired', 'bool');
    // Retired: in no test, and kept so that attempts already taken still show what was asked.
    if (q.retired === true) { if (!Array.isArray(q.tags) || q.tags.length) c.err(qf, at + '.tags', 'a retired question is in no test, so its tags must be an empty list'); }
    else if (!Array.isArray(q.tags) || !q.tags.length) c.err(qf, at + '.tags', 'must be a non-empty list of test ids (or the question is "retired": true)');
    else q.tags.forEach(function (tag, k) {
      if (!tests[tag]) c.err(qf, at + '.tags[' + k + ']', 'test "' + tag + '" is not in module.json tests[]');
    });
    if (q.type === 'numeric') {
      if (!Array.isArray(q.parts) || !q.parts.length) c.err(qf, at + '.parts', 'a numeric question needs at least one part');
      else {
        uniqueIds(c, qf, q.parts, at + '.parts', true);
        q.parts.forEach(function (p, k) {
          var pat = at + '.parts[' + k + ']';
          if (!isObj(p)) { c.err(qf, pat, 'must be an object'); return; }
          need(c, qf, p, pat, { label: 'string', unit: 'text' });
          if (!isNum(p.answer)) c.err(qf, pat + '.answer', p.answer === undefined ? 'missing' : 'must be a finite number');
          if (p.signed !== undefined && typeof p.signed !== 'boolean') c.err(qf, pat + '.signed', 'must be true or false');
          else if (isNum(p.answer) && p.answer < 0 && p.signed !== true) c.warn(qf, pat + '.signed', 'the answer is negative but signed is not true, so the sign is not marked');
          if (p.tolerance !== undefined) checkTolerance(c, qf, pat + '.tolerance', p.tolerance);
          else if (!defaultTol) c.err(qf, pat + '.tolerance', 'missing, and numericDefaults has no tolerance');
        });
      }
      if (q.followUp !== undefined) {
        if (!isObj(q.followUp)) c.err(qf, at + '.followUp', 'must be an object');
        else { need(c, qf, q.followUp, at + '.followUp', { prompt: 'string' }); stringList(c, qf, at + '.followUp.rubric', q.followUp.rubric, true); }
      }
    } else if (q.type === 'mc') {
      if (!Array.isArray(q.options) || q.options.length < 2) c.err(qf, at + '.options', 'a multiple-choice question needs at least two options');
      else {
        stringList(c, qf, at + '.options', q.options, true);
        q.options.forEach(function (o, k) {
          if (BY_PLACE.test(o)) c.err(qf, at + '.options[' + k + ']', 'points at the other options by their place, but the page shows options in a new order on every attempt');
        });
      }
      var nOpt = Array.isArray(q.options) ? q.options.length : 0;
      if (!(isInt(q.correct) && q.correct >= 0 && q.correct < nOpt)) c.err(qf, at + '.correct', 'must be an option index from 0 to ' + (nOpt - 1) + ', not ' + JSON.stringify(q.correct));
    } else if (q.type === 'derivation' || q.type === 'short') {
      stringList(c, qf, at + '.rubric', q.rubric, true);
    }
  });
  noNestedArrays(c, qf, qd, '', false);

  // Each test can be drawn and can be passed.
  arr(d.tests).forEach(function (t, i) {
    if (!isObj(t) || !isObj(t.select) || !isStr(t.select.tag)) return;
    var at = 'tests[' + i + ']';
    var pool = qd.questions.filter(function (q) { return isObj(q) && Array.isArray(q.tags) && q.tags.indexOf(t.select.tag) !== -1; });
    var size = t.select.order === 'random' ? (isInt(t.select.count) ? t.select.count : 0) : pool.length;
    if (!pool.length) c.err(f, at + '.select.tag', 'no question in questions.json is tagged "' + t.select.tag + '"');
    else if (t.select.order === 'random' && pool.length < size) c.err(f, at + '.select.count', 'draws ' + size + ' but only ' + pool.length + ' questions are tagged "' + t.select.tag + '"');
    if (pool.length && t.hints === true) {
      var noHint = pool.filter(function (q) { return !isStr(q.hint); }).map(function (q) { return q.id; });
      if (noHint.length === pool.length) c.warn(f, at + '.hints', 'hints are on but no question tagged "' + t.select.tag + '" has a hint');
      else if (noHint.length) c.warn(f, at + '.hints', 'hints are on but ' + noHint.length + ' of ' + pool.length + ' questions have none: ' + noHint.join(', '));
    }
    if (isObj(t.pass) && t.pass.rule === 'count' && isInt(t.pass.need) && size && t.pass.need > size) c.err(f, at + '.pass.need', 'needs ' + t.pass.need + ' right but an attempt has only ' + size + ' questions');
    if (isObj(t.pass) && t.pass.rule === 'groups' && Array.isArray(t.pass.groups)) {
      if (t.select.order === 'random') c.warn(f, at + '.pass', 'a groups rule on a random draw can leave a group empty in some attempts');
      t.pass.groups.forEach(function (g, k) {
        if (!isObj(g) || !isStr(g.group)) return;
        var inGroup = pool.filter(function (q) { return q.group === g.group; }).length;
        if (!inGroup) c.err(f, at + '.pass.groups[' + k + '].group', 'no question tagged "' + t.select.tag + '" is in group "' + g.group + '"');
        else if (isInt(g.need) && g.need > inGroup) c.err(f, at + '.pass.groups[' + k + '].need', 'needs ' + g.need + ' but group "' + g.group + '" has ' + inGroup + ' questions');
      });
    }
  });
}

// equations.json (optional): the module's equations for the equation sheet.
function dpField(c, file, at, o) {
  if (o.dp !== undefined && !(isInt(o.dp) && o.dp >= 0 && o.dp <= 6)) c.err(file, at + '.dp', 'must be a whole number from 0 to 6');
}
function validateEquations(c, mod) {
  var ef = mod.equations.file, ed = mod.equations.data, d = mod.module.data;
  if (!isObj(ed)) { c.err(ef, '(top)', 'must be a JSON object'); return; }
  if (ed.schema !== SCHEMA) { c.err(ef, 'schema', 'unknown schema ' + JSON.stringify(ed.schema) + ' (this app reads schema ' + SCHEMA + ')'); return; }
  if (!isStr(ed.moduleId)) c.err(ef, 'moduleId', 'missing');
  else if (isStr(d.id) && ed.moduleId !== d.id) c.err(ef, 'moduleId', '"' + ed.moduleId + '" does not match module.json id "' + d.id + '"');
  var lessons = {};
  arr(d.lessons).forEach(function (l) { if (isObj(l) && isStr(l.id)) lessons[l.id] = true; });

  var consts = [], taken = {}, varIds = {};
  arr(ed.equations).forEach(function (e) { arr(isObj(e) ? e.vars : null).forEach(function (v) { if (isObj(v) && isStr(v.id)) varIds[v.id] = true; }); });
  if (ed.constants !== undefined) {
    if (!Array.isArray(ed.constants)) c.err(ef, 'constants', 'must be a list');
    else {
      var seenConst = {};
      ed.constants.forEach(function (k, i) {
        var at = 'constants[' + i + ']';
        if (!isObj(k)) { c.err(ef, at, 'must be an object'); return; }
        if (!need(c, ef, k, at, { id: 'string', value: 'number', tex: 'string', name: 'string' })) return;
        optional(c, ef, k, at, 'unit', 'string');
        var why = CF.nameProblem(k.id);
        if (why) { c.err(ef, at + '.id', why); return; }
        if (seenConst[k.id]) { c.err(ef, at + '.id', 'duplicate id "' + k.id + '"'); return; }
        seenConst[k.id] = true;
        taken[k.id] = 'a constant';
        consts.push({ id: k.id, value: k.value });
      });
    }
  }

  // The runner's numbers: metrics (typed) and derived quantities (worked out from metrics).
  function runId(at, id, what) {
    var why = CF.nameProblem(id);
    if (why) { c.err(ef, at + '.id', why); return false; }
    if (taken[id]) { c.err(ef, at + '.id', '"' + id + '" is already ' + taken[id]); return false; }
    if (varIds[id]) { c.err(ef, at + '.id', '"' + id + '" is also a variable of an equation; a ' + what + ' needs a name of its own (with its unit, like cadence_spm)'); return false; }
    taken[id] = 'a ' + what;
    return true;
  }
  var metrics = [], derived = [], runValues = {};
  consts.forEach(function (k) { runValues[k.id] = k.value; });
  if (ed.metrics !== undefined) {
    if (!Array.isArray(ed.metrics)) c.err(ef, 'metrics', 'must be a list');
    else ed.metrics.forEach(function (m, i) {
      var at = 'metrics[' + i + ']';
      if (!isObj(m)) { c.err(ef, at, 'must be an object'); return; }
      if (!need(c, ef, m, at, { id: 'string', tex: 'string', name: 'string', example: 'number' })) return;
      optional(c, ef, m, at, 'unit', 'string');
      if (m.kind !== undefined) oneOf(c, ef, at + '.kind', m.kind, METRIC_KINDS);
      if (m.kind === 'pace' && !(isStr(m.unit) && /^min\/\S/.test(m.unit))) c.err(ef, at + '.unit', 'a pace\'s unit is "min/" and the distance, like "min/mi"');
      if (m.kind === 'pace' && !(m.example > 0)) c.err(ef, at + '.example', 'a pace is in seconds, more than 0 (402 is 6:42)');
      if (!runId(at, m.id, 'metric')) return;
      metrics.push(m);
      runValues[m.id] = m.example;
    });
  }
  if (ed.derived !== undefined) {
    if (!Array.isArray(ed.derived)) c.err(ef, 'derived', 'must be a list');
    else ed.derived.forEach(function (q, i) {
      var at = 'derived[' + i + ']';
      if (!isObj(q)) { c.err(ef, at, 'must be an object'); return; }
      if (!need(c, ef, q, at, { id: 'string', tex: 'string', expr: 'string' })) return;
      optional(c, ef, q, at, 'unit', 'string');
      dpField(c, ef, at, q);
      if (!runId(at, q.id, 'derived quantity')) return;
      var r = CF.parse(q.expr);
      if (r.error) { c.err(ef, at + '.expr', r.error + (r.at || r.at === 0 ? ' (at character ' + (r.at + 1) + ')' : '') + ' in "' + q.expr + '"'); return; }
      var other = CF.names(r.ast).filter(function (n) { return !metrics.some(function (m) { return m.id === n; }) && !consts.some(function (k) { return k.id === n; }); });
      if (other.length) { c.err(ef, at + '.expr', 'uses ' + other.map(function (n) { return '"' + n + '"'; }).join(', ') + ': a derived quantity is worked out from the metrics and constants only'); return; }
      if (!isFinite(CF.evaluate(r.ast, runValues))) { c.err(ef, at + '.expr', 'gives no number from the metrics\' examples'); return; }
      derived.push(q);
    });
  }
  var run = CF.compileRun(metrics, derived), runUsed = {};
  derived.forEach(function (q) { CF.names(CF.parse(q.expr).ast).forEach(function (n) { runUsed[n] = true; }); });

  if (!Array.isArray(ed.equations)) { c.err(ef, 'equations', ed.equations === undefined ? 'missing' : 'must be a list'); return; }
  if (!ed.equations.length) c.warn(ef, 'equations', 'empty: the equation sheet shows nothing for this module');
  uniqueIds(c, ef, ed.equations, 'equations');
  ed.equations.forEach(function (e, i) {
    var at = 'equations[' + i + ']';
    if (!isObj(e)) { c.err(ef, at, 'must be an object'); return; }
    var ok = need(c, ef, e, at, { title: 'string', lesson: 'string', tex: 'string', vars: 'array', solve: 'array' });
    optional(c, ef, e, at, 'text', 'string');
    if (isStr(e.lesson) && !lessons[e.lesson]) c.err(ef, at + '.lesson', 'lesson "' + e.lesson + '" is not in module.json lessons[]');
    var seenVar = {};
    arr(e.vars).forEach(function (v, k) {
      var vat = at + '.vars[' + k + ']';
      if (!isObj(v)) { c.err(ef, vat, 'must be an object'); ok = false; return; }
      if (!need(c, ef, v, vat, { id: 'string', tex: 'string', name: 'string' })) { ok = false; return; }
      optional(c, ef, v, vat, 'unit', 'string');
      dpField(c, ef, vat, v);
      if (v.from !== undefined) {
        if (!isObj(v.from)) { c.err(ef, vat + '.from', 'must be an object'); ok = false; }
        else {
          if (!need(c, ef, v.from, vat + '.from', { expr: 'string' })) ok = false;
          optional(c, ef, v.from, vat + '.from', 'label', 'string');
          optional(c, ef, v.from, vat + '.from', 'estimate', 'bool');
          var fr = isStr(v.from.expr) ? CF.parse(v.from.expr) : null;
          if (fr && !fr.error) CF.names(fr.ast).forEach(function (n) { runUsed[n] = true; });
        }
      }
      if (seenVar[v.id]) { c.err(ef, vat + '.id', 'duplicate id "' + v.id + '"'); ok = false; }
      seenVar[v.id] = true;
    });
    if (Array.isArray(e.vars) && e.vars.length < 2) { c.err(ef, at + '.vars', 'needs at least two variables: one to find and one to start from'); ok = false; }
    if (Array.isArray(e.solve) && !e.solve.length) { c.err(ef, at + '.solve', 'must give at least one variable to find'); ok = false; }
    arr(e.solve).forEach(function (s, k) {
      var sat = at + '.solve[' + k + ']';
      if (!isObj(s)) { c.err(ef, sat, 'must be an object'); ok = false; return; }
      if (!need(c, ef, s, sat, { for: 'string', expr: 'string' })) ok = false;
    });
    if (e.also !== undefined) {
      if (!Array.isArray(e.also)) { c.err(ef, at + '.also', 'must be a list'); ok = false; }
      else e.also.forEach(function (a, k) {
        var aat = at + '.also[' + k + ']';
        if (!isObj(a)) { c.err(ef, aat, 'must be an object'); ok = false; return; }
        if (!need(c, ef, a, aat, { name: 'string', expr: 'string' })) ok = false;
        optional(c, ef, a, aat, 'unit', 'string');
        dpField(c, ef, aat, a);
      });
    }
    if (e.notes !== undefined) {
      if (!Array.isArray(e.notes)) { c.err(ef, at + '.notes', 'must be a list'); ok = false; }
      else e.notes.forEach(function (n, k) {
        var nat = at + '.notes[' + k + ']';
        if (!isObj(n)) { c.err(ef, nat, 'must be an object'); ok = false; return; }
        if (!need(c, ef, n, nat, { if: 'string', text: 'string' })) ok = false;
        if (n.level !== undefined) oneOf(c, ef, nat + '.level', n.level, NOTE_LEVELS);
      });
    }
    if (!ok) return;
    CF.checkEquation(e, consts, run).forEach(function (p) {
      if (p.level === 'warning') c.warn(ef, at + '.' + p.path, p.message);
      else c.err(ef, at + '.' + p.path, p.message);
    });
  });
  metrics.forEach(function (m) {
    if (!runUsed[m.id]) c.warn(ef, 'metrics[' + ed.metrics.indexOf(m) + ']', m.id + ' is not used by any derived quantity or from');
  });
  derived.forEach(function (q) {
    if (!runUsed[q.id]) c.warn(ef, 'derived[' + ed.derived.indexOf(q) + ']', q.id + ' is not used by any from');
  });
  noNestedArrays(c, ef, ed, '', false);
}

function validatePackage(pkg) {
  var errors = [], warnings = [];
  var c = new Checker(errors, warnings);
  pkg = pkg || {};
  arr(pkg.errors).forEach(function (e) { errors.push(e); });
  var courseInfo = null;
  if (pkg.course) courseInfo = validateCourse(c, pkg.course);
  var mods = pkg.modules || [];
  if (!pkg.course && !mods.length && !arr(pkg.errors).length) c.err('(folder)', '(top)', 'no course.json or module.json found in the chosen folder');
  var seen = {};
  arr(pkg.strayPapers).forEach(function (p) {
    c.warn(p, '(file)', 'ignored: a paper belongs in a module folder, as module-NN/papers/{readingId}.pdf');
  });
  mods.forEach(function (m) {
    if (!m.module) { c.err(m.dir + '/module.json', '(file)', 'missing'); return; }
    var id = isObj(m.module.data) ? m.module.data.id : null;
    if (id && seen[id]) c.err(m.module.file, 'id', 'module "' + id + '" appears twice in the package');
    if (id) seen[id] = true;
    validateModule(c, m, courseInfo);
    if (m.equations && isObj(m.module.data)) validateEquations(c, m);
  });
  return { errors: errors, warnings: warnings };
}

function formatProblem(p) { return p.file + ': ' + p.field + ': ' + p.message; }

var api = { validatePackage: validatePackage, formatProblem: formatProblem, SCHEMA: SCHEMA, ID_RE: ID_RE, RESERVED_LESSON_IDS: RESERVED_LESSON_IDS,
  RESERVED_MODULE_IDS: RESERVED_MODULE_IDS, MAX_PAPER_BYTES: MAX_PAPER_BYTES };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseValidate = api;
})(this);
