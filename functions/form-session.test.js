// ════════════════════════════════════════════════════════════════
// functions/form-session.test.js
//
// The one-on-one Running Form Analysis Session: the emails a paid
// session sends (form-session.js) and the payment trigger that sends
// them (index.js onFormSessionPayment, loaded with stand-ins for
// Firebase, the renderers and nodemailer). Run with plain node:
//
//   node functions/form-session.test.js
//
// All values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), path = require('path'), Module = require('module');
var fsess = require('./form-session');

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

var PRICE = 'price_1UiOWEIFO8pppwnFi0zLeJyX';
var OTHER_PRICE = 'price_1UPp34IFO8pppwnFSpUiY96l'; // the esFormLab pass
var cfg = { host: 'smtp.example.test', port: 465, secure: true, user: 'coach@example.test', pass: 'pw', notifyTo: 'coach@example.test' };

function fakeTransport(failFor) {
  var t = { sent: [] };
  t.sendMail = async function (m) {
    if (failFor && failFor(m)) throw new Error('550 refused');
    t.sent.push(m);
    return { messageId: 'm' + t.sent.length };
  };
  return t;
}
var quietLog = { lines: [], error: function () { quietLog.lines.push(Array.prototype.join.call(arguments, ' ')); }, warn: function () {}, log: function () {} };

async function main() {
  console.log('price id matches the site');
  var site = fs.readFileSync(path.join(__dirname, '..', 'shared', 'site.js'), 'utf8');
  var m = /var FORM_SESSION_PRICE_ID\s*=\s*'([^']+)'/.exec(site);
  eq('site.js FORM_SESSION_PRICE_ID', m && m[1], fsess.FORM_SESSION_PRICE_ID);
  eq('the price the owner gave', fsess.FORM_SESSION_PRICE_ID, PRICE);
  eq('the product the owner gave', fsess.FORM_SESSION_PRODUCT_ID, 'prod_VjsG8GwWYQLgPU');

  console.log('smtpConfig');
  eq('nothing set: off', fsess.smtpConfig({}), null);
  eq('no password: off', fsess.smtpConfig({ SMTP_USER: 'a@b.test' }), null);
  eq('no user: off', fsess.smtpConfig({ SMTP_PASS: 'x' }), null);
  eq('defaults: Zoho SSL, copy to the sender', fsess.smtpConfig({ SMTP_USER: ' a@b.test ', SMTP_PASS: 'x' }),
    { host: 'smtppro.zoho.com', port: 465, secure: true, user: 'a@b.test', pass: 'x', notifyTo: 'a@b.test' });
  eq('587 is STARTTLS, host and copy overridable', fsess.smtpConfig({ SMTP_USER: 'a@b.test', SMTP_PASS: 'x', SMTP_PORT: '587', SMTP_HOST: 'smtp.zoho.com', FORM_SESSION_NOTIFY_TO: 'c@d.test' }),
    { host: 'smtp.zoho.com', port: 587, secure: false, user: 'a@b.test', pass: 'x', notifyTo: 'c@d.test' });

  console.log('isFormSessionPayment');
  eq('succeeded, session price', fsess.isFormSessionPayment({ status: 'succeeded' }, [PRICE]), true);
  eq('processing', fsess.isFormSessionPayment({ status: 'processing' }, [PRICE]), false);
  eq('another product', fsess.isFormSessionPayment({ status: 'succeeded' }, [OTHER_PRICE]), false);
  eq('no doc', fsess.isFormSessionPayment(null, [PRICE]), false);
  eq('no price ids', fsess.isFormSessionPayment({ status: 'succeeded' }, undefined), false);

  console.log('formatting');
  eq('$150.00', fsess.formatAmount(15000, 'usd'), '$150.00');
  eq('other currency', fsess.formatAmount(15000, 'eur'), '150.00 EUR');
  eq('missing amount', fsess.formatAmount(undefined, 'usd'), '');
  eq('first name', fsess.firstName('  Jamie   Test Runner '), 'Jamie');
  eq('an email is not a name', fsess.firstName('jamie@example.test'), '');
  eq('no name', fsess.firstName(null), '');
  has('paid at, Mountain time', fsess.formatPaidAt(1796260146), '2026');
  ok('paid at names the zone', /M[SD]T/.test(fsess.formatPaidAt(1796260146)), fsess.formatPaidAt(1796260146));
  eq('paid at, bad value', fsess.formatPaidAt('soon'), '');

  console.log('buyer email');
  var be = fsess.buyerEmail({ name: 'Jamie Test', email: 'jamie@example.test' }, { amount: 15000, currency: 'usd' });
  eq('subject', be.subject, 'Your running form analysis session: next steps');
  has('greets by first name', be.text, 'Hi Jamie,');
  has('confirms the amount', be.text, 'Your payment of $150.00 went through.');
  has('asks video or in person', be.text, '1. Video call or in person in Broomfield, CO');
  has('asks for times', be.text, '2. Two or three days and times that work for you, with your time zone');
  has('asks for goals and injuries', be.text, '3. Anything we should know');
  has('promises a reply', be.text, 'within one business day');
  has('clips', be.text, 'Already have running clips?');
  has('signed', be.text, 'Austen\nEndurance Science Labs\nendurancesciencelabs.com (https://endurancesciencelabs.com)');
  has('html list', be.html, '<ol');
  has('html link', be.html, 'href="https://endurancesciencelabs.com"');
  var anon = fsess.buyerEmail({ name: 'jamie@example.test' }, {});
  has('no name: neutral greeting', anon.text, 'Hi there,');
  has('no amount: still confirms', anon.text, 'Your payment went through.');
  var hostile = fsess.buyerEmail({ name: '<img src=x onerror=alert(1)> Q' }, { amount: 15000, currency: 'usd' });
  lacks('a name cannot inject html', hostile.html, '<img src=x');
  has('it is escaped instead', hostile.html, '&lt;img');

  console.log('coach email');
  var oe = fsess.ownerEmail({ name: 'Jamie Test', email: 'jamie@example.test', uid: 'u_test1' },
    { id: 'pi_test123', amount: 15000, currency: 'usd', created: 1796260146 });
  eq('subject', oe.subject, 'New form analysis session: Jamie Test ($150.00)');
  eq('reply goes to the buyer', oe.replyTo, 'jamie@example.test');
  has('who', oe.text, 'Jamie Test (jamie@example.test) just paid for a Running Form Analysis Session.');
  has('amount', oe.text, 'Amount: $150.00');
  has('stripe link', oe.text, 'https://dashboard.stripe.com/payments/pi_test123');
  has('account', oe.text, 'ESL account: u_test1');
  has('what the buyer was asked', oe.text, 'Reply to this email to write to them directly.');
  var noMail = fsess.ownerEmail({ name: 'Jamie Test', uid: 'u_test1' }, { id: 'pi_x' });
  eq('no buyer email: no reply-to', noMail.replyTo, undefined);
  has('no buyer email: says so', noMail.text, 'they did not get the next-steps email');
  has('no amount: unknown', noMail.text, 'Amount: unknown');
  var inj = fsess.ownerEmail({ name: 'Eve\r\nBcc: spam@example.test', email: 'x@example.test\r\nBcc: y@example.test' }, { amount: 15000 });
  ok('subject has no line breaks', !/[\r\n]/.test(inj.subject), inj.subject);
  eq('a broken email is not used', inj.replyTo, undefined);
  var anonOwner = fsess.ownerEmail({}, {});
  eq('nobody known: still a subject', anonOwner.subject, 'New form analysis session: Someone');

  console.log('sendSessionEmails');
  var t = fakeTransport();
  var r = await fsess.sendSessionEmails(t, cfg, { name: 'Jamie Test', email: 'jamie@example.test', uid: 'u1' }, { id: 'pi_1', amount: 15000, currency: 'usd' }, quietLog);
  eq('both sent', r, { buyer: 'sent', owner: 'sent' });
  eq('buyer first, then the coach', t.sent.map(function (x) { return x.to; }), ['jamie@example.test', 'coach@example.test']);
  eq('from the sending mailbox', t.sent[0].from, { name: 'Endurance Science Labs', address: 'coach@example.test' });
  eq('buyer replies go to From', t.sent[0].replyTo, undefined);
  eq('coach replies go to the buyer', t.sent[1].replyTo, 'jamie@example.test');
  ok('text and html parts', t.sent.every(function (x) { return x.text && x.html; }));
  t = fakeTransport(function (msg) { return msg.to === 'jamie@example.test'; });
  r = await fsess.sendSessionEmails(t, cfg, { email: 'jamie@example.test' }, {}, quietLog);
  eq('buyer refused: the coach still hears', r, { buyer: 'failed', owner: 'sent' });
  t = fakeTransport(function () { return true; });
  r = await fsess.sendSessionEmails(t, cfg, { email: 'jamie@example.test' }, {}, quietLog);
  eq('mailbox down: both failed', r, { buyer: 'failed', owner: 'failed' });
  ok('and logged', quietLog.lines.some(function (l) { return l.indexOf('owner email failed') !== -1; }));
  t = fakeTransport();
  r = await fsess.sendSessionEmails(t, cfg, { email: 'x@example.test\r\nBcc: y@example.test' }, {}, quietLog);
  eq('a broken buyer email is skipped', r, { buyer: 'skipped', owner: 'sent' });
  eq('only the coach was written to', t.sent.length, 1);

  await triggerChecks();

  console.log('\n' + checks + ' checks, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
}

// ── index.js onFormSessionPayment with stand-ins ──────────────────
async function triggerChecks() {
  console.log('onFormSessionPayment');
  var store = new Map();
  var createFails = null; // an error the next create() throws
  function DocRef(p) { this.path = p; }
  DocRef.prototype.get = async function () {
    var d = store.get(this.path);
    return { exists: d !== undefined, data: function () { return d === undefined ? undefined : Object.assign({}, d); } };
  };
  DocRef.prototype.create = async function (data) {
    if (createFails) { var e = createFails; createFails = null; throw e; }
    if (store.has(this.path)) { var x = new Error('ALREADY_EXISTS'); x.code = 6; throw x; }
    store.set(this.path, Object.assign({}, data));
  };
  DocRef.prototype.update = async function (data) {
    if (!store.has(this.path)) { var e = new Error('NOT_FOUND'); e.code = 5; throw e; }
    store.set(this.path, Object.assign({}, store.get(this.path), data));
  };
  DocRef.prototype.set = async function (data) { store.set(this.path, Object.assign({}, data)); };
  var db = { collection: function (name) { return { doc: function (id) { return new DocRef(name + '/' + id); } }; } };
  var TS = { serverTimestamp: true };
  var authUsers = {};
  var transports = [];
  var fakes = {
    'firebase-admin': {
      initializeApp: function () {},
      firestore: Object.assign(function () { return db; }, { FieldValue: { serverTimestamp: function () { return TS; } } }),
      auth: function () { return { getUser: async function (uid) { if (authUsers[uid]) return authUsers[uid]; throw new Error('no user'); } }; },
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
    './report-renderer': { renderReport: function () {} },
    './comparison-renderer': { renderComparisonReport: function () {} },
    './garmin': {},
    './es-mcp': { esMcp: function () {} },
    nodemailer: {
      createTransport: function (opts) { var t = fakeTransport(); t.opts = opts; transports.push(t); return t; },
    },
  };
  var realLoad = Module._load;
  Module._load = function (request) {
    if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
    return realLoad.apply(this, arguments);
  };
  // The stand-ins stay in place until the end of these checks, so nothing
  // here can reach Firebase or a real mail server.
  var index = require('./index');
  var handler = index.onFormSessionPayment;
  eq('exported', typeof handler, 'function');

  var quiet = { warn: console.warn, error: console.error };
  var logged = [];
  console.warn = console.error = function () { logged.push(Array.prototype.join.call(arguments, ' ')); };
  function fire(paymentId, after, uid) {
    return handler({
      params: { uid: uid || 'u_buyer', paymentId: paymentId },
      data: { before: { exists: false }, after: after ? { exists: true, data: function () { return after; } } : { exists: false } },
    });
  }
  function sentCount() { return transports.reduce(function (n, t) { return n + t.sent.length; }, 0); }
  var paid = { status: 'succeeded', amount: 15000, amount_received: 15000, currency: 'usd', created: 1796260146, items: [{ price: { id: PRICE } }] };

  try {
    process.env.SMTP_USER = 'coach@example.test';
    process.env.SMTP_PASS = 'app-pw';
    delete process.env.SMTP_HOST; delete process.env.SMTP_PORT; delete process.env.FORM_SESSION_NOTIFY_TO;
    store.set('users/u_buyer', { displayName: 'Jamie Test', email: 'jamie@example.test' });

    await fire('pi_other', { status: 'succeeded', items: [{ price: { id: OTHER_PRICE } }] });
    eq('another product: no bell item', store.has('notifications/form_session_paid_pi_other'), false);
    await fire('pi_a', Object.assign({}, paid, { status: 'processing' }));
    eq('still processing: nothing yet', [store.has('notifications/form_session_paid_pi_a'), sentCount()], [false, 0]);
    await fire('pi_a', null);
    eq('deleted doc: nothing', sentCount(), 0);

    await fire('pi_a', paid);
    var n = store.get('notifications/form_session_paid_pi_a');
    ok('succeeded: bell item for the admin', n && n.recipientUid === '2z9Z3K5ZwShvadUuqZmwMv0s1Od2' && n.type === 'form_session_paid', n);
    eq('bell item: who and how much', n && n.message, 'Jamie Test paid for a one-on-one running form analysis session ($150.00).');
    eq('bell item: Reply address', n && n.senderEmail, 'jamie@example.test');
    eq('bell item: the payment', [n && n.paymentId, n && n.athleteUid, n && n.read], ['pi_a', 'u_buyer', false]);
    eq('two emails', sentCount(), 2);
    eq('to the buyer and the coach', transports[0].sent.map(function (x) { return x.to; }), ['jamie@example.test', 'coach@example.test']);
    eq('transport: Zoho SSL with the app password and short timeouts', transports[0].opts,
      { host: 'smtppro.zoho.com', port: 465, secure: true, auth: { user: 'coach@example.test', pass: 'app-pw' }, connectionTimeout: 15000, greetingTimeout: 10000, socketTimeout: 20000 });
    eq('result recorded on the bell item', store.get('notifications/form_session_paid_pi_a').emails, { buyer: 'sent', owner: 'sent' });
    has('coach email links the payment', transports[0].sent[1].text, 'payments/pi_a');

    await fire('pi_a', Object.assign({}, paid, { metadata: { later: 'write' } }));
    eq('a later write of the same payment sends nothing', sentCount(), 2);

    // line items filled in on a later write (the first write had none)
    await fire('pi_b', { status: 'succeeded', amount: 15000, currency: 'usd' });
    eq('no line items yet: nothing', store.has('notifications/form_session_paid_pi_b'), false);
    await fire('pi_b', { status: 'succeeded', amount: 15000, currency: 'usd', prices: [{ id: PRICE }] });
    eq('price from prices[] refs: sent', sentCount(), 4);

    // a promo code: the amount actually charged
    await fire('pi_promo', Object.assign({}, paid, { amount: 15000, amount_received: 12000 }));
    has('the amount received', store.get('notifications/form_session_paid_pi_promo').message, '($120.00)');

    // buyer found through Auth, then the customers doc
    authUsers.u_auth = { displayName: 'Robin Sample', email: 'robin@example.test' };
    await fire('pi_c', paid, 'u_auth');
    eq('no users doc: Auth account', transports[transports.length - 1].sent[0].to, 'robin@example.test');
    store.set('customers/u_cust', { email: 'casey@example.test' });
    await fire('pi_d', paid, 'u_cust');
    eq('no users doc or Auth: the customers doc', transports[transports.length - 1].sent[0].to, 'casey@example.test');
    eq('nameless: the email names them', store.get('notifications/form_session_paid_pi_d').message.indexOf('casey@example.test paid'), 0);
    var before = sentCount();
    await fire('pi_e', paid, 'u_nobody');
    eq('no email anywhere: only the coach hears', [sentCount() - before, store.get('notifications/form_session_paid_pi_e').emails], [1, { buyer: 'skipped', owner: 'sent' }]);
    eq('no email anywhere: no Reply address', store.get('notifications/form_session_paid_pi_e').senderEmail, null);

    // the bell item can't be written: no emails now, the next write tries again
    createFails = Object.assign(new Error('UNAVAILABLE'), { code: 14 });
    before = sentCount();
    await fire('pi_f', paid);
    eq('Firestore down: no emails', sentCount(), before);
    ok('and logged', logged.some(function (l) { return l.indexOf('form-session notification') !== -1; }));
    await fire('pi_f', paid);
    eq('next write: sent', sentCount(), before + 2);

    // mailbox not set up: bell item only
    delete process.env.SMTP_PASS;
    var tBefore = transports.length;
    await fire('pi_g', paid);
    eq('no SMTP: bell item still written', store.has('notifications/form_session_paid_pi_g'), true);
    eq('no SMTP: no transport made', transports.length, tBefore);
    eq('no SMTP: recorded', store.get('notifications/form_session_paid_pi_g').emails, { buyer: 'not_configured', owner: 'not_configured' });
    ok('no SMTP: a warning in the logs', logged.some(function (l) { return l.indexOf('SMTP_USER / SMTP_PASS') !== -1; }));

    // the coach's copy can go elsewhere; free Zoho on 587
    process.env.SMTP_PASS = 'app-pw';
    process.env.SMTP_HOST = 'smtp.zoho.com'; process.env.SMTP_PORT = '587';
    process.env.FORM_SESSION_NOTIFY_TO = 'inbox@example.test';
    await fire('pi_h', paid);
    var last = transports[transports.length - 1];
    eq('host and port from the environment', [last.opts.host, last.opts.port, last.opts.secure], ['smtp.zoho.com', 587, false]);
    eq('coach copy to FORM_SESSION_NOTIFY_TO', last.sent[1].to, 'inbox@example.test');
    eq('still from the mailbox', last.sent[1].from.address, 'coach@example.test');
  } finally {
    Module._load = realLoad;
    console.warn = quiet.warn; console.error = quiet.error;
    ['SMTP_USER', 'SMTP_PASS', 'SMTP_HOST', 'SMTP_PORT', 'FORM_SESSION_NOTIFY_TO'].forEach(function (k) { delete process.env[k]; });
  }
}

main().catch(function (e) { console.log('  FAIL threw: ' + (e && e.stack || e)); process.exit(1); });
