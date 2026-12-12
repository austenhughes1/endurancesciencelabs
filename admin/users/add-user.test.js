// ════════════════════════════════════════════════════════════════
// admin/users/add-user.test.js
//
// The helpers of Manage Users' "Add user" dialog (admin/users/add-user.js):
//   - made passwords: three groups of four, no look-alike characters,
//     always an upper-case letter, a lower-case letter and a digit, and
//     ones the server accepts;
//   - the form check agrees with functions/new-accounts.js checkInput on
//     what it refuses and allows;
//   - the copied details and the sign-in link (the same link the server's
//     email has);
//   - the result panel for each email outcome, with everything escaped;
//   - the page loads the script, with the dialog's ids in place.
// Run with plain node:
//
//   node admin/users/add-user.test.js
//
// Every email, name and password here is made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), path = require('path'), crypto = require('crypto');
var Module = require('module');
var au = require('./add-user');

// The server's checkInput, loaded with stand-ins for the Firebase packages.
function HttpsError(code, message) { this.code = code; this.message = message; }
var fakes = {
  'firebase-admin': { firestore: function () { return {}; }, auth: function () { return {}; } },
  'firebase-functions/v2/https': { onCall: function (o, fn) { return fn; }, HttpsError: HttpsError },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var na = require('../../functions/new-accounts');
Module._load = realLoad;

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function serverAccepts(v) {
  try { na.checkInput(v); return true; } catch (e) { return false; }
}

// ── Made passwords ──
ok('alphabet has no look-alikes', !/[0O1Il]/.test(au.MU_PW_ALPHABET));
var shape = /^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/;
var seen = new Set(), allGood = true, bad = null;
for (var i = 0; i < 2000; i++) {
  var pw = au.muGenPassword(function (n) { return crypto.randomInt(n); });
  seen.add(pw);
  if (!shape.test(pw) || /[0O1Il]/.test(pw) || !/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/[0-9]/.test(pw)
      || !serverAccepts({ email: 'a@example.test', password: pw })) { allGood = false; bad = pw; break; }
}
ok('2000 made passwords: shape, classes, accepted by the server', allGood, bad);
ok('... and all different', seen.size === 2000, seen.size);
// A random source that first gives only "A": the maker draws again.
var calls = 0;
var pw2 = au.muGenPassword(function (n) { calls++; return calls <= 12 ? 0 : crypto.randomInt(n); });
ok('a draw without every class is drawn again', calls > 12 && /[a-z]/.test(pw2) && /[0-9]/.test(pw2), pw2);

// ── The form check agrees with the server ──
var base = { email: 'pat@example.test', name: 'Pat Runner', role: 'athlete', password: 'Kq7m-Xp3t-Rw9z' };
var cases = [
  ['fine', {}],
  ['no name', { name: '' }],
  ['email with spaces around', { email: '  pat@example.test ' }],
  ['no email', { email: '' }],
  ['not an email', { email: 'pat' }],
  ['two emails', { email: 'a@example.test,b@example.test' }],
  ['email as the name', { name: 'pat@example.test' }],
  ['7 characters', { password: 'abcdefg' }],
  ['8 characters', { password: 'abcdefgh' }],
  ['128 characters', { password: 'a'.repeat(128) }],
  ['129 characters', { password: 'a'.repeat(129) }],
  ['a space', { password: 'abcd efgh' }],
  ['a tab', { password: 'abcd\tefgh' }],
];
cases.forEach(function (c) {
  var v = Object.assign({}, base, c[1]);
  eq('form and server agree: ' + c[0], au.muAddProblem(v) === null, serverAccepts(v));
});
eq('problem names the field: email', au.muAddProblem(Object.assign({}, base, { email: 'x' })).field, 'email');
eq('problem names the field: name', au.muAddProblem(Object.assign({}, base, { name: 'a@b.test' })).field, 'name');
eq('problem names the field: password', au.muAddProblem(Object.assign({}, base, { password: 'short' })).field, 'password');

// ── Link and copied details ──
eq('sign-in link is the email\'s', au.muSignInUrl('pat+1@example.test'), na.signInUrl('pat+1@example.test'));
eq('copied details', au.muCredText('pat@example.test', 'Kq7m-Xp3t-Rw9z'),
  'Email: pat@example.test\nTemporary password: Kq7m-Xp3t-Rw9z\nSign in: https://endurancesciencelabs.com/account/?setup=1&email=pat%40example.test\n');

// ── Result panel ──
function res(o) { return Object.assign({ uid: 'u1', email: 'pat@example.test', name: 'Pat Runner', role: 'athlete', emailed: 'sent' }, o); }
var h = au.muAddResultHtml(res(), 'Kq7m-Xp3t-Rw9z');
ok('sent: good callout', h.indexOf('esl-callout--good') !== -1 && h.indexOf('Account created and emailed') !== -1);
ok('sent: names who and the role', h.indexOf('Pat Runner (pat@example.test) is a new athlete.') !== -1);
ok('shows the password', h.indexOf('<dd class="mu-add-pw">Kq7m-Xp3t-Rw9z</dd>') !== -1);
ok('says it is not kept', h.indexOf('isn’t kept anywhere') !== -1);
ok('skipped: no email sent', au.muAddResultHtml(res({ emailed: 'skipped' }), 'x').indexOf('No email was sent') !== -1);
var hf = au.muAddResultHtml(res({ emailed: 'failed' }), 'x');
ok('failed: warn callout, pass on by hand', hf.indexOf('esl-callout--warn') !== -1 && hf.indexOf('by hand') !== -1);
ok('not_configured: names the settings', au.muAddResultHtml(res({ emailed: 'not_configured' }), 'x').indexOf('SMTP_USER and SMTP_PASS') !== -1);
ok('coach role', au.muAddResultHtml(res({ role: 'coach' }), 'x').indexOf('is a new coach.') !== -1);
ok('no name: email only', au.muAddResultHtml(res({ name: '' }), 'x').indexOf('pat@example.test is a new athlete.') !== -1);
var he = au.muAddResultHtml(res({ name: '<img src=x>', email: 'a"b@example.test' }), '<pw>&');
ok('escaped', he.indexOf('<img') === -1 && he.indexOf('&lt;pw&gt;&amp;') !== -1 && he.indexOf('a&quot;b@') !== -1);

// ── The page ──
var html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
ok('page loads add-user.js after app.js', /<script src="\.\/app\.js\?v=\d+"><\/script>\s*<script src="\.\/add-user\.js\?v=\d+"><\/script>/.test(html));
['mu-add-btn', 'mu-add', 'mu-add-form', 'mu-add-done', 'mu-add-error', 'mu-add-submit', 'mu-add-email', 'mu-add-name', 'mu-add-role', 'mu-add-password', 'mu-add-send'].forEach(function (id) {
  ok('page has #' + id, html.indexOf('id="' + id + '"') !== -1);
});
ok('the email box is ticked to start', /id="mu-add-send" checked/.test(html));
ok('the dialog starts hidden', /<div class="esl-modal" id="mu-add" hidden>/.test(html));
var js = fs.readFileSync(path.join(__dirname, 'add-user.js'), 'utf8');
ok('calls adminCreateUser', js.indexOf("httpsCallable('adminCreateUser')") !== -1);
ok('reloads the table after a create', js.indexOf('window.muRetryLoad()') !== -1);
ok('app.js still offers the reload', fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8').indexOf('window.muRetryLoad = loadUsers;') !== -1);

console.log('add-user: ' + (checks - failures) + '/' + checks + ' checks passed');
if (failures) process.exit(1);
