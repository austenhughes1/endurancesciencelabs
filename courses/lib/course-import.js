// ════════════════════════════════════════════════════════════════
// courses/lib/course-import.js
//
// The pure half of /admin/courses/ (docs/courses.md, "Import"):
//
//   buildPackage(files)        the chosen folder's files [{ path, text }], and papers as
//                              [{ path, bytes, sha256 }], -> a package for
//                              CourseValidate.validatePackage
//   docsFor(pkg)               the Firestore documents the package becomes
//   planImport(docs, existing) what differs from what Firestore holds, and the
//                              writes and deletes that make Firestore match
//
// An import replaces each module in the package whole: lessons and questions no
// longer in it are deleted. A module's equations.json (the equation sheet) goes
// on the module document, as equations and equationConstants (and, when it has
// them, equationMetrics and equationDerived). A document whose content is unchanged is not written,
// so importing the same package twice writes nothing, and an edited lesson
// rewrites only that lesson. Papers (module-NN/papers/{readingId}.pdf) are
// stored in chunks and compared by SHA-256: a module whose folder brings no
// papers keeps the ones stored. Nothing here touches users/*. Browser:
// window.CourseImport. Tested by courses/course-import.test.js.
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

function norm(p) { return String(p || '').replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/^\/+/, ''); }
function dirOf(p) { var i = p.lastIndexOf('/'); return i === -1 ? '' : p.slice(0, i); }
function baseOf(p) { var i = p.lastIndexOf('/'); return i === -1 ? p : p.slice(i + 1); }
function join(dir, name) { return dir ? dir + '/' + name : name; }

// A chunk doc holds at most this many bytes of a paper (Firestore: 1 MiB a document).
var CHUNK_BYTES = 750000;
// Raw bytes in one batch commit: Firestore takes 10 MiB a request, and the
// browser sends bytes as base64 (4/3 larger).
var BATCH_BYTES = 4000000;
var PAPER_RE = /^papers\/([^/]+)\.pdf$/i;
// Chunk ids carry the paper's hash, so a new copy never overwrites the old one's
// chunks: the paper document moves to the new chunks only once they are written.
function chunkId(sha256, i) { return String(sha256).slice(0, 16) + '-' + ('00' + i).slice(-3); }

function parseJson(file, text, errors) {
  try { return JSON.parse(String(text).replace(/^﻿/, '')); }
  catch (e) { errors.push({ file: file, field: '(json)', message: 'not valid JSON: ' + e.message }); return undefined; }
}

// files: [{ path, text }] with paths relative to the chosen folder's parent
// (input.webkitRelativePath), e.g. 'running-mechanics/module-00/module.json'.
function buildPackage(files) {
  var errors = [], byPath = {}, binary = {};
  (files || []).forEach(function (f) {
    var p = norm(f.path);
    if (!p || p.split('/').some(function (seg) { return seg.charAt(0) === '.'; })) return;   // .DS_Store, .git
    if (f.bytes) binary[p] = { bytes: f.bytes, sha256: f.sha256 || null, size: typeof f.size === 'number' ? f.size : f.bytes.length };
    else byPath[p] = f.text == null ? '' : String(f.text);
  });
  var claimed = {};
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
    var ep = join(dir, 'equations.json');
    var equations = null;
    if (byPath[ep] !== undefined) {
      var ed = parseJson(ep, byPath[ep], errors);
      if (ed !== undefined) equations = { file: ep, data: ed };
    }
    var files = {};
    paths.forEach(function (p) { if (p.indexOf(dir + '/') === 0) files[p.slice(dir.length + 1)] = byPath[p]; });
    var papers = [];
    Object.keys(binary).sort().forEach(function (p) {
      var rel = p.indexOf(dir + '/') === 0 ? p.slice(dir.length + 1) : null;
      var m = rel && PAPER_RE.exec(rel);
      if (!m) return;
      claimed[p] = true;
      var b = binary[p];
      papers.push({ file: p, name: baseOf(p), readingId: m[1], size: b.size, sha256: b.sha256, bytes: b.bytes });
    });
    modules.push({ dir: dir, module: { file: mp, data: md }, questions: questions, equations: equations, files: files, papers: papers });
  });
  var strayPapers = Object.keys(binary).sort().filter(function (p) { return !claimed[p]; });
  return { course: course, modules: modules, errors: errors, strayPapers: strayPapers };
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
    var ed = m.equations ? m.equations.data : null;
    if (ed && Array.isArray(ed.equations)) {
      data.equations = clone(ed.equations);
      data.equationConstants = clone(Array.isArray(ed.constants) ? ed.constants : []);
      // Only when given, so a module without them keeps the document it had.
      if (Array.isArray(ed.metrics)) data.equationMetrics = clone(ed.metrics);
      if (Array.isArray(ed.derived)) data.equationDerived = clone(ed.derived);
    }
    var lessons = {};
    (md.lessons || []).forEach(function (l, i) {
      lessons[l.id] = {
        title: l.title, order: i,
        sources: (l.sources || []).slice(),
        widget: l.widget || null,
        bodyMd: String(m.files[l.file] || '').replace(/\r\n?/g, '\n')
      };
      // Only when given, so lessons without it keep the doc they had.
      var wd = l.widgetData && m.files[l.widgetData];
      if (wd !== undefined && wd !== null && wd !== '') {
        try { lessons[l.id].widgetData = JSON.parse(wd); } catch (e) { /* the validator reports it */ }
      }
    });
    var questions = {};
    ((qd && qd.questions) || []).forEach(function (q, i) {
      var doc = clone(q);
      doc.order = i;
      questions[q.id] = doc;
    });
    // null: the package brings no papers for this module, so the stored ones stay.
    var papers = null;
    if ((m.papers || []).length) {
      papers = {};
      m.papers.forEach(function (p) {
        var chunks = [];
        for (var at = 0; at < p.bytes.length; at += CHUNK_BYTES) chunks.push(p.bytes.subarray(at, Math.min(at + CHUNK_BYTES, p.bytes.length)));
        papers[p.readingId] = {
          meta: { readingId: p.readingId, fileName: p.name, contentType: 'application/pdf', size: p.size, sha256: p.sha256, chunks: chunks.length },
          chunks: chunks
        };
      });
    }
    return { id: md.id, data: data, lessons: lessons, questions: questions, papers: papers };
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

function byId(list) {
  var out = {};
  (Array.isArray(list) ? list : []).forEach(function (x) { if (x && typeof x.id === 'string') out[x.id] = x; });
  return out;
}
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

// existing: { course: data | null, modules: { moduleId: { data | null, lessons: {id: doc}, questions: {id: doc}, papers: {id: meta} } } }
// A paper's ops write its chunks first and its meta last, then delete the old
// copy's chunks; a removed paper loses its chunks first and its meta last.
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
    var prev = (existing.modules && existing.modules[m.id]) || { data: null, lessons: {}, questions: {}, papers: {} };
    var mPath = coursePath + '/modules/' + m.id;
    var docStatus = !prev.data ? 'new' : same(m.data, prev.data) ? 'unchanged' : 'changed';
    var lessons = diffDocs(m.lessons, prev.lessons);
    var questions = diffDocs(m.questions, prev.questions);
    // Equations live on the module doc; the plan still names which ones changed.
    var equations = diffDocs(byId(m.data.equations), byId(prev.data && prev.data.equations));
    if (docStatus !== 'unchanged') ops.push({ type: 'set', path: mPath, data: m.data });
    lessons.added.concat(lessons.changed).forEach(function (id) { ops.push({ type: 'set', path: mPath + '/lessons/' + id, data: m.lessons[id] }); });
    lessons.removed.forEach(function (id) { ops.push({ type: 'delete', path: mPath + '/lessons/' + id }); });
    questions.added.concat(questions.changed).forEach(function (id) { ops.push({ type: 'set', path: mPath + '/questions/' + id, data: m.questions[id] }); });
    questions.removed.forEach(function (id) { ops.push({ type: 'delete', path: mPath + '/questions/' + id }); });
    var papers = planPapers(m, prev.papers || {}, mPath, ops);
    var touched = docStatus !== 'unchanged' || lessons.added.length || lessons.changed.length || lessons.removed.length ||
      questions.added.length || questions.changed.length || questions.removed.length ||
      papers.added.length || papers.changed.length || papers.removed.length;
    var entry = courseForModules && (courseForModules.modules || []).filter(function (x) { return x.id === m.id; })[0];
    return {
      id: m.id, number: m.data.number, title: m.data.title, status: !prev.data ? 'new' : touched ? 'changed' : 'unchanged',
      listedStatus: entry ? entry.status : null,
      versionFrom: prev.data ? prev.data.contentVersion : null, versionTo: m.data.contentVersion,
      lessons: lessons, questions: questions, questionCount: Object.keys(m.questions).length, lessonCount: Object.keys(m.lessons).length,
      equations: equations, equationCount: (m.data.equations || []).length,
      papers: papers, paperCount: papers.added.length + papers.changed.length + papers.unchanged.length, paperBytes: papers.bytes
    };
  });
  return { errors: errors, course: courseOut, modules: modulesOut, ops: errors.length ? [] : ops };
}

// m.papers: { readingId: { meta, chunks } } | null; prevPapers: { readingId: meta }.
// Adds the ops to `ops` and returns the diff, with the bytes to upload.
function planPapers(m, prevPapers, mPath, ops) {
  var out = { added: [], changed: [], removed: [], unchanged: [], bytes: 0 };
  var readingIds = (m.data.readings || []).map(function (r) { return r && r.id; });
  var next = m.papers;
  Object.keys(next || {}).sort().forEach(function (rid) {
    var prevMeta = prevPapers[rid];
    if (prevMeta && same(next[rid].meta, prevMeta)) { out.unchanged.push(rid); return; }
    (prevMeta ? out.changed : out.added).push(rid);
    var pPath = mPath + '/papers/' + rid, meta = next[rid].meta, fresh = {};
    next[rid].chunks.forEach(function (bytes, i) {
      var id = chunkId(meta.sha256, i);
      fresh[id] = true;
      out.bytes += bytes.length;
      ops.push({ type: 'set', path: pPath + '/chunks/' + id, data: { i: i, of: meta.chunks, sha256: meta.sha256 }, bytes: bytes, chunk: true });
    });
    ops.push({ type: 'set', path: pPath, data: meta });
    if (prevMeta) oldChunkIds(prevMeta).forEach(function (id) { if (!fresh[id]) ops.push({ type: 'delete', path: pPath + '/chunks/' + id, chunk: true }); });
  });
  Object.keys(prevPapers).sort().forEach(function (rid) {
    if (next && next[rid]) return;
    // Without papers in the package, a stored paper stays while its reading does.
    if (!next && readingIds.indexOf(rid) !== -1) { out.unchanged.push(rid); return; }
    out.removed.push(rid);
    var pPath = mPath + '/papers/' + rid;
    oldChunkIds(prevPapers[rid]).forEach(function (id) { ops.push({ type: 'delete', path: pPath + '/chunks/' + id, chunk: true }); });
    ops.push({ type: 'delete', path: pPath });
  });
  return out;
}
function oldChunkIds(meta) {
  var ids = [], n = Number(meta && meta.chunks) || 0;
  for (var i = 0; i < n; i++) ids.push(chunkId(meta.sha256, i));
  return ids;
}

// Ops -> batches of at most `size` ops (Firestore allows 500 writes a batch) and,
// past the first op, at most `maxBytes` of paper bytes.
function batches(ops, size, maxBytes) {
  size = size || 400;
  maxBytes = maxBytes || BATCH_BYTES;
  var out = [], cur = [], bytes = 0;
  ops.forEach(function (op) {
    var b = op.bytes ? op.bytes.length : 0;
    if (cur.length && (cur.length >= size || bytes + b > maxBytes)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(op);
    bytes += b;
  });
  if (cur.length) out.push(cur);
  return out;
}

var api = {
  buildPackage: buildPackage, docsFor: docsFor, planImport: planImport, batches: batches, canon: canon, same: same,
  chunkId: chunkId, CHUNK_BYTES: CHUNK_BYTES, BATCH_BYTES: BATCH_BYTES
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseImport = api;
})(this);
