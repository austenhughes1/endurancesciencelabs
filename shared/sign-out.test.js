// ════════════════════════════════════════════════════════════════
// shared/sign-out.test.js
//
// What esLabs.signOut() in shared/site.js leaves behind for the next person
// at the same browser, and how Continue with Google signs in:
//   - signOut deletes the IndexedDB database esFormLab writes its frame
//     snapshots to (EFL_SNAP_DB in esformlab/saved-analyses.js);
//   - it removes esFormLab's per-person keys under the names esFormLab uses:
//     the code from a ?code= link (EFL_CODE_KEY, esformlab/access-codes.js)
//     and the session to reopen after checkout (esformlab/auth-paywall.js),
//     and the act-as choice;
//   - it keeps what isn't a person's (the theme), and ends the Firebase session;
//   - signInGoogle always asks Google for its account chooser, with the
//     login hint when one is given.
// Run with plain node:
//
//   node shared/sign-out.test.js
//
// site.js runs on a minimal stubbed window; nothing reaches the network.
// Values are made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');
var ROOT = path.join(__dirname, '..');
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
var SRC = read('shared/site.js');

var checks = 0, failures = 0;
function eq(name, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + name + ': got ' + g + ', want ' + w); }
}
function ok(name, cond) { checks++; if (!cond) { failures++; console.log('  FAIL ' + name); } }
function grab(name, src, re) {
  var m = re.exec(src);
  ok(name + ' is found in the source', !!m);
  return m ? m[1] : null;
}

// The names esFormLab itself writes, read from its source.
var paywall = read('esformlab/auth-paywall.js');
var SNAP_DB = grab('EFL_SNAP_DB', read('esformlab/saved-analyses.js'), /var EFL_SNAP_DB = '([^']+)'/);
var CODE_KEY = grab('EFL_CODE_KEY', read('esformlab/access-codes.js'), /var EFL_CODE_KEY = '([^']+)'/);
var RESUME_KEY = grab('the resume key', paywall, /localStorage\.setItem\('([^']+)', resumeId\)/);
ok('... and read back under the same name', paywall.indexOf("localStorage.getItem('" + RESUME_KEY + "')") !== -1);
var ACT_AS_KEY = grab('ACT_AS_KEY', SRC, /var ACT_AS_KEY = '([^']+)'/);

// A minimal window for site.js: fake Firebase, storage and IndexedDB.
var store = function () {
  var s = {};
  return {
    getItem: function (k) { return k in s ? s[k] : null; }, setItem: function (k, v) { s[k] = String(v); },
    removeItem: function (k) { delete s[k]; }, keys: function () { return Object.keys(s).sort(); }
  };
};
var el = { style: {}, classList: { add: function () {}, remove: function () {}, toggle: function () {} }, setAttribute: function () {}, getAttribute: function () { return null; } };
var ref = { collection: function () { return ref; }, doc: function () { return ref; }, where: function () { return ref; }, onSnapshot: function () { return function () {}; } };
var calls = { signOut: 0, deleted: [], params: [], popups: 0 };
var fakeAuth = {
  onAuthStateChanged: function () {},
  signOut: function () { calls.signOut++; return Promise.resolve(); },
  signInWithPopup: function () { calls.popups++; return Promise.resolve({}); }
};
var firebase = { apps: [1], auth: function () { return fakeAuth; }, firestore: function () { return ref; } };
firebase.auth.GoogleAuthProvider = function () {
  this.setCustomParameters = function (p) { calls.params.push(JSON.parse(JSON.stringify(p))); };
};
var local = store(), session = store();
var ctx = {
  firebase: firebase, console: { error: function () {}, warn: function () {}, log: function () {} },
  URL: URL, URLSearchParams: URLSearchParams, Promise: Promise, JSON: JSON,
  location: { hostname: 'localhost', pathname: '/', search: '', hash: '', origin: 'http://localhost', href: 'http://localhost/', assign: function () {}, reload: function () {} },
  navigator: { language: 'en-US', userAgent: 'test' }, screen: { width: 1280, height: 800 },
  performance: { getEntriesByType: function () { return [{ type: 'navigate' }]; } },
  localStorage: local, sessionStorage: session,
  indexedDB: { deleteDatabase: function (name) { calls.deleted.push(name); return {}; } },
  document: { referrer: '', readyState: 'complete', documentElement: el, body: el, querySelector: function () { return null; }, querySelectorAll: function () { return []; }, getElementById: function () { return null; }, createElement: function () { return el; }, addEventListener: function () {} },
  addEventListener: function () {}, removeEventListener: function () {}, setTimeout: function () { return 0; }, clearTimeout: function () {},
  fetch: function () { return Promise.resolve({}); }
};
ctx.window = ctx;
vm.runInNewContext(SRC, ctx);
ok('esLabs.signOut is exposed', typeof ctx.esLabs.signOut === 'function');

async function main() {
  // ── signOut: what a runner leaves in this browser goes ──
  local.setItem(CODE_KEY, JSON.stringify({ code: 'MADEUP-CODE', at: Date.now() }));
  local.setItem(RESUME_KEY, 'made-up-doc-id');
  local.setItem('esl-theme', 'light');
  session.setItem(ACT_AS_KEY, JSON.stringify({ uid: 'made-up-athlete' }));
  calls.deleted = [];
  await ctx.esLabs.signOut();
  eq('signOut deletes the database esFormLab keeps frame snapshots in', calls.deleted, [SNAP_DB]);
  eq('... which is esformlab-local', SNAP_DB, 'esformlab-local');
  eq('the ?code= link\'s code is gone', local.getItem(CODE_KEY), null);
  eq('the session to reopen after checkout is gone', local.getItem(RESUME_KEY), null);
  eq('act-as is gone', session.getItem(ACT_AS_KEY), null);
  eq('the theme stays', local.keys(), ['esl-theme']);
  eq('the Firebase session ends', calls.signOut, 1);

  // Nothing stored, or storage that throws: signOut still signs out.
  var bad = function () { throw new Error('storage off'); };
  ctx.localStorage = { getItem: bad, setItem: bad, removeItem: bad };
  ctx.sessionStorage = { getItem: bad, setItem: bad, removeItem: bad };
  ctx.indexedDB = { deleteDatabase: bad };
  var threw = false;
  try { await ctx.esLabs.signOut(); } catch (e) { threw = true; }
  ok('storage that throws doesn\'t stop the sign-out', !threw && calls.signOut === 2);
  ctx.localStorage = local; ctx.sessionStorage = session;

  // ── Continue with Google always asks which account ──
  calls.params = [];
  await ctx.esLabs.signInGoogle();
  await ctx.esLabs.signInGoogle('runner@example.test');
  eq('the account chooser, with no hint and with one', calls.params, [
    { prompt: 'select_account' },
    { prompt: 'select_account', login_hint: 'runner@example.test' }
  ]);
  eq('both open the popup', calls.popups, 2);

  console.log('sign-out: ' + (checks - failures) + '/' + checks + ' checks passed');
  if (failures) process.exit(1);
}
main().catch(function (e) { console.error(e); process.exit(1); });
