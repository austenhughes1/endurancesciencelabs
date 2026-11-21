// ════════════════════════════════════════════════════════════════
// esformlab/saved-analyses.test.js
//
// Saved sessions, Compare and checkout on the page, in node:
//   - every saved doc is cleaned before anything shows it, and hostile
//     docs (script tags, onerror attributes, objects for strings,
//     NaN/Infinity/strings for numbers) never reach the HTML raw: the
//     list, the saved-session report, the front/back table, the summary
//     table, the Compare picker and grid;
//   - "Not measured" and the side tag on screen; Compare without a pass
//     blurs the verdicts behind the unlock prompt;
//   - Save and the pre-checkout autosave share one phase-entry builder
//     that records sideView; opening a session restores it; Save marks
//     the run saved with the new doc id;
//   - checkout: the act-as refusal comes before any write; a run already
//     saved is reused; the typed name/date (else "Session <date>") is
//     used; the phase frames are kept locally (a fake IndexedDB) and
//     offered again when the session is opened; nothing about IndexedDB
//     can stop checkout or opening a session;
//   - the page reloads when the signed-in user changes or signs out.
// Run with plain node:
//
//   node esformlab/saved-analyses.test.js
//
// The page's scripts share globals, so they run in one node vm with a
// fake document, Firestore and IndexedDB. Every value here is made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra).slice(0, 600) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function has(label, text, part) { ok(label, String(text).indexOf(part) >= 0, { missing: part, in: String(text).slice(0, 400) }); }
function lacks(label, text, part) {
  var hit = part instanceof RegExp ? part.test(text) : String(text).indexOf(part) >= 0;
  ok(label, !hit, { found: String(part), in: String(text).slice(0, 400) });
}
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms || 0); }); }

// ── fake DOM ──
var els = {};
function FakeEl(id) {
  var self = this;
  this.id = id; this.innerHTML = ''; this.textContent = ''; this.value = ''; this.hidden = false;
  this.className = ''; this.style = {}; this.attrs = {}; this.disabled = false; this.dataset = {}; this.nodeType = 1;
  this._cls = new Set(); this._kids = {};
  this.classList = {
    add: function (c) { self._cls.add(c); }, remove: function (c) { self._cls.delete(c); },
    contains: function (c) { return self._cls.has(c); },
    toggle: function (c) { if (self._cls.has(c)) { self._cls.delete(c); return false; } self._cls.add(c); return true; }
  };
}
FakeEl.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
FakeEl.prototype.getAttribute = function (k) { return k in this.attrs ? this.attrs[k] : null; };
FakeEl.prototype.removeAttribute = function (k) { delete this.attrs[k]; };
FakeEl.prototype.addEventListener = function () {};
FakeEl.prototype.removeEventListener = function () {};
FakeEl.prototype.querySelector = function (sel) { return this._kids[sel] || (this._kids[sel] = new FakeEl(this.id + ' ' + sel)); };
FakeEl.prototype.querySelectorAll = function () { return []; };
FakeEl.prototype.closest = function () { return null; };
FakeEl.prototype.focus = function () {};
FakeEl.prototype.appendChild = function () {};
FakeEl.prototype.removeChild = function () {};
FakeEl.prototype.click = function () {};
var document = {
  getElementById: function (id) { return els[id] || (els[id] = new FakeEl(id)); },
  querySelector: function (sel) { return els['q:' + sel] || (els['q:' + sel] = new FakeEl(sel)); },
  querySelectorAll: function () { return []; },
  createElement: function (tag) { return new FakeEl(tag); },
  body: new FakeEl('body'),
  documentElement: new FakeEl('html')
};
function html(id) { return els[id] ? els[id].innerHTML : ''; }
function freshDom() { els = {}; document.body = new FakeEl('body'); }

// ── fake Firestore ──
var store = { docs: {}, adds: [], deletes: [], nextId: 1, failAdd: false };
function analysesColl(uid) {
  var base = 'users/' + uid + '/analyses';
  return {
    add: function (data) {
      store.adds.push({ path: base, data: data });
      if (store.failAdd) return Promise.reject(new Error('offline'));
      var id = 'new' + (store.nextId++);
      store.docs[base + '/' + id] = data;
      return Promise.resolve({ id: id });
    },
    orderBy: function () {
      return { get: function () {
        var list = Object.keys(store.docs).filter(function (p) { return p.indexOf(base + '/') === 0; }).map(function (p) {
          return { id: p.slice(base.length + 1), data: function () { return store.docs[p]; } };
        });
        return Promise.resolve({ forEach: function (fn) { list.forEach(fn); } });
      } };
    },
    doc: function (id) { return { delete: function () { store.deletes.push(base + '/' + id); delete store.docs[base + '/' + id]; return Promise.resolve(); } }; }
  };
}
var fakeDb = {
  collection: function (name) {
    return { doc: function (uid) {
      return { collection: function () { return analysesColl(uid); }, get: function () { return Promise.resolve({ exists: false }); } };
    } };
  }
};
var firebase = { firestore: function () { return fakeDb; } };
firebase.firestore.FieldValue = { serverTimestamp: function () { return { __serverTimestamp: true }; } };

// ── fake IndexedDB (enough of the API for one object store) ──
var idbState = { dbs: {}, mode: 'ok', opens: 0, writes: 0 };
function makeTx(map) {
  var tx = {}, pending = 0, completed = false;
  function done() {
    setTimeout(function () { if (pending === 0 && !completed) { completed = true; if (tx.oncomplete) tx.oncomplete(); } }, 0);
  }
  function request(fn) {
    var r = {}; pending++;
    setTimeout(function () { r.result = fn(); pending--; if (r.onsuccess) r.onsuccess(); done(); }, 0);
    return r;
  }
  var os = {
    put: function (v, k) { idbState.writes++; return request(function () { map.set(k, structuredClone(v)); return k; }); },
    get: function (k) { return request(function () { return map.has(k) ? structuredClone(map.get(k)) : undefined; }); },
    delete: function (k) { idbState.writes++; return request(function () { map.delete(k); }); },
    clear: function () { idbState.writes++; return request(function () { map.clear(); }); },
    openCursor: function () {
      // Requests run in order, so the cursor sees every earlier put/delete in this transaction.
      var r = {}, keys = null, i = 0; pending++;
      function step() {
        setTimeout(function () {
          if (!keys) keys = Array.from(map.keys()).sort();
          if (i < keys.length) { var k = keys[i++]; r.result = { key: k, value: structuredClone(map.get(k)), continue: step }; r.onsuccess(); }
          else { r.result = null; pending--; r.onsuccess(); done(); }
        }, 0);
      }
      step();
      return r;
    }
  };
  tx.objectStore = function () { return os; };
  done();
  return tx;
}
var fakeIDB = {
  open: function (name) {
    idbState.opens++;
    var req = {};
    if (idbState.mode === 'throw') throw new Error('SecurityError');
    setTimeout(function () {
      if (idbState.mode === 'error') { req.error = new Error('open failed'); if (req.onerror) req.onerror(); return; }
      if (idbState.mode === 'hang') return;
      var db = idbState.dbs[name], upgrade = false;
      if (!db) { db = idbState.dbs[name] = { stores: {} }; upgrade = true; }
      req.result = {
        objectStoreNames: { contains: function (n) { return !!db.stores[n]; } },
        createObjectStore: function (n) { db.stores[n] = new Map(); },
        transaction: function (n) { return makeTx(db.stores[n]); },
        close: function () {}
      };
      if (upgrade && req.onupgradeneeded) req.onupgradeneeded();
      if (req.onsuccess) req.onsuccess();
    }, 0);
    return req;
  }
};
function snapMap() { var db = idbState.dbs['esformlab-local']; return db && db.stores.frameSnapshots ? db.stores.frameSnapshots : new Map(); }

// ── esLabs stub ──
var auth = { cb: null, initial: null, acting: false, pass: false, calls: [], toasts: [] };
var esLabs = {
  db: fakeDb,
  firebase: firebase,
  get user() { return null; },
  onAuthChange: function (cb) { auth.cb = cb; cb(auth.initial); return function () {}; },
  onPassChange: function () {},
  getPassState: function () { return { unlocked: auth.pass }; },
  requireNotActing: function () {
    auth.calls.push('requireNotActing');
    if (auth.acting) { auth.toasts.push('Stop acting as Test Athlete to buy or manage billing — purchases always go to your own account.'); return false; }
    return true;
  },
  startPassCheckout: function (o) { auth.calls.push(['checkout', o]); return Promise.resolve(); },
  isActingAs: function () { return auth.acting; },
  toast: function (m) { auth.toasts.push(m); return { dismiss: function () {} }; },
  openDialog: function () {}, closeDialog: function () {},
  googleOAuthAvailable: function () { return true; }, signInGoogle: function () { return Promise.resolve(); },
  openSignIn: function () {}, signOut: function () {}
};

// ── the page ──
var reloads = 0, alerts = [], captureCalls = 0, captureImpl = null;
var localStore = new Map();
var ctx = {
  console: console, document: document, firebase: firebase, esLabs: esLabs, indexedDB: fakeIDB, structuredClone: structuredClone,
  setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, URLSearchParams: URLSearchParams,
  localStorage: { getItem: function (k) { return localStore.has(k) ? localStore.get(k) : null; }, setItem: function (k, v) { localStore.set(k, String(v)); }, removeItem: function (k) { localStore.delete(k); } },
  history: { state: null, replaceState: function () {} },
  location: { search: '', href: 'https://example.test/esformlab/', origin: 'https://example.test', pathname: '/esformlab/', hash: '', reload: function () { reloads++; } },
  alert: function (m) { alerts.push(m); }, confirm: function () { return true; },
  // index.html globals the files read
  currentUser: null, savedAnalysesList: [], isViewingSaved: false, currentSavedId: null, phases: {}, lastIssues: null,
  IS_MOBILE_RUNNER: false,
  getDetectionQuality: function () { return { level: 'strong' }; },
  capturePhaseImages: function () { captureCalls++; return captureImpl ? captureImpl() : Promise.resolve({ l_foot: 'data:image/jpeg;base64,AAAA', mid_back_l: 'data:image/jpeg;base64,BBBB', bogus: 'javascript:alert(1)' }); },
  resetApp: function () {}, endTour: function () {}, closeExpand: function () {}
};
ctx.window = ctx;
ctx.location.reload = function () { reloads++; };
ctx.window.location = ctx.location;
vm.createContext(ctx);
['gait-data.js', 'gait-engine.js', 'report-render.js', 'saved-analyses.js', 'auth-paywall.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});
function run(code) { return vm.runInContext(code, ctx); }

// ── hostile and normal made-up docs ──
var XSS = '<img src=x onerror=alert(1)>';
var BREAK = 'x" onmouseover="alert(1)';
var SCRIPT = '"><script>alert(1)</script>';
function hostileDoc() {
  return {
    name: SCRIPT, date: XSS, sex: XSS, noFront: 'true', createdAt: { toMillis: 5, seconds: 'x' },
    issues: {
      hipDrop: { detected: true, severity: 'mild', sideSev: { L: 'mild', R: XSS }, sideTagLabel: XSS, details: XSS, measured: 'yes' },
      armsCrossing: { detected: true, severity: 'notable', sideSev: { L: 'notable' }, sideTagLabel: SCRIPT, sideMeasured: { L: 'true', R: 1 } },
      torsoPosition: { detected: true, severity: 'mild', cueKey: '__proto__' },
      kneeValgus: { detected: 'true', severity: XSS, views: { L: XSS, R: 'back' } },
      overstriding: XSS, armAngle: { detected: true, severity: { toString: 1 } },
      constructor: { detected: true, severity: 'mild' }, x: { detected: true, severity: 'notable' }
    },
    phases: {
      l_foot: { t: 'NaN', detected: true, sideView: 'false', quality: XSS, metrics: { trunk: '12', leadFoot: Infinity, leadKnee: NaN, leadHip: { a: 1 }, nearElbow: 88, leadSide: XSS, junk: XSS } },
      r_foot: { t: 1.2, detected: true, metrics: XSS },
      mid: { t: 2, detected: true, sideView: false, metrics: { trunk: 9, plantKnee: 140 } },
      mid_front_l: { t: 3, detected: true, frontBackMetrics: { stanceSide: XSS, hipDropRef: XSS, hipDropDeg: '9', lKneeValgusDeg: 5, lWristCross: XSS, avgConfidence: -Infinity } },
      mid_back_l: { t: 4, detected: true, frontBackMetrics: { stanceSide: 'left', hipDropDeg: 6.5, lKneeValgusDeg: 4 }, metrics: { trunk: 1 } },
      mid_back_r: XSS,
      __proto__: { detected: true }, extra: { detected: true }
    }
  };
}
function normalDoc(name, date, opts) {
  var o = opts || {};
  var d = {
    name: name, date: date, sex: 'female', createdAt: { seconds: o.ts || 1000 },
    issues: {
      overstriding: { detected: false, severity: null, details: 'No significant overstriding detected' },
      hipDrop: { detected: true, severity: 'mild', details: 'L-stance: 9.2° mild', sideSev: { L: 'mild', R: null } },
      armsCrossing: { detected: false, severity: null },
      torsoPosition: { detected: false, severity: null },
      armAngle: { detected: false, severity: null },
      kneeValgus: { detected: false, severity: null }
    },
    phases: {
      l_foot: { t: 1, detected: true, quality: 'strong', metrics: { trunk: 9, leadKnee: 160, leadHip: 150, leadFoot: 0.1, nearElbow: 84 } },
      r_foot: { t: 1.4, detected: true, quality: 'strong', metrics: { trunk: 9, leadKnee: 161, leadHip: 151, leadFoot: 0.08, nearElbow: 83 } },
      l_toe: { t: 1.2, detected: true, quality: 'fair', metrics: { trunk: 11, leadHip: 132, trailHip: 165, nearElbow: 78 } },
      r_toe: { t: 1.6, detected: true, quality: 'fair', metrics: { trunk: 11, leadHip: 131, trailHip: 166, nearElbow: 79 } },
      mid: { t: 1.3, detected: true, quality: 'strong', metrics: { trunk: 10, plantKnee: 142, plantHip: 168, nearElbow: 86 } },
      mid_front_l: { t: 2, detected: true, frontBackMetrics: { hipDropDeg: 9.4, lKneeValgusDeg: 5, lWristCross: 0.01, rWristCross: 0.02, stanceSide: 'left', avgConfidence: 0.7 } },
      mid_front_r: { t: 2.2, detected: true, frontBackMetrics: { hipDropDeg: 6.1, rKneeValgusDeg: 4, lWristCross: 0, rWristCross: 0.01, stanceSide: 'right', avgConfidence: 0.7 } },
      mid_back_l: { t: 2.4, detected: true, frontBackMetrics: { hipDropDeg: 8.8, avgConfidence: 0.7 } }
    }
  };
  if (o.noFronts) { delete d.phases.mid_front_l; delete d.phases.mid_front_r; delete d.phases.mid_back_l; }
  return d;
}
function noRaw(label, text) {
  [XSS, '<script', 'onmouseover="alert', '" onmouseover', '<img'].forEach(function (m) { lacks(label + ': no raw ' + m, text, m); });
}

// ── 1. the clean-up ──
function walk(v, fn, p) {
  fn(v, p);
  if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { walk(v[k], fn, p + '.' + k); });
}
function sanitizerChecks() {
  var raw = hostileDoc();
  var d = run('eflSanitizeSavedDoc')(raw);
  eq('clean: name stays text', d.name, SCRIPT);
  eq('clean: sex whitelisted', d.sex, null);
  eq('clean: noFront must be true', d.noFront, false);
  eq('clean: createdAt without toMillis or numeric seconds dropped', d.createdAt, null);
  eq('clean: only the six checks', Object.keys(d.issues).sort(), ['armAngle', 'armsCrossing', 'hipDrop', 'kneeValgus', 'torsoPosition']);
  eq('clean: hip drop', d.issues.hipDrop, { detected: true, severity: 'mild', details: XSS, sideSev: { L: 'mild', R: null } });
  eq('clean: arms crossing noun and sideMeasured dropped', d.issues.armsCrossing, { detected: true, severity: 'notable', details: '', sideSev: { L: 'notable', R: null } });
  eq('clean: torso cue key dropped', d.issues.torsoPosition, { detected: true, severity: 'mild', details: '' });
  eq('clean: knee valgus "true" + bad severity is no finding', [d.issues.kneeValgus.detected, d.issues.kneeValgus.severity, d.issues.kneeValgus.views], [false, null, { L: null, R: 'back' }]);
  eq('clean: arm angle object severity is no finding', d.issues.armAngle.detected, false);
  eq('clean: only known phases', Object.keys(d.phases).sort(), ['l_foot', 'mid', 'mid_back_l', 'mid_front_l', 'r_foot']);
  eq('clean: l_foot', d.phases.l_foot, { t: 0, detected: true, quality: null, metrics: { nearElbow: 88 } });
  eq('clean: r_foot metrics not an object', d.phases.r_foot, { t: 1.2, detected: true, quality: null });
  eq('clean: mid keeps sideView false', d.phases.mid.sideView, false);
  var f = d.phases.mid_front_l.frontBackMetrics;
  eq('clean: front/back enums and numbers', [f.stanceSide, f.hipDropRef, f.hipDropDeg, f.lKneeValgusDeg, f.lWristCross, f.avgConfidence], [null, null, null, 5, null, null]);
  eq('clean: back phase keeps no side metrics', 'metrics' in d.phases.mid_back_l, false);
  eq('clean: idempotent', JSON.stringify(run('eflSanitizeSavedDoc')(d)), JSON.stringify(d));
  eq('clean: the raw doc is untouched', raw.issues.hipDrop.sideTagLabel, XSS);
  eq('clean: not an object', run('eflSanitizeSavedDoc')(XSS), { name: '', date: '', createdAt: null, sex: null, noFront: false, phases: null, issues: {} });
  // Every value left is a boolean, a finite number, null, or one of the allowed words; only name, date and
  // details hold free text.
  var allowed = ['mild', 'notable', 'arm', 'side', 'torsoUpright', 'torsoLean', 'front', 'back', 'left', 'right', 'L', 'R', 'tilt-corrected', 'trunk', 'strong', 'fair', 'weak', 'male', 'female'];
  var bad = [];
  walk(d, function (v, p) {
    if (typeof v === 'number' && !isFinite(v)) bad.push(p);
    if (typeof v === 'string' && !/\.(name|date|details)$/.test(p) && allowed.indexOf(v) < 0) bad.push(p + '=' + v);
  }, 'doc');
  eq('clean: nothing else survives', bad, []);
  // A legit doc passes unchanged in substance.
  var n = run('eflSanitizeSavedDoc')(normalDoc('Track', '2026-10-01'));
  eq('clean: normal doc keeps its findings', [n.issues.hipDrop.detected, n.issues.hipDrop.severity, n.phases.l_foot.metrics.leadFoot, n.phases.mid_front_l.frontBackMetrics.stanceSide], [true, 'mild', 0.1, 'left']);
}

// ── 2. the sinks, with hostile docs ──
function setDocs(list) {
  store.docs = {};
  list.forEach(function (d) { store.docs['users/u_test/analyses/' + d.id] = d.data; });
}
async function sinkChecks() {
  freshDom();
  run('currentUser = {uid: "u_test"}; isViewingSaved = false; phases = {}; lastIssues = null;');
  setDocs([{ id: 'h1', data: hostileDoc() }, { id: BREAK, data: Object.assign(hostileDoc(), { name: BREAK }) }, { id: 'n1', data: normalDoc('Track', '2026-10-01') }]);
  await run('loadAnalysesList()');
  var list = html('ma-list');
  noRaw('saved list', list);
  has('saved list: names shown escaped', list, '&quot;&gt;&lt;script&gt;');
  has('saved list: id escaped in data-id', list, 'data-id="x&quot; onmouseover=&quot;alert(1)"');
  eq('saved list: items cleaned on the way in', run('savedAnalysesList.every(function(i){ return i.data.sex === null || i.data.sex === "female"; })'), true);

  // open the hostile session
  auth.pass = true;
  await run('viewSavedAnalysis("h1")');
  ['report-issues-grid', 'report-details', 'fb-summary', 'anomaly-banner'].forEach(function (id) { noRaw('saved view ' + id, html(id)); });
  var summary = Object.keys(els).filter(function (k) { return /^sc-/.test(k); }).map(function (k) { return els[k].innerHTML; }).join('');
  noRaw('saved view summary cells', summary);
  var grid = html('report-issues-grid');
  has('saved view: hip drop side tag uses fixed words', grid, 'Left side');
  lacks('saved view: stored noun never shown', grid, 'onerror');
  has('saved view: front/back table stance side from the column', html('fb-summary'), '<span class="sv">Left</span>');
  eq('saved view: sex whitelisted', run('selectedSex'), null);
  eq('saved view: name as text', els['saved-view-name'].textContent, SCRIPT);

  // Compare: hostile vs normal, with a pass
  freshDom();
  run('openCompare("h1", "n1")');
  noRaw('compare picker', html('compare-picker'));
  noRaw('compare results', html('compare-results'));
  has('compare: names escaped in the table head', html('compare-results'), '&quot;&gt;&lt;script&gt;');
}

// ── 3. the report on screen: Not measured and the side tag ──
function screenChecks() {
  freshDom();
  run('eflNoFront = false; selectedSex = "male"; isViewingSaved = true;');
  // An old result (no flags) with no front/back readings: those three checks were not measured.
  run('phases = ' + JSON.stringify({ l_foot: { metrics: { trunk: 9, leadFoot: 0.1 }, sideView: true }, r_foot: { metrics: { trunk: 9, leadFoot: 0.1 }, sideView: true },
    l_toe: { metrics: { trunk: 9, nearElbow: 80 }, sideView: true }, mid_front_l: { frontBackMetrics: { hipDropDeg: null } }, mid_front_r: {} }) + ';');
  var old = { overstriding: { detected: false }, hipDrop: { detected: false }, armsCrossing: { detected: false }, torsoPosition: { detected: false }, armAngle: { detected: false }, kneeValgus: { detected: false } };
  run('renderReport(' + JSON.stringify(old) + ')');
  var g = html('report-issues-grid');
  has('screen, old result: 3 of 6 not run', g, '3 of 6 checks couldn&rsquo;t be run');
  eq('screen, old result: three Not measured badges', g.split('>Not measured<').length - 1, 3);
  // measured flags are believed over the phases
  run('renderReport(' + JSON.stringify({ overstriding: { detected: false, measured: false }, hipDrop: { detected: false, measured: true }, armsCrossing: { detected: false, measured: true },
    torsoPosition: { detected: false, measured: true }, armAngle: { detected: false, measured: true }, kneeValgus: { detected: false, measured: true } }) + ')');
  g = html('report-issues-grid');
  has('screen, flags: overstriding not measured though phases have it', g, '1 of 6 checks couldn&rsquo;t be run');
  has('screen, flags: names the foot-strike frames', g, 'the L and R foot-strike frames had no usable measurement');
  // arms crossing: the right arm was not measured
  var arms = { detected: true, severity: 'mild', sideSev: { L: 'mild', R: null }, sideTagLabel: 'arm', measured: true, sideMeasured: { L: true, R: false } };
  run('renderReport(' + JSON.stringify({ armsCrossing: arms }) + ')');
  g = html('report-issues-grid');
  lacks('screen: never "Left arm only" when the right arm was not measured', g, 'Left arm only');
  has('screen: says the right arm was not measured', g, 'Left arm · right not measured');
  arms.sideMeasured.R = true;
  run('renderReport(' + JSON.stringify({ armsCrossing: arms }) + ')');
  has('screen: "Left arm only" when the right arm was measured clear', html('report-issues-grid'), 'Left arm only');
  ok('screen: eflCheckMeasured uses the flag', run('eflCheckMeasured("armsCrossing", {detected:false, measured:false})') === false &&
    run('eflCheckMeasured("hipDrop", {detected:false, measured:true})') === true);
  run('isViewingSaved = false;');
}

// ── 4. Compare: Not measured, and the paywall ──
async function compareChecks() {
  freshDom();
  run('currentUser = {uid: "u_test"};');
  // A has hip drop Mild; B is an old doc with no front/back frames: hip drop not measured there.
  setDocs([{ id: 'a', data: normalDoc('Track', '2026-10-01', { ts: 1 }) }, { id: 'b', data: normalDoc('Tread', '2026-11-01', { ts: 2, noFronts: true }) }]);
  await run('loadAnalysesList()');
  auth.pass = true;
  run('openCompare("a", "b")');
  var r = html('compare-results');
  has('compare, pass: Not measured badge', r, 'cmp-unmeasured');
  lacks('compare, pass: no Improved from an unmeasured check', r, 'Improved');
  has('compare, pass: not compared', r, 'Not compared');
  has('compare, pass: verdicts shown', r, 'esl-badge--warn">Mild');
  lacks('compare, pass: no unlock prompt', r, 'Unlock your comparison');
  has('compare, pass: angle table', r, 'Angle measurements detail');
  // without a pass
  auth.pass = false;
  run('runCompare()');
  r = html('compare-results');
  has('compare, no pass: unlock prompt', r, 'Unlock your comparison');
  has('compare, no pass: unlock button starts checkout from itself', r, 'onclick="startPassCheckout(this)"');
  has('compare, no pass: the grid is blurred', r, 'compare-grid paywall-blur');
  ['Mild', 'Notable', 'Not measured', 'Improved', 'Worsened', '>Clear<', 'Same'].forEach(function (w) { lacks('compare, no pass: no verdict "' + w + '" in the page', r, w); });
  has('compare, no pass: the angle table stays', r, 'Angle measurements detail');
  has('compare, no pass: angle values stay', r, '+0.10');
  has('compare, no pass: the PDF still says it needs a pass', r, 'Requires an active 90-day pass');
  // the pass arrives while Compare is open: it redraws unblurred
  els['compare-overlay'].classList.add('open');
  auth.pass = true;
  run('applyPaywallState()');
  lacks('compare: pass granted while open: redrawn without the prompt', html('compare-results'), 'Unlock your comparison');
  els['compare-overlay'].classList.remove('open');
  // a frame that was not a side view shows no values in the angle table
  var nsv = normalDoc('NSV', '2026-11-05', { ts: 3 }); nsv.phases.l_foot.sideView = false; nsv.phases.l_foot.metrics.leadFoot = 0.77;
  setDocs([{ id: 'a', data: normalDoc('Track', '2026-10-01', { ts: 1 }) }, { id: 'c', data: nsv }]);
  await run('loadAnalysesList()');
  run('openCompare("a", "c")');
  lacks('compare: a not-side-view frame shows no value', html('compare-results'), '+0.77');
}

// ── 5. saving: one builder, sideView, the saved flag ──
function livePhases() {
  return {
    l_foot: { key: 'l_foot', detected: true, t: 1, kps: [{}], sideView: true, metrics: { trunk: 9, leadFoot: 0.1, leadKnee: 160, lKnee: 160, junk: 1 } },
    r_foot: { key: 'r_foot', detected: true, t: 1.4, kps: [{}], sideView: false, metrics: { trunk: 8, rFoot: 0.2 } },
    l_toe: { key: 'l_toe', detected: true, t: 1.2, kps: [{}], noPose: true, sideView: true, metrics: { trunk: 9, trailHip: 160 } },
    r_toe: { key: 'r_toe', detected: false, t: 0 },
    mid: { key: 'mid', detected: true, t: 1.3, kps: [{}], sideView: true, metrics: { trunk: 10, plantKnee: 140 } },
    mid_front_l: { key: 'mid_front_l', detected: true, t: 2, kps: [{}], sideView: false, metrics: { hipDropDeg: 4 }, frontBackMetrics: { hipDropDeg: 4, stanceSide: 'left' } },
    mid_back_l: { key: 'mid_back_l', detected: true, t: 2.2, kps: [{}], sideView: false, frontBackMetrics: { hipDropDeg: 5 } }
  };
}
async function saveChecks() {
  freshDom();
  run('eflNoFront = false; selectedSex = "female"; currentUser = {uid: "u_test"}; isViewingSaved = false; lastIssues = null;');
  run('phases = ' + JSON.stringify(livePhases()) + ';');
  var p = run('eflBuildSavedPhases()');
  eq('save: side phase records sideView true', [p.l_foot.sideView, p.l_foot.metrics], [true, { trunk: 9, leadKnee: 160, leadFoot: 0.1 }]);
  eq('save: not a side view recorded with its metrics', [p.r_foot.sideView, p.r_foot.metrics], [false, { trunk: 8 }]);
  eq('save: a phase with no pose keeps no readings', [p.l_toe.detected, 'metrics' in p.l_toe, p.l_toe.quality], [true, false, null]);
  eq('save: undetected phase left out', 'r_toe' in p, false);
  eq('save: front phase: readings, no sideView', [p.mid_front_l.frontBackMetrics.hipDropDeg, 'sideView' in p.mid_front_l, 'metrics' in p.mid_front_l], [4, false, false]);
  // Save: the doc id becomes the saved flag
  els['save-name'] = new FakeEl('save-name'); els['save-name'].value = 'Tempo run';
  els['save-date'] = new FakeEl('save-date'); els['save-date'].value = '2026-11-20';
  store.adds = []; store.docs = {};
  await run('saveAnalysis()');
  eq('save: one write', store.adds.length, 1);
  var saved = store.adds[0].data;
  eq('save: name, date, autosave flag', [saved.name, saved.date, 'autosave' in saved], ['Tempo run', '2026-11-20', false]);
  eq('save: run marked saved with the new doc id', run('window.__eflSavedThisRun'), Object.keys(store.docs)[0].split('/').pop());
  eq('save: sideView stored', saved.phases.r_foot.sideView, false);
  ok('save: issues computed when not completed', saved.issues && typeof saved.issues.overstriding === 'object');
  eq('save: status', els['save-status'].textContent, 'Saved successfully!');
  // reopening restores sideView, and an old doc without the flag reads as before
  setDocs([{ id: 's1', data: saved }, { id: 'o1', data: normalDoc('Old', '2026-09-01') }]);
  await run('loadAnalysesList()');
  await run('viewSavedAnalysis("s1")');
  eq('open: sideView restored from the doc', [run('phases.r_foot.sideView'), run('phases.l_foot.sideView')], [false, true]);
  eq('open: the not-side-view phase is unusable', run('eflPhaseUsable(PHASE_DEFS[1])'), false);
  has('open: the summary table marks the not-side-view phase', els['sc-r_foot-trunk'] ? els['sc-r_foot-trunk'].innerHTML : '', 'needs side view');
  lacks('open: and shows none of its angles', els['sc-r_foot-trunk'] ? els['sc-r_foot-trunk'].innerHTML : '', '+8.0');
  await run('viewSavedAnalysis("o1")');
  eq('open: old doc without the flag: as before', run('phases.r_foot.sideView'), true);
  run('isViewingSaved = false; currentSavedId = null;');
}

// ── 6. checkout: act-as, reuse, naming, snapshots ──
async function checkoutChecks() {
  freshDom();
  idbState.dbs = {}; idbState.mode = 'ok'; idbState.writes = 0;
  run('eflNoFront = false; currentUser = {uid: "u_test"}; isViewingSaved = false; currentSavedId = null; window.__eflSavedThisRun = false; lastIssues = null;');
  run('phases = ' + JSON.stringify(livePhases()) + ';');
  localStore.clear();

  // act-as: refused before anything is written
  auth.acting = true; auth.calls = []; auth.toasts = []; store.adds = []; captureCalls = 0;
  await run('startPassCheckout()');
  eq('act-as: nothing written to the athlete', store.adds.length, 0);
  eq('act-as: no checkout', auth.calls.filter(function (c) { return Array.isArray(c); }).length, 0);
  eq('act-as: no frames captured or stored', [captureCalls, idbState.writes], [0, 0]);
  eq('act-as: no resume id', localStore.has('esformlab_resume_id'), false);
  has('act-as: the shared refusal wording', auth.toasts.join(' '), 'purchases always go to your own account');
  eq('act-as: no second message', alerts.length, 0);
  auth.acting = false;

  // a new autosave: typed name and date
  els['save-name'] = new FakeEl('save-name'); els['save-name'].value = '  Hill reps ';
  els['save-date'] = new FakeEl('save-date'); els['save-date'].value = '2026-11-19';
  auth.calls = []; store.adds = []; store.docs = {};
  await run('startPassCheckout()');
  eq('autosave: one write', store.adds.length, 1);
  var a = store.adds[0].data;
  eq('autosave: typed name and date', [a.name, a.date, a.autosave], ['Hill reps', '2026-11-19', true]);
  eq('autosave: same builder as Save (sideView kept)', a.phases.r_foot.sideView, false);
  var newId = Object.keys(store.docs)[0].split('/').pop();
  eq('autosave: resume id', localStore.get('esformlab_resume_id'), newId);
  eq('autosave: run marked saved', run('window.__eflSavedThisRun'), newId);
  eq('autosave: checkout started after', auth.calls.filter(function (c) { return Array.isArray(c); }).length, 1);
  var snap = snapMap().get('u_test/' + newId);
  ok('autosave: frames kept locally under uid/docId', snap && snap.images && snap.images.l_foot === 'data:image/jpeg;base64,AAAA' && typeof snap.savedAt === 'number', snap);
  eq('autosave: only phase keys with image data kept', Object.keys(snap.images).sort(), ['l_foot', 'mid_back_l']);

  // the same run again: reused, not saved twice
  store.adds = []; auth.calls = [];
  await run('startPassCheckout()');
  eq('reuse: no second doc', store.adds.length, 0);
  eq('reuse: resumes the saved doc', localStore.get('esformlab_resume_id'), newId);
  eq('reuse: checkout started', auth.calls.filter(function (c) { return Array.isArray(c); }).length, 1);

  // Save then unlock: the Save's doc is reused
  run('window.__eflSavedThisRun = "saved42";');
  store.adds = [];
  await run('startPassCheckout()');
  eq('save then unlock: no new doc', store.adds.length, 0);
  ok('save then unlock: frames kept for the saved doc', snapMap().has('u_test/saved42'));

  // nothing typed: a dated default, never "Pre-checkout autosave"
  run('window.__eflSavedThisRun = false;');
  els['save-name'].value = ''; els['save-date'].value = '';
  store.adds = [];
  await run('startPassCheckout()');
  var today = run('eflLocalISODate(new Date())');
  eq('default name: Session <today>', [store.adds[0].data.name, store.adds[0].data.date], ['Session ' + today, today]);

  // IndexedDB failures never stop checkout
  for (var mode of ['throw', 'error']) {
    idbState.mode = mode; run('window.__eflSavedThisRun = false;'); auth.calls = []; store.adds = [];
    await run('startPassCheckout()');
    eq('IndexedDB ' + mode + ': still saved and checked out', [store.adds.length, auth.calls.filter(function (c) { return Array.isArray(c); }).length], [1, 1]);
  }
  run('var __idb = indexedDB; indexedDB = undefined;');
  run('window.__eflSavedThisRun = false;'); auth.calls = [];
  await run('startPassCheckout()');
  eq('no IndexedDB at all: still checked out', auth.calls.filter(function (c) { return Array.isArray(c); }).length, 1);
  run('indexedDB = __idb;');
  idbState.mode = 'ok';
  captureImpl = function () { return Promise.reject(new Error('decode failed')); };
  run('window.__eflSavedThisRun = false;'); auth.calls = [];
  await run('startPassCheckout()');
  eq('frame capture fails: still checked out', auth.calls.filter(function (c) { return Array.isArray(c); }).length, 1);
  captureImpl = null;
  // a hung capture or IndexedDB gives up after the timeout
  var t0 = Date.now();
  var v = await run('eflWithTimeout(new Promise(function(){}), 30, "gave up")');
  ok('a hung step gives up after its timeout', v === 'gave up' && Date.now() - t0 < 1000);
  // a failed autosave write: checkout still goes ahead, without a resume id
  store.failAdd = true; run('window.__eflSavedThisRun = false;'); auth.calls = []; localStore.clear();
  await run('startPassCheckout()');
  eq('autosave write fails: checkout still starts, no resume id', [auth.calls.filter(function (c) { return Array.isArray(c); }).length, localStore.has('esformlab_resume_id')], [1, false]);
  store.failAdd = false;
  // the handled act-as error from the shared module is not shown twice
  alerts = [];
  var e = new Error('Purchases and billing are unavailable while acting as another user.'); e.handled = true;
  esLabs.startPassCheckout = function () { return Promise.reject(e); };
  run('window.__eflSavedThisRun = "x1";');
  await run('startPassCheckout()');
  eq('a refusal the shared module showed is not alerted again', alerts.length, 0);
  esLabs.startPassCheckout = function (o) { auth.calls.push(['checkout', o]); return Promise.resolve(); };
}

// ── 7. snapshots: opening, pruning, deleting, expiry ──
async function snapshotChecks() {
  idbState.dbs = {}; idbState.mode = 'ok';
  freshDom();
  run('currentUser = {uid: "u_test"}; isViewingSaved = false;');
  setDocs([{ id: 'd1', data: normalDoc('One', '2026-11-01') }, { id: 'd2', data: normalDoc('Two', '2026-11-02') }]);
  await run('loadAnalysesList()');
  await run('eflSnapPut("u_test", "d1", {l_foot: "data:image/jpeg;base64,AAAA"})');
  await run('viewSavedAnalysis("d1")');
  await wait(30);
  eq('open: the snapshot is offered for that doc', run('window.eflSavedFrameImages'), { docId: 'd1', images: { l_foot: 'data:image/jpeg;base64,AAAA' } });
  await run('viewSavedAnalysis("d2")');
  await wait(30);
  eq('open: none for a doc without one', run('window.eflSavedFrameImages'), null);
  await run('eflSnapPut("other_user", "d2", {l_foot: "data:image/jpeg;base64,CCCC"})');
  await run('viewSavedAnalysis("d2")');
  await wait(30);
  eq('open: another user’s snapshot is never used', run('window.eflSavedFrameImages'), null);
  idbState.mode = 'hang';
  await run('viewSavedAnalysis("d1")');
  eq('open: a hung IndexedDB does not stop opening', [run('currentSavedId'), run('window.eflSavedFrameImages')], ['d1', null]);
  idbState.mode = 'ok';
  // prune: at most 5, none older than 30 days
  var now = Date.now(), day = 86400000;
  var entries = [];
  for (var i = 0; i < 7; i++) entries.push({ key: 'u/k' + i, savedAt: now - i * 1000 });
  entries.push({ key: 'u/old', savedAt: now - 31 * day });
  entries.push({ key: 'u/bad', savedAt: 'x' });
  eq('prune plan: oldest beyond 5 and stale ones', run('eflSnapPrunePlan')(entries, now).sort(), ['u/bad', 'u/k5', 'u/k6', 'u/old']);
  idbState.dbs = {};
  for (var j = 0; j < 7; j++) { await run('eflSnapPut("u_test", "p' + j + '", {mid: "data:image/png;base64,QQ"})'); await wait(2); }
  eq('store: keeps the newest 5', Array.from(snapMap().keys()).sort(), ['u_test/p2', 'u_test/p3', 'u_test/p4', 'u_test/p5', 'u_test/p6']);
  var m = snapMap(); var e = m.get('u_test/p6'); e.savedAt = now - 31 * day; m.set('u_test/p6', e);
  eq('store: a snapshot older than 30 days is not used', await run('eflSnapGet("u_test", "p6")'), null);
  eq('store: and is deleted', snapMap().has('u_test/p6'), false);
  // deleting the saved session deletes its snapshot and the saved flag
  await run('eflSnapPut("u_test", "d1", {l_foot: "data:image/jpeg;base64,AAAA"})');
  run('window.__eflSavedThisRun = "d1";');
  await run('deleteAnalysis("d1")');
  await wait(30);
  eq('delete: snapshot gone', snapMap().has('u_test/d1'), false);
  eq('delete: a later checkout does not resume the deleted doc', run('window.__eflSavedThisRun'), false);
  eq('delete: Firestore delete', store.deletes.slice(-1), ['users/u_test/analyses/d1']);
  ok('snapshots are never written to Firestore', store.adds.every(function (x) { return !JSON.stringify(x.data).match(/base64/); }));
}

// ── 8. a different user, or sign-out: reload ──
async function authChecks() {
  var cb = auth.cb;
  idbState.mode = 'ok';
  // the listener's own state, fresh per scenario
  async function seq(uids) {
    run('eflAuthUid = undefined;');
    reloads = 0;
    for (var u of uids) { cb(u ? { uid: u } : null); await wait(15); }
    return reloads;
  }
  eq('first sign-in from the initial null: no reload', await seq([null, 'A']), 0);
  eq('the same uid again (repeat notification): no reload', await seq([null, 'A', 'A', 'A']), 0);
  eq('signed in at load, then the same uid: no reload', await seq(['A', 'A']), 0);
  eq('sign-out: reload', await seq([null, 'A', null]), 1);
  eq('another account: reload', await seq(['A', 'B']), 1);
  eq('act-as start or stop (effective uid changes): reload', await seq(['ADMIN', 'ATHLETE']), 1);
  eq('signed out throughout: no reload', await seq([null, null]), 0);
  // sign-out clears every local snapshot first, and nothing more can be saved
  idbState.dbs = {};
  await run('eflSnapPut("A", "d9", {l_foot: "data:image/jpeg;base64,AAAA"})');
  run('eflAuthUid = undefined;'); reloads = 0;
  cb({ uid: 'A' }); await wait(10);
  cb(null);
  eq('sign-out: no user while the reload is pending', run('currentUser'), null);
  await wait(40);
  eq('sign-out: snapshots cleared, then reload', [snapMap().size, reloads], [0, 1]);
  // a hung IndexedDB still reloads (after the 1.5 s cap)
  idbState.mode = 'hang';
  run('eflAuthUid = undefined;'); reloads = 0;
  cb({ uid: 'A' }); await wait(5); cb(null);
  await wait(1700);
  eq('sign-out with a hung IndexedDB: still reloads', reloads, 1);
  idbState.mode = 'ok';
}

(async function () {
  try {
    sanitizerChecks();
    await sinkChecks();
    screenChecks();
    await compareChecks();
    await saveChecks();
    await checkoutChecks();
    await snapshotChecks();
    await authChecks();
  } catch (e) {
    console.log('  FAIL threw: ' + (e && e.stack || e));
    process.exit(1);
  }
  console.log('saved-analyses: ' + (checks - failures) + ' of ' + checks + ' checks passed');
  process.exit(failures ? 1 : 0);
})();
