// ════════════════════════════════════════════════════════════════
// shared/temp-password.test.js
//
// The "Choose your own password" reminder in shared/site.js, for accounts
// the admin added with a temporary password (functions/new-accounts.js):
//   - who is asked: the real signed-in user whose users doc has
//     tempPassword and whose account still has a password; never the admin;
//     not again in a tab where they chose "Not now";
//   - who has the reminder cleared instead: an account with no password
//     left (signed in with Google, which takes the password off);
//   - the dialog is wired to the users doc watcher and to signing out,
//     clears the reminder after the password is saved, and falls back to
//     asking for the temporary password when Firebase wants a recent sign-in.
// Run with plain node:
//
//   node shared/temp-password.test.js
//
// site.js runs against fakes; nothing reaches the network. Values are made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');
var SRC = fs.readFileSync(path.join(__dirname, 'site.js'), 'utf8');
var ADMIN = /var ADMIN_UID = '([^']+)'/.exec(SRC)[1];

var checks = 0, failures = 0;
function eq(name, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + name + ': got ' + g + ', want ' + w); }
}
function ok(name, cond) { checks++; if (!cond) { failures++; console.log('  FAIL ' + name); } }

// Load site.js on a bare fake page, for esLabs.
var el = { style: {}, classList: { add: function () {}, remove: function () {}, toggle: function () {} }, setAttribute: function () {}, getAttribute: function () { return null; } };
var ref = { collection: function () { return ref; }, doc: function () { return ref; }, where: function () { return ref; }, onSnapshot: function () { return function () {}; } };
var firebase = { apps: [1], auth: function () { return { onAuthStateChanged: function () {} }; }, firestore: function () { return ref; } };
firebase.auth.GoogleAuthProvider = function () { this.setCustomParameters = function () {}; };
var store = function () { var s = {}; return { getItem: function (k) { return k in s ? s[k] : null; }, setItem: function (k, v) { s[k] = String(v); }, removeItem: function (k) { delete s[k]; } }; };
var ctx = {
  firebase: firebase, console: { error: function () {}, warn: function () {}, log: function () {} },
  URL: URL, URLSearchParams: URLSearchParams, Promise: Promise,
  location: { hostname: 'localhost', pathname: '/', search: '', hash: '', origin: 'http://localhost', href: 'http://localhost/', assign: function () {} },
  navigator: { language: 'en-US', userAgent: 'test' }, screen: { width: 1280, height: 800 },
  performance: { getEntriesByType: function () { return [{ type: 'navigate' }]; } },
  localStorage: store(), sessionStorage: store(),
  document: { referrer: '', readyState: 'complete', documentElement: el, body: el, querySelector: function () { return null; }, querySelectorAll: function () { return []; }, getElementById: function () { return null; }, createElement: function () { return el; }, addEventListener: function () {} },
  addEventListener: function () {}, removeEventListener: function () {}, setTimeout: function () { return 0; }, clearTimeout: function () {},
  fetch: function () { return Promise.resolve({}); }
};
ctx.window = ctx;
vm.runInNewContext(SRC, ctx);
var step = ctx.esLabs._tempPasswordStep;
ok('esLabs exposes the step for this test', typeof step === 'function');

var pwUser = { uid: 'u1', email: 'pat@example.test', providerData: [{ providerId: 'password' }] };
var both = { uid: 'u1', providerData: [{ providerId: 'google.com' }, { providerId: 'password' }] };
var google = { uid: 'u1', providerData: [{ providerId: 'google.com' }] };
var doc = { tempPassword: true, email: 'pat@example.test' };

eq('temporary password, still has it: ask', step(doc, pwUser, null), 'ask');
eq('Google linked too, password kept: ask', step(doc, both, null), 'ask');
eq('"Not now" in this tab: not asked', step(doc, pwUser, 'u1'), '');
eq('"Not now" was for another account: ask', step(doc, pwUser, 'u2'), 'ask');
eq('password gone (signed in with Google): clear', step(doc, google, null), 'clear');
eq('... also after "Not now"', step(doc, google, 'u1'), 'clear');
eq('no reminder: nothing', step({ email: 'pat@example.test' }, pwUser, null), '');
eq('reminder not exactly true: nothing', step({ tempPassword: 'yes' }, pwUser, null), '');
eq('no users doc yet: nothing', step(null, pwUser, null), '');
eq('signed out: nothing', step(doc, null, null), '');
eq('the admin: nothing', step(doc, { uid: ADMIN, providerData: [{ providerId: 'password' }] }, null), '');
eq('no providerData: clear', step(doc, { uid: 'u1' }, null), 'clear');

// Wiring, read from the source.
var watcher = SRC.slice(SRC.indexOf('function attachPassWatchers'), SRC.indexOf('passWatchers.payments'));
ok('the users doc watcher checks the reminder', watcher.indexOf('checkTempPassword();') !== -1);
var onAuth = SRC.slice(SRC.indexOf('auth.onAuthStateChanged(function (user) {'), SRC.indexOf('// Safety net'));
ok('signing out closes the dialog and ends "Not now"', /else \{ tempPwForget\(\); checkTempPassword\(\); \}/.test(onAuth));
ok('... which removes the tab\'s key', /function tempPwForget\(\) \{\s*try \{ sessionStorage\.removeItem\(TEMP_PW_LATER_KEY\); \}/.test(SRC));
var flow = SRC.slice(SRC.indexOf('function wireTempPasswordDialog'), SRC.indexOf('// ── Toast, dialog, motion helpers'));
ok('saves with updatePassword', flow.indexOf('u.updatePassword(pw.value)') !== -1);
ok('then clears the reminder', flow.indexOf('clearTempPasswordFlag(u.uid)') > flow.indexOf('u.updatePassword(pw.value)'));
ok('clearing deletes the field', /update\(\{ tempPassword: firebase\.firestore\.FieldValue\.delete\(\) \}\)/.test(SRC));
ok('a stale sign-in asks for the temporary password', flow.indexOf("code === 'auth/requires-recent-login'") !== -1 && flow.indexOf("curField.style.display = ''") !== -1);
ok('... and signs in again with it', flow.indexOf('reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, cur.value))') !== -1);
ok('at least 8 characters, as the admin dialog', /var TEMP_PW_MIN = 8;/.test(SRC)
  && /var MU_PW_MIN = 8/.test(fs.readFileSync(path.join(__dirname, '..', 'admin', 'users', 'add-user.js'), 'utf8')));
ok('"Not now" is kept per tab', /sessionStorage\.setItem\(TEMP_PW_LATER_KEY, uid\)/.test(SRC));
ok('password managers get the username', /autocomplete="username"/.test(flow + SRC.slice(SRC.indexOf('function showTempPasswordDialog'))));

console.log('temp-password: ' + (checks - failures) + '/' + checks + ' checks passed');
if (failures) process.exit(1);
