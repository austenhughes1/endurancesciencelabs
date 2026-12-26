// ════════════════════════════════════════════════════════════════
// functions/event-report.test.js
//
// esFormLab at events: the checks, documents and emails in
// event-report.js, and the callables that use them (index.js
// sendEventReport and accountSetup, loaded with stand-ins for Firebase,
// the renderers and nodemailer). Run with plain node:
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
  console.log('cleanEmail and isPendingAccount');
  eq('trimmed, lower-cased', ev.cleanEmail('  Jamie@Example.TEST '), 'jamie@example.test');
  eq('not an email', ev.cleanEmail('jamie'), '');
  eq('header break', ev.cleanEmail('a@b.test\r\nBcc: x@y.test'), '');
  eq('not a string', ev.cleanEmail(42), '');
  eq('no providers: pending', ev.isPendingAccount({ providerData: [] }), true);
  eq('a password: set up', ev.isPendingAccount({ providerData: [{ providerId: 'password' }] }), false);
  eq('Google: set up', ev.isPendingAccount({ providerData: [{ providerId: 'google.com' }] }), false);
  eq('disabled: never pending', ev.isPendingAccount({ providerData: [], disabled: true }), false);
  eq('no record', ev.isPendingAccount(null), false);

  console.log('runnerName and eventName');
  eq('typed name, one line', ev.runnerName('  Jamie   T. '), 'Jamie T.');
  eq('never an email address', ev.runnerName('jamie@example.test'), '');
  eq('capped', ev.runnerName('A\r\nB' + 'c'.repeat(200)).length, 80);
  eq('event one line', ev.eventName('Spring\n5K '), 'Spring 5K');
  eq('event missing', ev.eventName(undefined), '');

  console.log('newUserDoc');
  eq('a plain athlete doc with where it came from', ev.newUserDoc('jamie@example.test', 'Jamie Test', 'Spring 5K', 'TS'), {
    email: 'jamie@example.test', displayName: 'Jamie Test', role: 'athlete', coachUid: null, stravaConnected: false,
    raceDate: null, raceName: null, signupSource: 'esformlab-event', createdAt: 'TS', signupEvent: 'Spring 5K',
  });
  var nd = ev.newUserDoc('jamie@example.test', '', '', 'TS');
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

  console.log('pdfFilename and setupUrl');
  eq('named', ev.pdfFilename('Jamie Test', '2026-12-03'), 'esformlab-report-jamie-test-2026-12-03.pdf');
  eq('nameless', ev.pdfFilename('', '2026-12-03'), 'esformlab-report-2026-12-03.pdf');
  eq('setup link: esFormLab sign-in with the email', ev.setupUrl('jamie+run@example.test'), 'https://endurancesciencelabs.com/esformlab/?setup=1&email=jamie%2Brun%40example.test');

  console.log('runnerEmail');
  var m = ev.runnerEmail({ name: 'Jamie Test', email: 'jamie@example.test', event: 'Spring 5K', pending: true });
  eq('subject', m.subject, 'Your running form report from Endurance Science Labs');
  has('greets by first name', m.text, 'Hi Jamie,');
  has('names the event', m.text, 'Endurance Science Labs at Spring 5K.');
  has('says the PDF is attached', m.text, 'attached as a PDF');
  has('pending: account to set up', m.text, 'Your account is ready to set up.');
  has('pending: Google or a password', m.text, 'sign in with Google, or set a password');
  has('pending: the setup link (text)', m.text, 'Set up your account (https://endurancesciencelabs.com/esformlab/?setup=1&email=jamie%40example.test)');
  has('pending: the setup link (html)', m.html, 'href="https://endurancesciencelabs.com/esformlab/?setup=1&amp;email=jamie%40example.test"');
  has('ignore if unasked', m.text, 'ignore this email');
  lacks('never promises a free analyzer', m.text.toLowerCase(), 'free');
  var m2 = ev.runnerEmail({ name: '', email: 'jamie@example.test', pending: false });
  has('nameless greeting', m2.text, 'Hi there,');
  lacks('no event: no "at"', m2.text, 'Endurance Science Labs at');
  lacks('set-up account: no setup link', m2.text, 'setup=1');
  has('set-up account: sign in', m2.text, 'Sign in at endurancesciencelabs.com/esformlab');
  var m3 = ev.runnerEmail({ name: '<script>x</script>', email: 'jamie@example.test', event: '<img src=x>', pending: true });
  lacks('html escapes the event', m3.html, '<img src=x>');
  has('html escapes the event (escaped)', m3.html, '&lt;img src=x&gt;');

  console.log('setupLinkEmail and the throttle');
  var s = ev.setupLinkEmail('jamie@example.test', 'https://example.test/__/auth/action?mode=resetPassword&oobCode=abc');
  eq('subject', s.subject, 'Set your Endurance Science Labs password');
  has('the link', s.html, 'oobCode=abc');
  has('one hour', s.text, 'one hour');
  has('Google works too', s.text, 'sign in with Google');
  eq('sent 30 s ago: throttled', ev.setupLinkThrottled({ seconds: 1000 }, 1030), true);
  eq('sent 61 s ago: fine', ev.setupLinkThrottled({ seconds: 1000 }, 1061), false);
  eq('seconds number', ev.setupLinkThrottled(1000, 1010), true);
  eq('never sent: fine', ev.setupLinkThrottled(undefined, 1010), false);
  var k = ev.setupLinkKey('jamie@example.test');
  ok('throttle doc id: 64 hex characters', /^[0-9a-f]{64}$/.test(k), k);
  eq('same id for the address as typed', ev.setupLinkKey('  Jamie@Example.TEST '), k);
  ok('another address, another id', ev.setupLinkKey('robin@example.test') !== k);

  console.log('sendRunnerEmail');
  var t = fakeTransport();
  var pdf = Buffer.from('%PDF-made-up');
  eq('sent', await ev.sendRunnerEmail(t, cfg, { name: 'Jamie Test', email: 'jamie@example.test', pending: true }, pdf, 'r.pdf', quietLog), 'sent');
  eq('to the runner, from the mailbox', [t.sent[0].to, t.sent[0].from], ['jamie@example.test', { name: 'Endurance Science Labs', address: 'coach@example.test' }]);
  eq('the PDF attached', t.sent[0].attachments, [{ filename: 'r.pdf', content: pdf, contentType: 'application/pdf' }]);
  eq('failure reported, not thrown', await ev.sendRunnerEmail(fakeTransport(true), cfg, { email: 'jamie@example.test' }, pdf, 'r.pdf', quietLog), 'failed');
  ok('and logged', quietLog.lines.some(function (l) { return l.indexOf('550 refused') !== -1; }));
  t = fakeTransport();
  eq('setup link: sent, no attachment', [await ev.sendSetupLinkEmail(t, cfg, 'jamie@example.test', 'https://x.test/l', quietLog), 'attachments' in t.sent[0]], ['sent', false]);

  await callableChecks();

  console.log('\n' + checks + ' checks, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
}

// ── index.js sendEventReport and accountSetup with stand-ins ─────
async function callableChecks() {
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
  DocRef.prototype.update = async function (data) {
    if (!store.has(this.path)) { var e = new Error('NOT_FOUND'); e.code = 5; throw e; }
    store.set(this.path, Object.assign({}, store.get(this.path), data));
  };
  DocRef.prototype.collection = function (name) { return new ColRef(this.path + '/' + name); };
  function ColRef(p) { this.path = p; }
  ColRef.prototype.doc = function (id) { return new DocRef(this.path + '/' + id); };
  ColRef.prototype.add = async function (data) {
    if (failAdd) { var f = failAdd; failAdd = null; throw f; }
    var ref = new DocRef(this.path + '/a' + (++autoId));
    store.set(ref.path, Object.assign({}, data));
    return ref;
  };
  // accountSetup's throttle (setupLinks) lives in fake-firestore.js, whose
  // reads answer on a later turn and whose transactions lock, as the real
  // ones do; everything else in the plain Map above.
  var fake = require('./fake-firestore');
  var failTx = null;
  var db = {
    collection: function (name) { return name === 'setupLinks' ? fake.db.collection(name) : new ColRef(name); },
    runTransaction: function (fn) {
      if (failTx) { var f = failTx; failTx = null; return Promise.reject(f); }
      return fake.db.runTransaction(fn);
    },
  };
  // The real thing writes a server time; here it is "now" in seconds, so the throttle reads it.
  var TS = { serverTimestamp: true };
  var nowTS = function () { return { seconds: Math.floor(Date.now() / 1000) }; };
  var accounts = {};       // email -> record
  var created = [];
  var links = [];
  var lookupFails = false;
  function authErr(code) { var e = new Error(code); e.code = code; return e; }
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
          getUserByEmail: async function (email) {
            if (lookupFails) throw authErr('auth/internal-error');
            if (accounts[email]) return accounts[email];
            throw authErr('auth/user-not-found');
          },
          createUser: async function (p) {
            if (accounts[p.email]) throw authErr('auth/email-already-exists');
            var rec = { uid: 'u' + (created.length + 1), email: p.email, displayName: p.displayName, emailVerified: p.emailVerified, providerData: [] };
            created.push(p);
            accounts[p.email] = rec;
            return rec;
          },
          generatePasswordResetLink: async function (email, settings) {
            links.push([email, settings]);
            return 'https://es-form-labs.firebaseapp.com/__/auth/action?mode=resetPassword&oobCode=made-up-' + links.length;
          },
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
    // coros.js (required by index.js) schedules its poll with onSchedule.
    'firebase-functions/v2/scheduler': { onSchedule: function (o, fn) { return fn || o; } },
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

  // A made-up 8 x 8 grey JPEG, and a 1 x 1 PNG labelled image/jpeg (functions/report-images.js).
  var JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAAIAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z';
  var PNG_AS_JPEG = 'data:image/jpeg;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  function payload(over) {
    return Object.assign({
      runnerEmail: ' Jamie@Example.test ', runnerName: 'Jamie Test', eventName: 'Spring 5K',
      selectedSex: 'female', phases: { l_foot: { metrics: { leadKnee: 162.4 }, sideView: true } },
      savedPhases: SAVED_PHASES, lastIssues: ISSUES, noFront: true,
      images: { l_foot: JPEG, r_foot: PNG_AS_JPEG, mid: 'data:image/jpeg;base64,AAAA', bad: 'javascript:alert(1)' },
      sessionDate: '2026-12-03', tzOffsetMin: 420,
    }, over || {});
  }
  var index;
  async function call(name, uid, data) {
    try { return { res: await index[name]({ auth: uid ? { uid: uid } : null, data: data }) }; }
    catch (e) { return { err: e }; }
  }
  function lastMail() { var t = transports[transports.length - 1]; return t && t.sent[t.sent.length - 1]; }
  try {
    index = require('./index');
    console.log('sendEventReport');
    eq('exported', [typeof index.sendEventReport, typeof index.accountSetup], ['function', 'function']);
    process.env.SMTP_USER = 'coach@example.test';
    process.env.SMTP_PASS = 'app-pw';

    var c = await call('sendEventReport', null, payload());
    eq('signed out: refused', c.err && c.err.code, 'permission-denied');
    c = await call('sendEventReport', 'u_someone', payload());
    eq('not the admin: refused', c.err && c.err.code, 'permission-denied');
    c = await call('sendEventReport', ADMIN, payload({ lastIssues: null }));
    eq('no analysis: refused', c.err && c.err.code, 'invalid-argument');
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'not an email' }));
    eq('no email: refused', c.err && c.err.code, 'invalid-argument');
    eq('nothing made, written, rendered or sent so far', [created.length, store.size, renders.length, transports.length], [0, 0, 0, 0]);

    // A new runner: an account with no password, set up later.
    c = await call('sendEventReport', ADMIN, payload());
    ok('sent', c.res, c.err && c.err.message);
    eq('result', c.res, { email: 'jamie@example.test', name: 'Jamie Test', newAccount: true, pending: true, analysisId: 'a1', emailed: 'sent' });
    eq('Auth account: email only, unverified, named, no password', created[0], { email: 'jamie@example.test', emailVerified: false, displayName: 'Jamie Test' });
    ok('no password was given', !('password' in created[0]));
    var u = store.get('users/u1');
    eq('users doc created', [u.email, u.displayName, u.role, u.signupSource, u.signupEvent, u.createdAt], ['jamie@example.test', 'Jamie Test', 'athlete', 'esformlab-event', 'Spring 5K', TS]);
    var a = store.get('users/u1/analyses/a1');
    eq('session saved to the account', [a.name, a.date, a.sex, a.noFront, a.source, Object.keys(a.phases).sort()], ['Spring 5K', '2026-12-03', 'female', true, 'event', ['l_foot', 'mid_back_l']]);
    var rin = renders[0];
    eq('PDF titled with their name', [rin.sessionName, rin.athleteName, rin.sessionDate, rin.selectedSex, rin.noFront], ['Jamie Test', 'Jamie Test', '2026-12-03', 'female', true]);
    eq('PDF images: only real JPEGs under phase keys', rin.images, { l_foot: JPEG });
    var msg = lastMail();
    eq('emailed to the runner with the PDF', [msg.to, msg.attachments[0].filename, String(msg.attachments[0].content)], ['jamie@example.test', 'esformlab-report-jamie-test-2026-12-03.pdf', '%PDF-1']);
    has('with the setup link', msg.text, '/esformlab/?setup=1&email=jamie%40example.test');
    eq('transport: the form-session SMTP settings', transports[0].opts,
      { host: 'smtppro.zoho.com', port: 465, secure: true, auth: { user: 'coach@example.test', pass: 'app-pw' }, connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 20000 });

    // The same runner at a second event, before setting up: same account, still the link.
    store.set('users/u1', Object.assign({}, store.get('users/u1'), { displayName: 'Their Own Name' }));
    c = await call('sendEventReport', ADMIN, payload({ eventName: 'Fall 10K', runnerEmail: 'jamie@example.test' }));
    eq('second event: same account, not new, still pending', [c.res.newAccount, c.res.pending, c.res.analysisId, created.length], [false, true, 'a2', 1]);
    eq('existing doc untouched', [store.get('users/u1').displayName, store.get('users/u1').signupEvent], ['Their Own Name', 'Spring 5K']);
    eq('second session saved', store.get('users/u1/analyses/a2').name, 'Fall 10K');
    has('still the setup link', lastMail().text, 'setup=1');

    // Someone who already signs in with Google: no new account, no setup link.
    accounts['robin@example.test'] = { uid: 'u_robin', email: 'robin@example.test', providerData: [{ providerId: 'google.com' }] };
    store.set('users/u_robin', { email: 'robin@example.test', displayName: 'Robin Sample', features: { esFormLab: true } });
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'robin@example.test', runnerName: '', eventName: '' }));
    eq('set-up account', [c.res.newAccount, c.res.pending, c.res.name], [false, false, '']);
    eq('their doc untouched', store.get('users/u_robin'), { email: 'robin@example.test', displayName: 'Robin Sample', features: { esFormLab: true } });
    eq('session in their account, named generically', store.get('users/u_robin/analyses/' + c.res.analysisId).name, 'Running form analysis');
    lacks('no setup link', lastMail().text, 'setup=1');
    has('sign in instead', lastMail().text, 'Sign in at');
    eq('untitled PDF', renders[renders.length - 1].sessionName, '');

    // Nameless new account: no displayName on the Auth account, the doc takes the email's name.
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'casey@example.test', runnerName: '' }));
    eq('nameless: no displayName given', created[created.length - 1], { email: 'casey@example.test', emailVerified: false });
    eq('doc name from the email', store.get('users/' + accounts['casey@example.test'].uid).displayName, 'casey');

    // The admin's own email, or a disabled account.
    accounts['coach@example.test'] = { uid: ADMIN, email: 'coach@example.test', providerData: [{ providerId: 'google.com' }] };
    var before = store.size;
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'coach@example.test' }));
    eq('admin email: refused', c.err && c.err.code, 'invalid-argument');
    accounts['gone@example.test'] = { uid: 'u_gone', email: 'gone@example.test', providerData: [], disabled: true };
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'gone@example.test' }));
    eq('disabled account: refused', c.err && c.err.code, 'failed-precondition');
    eq('neither wrote anything', store.size, before);

    // The PDF cannot be made: nothing is created or written.
    renderFails = true;
    var made = created.length;
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'drew@example.test' }));
    eq('render failure: internal', c.err && c.err.code, 'internal');
    eq('render failure: no account, doc or session', [created.length - made, store.size], [0, before]);
    renderFails = false;

    // Account lookup down.
    lookupFails = true;
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'drew@example.test' }));
    eq('lookup failure: internal, no account made', [c.err && c.err.code, created.length - made], ['internal', 0]);
    lookupFails = false;

    // The session cannot be saved; the retry uses the account it already made.
    failAdd = Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    var sentBefore = transports.length;
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'drew@example.test' }));
    eq('save failure: internal, no email', [c.err && c.err.code, transports.length - sentBefore], ['internal', 0]);
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'drew@example.test' }));
    eq('retry: sent, the same account (not new now)', [c.res && c.res.emailed, c.res && c.res.newAccount, created.length - made], ['sent', false, 1]);

    // The users doc cannot be written.
    failCreate = Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'erin@example.test' }));
    eq('users doc failure: internal', c.err && c.err.code, 'internal');

    // The email fails: the PDF comes back for the admin.
    sendFails = true;
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'erin@example.test' }));
    eq('email failed: reported', c.res.emailed, 'failed');
    eq('email failed: the PDF returned', [Buffer.from(c.res.pdfBase64, 'base64').toString().indexOf('%PDF-') === 0, c.res.filename],
      [true, 'esformlab-report-jamie-test-2026-12-03.pdf']);
    sendFails = false;

    // No mailbox set up: saved, PDF returned.
    delete process.env.SMTP_PASS;
    sentBefore = transports.length;
    c = await call('sendEventReport', ADMIN, payload({ runnerEmail: 'erin@example.test' }));
    eq('no SMTP: not configured, PDF returned, no transport', [c.res.emailed, !!c.res.pdfBase64, transports.length - sentBefore], ['not_configured', true, 0]);
    ok('no SMTP: a warning in the logs', logged.some(function (l) { return l.indexOf('SMTP_USER / SMTP_PASS') !== -1; }));
    process.env.SMTP_PASS = 'app-pw';

    // generateFormReport reads the request the same way (parseReportInput); the admin has a pass.
    console.log('generateFormReport (the same request reader)');
    var longName = '  ' + 'Made-up Session '.repeat(20000) + '  ';
    var hidden = JSON.parse('{"l_foot":{"metrics":{"leadKnee":162.4,"leadSide":"L"},"sideView":true,"constructor":{"x":1}},'
      + '"__proto__":{"mid_front_r":{"metrics":{"hipDropDeg":9.9}}},"prototype":{"mid_back_l":{}}}');
    var issHidden = JSON.parse('{"overstriding":{"detected":false,"measured":true},"__proto__":{"hipDrop":{"detected":true,"severity":"notable"}}}');
    var rendersBefore = renders.length;
    c = await call('generateFormReport', ADMIN, payload({ athleteName: longName, sessionName: longName, phases: hidden, lastIssues: issHidden }));
    ok('generateFormReport: rendered', c.res && renders.length === rendersBefore + 1, c.err && c.err.message);
    rin = renders[renders.length - 1];
    eq('title fields trimmed and cut to 120', [rin.sessionName.length, rin.athleteName.length, rin.sessionName === rin.athleteName, rin.sessionName.slice(0, 16)],
      [119, 119, true, 'Made-up Session ']);
    eq('a long name still names the file', c.res.filename, 'esformlab-report-made-up-session-made-up-session-made-up-2026-12-03.pdf');
    eq('phases: own keys only, no __proto__, constructor or prototype', [Object.keys(rin.phases), Object.keys(rin.phases.l_foot), rin.phases.mid_front_r],
      [['l_foot'], ['metrics', 'sideView'], undefined]);
    eq('lastIssues: no finding hidden in a prototype', [Object.keys(rin.lastIssues), rin.lastIssues.hipDrop], [['overstriding'], undefined]);
    // As the callable decoder builds it: "__proto__" became the prototype.
    var decoded = Object.create({ mid_back_r: { metrics: { hipDropDeg: 9.9 } } });
    decoded.l_foot = { metrics: { leadKnee: 162.4 }, sideView: true };
    c = await call('generateFormReport', ADMIN, payload({ phases: decoded }));
    eq('phases: inherited phases dropped', Object.keys(renders[renders.length - 1].phases).concat(String(renders[renders.length - 1].phases.mid_back_r)), ['l_foot', 'undefined']);
    c = await call('generateFormReport', ADMIN, payload({ athleteName: 'Track day', sessionName: ' Track day ' }));
    rin = renders[renders.length - 1];
    eq('a valid request as sent', [rin.athleteName, rin.sessionName, rin.phases, rin.lastIssues, c.res.filename],
      ['Track day', 'Track day', payload().phases, ISSUES, 'esformlab-report-track-day-2026-12-03.pdf']);

    console.log('accountSetup');
    c = await call('accountSetup', null, { email: 'Jamie@Example.test' });
    eq('pending account: setup', c.res, { setup: true });
    c = await call('accountSetup', null, { email: 'robin@example.test' });
    eq('set-up account: nothing said', c.res, { setup: false });
    c = await call('accountSetup', null, { email: 'nobody@example.test' });
    eq('unknown email: the same answer', c.res, { setup: false });
    c = await call('accountSetup', null, { email: 'gone@example.test' });
    eq('disabled account: the same answer', c.res, { setup: false });
    c = await call('accountSetup', null, { email: '<script>' });
    eq('not an email: the same answer', c.res, { setup: false });
    c = await call('accountSetup', null, {});
    eq('nothing: the same answer', c.res, { setup: false });
    lookupFails = true;
    c = await call('accountSetup', null, { email: 'jamie@example.test' });
    eq('lookup down: not set up, marked as an error', c.res, { setup: false, error: true });
    c = await call('accountSetup', null, { email: 'nobody@example.test' });
    eq('... for any email', c.res, { setup: false, error: true });
    lookupFails = false;
    eq('asking sends nothing', links.length, 0);

    fakes['firebase-admin'].firestore.FieldValue.serverTimestamp = nowTS;
    sentBefore = transports.length;
    c = await call('accountSetup', null, { email: 'jamie@example.test', send: true });
    eq('send: sent', c.res, { setup: true, sent: 'sent' });
    eq('a password link back to esFormLab', links[0], ['jamie@example.test', { url: 'https://endurancesciencelabs.com/esformlab/' }]);
    eq('emailed to the account', [lastMail().to, lastMail().subject], ['jamie@example.test', 'Set your Endurance Science Labs password']);
    has('with the link', lastMail().text, 'oobCode=made-up-1');
    var stamp = fake.store.get('setupLinks/' + ev.setupLinkKey('jamie@example.test'));
    ok('time recorded in setupLinks, under the address\'s id', stamp && typeof stamp.sentAt.seconds === 'number', stamp);
    eq('... and only the time: no address, nothing on the users doc', [Object.keys(stamp), 'setupLinkSentAt' in store.get('users/u1')], [['sentAt'], false]);
    c = await call('accountSetup', null, { email: 'jamie@example.test', send: true });
    eq('again at once: throttled, nothing sent', [c.res, links.length, transports.length - sentBefore], [{ setup: true, sent: 'throttled' }, 1, 1]);
    c = await call('accountSetup', null, { email: ' JAMIE@example.test', send: true });
    eq('typed another way: the same throttle', [c.res.sent, links.length], ['throttled', 1]);
    c = await call('accountSetup', null, { email: 'robin@example.test', send: true });
    eq('set-up account: nothing sent', [c.res, links.length], [{ setup: false }, 1]);
    eq('... and nothing stamped', fake.store.has('setupLinks/' + ev.setupLinkKey('robin@example.test')), false);
    fake.store.set('setupLinks/' + ev.setupLinkKey('jamie@example.test'), { sentAt: { seconds: Math.floor(Date.now() / 1000) - 61 } });
    c = await call('accountSetup', null, { email: 'jamie@example.test', send: true });
    eq('a minute later: sent again', [c.res.sent, links.length], ['sent', 2]);

    // A pending account with no users doc: link sent, no doc made, and the
    // throttle holds for it too.
    accounts['nodoc@example.test'] = { uid: 'u_nodoc', email: 'nodoc@example.test', providerData: [] };
    var linksBefore = links.length;
    c = await call('accountSetup', null, { email: 'nodoc@example.test', send: true });
    eq('no doc: sent, and still no doc', [c.res.sent, store.has('users/u_nodoc')], ['sent', false]);
    c = await call('accountSetup', null, { email: 'nodoc@example.test', send: true });
    eq('no doc, again at once: throttled', [c.res.sent, links.length - linksBefore], ['throttled', 1]);

    // Many calls at once, for an account with a doc and one without: one link each.
    accounts['quinn@example.test'] = { uid: 'u_quinn', email: 'quinn@example.test', providerData: [] };
    store.set('users/u_quinn', { email: 'quinn@example.test', displayName: 'Quinn Sample' });
    accounts['nodoc2@example.test'] = { uid: 'u_nodoc2', email: 'nodoc2@example.test', providerData: [] };
    var burst = async function (email) {
      var before = links.length, mailsBefore = transports.length;
      var all = await Promise.all(Array.apply(null, Array(12)).map(function () { return call('accountSetup', null, { email: email, send: true }); }));
      var sent = all.filter(function (x) { return x.res && x.res.sent === 'sent'; }).length;
      var held = all.filter(function (x) { return x.res && x.res.sent === 'throttled'; }).length;
      return [sent, held, links.length - before, transports.length - mailsBefore];
    };
    eq('12 at once, with a doc: one sent, 11 throttled, one link, one email', await burst('quinn@example.test'), [1, 11, 1, 1]);
    eq('12 at once, no doc: the same', await burst('nodoc2@example.test'), [1, 11, 1, 1]);
    eq('no users doc made for it', store.has('users/u_nodoc2'), false);

    // The throttle store is down: nothing sent, and the page falls back.
    accounts['tess@example.test'] = { uid: 'u_tess', email: 'tess@example.test', providerData: [] };
    failTx = Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    linksBefore = links.length;
    c = await call('accountSetup', null, { email: 'tess@example.test', send: true });
    eq('throttle store down: failed, no link', [c.res, links.length - linksBefore], [{ setup: true, sent: 'failed' }, 0]);

    sendFails = true;
    c = await call('accountSetup', null, { email: 'casey@example.test', send: true });
    eq('mail down: failed (the page falls back)', c.res, { setup: true, sent: 'failed' });
    sendFails = false;
    delete process.env.SMTP_PASS;
    c = await call('accountSetup', null, { email: 'drew@example.test', send: true });
    eq('no SMTP: not configured', c.res, { setup: true, sent: 'not_configured' });
  } finally {
    Module._load = realLoad;
    console.warn = quiet.warn; console.error = quiet.error;
    ['SMTP_USER', 'SMTP_PASS'].forEach(function (k) { delete process.env[k]; });
  }
}

main().catch(function (e) { console.error(e); process.exit(1); });
