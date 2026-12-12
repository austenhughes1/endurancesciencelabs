// ════════════════════════════════════════════════════════════════
// functions/new-accounts.test.js
//
// Manage Users' "Add user" (functions/new-accounts.js) over the in-memory
// Firestore in fake-firestore.js and a fake Firebase Auth:
//   - only the admin adds users;
//   - the input: email lower-cased and checked, name one line and never an
//     email, role athlete or coach, temporary password 8 to 128 characters
//     with no spaces;
//   - an email that already has an account is refused and its password left
//     alone (also when one appears between the lookup and the create);
//   - the Auth account gets the password, the name and an unverified email;
//     users/{uid} gets the role, signupSource "admin" and tempPassword;
//   - a users doc that can't be written takes the Auth account back out;
//   - the email: only when asked; to the person, with the email, the
//     password and the sign-in link; "not_configured" without SMTP settings,
//     "failed" when sending fails (the account stays); nothing logs the
//     password;
//   - index.js exports the callable with the same admin uid and SMTP transport.
// Run with plain node:
//
//   node functions/new-accounts.test.js
//
// All ids, emails, names and passwords here are made up (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs');
var path = require('path');
var ff = require('./fake-firestore');

function HttpsError(code, message) { this.code = code; this.message = message; }

// Fake Firebase Auth: accounts by uid.
var accounts = new Map();
var authCalls = [];
var authFail = {};
var nextUid = 0;
function authErr(code) { var e = new Error(code); e.code = code; return e; }
var fakeAuth = {
  getUserByEmail: async function (email) {
    authCalls.push(['getUserByEmail', email]);
    if (authFail.lookup) throw authErr(authFail.lookup);
    for (var rec of accounts.values()) if (rec.email === email) return rec;
    if (authFail.appearsAfterLookup) {
      accounts.set('raced', { uid: 'raced', email: email, password: 'their-own-pw' });
    }
    throw authErr('auth/user-not-found');
  },
  createUser: async function (props) {
    authCalls.push(['createUser', Object.assign({}, props)]);
    if (authFail.create) throw authErr(authFail.create);
    for (var rec of accounts.values()) if (rec.email === props.email) throw authErr('auth/email-already-exists');
    var uid = 'new-uid-' + (++nextUid);
    var r = Object.assign({ uid: uid }, props);
    accounts.set(uid, r);
    return r;
  },
  deleteUser: async function (uid) { authCalls.push(['deleteUser', uid]); accounts.delete(uid); },
};

var firestoreFn = function () { return ff.db; };
firestoreFn.Timestamp = ff.Timestamp;
firestoreFn.FieldValue = ff.FieldValue;
var fakes = {
  'firebase-admin': { firestore: firestoreFn, auth: function () { return fakeAuth; } },
  'firebase-functions/v2/https': { onCall: function (opts, fn) { fn.opts = opts; return fn; }, HttpsError: HttpsError },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var na = require('./new-accounts');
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
async function rejects(label, p, code, msgPart) {
  try { await p; checks++; failures++; console.log('  FAIL ' + label + ': did not throw'); }
  catch (e) {
    eq(label, e && e.code, code);
    if (msgPart) ok(label + ' (message)', e && String(e.message).indexOf(msgPart) !== -1, e && e.message);
  }
}

// Mail and logs.
var sent = [];
var mailFails = false;
var transportCfgs = [];
na.setTransport(function (cfg) {
  transportCfgs.push(cfg);
  return { sendMail: async function (m) { if (mailFails) throw new Error('smtp down'); sent.push(m); } };
});
var logged = [];
var log = {
  warn: function () { logged.push([].slice.call(arguments).join(' ')); },
  error: function () { logged.push([].slice.call(arguments).join(' ')); },
};
var SMTP = { SMTP_USER: 'hello@example.test', SMTP_PASS: 'app-pass' };
var PW = 'Tmp4-Kq7m-Xp3t';

function reset() {
  ff.store.clear(); accounts.clear(); authCalls = []; authFail = {};
  sent = []; mailFails = false; transportCfgs = []; logged = [];
}
function call(uid, data) {
  return na.adminCreateUser({ auth: uid ? { uid: uid } : null, data: data });
}
function input(o) {
  return Object.assign({ email: 'Runner.One@Example.test', name: 'Pat Runner', role: 'athlete', password: PW, sendEmail: true }, o);
}

async function main() {
  // ── Who may call ──
  reset();
  await rejects('signed out', call(null, input()), 'permission-denied');
  await rejects('not the admin', call('someone-else', input()), 'permission-denied');
  eq('... nothing touched Auth', authCalls.length, 0);
  ok('callable allows CORS', na.adminCreateUser.opts && na.adminCreateUser.opts.cors === true);

  // ── Input ──
  var c = na.checkInput(input({ email: '  Runner.One@Example.test ', name: ' Pat \n Runner ' }));
  eq('email trimmed and lower-cased', c.email, 'runner.one@example.test');
  eq('name on one line', c.name, 'Pat Runner');
  eq('role kept', c.role, 'athlete');
  eq('sendEmail true', c.sendEmail, true);
  eq('role defaults to athlete', na.checkInput(input({ role: undefined })).role, 'athlete');
  eq('coach allowed', na.checkInput(input({ role: 'coach' })).role, 'coach');
  eq('sendEmail only when true', na.checkInput(input({ sendEmail: 'yes' })).sendEmail, false);
  eq('name may be blank', na.checkInput(input({ name: '' })).name, '');
  eq('long name capped', na.checkInput(input({ name: 'x'.repeat(200) })).name.length, 80);
  function bad(label, o, msgPart) {
    try { na.checkInput(input(o)); checks++; failures++; console.log('  FAIL ' + label + ': accepted'); }
    catch (e) {
      eq(label, e.code, 'invalid-argument');
      if (msgPart) ok(label + ' (message)', String(e.message).indexOf(msgPart) !== -1, e.message);
    }
  }
  bad('no email', { email: '' }, 'email');
  bad('not an email', { email: 'runner' });
  bad('two addresses', { email: 'a@example.test, b@example.test' });
  bad('header break in email', { email: 'a@example.test\nBcc: b@example.test' });
  bad('email as the name', { name: 'pat@example.test' }, 'name');
  bad('admin role refused', { role: 'admin' }, 'athlete or coach');
  bad('short password', { password: 'Ab3-xyz' }, '8 to 128');
  bad('long password', { password: 'a'.repeat(129) });
  bad('password with a space', { password: 'abcd efgh' }, 'spaces');
  bad('password not a string', { password: 12345678 });
  eq('8 characters is enough', na.checkInput(input({ password: 'abcdefgh' })).password, 'abcdefgh');

  // ── Create, with the email ──
  reset();
  var out = await na.createUser(input(), SMTP, log);
  var uid = out.uid;
  eq('result', out, { uid: uid, email: 'runner.one@example.test', name: 'Pat Runner', role: 'athlete', emailed: 'sent' });
  var acct = accounts.get(uid);
  eq('Auth account: email, password, name, unverified', { email: acct.email, password: acct.password, displayName: acct.displayName, emailVerified: acct.emailVerified },
    { email: 'runner.one@example.test', password: PW, displayName: 'Pat Runner', emailVerified: false });
  var doc = ff.store.get('users/' + uid);
  ok('users doc written', !!doc);
  eq('users doc fields', {
    email: doc.email, displayName: doc.displayName, role: doc.role, coachUid: doc.coachUid,
    stravaConnected: doc.stravaConnected, signupSource: doc.signupSource, tempPassword: doc.tempPassword,
  }, { email: 'runner.one@example.test', displayName: 'Pat Runner', role: 'athlete', coachUid: null,
    stravaConnected: false, signupSource: 'admin', tempPassword: true });
  ok('users doc has a createdAt time', doc.createdAt && typeof doc.createdAt.toMillis === 'function');
  ok('the password is not in the users doc', JSON.stringify(doc).indexOf(PW) === -1);
  ok('no entitlements on the new doc', doc.features === undefined && doc.formAnalyzerPassUntil === undefined);

  eq('one email sent', sent.length, 1);
  var m = sent[0];
  eq('to the person', m.to, 'runner.one@example.test');
  eq('from the site mailbox', m.from, { name: 'Endurance Science Labs', address: 'hello@example.test' });
  eq('subject', m.subject, 'Your Endurance Science Labs account');
  ok('text greets by first name', m.text.indexOf('Hi Pat,') === 0, m.text.slice(0, 40));
  ok('text has the email', m.text.indexOf('Email: runner.one@example.test') !== -1);
  ok('text has the temporary password', m.text.indexOf('Temporary password: ' + PW) !== -1);
  var link = 'https://endurancesciencelabs.com/account/?setup=1&email=runner.one%40example.test';
  eq('sign-in link', na.signInUrl('runner.one@example.test'), link);
  ok('text has the sign-in link', m.text.indexOf(link) !== -1);
  ok('html has the password in bold', m.html.indexOf('<strong>' + PW + '</strong>') !== -1);
  ok('html has the link', m.html.indexOf('href="' + link.replace(/&/g, '&amp;') + '"') !== -1);
  ok('says they will choose their own password', m.text.indexOf('choose your own password') !== -1);
  eq('transport got the SMTP settings', transportCfgs[0] && transportCfgs[0].user, 'hello@example.test');
  ok('nothing logged the password', logged.join('\n').indexOf(PW) === -1, logged);

  // Name blank: greeting and displayName fall back.
  reset();
  out = await na.createUser(input({ name: '', email: 'jo@example.test' }), SMTP, log);
  eq('blank name: displayName from the email', ff.store.get('users/' + out.uid).displayName, 'jo');
  ok('blank name: no displayName on Auth', !('displayName' in accounts.get(out.uid)));
  ok('blank name: "Hi there,"', sent[0].text.indexOf('Hi there,') === 0);

  // Coach.
  reset();
  out = await na.createUser(input({ role: 'coach' }), SMTP, log);
  eq('coach role saved', ff.store.get('users/' + out.uid).role, 'coach');

  // ── Without the email ──
  reset();
  out = await na.createUser(input({ sendEmail: false }), SMTP, log);
  eq('not asked: skipped', out.emailed, 'skipped');
  eq('not asked: nothing sent', sent.length, 0);
  ok('not asked: account made', accounts.has(out.uid) && ff.store.has('users/' + out.uid));

  reset();
  out = await na.createUser(input(), {}, log);
  eq('no SMTP settings: not_configured', out.emailed, 'not_configured');
  ok('no SMTP settings: account made', accounts.has(out.uid));

  reset();
  mailFails = true;
  out = await na.createUser(input(), SMTP, log);
  eq('send fails: failed', out.emailed, 'failed');
  ok('send fails: account stays', accounts.has(out.uid) && ff.store.has('users/' + out.uid));
  ok('send fails: logged without the password', logged.length > 0 && logged.join('\n').indexOf(PW) === -1, logged);

  // ── Existing accounts are never changed ──
  reset();
  accounts.set('old-uid', { uid: 'old-uid', email: 'runner.one@example.test', password: 'their-own-pw' });
  await rejects('existing account refused', na.createUser(input(), SMTP, log), 'already-exists', 'already exists');
  eq('... its password unchanged', accounts.get('old-uid').password, 'their-own-pw');
  ok('... no create call', !authCalls.some(function (a) { return a[0] === 'createUser'; }));
  eq('... no email', sent.length, 0);
  eq('... no users doc', ff.store.size, 0);

  reset();
  authFail.appearsAfterLookup = true;
  await rejects('account made between lookup and create', na.createUser(input(), SMTP, log), 'already-exists');
  eq('... its password unchanged', accounts.get('raced').password, 'their-own-pw');
  eq('... no email', sent.length, 0);

  reset();
  authFail.lookup = 'auth/internal-error';
  await rejects('lookup fails', na.createUser(input(), SMTP, log), 'internal');
  ok('... no create call', !authCalls.some(function (a) { return a[0] === 'createUser'; }));

  reset();
  authFail.create = 'auth/invalid-password';
  await rejects('Firebase refuses the password', na.createUser(input(), SMTP, log), 'invalid-argument');
  reset();
  authFail.create = 'auth/internal-error';
  await rejects('create fails', na.createUser(input(), SMTP, log), 'internal');
  eq('... no users doc', ff.store.size, 0);

  // ── A users doc that can't be written undoes the account ──
  reset();
  var realCollection = ff.db.collection;
  ff.db.collection = function (name) {
    var q = realCollection.call(ff.db, name);
    if (name !== 'users') return q;
    return { doc: function () { return { set: async function () { throw new Error('PERMISSION_DENIED'); } }; } };
  };
  try {
    await rejects('users doc fails', na.createUser(input(), SMTP, log), 'internal', 'Nothing was created');
  } finally {
    ff.db.collection = realCollection;
  }
  eq('... Auth account deleted again', accounts.size, 0);
  ok('... deleteUser called', authCalls.some(function (a) { return a[0] === 'deleteUser'; }));
  eq('... no email', sent.length, 0);

  // ── Through the callable ──
  reset();
  var saved = { u: process.env.SMTP_USER, p: process.env.SMTP_PASS };
  process.env.SMTP_USER = SMTP.SMTP_USER; process.env.SMTP_PASS = SMTP.SMTP_PASS;
  try {
    out = await call(na.ADMIN_UID, input({ email: 'two@example.test' }));
  } finally {
    if (saved.u === undefined) delete process.env.SMTP_USER; else process.env.SMTP_USER = saved.u;
    if (saved.p === undefined) delete process.env.SMTP_PASS; else process.env.SMTP_PASS = saved.p;
  }
  eq('admin call: account made and emailed', [accounts.has(out.uid), out.emailed], [true, 'sent']);

  // ── index.js ──
  var idx = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  var m2 = /const ADMIN_UID = "([^"]+)"/.exec(idx);
  eq('same admin uid as index.js', na.ADMIN_UID, m2 && m2[1]);
  ok('index.js requires the module', idx.indexOf('const newAccounts = require("./new-accounts");') !== -1);
  ok('index.js gives it the SMTP transport', idx.indexOf('newAccounts.setTransport(smtpTransport);') !== -1);
  ok('index.js exports adminCreateUser', idx.indexOf('exports.adminCreateUser = newAccounts.adminCreateUser;') !== -1);
  var del = idx.slice(idx.indexOf('exports.adminDeleteUser'));
  ok('adminDeleteUser deletes the users doc (and the reminder with it)', /db\.collection\("users"\)\.doc\(\w+\)\.delete\(\)|userRef\.delete\(\)|recursiveDelete/.test(del));
  var rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules.txt'), 'utf8');
  var prot = /function protectedUserFields\(\) \{([\s\S]*?)\}/.exec(rules);
  ok('rules: the owner may clear tempPassword (not a protected field)', prot && prot[1].indexOf('tempPassword') === -1);

  console.log('new-accounts: ' + (checks - failures) + '/' + checks + ' checks passed');
  if (failures) process.exit(1);
}
main().catch(function (e) { console.error(e); process.exit(1); });
