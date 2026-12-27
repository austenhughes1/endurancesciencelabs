// ════════════════════════════════════════════════════════════════
// courses/app.js
//
// The Courses section (docs/courses.md): one page, hash-routed.
//
//   #/                              course list (straight to the course when there is one)
//   #/{course}                      course page: how it works, modules, parking lot
//   #/{course}/{module}             module: lessons, readings, media, build, memo, tests, sources
//   #/{course}/{module}/{lesson}    lesson
//   #/{course}/{module}/test/{id}   take a test
//   #/{course}/{module}/attempt/{id} a submitted attempt: verdicts, solutions, self-marking
//   #/{course}/{module}/paper/{id}  the admin's stored copy of a reading (paywalled: view only)
//   #/{course}/equations[/{module}[/{lesson}]]  the equation sheet, opened at a module or lesson
//
// Admin-only for now. Every read and write uses the real signed-in account
// (esLabs.realUser), never an act-as stand-in, and nothing is read until the
// admin is signed in. The rules (firestore.rules.txt) are the control; the
// gate is UX. Content: courses/{id}/modules/{id}/(lessons|questions|papers). The
// learner's own: users/{uid}/courseState/{course}, coursePaperNotes,
// courseAttempts. Progress keyed to an id that no longer exists is ignored.
// ════════════════════════════════════════════════════════════════
'use strict';

var C = {
  uid: null,
  token: 0,               // render generation: a slow load for an old route never paints
  courses: null,          // [{ id, data }]
  course: {},             // id -> data
  modules: {},            // courseId -> { moduleId: data }
  state: {},              // courseId -> courseState doc data
  attempts: {},           // courseId -> [{ id, data }]
  lessons: {},            // 'c/m/l' -> data
  questions: {},          // 'c/m' -> [data with id]
  papers: {},             // 'c/m' -> { readingId: paper doc (no bytes) }
  paperBlobs: {},         // 'c/m/r' -> { sha256, blob }: papers already put together
  paperUrl: null,         // the object URL a free paper's view shows; revoked on leaving
  paperReader: null,      // the view-only reader a paywalled paper's view shows; destroyed on leaving
  pending: {}             // save key -> flush()
};
// The admin's own account has no synced runs: a widget that reads runs uses the
// owner's test account, linked to Garmin. Anyone else's reads their own.
var ADMIN_RUNS_UID = 'k2OVdq9s7eS9WuLUVyzfORPzV4y1';

// ── helpers ───────────────────────────────────────────────────────
function esc(s) { return esLabs.escapeHtml(s == null ? '' : String(s)); }
function db() { return esLabs.db; }
function FV() { return esLabs.firebase.firestore.FieldValue; }
function userRef() { return db().collection('users').doc(C.uid); }
function stateRef(cid) { return userRef().collection('courseState').doc(cid); }
function main() { return document.getElementById('crs-main'); }
function href() { return '#/' + Array.prototype.slice.call(arguments).map(encodeURIComponent).join('/'); }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
function isAdmin() { return !!(esLabs.realUser && esLabs.isAdmin()); }
function fmtDate(v) {
  var d = v && v.toDate ? v.toDate() : (typeof v === 'number' ? new Date(v) : v instanceof Date ? v : null);
  if (!d) return '';
  try { return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  catch (e) { return ''; }
}
function libs() { return { marked: window.marked, DOMPurify: window.DOMPurify }; }
function md(text, inline) {
  if (!window.marked || !window.DOMPurify) {
    return inline ? esc(text) : '<p class="crs-plain">' + esc(text).replace(/\n/g, '<br>') + '</p>';
  }
  return CourseMath.renderMarkdown(text, libs(), { inline: !!inline });
}
function typeset(el) {
  if (!el) return;
  if (window.katex) CourseMath.typeset(el, window.katex);
  else {
    el.querySelectorAll('a[href]').forEach(function (a) { if ((a.getAttribute('href') || '').charAt(0) !== '#') { a.target = '_blank'; a.rel = 'noopener noreferrer'; } });
  }
}
function extLink(url, text) {
  return '<a class="esl-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(text) + '</a>';
}
function loading(msg) {
  return '<div class="esl-loading" role="status"><span class="esl-spin" aria-hidden="true"></span>' + esc(msg || 'Loading…') + '</div>';
}
function errorBox(msg, e) {
  return '<div class="esl-callout esl-callout--bad" role="alert"><p class="esl-callout-title">' + esc(msg) + '</p>' + esc(e && e.message ? e.message : '') + '</div>';
}
function back(link, label) { return '<a class="esl-back" href="' + link + '">&larr; ' + esc(label) + '</a>'; }
function setTitle(t) { document.title = (t ? t + ' — ' : '') + 'Courses — Endurance Science Labs'; }

// ── saving (debounced, flushed on navigation) ─────────────────────
function saveLater(key, fn, statusEl, delay) {
  var entry = C.pending[key];
  if (entry) clearTimeout(entry.timer);
  if (statusEl) statusEl.textContent = 'Unsaved changes';
  var flush = function () {
    if (C.pending[key] !== entry2) return Promise.resolve();
    clearTimeout(entry2.timer);
    delete C.pending[key];
    if (statusEl) statusEl.textContent = 'Saving…';
    return Promise.resolve().then(fn).then(function () {
      if (statusEl) statusEl.textContent = 'Saved';
    }).catch(function (e) {
      if (statusEl) statusEl.textContent = 'Could not save';
      esLabs.toast('Could not save: ' + (e && e.message), { err: true });
    });
  };
  var entry2 = { flush: flush, timer: setTimeout(function () { flush(); }, delay || 900) };
  C.pending[key] = entry2;
}
function flushAll() {
  return Promise.all(Object.keys(C.pending).map(function (k) { return C.pending[k].flush(); }));
}
window.addEventListener('beforeunload', function (e) {
  if (Object.keys(C.pending).length) { flushAll(); e.preventDefault(); e.returnValue = ''; }
});

// ── data ──────────────────────────────────────────────────────────
function loadCourses() {
  if (C.courses) return Promise.resolve(C.courses);
  return db().collection('courses').get().then(function (snap) {
    C.courses = snap.docs.map(function (d) { C.course[d.id] = d.data(); return { id: d.id, data: d.data() }; });
    return C.courses;
  });
}
// Course doc, its module docs and the learner's state, cached.
function loadCourse(cid) {
  if (C.course[cid] && C.modules[cid] && C.state[cid]) return Promise.resolve();
  var cref = db().collection('courses').doc(cid);
  return Promise.all([cref.get(), cref.collection('modules').get(), stateRef(cid).get()]).then(function (r) {
    if (!r[0].exists) { C.course[cid] = null; return; }
    C.course[cid] = r[0].data();
    var mods = {};
    r[1].forEach(function (d) { mods[d.id] = d.data(); });
    C.modules[cid] = mods;
    C.state[cid] = r[2].exists ? r[2].data() : {};
  });
}
function loadAttempts(cid, force) {
  if (C.attempts[cid] && !force) return Promise.resolve(C.attempts[cid]);
  return userRef().collection('courseAttempts').where('courseId', '==', cid).get().then(function (snap) {
    C.attempts[cid] = snap.docs.map(function (d) { return { id: d.id, data: d.data() }; }).sort(function (a, b) {
      return tsMs(b.data.submittedAt || b.data.startedAt) - tsMs(a.data.submittedAt || a.data.startedAt);
    });
    return C.attempts[cid];
  });
}
function tsMs(t) { return t && t.toMillis ? t.toMillis() : (typeof t === 'number' ? t : 0); }
function loadLesson(cid, mid, lid) {
  var k = cid + '/' + mid + '/' + lid;
  if (C.lessons[k]) return Promise.resolve(C.lessons[k]);
  return db().doc('courses/' + cid + '/modules/' + mid + '/lessons/' + lid).get().then(function (d) {
    C.lessons[k] = d.exists ? d.data() : null;
    return C.lessons[k];
  });
}
function loadQuestions(cid, mid) {
  var k = cid + '/' + mid;
  if (C.questions[k]) return Promise.resolve(C.questions[k]);
  return db().collection('courses/' + cid + '/modules/' + mid + '/questions').get().then(function (snap) {
    C.questions[k] = snap.docs.map(function (d) { var q = d.data(); q.id = d.id; return q; }).sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    return C.questions[k];
  });
}
// The papers stored for a module: small docs only; the bytes are read on opening one.
function loadPapers(cid, mid) {
  var k = cid + '/' + mid;
  if (C.papers[k]) return Promise.resolve(C.papers[k]);
  return db().collection('courses/' + cid + '/modules/' + mid + '/papers').get().then(function (snap) {
    var out = {};
    snap.forEach(function (d) { out[d.id] = d.data(); });
    return (C.papers[k] = out);
  }).catch(function (e) { console.warn('papers', e); return {}; });
}
function fmtMb(n) { return (n / 1048576).toFixed(1) + ' MB'; }
function paperHref(cid, mid, rid) { return href(cid, mid, 'paper', rid); }
function revokePaper() {
  if (C.paperUrl) { URL.revokeObjectURL(C.paperUrl); C.paperUrl = null; }
  if (C.paperReader) { C.paperReader.destroy(); C.paperReader = null; }
}
function hexOf(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
function damaged() {
  var e = new Error('The stored copy of this paper is incomplete or damaged. Import the module again with the paper in its papers/ folder.');
  e.damaged = true;
  return e;
}
// The paper's chunks, put back together and checked against its SHA-256.
function paperBlob(cid, mid, rid, meta) {
  var k = cid + '/' + mid + '/' + rid, hit = C.paperBlobs[k];
  if (hit && hit.sha256 === meta.sha256) return Promise.resolve(hit.blob);
  var base = 'courses/' + cid + '/modules/' + mid + '/papers/' + rid + '/chunks/', gets = [];
  for (var i = 0; i < (Number(meta.chunks) || 0); i++) gets.push(db().doc(base + CourseImport.chunkId(meta.sha256, i)).get());
  if (!gets.length) return Promise.reject(damaged());
  return Promise.all(gets).then(function (snaps) {
    var parts = snaps.map(function (sn) { var d = sn.exists ? sn.data().data : null; return d && d.toUint8Array ? d.toUint8Array() : null; });
    if (parts.some(function (x) { return !x; })) throw damaged();
    var total = parts.reduce(function (a, x) { return a + x.length; }, 0);
    if (total !== meta.size) throw damaged();
    var all = new Uint8Array(total), at = 0;
    parts.forEach(function (x) { all.set(x, at); at += x.length; });
    return crypto.subtle.digest('SHA-256', all).then(function (h) {
      if (hexOf(h) !== meta.sha256) throw damaged();
      var blob = new Blob([all], { type: 'application/pdf' });
      C.paperBlobs[k] = { sha256: meta.sha256, blob: blob };
      return blob;
    });
  });
}

// Merge-write the learner's course state and mirror it locally.
function writeState(cid, patch, local) {
  var st = C.state[cid] = C.state[cid] || {};
  if (local) local(st);
  patch.updatedAt = FV().serverTimestamp();
  return stateRef(cid).set(patch, { merge: true });
}
function stateMap(cid, field) { var st = C.state[cid] || {}; return st[field] || {}; }

// Progress for a module from the state, counting only ids that still exist.
function moduleProgress(cid, mod) {
  var lessonsDone = stateMap(cid, 'lessonsDone'), readingsDone = stateMap(cid, 'readingsDone');
  var lessons = mod.lessons || [], core = (mod.readings || []).filter(function (r) { return r.role === 'core'; });
  return {
    lessonsDone: lessons.filter(function (l) { return lessonsDone[mod.id + '/' + l.id]; }).length,
    lessons: lessons.length,
    coreDone: core.filter(function (r) { return readingsDone[mod.id + '/' + r.id]; }).length,
    core: core.length
  };
}
// What a lesson's widget gets: whose runs to read, what the lesson gives it to
// start from (its widgetData, from the course content), what it saved before
// (courseState's builds, by module/lesson) and how to save. save() takes a
// function that gives the data, read when the save goes out.
function widgetCtx(cid, key, data) {
  var admin = isAdmin();
  return {
    uid: admin ? ADMIN_RUNS_UID : C.uid,
    testAccount: admin,
    data: data || null,
    saved: stateMap(cid, 'builds')[key] || null,
    flush: flushAll,
    save: function (make, statusEl, now) {
      var k = 'build:' + cid + '/' + key;
      saveLater(k, function () {
        var patch = { builds: {} }, d = make();
        patch.builds[key] = Object.assign({}, d, { savedAt: FV().serverTimestamp() });
        return writeState(cid, patch, function (st) {
          st.builds = st.builds || {};
          st.builds[key] = Object.assign({}, st.builds[key], d);
        });
      }, statusEl);
      if (now) C.pending[k].flush();
    }
  };
}
function moduleStatusOf(cid, mid) {
  var s = stateMap(cid, 'moduleStatus')[mid];
  return s ? (typeof s === 'string' ? s : s.status) : null;
}
function statusBadge(status) {
  return status === 'ready' ? '<span class="esl-badge esl-badge--good">Ready</span>'
    : status === 'draft' ? '<span class="esl-badge esl-badge--warn">Draft</span>'
    : '<span class="esl-badge">Planned</span>';
}
function learnerBadge(s) {
  return s === 'passed' ? '<span class="esl-badge esl-badge--good">Passed</span>'
    : s === 'skipped' ? '<span class="esl-badge esl-badge--accent">Skipped by test</span>' : '';
}

// ── router ────────────────────────────────────────────────────────
function parts() {
  return (location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean).map(function (s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  });
}
function route() {
  if (!isAdmin()) return;
  flushAll();
  revokePaper();
  var p = parts(), token = ++C.token;
  var view = !p.length ? viewList
    : p.length === 1 ? viewCourse
    : p[1] === 'equations' ? viewEquations
    : p.length === 2 ? viewModule
    : p[2] === 'test' && p[3] ? viewTest
    : p[2] === 'attempt' && p[3] ? viewAttempt
    : p[2] === 'paper' && p[3] ? viewPaper
    : p.length === 3 ? viewLesson : viewNotFound;
  main().setAttribute('aria-busy', 'true');
  main().innerHTML = loading();
  Promise.resolve().then(function () { return view(p, token); }).catch(function (e) {
    if (token === C.token) main().innerHTML = errorBox('Could not load this page.', e);
    console.error(e);
  }).then(function () {
    if (token === C.token) main().removeAttribute('aria-busy');
  });
}
// Each view paints into a fresh child, so its listeners go away with it.
function paint(token, html, after) {
  if (token !== C.token) return false;
  var host = main();
  host.innerHTML = '<div class="crs-view">' + html + '</div>';
  var el = host.firstChild;
  typeset(el);
  if (after) after(el);
  window.scrollTo(0, 0);
  var h = el.querySelector('h1');
  if (h) { h.setAttribute('tabindex', '-1'); try { h.focus({ preventScroll: true }); } catch (e) {} }
  return true;
}
function viewNotFound(p, token) {
  setTitle('Not found');
  paint(token, back('#/', 'Courses') + '<h1 class="esl-h1">Not found</h1><p class="esl-sub">Nothing lives at this address.</p>');
}

// ── course list ───────────────────────────────────────────────────
function viewList(p, token) {
  return loadCourses().then(function (list) {
    if (token !== C.token) return;
    if (list.length === 1) { location.replace(href(list[0].id)); return; }
    setTitle('');
    if (!list.length) {
      return paint(token, '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; Courses</span><h1 class="esl-h1">Courses</h1></header>' +
        '<div class="esl-card crs-empty"><p class="esl-empty">No course has been imported yet.</p><p class="esl-small">Open <a class="esl-link" href="/admin/courses/">Course import</a>, choose a course folder (for example <span class="esl-code">courses-content/running-mechanics</span>) and import it.</p></div>');
    }
    paint(token, '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; Courses</span><h1 class="esl-h1">Courses</h1></header>' +
      '<div class="crs-cards">' + list.map(function (c) {
        return '<a class="esl-card crs-card-link" href="' + href(c.id) + '"><h2 class="esl-h3">' + esc(c.data.title) + '</h2><p class="esl-small">' + esc(c.data.subtitle || '') + '</p></a>';
      }).join('') + '</div>');
  });
}

// ── course page ───────────────────────────────────────────────────
function viewCourse(p, token) {
  var cid = p[0];
  return loadCourse(cid).then(function () {
    var course = C.course[cid];
    if (!course) return paint(token, back('#/', 'Courses') + '<h1 class="esl-h1">Course not found</h1><p class="esl-sub">No course "' + esc(cid) + '" has been imported. Use <a class="esl-link" href="/admin/courses/">Course import</a>.</p>');
    setTitle(course.title);
    var mods = C.modules[cid] || {};
    var html = '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; Course</span><h1 class="esl-h1">' + esc(course.title) + '</h1>' +
      (course.subtitle ? '<p class="esl-sub">' + esc(course.subtitle) + '</p>' : '') + '</header>' +
      '<div class="crs-prose crs-lead">' + md(course.summary || '') + '</div>';

    html += '<section class="esl-sec" aria-labelledby="crs-modules-t"><div class="esl-sec-hd"><div class="esl-sec-hd-txt"><h2 class="esl-sec-title" id="crs-modules-t">Modules</h2></div></div><ol class="crs-modlist">' +
      (course.modules || []).slice().sort(function (a, b) { return a.number - b.number; }).map(function (entry) {
        var mod = mods[entry.id];
        var locked = entry.status === 'planned';
        var title = 'Module ' + esc(entry.number) + ' · ' + esc(entry.title);
        var prog = '';
        if (!locked && mod) {
          var pr = moduleProgress(cid, mod);
          prog = '<span class="crs-prog">' + pr.lessonsDone + ' / ' + pr.lessons + ' lessons' + (pr.core ? ' · ' + pr.coreDone + ' / ' + pr.core + ' core readings' : '') + '</span>' +
            '<span class="crs-bar" aria-hidden="true"><span style="width:' + (pr.lessons ? Math.round(100 * pr.lessonsDone / pr.lessons) : 0) + '%"></span></span>';
        } else if (!locked) {
          prog = '<span class="esl-small">Not imported yet</span>';
        }
        var head = locked || !mod ? '<span class="crs-modtitle">' + title + '</span>' : '<a class="crs-modtitle" href="' + href(cid, entry.id) + '">' + title + '</a>';
        return '<li class="crs-mod' + (locked ? ' crs-mod--locked' : '') + '">' +
          '<div class="crs-mod-main">' + head + ' ' + (locked ? '<span class="esl-badge">Planned</span>' : statusBadge(entry.status)) + ' ' + learnerBadge(moduleStatusOf(cid, entry.id)) +
            '<p class="crs-done-when"><span class="crs-label">Done when</span> ' + esc(entry.doneWhen) + '</p></div>' +
          '<div class="crs-mod-side">' + prog + '</div></li>';
      }).join('') + '</ol></section>';

    var nEq = sheetCount(cid);
    if (nEq) {
      html += '<section class="esl-sec" aria-labelledby="crs-eqs-t"><div class="esl-sec-hd"><div class="esl-sec-hd-txt"><h2 class="esl-sec-title" id="crs-eqs-t">Equation sheet</h2></div></div>' +
        '<a class="esl-card crs-card-link crs-eq-entry" href="' + href(cid, 'equations') + '"><span class="crs-eq-entry-t">' + (nEq === 1 ? 'An equation from the lessons, with a calculator' : nEq + ' equations from the lessons, each with a calculator') + '</span>' +
        '<span class="esl-small">Use your own numbers or pick what to solve for, and see every step from the formula to the answer. Open the sheet &rarr;</span></a></section>';
    }

    if ((course.guardRails || []).length) {
      html += '<section class="esl-sec" aria-labelledby="crs-how-t"><div class="esl-sec-hd"><div class="esl-sec-hd-txt"><h2 class="esl-sec-title" id="crs-how-t">How the course works</h2></div></div>';
      html += '<div class="crs-tiles">' + course.guardRails.map(function (g) {
        return '<div class="esl-tile"><h3 class="esl-h3 crs-card-title">' + esc(g.title) + '</h3><p class="esl-small">' + md(g.text, true) + '</p></div>';
      }).join('') + '</div>';
      html += '</section>';
    }

    html += '<section class="esl-sec" aria-labelledby="crs-lot-t"><div class="esl-sec-hd"><div class="esl-sec-hd-txt"><h2 class="esl-sec-title" id="crs-lot-t">Parking lot</h2>' +
      '<p class="esl-sec-sub">Side questions that would pull you off the module. Park them here and keep going.</p></div></div>' +
      '<div class="esl-card"><ul class="crs-lot" id="crs-lot"></ul>' +
      '<form class="crs-lot-form" id="crs-lot-form"><label class="esl-sr-only" for="crs-lot-text">New parking-lot question</label>' +
      '<input class="esl-input crs-lot-text" id="crs-lot-text" maxlength="500" placeholder="A side question to come back to" autocomplete="off">' +
      '<label class="esl-sr-only" for="crs-lot-mod">Module</label><select class="esl-input crs-lot-mod" id="crs-lot-mod"><option value="">No module</option>' +
      (course.modules || []).map(function (m) { return '<option value="' + esc(m.id) + '">Module ' + esc(m.number) + '</option>'; }).join('') +
      '</select><button class="esl-btn" type="submit">Add</button></form></div></section>';

    paint(token, html, function () { wireParkingLot(cid); });
  });
}

function wireParkingLot(cid) {
  var list = document.getElementById('crs-lot');
  var course = C.course[cid];
  function numberOf(mid) { var m = (course.modules || []).filter(function (x) { return x.id === mid; })[0]; return m ? 'Module ' + m.number : ''; }
  function items() { return ((C.state[cid] || {}).parkingLot || []).slice(); }
  function draw() {
    var all = items();
    if (!all.length) { list.innerHTML = '<li class="esl-small crs-lot-empty">Nothing parked.</li>'; return; }
    all.sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0) || (a.createdAt || 0) - (b.createdAt || 0); });
    list.innerHTML = all.map(function (it) {
      var id = 'crs-lot-' + esc(it.id);
      return '<li class="crs-lot-item' + (it.done ? ' is-done' : '') + '"><input type="checkbox" id="' + id + '" data-lot-done="' + esc(it.id) + '"' + (it.done ? ' checked' : '') + '>' +
        '<label for="' + id + '">' + esc(it.text) + '</label>' + (it.moduleId ? '<span class="esl-badge">' + esc(numberOf(it.moduleId)) + '</span>' : '') +
        '<span class="esl-small crs-lot-when">' + esc(fmtDate(it.createdAt)) + '</span>' +
        '<button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-lot-del="' + esc(it.id) + '" aria-label="Remove: ' + esc(it.text) + '">Remove</button></li>';
    }).join('');
  }
  function save(next, msg) {
    var prev = items();
    C.state[cid].parkingLot = next;
    draw();
    return writeState(cid, { parkingLot: next }).then(function () { if (msg) esLabs.toast(msg); }).catch(function (e) {
      C.state[cid].parkingLot = prev; draw();
      esLabs.toast('Could not save the parking lot: ' + (e && e.message), { err: true });
    });
  }
  draw();
  document.getElementById('crs-lot-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = document.getElementById('crs-lot-text'), text = input.value.trim();
    if (!text) { input.focus(); return; }
    var item = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: text, moduleId: document.getElementById('crs-lot-mod').value || null, createdAt: Date.now(), done: false };
    input.value = '';
    save(items().concat([item]), 'Parked.');
  });
  list.addEventListener('change', function (e) {
    var id = e.target.getAttribute('data-lot-done');
    if (!id) return;
    save(items().map(function (it) { return it.id === id ? Object.assign({}, it, { done: e.target.checked }) : it; }));
  });
  list.addEventListener('click', function (e) {
    var b = e.target.closest('[data-lot-del]');
    if (!b) return;
    var id = b.getAttribute('data-lot-del');
    save(items().filter(function (it) { return it.id !== id; }), 'Removed.');
  });
}

// ── module page ───────────────────────────────────────────────────
function courseEntry(cid, mid) {
  var c = C.course[cid];
  return c ? (c.modules || []).filter(function (m) { return m.id === mid; })[0] || null : null;
}
function lockedHtml(cid, entry, why) {
  return back(href(cid), C.course[cid].title) +
    '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; Module ' + esc(entry.number) + '</span><h1 class="esl-h1">' + esc(entry.title) + '</h1></header>' +
    '<div class="esl-callout" role="note"><p class="esl-callout-title">Done when</p>' + esc(entry.doneWhen) + '</div>' +
    '<p class="esl-empty crs-locked">' + why + '</p>';
}
function moduleGuard(cid, mid, token) {
  var course = C.course[cid];
  if (!course) { paint(token, back('#/', 'Courses') + '<h1 class="esl-h1">Course not found</h1>'); return null; }
  var entry = courseEntry(cid, mid);
  var mod = (C.modules[cid] || {})[mid];
  if (!entry) { paint(token, back(href(cid), course.title) + '<h1 class="esl-h1">Module not found</h1>'); return null; }
  if (entry.status === 'planned') { setTitle(entry.title); paint(token, lockedHtml(cid, entry, 'This module is planned. Its content is not written yet.')); return null; }
  if (!mod) { setTitle(entry.title); paint(token, lockedHtml(cid, entry, 'This module is not imported yet. Use <a class="esl-link" href="/admin/courses/">Course import</a>.')); return null; }
  return { course: course, entry: entry, mod: mod };
}

function viewModule(p, token) {
  var cid = p[0], mid = p[1];
  return Promise.all([loadCourse(cid), loadAttempts(cid), loadPapers(cid, mid)]).then(function (r) {
    var g = moduleGuard(cid, mid, token);
    if (!g) return;
    var mod = g.mod, course = g.course, papers = r[2];
    setTitle('Module ' + mod.number + ': ' + mod.title);
    var lessonsDone = stateMap(cid, 'lessonsDone'), readingsDone = stateMap(cid, 'readingsDone');
    var sources = {};
    (mod.sources || []).forEach(function (s) { sources[s.id] = s; });
    var pr = moduleProgress(cid, mod);

    var html = back(href(cid), course.title) +
      '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; Module ' + esc(mod.number) + '</span>' +
      '<h1 class="esl-h1">' + esc(mod.title) + '</h1>' +
      '<p class="crs-badges">' + statusBadge(g.entry.status) + ' ' + learnerBadge(moduleStatusOf(cid, mid)) + ' <span class="esl-small">' + pr.lessonsDone + ' / ' + pr.lessons + ' lessons done</span>' +
      ' <span class="esl-small">· content ' + esc(mod.contentVersion) + '</span></p></header>' +
      '<div class="crs-prose crs-lead">' + md(mod.summary) + '</div>' +
      '<div class="esl-callout" role="note"><p class="esl-callout-title">Done when</p>' + md(mod.doneWhen, true) + '</div>' +
      (mod.authorNote ? '<p class="esl-small crs-author">' + md(mod.authorNote, true) + '</p>' : '');

    // Tests near the top: the skip test is the first thing to try.
    html += testsSection(cid, mod);

    html += section('crs-lessons-t', 'Lessons', '', '<ol class="crs-lessons">' + (mod.lessons || []).map(function (l, i) {
      var key = mid + '/' + l.id, done = !!lessonsDone[key], id = 'crs-ld-' + esc(l.id);
      return '<li class="crs-lesson' + (done ? ' is-done' : '') + '"><input type="checkbox" id="' + id + '" data-lesson-done="' + esc(l.id) + '"' + (done ? ' checked' : '') + ' aria-label="Done: ' + esc(l.title) + '">' +
        '<a class="crs-lesson-title" href="' + href(cid, mid, l.id) + '"><span class="crs-num">' + (i + 1) + '</span>' + esc(l.title) + '</a>' +
        '<span class="esl-small">' + (l.widget || (l.blocks || []).some(function (b) { return b && b.tool; }) ? 'tool' : '') + '</span></li>';
    }).join('') + '</ol>' + sheetLink(cid, mid, null, (Array.isArray(mod.equations) ? mod.equations : []).length, 'module'));

    var core = (mod.readings || []).filter(function (r) { return r.role === 'core'; }), ext = (mod.readings || []).filter(function (r) { return r.role !== 'core'; });
    var readingHtml = function (r) {
      var key = mid + '/' + r.id, done = !!readingsDone[key], id = 'crs-rd-' + esc(r.id), src = sources[r.id] || {};
      var links = [];
      if (r.doi) links.push(extLink(CourseMath.doiUrl(r.doi), 'doi.org/' + r.doi));
      if (r.freeUrl) links.push(extLink(r.freeUrl, 'Free copy'));
      var paper = papers[r.id];
      // The tick's own name says what it does; the visible label stays the plain citation.
      return '<li class="crs-reading' + (done ? ' is-done' : '') + '"><div class="crs-reading-hd"><input type="checkbox" id="' + id + '" data-reading-done="' + esc(r.id) + '"' + (done ? ' checked' : '') +
        ' aria-label="' + esc('I have read ' + r.citation) + '">' +
        '<label for="' + id + '" class="crs-citation">' + esc(r.citation) + '</label></div>' +
        '<div class="crs-reading-body"><p class="crs-readfor">' + md(r.readFor, true) + '</p><p class="crs-reading-meta">' +
        (paper ? '<a class="esl-btn esl-btn--sm esl-btn--outline crs-paper-open" href="' + paperHref(cid, mid, r.id) + '">Open paper</a> <span class="esl-small">PDF, ' + esc(fmtMb(paper.size)) + '</span> ' : '') +
        (r.access === 'free' ? '<span class="esl-badge esl-badge--good">Free</span>' : '<span class="esl-badge">Paywalled</span>') +
        (src.howRead === 'not-read' ? ' <span class="esl-badge esl-badge--warn">Assigned; not summarized in the lessons</span>' : '') + ' ' + links.join(' · ') + '</p>' +
        (r.paperTemplate && (course.paperTemplate || []).length ? '<details class="crs-notes" data-notes="' + esc(r.id) + '"><summary>Paper notes</summary><div class="crs-notes-body">' + loading('Loading notes…') + '</div></details>' : '') +
        '</div></li>';
    };
    html += section('crs-readings-t', 'Readings', 'Read core papers in order; extensions are optional. Tick a paper when you have read it.',
      (core.length ? '<h3 class="esl-h3 crs-subhead">Core</h3><ol class="crs-readings">' + core.map(readingHtml).join('') + '</ol>' : '') +
      (ext.length ? '<h3 class="esl-h3 crs-subhead">Extension</h3><ol class="crs-readings">' + ext.map(readingHtml).join('') + '</ol>' : '') +
      (!core.length && !ext.length ? '<p class="esl-empty">No readings.</p>' : ''));

    if ((mod.media || []).length) {
      html += section('crs-media-t', 'Lectures, podcasts and books', 'Links open the source in a new tab.', '<ul class="crs-media">' + mod.media.map(function (m) {
        return '<li><span class="esl-badge">' + esc(m.kind) + '</span> ' + extLink(m.url, m.title) + '<p class="esl-small">' + md(m.use, true) + '</p></li>';
      }).join('') + '</ul>');
    }

    if (mod.build) {
      var bl = mod.build.lessonId ? (mod.lessons || []).filter(function (l) { return l.id === mod.build.lessonId; })[0] : null;
      html += section('crs-build-t', 'Build: ' + mod.build.title, '', '<div class="esl-card"><div class="crs-prose">' + md(mod.build.task) + '</div>' +
        (bl ? '<p><a class="esl-btn esl-btn--outline esl-btn--sm" href="' + href(cid, mid, bl.id) + '">Open the build lesson' + (mod.build.widget && CourseWidgets.known(mod.build.widget) ? ' (with its calculator)' : '') + ' &rarr;</a></p>' : '') + '</div>');
    }

    if (mod.memoPrompt) {
      var memo = (stateMap(cid, 'memos')[mid] || {});
      html += section('crs-memo-t', 'Memo', '', '<div class="esl-card"><div class="crs-prose">' + md(mod.memoPrompt) + '</div>' +
        '<label class="esl-sr-only" for="crs-memo">Memo for this module</label><textarea class="esl-textarea crs-memo" id="crs-memo" rows="9">' + esc(memo.text || '') + '</textarea>' +
        '<p class="crs-save-row"><span class="esl-small" id="crs-memo-words"></span><span class="esl-small" id="crs-memo-status" aria-live="polite">' + (memo.updatedAt ? 'Saved ' + esc(fmtDate(memo.updatedAt)) : '') + '</span></p></div>');
    }

    if ((mod.sources || []).length) {
      html += section('crs-sources-t', 'Sources', 'How each source behind this module was read.', '<div class="esl-table-wrap"><table class="esl-table crs-sources"><thead><tr><th scope="col">Source</th><th scope="col">DOI</th><th scope="col">How read</th><th scope="col">Copy read</th><th scope="col" class="num">Pages</th><th scope="col">Read on</th></tr></thead><tbody>' +
        mod.sources.map(function (s) {
          var reading = (mod.readings || []).filter(function (r) { return r.id === s.id; })[0];
          var cite = s.citation || (reading && reading.citation) || s.id;
          return '<tr><td>' + esc(cite) + (s.note ? '<div class="esl-small">' + md(s.note, true) + '</div>' : '') + '</td><td>' + (s.doi ? extLink(CourseMath.doiUrl(s.doi), s.doi) : '') + '</td><td>' + esc(HOW_READ[s.howRead] || s.howRead) +
            '</td><td>' + esc(s.version || '') + '</td><td class="num">' + esc(s.pages == null ? '' : s.pages) + '</td><td>' + esc(s.readOn || '') + '</td></tr>';
        }).join('') + '</tbody></table></div>');
    }

    paint(token, html, function (el) { wireModule(el, cid, mod); });
  });
}
var HOW_READ = { 'pdf-full': 'PDF, in full', fulltext: 'Full text', abstract: 'Abstract only', 'not-read': 'Not read' };
function section(id, title, sub, body) {
  return '<section class="esl-sec" aria-labelledby="' + id + '"><div class="esl-sec-hd"><div class="esl-sec-hd-txt"><h2 class="esl-sec-title" id="' + id + '">' + esc(title) + '</h2>' +
    (sub ? '<p class="esl-sec-sub">' + esc(sub) + '</p>' : '') + '</div></div>' + body + '</section>';
}

function attemptResult(a) {
  if (a.status === 'marking') return '<span class="esl-badge esl-badge--warn">Marking unfinished</span>';
  return a.passed ? '<span class="esl-badge esl-badge--good">Passed</span>' : '<span class="esl-badge esl-badge--bad">Not passed</span>';
}
// How many of a test's attempts are used, in words: on its card and under a finished attempt.
function attemptsText(count) {
  if (!count.left) return 'All ' + CourseGrade.MAX_ATTEMPTS + ' attempts used';
  return count.used ? count.used + ' of ' + CourseGrade.MAX_ATTEMPTS + ' attempts used' : 'Up to ' + CourseGrade.MAX_ATTEMPTS + ' attempts';
}
function testsSection(cid, mod) {
  var tests = mod.tests || [];
  if (!tests.length) return '';
  var attempts = (C.attempts[cid] || []).filter(function (a) { return a.data.moduleId === mod.id; });
  var titles = {};
  tests.forEach(function (t) { titles[t.id] = t.title; });
  var body = '<div class="crs-tests">' + tests.map(function (t) {
    var mine = attempts.filter(function (a) { return a.data.testId === t.id; });
    var best = mine.some(function (a) { return a.data.passed; }), count = CourseGrade.attemptCount(attempts, mod.id, t.id);
    return '<div class="esl-card crs-test-card"><h3 class="esl-h3 crs-card-title">' + esc(t.title) + (t.closedBook ? ' <span class="esl-badge">Closed book</span>' : '') + (best ? ' <span class="esl-badge esl-badge--good">Passed</span>' : '') + '</h3>' +
      '<div class="esl-small crs-prose">' + md(t.intro) + '</div><p class="esl-small"><span class="crs-label">Pass</span> ' + esc(t.passText) + '</p>' +
      (count.left ? '<a class="esl-btn esl-btn--sm" href="' + href(cid, mod.id, 'test', t.id) + '">' + (count.used ? 'Take it again' : 'Start') + '</a> ' : '') +
      '<span class="esl-small">' + attemptsText(count) + '</span></div>';
  }).join('') + '</div>';
  if (attempts.length) {
    body += '<div class="esl-table-wrap crs-attempts"><table class="esl-table"><thead><tr><th scope="col">Submitted</th><th scope="col">Test</th><th scope="col" class="num">Score</th><th scope="col">Result</th><th scope="col"><span class="esl-sr-only">Open</span></th></tr></thead><tbody>' +
      attempts.map(function (a) {
        var d = a.data;
        return '<tr><td>' + esc(fmtDate(d.submittedAt || d.startedAt)) + '</td><td>' + esc(titles[d.testId] || d.testTitle || d.testId) + '</td>' +
          '<td class="num">' + (d.status === 'marking' ? '—' : esc(d.score) + ' / ' + esc(d.total)) + '</td><td>' + attemptResult(d) + '</td>' +
          '<td><a class="esl-link" href="' + href(cid, mod.id, 'attempt', a.id) + '">' + (d.status === 'marking' ? 'Finish marking' : 'Review') + '</a></td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  return section('crs-tests-t', 'Tests', 'You can take each test up to ' + CourseGrade.MAX_ATTEMPTS + ' times. Solutions show only after you submit.', body);
}

function wireModule(el, cid, mod) {
  var mid = mod.id;
  el.addEventListener('change', function (e) {
    var t = e.target, lid = t.getAttribute('data-lesson-done'), rid = t.getAttribute('data-reading-done');
    if (!lid && !rid) return;
    var field = lid ? 'lessonsDone' : 'readingsDone', key = mid + '/' + (lid || rid), on = t.checked;
    var patch = {}; patch[field] = {}; patch[field][key] = on ? FV().serverTimestamp() : FV().delete();
    var row = t.closest('li');
    if (row) row.classList.toggle('is-done', on);
    writeState(cid, patch, function (st) { st[field] = st[field] || {}; if (on) st[field][key] = Date.now(); else delete st[field][key]; })
      .catch(function (err) {
        t.checked = !on; if (row) row.classList.toggle('is-done', !on);
        esLabs.toast('Could not save: ' + (err && err.message), { err: true });
      });
  });
  // Memo
  var memo = document.getElementById('crs-memo');
  if (memo) {
    var words = document.getElementById('crs-memo-words'), status = document.getElementById('crs-memo-status');
    var count = function () { var n = (memo.value.trim().match(/\S+/g) || []).length; words.textContent = plural(n, 'word') + ' (aim for about 200)'; };
    count();
    var saveMemo = function () {
      var text = memo.value, patch = { memos: {} };
      patch.memos[mid] = { text: text, updatedAt: FV().serverTimestamp() };
      return writeState(cid, patch, function (st) { st.memos = st.memos || {}; st.memos[mid] = { text: text, updatedAt: Date.now() }; });
    };
    memo.addEventListener('input', function () { count(); saveLater('memo:' + cid + ':' + mid, saveMemo, status); });
    memo.addEventListener('blur', function () { var p = C.pending['memo:' + cid + ':' + mid]; if (p) p.flush(); });
  }
  // Paper notes: loaded when opened.
  el.querySelectorAll('details[data-notes]').forEach(function (det) {
    det.addEventListener('toggle', function () { if (det.open && !det._loaded) { det._loaded = true; loadNotes(det, cid, mid, det.getAttribute('data-notes')); } });
  });
}

function notesRef(cid, mid, rid) { return userRef().collection('coursePaperNotes').doc(cid + '__' + mid + '__' + rid); }
function loadNotes(det, cid, mid, rid) {
  var body = det.querySelector('.crs-notes-body');
  var template = C.course[cid].paperTemplate || [];
  notesRef(cid, mid, rid).get().then(function (snap) {
    var data = snap.exists ? snap.data() : {}, fields = data.fields || {};
    var base = 'crs-pn-' + esc(rid);
    body.innerHTML = template.map(function (f) {
      return '<div class="esl-field"><label class="esl-label" for="' + base + '-' + esc(f.id) + '">' + esc(f.label) + '</label>' +
        '<textarea class="esl-textarea" rows="3" id="' + base + '-' + esc(f.id) + '" data-field="' + esc(f.id) + '">' + esc(fields[f.id] || '') + '</textarea></div>';
    }).join('') + '<p class="esl-small crs-save-row"><span></span><span id="' + base + '-st" aria-live="polite">' + (data.updatedAt ? 'Saved ' + esc(fmtDate(data.updatedAt)) : 'Notes save as you type.') + '</span></p>';
    var status = document.getElementById(base + '-st'), key = 'notes:' + cid + ':' + mid + ':' + rid;
    var changed = {};
    var save = function () {
      var fieldsNow = changed;
      changed = {};
      return notesRef(cid, mid, rid).set({ courseId: cid, moduleId: mid, readingId: rid, fields: fieldsNow, updatedAt: FV().serverTimestamp() }, { merge: true })
        .catch(function (e) {
          Object.keys(fieldsNow).forEach(function (k) { if (!(k in changed)) changed[k] = fieldsNow[k]; });
          throw e;
        });
    };
    body.addEventListener('input', function (e) {
      var f = e.target.getAttribute('data-field');
      if (!f) return;
      changed[f] = e.target.value;
      saveLater(key, save, status);
    });
    body.addEventListener('focusout', function () { var p = C.pending[key]; if (p) p.flush(); });
  }).catch(function (e) { body.innerHTML = errorBox('Could not load the notes.', e); });
}

// ── paper ─────────────────────────────────────────────────────────
// The admin's own copy of a reading, from courses/.../papers (docs/courses.md,
// "Papers"). A free paper is shown from an object URL made here; a paywalled
// one only as drawn pages (paper-reader.js). No link to a file exists outside
// this signed-in page.
function viewPaper(p, token) {
  var cid = p[0], mid = p[1], rid = p[3];
  return Promise.all([loadCourse(cid), loadPapers(cid, mid)]).then(function (r) {
    var g = moduleGuard(cid, mid, token);
    if (!g) return;
    var mod = g.mod, papers = r[1];
    var reading = (mod.readings || []).filter(function (x) { return x.id === rid; })[0];
    var backHtml = back(href(cid, mid), 'Module ' + mod.number + ': ' + mod.title);
    if (!reading) { setTitle('Reading not found'); return paint(token, backHtml + '<h1 class="esl-h1">Reading not found</h1>'); }
    var meta = papers[rid];
    var links = [];
    if (reading.doi) links.push(extLink(CourseMath.doiUrl(reading.doi), 'doi.org/' + reading.doi));
    if (reading.freeUrl) links.push(extLink(reading.freeUrl, 'Free copy'));
    setTitle(reading.citation.split('. ')[1] || reading.citation);  // the paper's title, after the authors
    var head = backHtml + '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; Module ' + esc(mod.number) + ' · ' + (reading.role === 'core' ? 'Core reading' : 'Extension reading') + '</span>' +
      '<h1 class="esl-h1 crs-paper-title">' + esc(reading.citation) + '</h1></header>';
    if (!meta) {
      return paint(token, head + '<p class="esl-empty">No copy of this paper is stored. Put it in the module\'s papers/ folder as <span class="esl-code">' + esc(rid) + '.pdf</span> and import the module.</p>' +
        (links.length ? '<p class="crs-reading-meta">' + links.join(' · ') + '</p>' : ''));
    }
    // A paywalled paper is shown view-only (paper-reader.js): no file, link or
    // browser PDF toolbar is offered. A free one gets the browser's own viewer.
    var viewOnly = reading.access !== 'free';
    paint(token, head +
      '<div class="crs-paper-bar">' +
        (viewOnly ? '<span class="esl-badge">View only</span>'
          : '<span class="crs-paper-acts" id="crs-paper-acts" hidden>' +
            '<a class="esl-btn esl-btn--sm esl-btn--outline" id="crs-paper-tab" target="_blank" rel="noopener">Open in a new tab</a>' +
            '<a class="esl-btn esl-btn--sm esl-btn--ghost" id="crs-paper-dl" download="' + esc(meta.fileName || rid + '.pdf') + '">Download</a></span>' +
            '<span class="esl-small">PDF, ' + esc(fmtMb(meta.size)) + '</span>') +
        (links.length ? '<span class="esl-small">' + links.join(' · ') + '</span>' : '') + '</div>' +
      '<div class="crs-paper' + (viewOnly ? ' crs-paper--view' : '') + '" id="crs-paper">' + loading('Loading the paper…') + '</div>' +
      '<p class="esl-small crs-paper-note">' + (viewOnly
        ? 'A paywalled paper is shown here for reading only: it is not offered for download, opening elsewhere or printing.'
        : 'Your own copy, stored for the admin account only. If it does not show here (some phone browsers do not show PDFs in a page), open it in a new tab.') + '</p>',
      function (el) {
        var host = el.querySelector('#crs-paper');
        var fail = function (e) {
          if (token !== C.token) return;
          console.error(e);
          host.innerHTML = e && e.damaged ? errorBox(e.message) : errorBox('Could not load the paper.', e);
        };
        if (viewOnly) {
          paperBlob(cid, mid, rid, meta).then(function (blob) { return blob.arrayBuffer(); }).then(function (buf) {
            if (token !== C.token) return;
            // PDF.js takes the bytes over (they move to its worker), so it gets its own copy.
            return CoursePaperReader.mount(host, new Uint8Array(buf), { label: reading.citation.split('. ')[1] || 'Paper' }).then(function (reader) {
              if (token !== C.token) { reader.destroy(); return; }
              C.paperReader = reader;
            });
          }).catch(fail);
          return;
        }
        paperBlob(cid, mid, rid, meta).then(function (blob) {
          if (token !== C.token) return;
          revokePaper();
          var url = C.paperUrl = URL.createObjectURL(blob);
          host.innerHTML = '<iframe class="crs-paper-frame" title="' + esc('Paper: ' + reading.citation) + '"></iframe>';
          host.firstChild.src = url;
          el.querySelector('#crs-paper-tab').href = url;
          el.querySelector('#crs-paper-dl').href = url;
          el.querySelector('#crs-paper-acts').hidden = false;
        }).catch(fail);
      });
  });
}

// ── lesson ────────────────────────────────────────────────────────
function viewLesson(p, token) {
  var cid = p[0], mid = p[1], lid = p[2];
  return loadCourse(cid).then(function () {
    var g = moduleGuard(cid, mid, token);
    if (!g) return;
    var mod = g.mod, list = mod.lessons || [];
    var idx = -1;
    list.forEach(function (l, i) { if (l.id === lid) idx = i; });
    if (idx === -1) return paint(token, back(href(cid, mid), 'Module ' + mod.number) + '<h1 class="esl-h1">Lesson not found</h1>');
    var entry = list[idx];
    return Promise.all([loadLesson(cid, mid, lid), loadPapers(cid, mid)]).then(function (r) {
      var lesson = r[0], papers = r[1];
      if (token !== C.token) return;
      setTitle(entry.title);
      if (!lesson) return paint(token, back(href(cid, mid), 'Module ' + mod.number) + '<h1 class="esl-h1">' + esc(entry.title) + '</h1><p class="esl-empty">This lesson\'s text is missing. Import the module again.</p>');
      var key = mid + '/' + lid, done = !!stateMap(cid, 'lessonsDone')[key];
      var sources = {};
      (mod.sources || []).forEach(function (s) { sources[s.id] = s; });
      (mod.readings || []).forEach(function (r) { if (sources[r.id] && !sources[r.id].citation) sources[r.id] = Object.assign({ citation: r.citation }, sources[r.id]); });
      var prev = list[idx - 1], next = list[idx + 1];
      var widget = lesson.widget || entry.widget;
      var html = back(href(cid, mid), 'Module ' + mod.number + ': ' + mod.title) +
        '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; Lesson ' + (idx + 1) + ' of ' + list.length + '</span>' +
        '<h1 class="esl-h1">' + esc(lesson.title || entry.title) + '</h1></header>' +
        '<article class="crs-prose crs-body">' + md(lesson.bodyMd || '') + '</article>' +
        (widget ? '<div class="crs-widget-host" id="crs-widget-host"></div>' : '') +
        sheetLink(cid, mid, lid, lessonEquations(mod, lid).length, 'lesson') +
        ((lesson.sources || []).length ? '<section class="crs-lesson-sources" aria-labelledby="crs-ls-t"><h2 class="esl-h3" id="crs-ls-t">Sources for this lesson</h2><ul class="crs-list">' +
          lesson.sources.map(function (sid) {
            var s = sources[sid];
            return '<li>' + (s ? esc(s.citation || sid) + (s.doi ? ' ' + extLink(CourseMath.doiUrl(s.doi), 'doi.org/' + s.doi) : '') : esc(sid)) +
              (papers[sid] ? ' · <a class="esl-link" href="' + paperHref(cid, mid, sid) + '">Open paper</a>' : '') + '</li>';
          }).join('') + '</ul></section>' : '') +
        '<div class="crs-lesson-foot"><button type="button" class="esl-btn' + (done ? ' esl-btn--outline' : '') + '" id="crs-mark" aria-pressed="' + (done ? 'true' : 'false') + '">' + (done ? '&#10003; Completed' : 'Mark complete') + '</button>' +
        '<nav class="crs-pager" aria-label="Lessons">' +
          (prev ? '<a class="esl-btn esl-btn--ghost esl-btn--sm" href="' + href(cid, mid, prev.id) + '">&larr; ' + esc(prev.title) + '</a>' : '') +
          (next ? '<a class="esl-btn esl-btn--outline esl-btn--sm" href="' + href(cid, mid, next.id) + '">' + esc(next.title) + ' &rarr;</a>' : '<a class="esl-btn esl-btn--outline esl-btn--sm" href="' + href(cid, mid) + '">Back to the module &rarr;</a>') +
        '</nav></div>';
      paint(token, html, function () {
        placeBlocks(cid, key, lesson.blocks || entry.blocks);
        if (widget) CourseWidgets.render(widget, document.getElementById('crs-widget-host'), widgetCtx(cid, key, lesson.widgetData));
        var btn = document.getElementById('crs-mark');
        btn.addEventListener('click', function () {
          var on = btn.getAttribute('aria-pressed') !== 'true';
          var patch = { lessonsDone: {} };
          patch.lessonsDone[key] = on ? FV().serverTimestamp() : FV().delete();
          btn.disabled = true;
          writeState(cid, patch, function (st) { st.lessonsDone = st.lessonsDone || {}; if (on) st.lessonsDone[key] = Date.now(); else delete st.lessonsDone[key]; }).then(function () {
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            btn.classList.toggle('esl-btn--outline', on);
            btn.innerHTML = on ? '&#10003; Completed' : 'Mark complete';
            esLabs.toast(on ? 'Lesson marked complete.' : 'Marked not complete.');
          }).catch(function (e) { esLabs.toast('Could not save: ' + (e && e.message), { err: true }); })
            .then(function () { btn.disabled = false; });
        });
      });
    });
  });
}

// ── a lesson's blocks: a tool or a box to write in, in the lesson ──
// module.json can place blocks in a lesson (docs/courses.md, "Lesson
// blocks"): each goes just before the "## " heading it names, or after the
// lesson's text. A tool is a widget with its own saved state,
// builds["{module}/{lesson}/{block}"]; a box to write in saves as you type,
// to writing["{module}/{lesson}/{block}"].
// A block sits between the lesson's text before its heading and the text
// from it on (the article is split there), so a tool isn't styled as text.
function placeBlocks(cid, key, blocks) {
  var first = document.querySelector('.crs-body');
  if (!first || !Array.isArray(blocks)) return;
  var parent = first.parentNode;
  function norm(t) { return String(t || '').replace(/\s+/g, ' ').trim(); }
  function articles() { return Array.prototype.slice.call(parent.querySelectorAll(':scope > .crs-body')); }
  blocks.forEach(function (b) {
    if (!b || typeof b.id !== 'string') return;
    var host = document.createElement('div');
    host.className = 'crs-block';
    var all = articles(), at = null;
    if (b.before) all.some(function (art) {
      at = Array.prototype.slice.call(art.children).filter(function (h) { return h.tagName === 'H2' && norm(h.textContent) === norm(b.before); })[0] || null;
      return !!at;
    });
    if (at) {
      var art = at.parentNode, rest = document.createElement('article');
      rest.className = art.className;
      while (at.parentNode === art && art.lastChild) {
        var n = art.lastChild;
        rest.insertBefore(n, rest.firstChild);
        if (n === at) break;
      }
      parent.insertBefore(host, art.nextSibling);
      parent.insertBefore(rest, host.nextSibling);
    } else {
      var last = all[all.length - 1];
      parent.insertBefore(host, last.nextSibling);
    }
    var bkey = key + '/' + b.id;
    if (typeof b.tool === 'string') CourseWidgets.render(b.tool, host, widgetCtx(cid, bkey, null));
    else if (typeof b.write === 'string') writeBox(cid, bkey, b, host);
  });
}
function writeBox(cid, bkey, b, host) {
  var id = 'crs-w-' + bkey.replace(/[^a-z0-9]+/gi, '-'), saved = stateMap(cid, 'writing')[bkey] || {};
  host.innerHTML = '<section class="crs-write" aria-labelledby="' + id + '-t"><h3 class="esl-h3 crs-write-h" id="' + id + '-t">' + esc(b.write) + '</h3>' +
    (b.hint ? '<div class="crs-prose crs-write-hint">' + md(b.hint) + '</div>' : '') +
    '<label class="esl-sr-only" for="' + id + '">' + esc(b.write) + '</label><textarea class="esl-textarea crs-memo" id="' + id + '" rows="' + (b.words > 250 ? 12 : 7) + '">' + esc(saved.text || '') + '</textarea>' +
    '<p class="crs-save-row"><span class="esl-small" data-w="words"></span><span class="esl-small" data-w="status" aria-live="polite">' + (saved.updatedAt ? 'Saved ' + esc(fmtDate(saved.updatedAt)) : 'Saves as you type.') + '</span></p></section>';
  typeset(host);
  var ta = host.querySelector('textarea'), words = host.querySelector('[data-w="words"]'), status = host.querySelector('[data-w="status"]');
  var count = function () { var n = (ta.value.trim().match(/\S+/g) || []).length; words.textContent = plural(n, 'word') + (b.words ? ' (aim for about ' + b.words + ')' : ''); };
  count();
  var save = function () {
    var text = ta.value, patch = { writing: {} };
    patch.writing[bkey] = { text: text, updatedAt: FV().serverTimestamp() };
    return writeState(cid, patch, function (st) { st.writing = st.writing || {}; st.writing[bkey] = { text: text, updatedAt: Date.now() }; });
  };
  ta.addEventListener('input', function () { count(); saveLater('write:' + cid + ':' + bkey, save, status); });
  ta.addEventListener('blur', function () { var p = C.pending['write:' + cid + ':' + bkey]; if (p) p.flush(); });
}

// ── equation sheet ────────────────────────────────────────────────
// Every open module's equations (its equations.json, on the module doc as
// equations and equationConstants), each with a calculator: choose what to
// find, change the numbers, see each step. The arithmetic and the TeX of
// the steps are CourseFormula's (courses/lib/course-formula.js); the
// validator has already checked every expression against its examples.
function sheetModules(cid) {
  var course = C.course[cid] || {}, mods = C.modules[cid] || {};
  return (course.modules || []).slice().sort(function (a, b) { return a.number - b.number; }).filter(function (entry) {
    var mod = mods[entry.id];
    return entry.status !== 'planned' && mod && Array.isArray(mod.equations) && mod.equations.length;
  }).map(function (entry) { return { id: entry.id, mod: mods[entry.id] }; });
}
function sheetCount(cid) { return sheetModules(cid).reduce(function (n, x) { return n + x.mod.equations.length; }, 0); }
function lessonEquations(mod, lid) { return (Array.isArray(mod.equations) ? mod.equations : []).filter(function (e) { return e && e.lesson === lid; }); }
function sheetLink(cid, mid, lid, n, what) {
  if (!n) return '';
  return '<p class="esl-small crs-eq-link"><a class="esl-link" href="' + (lid ? href(cid, 'equations', mid, lid) : href(cid, 'equations', mid)) + '">Equation sheet</a>: this ' + what + '\'s ' +
    (n === 1 ? 'equation, with a calculator.' : n + ' equations, each with a calculator.') + '</p>';
}
function eqAnchor(mid, eid) { return 'crs-eq-' + mid + '-' + eid; }
function lessonAnchor(mid, lid) { return 'crs-eql-' + mid + '-' + lid; }

function viewEquations(p, token) {
  var cid = p[0], atMid = p[2] || null, atLid = p[3] || null;
  return loadCourse(cid).then(function () {
    var course = C.course[cid];
    if (!course) return paint(token, back('#/', 'Courses') + '<h1 class="esl-h1">Course not found</h1><p class="esl-sub">No course "' + esc(cid) + '" has been imported.</p>');
    setTitle('Equation sheet');
    var list = sheetModules(cid);
    var html = back(href(cid), course.title) +
      '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; ' + esc(course.title) + '</span><h1 class="esl-h1">Equation sheet</h1></header>';
    if (!list.length) {
      return paint(token, html + '<div class="esl-card crs-empty"><p class="esl-empty">No module has equations yet.</p><p class="esl-small">A module\'s equations come from equations.json in its content folder.</p></div>');
    }
    html += sheetContents(list);
    list.forEach(function (x) { html += sheetModuleHtml(cid, x.id, x.mod); });
    paint(token, html, function (el) {
      list.forEach(function (x) {
        var byId = {};
        x.mod.equations.forEach(function (e) { byId[e.id] = e; });
        el.querySelectorAll('[data-calc^="' + x.id + '/"]').forEach(function (host) {
          mountCalc(host, byId[host.getAttribute('data-calc').slice(x.id.length + 1)], x.mod.equationConstants,
            { metrics: x.mod.equationMetrics, derived: x.mod.equationDerived });
        });
      });
      el.querySelectorAll('.crs-eq-jump').forEach(function (b) {
        b.addEventListener('click', function () {
          var card = document.getElementById(b.getAttribute('data-jump'));
          if (!card) return;
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
          var h = card.querySelector('.crs-eq-title');
          if (h) { try { h.focus({ preventScroll: true }); } catch (e) {} }
        });
      });
      // paint() scrolls to the top after this; a link from a module or lesson starts there instead.
      if (atMid) setTimeout(function () {
        var t = (atLid && document.getElementById(lessonAnchor(atMid, atLid))) || document.getElementById('crs-eqm-' + atMid);
        if (t && token === C.token) t.scrollIntoView({ block: 'start' });
      }, 0);
    });
  });
}

function sheetContents(list) {
  return '<nav class="esl-card crs-eq-toc" aria-labelledby="crs-eq-toc-t"><h2 class="esl-h3 crs-card-title" id="crs-eq-toc-t">On this sheet</h2>' + list.map(function (x) {
    var mod = x.mod;
    return '<div class="crs-eq-toc-mod">' + (list.length > 1 ? '<p class="crs-label">Module ' + esc(mod.number) + '</p>' : '') + '<ol class="crs-eq-toc-list">' + (mod.lessons || []).map(function (l, i) {
      var eqs = lessonEquations(mod, l.id);
      if (!eqs.length) return '';
      return '<li><span class="crs-eq-toc-lesson">Lesson ' + (i + 1) + ' · ' + esc(l.title) + '</span><ul>' + eqs.map(function (e) {
        return '<li><button type="button" class="crs-eq-jump" data-jump="' + esc(eqAnchor(x.id, e.id)) + '">' + esc(e.title) + '</button></li>';
      }).join('') + '</ul></li>';
    }).join('') + '</ol></div>';
  }).join('') + '</nav>';
}

function sheetModuleHtml(cid, mid, mod) {
  var consts = Array.isArray(mod.equationConstants) ? mod.equationConstants : [];
  var body = consts.length ? '<p class="esl-small crs-eq-consts"><span class="crs-label">Constants</span> ' + consts.map(function (k) {
    return '<span class="crs-math">' + esc(k.tex + ' = ' + CourseFormula.texNumber(k.value)) + '</span>' + (k.unit ? ' ' + esc(k.unit) : '') + ' (' + esc(k.name) + ')';
  }).join('; ') + '</p>' : '';
  (mod.lessons || []).forEach(function (l, i) {
    var eqs = lessonEquations(mod, l.id);
    if (!eqs.length) return;
    body += '<div class="crs-eq-lesson" id="' + esc(lessonAnchor(mid, l.id)) + '"><h3 class="esl-h3 crs-subhead">Lesson ' + (i + 1) + ' · <a class="esl-link" href="' + href(cid, mid, l.id) + '">' + esc(l.title) + '</a></h3>' +
      eqs.map(function (e) { return eqCardHtml(mid, e); }).join('') + '</div>';
  });
  return section('crs-eqm-' + mid, 'Module ' + mod.number + ': ' + mod.title, '', body);
}

function eqCardHtml(mid, e) {
  var id = eqAnchor(mid, e.id);
  return '<article class="esl-card crs-eq" id="' + esc(id) + '" aria-labelledby="' + esc(id) + '-t">' +
    '<h4 class="crs-eq-title" id="' + esc(id) + '-t" tabindex="-1">' + esc(e.title) + '</h4>' +
    '<div class="crs-eq-tex"><span class="crs-math" data-display="1">' + esc(e.tex) + '</span></div>' +
    (e.text ? '<div class="crs-prose crs-eq-text">' + md(e.text) + '</div>' : '') +
    '<div class="crs-calc" data-calc="' + esc(mid + '/' + e.id) + '"></div></article>';
}

// A result as the page shows it: 4 significant figures (or the variable's dp
// decimal places), with thousands separators; tiny or huge in powers of ten.
function eqNum(x, dp) {
  if (x === 0) x = 0;
  var ax = Math.abs(x);
  if (dp == null && ax && (ax >= 1e9 || ax < 1e-4)) {
    var parts = x.toExponential(3).split('e'), mant = String(Number(parts[0])), ex = Number(parts[1]);
    return { text: mant.replace('-', '−') + ' × 10^' + ex, tex: mant + ' \\times 10^{' + ex + '}' };
  }
  var s = x.toLocaleString('en-US', dp == null ? { maximumSignificantDigits: 4 } : { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return { text: s.replace('-', '−'), tex: s.replace(/,/g, '{,}') };
}
function kx(tex) {
  return katex.renderToString('\\displaystyle ' + tex, { displayMode: false, throwOnError: false, trust: false, output: 'htmlAndMathml' });
}
function andList(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }

var calcSeq = 0;
// A symbol that is only a word (\text{cadence}) says nothing the name does not.
function calcSymbol(tex) { return /^\\text\{[^{}]*\}$/.test(tex) ? '' : ' <span class="crs-math">' + esc(tex) + '</span>'; }
function calcUnit(u) { return u ? ' <span class="esl-unit">' + esc(u) + '</span>' : ''; }
function lowerFirst(s) { return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s; }
function texText(s) { return String(s).replace(/[\\{}$&#^_%~]/g, ''); }
function mergeValues(a, b) {
  var o = Object.create(null);
  Object.keys(a).forEach(function (k) { o[k] = a[k]; });
  Object.keys(b).forEach(function (k) { o[k] = b[k]; });
  return o;
}

// eq: one equation of equations.json; constants and run ({ metrics, derived }): the
// module's equationConstants, equationMetrics and equationDerived. A variable with a
// from can give its box up for the metrics it is worked out from ("Use cadence
// instead"); the working then shows each conversion before the equation.
function mountCalc(host, eq, constants, run) {
  var compiled = eq && window.CourseFormula ? CourseFormula.compileEquation(eq) : null;
  if (!compiled) { host.innerHTML = '<p class="esl-small">This calculator could not be read. Import the module again.</p>'; return; }
  var R = CourseFormula.compileRun(run && run.metrics, run && run.derived);
  var uid = 'crs-calc-' + (++calcSeq);
  var vars = Object.create(null), order = [], values0 = Object.create(null), symbols = Object.create(null);
  (Array.isArray(constants) ? constants : []).forEach(function (k) { values0[k.id] = k.value; symbols[k.id] = k.tex; });
  Object.keys(R.metrics).forEach(function (id) { symbols[id] = R.metrics[id].tex; });
  Object.keys(R.derived).forEach(function (id) { symbols[id] = R.derived[id].def.tex; });
  (eq.vars || []).forEach(function (v) { vars[v.id] = v; order.push(v.id); symbols[v.id] = v.tex; });
  var from = Object.create(null);
  order.forEach(function (id) {
    var f = vars[id].from, r = f && typeof f.expr === 'string' ? CourseFormula.parse(f.expr) : null;
    if (!r || r.error) return;
    var needs = CourseFormula.runNeeds(r.ast, R, vars);
    if (needs.metrics.length && needs.vars.indexOf(id) === -1) from[id] = { def: f, ast: r.ast, needs: needs };
  });
  function examples() {
    var t = {};
    order.forEach(function (id) { if (typeof vars[id].example === 'number') t[id] = CourseFormula.plainNumber(vars[id].example); });
    return t;
  }
  function metricExamples() {
    var t = {};
    Object.keys(R.metrics).forEach(function (id) {
      var m = R.metrics[id];
      if (typeof m.example === 'number') t[id] = m.kind === 'pace' ? CourseFormula.paceText(m.example) : CourseFormula.plainNumber(m.example);
    });
    return t;
  }
  var noteHtml = (eq.notes || []).map(function (n) { return md(n.text, true); });
  // use: the boxes given up for metrics; conv: what their metrics last gave.
  var state = { target: compiled.forms[0].for, typed: examples(), metric: metricExamples(), use: {}, conv: {}, last: null };
  function current() { return compiled.forms.filter(function (f) { return f.for === state.target; })[0]; }
  function inputs() { return order.filter(function (id) { return id !== state.target; }); }
  // A box can give way to metrics unless it is what is found, or its from uses that.
  function canUse(id) { return !!from[id] && id !== state.target && from[id].needs.vars.indexOf(state.target) === -1; }
  function using(id) { return !!state.use[id] && canUse(id); }
  function useLabel(id) {
    var f = from[id];
    if (f.def.label) return f.def.label;
    var what = andList(f.needs.metrics.map(function (m) { return lowerFirst(R.metrics[m].name); }));
    return f.def.estimate ? 'Estimate from ' + what : 'Use ' + what + ' instead';
  }

  function varField(id) {
    var v = vars[id], iid = uid + '-' + id;
    return '<div class="esl-field"><label class="esl-label" for="' + esc(iid) + '">' + esc(v.name) + calcSymbol(v.tex) + calcUnit(v.unit) + '</label>' +
      '<input class="esl-input" id="' + esc(iid) + '" data-var="' + esc(id) + '" autocomplete="off" spellcheck="false" value="' + esc(state.typed[id] == null ? '' : state.typed[id]) + '">' +
      (canUse(id) ? '<button type="button" class="esl-link crs-calc-swap" data-use="' + esc(id) + '">' + esc(useLabel(id)) + '</button>' : '') + '</div>';
  }
  // shown: metrics already given a box in this calculator (each is asked for once).
  function fromField(id, shown) {
    var v = vars[id], f = from[id], tid = uid + '-' + id + '-from';
    return '<div class="crs-calc-from" role="group" aria-labelledby="' + esc(tid) + '" data-from="' + esc(id) + '">' +
      '<p class="crs-calc-from-t" id="' + esc(tid) + '">' + esc(v.name) + calcSymbol(v.tex) + (f.def.estimate ? ', estimated from' : ', from') + '</p>' +
      f.needs.metrics.filter(function (m) { if (shown[m]) return false; shown[m] = true; return true; }).map(function (mid) {
        var m = R.metrics[mid], iid = uid + '-m-' + mid;
        return '<div class="esl-field"><label class="esl-label" for="' + esc(iid) + '">' + esc(m.name) + calcUnit(m.unit) + '</label>' +
          '<input class="esl-input" id="' + esc(iid) + '" data-metric="' + esc(mid) + '" autocomplete="off" spellcheck="false"' + (m.kind === 'pace' ? ' placeholder="m:ss"' : '') +
          ' value="' + esc(state.metric[mid] == null ? '' : state.metric[mid]) + '"></div>';
      }).join('') +
      '<button type="button" class="esl-link crs-calc-swap" data-unuse="' + esc(id) + '">Use ' + esc(lowerFirst(v.name)) + ' instead</button></div>';
  }

  function render() {
    var shown = Object.create(null);
    host.innerHTML =
      (compiled.forms.length > 1 ? '<div class="crs-calc-find"><span class="crs-label" id="' + uid + '-fl">Find</span><div class="esl-seg" role="group" aria-labelledby="' + uid + '-fl">' +
        compiled.forms.map(function (f) {
          return '<button type="button" data-find="' + esc(f.for) + '" aria-pressed="' + (f.for === state.target ? 'true' : 'false') + '">' + esc(vars[f.for].name) + '</button>';
        }).join('') + '</div></div>' : '') +
      '<div class="crs-calc-inputs">' + inputs().map(function (id) { return using(id) ? fromField(id, shown) : varField(id); }).join('') + '</div>' +
      '<div class="crs-calc-out" id="' + uid + '-o"></div>' +
      '<p class="crs-calc-foot"><button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-reset>Reset</button>' +
      '<span class="esl-sr-only" aria-live="polite" id="' + uid + '-live"></span></p>';
    typeset(host);
    update();
  }

  function mark(field, text, x) {
    if (!field) return;
    if (text.trim() && !isFinite(x)) field.setAttribute('aria-invalid', 'true'); else field.removeAttribute('aria-invalid');
  }
  // One line of working: lhs = the expression = with the numbers in = the result.
  function workHtml(lhs, ast, vals, x, dp, unit, approx, final) {
    var sym = CourseFormula.toTex(ast, { tex: symbols }), nums = CourseFormula.toTex(ast, { tex: symbols, values: vals });
    var r = eqNum(x, dp), u = unit ? ' <span class="crs-calc-unit">' + esc(unit) + '</span>' : '';
    return '<div class="crs-calc-work"><span class="crs-calc-lhs">' + kx(lhs) + '</span><span>' + kx((approx ? '\\approx ' : '= ') + sym) + '</span>' +
      (nums !== sym ? '<span></span><span>' + kx('= ' + nums) + '</span>' : '') +
      '<span></span><span' + (final ? ' class="crs-calc-res"' : '') + '>' + kx('= ' + r.tex) + u + '</span></div>';
  }
  // The conversions of the boxes given up for metrics: a pace in seconds, each
  // derived quantity once, then the variable itself.
  function convHtml(ids, all) {
    var drawn = Object.create(null), out = [];
    ids.forEach(function (id) {
      var fx = from[id], v = vars[id];
      if (!isFinite(state.conv[id])) return;
      fx.needs.metrics.forEach(function (mid) {
        var m = R.metrics[mid], u = m.unit || '';
        if (m.kind !== 'pace' || drawn[mid]) return;
        drawn[mid] = true;
        out.push('<div class="crs-calc-work"><span class="crs-calc-lhs">' + kx(m.tex) + '</span><span>' +
          kx('= ' + CourseFormula.paceText(all[mid]).replace(':', '{:}') + (u ? '~\\text{' + texText(u) + '}' : '') + ' = ' + CourseFormula.texNumber(all[mid]) + '~\\text{' + texText(u.replace(/^min/, 's') || 's') + '}') + '</span></div>');
      });
      var single = fx.ast.t === 'name' && R.derived[fx.ast.id] ? R.derived[fx.ast.id] : null;
      if (!single) fx.needs.derived.forEach(function (d) {
        if (drawn[d]) return;
        drawn[d] = true;
        var q = R.derived[d].def;
        out.push(workHtml(q.tex, R.derived[d].ast, all, all[d], q.dp, q.unit, false, false));
      });
      out.push(workHtml(v.tex, single ? single.ast : fx.ast, all, state.conv[id], v.dp != null ? v.dp : single ? single.def.dp : null, v.unit, !!fx.def.estimate, false));
    });
    return out.length ? '<div class="crs-calc-convs">' + out.join('') + '</div>' : '';
  }

  function update() {
    var out = document.getElementById(uid + '-o'), live = document.getElementById(uid + '-live');
    if (!out) return;
    var f = current(), tv = vars[state.target], values = Object.create(null), rv = Object.create(null), bad = Object.create(null);
    Object.keys(values0).forEach(function (k) { values[k] = values0[k]; });
    inputs().forEach(function (id) {
      if (using(id)) return;
      var text = state.typed[id] == null ? '' : String(state.typed[id]), x = CourseGrade.parseNumber(text);
      mark(document.getElementById(uid + '-' + id), text, x);
      if (isFinite(x)) values[id] = x;
    });
    // The boxes given up for metrics; one whose from uses another box comes after it.
    var swapped = inputs().filter(using).sort(function (a, b) { return from[a].needs.vars.length - from[b].needs.vars.length; });
    swapped.forEach(function (id) {
      var fx = from[id];
      fx.needs.metrics.forEach(function (mid) {
        if (mid in rv || mid in bad) return;
        var m = R.metrics[mid], text = state.metric[mid] == null ? '' : String(state.metric[mid]);
        var x = m.kind === 'pace' ? CourseFormula.parsePace(text) : CourseGrade.parseNumber(text);
        mark(document.getElementById(uid + '-m-' + mid), text, x);
        if (isFinite(x)) rv[mid] = x; else bad[mid] = true;
      });
      state.conv[id] = NaN;
      if (fx.needs.metrics.some(function (m) { return bad[m]; }) || fx.needs.vars.some(function (v) { return !(v in values); })) return;
      var all = mergeValues(values, rv);
      fx.needs.derived.forEach(function (d) { if (!(d in rv)) all[d] = rv[d] = CourseFormula.evaluate(R.derived[d].ast, all); });
      var x = CourseFormula.evaluate(fx.ast, all);
      state.conv[id] = x;
      if (isFinite(x)) values[id] = x;
    });
    state.last = null;
    // What is missing: a box, or the metrics of a box given up for them.
    var need = [], noAnswer = false;
    function ask(name) { if (need.indexOf(name) === -1) need.push(name); }
    function askFor(n) {
      if (!using(n)) { ask(vars[n].name); return true; }
      var before = need.length;
      from[n].needs.metrics.forEach(function (m) { if (bad[m]) ask(R.metrics[m].name + (R.metrics[m].kind === 'pace' ? ' (minutes:seconds, like 6:42)' : '')); });
      from[n].needs.vars.forEach(function (v) { if (!(v in values)) askFor(v); });
      return need.length > before;
    }
    CourseFormula.names(f.ast).forEach(function (n) { if (vars[n] && !(n in values) && !askFor(n)) noAnswer = true; });
    if (need.length) {
      out.innerHTML = '<p class="esl-small crs-calc-msg">Enter a number for ' + esc(andList(need)) + '.</p>';
      live.textContent = '';
      return;
    }
    var result = noAnswer ? NaN : CourseFormula.evaluate(f.ast, values);
    if (!isFinite(result)) {
      out.innerHTML = '<p class="esl-small crs-calc-msg">No answer for these numbers: look for a division by zero, or a square root of a negative number.</p>';
      live.textContent = '';
      return;
    }
    state.last = result;
    values[state.target] = result;
    var res = eqNum(result, tv.dp), unit = tv.unit ? ' <span class="crs-calc-unit">' + esc(tv.unit) + '</span>' : '';
    var html;
    if (window.katex) {
      html = convHtml(swapped, mergeValues(values, rv)) + workHtml(tv.tex, f.ast, values, result, tv.dp, tv.unit, false, true);
    } else {
      html = swapped.filter(function (id) { return isFinite(state.conv[id]); }).map(function (id) {
        var v = vars[id];
        return '<p class="esl-small">' + esc(v.name) + ' = ' + esc(eqNum(state.conv[id], v.dp).text) + (v.unit ? ' ' + esc(v.unit) : '') + '</p>';
      }).join('') + '<p class="crs-calc-res">' + esc(tv.name) + ' = ' + esc(res.text) + unit + '</p>';
    }
    if (compiled.also.length) {
      html += '<dl class="crs-calc-also">' + compiled.also.map(function (ast, i) {
        var a = eq.also[i], x = CourseFormula.evaluate(ast, values);
        return '<div><dt>' + esc(a.name) + '</dt><dd>' + (isFinite(x) ? esc(eqNum(x, a.dp).text) + (a.unit ? ' ' + esc(a.unit) : '') : '—') + '</dd></div>';
      }).join('') + '</dl>';
    }
    compiled.notes.forEach(function (ast, i) {
      if (CourseFormula.evaluate(ast, values)) html += '<div class="esl-callout' + (eq.notes[i].level === 'warn' ? ' esl-callout--warn' : '') + ' crs-calc-note" role="note">' + noteHtml[i] + '</div>';
    });
    out.innerHTML = html;
    typeset(out);
    live.textContent = tv.name + ': ' + res.text + (tv.unit ? ' ' + tv.unit : '');
  }

  // A box given up for metrics keeps their number, for when it comes back.
  function keepSwapped() {
    Object.keys(state.use).forEach(function (id) { if (using(id) && isFinite(state.conv[id])) state.typed[id] = CourseFormula.plainNumber(state.conv[id]); });
  }
  host.addEventListener('click', function (e) {
    var b = e.target.closest('[data-find]');
    if (b) {
      var to = b.getAttribute('data-find');
      if (to === state.target) return;
      if (state.last !== null) state.typed[state.target] = CourseFormula.plainNumber(state.last);
      keepSwapped();
      delete state.use[to];
      state.target = to;
      render();
      var again = host.querySelector('[data-find="' + to + '"]');
      if (again) again.focus();
      return;
    }
    var u = e.target.closest('[data-use]');
    if (u) {
      var id = u.getAttribute('data-use');
      state.use[id] = true;
      render();
      var group = host.querySelector('[data-from="' + id + '"]'), first = group && (group.querySelector('input') || group.querySelector('[data-unuse]'));
      if (first) first.focus();
      return;
    }
    var n = e.target.closest('[data-unuse]');
    if (n) {
      var back = n.getAttribute('data-unuse');
      if (isFinite(state.conv[back])) state.typed[back] = CourseFormula.plainNumber(state.conv[back]);
      delete state.use[back];
      render();
      var box = document.getElementById(uid + '-' + back);
      if (box) box.focus();
      return;
    }
    if (e.target.closest('[data-reset]')) {
      state.typed = examples();
      state.metric = metricExamples();
      state.use = {};
      state.conv = {};
      state.target = compiled.forms[0].for;
      render();
      var r = host.querySelector('[data-reset]');
      if (r) r.focus();
    }
  });
  host.addEventListener('input', function (e) {
    var t = e.target, id = t && t.getAttribute ? t.getAttribute('data-var') : null, mid = t && t.getAttribute ? t.getAttribute('data-metric') : null;
    if (id) state.typed[id] = t.value;
    else if (mid) state.metric[mid] = t.value;
    else return;
    update();
  });
  render();
}

// ── tests ─────────────────────────────────────────────────────────
function draftKey(cid, mid, tid) { return 'crs-draft:' + C.uid + ':' + cid + ':' + mid + ':' + tid; }
function readDraft(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
function writeDraft(k, d) { try { localStorage.setItem(k, JSON.stringify(d)); } catch (e) {} }
function dropDraft(k) { try { localStorage.removeItem(k); } catch (e) {} }

function findTest(mod, tid) { return (mod.tests || []).filter(function (t) { return t.id === tid; })[0] || null; }

function viewTest(p, token) {
  var cid = p[0], mid = p[1], tid = p[3];
  return loadCourse(cid).then(function () {
    var g = moduleGuard(cid, mid, token);
    if (!g) return;
    var mod = g.mod, test = findTest(mod, tid);
    if (!test) return paint(token, back(href(cid, mid), 'Module ' + mod.number) + '<h1 class="esl-h1">Test not found</h1>');
    // Attempts are read afresh, so one submitted on another device counts here too.
    return Promise.all([loadQuestions(cid, mid), loadAttempts(cid, true)]).then(function (r) {
      if (token !== C.token) return;
      var questions = r[0], count = CourseGrade.attemptCount(r[1], mid, tid);
      setTitle(test.title);
      var key = draftKey(cid, mid, tid), draft = readDraft(key);
      var byId = {};
      questions.forEach(function (q) { byId[q.id] = q; });
      // A draft whose questions are gone (re-import) is dropped.
      if (draft && (!Array.isArray(draft.qids) || draft.qids.some(function (id) { return !byId[id]; }))) { dropDraft(key); draft = null; }
      var size = test.select.order === 'random' ? Math.min(test.select.count, CourseGrade.poolFor(test, questions).length) : CourseGrade.poolFor(test, questions).length;
      var head = back(href(cid, mid), 'Module ' + mod.number + ': ' + mod.title) +
        '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; Module ' + esc(mod.number) + ' · Test</span><h1 class="esl-h1">' + esc(test.title) + '</h1></header>';
      var pool = CourseGrade.poolFor(test, questions);
      var hinted = pool.filter(function (q) { return CourseGrade.hintFor(test, q); }).length;
      var hintLine = !hinted ? '' : (hinted === pool.length ? 'Each question has' : 'Some questions have') + ' a hint you can open; opening one does not change your score.';
      var intro = (test.closedBook ? '<div class="esl-callout esl-callout--warn" role="note"><p class="esl-callout-title">Closed book</p>No notes, lessons, papers or equation sheet while you answer. Solutions appear only after you submit.' +
          (hintLine ? ' ' + hintLine : '') + '</div>' : (hintLine ? '<p class="esl-small">' + hintLine + '</p>' : '')) +
        '<div class="crs-prose">' + md(test.intro) + '</div>' +
        '<p class="esl-small">' + plural(size, 'question') + (test.select.order === 'random' ? ', drawn at random from ' + CourseGrade.poolFor(test, questions).length : '') + '. <span class="crs-label">Pass</span> ' + esc(test.passText) + '</p>';
      if (!count.left) {
        return paint(token, head + '<div class="esl-callout" role="note"><p class="esl-callout-title">' + attemptsText(count) + '</p>Your past attempts and their solutions are on the module page.</div>' +
          '<p class="crs-actions"><a class="esl-btn esl-btn--outline" href="' + href(cid, mid) + '">Back to the module</a></p>');
      }
      intro += '<p class="esl-small">' + (count.used ? 'You have used ' + count.used + ' of ' + CourseGrade.MAX_ATTEMPTS + ' attempts.' : 'You can take this test up to ' + CourseGrade.MAX_ATTEMPTS + ' times.') + ' An attempt counts once you submit it.</p>';
      if (draft) {
        return paint(token, head + intro + '<div class="esl-callout" role="note"><p class="esl-callout-title">You have an unfinished attempt</p>Started ' + esc(fmtDate(draft.startedAt)) + '.</div>' +
          '<p class="crs-actions"><button class="esl-btn" type="button" id="crs-continue">Continue it</button> <button class="esl-btn esl-btn--outline" type="button" id="crs-restart">Start over</button></p>', function () {
          document.getElementById('crs-continue').addEventListener('click', function () { takeTest(cid, mod, test, byId, draft, key, head); });
          document.getElementById('crs-restart').addEventListener('click', function () { dropDraft(key); begin(); });
        });
      }
      function begin() {
        var chosen = CourseGrade.selectQuestions(test, questions);
        var d = { qids: chosen.map(function (q) { return q.id; }), optionOrder: CourseGrade.drawOptionOrder(chosen), responses: {}, startedAt: Date.now(), contentVersion: mod.contentVersion };
        writeDraft(key, d);
        takeTest(cid, mod, test, byId, d, key, head);
      }
      paint(token, head + intro + '<p class="crs-actions"><button class="esl-btn" type="button" id="crs-begin">Begin</button></p>', function () {
        document.getElementById('crs-begin').addEventListener('click', begin);
      });
    });
  });
}

// order: the attempt's optionOrder. data-choice is the option's place in the question's own list, whatever the order.
function questionInputHtml(q, i, resp, order) {
  resp = resp || {};
  var base = 'crs-q' + i;
  if (q.type === 'numeric') {
    return '<div class="crs-parts">' + (q.parts || []).map(function (pt) {
      var v = resp.parts && resp.parts[pt.id] != null ? resp.parts[pt.id] : '';
      return '<div class="esl-field crs-part"><label class="esl-label" for="' + base + '-' + esc(pt.id) + '">' + md(pt.label, true) + '</label>' +
        '<span class="crs-part-in"><input class="esl-input" id="' + base + '-' + esc(pt.id) + '" data-q="' + esc(q.id) + '" data-part="' + esc(pt.id) + '"' + (pt.signed === true ? ' aria-describedby="' + base + '-' + esc(pt.id) + '-sign"' : '') + ' inputmode="' + (pt.signed === true ? 'text' : 'decimal') + '" autocomplete="off" value="' + esc(v) + '">' +
        (pt.unit ? '<span class="esl-unit">' + esc(pt.unit) + '</span>' : '') + '</span>' +
        (pt.signed === true ? '<span class="esl-small" id="' + base + '-' + esc(pt.id) + '-sign">The sign counts: start a negative answer with a minus sign.</span>' : '') + '</div>';
    }).join('') + '</div><p class="esl-small crs-hint">Numbers only, for example 1498, 1,498 or 0.36. Two significant figures are enough (0.0274 can be 0.027, and 1,498 can be 1,500). Round only your final answer.</p>';
  }
  if (q.type === 'mc') {
    return '<fieldset class="crs-options"><legend class="esl-sr-only">Choose one</legend>' + CourseGrade.optionOrder(q, order).map(function (k) {
      return '<label class="crs-option"><input type="radio" name="' + base + '" data-q="' + esc(q.id) + '" data-choice="' + k + '"' + (resp.choice === k ? ' checked' : '') + '><span>' + md(q.options[k], true) + '</span></label>';
    }).join('') + '</fieldset>';
  }
  return '<label class="esl-label" for="' + base + '-t">Your answer <span class="esl-small">(optional to write; you mark it against the rubric after submitting)</span></label>' +
    '<textarea class="esl-textarea" rows="' + (q.type === 'derivation' ? 8 : 4) + '" id="' + base + '-t" data-q="' + esc(q.id) + '" data-text="1">' + esc(resp.text || '') + '</textarea>';
}
function unanswered(q, resp) {
  resp = resp || {};
  if (q.type === 'numeric') return (q.parts || []).some(function (pt) { return !String((resp.parts || {})[pt.id] || '').trim(); });
  if (q.type === 'mc') return typeof resp.choice !== 'number';
  return false;
}

// A collapsed hint under the prompt, on a test with hints on (CourseGrade.hintFor).
function hintHtml(test, q) {
  var h = CourseGrade.hintFor(test, q);
  return h ? '<details class="crs-notes crs-qhint"><summary>Hint</summary><div class="crs-prose">' + md(h) + '</div></details>' : '';
}

function takeTest(cid, mod, test, byId, draft, key, head) {
  var qs = draft.qids.map(function (id) { return byId[id]; });
  var html = head + (test.closedBook ? '<p class="esl-small crs-closed">Closed book. Solutions appear after you submit.</p>' : '') +
    '<form id="crs-test-form" novalidate><ol class="crs-questions">' + qs.map(function (q, i) {
      return '<li class="esl-card crs-question" id="crs-qq-' + i + '"><h2 class="esl-h3 crs-qnum">Question ' + (i + 1) + ' of ' + qs.length + (q.group ? ' <span class="esl-badge">Part ' + esc(q.group) + '</span>' : '') + '</h2>' +
        '<div class="crs-prose">' + md(q.prompt) + '</div>' + hintHtml(test, q) + questionInputHtml(q, i, draft.responses[q.id], draft.optionOrder) + '</li>';
    }).join('') + '</ol><p class="crs-actions"><button class="esl-btn" type="submit" id="crs-submit">Submit answers</button> <span class="esl-small" id="crs-draft-st" aria-live="polite">Your answers are kept on this device until you submit.</span></p></form>';
  var token = ++C.token;
  paint(token, html, function () {
    var form = document.getElementById('crs-test-form');
    function record(e) {
      var t = e.target, qid = t.getAttribute('data-q');
      if (!qid) return;
      var r = draft.responses[qid] = draft.responses[qid] || {};
      if (t.hasAttribute('data-part')) { r.parts = r.parts || {}; r.parts[t.getAttribute('data-part')] = t.value; }
      else if (t.hasAttribute('data-choice')) r.choice = Number(t.getAttribute('data-choice'));
      else if (t.hasAttribute('data-text')) r.text = t.value;
      writeDraft(key, draft);
    }
    form.addEventListener('input', record);
    form.addEventListener('change', record);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var blank = qs.filter(function (q) { return unanswered(q, draft.responses[q.id]); }).length;
      if (blank && !window.confirm(plural(blank, 'question has', 'questions have') + ' a blank answer, which counts as wrong. Submit anyway?')) return;
      var btn = document.getElementById('crs-submit');
      btn.disabled = true; btn.textContent = 'Submitting…';
      submitAttempt(cid, mod, test, qs, draft).then(function (id) {
        dropDraft(key);
        location.replace(href(cid, mod.id, 'attempt', id));
      }).catch(function (err) {
        btn.disabled = false; btn.textContent = 'Submit answers';
        esLabs.toast('Could not submit: ' + (err && err.message) + '. Your answers are still here.', { err: true });
      });
    });
  });
}

// Auto-mark what can be auto-marked; self-marked questions wait for ticks.
function scoreAttempt(test, qs, responses, ticks, defaults) {
  var verdicts = {}, items = [];
  qs.forEach(function (q) {
    var v = CourseGrade.gradeQuestion(q, responses[q.id], ticks ? ticks[q.id] : null, defaults);
    verdicts[q.id] = { right: v.right, pending: v.pending, parts: v.parts ? v.parts.map(function (pt) { return { id: pt.id, right: pt.right, value: pt.value }; }) : null, choice: v.choice == null ? null : v.choice };
    items.push({ question: q, verdict: v });
  });
  return { verdicts: verdicts, result: CourseGrade.evaluatePass(test, items) };
}

function submitAttempt(cid, mod, test, qs, draft) {
  var selfMarked = qs.some(function (q) { return CourseGrade.SELF_MARKED[q.type]; });
  var s = scoreAttempt(test, qs, draft.responses, null, mod.numericDefaults);
  var responses = {};
  qs.forEach(function (q) { responses[q.id] = draft.responses[q.id] || {}; });
  var doc = {
    courseId: cid, moduleId: mod.id, testId: test.id, testTitle: test.title, contentVersion: mod.contentVersion,
    startedAt: esLabs.firebase.firestore.Timestamp.fromMillis(draft.startedAt || Date.now()),
    submittedAt: FV().serverTimestamp(),
    questionIds: draft.qids.slice(), optionOrder: draft.optionOrder || {}, responses: responses, verdicts: s.verdicts, ticks: {}, followUpTicks: {},
    status: selfMarked ? 'marking' : 'complete',
    score: selfMarked ? null : s.result.score, total: qs.length, passed: selfMarked ? null : s.result.passed, groups: s.result.groups
  };
  if (!selfMarked) doc.markedAt = FV().serverTimestamp();
  return userRef().collection('courseAttempts').add(doc).then(function (ref) {
    var local = Object.assign({}, doc, { submittedAt: esLabs.firebase.firestore.Timestamp.now() });
    C.attempts[cid] = [{ id: ref.id, data: local }].concat(C.attempts[cid] || []);
    if (!selfMarked && s.result.passed) return applyModuleStatus(cid, mod.id, test.id, ref.id).then(function () { return ref.id; });
    return ref.id;
  });
}

function applyModuleStatus(cid, mid, tid, attemptId) {
  var current = moduleStatusOf(cid, mid);
  var next = CourseGrade.moduleStatusAfter(tid, true, current);
  if (!next || next === current) return Promise.resolve();
  var patch = { moduleStatus: {} };
  patch.moduleStatus[mid] = { status: next, at: FV().serverTimestamp(), attemptId: attemptId, testId: tid };
  return writeState(cid, patch, function (st) { st.moduleStatus = st.moduleStatus || {}; st.moduleStatus[mid] = { status: next, at: Date.now(), attemptId: attemptId, testId: tid }; })
    .then(function () { esLabs.toast(next === 'passed' ? 'Module passed.' : 'Module marked as skipped by test.'); });
}

function tolText(pt, defaults) {
  var tol = CourseGrade.tolerance(pt, defaults);
  if (!tol) return '';
  if (typeof tol.abs === 'number') return '± ' + tol.abs + (pt.unit ? ' ' + pt.unit : '');
  if (typeof tol.rel === 'number') return '± ' + Math.round(tol.rel * 1000) / 10 + '%';
  return '';
}
function fmtAnswer(v) {
  return typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 6 }) : '';
}
function verdictBadge(v) {
  if (!v) return '';
  if (v.pending) return '<span class="esl-badge esl-badge--warn">To mark</span>';
  return v.right ? '<span class="esl-badge esl-badge--good">&#10003; Right</span>' : '<span class="esl-badge esl-badge--bad">&#10007; Wrong</span>';
}

// ── attempt review and self-marking ───────────────────────────────
function viewAttempt(p, token) {
  var cid = p[0], mid = p[1], aid = p[3];
  return Promise.all([loadCourse(cid), userRef().collection('courseAttempts').doc(aid).get(), loadAttempts(cid)]).then(function (r) {
    var g = moduleGuard(cid, mid, token);
    if (!g) return;
    var snap = r[1];
    if (!snap.exists || snap.data().moduleId !== mid) return paint(token, back(href(cid, mid), 'Module ' + g.mod.number) + '<h1 class="esl-h1">Attempt not found</h1>');
    var attempt = snap.data();
    return loadQuestions(cid, mid).then(function (questions) {
      if (token !== C.token) return;
      renderAttempt(token, cid, g.mod, aid, attempt, questions);
    });
  });
}

function renderAttempt(token, cid, mod, aid, attempt, questions) {
  var byId = {};
  questions.forEach(function (q) { byId[q.id] = q; });
  var test = findTest(mod, attempt.testId) || { id: attempt.testId, title: attempt.testTitle || attempt.testId, pass: {} };
  var marking = attempt.status === 'marking';
  var qs = attempt.questionIds.map(function (id) { return byId[id] || null; });
  var ticks = JSON.parse(JSON.stringify(attempt.ticks || {}));
  var follow = JSON.parse(JSON.stringify(attempt.followUpTicks || {}));
  qs.forEach(function (q) {
    if (!q) return;
    if (CourseGrade.SELF_MARKED[q.type] && !Array.isArray(ticks[q.id])) ticks[q.id] = (q.rubric || []).map(function () { return false; });
    if (q.followUp && !Array.isArray(follow[q.id])) follow[q.id] = (q.followUp.rubric || []).map(function () { return false; });
  });
  setTitle(test.title + ': review');
  var autoRight = 0, autoTotal = 0, toMark = 0;
  qs.forEach(function (q) {
    if (!q) return;
    var v = (attempt.verdicts || {})[q.id];
    if (CourseGrade.SELF_MARKED[q.type]) toMark++;
    else { autoTotal++; if (v && v.right) autoRight++; }
  });
  var summary;
  if (marking) {
    summary = '<div class="esl-callout esl-callout--warn" role="status" id="crs-result"><p class="esl-callout-title">Submitted. Now mark your written answers</p>' +
      'Auto-marked: ' + autoRight + ' of ' + autoTotal + ' right. ' + plural(toMark, 'answer') + ' to mark against ' + (toMark === 1 ? 'its' : 'their') + ' rubric below: tick each point your answer contained, then record your marks.</div>';
  } else {
    summary = resultHtml(test, attempt);
  }
  var changed = attempt.contentVersion && attempt.contentVersion !== mod.contentVersion;
  var count = CourseGrade.attemptCount(C.attempts[cid], mod.id, test.id);
  var html = back(href(cid, mod.id), 'Module ' + mod.number + ': ' + mod.title) +
    '<header class="esl-page-head"><span class="esl-eyebrow">&#9673; Module ' + esc(mod.number) + ' · ' + (marking ? 'Marking' : 'Review') + '</span><h1 class="esl-h1">' + esc(test.title) + '</h1>' +
    '<p class="esl-sub">Started ' + esc(fmtDate(attempt.startedAt)) + ' · submitted ' + esc(fmtDate(attempt.submittedAt)) + (changed ? ' · taken on content ' + esc(attempt.contentVersion) + ' (now ' + esc(mod.contentVersion) + ')' : '') + '</p></header>' +
    summary + '<ol class="crs-questions crs-review">' + qs.map(function (q, i) {
      var qid = attempt.questionIds[i];
      if (!q) return '<li class="esl-card crs-question"><h2 class="esl-h3 crs-qnum">Question ' + (i + 1) + '</h2><p class="esl-empty">This question is no longer in the module.</p></li>';
      return reviewQuestionHtml(q, i, qs.length, attempt, ticks[qid], follow[qid], marking, mod.numericDefaults);
    }).join('') + '</ol>' +
    (marking ? '<p class="crs-actions"><button type="button" class="esl-btn" id="crs-record">Record my marks</button></p>' : '') +
    '<p class="crs-actions"><a class="esl-btn esl-btn--outline esl-btn--sm" href="' + href(cid, mod.id) + '">Back to the module</a> ' +
    (count.left ? '<a class="esl-btn esl-btn--ghost esl-btn--sm" href="' + href(cid, mod.id, 'test', test.id) + '">Take the test again</a> ' : '') + '<span class="esl-small">' + attemptsText(count) + '</span></p>';

  paint(token, html, function (el) {
    el.addEventListener('change', function (e) {
      var t = e.target, qid = t.getAttribute('data-q');
      if (!qid) return;
      var k = Number(t.getAttribute('data-k'));
      if (t.hasAttribute('data-tick')) {
        ticks[qid][k] = t.checked;
      } else if (t.hasAttribute('data-follow')) {
        follow[qid][k] = t.checked;
        // Follow-ups are a self-check, not scored; keep them on any attempt.
        userRef().collection('courseAttempts').doc(aid).update(new esLabs.firebase.firestore.FieldPath('followUpTicks', qid), follow[qid])
          .catch(function (err) { esLabs.toast('Could not save the self-check: ' + (err && err.message), { err: true }); });
      }
    });
    var rec = document.getElementById('crs-record');
    if (rec) rec.addEventListener('click', function () {
      var live = qs.filter(Boolean);
      var s = scoreAttempt(test, live, attempt.responses || {}, ticks, mod.numericDefaults);
      // Questions removed since the attempt count as wrong.
      var total = attempt.questionIds.length;
      var patch = { ticks: ticks, verdicts: s.verdicts, score: s.result.score, total: total, passed: s.result.passed && live.length === total,
        groups: s.result.groups, status: 'complete', markedAt: FV().serverTimestamp() };
      rec.disabled = true; rec.textContent = 'Recording…';
      userRef().collection('courseAttempts').doc(aid).update(patch).then(function () {
        Object.assign(attempt, patch, { markedAt: esLabs.firebase.firestore.Timestamp.now() });
        (C.attempts[cid] || []).forEach(function (a) { if (a.id === aid) a.data = attempt; });
        return patch.passed ? applyModuleStatus(cid, mod.id, test.id, aid) : null;
      }).then(function () {
        renderAttempt(++C.token, cid, mod, aid, attempt, questions);
      }).catch(function (err) {
        rec.disabled = false; rec.textContent = 'Record my marks';
        esLabs.toast('Could not record the marks: ' + (err && err.message), { err: true });
      });
    });
  });
}

function resultHtml(test, a) {
  var groups = (a.groups || []).map(function (g) { return 'Part ' + esc(g.group) + ': ' + g.right + ' of ' + g.total + (g.met ? ' (met)' : ' (needs ' + g.need + ')'); }).join(' · ');
  return '<div class="esl-callout ' + (a.passed ? 'esl-callout--good' : 'esl-callout--bad') + '" role="status" id="crs-result"><p class="esl-callout-title">' +
    (a.passed ? 'Passed' : 'Not passed') + ': ' + esc(a.score) + ' of ' + esc(a.total) + ' right</p>' +
    (test.passText ? esc(test.passText) : '') + (groups ? '<br>' + groups : '') + '</div>';
}

function reviewQuestionHtml(q, i, n, attempt, ticks, follow, marking, defaults) {
  var resp = (attempt.responses || {})[q.id] || {};
  var v = (attempt.verdicts || {})[q.id] || null;
  var selfMarked = !!CourseGrade.SELF_MARKED[q.type];
  if (selfMarked && marking) v = { pending: true };
  var html = '<li class="esl-card crs-question"><h2 class="esl-h3 crs-qnum">Question ' + (i + 1) + ' of ' + n + (q.group ? ' <span class="esl-badge">Part ' + esc(q.group) + '</span>' : '') + ' ' + verdictBadge(v) + '</h2>' +
    '<div class="crs-prose">' + md(q.prompt) + '</div>';
  if (q.type === 'numeric') {
    var partV = {};
    ((v && v.parts) || []).forEach(function (pt) { partV[pt.id] = pt; });
    html += '<div class="esl-table-wrap"><table class="esl-table crs-parts-table"><thead><tr><th scope="col">Part</th><th scope="col" class="num">Your answer</th><th scope="col" class="num">Expected</th><th scope="col">Tolerance</th><th scope="col">Verdict</th></tr></thead><tbody>' +
      (q.parts || []).map(function (pt) {
        var raw = (resp.parts || {})[pt.id], pv = partV[pt.id];
        return '<tr><td>' + md(pt.label, true) + '</td><td class="num">' + (raw != null && String(raw).trim() ? esc(raw) : '<span class="esl-small">blank</span>') + '</td>' +
          '<td class="num">' + esc(fmtAnswer(pt.answer)) + (pt.unit ? ' ' + esc(pt.unit) : '') + '</td><td class="esl-small">' + esc(tolText(pt, defaults)) + '</td>' +
          '<td>' + (pv ? (pv.right ? '<span class="esl-badge esl-badge--good">&#10003;</span>' : '<span class="esl-badge esl-badge--bad">&#10007;</span>') : '') + '</td></tr>';
      }).join('') + '</tbody></table></div><p class="esl-small">An answer correctly rounded to two significant figures also counts as right' +
      ((q.parts || []).some(function (pt) { return pt.signed === true; }) ? '.' : ', and the sign is not marked.') + '</p>';
  } else if (q.type === 'mc') {
    html += '<ul class="crs-options crs-options--review">' + CourseGrade.optionOrder(q, attempt.optionOrder).map(function (k) {
      var chosen = resp.choice === k, correct = q.correct === k;
      return '<li class="crs-option' + (correct ? ' is-correct' : '') + (chosen && !correct ? ' is-wrong' : '') + '"><span>' + md(q.options[k], true) + '</span>' +
        (chosen ? ' <span class="esl-badge">Your choice</span>' : '') + (correct ? ' <span class="esl-badge esl-badge--good">Correct</span>' : '') + '</li>';
    }).join('') + '</ul>' + (typeof resp.choice !== 'number' ? '<p class="esl-small">No option chosen.</p>' : '');
  } else {
    html += '<div class="crs-answer"><p class="crs-label">Your answer</p>' + (String(resp.text || '').trim() ? '<div class="crs-answer-text">' + esc(resp.text) + '</div>' : '<p class="esl-small">Nothing written.</p>') + '</div>';
  }
  html += '<div class="crs-solution"><p class="crs-label">Solution</p><div class="crs-prose">' + md(q.solution) + '</div></div>';
  if (selfMarked) {
    html += '<fieldset class="crs-rubric"><legend class="crs-label">' + (marking ? 'Tick each point your answer contained' : 'Your marks') + '</legend>' +
      (q.rubric || []).map(function (item, k) {
        return '<label class="crs-check"><input type="checkbox" data-q="' + esc(q.id) + '" data-k="' + k + '" data-tick="1"' + (ticks && ticks[k] ? ' checked' : '') + (marking ? '' : ' disabled') + '><span>' + md(item, true) + '</span></label>';
      }).join('') + '<p class="esl-small">Right only when every point is ticked.</p></fieldset>';
  }
  if (q.followUp) {
    html += '<div class="crs-followup"><p class="crs-label">Follow-up (self-check, not scored)</p><div class="crs-prose">' + md(q.followUp.prompt) + '</div>' +
      (q.followUp.rubric || []).map(function (item, k) {
        return '<label class="crs-check"><input type="checkbox" data-q="' + esc(q.id) + '" data-k="' + k + '" data-follow="1"' + (follow && follow[k] ? ' checked' : '') + '><span>' + md(item, true) + '</span></label>';
      }).join('') + '</div>';
  }
  return html + '</li>';
}

// ── boot ──────────────────────────────────────────────────────────
function resetCache() {
  C.courses = null; C.course = {}; C.modules = {}; C.state = {}; C.attempts = {}; C.lessons = {}; C.questions = {}; C.pending = {};
}
if (typeof esLabs !== 'undefined' && document.getElementById('crs-app')) {
  esLabs.mountNav('#crs-nav', { active: '' });
  esLabs.mountAuthGate('#crs-gate', {
    eyebrow: '◉ Courses',
    headline: 'Courses',
    sub: 'Courses are open to the Endurance Science Labs admin account only for now. Sign in to continue.',
    microcopy: 'Admin account only',
    requireAdmin: true,
    emailDefault: 'signin',
    foot: '<a href="/account/">&larr; Back to my account</a>'
  });
  window.addEventListener('hashchange', route);
  esLabs.onAuthChange(function () {
    var app = document.getElementById('crs-app');
    var uid = isAdmin() ? esLabs.realUser.uid : null;
    if (uid) {
      app.classList.add('show');
      if (uid !== C.uid) { resetCache(); C.uid = uid; route(); }
    } else {
      app.classList.remove('show');
      C.uid = null; C.token++;
      resetCache();
      main().innerHTML = '';
    }
  });
}
