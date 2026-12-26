// ════════════════════════════════════════════════════════════════
// esformlab/saved-analyses.test.js
//
// Saved sessions, Compare and checkout on the page, in node:
//   - every saved doc is cleaned before anything shows it, and hostile
//     docs (script tags, onerror attributes, objects for strings,
//     NaN/Infinity/strings for numbers) never reach the HTML raw: the
//     list, the saved-session report, the front/back table, the summary
//     table, the Compare picker and grid;
//   - "Not measured" and the side tag on screen; the teaser banner says
//     "some checks couldn't run" only when one did not; the summary
//     table says "not measured" for an angle an analyzed frame lacks;
//     Compare without a pass blurs the verdicts behind the unlock prompt;
//   - Save and the pre-checkout autosave share one phase-entry builder
//     that records sideView; opening a session restores it; Save marks
//     the run saved with the new doc id;
//   - a saved doc records the detection that found its phases (detector:
//     'v2' | 'v1', from EslScanV2.detectorUsed()), and a reopened doc keeps it;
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
// Waits for an effect, not a fixed time: resolves true once pred() holds, false at the deadline.
async function until(pred, ms) {
  var end = Date.now() + (ms || 5000);
  while (!pred()) { if (Date.now() > end) return false; await wait(5); }
  return true;
}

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
var auth = { cb: null, initial: null, acting: false, pass: false, calls: [], toasts: [], ready: null };
var esLabs = {
  db: fakeDb,
  firebase: firebase,
  get user() { return null; },
  onAuthChange: function (cb) { auth.cb = cb; cb(auth.initial); return function () {}; },
  // resolved by the test (auth.ready(user)) to stand for Firebase reporting the session
  whenAuthReady: function () { return new Promise(function (r) { auth.ready = r; }); },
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
var winListeners = {};
var sessStore = new Map();
function fireWindow(type, ev) { (winListeners[type] || []).forEach(function (fn) { fn(ev); }); }
var ctx = {
  console: console, document: document, firebase: firebase, esLabs: esLabs, indexedDB: fakeIDB, structuredClone: structuredClone,
  setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, URLSearchParams: URLSearchParams,
  localStorage: { getItem: function (k) { return localStore.has(k) ? localStore.get(k) : null; }, setItem: function (k, v) { localStore.set(k, String(v)); }, removeItem: function (k) { localStore.delete(k); } },
  history: { state: null, replaceState: function () {} },
  location: { search: '', href: 'https://example.test/esformlab/', origin: 'https://example.test', pathname: '/esformlab/', hash: '', reload: function () { reloads++; } },
  alert: function (m) { alerts.push(m); }, confirm: function () { return true; },
  addEventListener: function (t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); },
  sessionStorage: { getItem: function (k) { return sessStore.has(k) ? sessStore.get(k) : null; }, setItem: function (k, v) { sessStore.set(k, String(v)); }, removeItem: function (k) { sessStore.delete(k); } },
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

// ── 3b. the locked teaser banner: never "Clean run" when a check could not run ──
function bannerChecks() {
  freshDom();
  run('eflNoFront = false; selectedSex = "male"; isViewingSaved = false;');
  // every phase usable; the front frames have no wrist readings
  function allUsable(wrist) {
    var out = {};
    run('PHASE_DEFS').forEach(function (d) {
      out[d.key] = d.videoKey === 'side'
        ? { key: d.key, detected: true, sideView: true, metrics: { trunk: 12, leadFoot: 0.05, nearElbow: 80, leadKnee: 160 } }
        : { key: d.key, detected: true, frontBackMetrics: { hipDropDeg: 3, lWristCross: wrist, rWristCross: wrist, lKneeValgusDeg: 2, rKneeValgusDeg: 2, avgConfidence: 0.7, stanceSide: d.side } };
      if (!out[d.key].metrics) out[d.key].metrics = out[d.key].frontBackMetrics;
    });
    return out;
  }
  function strip(h) { return String(h).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  run('phases = ' + JSON.stringify(allUsable(null)) + ';');
  var issues = run('detectIssues()');
  eq('banner setup: arms crossing not measured, every phase usable', [issues.armsCrossing.measured, run('eflUnusablePhaseCount()')], [false, 0]);
  run('renderReport(' + JSON.stringify(issues) + ')');
  var b = html('anomaly-banner');
  lacks('banner: no "Clean run" with a check that could not run', b, 'Clean run');
  has('banner: says how many checks could not run, as the grid does', b, '<em>1</em> of 6 checks couldn&rsquo;t be run');
  has('banner: the grid agrees', html('report-issues-grid'), '1 of 6 checks couldn&rsquo;t be run');
  ok('banner: warn tone', /\bwarn\b/.test(els['anomaly-banner'].className), els['anomaly-banner'].className);
  // every check measured, nothing found: the clean-run teaser as before
  run('phases = ' + JSON.stringify(allUsable(0.01)) + ';');
  issues = run('detectIssues()');
  run('renderReport(' + JSON.stringify(issues) + ')');
  has('banner: all measured and clear: "Clean run"', strip(html('anomaly-banner')), 'Clean run');
  // a finding plus an unmeasured check: the note counts checks
  run('phases = ' + JSON.stringify(allUsable(null)) + ';');
  var found = run('detectIssues()');
  found.overstriding = { detected: true, severity: 'mild', measured: true, details: 'made up' };
  run('renderReport(' + JSON.stringify(found) + ')');
  b = html('anomaly-banner');
  has('banner: one issue', strip(b), '1 issue detected');
  has('banner: and a note that 1 of 6 checks could not run', b, 'Note: 1 of 6 checks couldn&rsquo;t be run.');
  // an unknown severity is not a finding on the banner either (as in the grid)
  run('renderReport(' + JSON.stringify(Object.assign({}, issues, { hipDrop: { detected: true, severity: 'huge', measured: true } })) + ')');
  has('banner: an unknown severity is no finding', strip(html('anomaly-banner')), 'Clean run');
  // no front clip: arms crossing is not one of the checks (5 of them)
  run('eflNoFront = true;');
  var nf = allUsable(null);
  Object.keys(nf).forEach(function (k) { if (/^mid_front_/.test(k)) delete nf[k]; });
  run('phases = ' + JSON.stringify(nf) + ';');
  issues = run('detectIssues()');
  run('renderReport(' + JSON.stringify(issues) + ')');
  has('banner, no front clip: arms crossing is not counted', strip(html('anomaly-banner')), 'Clean run');
  run('eflNoFront = false;');

  // a phase with no usable frame while every check still ran from the other views: the
  // banner names the phase, never "some checks couldn't run" (the grid and the PDF grade all)
  var noBackR = allUsable(0.01);
  delete noBackR.mid_back_r;
  run('phases = ' + JSON.stringify(noBackR) + ';');
  issues = run('detectIssues()');
  eq('banner, no R back frame: 1 unusable, every check measured on both sides',
    [run('eflUnusablePhaseCount()'), run('eflUnmeasuredChecks')(issues).length, run('eflOneSidedChecks')(issues).length], [1, 0, 0]);
  found = JSON.parse(JSON.stringify(issues));
  found.overstriding = { detected: true, severity: 'mild', measured: true, details: 'made up' };
  found.hipDrop = { detected: true, severity: 'mild', measured: true, details: 'made up', sideSev: { L: 'mild', R: null } };
  run('renderAnomalyBanner(' + JSON.stringify(found) + ')');
  b = html('anomaly-banner');
  has('banner, 2 issues + 1 unusable phase: headline', strip(b), '2 issues detected');
  has('banner, 2 issues + 1 unusable phase: names the phase', b, 'Note: 1 of 9 phases have no usable frame.</span>');
  lacks('banner, 2 issues + 1 unusable phase: no "couldn\'t run"', b, 'couldn&rsquo;t');
  run('renderAnomalyBanner(' + JSON.stringify(issues) + ')');
  b = html('anomaly-banner');
  has('banner, clear + 1 unusable phase: names the phase', b, 'Your scan is incomplete &mdash; <em>1</em> of 9 phases have no usable frame');
  has('banner, clear + 1 unusable phase: every check ran', b, 'Every check still ran from the other frames.');
  lacks('banner, clear + 1 unusable phase: no "couldn\'t run"', b, 'couldn&rsquo;t');
  lacks('banner, clear + 1 unusable phase: no "not a clean result"', b, 'clean result');
  // the same phase missing plus a check that could not run: that is still said
  noBackR = allUsable(null);
  delete noBackR.mid_back_r;
  run('phases = ' + JSON.stringify(noBackR) + ';');
  issues = run('detectIssues()');
  run('renderAnomalyBanner(' + JSON.stringify(issues) + ')');
  has('banner, clear + 1 unusable + 1 unmeasured: some checks could not run', html('anomaly-banner'), 'Some checks couldn&rsquo;t run');
  found = JSON.parse(JSON.stringify(issues));
  found.overstriding = { detected: true, severity: 'mild', measured: true, details: 'made up' };
  run('renderAnomalyBanner(' + JSON.stringify(found) + ')');
  has('banner, issue + 1 unusable + 1 unmeasured: the note says so', html('anomaly-banner'), 'Note: 1 of 9 phases have no usable frame, so some checks couldn&rsquo;t run.');
  // no front clip and no R back frame: hip drop and knee valgus read the left leg only
  run('eflNoFront = true;');
  nf = allUsable(null);
  Object.keys(nf).forEach(function (k) { if (/^mid_front_/.test(k) || k === 'mid_back_r') delete nf[k]; });
  run('phases = ' + JSON.stringify(nf) + ';');
  issues = run('detectIssues()');
  eq('banner, no front, no R back: one-sided checks', run('eflOneSidedChecks')(issues).sort(), ['hipDrop', 'kneeValgus']);
  run('renderAnomalyBanner(' + JSON.stringify(issues) + ')');
  b = html('anomaly-banner');
  has('banner, no front, no R back: names the phase', b, '<em>1</em> of 7 phases have no usable frame');
  has('banner, no front, no R back: one side only', b, 'Every check still ran, but some on one side only.');
  lacks('banner, no front, no R back: no "couldn\'t run"', b, 'couldn&rsquo;t');
  found = JSON.parse(JSON.stringify(issues));
  found.overstriding = { detected: true, severity: 'notable', measured: true, details: 'made up' };
  run('renderAnomalyBanner(' + JSON.stringify(found) + ')');
  has('banner, issue, no front, no R back: the note says one side only', html('anomaly-banner'), 'Note: 1 of 7 phases have no usable frame, so some checks ran on one side only.');
  run('eflNoFront = false;');
}

// ── 3c. the summary table: "not analyzed" only for a phase with no analysis ──
function summaryTableChecks() {
  freshDom();
  run('eflNoFront = false; isViewingSaved = false;');
  run('phases = ' + JSON.stringify({
    l_foot: { key: 'l_foot', label: 'L foot strike', side: 'left', detected: true, sideView: true, metrics: { trunk: 9, leadKnee: 160, leadHip: 150, leadFoot: 0.1 } },
    r_foot: { key: 'r_foot', label: 'R foot strike', side: 'right', detected: true }
  }) + ';');
  run('buildSummaryTable()');
  var body = els['summary-table'].querySelector('tbody').innerHTML;
  has('summary: a phase not analyzed yet says so', body, 'id="sc-r_foot-nearElbow"><span class="sv na pending">not analyzed</span>');
  run('updateSummaryCol("l_foot"); updateSummaryCol("r_foot");');
  var elbow = els['sc-l_foot-nearElbow'] ? els['sc-l_foot-nearElbow'].innerHTML : '';
  has('summary: an analyzed frame without the elbow: not measured', elbow, '>not measured<');
  has('summary: with the reason on hover', elbow, 'title="Not measured in this frame: the joint was not clearly visible"');
  lacks('summary: never "not analyzed" for an analyzed frame', elbow, 'not analyzed');
  has('summary: its measured angles still show', els['sc-l_foot-leadKnee'] ? els['sc-l_foot-leadKnee'].innerHTML : '', '160');
  eq('summary: the phase with no analysis is left as built', 'sc-r_foot-nearElbow' in els, false);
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
  has('open: the summary table marks the not-side-view phase as the legend does', els['sc-r_foot-trunk'] ? els['sc-r_foot-trunk'].innerHTML : '', 'class="sv na warn"');
  has('open: in the legend’s words', els['sc-r_foot-trunk'] ? els['sc-r_foot-trunk'].innerHTML : '', '>side view needed<');
  lacks('open: and shows none of its angles', els['sc-r_foot-trunk'] ? els['sc-r_foot-trunk'].innerHTML : '', '+8.0');
  await run('viewSavedAnalysis("o1")');
  eq('open: old doc without the flag: as before', run('phases.r_foot.sideView'), true);
  run('isViewingSaved = false; currentSavedId = null;');
}

// ── 5b. the detector a saved doc records ──
async function detectorChecks() {
  freshDom();
  run('eflNoFront = false; selectedSex = "female"; currentUser = {uid: "u_test"}; isViewingSaved = false; lastIssues = null;');
  run('phases = ' + JSON.stringify(livePhases()) + ';');
  delete ctx.EslScanV2;
  eq('detector: no v2 scripts on the page: v1', run('eflDetectorUsed()'), 'v1');
  ctx.EslScanV2 = { active: true };
  eq('detector: v2 active, no detectorUsed (an older scan-v2.js): v2', run('eflDetectorUsed()'), 'v2');
  ctx.EslScanV2 = { active: false, detectorUsed: function () { return 'v1'; } };
  eq('detector: v2 not active (a page function missing): v1', run('eflDetectorUsed()'), 'v1');
  ctx.EslScanV2 = { active: true, detectorUsed: function () { return 'v1'; } };
  eq('detector: an admin ?detector=v1 scan: v1, though v2 is active', run('eflDetectorUsed()'), 'v1');
  ctx.EslScanV2 = { active: true, detectorUsed: function () { return 'v3'; } };
  eq('detector: an unknown answer falls back to active', run('eflDetectorUsed()'), 'v2');
  ctx.EslScanV2 = { active: true, detectorUsed: function () { throw new Error('boom'); } };
  eq('detector: a throwing detectorUsed falls back to active', run('eflDetectorUsed()'), 'v2');

  els['save-name'] = new FakeEl('save-name'); els['save-name'].value = 'Easy run';
  els['save-date'] = new FakeEl('save-date'); els['save-date'].value = '2026-11-22';
  var mode = 'v2';
  ctx.EslScanV2 = { active: true, detectorUsed: function () { return mode; } };
  store.adds = []; store.docs = {};
  await run('saveAnalysis()');
  eq('detector: Save records v2', store.adds.length === 1 ? store.adds[0].data.detector : null, 'v2');
  var v2Doc = store.adds[0].data;
  mode = 'v1';
  run('window.__eflSavedThisRun = false;');
  store.adds = []; store.docs = {};
  await run('saveAnalysis()');
  eq('detector: Save after an admin v1 scan records v1', store.adds.length === 1 ? store.adds[0].data.detector : null, 'v1');
  var v1Doc = store.adds[0].data;
  eq('detector: the autosave’s builder records it too', run('eflBuildAnalysisDoc("Auto", "2026-11-22", { autosave: true }).detector'), 'v1');
  eq('detector: nothing else in the doc changes with it', [v1Doc.sex, v1Doc.noFront, JSON.stringify(v1Doc.phases), JSON.stringify(v1Doc.issues)],
    [v2Doc.sex, v2Doc.noFront, JSON.stringify(v2Doc.phases), JSON.stringify(v2Doc.issues)]);
  // the clean-up keeps a known detector and drops anything else; old docs have none
  var clean = run('eflSanitizeSavedDoc');
  eq('detector: kept by the clean-up', [clean(v1Doc).detector, clean(v2Doc).detector], ['v1', 'v2']);
  eq('detector: an unknown value is dropped', 'detector' in clean({ name: 'x', detector: XSS }), false);
  eq('detector: an old doc has none', 'detector' in clean(normalDoc('Old', '2026-09-01')), false);
  eq('detector: the clean-up stays idempotent', JSON.stringify(clean(clean(v1Doc))), JSON.stringify(clean(v1Doc)));
  delete ctx.EslScanV2;
  run('window.__eflSavedThisRun = false; isViewingSaved = false; currentSavedId = null;');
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
  // a stalled IndexedDB holds checkout only for the write's own cap, not the capture's
  ok('caps: the local write has its own short cap inside the 15 s budget', run('EFL_SNAP_WRITE_MS <= 3000 && EFL_SNAP_CAPTURE_MS + EFL_SNAP_WRITE_MS <= 15000'));
  run('var __w0 = EFL_SNAP_WRITE_MS; EFL_SNAP_WRITE_MS = 60;');
  idbState.mode = 'hang'; run('window.__eflSavedThisRun = false;'); auth.calls = []; store.adds = [];
  var th = Date.now();
  await run('startPassCheckout()');
  var tookHang = Date.now() - th;
  eq('IndexedDB hang: still saved and checked out', [store.adds.length, auth.calls.filter(function (c) { return Array.isArray(c); }).length], [1, 1]);
  ok('IndexedDB hang: after the write cap, not the capture cap', tookHang < 5000, tookHang);
  run('EFL_SNAP_WRITE_MS = __w0;');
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

  // the one-on-one session: the same autosave, its own return URL
  esLabs.startFormSessionCheckout = function (o) { auth.calls.push(['session', o]); return Promise.resolve(); };
  var sessionCalls = function () { return auth.calls.filter(function (c) { return Array.isArray(c) && c[0] === 'session'; }); };
  auth.acting = true; auth.calls = []; store.adds = [];
  run('window.__eflSavedThisRun = false;');
  await run('startFormSessionCheckout()');
  eq('session, act-as: nothing written, no checkout', [store.adds.length, sessionCalls().length], [0, 0]);
  auth.acting = false;
  run('currentUser = null;'); auth.calls = [];
  await run('startFormSessionCheckout()');
  eq('session, signed out: no checkout', sessionCalls().length, 0);
  run('currentUser = {uid: "u_test"};');
  localStore.clear(); auth.calls = []; store.adds = [];
  els['save-name'].value = 'Tempo'; els['save-date'].value = '2026-11-20';
  await run('startFormSessionCheckout()');
  eq('session: the analysis is saved first', store.adds.length, 1);
  eq('session: and resumes after checkout', localStore.get('esformlab_resume_id'), run('window.__eflSavedThisRun'));
  eq('session: comes back with ?session=paid', sessionCalls().map(function (c) { return c[1].successUrl; }), ['https://example.test/esformlab/?session=paid']);
  eq('session: cancel returns to the page', sessionCalls()[0][1].cancelUrl, 'https://example.test/esformlab/');
  eq('session: not the pass checkout', auth.calls.filter(function (c) { return Array.isArray(c) && c[0] === 'checkout'; }).length, 0);
  run('phases = {}; window.__eflSavedThisRun = false;'); store.adds = []; auth.calls = []; localStore.clear();
  await run('startFormSessionCheckout()');
  eq('session from the upload screen: nothing to save, still checks out', [store.adds.length, sessionCalls().length, localStore.has('esformlab_resume_id')], [0, 1, false]);
  var sBtn = new FakeEl('fs-btn'); sBtn.textContent = 'Book a session';
  ctx.__sBtn = sBtn;
  esLabs.startFormSessionCheckout = function () { return Promise.reject(new Error('Stripe down')); };
  alerts = [];
  await run('startFormSessionCheckout(__sBtn)');
  eq('session fails: the button comes back', [sBtn.disabled, sBtn.textContent], [false, 'Book a session']);
  eq('session fails: the button is not marked busy', sBtn.getAttribute('data-efl-label'), null);
  has('session fails: says so', alerts.join(' '), 'Could not start checkout: Stripe down');
  var held = null;
  esLabs.startFormSessionCheckout = function () { return new Promise(function (r) { held = r; }); };
  var pending = run('startFormSessionCheckout(__sBtn)');
  await new Promise(function (r) { setTimeout(r, 0); });
  eq('session: busy while checkout opens', [sBtn.disabled, sBtn.textContent], [true, 'Opening checkout...']);
  // Back from Stripe: a page restored from the back/forward cache gets its button back
  var qsa = document.querySelectorAll;
  document.querySelectorAll = function (sel) { return sel === '[data-efl-label]' && sBtn.getAttribute('data-efl-label') != null ? [sBtn] : []; };
  fireWindow('pageshow', { persisted: false });
  eq('a normal page load leaves a busy button alone', [sBtn.disabled, sBtn.textContent], [true, 'Opening checkout...']);
  fireWindow('pageshow', { persisted: true });
  eq('back from checkout: the button is usable again', [sBtn.disabled, sBtn.textContent, sBtn.getAttribute('data-efl-label')], [false, 'Book a session', null]);
  document.querySelectorAll = qsa;
  held(); await pending;

  // "Book a session" on the sign-in screen: signed out, sign in first, then checkout opens
  esLabs.startFormSessionCheckout = function (o) { auth.calls.push(['session', o]); return Promise.resolve(); };
  var gateHost = new FakeEl('esfl-gate');
  var gateBtn = new FakeEl('gate-book'); gateBtn.textContent = 'Book a session';
  var googleFocused = 0;
  gateHost.querySelector('[data-eslabs-google]').focus = function () { googleFocused++; };
  gateBtn.closest = function (sel) { return sel === '.eslabs-gate' ? gateHost : null; };
  ctx.__gBtn = gateBtn;
  run('currentUser = null;'); auth.calls = []; sessStore.clear();
  var localBefore = JSON.stringify(Array.from(localStore));
  var asked = [], answer = true;
  ctx.confirm = function (m) { asked.push(m); return answer; };
  await run('bookSessionFromGate(__gBtn)');
  eq('gate Book, signed out: no checkout yet', sessionCalls().length, 0);
  eq('gate Book, signed out: the choice is kept in this page only', [run('eflBookAt > 0'), sessStore.size, JSON.stringify(Array.from(localStore))], [true, 0, localBefore]);
  has('gate Book, signed out: says to sign in first', gateHost.querySelector('.efl-gs-note').textContent, 'sign in or create your free account');
  eq('gate Book, signed out: focus moves to Continue with Google', googleFocused, 1);
  run('currentUser = {uid: "u_test"};');
  eq('after sign-in: the session checkout opens', run('eflContinueSessionBooking()'), true);
  has('after sign-in: it asks first', asked.join(' | '), 'Continue to book your Running Form Analysis Session?');
  await new Promise(function (r) { setTimeout(r, 0); });
  eq('after sign-in: one session checkout, back to ?session=paid', sessionCalls().map(function (c) { return c[1].successUrl; }), ['https://example.test/esformlab/?session=paid']);
  eq('after sign-in: the choice is used once', [run('eflBookAt'), run('eflContinueSessionBooking()'), asked.length], [null, false, 1]);
  // A shared device: one person presses Book and walks away; whoever signs in next says no.
  auth.calls = []; asked = []; answer = false;
  run('currentUser = null;');
  await run('bookSessionFromGate(__gBtn)');
  run('currentUser = {uid: "u_other"};');
  eq('the next person declines: no checkout, and the choice is gone', [run('eflContinueSessionBooking()'), asked.length, run('eflBookAt'), run('eflContinueSessionBooking()')], [false, 1, null, false]);
  answer = true; asked = [];
  run('eflBookAt = ' + (Date.now() - 31 * 60 * 1000) + ';');
  eq('a choice older than 30 minutes is dropped, unasked', [run('eflContinueSessionBooking()'), run('eflBookAt'), asked.length], [false, null, 0]);
  run('eflBookAt = "junk";');
  eq('a garbled choice is dropped', run('eflContinueSessionBooking()'), false);
  eq('none of them opens a checkout', sessionCalls().length, 0);
  await run('bookSessionFromGate(__gBtn)');
  await new Promise(function (r) { setTimeout(r, 0); });
  eq('gate Book, already signed in: straight to checkout, nothing kept, nothing asked', [sessionCalls().length, run('eflBookAt'), sessStore.size, asked.length], [1, null, 0, 0]);
  ctx.confirm = function () { return true; };
  delete ctx.__gBtn; sessStore.clear();
  delete esLabs.startFormSessionCheckout; delete ctx.__sBtn;
  run('phases = ' + JSON.stringify(livePhases()) + ';');
}

// ── 7. snapshots: opening, pruning, deleting, expiry ──
async function snapshotChecks() {
  idbState.dbs = {}; idbState.mode = 'ok';
  freshDom();
  run('currentUser = {uid: "u_test"}; isViewingSaved = false;');
  // viewSavedAnalysis and deleteAnalysis start these without awaiting them; keep the last
  // promise of each so the checks wait for the effect itself.
  run('var __lastLoad = null, __lastSnapDelete = null, __load0 = eflLoadSavedFrameImages, __del0 = eflSnapDelete;' +
      'eflLoadSavedFrameImages = function (u, d) { return (__lastLoad = __load0(u, d)); };' +
      'eflSnapDelete = function (u, d) { return (__lastSnapDelete = __del0(u, d)); };');
  async function opened(id) { run('__lastLoad = null;'); await run('viewSavedAnalysis("' + id + '")'); await run('__lastLoad'); }
  setDocs([{ id: 'd1', data: normalDoc('One', '2026-11-01') }, { id: 'd2', data: normalDoc('Two', '2026-11-02') }]);
  await run('loadAnalysesList()');
  await run('eflSnapPut("u_test", "d1", {l_foot: "data:image/jpeg;base64,AAAA"})');
  await opened('d1');
  eq('open: the snapshot is offered for that doc', run('window.eflSavedFrameImages'), { docId: 'd1', images: { l_foot: 'data:image/jpeg;base64,AAAA' } });
  await opened('d2');
  eq('open: none for a doc without one', run('window.eflSavedFrameImages'), null);
  await run('eflSnapPut("other_user", "d2", {l_foot: "data:image/jpeg;base64,CCCC"})');
  await opened('d2');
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
  // a fake clock inside the page, so each snapshot has its own savedAt
  run('var __now0 = Date.now, __fakeNow = null; Date.now = function () { return __fakeNow !== null ? __fakeNow : __now0(); };');
  for (var j = 0; j < 7; j++) { run('__fakeNow = ' + (now + j * 1000) + ';'); await run('eflSnapPut("u_test", "p' + j + '", {mid: "data:image/png;base64,QQ"})'); }
  run('__fakeNow = null;');
  eq('store: keeps the newest 5', Array.from(snapMap().keys()).sort(), ['u_test/p2', 'u_test/p3', 'u_test/p4', 'u_test/p5', 'u_test/p6']);
  var m = snapMap(); var e = m.get('u_test/p6'); e.savedAt = now - 31 * day; m.set('u_test/p6', e);
  eq('store: a snapshot older than 30 days is not used', await run('eflSnapGet("u_test", "p6")'), null);
  eq('store: and is deleted', snapMap().has('u_test/p6'), false);
  // deleting the saved session deletes its snapshot and the saved flag
  await run('eflSnapPut("u_test", "d1", {l_foot: "data:image/jpeg;base64,AAAA"})');
  run('window.__eflSavedThisRun = "d1"; __lastSnapDelete = null;');
  await run('deleteAnalysis("d1")');
  await run('__lastSnapDelete');
  eq('delete: snapshot gone', snapMap().has('u_test/d1'), false);
  eq('delete: a later checkout does not resume the deleted doc', run('window.__eflSavedThisRun'), false);
  eq('delete: Firestore delete', store.deletes.slice(-1), ['users/u_test/analyses/d1']);
  ok('snapshots are never written to Firestore', store.adds.every(function (x) { return !JSON.stringify(x.data).match(/base64/); }));
  run('eflLoadSavedFrameImages = __load0; eflSnapDelete = __del0; Date.now = __now0;');
}

// ── 8. a different user, or sign-out: reload ──
// The listener returns its work (the reload when the user changed), so each step is awaited.
async function authChecks() {
  var cb = auth.cb;
  idbState.mode = 'ok';
  // the listener's own state, fresh per scenario
  async function seq(uids) {
    run('eflAuthUid = undefined;');
    reloads = 0;
    for (var u of uids) await cb(u ? { uid: u } : null);
    return reloads;
  }
  eq('first sign-in from the initial null: no reload', await seq([null, 'A']), 0);
  eq('the same uid again (repeat notification): no reload', await seq([null, 'A', 'A', 'A']), 0);
  eq('signed in at load, then the same uid: no reload', await seq(['A', 'A']), 0);
  eq('sign-out: reload', await seq([null, 'A', null]), 1);
  eq('another account: reload', await seq(['A', 'B']), 1);
  eq('act-as start or stop (effective uid changes): reload', await seq(['ADMIN', 'ATHLETE']), 1);
  eq('act-as stop: reload', await seq(['ATHLETE', 'ADMIN']), 1);
  eq('signed out throughout: no reload', await seq([null, null]), 0);
  // sign-out clears every local snapshot first, and nothing more can be saved
  idbState.dbs = {};
  await run('eflSnapPut("A", "d9", {l_foot: "data:image/jpeg;base64,AAAA"})');
  run('eflAuthUid = undefined;'); reloads = 0;
  await cb({ uid: 'A' });
  var leaving = cb(null);
  eq('sign-out: no user while the reload is pending', run('currentUser'), null);
  await leaving;
  eq('sign-out: snapshots cleared, then reload', [snapMap().size, reloads], [0, 1]);
  // a hung IndexedDB still reloads (after the 1.5 s cap)
  idbState.mode = 'hang';
  run('eflAuthUid = undefined;'); reloads = 0;
  await cb({ uid: 'A' });
  var t0 = Date.now();
  await cb(null);
  eq('sign-out with a hung IndexedDB: still reloads', reloads, 1);
  ok('and only after the cap, not before', Date.now() - t0 >= 1400, Date.now() - t0);
  idbState.mode = 'ok';
}

// ── 9. a sign-out on another page: the next load drops other accounts' snapshots ──
async function pruneChecks() {
  idbState.mode = 'ok';
  async function seed() {
    idbState.dbs = {};
    for (var k of ['A/d1', 'A/d2', 'B/d3', 'ADMIN/d4', 'AB/d5']) {
      var i = k.indexOf('/');
      await run('eflSnapPut(' + JSON.stringify(k.slice(0, i)) + ', ' + JSON.stringify(k.slice(i + 1)) + ', {mid: "data:image/png;base64,QQ"})');
    }
  }
  function keys() { return Array.from(snapMap().keys()).sort(); }
  // the page's own wiring: Firebase reports B signed in on a fresh load
  await seed();
  ok('wired to whenAuthReady at load', typeof auth.ready === 'function');
  auth.ready({ uid: 'B' });
  ok('first resolved sign-in: only B’s snapshots stay', await until(function () { return keys().join() === 'B/d3'; }), keys());
  // the rule itself
  await seed();
  await run('eflPruneSnapshotsFor({uid: "A"})');
  eq('signed in as A: A’s stay (not AB’s)', keys(), ['A/d1', 'A/d2']);
  await seed();
  await run('eflPruneSnapshotsFor({uid: "B", isActingAs: true, realUid: "ADMIN"})');
  eq('acting as B: B’s and the admin’s own stay', keys(), ['ADMIN/d4', 'B/d3']);
  await seed();
  await run('eflPruneSnapshotsFor(null)');
  eq('resolved signed out: every snapshot goes', keys(), []);
  // never blocks: a hung or missing IndexedDB settles (5 s cap) and never throws
  idbState.mode = 'throw';
  eq('IndexedDB throws: settles', await run('eflPruneSnapshotsFor({uid: "A"})'), undefined);
  idbState.mode = 'ok';
}

// The comparison PDF request names both sessions and the user's time-zone offset, so the
// server's "Generated" date is the user's local date (functions/index.js localDateISO).
async function comparisonPdfChecks() {
  freshDom();
  var calls = [];
  firebase.app = function () {
    return { functions: function () { return { httpsCallable: function (name) {
      return function (payload) { calls.push({ name: name, payload: payload }); return Promise.reject({ code: 'functions/permission-denied' }); };
    } }; } };
  };
  ctx.currentUser = { uid: 'u_test' };
  document.getElementById('compare-a').value = 'docA';
  document.getElementById('compare-b').value = 'docB';
  alerts.length = 0;
  await run('downloadComparisonPDF()');
  eq('comparison PDF: one generateComparisonReport call', calls.map(function (c) { return c.name; }).join(','), 'generateComparisonReport');
  var p = calls[0] ? calls[0].payload : {};
  eq('comparison PDF: idA', p.idA, 'docA');
  eq('comparison PDF: idB', p.idB, 'docB');
  eq('comparison PDF: tzOffsetMin is the local offset', p.tzOffsetMin, new Date().getTimezoneOffset());
  ok('comparison PDF: a refused pass is explained', alerts.some(function (m) { return /active esFormLab pass/.test(m); }), alerts);
  delete firebase.app;
  ctx.currentUser = null;
  alerts.length = 0;
  freshDom();
}

(async function () {
  try {
    await comparisonPdfChecks();
    sanitizerChecks();
    await sinkChecks();
    screenChecks();
    bannerChecks();
    summaryTableChecks();
    await compareChecks();
    await saveChecks();
    await detectorChecks();
    await checkoutChecks();
    await snapshotChecks();
    await authChecks();
    await pruneChecks();
  } catch (e) {
    console.log('  FAIL threw: ' + (e && e.stack || e));
    process.exit(1);
  }
  console.log('saved-analyses: ' + (checks - failures) + ' of ' + checks + ' checks passed');
  process.exit(failures ? 1 : 0);
})();
