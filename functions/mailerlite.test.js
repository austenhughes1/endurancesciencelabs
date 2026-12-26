// ════════════════════════════════════════════════════════════════
// functions/mailerlite.test.js
//
// The MailerLite sync in index.js (mailerliteUpsert, onUserSignup,
// onPassPayment), loaded with stand-ins for Firebase and a fake fetch:
// only an esFormLab pass payment puts the buyer in the pass group, once,
// on the write where it first becomes a succeeded pass payment (the Stripe
// extension can write it as processing, or without its line items, first);
// the in-person metabolic notice follows the same rule; and a failed sync
// logs neither the address nor MailerLite's reply. Run with plain node:
//
//   node functions/mailerlite.test.js
//
// All values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');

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
function lacks(label, text, part) { ok(label + ' (lacks ' + JSON.stringify(part) + ')', String(text).indexOf(part) === -1, String(text).slice(0, 400)); }

// The price ids as index.js has them, so the test follows a price change.
var SRC = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
var PASS_IDS = (SRC.match(/const ESFORMLAB_PASS_PRICE_IDS = \[([\s\S]*?)\];/) || ['', ''])[1].match(/price_[A-Za-z0-9]+/g) || [];
var INPERSON_ID = (SRC.match(/const METLAB_INPERSON_PRICE_ID = "(price_[A-Za-z0-9]+)"/) || [])[1];
var PASS_ID = PASS_IDS[0];
var OTHER_ID = 'price_madeUpShockwave1';

var EMAIL = 'Pat.Runner@Example.test';
var NAME = 'Pat Runner';
var BUYER = 'made-up-buyer-uid';
function hashId(email) { return 'sha256:' + crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 12); }

// ── stand-ins ─────────────────────────────────────────────
var store = new Map();
function DocRef(p) { this.path = p; this.id = p.split('/').pop(); }
DocRef.prototype.get = async function () {
  var d = store.get(this.path);
  return { exists: d !== undefined, data: function () { return d === undefined ? undefined : Object.assign({}, d); } };
};
DocRef.prototype.create = async function (data) {
  if (store.has(this.path)) { var x = new Error('ALREADY_EXISTS'); x.code = 6; throw x; }
  store.set(this.path, Object.assign({}, data));
};
DocRef.prototype.set = async function (data) { store.set(this.path, Object.assign({}, data)); };
DocRef.prototype.collection = function (name) { return new ColRef(this.path + '/' + name); };
function ColRef(p) { this.path = p; }
ColRef.prototype.doc = function (id) { return new DocRef(this.path + '/' + id); };
var db = { collection: function (name) { return new ColRef(name); } };
var fakes = {
  'firebase-admin': {
    initializeApp: function () {},
    firestore: Object.assign(function () { return db; }, { FieldValue: { serverTimestamp: function () { return 'TS'; } } }),
    auth: function () { return { getUser: async function () { throw new Error('auth/user-not-found'); } }; },
  },
  'firebase-functions/v2/https': {
    onRequest: function (o, fn) { return fn || o; }, onCall: function (o, fn) { return fn || o; },
    HttpsError: function (c, m) { var e = new Error(m); e.code = c; return e; },
  },
  // Each trigger is tagged with its kind, so the test can tell a written
  // trigger (before/after) from a created one.
  'firebase-functions/v2/firestore': {
    onDocumentWritten: function (o, fn) { fn.kind = 'written'; return fn; },
    onDocumentCreated: function (o, fn) { fn.kind = 'created'; return fn; },
  },
  'firebase-functions/v2/scheduler': { onSchedule: function (o, fn) { return fn || o; } },
  './report-renderer': { renderReport: function () {} },
  './comparison-renderer': { renderComparisonReport: function () {} },
  './garmin': {},
  './es-mcp': { esMcp: function () {} },
  nodemailer: { createTransport: function () { return { sendMail: async function () {} }; } },
};

// fetch: every call recorded; the reply (or a thrown error) set per check.
var calls = [];
var reply = { ok: true, status: 200, body: '{}' };
var throwOnFetch = null;
function fakeFetch(url, opts) {
  calls.push({ url: url, body: JSON.parse(opts.body), auth: opts.headers.Authorization });
  if (throwOnFetch) return Promise.reject(throwOnFetch);
  var r = reply;
  return Promise.resolve({ ok: r.ok, status: r.status, text: async function () { return r.body; }, json: async function () { return JSON.parse(r.body); } });
}

function payment(over) {
  return Object.assign({ status: 'succeeded', amount: 9000, created: 1765000000 }, over || {});
}
function snap(d) { return d ? { exists: true, data: function () { return d; } } : { exists: false }; }

// One payment doc as the extension writes it, write after write: each call
// fires onPassPayment with the doc as it was (before) and as it is (after).
var handler = null;
var docs = {};
function write(id, next) {
  var prev = docs[id] || null;
  docs[id] = next;
  return handler({ data: { before: snap(prev), after: snap(next) }, params: { uid: BUYER, paymentId: id } });
}
function signupEvent(u, uid) {
  return { data: { data: function () { return u; } }, params: { uid: uid || BUYER } };
}

async function main() {
  ok('index.js has a pass price id', typeof PASS_ID === 'string', PASS_IDS);
  ok('index.js has the in-person price id', typeof INPERSON_ID === 'string');
  ok('made-up price is not a pass price', PASS_IDS.indexOf(OTHER_ID) === -1 && OTHER_ID !== INPERSON_ID);

  var realLoad = Module._load;
  Module._load = function (request) {
    if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
    return realLoad.apply(this, arguments);
  };
  var realFetch = global.fetch;
  global.fetch = fakeFetch;
  var quiet = { warn: console.warn, error: console.error };
  var logged = [];
  console.warn = console.error = function () { logged.push(Array.prototype.join.call(arguments, ' ')); };
  var saved = {};
  ['MAILERLITE_API_KEY', 'MAILERLITE_GROUP_PASS', 'MAILERLITE_GROUP_SIGNED_UP', 'MAILERLITE_GROUP_COACHING'].forEach(function (k) { saved[k] = process.env[k]; });
  process.env.MAILERLITE_API_KEY = 'made-up-key';
  process.env.MAILERLITE_GROUP_PASS = 'grp-pass';
  process.env.MAILERLITE_GROUP_SIGNED_UP = 'grp-signup';

  try {
    var index = require('./index');
    handler = index.onPassPayment;
    eq('exported', [typeof index.onPassPayment, typeof index.onUserSignup], ['function', 'function']);
    eq('onPassPayment is a written trigger (sees later writes)', handler.kind, 'written');
    store.set('users/' + BUYER, { email: EMAIL, displayName: NAME });

    // ── 1. a pass payment joins the pass group ──
    console.log('onPassPayment: pass payments');
    calls = [];
    await write('pay_a', payment({ items: [{ price: { id: PASS_ID } }] }));
    eq('pass (items[].price.id): one upsert', calls.length, 1);
    eq('pass: to the subscribers endpoint', calls[0] && calls[0].url, 'https://connect.mailerlite.com/api/subscribers');
    eq('pass: email, name and pass group', calls[0] && [calls[0].body.email, calls[0].body.fields, calls[0].body.groups],
      [EMAIL, { name: 'Pat', last_name: 'Runner' }, ['grp-pass']]);

    calls = [];
    await write('pay_a', payment({ items: [{ price: { id: PASS_ID } }], receipt_email: 'x' }));
    eq('a later unrelated write: no second upsert', calls.length, 0);

    calls = [];
    await write('pay_b', payment({ prices: [{ id: PASS_ID, path: 'products/p/prices/' + PASS_ID }] }));
    eq('pass (prices[] reference): one upsert to the pass group', calls.map(function (c) { return c.body.groups; }), [['grp-pass']]);

    calls = [];
    await write('pay_c', payment({ items: [{ price: PASS_ID }] }));
    eq('pass (items[].price string): one upsert', calls.length, 1);

    calls = [];
    await write('pay_d', payment({ items: [{ price: { id: OTHER_ID } }, { price: { id: PASS_ID } }] }));
    eq('pass among other items: one upsert', calls.length, 1);

    // ── 2. line items or success that arrive on a later write ──
    console.log('onPassPayment: completed on a later write');
    calls = [];
    await write('pay_late_items', payment({}));
    eq('succeeded, no line items yet: no upsert yet', calls.length, 0);
    await write('pay_late_items', payment({ items: [{ price: { id: PASS_ID } }] }));
    eq('line items filled in on a later write: one upsert', calls.length, 1);
    await write('pay_late_items', payment({ items: [{ price: { id: PASS_ID } }], metadata: { note: 'later' } }));
    eq('line items, then another write: still one upsert', calls.length, 1);

    calls = [];
    await write('pay_processing', payment({ status: 'processing', items: [{ price: { id: PASS_ID } }] }));
    eq('pass written as processing: no upsert yet', calls.length, 0);
    await write('pay_processing', payment({ items: [{ price: { id: PASS_ID } }] }));
    eq('processing, then succeeded: one upsert', calls.length, 1);
    await write('pay_processing', payment({ items: [{ price: { id: PASS_ID } }], amount_received: 9000 }));
    eq('processing, succeeded, another write: still one upsert', calls.length, 1);

    calls = [];
    await write('pay_failed', payment({ status: 'requires_payment_method', items: [{ price: { id: PASS_ID } }] }));
    await write('pay_failed', payment({ status: 'canceled', items: [{ price: { id: PASS_ID } }] }));
    eq('pass that never succeeds: no upsert', calls.length, 0);

    calls = [];
    await write('pay_gone', null);
    eq('payment deleted: nothing', calls.length, 0);

    // ── 3. any other payment does not ──
    console.log('onPassPayment: other payments');
    calls = [];
    await write('pay_other', payment({ items: [{ price: { id: OTHER_ID } }] }));
    eq('other product: no upsert', calls.length, 0);
    await write('pay_other', payment({ items: [{ price: { id: OTHER_ID } }], metadata: { note: 'later' } }));
    eq('other product, later write: no upsert', calls.length, 0);

    calls = [];
    await write('pay_none', payment({}));
    eq('no price ids (and none later): no upsert', calls.length, 0);

    // ── 4. the in-person metabolic notice: once, also when completed late ──
    console.log('onPassPayment: in-person metabolic notice');
    calls = [];
    await write('pay_inperson', payment({ items: [{ price: { id: INPERSON_ID } }] }));
    eq('in-person metabolic test: no upsert', calls.length, 0);
    var note = store.get('notifications/in_person_paid_pay_inperson');
    ok('in-person metabolic test: the admin is told', !!note && note.type === 'in_person_paid' && note.athleteUid === BUYER, note);
    ok('in-person notice names the buyer, $90', !!note && note.message === NAME + ' paid for an in-person metabolic test ($90).', note && note.message);
    store.set('notifications/in_person_paid_pay_inperson', Object.assign({}, note, { read: true }));
    await write('pay_inperson', payment({ items: [{ price: { id: INPERSON_ID } }], metadata: { note: 'later' } }));
    eq('in-person, a later write: the notice is not written again', store.get('notifications/in_person_paid_pay_inperson').read, true);
    logged = [];
    await handler({ data: { before: snap(null), after: snap(docs.pay_inperson) }, params: { uid: BUYER, paymentId: 'pay_inperson' } });
    eq('in-person, event delivered again: the create() lock holds, nothing logged',
      [store.get('notifications/in_person_paid_pay_inperson').read, logged.length], [true, 0]);

    await write('pay_inperson_late', payment({ status: 'processing', items: [{ price: { id: INPERSON_ID } }] }));
    ok('in-person, processing: no notice yet', !store.has('notifications/in_person_paid_pay_inperson_late'));
    await write('pay_inperson_late', payment({ items: [{ price: { id: INPERSON_ID } }] }));
    ok('in-person, processing then succeeded: the admin is told', !!store.get('notifications/in_person_paid_pay_inperson_late'));

    await write('pay_inperson_items', payment({}));
    ok('in-person, no line items yet: no notice yet', !store.has('notifications/in_person_paid_pay_inperson_items'));
    await write('pay_inperson_items', payment({ items: [{ price: { id: INPERSON_ID } }] }));
    ok('in-person, line items on a later write: the admin is told', !!store.get('notifications/in_person_paid_pay_inperson_items'));
    eq('in-person payments: still no upsert', calls.length, 0);

    // ── 5. no address, no key ──
    calls = [];
    store.set('users/' + BUYER, { displayName: NAME });
    await write('pay_noemail', payment({ items: [{ price: { id: PASS_ID } }] }));
    eq('pass, users doc without email: no upsert', calls.length, 0);
    store.set('users/' + BUYER, { email: EMAIL, displayName: NAME });

    calls = [];
    delete process.env.MAILERLITE_API_KEY;
    await write('pay_nokey', payment({ items: [{ price: { id: PASS_ID } }] }));
    eq('no API key: no request', calls.length, 0);
    process.env.MAILERLITE_API_KEY = 'made-up-key';

    // ── 6. a failed sync logs a hash, not the address or the reply ──
    console.log('failure logs');
    calls = []; logged = [];
    reply = { ok: false, status: 422, body: '{"message":"The email ' + EMAIL + ' is invalid","name":"' + NAME + '"}' };
    await write('pay_422', payment({ items: [{ price: { id: PASS_ID } }] }));
    eq('422: one upsert, one log line', [calls.length, logged.length], [1, 1]);
    var line = logged.join('\n');
    ok('422: logs the status', line.indexOf('(422)') !== -1, line);
    ok('422: logs the hashed subscriber', line.indexOf(hashId(EMAIL)) !== -1, line);
    lacks('422 log', line.toLowerCase(), EMAIL.toLowerCase());
    lacks('422 log', line, 'is invalid');
    lacks('422 log', line, NAME);

    calls = []; logged = [];
    throwOnFetch = new Error('fetch failed');
    await write('pay_neterr', payment({ items: [{ price: { id: PASS_ID } }] }));
    line = logged.join('\n');
    eq('network error: one log line', logged.length, 1);
    ok('network error: logs the hashed subscriber and the error', line.indexOf(hashId(EMAIL)) !== -1 && line.indexOf('fetch failed') !== -1, line);
    lacks('network error log', line.toLowerCase(), EMAIL.toLowerCase());
    throwOnFetch = null;

    eq('the hash ignores case and spaces', hashId(' ' + EMAIL.toUpperCase() + ' '), hashId(EMAIL));

    // ── 7. sign-up sync goes through the same logging ──
    console.log('onUserSignup');
    calls = []; logged = [];
    reply = { ok: true, status: 200, body: '{}' };
    await index.onUserSignup(signupEvent({ email: 'new.runner@example.test', displayName: 'Sam' }, 'made-up-new-uid'));
    eq('sign-up: one upsert to the sign-up group', calls.map(function (c) { return [c.body.email, c.body.groups]; }), [['new.runner@example.test', ['grp-signup']]]);
    eq('sign-up success: nothing logged', logged.length, 0);

    calls = []; logged = [];
    reply = { ok: false, status: 500, body: 'error for new.runner@example.test' };
    await index.onUserSignup(signupEvent({ email: 'new.runner@example.test', displayName: 'Sam' }, 'made-up-new-uid'));
    line = logged.join('\n');
    ok('sign-up 500: logs status and hash', line.indexOf('(500)') !== -1 && line.indexOf(hashId('new.runner@example.test')) !== -1, line);
    lacks('sign-up 500 log', line, 'new.runner@example.test');
  } catch (e) {
    failures++; checks++;
    quiet.error('  FAIL threw: ' + (e && e.stack || e));
  } finally {
    Module._load = realLoad;
    global.fetch = realFetch;
    console.warn = quiet.warn; console.error = quiet.error;
    Object.keys(saved).forEach(function (k) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  }

  console.log('\n' + checks + ' checks, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
}

main();
