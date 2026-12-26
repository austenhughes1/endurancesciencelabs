// ════════════════════════════════════════════════════════════════
// esformlab/access-codes.test.js
//
// Access codes on the esFormLab page (access-codes.js with auth-paywall.js,
// saved-analyses.js and the page's own helpers), end to end in node: the
// page's callables run the real functions/access-codes.js over the in-memory
// Firestore (functions/fake-firestore.js), and the page's credit watcher sees
// what the server wrote.
//   - /esformlab/?code=...: kept in this browser, taken off the address,
//     fills the paywall's field; one message on arrival (signed out, signed
//     in, already has access); a code the server could never know is not
//     sent (the page's format check is the server's normalizeCode);
//   - the paywall states: no credit (pass offer, code field), a message for
//     each answer of the server, a credit to use (offer with code and date),
//     the confirm step, the analysis unlocked (no blur, no paywall), another
//     analysis locked again with the pass offer, a lapsed credit;
//   - the unlock follows the analysis: a second "Complete analysis", a
//     second save and the session reopened from My Sessions stay unlocked,
//     and the PDF request of each is one the server renders; a changed
//     analysis is locked again;
//   - the page's fingerprint is the server's (SHA-256 and the normalising),
//     and both keep the hex values pinned in functions/access-codes-pins.js;
//   - nothing is redeemed or spent while the admin acts as someone, and no
//     credits are read then;
//   - Compare stays on the pass; the track() events are listed in
//     docs/analytics.md;
//   - the admin page (admin/codes/app.js) drops its codes from the page on
//     sign-out, and a list that arrives after it.
// Run with plain node:
//
//   node esformlab/access-codes.test.js
//
// Every value here is made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');
var Module = require('module');

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra).slice(0, 600) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function has(label, text, part) { ok(label, String(text).indexOf(part) >= 0, { missing: part, in: String(text).slice(0, 300) }); }

// ── the server: functions/access-codes.js over the in-memory Firestore ──
var ff = require('../functions/fake-firestore');
function HttpsError(code, message) { this.code = code; this.message = message; }
var firestoreFn = function () { return ff.db; };
firestoreFn.Timestamp = ff.Timestamp;
var fakes = {
  'firebase-admin': { firestore: firestoreFn },
  'firebase-functions/v2/https': { onCall: function (opts, fn) { return fn; }, HttpsError: HttpsError },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var server = require('../functions/access-codes');
Module._load = realLoad;
var pins = require('../functions/access-codes-pins');
var serverAccess = new Set();   // uids the server finds a pass, grant or Full Access for
server.setFullAccessCheck(async function (uid) { return uid === server.ADMIN_UID || serverAccess.has(uid); });
var DAY = 24 * 3600 * 1000;
function putCode(code, fields) {
  ff.store.set('accessCodes/' + code, Object.assign({ code: code, note: '', maxRedemptions: 100,
    redeemBy: ff.Timestamp.fromMillis(Date.now() + 7 * DAY), active: true, redemptions: 0, spent: 0 }, fields || {}));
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
FakeEl.prototype.querySelector = function (sel) { return this._kids[sel] || (this._kids[sel] = new FakeEl(this.id + ' ' + sel)); };
FakeEl.prototype.querySelectorAll = function () { return []; };
FakeEl.prototype.closest = function () { return null; };
FakeEl.prototype.focus = function () { document.activeElement = this; };
FakeEl.prototype.scrollIntoView = function () {};
FakeEl.prototype.appendChild = function () {};
var document = {
  getElementById: function (id) { return els[id] || (els[id] = new FakeEl(id)); },
  querySelector: function (sel) { return els['q:' + sel] || (els['q:' + sel] = new FakeEl(sel)); },
  querySelectorAll: function () { return []; },
  createElement: function (tag) { return new FakeEl(tag); },
  body: new FakeEl('body'), documentElement: new FakeEl('html'), activeElement: null
};
function el(id) { return document.getElementById(id); }

// ── the page's Firestore: analyses (written into the server's store) and the credit watcher ──
var nextId = 1;
var watchers = [];
function strip(v) { return JSON.parse(JSON.stringify(v)); }   // drops undefined; a serverTimestamp is a plain object
function pushCredits() {
  watchers.forEach(function (w) {
    if (!w.live) return;
    var docs = [];
    ff.store.forEach(function (d, p) {
      if (p.indexOf('accessCredits/') === 0 && d.uid === w.uid) docs.push({ id: p.slice(14), data: function () { return Object.assign({}, d); } });
    });
    w.cb({ docs: docs });
  });
}
var pageDb = {
  collection: function (name) {
    if (name === 'accessCredits') {
      return { where: function (f, op, uid) {
        return { onSnapshot: function (cb) { var w = { uid: uid, cb: cb, live: true }; watchers.push(w); pushCredits(); return function () { w.live = false; }; } };
      } };
    }
    return { doc: function (uid) {
      var base = 'users/' + uid + '/analyses';
      return {
        get: function () { return Promise.resolve({ exists: false }); },
        collection: function () {
          return {
            add: function (data) { var id = 'an' + (nextId++); ff.store.set(base + '/' + id, strip(data)); return Promise.resolve({ id: id }); },
            orderBy: function () { return { get: function () { return Promise.resolve({ forEach: function () {} }); } }; }
          };
        }
      };
    } };
  }
};
var calls = [];
var firebase = {
  firestore: function () { return pageDb; },
  app: function () { return { functions: function () { return { httpsCallable: function (name) {
    return function (data) {
      calls.push([name, data]);
      if (page.callFails) return Promise.reject(new Error('network'));
      return server[name]({ auth: { uid: page.realUid() }, data: data }).then(function (r) { pushCredits(); return { data: r }; });
    };
  } }; } }; }
};
firebase.firestore.FieldValue = { serverTimestamp: function () { return { __serverTimestamp: true }; } };

// ── esLabs stub ──
var page = { user: null, resolved: false, pass: false, acting: false, callFails: false,
  realUid: function () { return page.user ? (page.user.realUid || page.user.uid) : null; } };
var authCbs = [], passCbs = [], toasts = [], tracked = [], urls = [];
var esLabs = {
  db: pageDb, firebase: firebase,
  get user() { return page.user; },
  get authResolved() { return page.resolved; },
  onAuthChange: function (cb) { authCbs.push(cb); if (page.resolved) cb(page.user); return function () {}; },
  whenAuthReady: function () { return new Promise(function () {}); },
  onPassChange: function (cb) { passCbs.push(cb); cb(); return function () {}; },
  getPassState: function () { return { unlocked: page.pass, loaded: true, source: page.pass ? 'paid' : null }; },
  requireNotActing: function () { if (page.acting) { toasts.push('Stop acting as Test Athlete to buy or manage billing'); return false; } return true; },
  toast: function (m, o) { toasts.push(m); return { dismiss: function () {} }; },
  track: function (n, d) { tracked.push([n, d]); },
  googleOAuthAvailable: function () { return true; }, signInGoogle: function () { toasts.push('sign-in'); return Promise.resolve(); },
  openSignIn: function () {}, signOut: function () {}, openDialog: function () {}, closeDialog: function () {}
};
function signIn(user) {
  page.user = user; page.resolved = true;
  authCbs.forEach(function (cb) { cb(user); });
}
function passChanged() { passCbs.forEach(function (cb) { cb(); }); }

// ── the page ──
var localStore = new Map(), sessStore = new Map();
var confirms = [], confirmAnswer = true;
var ctx = {
  console: { log: console.log, warn: function () {}, error: function () {} },
  document: document, firebase: firebase, esLabs: esLabs, structuredClone: structuredClone,
  setTimeout: setTimeout, clearTimeout: clearTimeout, Promise: Promise, URLSearchParams: URLSearchParams,
  localStorage: { getItem: function (k) { return localStore.has(k) ? localStore.get(k) : null; }, setItem: function (k, v) { localStore.set(k, String(v)); }, removeItem: function (k) { localStore.delete(k); } },
  sessionStorage: { getItem: function (k) { return sessStore.has(k) ? sessStore.get(k) : null; }, setItem: function (k, v) { sessStore.set(k, String(v)); }, removeItem: function (k) { sessStore.delete(k); } },
  history: { state: null, replaceState: function (s, t, u) { urls.push(u); } },
  location: { search: '?code=pod%20cast&utm_source=show', href: 'https://example.test/esformlab/?code=pod%20cast&utm_source=show',
    origin: 'https://example.test', pathname: '/esformlab/', hash: '', reload: function () {} },
  alert: function () {}, confirm: function (m) { confirms.push(m); return confirmAnswer; },
  addEventListener: function () {},
  currentUser: null, savedAnalysesList: [], isViewingSaved: false, currentSavedId: null, phases: {}, lastIssues: null,
  IS_MOBILE_RUNNER: false,
  getDetectionQuality: function () { return { level: 'strong' }; },
  capturePhaseImages: function () { return Promise.resolve({}); },
  resetApp: function () {}, endTour: function () {}, closeExpand: function () {}
};
ctx.window = ctx;
vm.createContext(ctx);
var SRC = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
function decl(name) {
  var m = new RegExp('\\n((?:async )?function ' + name + '\\s*\\()').exec(SRC);
  if (!m) throw new Error('index.html: no top-level function ' + name);
  var a = m.index + 1, b = SRC.indexOf('\n}', a); return SRC.slice(a, b + 2);
}
['gait-data.js', 'gait-engine.js', 'report-render.js', 'saved-analyses.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});
['eflPhasePayload', 'getVideoKeyForPhase', 'eflAnalysisChanged'].forEach(function (n) { vm.runInContext(decl(n), ctx, { filename: 'index.html#' + n }); });
// In the page's order: access-codes.js before auth-paywall.js.
var order = SRC.indexOf('<script src="access-codes.js'), order2 = SRC.indexOf('<script src="auth-paywall.js');
ok('index.html loads access-codes.js, before auth-paywall.js', order !== -1 && order < order2);
['access-codes.js', 'auth-paywall.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});
function run(code) { return vm.runInContext(code, ctx); }
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms || 0); }); }

// ── a made-up live analysis on the page ──
function issues(seed) {
  return {
    overstriding: { detected: true, severity: 'mild', details: 'Lead foot ' + (0.2 + seed).toFixed(2) + ' ahead of the hip · 9.5°', measured: true,
      sideSev: { L: 'mild', R: null }, sideMeasured: { L: true, R: true }, sideTagLabel: 'side' },
    hipDrop: { detected: false, severity: null, details: '', measured: true, views: { L: 'back', R: 'back' } },
    armsCrossing: { detected: false, severity: null, details: '', measured: true },
    torsoPosition: { detected: true, severity: 'notable', details: 'Upright', cueKey: 'torsoUpright', measured: true },
    armAngle: { detected: false, severity: null, details: '', measured: true },
    kneeValgus: { detected: false, severity: null, details: '', measured: false }
  };
}
function liveSide(seed) {
  return { trunk: 6.4 + seed, lKnee: 151.2, rKnee: 149.9, lHip: 170.1, rHip: 168.3, lElbow: 80.5, rElbow: 82.25,
    lFoot: 0.21, rFoot: 0.19, plantKnee: 140.5, plantHip: 172.75, leadKnee: 160.125, leadHip: 150.5, leadFoot: 0.2 + seed,
    trailHip: 195.5, nearElbow: 79.5, nearElbowSide: 'L', leadSide: 'L', trailSide: 'R', plantSide: 'R' };
}
function liveFb(seed) {
  return { hipDrop: 3.1 + seed, hipDropAbs: 3.1, hipDropDeg: 4.2, lWristCross: 0.02, rWristCross: -0.01, lKneeValgus: 0.1,
    rKneeValgus: 0.12, lKneeValgusDeg: 5.5, rKneeValgusDeg: 6.25, avgConfidence: 0.81, stanceSide: 'left', hipDropRef: 'trunk' };
}
// As the scan leaves phases: side frames hold every metric; front/back hold one object as both fields.
function setLive(seed) {
  run('isViewingSaved = false; currentSavedId = null; window.__eflSavedThisRun = false; eflNoFront = false; selectedSex = "female";');
  var phs = {};
  run('PHASE_DEFS').forEach(function (d) {
    var p = { key: d.key, videoKey: d.videoKey, t: 1.5, detected: true, kps: [{ x: 1, y: 1, score: 0.9 }] };
    if (d.videoKey === 'side') { p.metrics = liveSide(seed); p.sideView = true; }
    else { p.frontBackMetrics = liveFb(seed); p.metrics = p.frontBackMetrics; }
    phs[d.key] = p;
  });
  phs.mid_back_r.noPose = true; phs.mid_back_r.metrics = null; phs.mid_back_r.frontBackMetrics = null;
  ctx.phases = phs;
  ctx.lastIssues = issues(seed);
}
// What downloadReport sends (its report part).
function pdfPayload() {
  return { phases: run('eflPhasePayload(phases)'), lastIssues: ctx.lastIssues, selectedSex: run('selectedSex'), noFront: run('eflNoFront') === true };
}
function state() {
  return {
    paywall: el('paywall-card').style.display,
    blurred: el('report-locked-content').classList.contains('paywall-blur'),
    offer: !el('pw-credit').hidden,
    // the field as the user sees it: open, inside a card that shows
    form: el('paywall-card').style.display === 'block' && !el('pw-code-form').hidden
  };
}
var LOCKED = { paywall: 'block', blurred: true, offer: false, form: true };   // the code field open by default
var OPEN = { paywall: 'none', blurred: false, offer: false, form: false };

async function main() {
  // ── 1. arriving from a ?code= link ──
  eq('the code leaves the address, other tags stay', urls, ['/esformlab/?utm_source=show']);
  eq('the code is kept in this browser, as the server reads it', JSON.parse(localStore.get('eflAccessCode')).code, 'PODCAST');
  page.resolved = true; passChanged();
  eq('signed out: one message', toasts, ['Code PODCAST saved. Sign in or create your free account, run your analysis, then use the code on your report.']);
  passChanged();
  eq('... only once', toasts.length, 1);
  run('eflArrivalNoticeShown = false;'); toasts.length = 0;
  page.user = { uid: 'u1' };
  passChanged();
  eq('signed in: one message', toasts, ['Code PODCAST saved. Run your analysis, then use the code on your report to unlock it.']);
  run('eflArrivalNoticeShown = false;'); toasts.length = 0;
  page.pass = true; passChanged(); page.pass = false;
  eq('already has access: says so', toasts, ['You already have full access, so you don’t need code PODCAST.']);
  ok('... and forgets the code', !localStore.has('eflAccessCode'));
  run('eflKeepCode("PODCAST")'); toasts.length = 0; page.user = null;
  eq('a code kept 31 days ago is dropped', (function () {
    localStore.set('eflAccessCode', JSON.stringify({ code: 'OLD', at: Date.now() - 31 * DAY }));
    var c = run('eflStoredCode()'); run('eflKeepCode("PODCAST")'); return c;
  })(), '');

  // ── 2. signed in, a locked report, the field filled from the link ──
  putCode('PODCAST', { maxRedemptions: 50 });
  signIn({ uid: 'u1' });
  setLive(0);
  run('applyPaywallState()');
  eq('locked report, field open and filled', state(), { paywall: 'block', blurred: true, offer: false, form: true });
  eq('filled with the code', el('pw-code-input').value, 'PODCAST');
  eq('a credit watcher for the user', watchers.filter(function (w) { return w.live; }).map(function (w) { return w.uid; }), ['u1']);

  // Each answer of the server, as the user sees it.
  async function redeem(text) {
    el('pw-code-input').value = text; calls.length = 0;
    await run('eflRedeemCode({ preventDefault: function () {} })');
    return el('pw-code-msg').textContent;
  }
  eq('empty field', await redeem('  '), 'Enter your code.');
  eq('... nothing sent', calls.length, 0);
  // A code the server could never know is not sent, so it uses no try.
  var FORMAT_MSG = 'A code is 3 to 32 letters, digits or hyphens. Check what you typed.';
  ['pod/cast', 'ab', 'POD_CAST', 'A'.repeat(33), 'código'].forEach(function (bad) {
    el('pw-code-input').value = bad; calls.length = 0;
    // eflRedeemCode refuses before its first await, so the message is there now.
    run('eflRedeemCode({ preventDefault: function () {} })');
    eq('malformed "' + bad.slice(0, 12) + '": says what a code is', el('pw-code-msg').textContent, FORMAT_MSG);
    eq('... nothing sent', calls.length, 0);
  });
  ok('... no failed try on the account', !ff.store.has('accessCodeAttempts/u1'));
  run('eflKeepCode("POD/CAST")');
  eq('a malformed code from a link is forgotten once refused', (await redeem('POD/CAST'), localStore.has('eflAccessCode')), false);
  run('eflKeepCode("PODCAST")');
  // The page's check and the server's agree.
  ['podcast', ' pod cast-26 ', 'ab', 'abc', 'A'.repeat(32), 'A'.repeat(33), 'A'.repeat(45), 'POD/CAST', '../users', 'x_y_z', 'ÄBC', '---', '\tTBR\n']
    .forEach(function (raw) {
      var onPage = run('eflCodeFormatOk(eflCleanCode(' + JSON.stringify(raw) + '))');
      eq('format check matches the server for ' + JSON.stringify(raw).slice(0, 14), onPage, server.normalizeCode(raw) !== null);
    });
  eq('wrong code', await redeem('NOPE'), 'That code isn’t right. Check the spelling and try again.');
  ok('... shown as a problem', el('pw-code-msg').className.indexOf('pw-code-msg--bad') !== -1);
  ok('... a final answer: the link’s code is forgotten', !localStore.has('eflAccessCode'));
  putCode('OLD', { redeemBy: ff.Timestamp.fromMillis(Date.now() - 1000) });
  eq('expired', await redeem('old'), 'That code has expired.');
  putCode('GONE', { maxRedemptions: 1, redemptions: 1 });
  eq('fully used', await redeem('gone'), 'That code has been fully used.');
  page.callFails = true; run('eflKeepCode("PODCAST")');
  eq('server unreachable', await redeem('podcast'), 'We couldn’t check the code. Try again in a moment.');
  ok('... the code is kept for another try', localStore.has('eflAccessCode'));
  page.callFails = false;
  eq('sent as typed; the server normalises', calls[0], ['redeemAccessCode', { code: 'PODCAST' }]);
  // Open by default for everyone on the paywall, not only after a ?code= link.
  ff.store.delete('accessCodeAttempts/u1');
  run('eflForgetCode(); applyPaywallState()');
  eq('no link, no credit: the field is open', state(), LOCKED);
  run('eflToggleCodeForm()');
  eq('"Have a code?" folds it', state().form, false);
  run('eflToggleCodeForm()');
  eq('... and opens it again', state().form, true);
  run('eflCodeFormPref = null;');
  // Signed out or acting: nothing sent.
  ctx.currentUser = null; page.user = null; toasts.length = 0;
  eq('signed out: asks to sign in', (await redeem('podcast'), [calls.length, toasts]), [0, ['sign-in']]);
  page.user = { uid: 'u1' }; ctx.currentUser = page.user; page.acting = true; toasts.length = 0;
  await redeem('podcast');
  eq('acting as someone: refused before anything is sent', [calls.length, toasts.length], [0, 1]);
  page.acting = false;
  // Redeemed.
  tracked.length = 0;
  var msg = await redeem(' pod cast ');
  has('redeemed: says so, with the date', msg, 'Code accepted. You have one free full report: use it on this analysis, or on another one by ');
  eq('... counted', tracked, [['code-redeemed', { code: 'PODCAST' }]]);
  ok('... the link’s code is forgotten', !localStore.has('eflAccessCode'));
  eq('credit offered, report still locked, field closed', state(), { paywall: 'block', blurred: true, offer: true, form: false });
  has('offer names the code', el('pw-credit-text').textContent, 'You have one free full report from code PODCAST. Use it on this analysis to unlock its full report and PDF. Use it by ');
  eq('again on this account', await redeem('podcast'), 'You’ve already redeemed this code on this account.');
  eq('... not counted again', tracked.length, 1);
  // A pass holder never uses a redemption.
  page.user = { uid: 'u-pass' }; ctx.currentUser = page.user; serverAccess.add('u-pass');
  eq('already has access', await redeem('podcast'), 'You already have full access, so this code wasn’t needed and wasn’t used.');
  ok('... no credit made for them', !ff.store.has('accessCredits/PODCAST__u-pass'));
  page.user = { uid: 'u1' }; ctx.currentUser = page.user;
  // Throttled after repeated failures.
  for (var i = 0; i < server.FAIL_LIMIT; i++) await redeem('GUESS' + i);
  has('too many tries', await redeem('GUESS'), 'Too many tries. Try again in ');
  ff.store.delete('accessCodeAttempts/u1');
  el('pw-code-msg').textContent = '';

  // ── 3. using the credit ──
  run('applyPaywallState()');
  confirmAnswer = false; calls.length = 0;
  await run('eflUseCredit(null)');
  eq('confirm step: cancelled, nothing saved or spent', [confirms.length, calls.length, nextId], [1, 0, 1]);
  has('confirm says what happens', confirms[0], 'Use your free full report on this analysis?');
  has('... and that it can’t be moved', confirms[0], 'can’t be moved to another analysis');
  confirmAnswer = true; page.acting = true;
  await run('eflUseCredit(null)');
  eq('acting as someone: refused before the confirm', [confirms.length, calls.length], [1, 0]);
  page.acting = false; tracked.length = 0; toasts.length = 0;
  await run('eflUseCredit(null)');
  var savedId = run('window.__eflSavedThisRun');
  ok('the live analysis was saved first', typeof savedId === 'string' && ff.store.has('users/u1/analyses/' + savedId), savedId);
  eq('spent on that saved analysis', calls.map(function (c) { return c[0] + ':' + c[1].analysisId; }), ['spendAccessCredit:' + savedId]);
  eq('... counted', tracked, [['code-spent', { code: 'PODCAST' }]]);
  eq('... said', toasts, ['Full report unlocked. Its PDF is ready to download.']);
  eq('report unlocked: no blur, no paywall', state(), OPEN);
  var pdfLive = pdfPayload();
  eq('the PDF of this analysis renders', await server.creditUnlocks('u1', pdfLive), 'PODCAST');
  eq('the page and the server agree on the fingerprint', run('eflCurrentFingerprint()'), server.fingerprintPayload(pdfLive));
  eq('... and with the saved doc', run('eflCurrentFingerprint()'), server.fingerprintSavedDoc(ff.store.get('users/u1/analyses/' + savedId)));
  var savedDoc = ff.store.get('users/u1/analyses/' + savedId);
  eq('the saved doc’s detector is not part of the fingerprint', server.fingerprintSavedDoc(Object.assign({}, savedDoc, { detector: 'v1' })),
    server.fingerprintSavedDoc(Object.assign({}, savedDoc, { detector: 'v2' })));

  // "Complete analysis" again: the saved-doc link is cleared, the analysis is the same.
  run('eflAnalysisChanged(); applyPaywallState()');
  eq('completed again: still unlocked', state(), OPEN);
  // Saved again under another doc.
  run('window.__eflSavedThisRun = "another-doc"; applyPaywallState()');
  eq('saved again: still unlocked', state(), OPEN);
  // Changing a frame makes a different analysis.
  ctx.phases.mid.metrics.plantKnee = 150;
  run('eflAnalysisChanged(); applyPaywallState()');
  eq('changed analysis: locked, the pass offer', state(), LOCKED);
  eq('... its PDF is refused', await server.creditUnlocks('u1', pdfPayload()), null);
  ctx.phases.mid.metrics.plantKnee = 140.5;
  run('applyPaywallState()');
  eq('changed back: unlocked again', state(), OPEN);
  // Another analysis entirely.
  setLive(1);
  run('applyPaywallState()');
  eq('another analysis: locked, normal pass offer, no credit left to offer', state(), LOCKED);
  calls.length = 0;
  await run('eflUseCredit(null)');
  eq('... nothing to spend', calls.length, 0);

  // Reopened from My Sessions.
  ctx.savedAnalysesList = [{ id: savedId, data: ff.store.get('users/u1/analyses/' + savedId) }];
  await run('viewSavedAnalysis(' + JSON.stringify(savedId) + ')');
  eq('reopened: unlocked', state(), OPEN);
  eq('reopened: its PDF renders', await server.creditUnlocks('u1', pdfPayload()), 'PODCAST');
  // A second saved copy of it, never named on the credit, by fingerprint.
  ff.store.set('users/u1/analyses/copy', ff.store.get('users/u1/analyses/' + savedId));
  ctx.savedAnalysesList.push({ id: 'copy', data: ff.store.get('users/u1/analyses/copy') });
  await run('viewSavedAnalysis("copy")');
  eq('a saved copy: unlocked', state(), OPEN);
  // A saved doc rewritten by hand is locked (and the server refuses its PDF).
  var edited = JSON.parse(JSON.stringify(ff.store.get('users/u1/analyses/' + savedId)));
  edited.phases.mid.metrics.plantKnee = 99;
  ctx.savedAnalysesList.push({ id: 'edited', data: edited });
  await run('viewSavedAnalysis("edited")');
  eq('a different saved analysis: locked', state(), LOCKED);

  // ── 4. a credit that lapsed ──
  putCode('LAPSE');
  page.user = { uid: 'u2' }; ctx.currentUser = page.user;
  run('eflWatchCredits({ uid: "u2" })');
  await server.redeem('u2', 'LAPSE', Date.now() - 31 * DAY);
  pushCredits();
  setLive(2);
  run('applyPaywallState()');
  eq('lapsed: no offer, the pass offer', state(), LOCKED);
  await server.redeem('u2', 'PODCAST', Date.now());
  pushCredits(); run('applyPaywallState()');
  eq('a fresh one: offered', state().offer, true);

  // ── 5. acting as someone ──
  var live0 = watchers.filter(function (w) { return w.live; }).length;
  run('eflWatchCredits({ uid: "u3", realUid: "admin-uid" })');
  eq('acting: no credits read', [run('eflCreditsUid'), run('eflCredits.length'), watchers.filter(function (w) { return w.live; }).length], [null, 0, live0 - 1]);

  // ── 6. the page's SHA-256 and the server's ──
  var sha = run('eflSha256Hex');
  var bad = [];
  for (var n = 0; n < 140; n++) {
    var s = 'x'.repeat(n);
    if (sha(s) !== crypto.createHash('sha256').update(s).digest('hex')) bad.push(n);
  }
  ['', 'abc', '9.5° · L–R', '🏃 runner', JSON.stringify(issues(0))].forEach(function (s) {
    if (sha(s) !== crypto.createHash('sha256').update(s, 'utf8').digest('hex')) bad.push(s);
  });
  eq('SHA-256: every length across block edges and non-ASCII text', bad, []);
  var big = 'y'.repeat(200000);
  eq('SHA-256: a long text', sha(big), crypto.createHash('sha256').update(big).digest('hex'));
  // The pinned fingerprints (functions/access-codes-pins.js), from the page's
  // own normalising and from the report on screen. A spent credit holds only
  // this hash: a change here revokes every spent credit's PDF (see that file).
  pins.CASES.forEach(function (c) {
    ctx.__pin = c.payload();
    eq('page: pinned fingerprint, ' + c.name,
      run('eflSha256Hex(eflStableJson(eflCanonicalAnalysis(__pin.phases, __pin.lastIssues, __pin.selectedSex, __pin.noFront)))'), c.fingerprint);
    eq('... the server agrees', server.fingerprintPayload(c.payload()), c.fingerprint);
    if (!ctx.__pin.lastIssues) return;   // no report on screen
    ctx.phases = ctx.__pin.phases; ctx.lastIssues = ctx.__pin.lastIssues;
    run('selectedSex = __pin.selectedSex; eflNoFront = __pin.noFront === true;');
    eq('... and the report on screen', run('eflCurrentFingerprint()'), c.fingerprint);
  });
  eq('page: canonical form version 1', run('eflCanonicalAnalysis().v'), 1);

  // ── 7. what stays on the pass, and the counts ──
  var savedSrc = fs.readFileSync(path.join(__dirname, 'saved-analyses.js'), 'utf8');
  ok('Compare is not unlocked by a credit', savedSrc.indexOf('eflReportUnlocked') === -1 && savedSrc.indexOf('var passOk = !(window.esLabs && esLabs.getPassState) || !!(esLabs.getPassState() || {}).unlocked;') !== -1);
  var analytics = fs.readFileSync(path.join(__dirname, '..', 'docs', 'analytics.md'), 'utf8');
  ['code-redeemed', 'code-spent'].forEach(function (n) { has('docs/analytics.md lists ' + n, analytics, '| `' + n + '` |'); });
  var acSrc = fs.readFileSync(path.join(__dirname, 'access-codes.js'), 'utf8');
  ['code-redeemed', 'code-spent'].forEach(function (n) { eq(n + ' is sent from one place', acSrc.split("esLabs.track('" + n + "'").length, 2); });

  // ── 8. the admin page's helpers (admin/codes/app.js) ──
  var actx = { console: console, document: { getElementById: function () { return null; } }, window: {} };
  vm.createContext(actx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'admin', 'codes', 'app.js'), 'utf8'), actx, { filename: 'admin/codes/app.js' });
  var by = vm.runInContext('acRedeemByMs("2026-12-31")', actx);
  var byD = new Date(by);
  eq('redeem-by: the end of that day here', [byD.getFullYear(), byD.getMonth(), byD.getDate(), byD.getHours(), byD.getMinutes()], [2026, 11, 31, 23, 59]);
  eq('redeem-by: not a date', vm.runInContext('acRedeemByMs("12/31/2026")', actx), null);
  eq('the link', vm.runInContext('acLink("POD-SHOW")', actx), 'https://endurancesciencelabs.com/esformlab/?code=POD-SHOW');
  var now = Date.UTC(2026, 11, 11);
  var rows = vm.runInContext('acRowsHtml', actx)([
    { code: 'ON', note: '<img src=x onerror=alert(1)>', active: true, redeemBy: now + DAY, maxRedemptions: 100, redemptions: 12, spent: 7, open: 4, lapsed: 1 },
    { code: 'FULL', note: '', active: true, redeemBy: now + DAY, maxRedemptions: 2, redemptions: 2, spent: 0, open: 2, lapsed: 0 },
    { code: 'OLD', note: '', active: true, redeemBy: now - 1, maxRedemptions: 5, redemptions: 1, spent: 1, open: 0, lapsed: 0 },
    { code: 'OFF', note: '', active: false, redeemBy: now + DAY, maxRedemptions: 5, redemptions: 0, spent: 0, open: 0, lapsed: 0 }
  ], now);
  ok('admin list: a note is escaped', rows.indexOf('<img') === -1 && rows.indexOf('&lt;img src=x onerror=alert(1)&gt;') !== -1);
  has('admin list: redeemed of max', rows, '<td class="num">12 / 100</td><td class="num">7</td><td class="num">4</td><td class="num">1</td>');
  has('admin list: on', rows, 'esl-badge--good">On<');
  has('admin list: fully used', rows, 'esl-badge--warn">Fully used<');
  has('admin list: expired', rows, '>Expired<');
  has('admin list: off, with a way back on', rows, 'data-ac-toggle="OFF" data-ac-on="1">Turn on<');
  has('admin list: turn off', rows, 'data-ac-toggle="ON" data-ac-on="0">Turn off<');
  has('admin list: empty', vm.runInContext('acRowsHtml([])', actx), 'No codes yet.');

  // The admin page signed out: the codes leave the page, not only the view.
  var pEls = {};
  var pEl = function (id) {
    if (!pEls[id]) {
      var cls = new Set();
      pEls[id] = { id: id, innerHTML: '', value: '', textContent: '', attrs: {},
        classList: { add: function (c) { cls.add(c); }, remove: function (c) { cls.delete(c); }, contains: function (c) { return cls.has(c); } },
        setAttribute: function (k, v) { this.attrs[k] = String(v); }, removeAttribute: function (k) { delete this.attrs[k]; },
        addEventListener: function () {} };
    }
    return pEls[id];
  };
  var pAuth = null, pAnswers = [];
  var pCtx = {
    console: console, Promise: Promise, Date: Date, window: {},
    document: { getElementById: pEl, addEventListener: function () {} },
    esLabs: {
      ADMIN_UID: 'made-up-admin', mountNav: function () {}, mountAuthGate: function () {}, toast: function () {},
      onAuthChange: function (cb) { pAuth = cb; },
      firebase: { app: function () { return { functions: function () { return { httpsCallable: function () {
        return function () { return new Promise(function (resolve) { pAnswers.push(resolve); }); };
      } }; } }; } }
    }
  };
  vm.createContext(pCtx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'admin', 'codes', 'app.js'), 'utf8'), pCtx, { filename: 'admin/codes/app.js' });
  var madeUp = { codes: [{ code: 'MADEUP-ONE', note: 'made up', active: true, redeemBy: Date.now() + DAY, maxRedemptions: 1, redemptions: 0, spent: 0, open: 0, lapsed: 0 }] };
  pAuth({ uid: 'made-up-admin' });
  pAnswers.shift()({ data: madeUp });
  await new Promise(function (r) { setImmediate(r); });
  ok('admin page: the admin sees the codes', pEl('ac-app').classList.contains('show') && pEl('ac-body').innerHTML.indexOf('MADEUP-ONE') !== -1);
  pEl('ac-made').innerHTML = '<div>Code MADEUP-ONE is live</div>';
  pAuth(null);
  eq('admin page signed out: no code left in the page', [pEl('ac-app').classList.contains('show'), pEl('ac-body').innerHTML, pEl('ac-made').innerHTML, vm.runInContext('acCodes.length', pCtx), vm.runInContext('acLoaded', pCtx)], [false, '', '', 0, false]);
  pAuth({ uid: 'made-up-admin' });
  var late = pAnswers.shift();
  ok('admin page: signing back in loads the list again', typeof late === 'function');
  pAuth({ uid: 'made-up-runner' });
  if (late) late({ data: madeUp });
  await new Promise(function (r) { setImmediate(r); });
  ok('admin page: a list that arrives after a switch of account is dropped', pEl('ac-body').innerHTML === '' && vm.runInContext('acCodes.length', pCtx) === 0);

  console.log('access-codes (page): ' + (checks - failures) + ' of ' + checks + ' checks passed');
  if (failures) process.exit(1);
}
main().catch(function (e) { console.error(e); process.exit(1); });
