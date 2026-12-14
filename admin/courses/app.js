// ════════════════════════════════════════════════════════════════
// admin/courses/app.js
//
// "Course import" (docs/courses.md, "Import"): the admin picks a course or
// module folder; the page validates it (CourseValidate), compares it with
// what Firestore holds and, on Import, writes only the documents that
// differ (CourseImport.planImport), in batches, each stamped importedAt.
// Lessons and questions no longer in a module are deleted. Papers
// (module-NN/papers/{readingId}.pdf) are read as bytes, fingerprinted with
// SHA-256 and written in chunks only when they changed. Nothing here
// reads or writes users/*. The rules let only the admin touch courses/*;
// the gate below is the page's UX.
// ════════════════════════════════════════════════════════════════
'use strict';

var ciState = { pkg: null, plan: null, busy: false, loadedHeld: false };

function ciEsc(s) { return esLabs.escapeHtml(s == null ? '' : String(s)); }
function ciDb() { return esLabs.db; }
function ciIsAdmin() { return !!(esLabs.realUser && esLabs.isAdmin()); }
function ciFmtTime(ts) {
  if (!ts || !ts.toDate) return '';
  try { return ts.toDate().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  catch (e) { return ''; }
}

// The chosen or dropped folder as [{ file, path }], path relative to the
// folder's parent ('running-mechanics/module-00/module.json').
// Read: .json and .md as text; PDFs in a papers/ folder as bytes, with their
// SHA-256. Anything else is left alone.
function ciIsPaper(it) { return /\.pdf$/i.test(it.file.name) && /(^|\/)papers\/[^/]+$/i.test(it.path); }
function ciHex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
function ciReadFiles(items) {
  var wanted = items.filter(function (it) {
    return ciIsPaper(it) || (/\.(json|md)$/i.test(it.file.name) && it.file.size < 4 * 1024 * 1024);
  });
  return Promise.all(wanted.map(function (it) {
    var f = it.file, path = it.path;
    if (!ciIsPaper(it)) return f.text().then(function (text) { return { path: path, text: text }; });
    // Too large to store: read only the start, so the check can name it.
    if (f.size > CourseValidate.MAX_PAPER_BYTES) return f.slice(0, 8).arrayBuffer().then(function (buf) { return { path: path, bytes: new Uint8Array(buf), size: f.size, sha256: null }; });
    return f.arrayBuffer().then(function (buf) {
      return crypto.subtle.digest('SHA-256', buf).then(function (h) { return { path: path, bytes: new Uint8Array(buf), sha256: ciHex(h) }; });
    });
  }));
}
function ciFromInput(fileList) {
  return Array.prototype.map.call(fileList, function (f) { return { file: f, path: f.webkitRelativePath || f.name }; });
}
// A dropped folder: walk its entries (readEntries hands them over in batches).
// Hidden files and folders (.git, .DS_Store) are skipped.
function ciFromEntries(entries) {
  var out = [];
  function walk(entry) {
    if (!entry || entry.name.charAt(0) === '.') return Promise.resolve();
    if (entry.isFile) {
      return new Promise(function (resolve, reject) {
        entry.file(function (f) { out.push({ file: f, path: entry.fullPath.replace(/^\/+/, '') }); resolve(); }, reject);
      });
    }
    if (!entry.isDirectory) return Promise.resolve();
    var reader = entry.createReader(), kids = [];
    return new Promise(function (resolve, reject) {
      (function more() {
        reader.readEntries(function (batch) {
          if (!batch.length) { resolve(); return; }
          kids = kids.concat(Array.prototype.slice.call(batch));
          more();
        }, reject);
      })();
    }).then(function () { return Promise.all(kids.map(walk)); });
  }
  return Promise.all(entries.map(walk)).then(function () {
    return out.sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : 0; });
  });
}
function ciMb(n) { return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB'; }

// What Firestore holds for the course and the package's modules.
function ciLoadExisting(docs) {
  var cref = ciDb().collection('courses').doc(docs.courseId);
  var out = { course: null, modules: {} };
  function data(snap) { var d = snap.data(); delete d.importedAt; return d; }
  return cref.get().then(function (snap) {
    if (snap.exists) out.course = data(snap);
    return Promise.all(docs.modules.map(function (m) {
      var mref = cref.collection('modules').doc(m.id);
      var e = out.modules[m.id] = { data: null, lessons: {}, questions: {}, papers: {} };
      // papers holds only each paper's small doc; its chunks are not read.
      return Promise.all([mref.get(), mref.collection('lessons').get(), mref.collection('questions').get(), mref.collection('papers').get()]).then(function (r) {
        if (r[0].exists) e.data = data(r[0]);
        r[1].forEach(function (d) { e.lessons[d.id] = data(d); });
        r[2].forEach(function (d) { e.questions[d.id] = data(d); });
        r[3].forEach(function (d) { e.papers[d.id] = data(d); });
      });
    }));
  }).then(function () { return out; });
}

function ciProblemsHtml(list, kind) {
  if (!list.length) return '';
  var title = kind === 'err'
    ? list.length + (list.length === 1 ? ' problem' : ' problems') + ': nothing will be imported until ' + (list.length === 1 ? 'it is' : 'they are') + ' fixed'
    : list.length + (list.length === 1 ? ' warning' : ' warnings') + ' (import is still allowed)';
  return '<div class="esl-callout ' + (kind === 'err' ? 'esl-callout--bad' : 'esl-callout--gold') + '" role="' + (kind === 'err' ? 'alert' : 'note') + '" style="margin-top:14px">' +
    '<p class="esl-callout-title">' + ciEsc(title) + '</p><ul class="ci-problems">' +
    list.map(function (p) { return '<li>' + ciEsc(CourseValidate.formatProblem(p)) + '</li>'; }).join('') + '</ul></div>';
}

function ciIdList(label, ids) {
  if (!ids.length) return '';
  return '<div class="ci-ids">' + ciEsc(label) + ': ' + ciEsc(ids.join(', ')) + '</div>';
}

// The module's equation sheet entries (equations.json, stored on the module doc).
function ciEquations(m) {
  var e = m.equations;
  if (!e || (!m.equationCount && !e.removed.length)) return '';
  return '<div class="ci-eqs">' + m.equationCount + (m.equationCount === 1 ? ' equation' : ' equations') + '</div>' +
    ciIdList('added', e.added) + ciIdList('changed', e.changed) + ciIdList('removed', e.removed);
}
function ciPlanHtml(plan) {
  var rows = '';
  if (plan.course) {
    rows += '<tr><th scope="row">Course <span class="ci-ids">' + ciEsc(plan.course.id) + '</span></th><td>' + ciStatusBadge(plan.course.status) + '</td>' +
      '<td class="ci-ids">' + ciEsc(plan.course.versionFrom || '—') + ' &rarr; ' + ciEsc(plan.course.versionTo) + '</td><td colspan="3" class="esl-small">course.json: title, how it works, module list</td></tr>';
  }
  plan.modules.forEach(function (m) {
    var l = m.lessons, q = m.questions;
    rows += '<tr><th scope="row">Module ' + ciEsc(m.number) + ': ' + ciEsc(m.title) + ' <span class="ci-ids">' + ciEsc(m.id) + '</span>' +
      (m.listedStatus ? ' <span class="esl-badge">' + ciEsc(m.listedStatus) + '</span>' : '') + '</th>' +
      '<td>' + ciStatusBadge(m.status) + '</td>' +
      '<td class="ci-ids">' + ciEsc(m.versionFrom || '—') + ' &rarr; ' + ciEsc(m.versionTo) + '</td>' +
      '<td>' + m.lessonCount + ' lessons' + ciIdList('added', l.added) + ciIdList('changed', l.changed) + ciIdList('removed', l.removed) + ciEquations(m) + '</td>' +
      '<td>' + m.questionCount + ' questions' + ciIdList('added', q.added) + ciIdList('changed', q.changed) + ciIdList('removed', q.removed) + '</td>' +
      '<td>' + m.paperCount + (m.paperCount === 1 ? ' paper' : ' papers') + (m.paperBytes ? ' <span class="ci-ids">(' + ciEsc(ciMb(m.paperBytes)) + ' to upload)</span>' : '') +
      ciIdList('added', m.papers.added) + ciIdList('changed', m.papers.changed) + ciIdList('removed', m.papers.removed) + '</td></tr>';
  });
  return '<div class="esl-table-wrap"><table class="esl-table ci-table"><thead><tr><th scope="col">Package</th><th scope="col">Status</th><th scope="col">Content version</th><th scope="col">Lessons</th><th scope="col">Questions</th><th scope="col">Papers</th></tr></thead><tbody>' +
    rows + '</tbody></table></div>';
}
function ciStatusBadge(s) {
  return s === 'new' ? '<span class="esl-badge esl-badge--accent">New</span>'
    : s === 'changed' ? '<span class="esl-badge esl-badge--warn">Changes</span>'
    : '<span class="esl-badge">Unchanged</span>';
}

function ciResetPlan() {
  ciState.plan = null;
  document.getElementById('ci-plan-sec').hidden = true;
  document.getElementById('ci-import').disabled = true;
  document.getElementById('ci-import-note').textContent = '';
}

function ciCheck(items) {
  var check = document.getElementById('ci-check');
  ciResetPlan();
  ciState.pkg = null;
  if (!items || !items.length) { document.getElementById('ci-picked').textContent = 'No folder chosen.'; check.innerHTML = ''; return; }
  var first = items[0].path || '';
  document.getElementById('ci-picked').textContent = (first.indexOf('/') !== -1 ? first.split('/')[0] : 'Folder') + ' (' + items.length + ' files)';
  check.innerHTML = '<div class="esl-loading" role="status" style="margin-top:14px"><span class="esl-spin" aria-hidden="true"></span>Checking the package&hellip;</div>';
  ciReadFiles(items).then(function (files) {
    var pkg = CourseImport.buildPackage(files);
    var result = CourseValidate.validatePackage(pkg);
    if (result.errors.length) { check.innerHTML = ciProblemsHtml(result.errors, 'err') + ciProblemsHtml(result.warnings, 'warn'); return null; }
    ciState.pkg = pkg;
    var docs = CourseImport.docsFor(pkg);
    check.innerHTML = '<div class="esl-callout esl-callout--good" role="status" style="margin-top:14px"><p class="esl-callout-title">The package checks out</p>' +
      (pkg.course ? 'Course ' + ciEsc(docs.courseId) + ', ' : 'Module folder for course ' + ciEsc(docs.courseId) + ', ') +
      docs.modules.length + (docs.modules.length === 1 ? ' module' : ' modules') + '. Comparing with Firestore&hellip;</div>' +
      ciProblemsHtml(result.warnings, 'warn');
    return ciLoadExisting(docs).then(function (existing) { return ciShowPlan(docs, existing, result); });
  }).catch(function (e) {
    check.innerHTML = '<p class="esl-field-error" role="alert" style="margin-top:14px">Could not read the folder or Firestore: ' + ciEsc(e && e.message) + '</p>';
  });
}

function ciShowPlan(docs, existing, result) {
  var plan = CourseImport.planImport(docs, existing);
  var check = document.getElementById('ci-check');
  if (plan.errors.length) { check.innerHTML = ciProblemsHtml(plan.errors, 'err') + ciProblemsHtml(result.warnings, 'warn'); return; }
  check.innerHTML = '<div class="esl-callout esl-callout--good" role="status" style="margin-top:14px"><p class="esl-callout-title">The package checks out</p>' +
    'No problems found in ' + docs.modules.length + (docs.modules.length === 1 ? ' module' : ' modules') + '.</div>' + ciProblemsHtml(result.warnings, 'warn');
  ciState.plan = plan;
  // Chunks are counted with their paper, not one by one.
  var docOps = plan.ops.filter(function (o) { return !o.chunk; });
  var sets = docOps.filter(function (o) { return o.type === 'set'; }).length, dels = docOps.length - sets;
  var bytes = plan.modules.reduce(function (a, m) { return a + m.paperBytes; }, 0);
  document.getElementById('ci-plan').innerHTML = ciPlanHtml(plan);
  document.getElementById('ci-plan-sec').hidden = false;
  var btn = document.getElementById('ci-import');
  btn.disabled = !plan.ops.length;
  document.getElementById('ci-import-note').textContent = plan.ops.length
    ? sets + (sets === 1 ? ' document' : ' documents') + ' to write' + (dels ? ', ' + dels + ' to delete' : '') + (bytes ? ', with ' + ciMb(bytes) + ' of papers' : '') + '.'
    : 'Firestore already matches this package. Nothing to import.';
}

function ciImport() {
  var plan = ciState.plan;
  if (!plan || !plan.ops.length || ciState.busy) return;
  var dels = plan.ops.filter(function (o) { return o.type === 'delete' && !o.chunk && !/\/papers\//.test(o.path); }).length;
  var paperDels = plan.modules.reduce(function (a, m) { return a + m.papers.removed.length; }, 0);
  var what = [];
  if (dels) what.push(dels + (dels === 1 ? ' lesson or question' : ' lessons or questions'));
  if (paperDels) what.push(paperDels + (paperDels === 1 ? ' paper' : ' papers'));
  if (what.length && !window.confirm('This deletes ' + what.join(' and ') + ' no longer in the package. Progress and paper notes are kept. Import?')) return;
  ciState.busy = true;
  var btn = document.getElementById('ci-import'), note = document.getElementById('ci-import-note');
  btn.disabled = true; btn.textContent = 'Importing…';
  var db = ciDb(), FV = esLabs.firebase.firestore.FieldValue;
  var groups = CourseImport.batches(plan.ops, 400), done = 0;
  var Blob = esLabs.firebase.firestore.Blob;
  var chain = Promise.resolve();
  groups.forEach(function (ops) {
    chain = chain.then(function () {
      var batch = db.batch();
      ops.forEach(function (op) {
        var ref = db.doc(op.path);
        if (op.type === 'delete') batch.delete(ref);
        else batch.set(ref, Object.assign({}, op.data, op.bytes ? { data: Blob.fromUint8Array(op.bytes) } : {}, { importedAt: FV.serverTimestamp() }));
      });
      return batch.commit().then(function () { done += ops.length; note.textContent = done + ' of ' + plan.ops.length + ' written…'; });
    });
  });
  chain.then(function () {
    esLabs.toast('Imported: ' + plan.ops.length + (plan.ops.length === 1 ? ' change.' : ' changes.'));
    var docs = CourseImport.docsFor(ciState.pkg);
    return ciLoadExisting(docs).then(function (existing) { ciShowPlan(docs, existing, CourseValidate.validatePackage(ciState.pkg)); });
  }).catch(function (e) {
    note.textContent = '';
    esLabs.toast('Import stopped after ' + done + ' of ' + plan.ops.length + ': ' + (e && e.message) + '. Importing again finishes it.', { err: true });
    btn.disabled = false;
  }).then(function () {
    ciState.busy = false;
    btn.textContent = 'Import';
    ciLoadHeld();
  });
}

// The courses and modules Firestore holds.
function ciLoadHeld() {
  var host = document.getElementById('ci-held');
  ciDb().collection('courses').get().then(function (snap) {
    if (snap.empty) { host.innerHTML = '<p class="esl-empty">No course imported yet.</p>'; return; }
    return Promise.all(snap.docs.map(function (c) {
      return c.ref.collection('modules').get().then(function (ms) {
        return Promise.all(ms.docs.map(function (m) { return m.ref.collection('papers').get(); })).then(function (ps) {
          var papers = {};
          ms.docs.forEach(function (m, i) { papers[m.id] = ps[i].docs.map(function (d) { return d.data(); }); });
          return { course: c, modules: ms.docs, papers: papers };
        });
      });
    })).then(function (list) {
      host.innerHTML = list.map(function (it) {
        var c = it.course.data();
        var mods = it.modules.map(function (m) { var d = m.data(); d._papers = it.papers[m.id] || []; return d; }).sort(function (a, b) { return a.number - b.number; });
        return '<div class="esl-table-wrap" style="margin-bottom:14px"><table class="esl-table ci-table ci-held"><thead><tr><th scope="col">' + ciEsc(c.title) +
          ' <span class="ci-ids">' + ciEsc(it.course.id) + ' · ' + ciEsc(c.contentVersion) + '</span></th><th scope="col">Status</th><th scope="col">Content version</th><th scope="col">Papers</th><th scope="col">Imported</th></tr></thead><tbody>' +
          (mods.length ? mods.map(function (m) {
            return '<tr><td>Module ' + ciEsc(m.number) + ': ' + ciEsc(m.title) + '</td><td>' + ciEsc(m.status) + '</td><td class="ci-ids">' + ciEsc(m.contentVersion) + '</td>' +
              '<td>' + m._papers.length + (m._papers.length ? ' <span class="ci-ids">(' + ciEsc(ciMb(m._papers.reduce(function (a, p) { return a + (p.size || 0); }, 0))) + ')</span>' : '') + '</td>' +
              '<td>' + ciEsc(ciFmtTime(m.importedAt)) + '</td></tr>';
          }).join('') : '<tr><td colspan="5" class="esl-small">No modules imported.</td></tr>') +
          '</tbody></table></div>';
      }).join('');
    });
  }).catch(function (e) {
    host.innerHTML = '<p class="esl-field-error">Could not read Firestore: ' + ciEsc(e && e.message) + '</p>';
  });
}

// Drag and drop: the Package card takes a course or module folder dropped on it.
// A drop anywhere else on the page is ignored, so a missed drop never opens the file.
function ciWireDrop(zone) {
  var depth = 0;
  function hasFiles(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1; }
  function off() { depth = 0; zone.classList.remove('is-over'); }
  ['dragover', 'drop'].forEach(function (t) {
    window.addEventListener(t, function (e) { if (hasFiles(e) && !zone.contains(e.target)) { e.preventDefault(); if (t === 'dragover') e.dataTransfer.dropEffect = 'none'; } });
  });
  zone.addEventListener('dragenter', function (e) { if (!hasFiles(e)) return; e.preventDefault(); depth++; zone.classList.add('is-over'); });
  zone.addEventListener('dragover', function (e) { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  zone.addEventListener('dragleave', function () { if (--depth <= 0) off(); });
  zone.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    off();
    if (!ciIsAdmin() || ciState.busy) return;
    // Entries must be taken during the drop event; the list is emptied after it.
    var items = e.dataTransfer.items, entries = [];
    for (var i = 0; items && i < items.length; i++) {
      var en = items[i].kind === 'file' && items[i].webkitGetAsEntry ? items[i].webkitGetAsEntry() : null;
      if (en) entries.push(en);
    }
    if (!entries.length) {
      document.getElementById('ci-check').innerHTML = '<p class="esl-field-error" role="alert" style="margin-top:14px">This browser did not hand over the folder. Use Choose folder&hellip; instead.</p>';
      return;
    }
    if (entries.every(function (en) { return en.isFile; }) && !entries.some(function (en) { return /\.json$/i.test(en.name); })) {
      document.getElementById('ci-check').innerHTML = '<p class="esl-field-error" role="alert" style="margin-top:14px">Drop the course folder itself (for example running-mechanics), not files from inside it.</p>';
      return;
    }
    ciFromEntries(entries).then(ciCheck).catch(function (err) {
      document.getElementById('ci-check').innerHTML = '<p class="esl-field-error" role="alert" style="margin-top:14px">Could not read the dropped folder: ' + ciEsc(err && err.message) + '</p>';
    });
  });
}

if (typeof esLabs !== 'undefined' && document.getElementById('ci-app')) {
  esLabs.mountNav('#ci-nav', { active: '' });
  esLabs.mountAuthGate('#ci-gate', {
    eyebrow: '◉ Admin',
    headline: 'Course import',
    sub: 'This console is restricted to the Endurance Science Labs admin account. Sign in to continue.',
    microcopy: 'Admin account only',
    requireAdmin: true,
    emailDefault: 'signin',
    foot: '<a href="/account/">&larr; Back to my account</a>'
  });
  document.getElementById('ci-choose').addEventListener('click', function () { var f = document.getElementById('ci-folder'); f.value = ''; f.click(); });
  document.getElementById('ci-folder').addEventListener('change', function (e) { ciCheck(ciFromInput(e.target.files)); });
  ciWireDrop(document.getElementById('ci-drop'));
  document.getElementById('ci-import').addEventListener('click', ciImport);
  esLabs.onAuthChange(function () {
    var app = document.getElementById('ci-app');
    if (ciIsAdmin()) {
      app.classList.add('show');
      if (!ciState.loadedHeld) { ciState.loadedHeld = true; ciLoadHeld(); }
    } else {
      app.classList.remove('show');
      ciState.loadedHeld = false;
      ciResetPlan();
    }
  });
}
