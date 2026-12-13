// ════════════════════════════════════════════════════════════════
// courses/lib/course-import.js
//
// The pure half of /admin/courses/ (docs/courses.md, "Import"):
//
//   buildPackage(files)        the chosen folder's files [{ path, text }] -> a package
//                              for CourseValidate.validatePackage
//   docsFor(pkg)               the Firestore documents the package becomes
//   planImport(docs, existing) what differs from what Firestore holds, and the
//                              writes and deletes that make Firestore match
//
// An import replaces each module in the package whole: lessons and questions no
// longer in it are deleted. A document whose content is unchanged is not written,
// so importing the same package twice writes nothing, and an edited lesson
// rewrites only that lesson. Nothing here touches users/*. Browser:
// window.CourseImport. Tested by courses/course-import.test.js.
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

function norm(p) { return String(p || '').replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, ''); }
function dirOf(p) { var i = p.lastIndexOf('/'); return i === -1 ? '' : p.slice(0, i); }
function baseOf(p) { var i = p.lastIndexOf('/'); return i === -1 ? p : p.slice(i + 1); }
function join(dir, name) { return dir ? dir + '/' + name : name; }

function parseJson(file, text, errors) {
  try { return JSON.parse(String(text).replace(/^﻿/, '')); }
  catch (e) { errors.push({ file: file, field: '(json)', message: 'not valid JSON: ' + e.message }); return undefined; }
}

// files: [{ path, text }] with paths relative to the chosen folder's parent
// (input.webkitRelativePath), e.g. 'running-mechanics/module-00/module.json'.
function buildPackage(files) {
  var errors = [], byPath = {};
  (files || []).forEach(function (f) {
    var p = norm(f.path);
    if (!p || p.split('/').some(function (seg) { return seg.charAt(0) === '.'; })) return;   // .DS_Store, .git
    byPath[p] = f.text == null ? '' : String(f.text);
  });
  var paths = Object.keys(byPath).sort();
  var courseFiles = paths.filter(function (p) { return baseOf(p) === 'course.json'; });
  var course = null, courseDir = null;
  if (courseFiles.length > 1) {
    errors.push({ file: courseFiles.join(', '), field: '(folder)', message: 'more than one course.json: choose one course folder' });
  } else if (courseFiles.length === 1) {
    courseDir = dirOf(courseFiles[0]);
    var cd = parseJson(courseFiles[0], byPath[courseFiles[0]], errors);
    if (cd !== undefined) course = { file: courseFiles[0], data: cd };
  }
  var modules = [];
  paths.filter(function (p) { return baseOf(p) === 'module.json'; }).forEach(function (mp) {
    var dir = dirOf(mp);
    if (courseDir !== null && courseDir !== '' && dir.indexOf(courseDir + '/') !== 0) {
      errors.push({ file: mp, field: '(folder)', message: 'this module is outside the course folder ' + courseDir });
      return;
    }
    var md = parseJson(mp, byPath[mp], errors);
    if (md === undefined) return;
    var qp = join(dir, 'questions.json');
    var questions = null;
    if (byPath[qp] !== undefined) {
      var qd = parseJson(qp, byPath[qp], errors);
      if (qd !== undefined) questions = { file: qp, data: qd };
    }
    var files = {};
    paths.forEach(function (p) { if (p.indexOf(dir + '/') === 0) files[p.slice(dir.length + 1)] = byPath[p]; });
    modules.push({ dir: dir, module: { file: mp, data: md }, questions: questions, files: files });
  });
  return { course: course, modules: modules, errors: errors };
}

// A validated package -> { courseId, course: data | null, modules: [{ id, data, lessons: {id: doc}, questions: {id: doc} }] }
function docsFor(pkg) {
  var course = pkg.course ? pkg.course.data : null;
  var courseId = course ? course.id : (pkg.modules[0] && pkg.modules[0].module.data.courseId);
  var modules = pkg.modules.map(function (m) {
    var md = m.module.data;
    var data = clone(md);
    var qd = m.questions ? m.questions.data : null;
    if (qd && qd.numericDefaults) data.numericDefaults = clone(qd.numericDefaults);
    var lessons = {};
    (md.lessons || []).forEach(function (l, i) {
      lessons[l.id] = {
        title: l.title, order: i,
        minutes: typeof l.minutes === 'number' ? l.minutes : null,
        sources: (l.sources || []).slice(),
        widget: l.widget || null,
        bodyMd: String(m.files[l.file] || '').replace(/\r\n?/g, '\n')
      };
    });
    var questions = {};
    ((qd && qd.questions) || []).forEach(function (q, i) {
      var doc = clone(q);
      doc.order = i;
      questions[q.id] = doc;
    });
    return { id: md.id, data: data, lessons: lessons, questions: questions };
  });
  return { courseId: courseId, course: course ? clone(course) : null, modules: modules };
}

function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

// Order-insensitive JSON, so a document read back from Firestore compares equal
// to the one the package makes. importedAt is ignored.
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).filter(function (k) { return k !== 'importedAt' && v[k] !== undefined; }).sort()
      .map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  }
  return JSON.stringify(v === undefined ? null : v);
}
function same(a, b) { return canon(a) === canon(b); }

function diffDocs(next, prev) {
  prev = prev || {};
  var out = { added: [], changed: [], removed: [], unchanged: [] };
  Object.keys(next).forEach(function (id) {
    if (!(id in prev)) out.added.push(id);
    else if (!same(next[id], prev[id])) out.changed.push(id);
    else out.unchanged.push(id);
  });
  Object.keys(prev).forEach(function (id) { if (!(id in next)) out.removed.push(id); });
  return out;
}

// existing: { course: data | null, modules: { moduleId: { data | null, lessons: {id: doc}, questions: {id: doc} } } }
// -> { errors, course: { status, versionFrom, versionTo } | null, modules: [...], ops: [{ type, path, data? }] }
function planImport(docs, existing) {
  existing = existing || { course: null, modules: {} };
  var errors = [], ops = [];
  var cid = docs.courseId;
  var coursePath = 'courses/' + cid;
  var courseOut = null;
  var courseForModules = docs.course || existing.course;
  if (!docs.course && !existing.course) {
    errors.push({ file: '(folder)', field: 'courseId', message: 'course "' + cid + '" is not in Firestore yet: choose the course folder (with course.json), not a module folder' });
  } else if (!docs.course) {
    var listed = (existing.course.modules || []).map(function (m) { return m.id; });
    docs.modules.forEach(function (m) {
      if (listed.indexOf(m.id) === -1) errors.push({ file: m.id + '/module.json', field: 'id', message: 'module "' + m.id + '" is not in the stored course\'s module list: import the course folder' });
    });
  }
  if (docs.course) {
    var cStatus = !existing.course ? 'new' : same(docs.course, existing.course) ? 'unchanged' : 'changed';
    courseOut = { id: cid, status: cStatus, versionFrom: existing.course ? existing.course.contentVersion : null, versionTo: docs.course.contentVersion };
    if (cStatus !== 'unchanged') ops.push({ type: 'set', path: coursePath, data: docs.course });
  }
  var modulesOut = docs.modules.map(function (m) {
    var prev = (existing.modules && existing.modules[m.id]) || { data: null, lessons: {}, questions: {} };
    var mPath = coursePath + '/modules/' + m.id;
    var docStatus = !prev.data ? 'new' : same(m.data, prev.data) ? 'unchanged' : 'changed';
    var lessons = diffDocs(m.lessons, prev.lessons);
    var questions = diffDocs(m.questions, prev.questions);
    if (docStatus !== 'unchanged') ops.push({ type: 'set', path: mPath, data: m.data });
    lessons.added.concat(lessons.changed).forEach(function (id) { ops.push({ type: 'set', path: mPath + '/lessons/' + id, data: m.lessons[id] }); });
    lessons.removed.forEach(function (id) { ops.push({ type: 'delete', path: mPath + '/lessons/' + id }); });
    questions.added.concat(questions.changed).forEach(function (id) { ops.push({ type: 'set', path: mPath + '/questions/' + id, data: m.questions[id] }); });
    questions.removed.forEach(function (id) { ops.push({ type: 'delete', path: mPath + '/questions/' + id }); });
    var touched = docStatus !== 'unchanged' || lessons.added.length || lessons.changed.length || lessons.removed.length ||
      questions.added.length || questions.changed.length || questions.removed.length;
    var entry = courseForModules && (courseForModules.modules || []).filter(function (x) { return x.id === m.id; })[0];
    return {
      id: m.id, number: m.data.number, title: m.data.title, status: !prev.data ? 'new' : touched ? 'changed' : 'unchanged',
      listedStatus: entry ? entry.status : null,
      versionFrom: prev.data ? prev.data.contentVersion : null, versionTo: m.data.contentVersion,
      lessons: lessons, questions: questions, questionCount: Object.keys(m.questions).length, lessonCount: Object.keys(m.lessons).length
    };
  });
  return { errors: errors, course: courseOut, modules: modulesOut, ops: errors.length ? [] : ops };
}

// Ops -> batches of at most `size` (Firestore allows 500 writes a batch).
function batches(ops, size) {
  size = size || 400;
  var out = [];
  for (var i = 0; i < ops.length; i += size) out.push(ops.slice(i, i + size));
  return out;
}

var api = { buildPackage: buildPackage, docsFor: docsFor, planImport: planImport, batches: batches, canon: canon, same: same };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseImport = api;
})(this);
