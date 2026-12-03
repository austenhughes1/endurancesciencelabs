// ════════════════════════════════════════════════════════════════
// functions/event-report.test.js
//
// esFormLab at events: the runner checks, documents and email in
// event-report.js, and the callable that uses them (index.js
// sendEventReport, loaded with stand-ins for Firebase, the renderers
// and nodemailer). Run with plain node:
//
//   node functions/event-report.test.js
//
// All values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var ev = require('./event-report');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; console.log('  FAIL ' + label + ': got ' + a + ', want ' + b); }
}
function ok(label, cond, info) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (info !== undefined ? ': ' + JSON.stringify(info) : '')); }
}
function has(label, text, part) { ok(label + ' (has ' + JSON.stringify(part) + ')', String(text).indexOf(part) !== -1, String(text).slice(0, 400)); }
function lacks(label, text, part) { ok(label + ' (lacks ' + JSON.stringify(part) + ')', String(text).indexOf(part) === -1, String(text).slice(0, 400)); }

var ADMIN = '2z9Z3K5ZwShvadUuqZmwMv0s1Od2';
var NOW = 1796260146;
var cfg = { host: 'smtp.example.test', port: 465, secure: true, user: 'coach@example.test', pass: 'pw', notifyTo: 'coach@example.test' };

function fakeTransport(fail) {
  var t = { sent: [] };
  t.sendMail = async function (m) {
    if (fail) throw new Error('550 refused');
    t.sent.push(m);
    return { messageId: 'm' + t.sent.length };
  };
  return t;
}
var quietLog = { lines: [], error: function () { quietLog.lines.push(Array.prototype.join.call(arguments, ' ')); }, warn: function () {}, log: function () {} };

function token(over) {
  return Object.assign({ uid: 'u_runner', email: 'Jamie@Example.test', name: 'Jamie Test', auth_time: NOW - 30, firebase: { sign_in_provider: 'google.com' } }, over || {});
}

// A made-up analysis: one side phase, one back phase, two issues.
var SAVED_PHASES = {
  l_foot: { t: 1.25, detected: true, sideView: true, quality: 'strong', metrics: { leadKnee: 162.4, leadSide: 'L', junk: 'x' } },
  mid_back_l: { t: 2.5, detected: true, quality: 'fair', frontBackMetrics: { hipDrop: 4.1, stanceSide: 'left', evil: '<b>' } },
  not_a_phase: { t: 3 },
};
var ISSUES = {
  overstriding: { detected: true, severity: 'mild', details: 'made up', measured: true },
  hipDrop: { detected: false, severity: null, details: '', measured: true },
  bogus: { detected: true },
};

async function main() {
  console.log('checkRunnerToken');
  var r = ev.checkRunnerToken(token(), NOW, ADMIN);
  eq('a fresh Google sign-in', r, { ok: true, uid: 'u_runner', email: 'jamie@example.test', name: 'Jamie Test', provider: 'google.com' });
  eq('no token', ev.checkRunnerToken(null, NOW, ADMIN).code, 'unauthenticated');
  eq('the admin themself', ev.checkRunnerToken(token({ uid: ADMIN }), NOW, ADMIN).code, 'invalid-argument');
  eq('no email', ev.checkRunnerToken(token({ email: undefined }), NOW, ADMIN).code, 'failed-precondition');
  eq('a header-breaking email', ev.checkRunnerToken(token({ email: 'a@b.test\r\nBcc: x@y.test' }), NOW, ADMIN).code, 'failed-precondition');
  eq('signed in 14 minutes ago: fine', ev.checkRunnerToken(token({ auth_time: NOW - 14 * 60 }), NOW, ADMIN).ok, true);
  eq('signed in 16 minutes ago: too old', ev.checkRunnerToken(token({ auth_time: NOW - 16 * 60 }), NOW, ADMIN).code, 'unauthenticated');
  eq('no auth_time: too old', ev.checkRunnerToken(token({ auth_time: undefined }), NOW, ADMIN).code, 'unauthenticated');
  eq('email and password: provider', ev.checkRunnerToken(token({ name: undefined, firebase: { sign_in_provider: 'password' } }), NOW, ADMIN),
    { ok: true, uid: 'u_runner', email: 'jamie@example.test', name: '', provider: 'password' });

  console.log('runnerName and eventName');
  eq('typed name wins', ev.runnerName('  Jamie   T. ', 'Other Name'), 'Jamie T.');
  eq('else the account name', ev.runnerName('', 'Jamie Test'), 'Jamie Test');
  eq('never an email address', ev.runnerName('jamie@example.test', 'j@example.test'), '');
  eq('one line, capped', ev.runnerName('A\r\nB' + 'c'.repeat(200)).length, 80);
  eq('event one line', ev.eventName('Spring\n5K '), 'Spring 5K');
  eq('event missing', ev.eventName(undefined), '');

  console.log('newUserDoc');
  var runner = { uid: 'u_runner', email: 'jamie@example.test' };
  eq('a plain athlete doc with where it came from', ev.newUserDoc(runner, 'Jamie Test', 'Spring 5K', 'TS'), {
    email: 'jamie@example.test', displayName: 'Jamie Test', role: 'athlete', coachUid: null, stravaConnected: false,
    raceDate: null, raceName: null, signupSource: 'esformlab-event', createdAt: 'TS', signupEvent: 'Spring 5K',
  });
  var nd = ev.newUserDoc(runner, '', '', 'TS');
  eq('no name: the email name', nd.displayName, 'jamie');
  eq('no event: no field', 'signupEvent' in nd, false);
  ok('no entitlements', !('features' in nd) && !('formAnalyzerPassUntil' in nd));

  console.log('analysisDoc');
  var ad = ev.analysisDoc({ event: 'Spring 5K', date: '2026-12-03', sex: 'female', noFront: true, savedPhases: SAVED_PHASES, issues: ISSUES }, 'TS');
  eq('named for the event, marked as an event session', [ad.name, ad.date, ad.createdAt, ad.sex, ad.noFront, ad.source], ['Spring 5K', '2026-12-03', 'TS', 'female', true, 'event']);
  eq('only known phases', Object.keys(ad.phases).sort(), ['l_foot', 'mid_back_l']);
  eq('side metrics cleaned', ad.phases.l_foot.metrics, { leadKnee: 162.4, leadSide: 'L' });
  eq('back metrics cleaned', [ad.phases.mid_back_l.frontBackMetrics.hipDrop, ad.phases.mid_back_l.frontBackMetrics.stanceSide, 'evil' in ad.phases.mid_back_l.frontBackMetrics], [4.1, 'left', false]);
  eq('only known issues', Object.keys(ad.issues).sort(), ['hipDrop', 'overstriding']);
  var ad2 = ev.analysisDoc({ date: '2026-12-03', sex: 'other', savedPhases: 'junk', issues: null }, 'TS');
  eq('no event, bad sex, no phases', [ad2.name, ad2.sex, ad2.noFront, ad2.phases, ad2.issues], ['Running form analysis', null, false, {}, {}]);

  console.log('pdfFilename');
  eq('named', ev.pdfFilename('Jamie Test', '2026-12-03'), 'esformlab-report-jamie-test-2026-12-03.pdf');
  eq('nameless', ev.pdfFilename('', '2026-12-03'), 'esformlab-report-2026-12-03.pdf');

  console.log('runnerEmail');
  var m = ev.runnerEmail({ name: 'Jamie Test', email: 'jamie@example.test', event: 'Spring 5K', newAccount: true, provider: 'google.com' });
  eq('subject', m.subject, 'Your running form report from Endurance Science Labs');
  has('greets by first name', m.text, 'Hi Jamie,');
  has('names the event', m.text, 'Endurance Science Labs at Spring 5K.');
  has('says the PDF is attached', m.text, 'attached as a PDF');
  has('new account', m.text, 'Your account is set up.');
  has('Google sign-in', m.text, 'Sign in with Google using jamie@example.test');
  has('where to find it', m.text, 'https://endurancesciencelabs.com/esformlab/');
  lacks('never promises a free analyzer', m.text.toLowerCase(), 'free');
  var m2 = ev.runnerEmail({ name: '', email: 'jamie@example.test', newAccount: false, provider: 'password' });
  has('nameless greeting', m2.text, 'Hi there,');
  lacks('no event: no "at"', m2.text, 'Endurance Science Labs at');
  lacks('existing account', m2.text, 'Your account is set up.');
  has('password sign-in', m2.text, 'Sign in with jamie@example.test and the password you chose');
  var m3 = ev.runnerEmail({ name: '<script>x</script>', email: 'jamie@example.test', event: '<img src=x>', newAccount: true });
  lacks('html escapes the event', m3.html, '<img src=x>');
  has('html escapes the event (escaped)', m3.html, '&lt;img src=x&gt;');

  console.log('sendRunnerEmail');
  var t = fakeTransport();
  var pdf = Buffer.from('%PDF-made-up');
  eq('sent', await ev.sendRunnerEmail(t, cfg, { name: 'Jamie Test', email: 'jamie@example.test', newAccount: true }, pdf, 'r.pdf', quietLog), 'sent');
  eq('to the runner, from the mailbox', [t.sent[0].to, t.sent[0].from], ['jamie@example.test', { name: 'Endurance Science Labs', address: 'coach@example.test' }]);
  eq('the PDF attached', t.sent[0].attachments, [{ filename: 'r.pdf', content: pdf, contentType: 'application/pdf' }]);
  eq('failure reported, not thrown', await ev.sendRunnerEmail(fakeTransport(true), cfg, { email: 'jamie@example.test' }, pdf, 'r.pdf', quietLog), 'failed');
  ok('and logged', quietLog.lines.some(function (l) { return l.indexOf('550 refused') !== -1; }));

  await callableChecks();

  console.log('\n' + checks + ' checks, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
}

// ── index.js sendEventReport with stand-ins ──────────────────────
async function callableChecks() {
  console.log('sendEventReport');
  var store = new Map();
  var autoId = 0;
  var failCreate = null, failAdd = null;
  function DocRef(p) { this.path = p; this.id = p.split('/').pop(); }
  DocRef.prototype.get = async function () {
    var d = store.get(this.path);
    return { exists: d !== undefined, data: function () { return d === undefined ? undefined : Object.assign({}, d); } };
  };
  DocRef.prototype.create = async function (data) {
    if (failCreate) { var f = failCreate; failCreate = null; throw f; }
    if (store.has(this.path)) { var x = new Error('ALREADY_EXISTS'); x.code = 6; throw x; }
    store.set(this.path, Object.assign({}, data));
  };
  DocRef.prototype.set = async function (data) { store.set(this.path, Object.assign({}, data)); };
  DocRef.prototype.collection = function (name) { return new ColRef(this.path + '/' + name); };
  function ColRef(p) { this.path = p; }
  ColRef.prototype.doc = function (id) { return new DocRef(this.path + '/' + id); };
  ColRef.prototype.add = async function (data) {
    if (failAdd) { var f = failAdd; failAdd = null; throw f; }
    var ref = new DocRef(this.path + '/a' + (++autoId));
    store.set(ref.path, Object.assign({}, data));
    return ref;
  };
  var db = { collection: function (name) { return new ColRef(name); } };
  var TS = { serverTimestamp: true };
  var tokens = {};
  var authUsers = {};
  var authUpdates = [];
  var renders = [];
  var renderFails = false;
  var transports = [];
  var sendFails = false;
  var fakes = {
    'firebase-admin': {
      initializeApp: function () {},
      firestore: Object.assign(function () { return db; }, { FieldValue: { serverTimestamp: function () { return TS; } } }),
      auth: function () {
        return {
          verifyIdToken: async function (tok) { if (tokens[tok]) return tokens[tok]; var e = new Error('bad token'); e.code = 'auth/argument-error'; throw e; },
          getUser: async function (uid) { if (authUsers[uid]) return authUsers[uid]; throw new Error('no user'); },
          updateUser: async function (uid, p) { authUpdates.push([uid, p]); },
        };
      },
    },
    'firebase-functions/v2/https': {
      onRequest: function (o, fn) { return fn || o; }, onCall: function (o, fn) { return fn || o; },
      HttpsError: function (c, m) { var e = new Error(m); e.code = c; return e; },
    },
    'firebase-functions/v2/firestore': {
      onDocumentWritten: function (o, fn) { return fn; }, onDocumentCreated: function (o, fn) { return fn; },
    },
    './report-renderer': { renderReport: function (input) { if (renderFails) throw new Error('boom'); renders.push(input); return Buffer.from('%PDF-' + renders.length); } },
    './comparison-renderer': { renderComparisonReport: function () {} },
    './garmin': {},
    './es-mcp': { esMcp: function () {} },
    nodemailer: {
      createTransport: function (opts) { var t = fakeTransport(sendFails); t.opts = opts; transports.push(t); return t; },
    },
  };
  var realLoad = Module._load;
  Module._load = function (request) {
    if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
    return realLoad.apply(this, arguments);
  };
  var quiet = { warn: console.warn, error: console.error };
  var logged = [];
  console.warn = console.error = function () { logged.push(Array.prototype.join.call(arguments, ' ')); };

  function payload(over) {
    return Object.assign({
      runnerIdToken: 'tok_google', runnerName: 'Jamie Test', eventName: 'Spring 5K',
      selectedSex: 'female', phases: { l_foot: { metrics: { leadKnee: 162.4 }, sideView: true } },
      savedPhases: SAVED_PHASES, lastIssues: ISSUES, noFront: true,
      images: { l_foot: 'data:image/jpeg;base64,AAAA', bad: 'javascript:alert(1)' },
      sessionDate: '2026-12-03', tzOffsetMin: 420,
    }, over || {});
  }
  async function call(uid, data) {
    try { return { res: await handler({ auth: uid ? { uid: uid } : null, data: data }) }; }
    catch (e) { return { err: e }; }
  }
  var handler;
  try {
    handler = require('./index').sendEventReport;
    eq('exported', typeof handler, 'function');
    var nowSec = Math.floor(Date.now() / 1000);
    tokens.tok_google = token({ auth_time: nowSec - 20 });
    tokens.tok_pw = token({ uid: 'u_pw', email: 'robin@example.test', name: undefined, auth_time: nowSec - 20, firebase: { sign_in_provider: 'password' } });
    tokens.tok_old = token({ uid: 'u_old', auth_time: nowSec - 3600 });
    tokens.tok_admin = token({ uid: ADMIN, auth_time: nowSec - 20 });
    authUsers.u_pw = { uid: 'u_pw', email: 'robin@example.test', displayName: null };
    process.env.SMTP_USER = 'coach@example.test';
    process.env.SMTP_PASS = 'app-pw';

    var c = await call(null, payload());
    eq('signed out: refused', c.err && c.err.code, 'permission-denied');
    c = await call('u_someone', payload());
    eq('not the admin: refused', c.err && c.err.code, 'permission-denied');
    c = await call(ADMIN, payload({ lastIssues: null }));
    eq('no analysis: refused', c.err && c.err.code, 'invalid-argument');
    c = await call(ADMIN, payload({ runnerIdToken: '' }));
    eq('no runner sign-in: refused', c.err && c.err.code, 'invalid-argument');
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_forged' }));
    eq('a token that does not verify: refused', c.err && c.err.code, 'unauthenticated');
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_old' }));
    eq('an hour-old sign-in: refused', c.err && c.err.code, 'unauthenticated');
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_admin' }));
    eq('the admin as the runner: refused', c.err && c.err.code, 'invalid-argument');
    eq('nothing written, rendered or sent so far', [store.size, renders.length, transports.length], [0, 0, 0]);

    // A new runner with Google.
    c = await call(ADMIN, payload());
    ok('sent', c.res, c.err && c.err.message);
    eq('result', c.res, { email: 'jamie@example.test', name: 'Jamie Test', newAccount: true, analysisId: 'a1', emailed: 'sent' });
    var u = store.get('users/u_runner');
    eq('users doc created', [u.email, u.displayName, u.role, u.signupSource, u.signupEvent, u.createdAt], ['jamie@example.test', 'Jamie Test', 'athlete', 'esformlab-event', 'Spring 5K', TS]);
    var a = store.get('users/u_runner/analyses/a1');
    eq('analysis saved to their account', [a.name, a.date, a.sex, a.noFront, a.source, Object.keys(a.phases).sort()], ['Spring 5K', '2026-12-03', 'female', true, 'event', ['l_foot', 'mid_back_l']]);
    var rin = renders[0];
    eq('PDF titled with their name', [rin.sessionName, rin.athleteName, rin.sessionDate, rin.selectedSex, rin.noFront], ['Jamie Test', 'Jamie Test', '2026-12-03', 'female', true]);
    eq('PDF images: only data URLs', Object.keys(rin.images), ['l_foot']);
    eq('the PDF used the report phases', rin.phases, { l_foot: { metrics: { leadKnee: 162.4 }, sideView: true } });
    var msg = transports[0].sent[0];
    eq('emailed to the runner with the PDF', [msg.to, msg.attachments[0].filename, String(msg.attachments[0].content)], ['jamie@example.test', 'esformlab-report-jamie-test-2026-12-03.pdf', '%PDF-1']);
    has('their account is new', msg.text, 'Your account is set up.');
    eq('Google accounts keep their name in Auth', authUpdates.length, 0);
    eq('transport: the form-session SMTP settings', transports[0].opts,
      { host: 'smtppro.zoho.com', port: 465, secure: true, auth: { user: 'coach@example.test', pass: 'app-pw' }, connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 20000 });

    // The same runner again: the existing doc is left alone.
    store.set('users/u_runner', Object.assign({}, store.get('users/u_runner'), { displayName: 'Their Own Name', features: { esFormLab: true } }));
    c = await call(ADMIN, payload({ eventName: 'Fall 10K' }));
    eq('existing account: not new', [c.res.newAccount, c.res.analysisId], [false, 'a2']);
    eq('existing doc untouched', [store.get('users/u_runner').displayName, store.get('users/u_runner').signupEvent, store.get('users/u_runner').features], ['Their Own Name', 'Spring 5K', { esFormLab: true }]);
    eq('second session saved', store.get('users/u_runner/analyses/a2').name, 'Fall 10K');
    lacks('existing account email', transports[1].sent[0].text, 'Your account is set up.');

    // Email and password, no name typed: the PDF has no name, the doc the email's.
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_pw', runnerName: '', eventName: '' }));
    eq('password account', [c.res.email, c.res.name, c.res.newAccount], ['robin@example.test', '', true]);
    eq('doc name from the email', store.get('users/u_pw').displayName, 'robin');
    eq('no event field', 'signupEvent' in store.get('users/u_pw'), false);
    eq('no name: Auth left alone', authUpdates.length, 0);
    eq('untitled PDF', [renders[2].sessionName, renders[2].athleteName], ['', '']);
    eq('session named generically', store.get('users/u_pw/analyses/a3').name, 'Running form analysis');
    has('password sign-in wording', transports[2].sent[0].text, 'and the password you chose');

    // Email and password with a typed name: set in Auth too.
    tokens.tok_pw2 = token({ uid: 'u_pw2', email: 'casey@example.test', name: undefined, auth_time: nowSec - 5, firebase: { sign_in_provider: 'password' } });
    authUsers.u_pw2 = { uid: 'u_pw2', displayName: null };
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_pw2', runnerName: 'Casey Sample' }));
    eq('typed name set on the Auth account', authUpdates, [['u_pw2', { displayName: 'Casey Sample' }]]);

    // The PDF cannot be made: nothing is written.
    renderFails = true;
    var sizeBefore = store.size;
    tokens.tok_r = token({ uid: 'u_render', auth_time: nowSec - 5 });
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_r' }));
    eq('render failure: internal', c.err && c.err.code, 'internal');
    eq('render failure: no account or session written', store.size, sizeBefore);
    renderFails = false;

    // The analysis cannot be saved.
    failAdd = Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    var sentBefore = transports.length;
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_r' }));
    eq('save failure: internal', c.err && c.err.code, 'internal');
    eq('save failure: no email', transports.length, sentBefore);
    // ...and the retry works, with the doc it already made.
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_r' }));
    eq('retry: sent', c.res && c.res.emailed, 'sent');

    // The users doc cannot be written.
    failCreate = Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    tokens.tok_d = token({ uid: 'u_down', auth_time: nowSec - 5 });
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_d' }));
    eq('users doc failure: internal', c.err && c.err.code, 'internal');

    // The email fails: the PDF comes back for the admin.
    sendFails = true;
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_d' }));
    eq('email failed: reported', c.res.emailed, 'failed');
    eq('email failed: the PDF returned', [Buffer.from(c.res.pdfBase64, 'base64').toString().indexOf('%PDF-') === 0, c.res.filename],
      [true, 'esformlab-report-jamie-test-2026-12-03.pdf']);
    sendFails = false;

    // No mailbox set up: saved, PDF returned.
    delete process.env.SMTP_PASS;
    sentBefore = transports.length;
    c = await call(ADMIN, payload({ runnerIdToken: 'tok_d' }));
    eq('no SMTP: not configured, PDF returned, no transport', [c.res.emailed, !!c.res.pdfBase64, transports.length - sentBefore], ['not_configured', true, 0]);
    ok('no SMTP: a warning in the logs', logged.some(function (l) { return l.indexOf('SMTP_USER / SMTP_PASS') !== -1; }));
  } finally {
    Module._load = realLoad;
    console.warn = quiet.warn; console.error = quiet.error;
    ['SMTP_USER', 'SMTP_PASS'].forEach(function (k) { delete process.env[k]; });
  }
}

main().catch(function (e) { console.error(e); process.exit(1); });
