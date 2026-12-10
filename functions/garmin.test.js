// ════════════════════════════════════════════════════════════════
// functions/garmin.test.js
//
// The Garmin Connect link flow in functions/garmin.js, run against an
// in-memory Firestore and a fake fetch (nothing leaves this process).
// Run with plain node:
//
//   node functions/garmin.test.js
//
// All ids, tokens and runs are made up. Never put real athlete data here
// (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs'), path = require('path');

// ── In-memory Firestore (fake-firestore.js) ─────────────────────
var fake = require('./fake-firestore');
var store = fake.store, Timestamp = fake.Timestamp, FieldValue = fake.FieldValue, DocRef = fake.DocRef, Query = fake.Query, Snap = fake.Snap, later = fake.later, db = fake.db;

function HttpsError(code, message) { var e = new Error(message); e.code = code; return e; }
var triggerOpts = {}; // document pattern -> the options its trigger was declared with
var scheduleOpts = null; // the options the scheduled job was declared with
var fakes = {
  'firebase-admin': { initializeApp: function () {}, firestore: Object.assign(function () { return db; }, { FieldValue: FieldValue, Timestamp: Timestamp }) },
  'firebase-functions/v2/https': {
    onCall: function (opts, fn) { return fn; },
    onRequest: function (opts, fn) { return fn; },
    HttpsError: HttpsError,
  },
  'firebase-functions/v2/firestore': { onDocumentCreated: function (opts, fn) { triggerOpts[opts.document] = opts; return fn; } },
  'firebase-functions/v2/scheduler': { onSchedule: function (opts, fn) { scheduleOpts = opts; return fn; } },
};

// ── Fake Garmin (fetch) ──────────────────────────────────────────
var calls = [], garmin = {};
function resetGarmin() {
  calls = [];
  garmin = {
    userId: 'g-111',
    tokenStatus: 200,
    tokenError: '', // the OAuth error code a refused token request carries
    idStatus: 200,
    permStatus: 200,
    permissions: ['ACTIVITY_EXPORT'],
    files: {}, // callback URL -> FIT bytes; null = not available; a number = that HTTP status;
               // { status, body } = that status with that reply text
    fileAuth: [], // the Authorization header of each file request, in order
  };
}
var tokenSeq = 0;
function reply(status, body) {
  return {
    ok: status >= 200 && status < 300, status: status,
    json: async function () { return body; },
    text: async function () { return JSON.stringify(body); },
  };
}
global.fetch = async function (url, opts) {
  var method = (opts && opts.method) || 'GET';
  var auth = opts && opts.headers && opts.headers.Authorization;
  if (/oauth\/token$/.test(url)) {
    calls.push('POST token');
    tokenSeq++;
    if (garmin.tokenStatus >= 400) return reply(garmin.tokenStatus, garmin.tokenError ? { error: garmin.tokenError } : {});
    return reply(garmin.tokenStatus, { access_token: 'acc-' + tokenSeq, refresh_token: 'ref-' + tokenSeq, expires_in: 43200, refresh_token_expires_in: 5184000 });
  }
  if (Object.prototype.hasOwnProperty.call(garmin.files, url)) {
    calls.push(method + ' file');
    garmin.fileAuth.push(auth || null);
    var bytes = garmin.files[url];
    if (typeof bytes === 'number') return { ok: false, status: bytes };
    if (bytes && !(bytes instanceof Uint8Array)) return { ok: false, status: bytes.status, text: async function () { return bytes.body; } };
    return {
      ok: !!bytes, status: bytes ? 200 : 404,
      arrayBuffer: async function () { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); },
    };
  }
  var m =/\/user\/(id|permissions|registration)$/.exec(url);
  if (!m) throw new Error('unexpected fetch ' + url);
  calls.push(method + ' ' + m[1] + (method === 'DELETE' ? ' ' + auth : ''));
  if (m[1] === 'id') return reply(garmin.idStatus, { userId: garmin.userId });
  if (m[1] === 'permissions') return reply(garmin.permStatus, { permissions: garmin.permissions });
  return reply(204, null);
};

// ── Load garmin.js with the fakes ────────────────────────────────
process.env.GARMIN_CLIENT_ID = 'test-client-id';
process.env.GARMIN_CLIENT_SECRET = 'test-client-secret';
process.env.GARMIN_PUSH_KEY = 'test-push-key';
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var g = require('./garmin');
Module._load = realLoad;
var lib = require('./garmin-lib');

// Keep the module's own warnings out of the test output, but keep them so
// tests can check what would reach the logs.
var quiet = { log: console.log, warn: console.warn, error: console.error };
var logged = [];
console.log = console.warn = console.error = function () { logged.push(Array.prototype.join.call(arguments, ' ')); };
var say = quiet.log;

// ── Harness ──────────────────────────────────────────────────────
var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; say('  FAIL ' + label + ': got ' + a + ', want ' + b); }
}
var sections = [];
function section(name, fn) { sections.push([name, fn]); }

function reset() { store.clear(); resetGarmin(); logged.length = 0; }
function doc(p) { return store.get(p); }
function seedUser(uid, extra) { store.set('users/' + uid, Object.assign({ name: 'Test ' + uid }, extra || {})); }
// A stored link for uid to Garmin account gid, with a token that is still good.
function seedLink(uid, gid) {
  store.set('users/' + uid + '/private/garmin', {
    accessToken: 'stored-' + uid, refreshToken: 'stored-ref-' + uid, garminUserId: gid,
    expiresAt: Date.now() + 3600e3, refreshExpiresAt: Date.now() + 80 * 86400e3,
  });
  store.set('garminUsers/' + gid, { uid: uid });
  var u = store.get('users/' + uid);
  if (u) store.set('users/' + uid, Object.assign({}, u, { garminConnected: true, garminSharing: true }));
}
function seedRun(uid, id, source) { store.set('users/' + uid + '/garminActivities/' + id, { id: id, source: source, ts: 1700000000000 }); }
function runIds(uid) {
  var out = [];
  store.forEach(function (d, p) { if (p.indexOf('users/' + uid + '/garminActivities/') === 0) out.push(d.id); });
  return out.sort();
}
// Lever marks and exclusions on the user doc, as Running Dynamics stores them,
// on two Garmin runs and two of the athlete's own.
function seedRunNotes(uid) {
  var u = store.get('users/' + uid);
  u.runLeverMarks = [
    { id: 'garmin_1', lever: true, offload: 0.3, ts: 1700000000000, mi: 5.01 },
    { id: '20231114221320_treadmillrunning', lever: false, ts: 1700000000000, mi: 3.1 },
  ];
  u.runExcluded = [
    { id: 'garmin_2', ts: 1700000600000, at: 1700001000000 },
    { id: 'own_1', ts: 1700000900000, at: 1700001000000 },
  ];
}
var OWN_NOTE_IDS = { runLeverMarks: ['20231114221320_treadmillrunning'], runExcluded: ['own_1'] };
function runNoteIds(uid) {
  var u = store.get('users/' + uid) || {};
  var ids = function (l) { return Array.isArray(l) ? l.map(function (m) { return m.id; }) : l; };
  return { runLeverMarks: ids(u.runLeverMarks), runExcluded: ids(u.runExcluded) };
}

async function callback(query) {
  var res = { url: null, redirect: function (u) { this.url = u; } };
  await g.garminCallback({ query: query }, res);
  return new URL(res.url);
}
// Start a link as uid, have Garmin redirect back with a code, and return what
// the coaching page would get: { state, key } from the redirect.
async function startAndApprove(uid) {
  var out = await g.createGarminAuthUrl({ auth: { uid: uid }, data: {} });
  var state = new URL(out.url).searchParams.get('state');
  var back = await callback({ state: state, code: 'code-for-' + uid });
  return { state: state, key: back.searchParams.get('key'), back: back };
}
function finish(uid, state, key) {
  return g.finishGarminLink({ auth: uid ? { uid: uid } : null, data: { state: state, key: key } });
}

// ── Tests ────────────────────────────────────────────────────────
section('createGarminAuthUrl stores an expiring state and sweeps abandoned ones', async function () {
  reset();
  var threw = null;
  try { await g.createGarminAuthUrl({ auth: null, data: {} }); } catch (e) { threw = e.code; }
  eq('signed out is refused', threw, 'unauthenticated');

  store.set('garminAuth/old', { uid: 'u-a', verifier: 'v', expireAt: Timestamp.fromMillis(Date.now() - 1000) });
  store.set('garminAuth/live', { uid: 'u-b', verifier: 'v', expireAt: Timestamp.fromMillis(Date.now() + 60e3) });
  var out = await g.createGarminAuthUrl({ auth: { uid: 'u-a' }, data: {} });
  var u = new URL(out.url);
  var state = u.searchParams.get('state');
  var a = doc('garminAuth/' + state);
  eq('state doc holds the uid', a.uid, 'u-a');
  eq('expireAt is a Timestamp (TTL-ready)', a.expireAt instanceof Timestamp, true);
  eq('expires in about 15 minutes', Math.round((a.expireAt.toMillis() - Date.now()) / 60e3), 15);
  eq('expired attempt swept', store.has('garminAuth/old'), false);
  eq('live attempt kept', store.has('garminAuth/live'), true);
  eq('PKCE S256 requested', u.searchParams.get('code_challenge_method'), 'S256');
  eq('nothing sent to Garmin yet', calls, []);
});

section('garminCallback parks the code and hands the browser a key; it never exchanges', async function () {
  reset();
  eq('no state', (await callback({})).searchParams.get('reason'), 'params');
  eq('unknown state', (await callback({ state: 'nope', code: 'c' })).searchParams.get('reason'), 'state');

  store.set('garminAuth/stale', { uid: 'u-a', verifier: 'v', expireAt: Timestamp.fromMillis(Date.now() - 1) });
  eq('expired state', (await callback({ state: 'stale', code: 'c' })).searchParams.get('reason'), 'state');
  eq('expired state doc removed', store.has('garminAuth/stale'), false);

  store.set('garminAuth/cancel', { uid: 'u-a', verifier: 'v', expireAt: Timestamp.fromMillis(Date.now() + 60e3) });
  eq('no code means denied', (await callback({ state: 'cancel' })).searchParams.get('garmin'), 'denied');
  eq('denied state doc removed', store.has('garminAuth/cancel'), false);

  seedUser('u-a');
  var r = await startAndApprove('u-a');
  eq('redirects to finish', r.back.searchParams.get('garmin'), 'finish');
  eq('state passed back', r.back.searchParams.get('state'), r.state);
  eq('key handed to the browser', typeof r.key === 'string' && r.key.length >= 32, true);
  eq('code parked on the state doc', doc('garminAuth/' + r.state).code, 'code-for-u-a');
  eq('code not in the redirect', r.back.searchParams.get('code'), null);
  eq('a replayed callback is refused', (await callback({ state: r.state, code: 'other' })).searchParams.get('reason'), 'state');
  eq('no Garmin calls', calls, []);
});

section('finishGarminLink: only the account that started the link can finish it', async function () {
  reset();
  seedUser('u-attacker'); seedUser('u-target');
  var r = await startAndApprove('u-attacker');
  var res = await finish('u-target', r.state, r.key);
  eq('another account is refused', res, { result: 'error', reason: 'account' });
  eq('code never exchanged', calls, []);
  eq('state is single use', store.has('garminAuth/' + r.state), false);
  eq('nothing linked', [doc('users/u-attacker/private/garmin'), doc('garminUsers/g-111')], [undefined, undefined]);

  // Knowing the state is not enough: the key only reached the approving browser.
  var r2 = await startAndApprove('u-attacker');
  eq('wrong key', await finish('u-attacker', r2.state, 'guessed-key'), { result: 'error', reason: 'state' });
  eq('right key after a wrong try', await finish('u-attacker', r2.state, r2.key), { result: 'error', reason: 'state' });
  eq('still no exchange', calls, []);

  var threw = null;
  try { await finish(null, 'x', 'y'); } catch (e) { threw = e.code; }
  eq('signed out is refused', threw, 'unauthenticated');
  eq('missing key', await finish('u-target', 'x', ''), { result: 'error', reason: 'params' });
});

section('finishGarminLink links the account', async function () {
  reset();
  seedUser('u-a');
  var r = await startAndApprove('u-a');
  eq('connected', await finish('u-a', r.state, r.key), { result: 'connected' });
  eq('calls', calls, ['POST token', 'GET id', 'GET permissions']);
  eq('tokens stored with the Garmin user', doc('users/u-a/private/garmin').garminUserId, 'g-111');
  eq('mapping', doc('garminUsers/g-111').uid, 'u-a');
  eq('flags', [doc('users/u-a').garminConnected, doc('users/u-a').garminSharing], [true, true]);
});

section('permissions call fails: an error, not "scope"', async function () {
  reset();
  seedUser('u-a');
  garmin.permStatus = 503;
  var r = await startAndApprove('u-a');
  eq('new link -> exchange error', await finish('u-a', r.state, r.key), { result: 'error', reason: 'exchange' });
  eq('new link is undone with Garmin', calls.slice(-1), ['DELETE registration Bearer acc-' + tokenSeq]);
  eq('nothing stored', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111')], [undefined, undefined]);

  reset();
  seedUser('u-a'); seedLink('u-a', 'g-111'); seedRun('u-a', 'garmin_1', 'garmin');
  garmin.permStatus = 503;
  r = await startAndApprove('u-a');
  eq('existing link -> exchange error', await finish('u-a', r.state, r.key), { result: 'error', reason: 'exchange' });
  eq('existing link is not deregistered', calls.filter(function (c) { return c.indexOf('DELETE') === 0; }), []);
  eq('existing link keeps working on the fresh token', doc('users/u-a/private/garmin').accessToken, 'acc-' + tokenSeq);
  eq('mapping kept', doc('garminUsers/g-111').uid, 'u-a');
  eq('runs kept', runIds('u-a'), ['garmin_1']);
  eq('still connected', doc('users/u-a').garminConnected, true);
});

// Makes the next read of the document at path fail, as a backend error would.
function failNextRead(path) {
  var real = DocRef.prototype.get;
  DocRef.prototype.get = function () {
    if (this.path !== path) return real.call(this);
    DocRef.prototype.get = real;
    return Promise.reject(new Error('backend down'));
  };
  return function restore() { DocRef.prototype.get = real; };
}
// Makes the next transaction fail before it writes anything.
function failNextTransaction() {
  var real = db.runTransaction;
  db.runTransaction = function () { db.runTransaction = real; return Promise.reject(new Error('backend down')); };
  return function restore() { db.runTransaction = real; };
}
// Makes the next write (set, update or delete) to the document at path fail,
// in a transaction or not, as a backend error would.
function failNextWrite(path) {
  var real = {};
  ['_set', '_update', '_delete'].forEach(function (m) {
    real[m] = DocRef.prototype[m];
    DocRef.prototype[m] = function () {
      if (this.path !== path) return real[m].apply(this, arguments);
      restore();
      throw new Error('DEADLINE_EXCEEDED');
    };
  });
  function restore() { Object.keys(real).forEach(function (m) { DocRef.prototype[m] = real[m]; }); }
  return restore;
}
function deleteCalls() { return calls.filter(function (c) { return c.indexOf('DELETE') === 0; }); }

section('a link that fails after Garmin approved it is undone with Garmin, unless a link that stays holds it', async function () {
  var cases = { 'user id call fails': function () { garmin.idStatus = 503; }, 'user id missing': function () { garmin.userId = ''; } };
  var r, res, restore;
  for (var name in cases) {
    reset(); seedUser('u-a'); cases[name]();
    r = await startAndApprove('u-a');
    eq(name + ': error', await finish('u-a', r.state, r.key), { result: 'error', reason: 'exchange' });
    eq(name + ': undone with the new token', deleteCalls(), ['DELETE registration Bearer acc-' + tokenSeq]);
    eq(name + ': nothing stored', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111'), doc('users/u-a').garminConnected], [undefined, undefined, undefined]);
    eq(name + ': no token logged', tokensNeverLogged(), true);
  }

  // Without the Garmin user id, a link this account holds may be the same one.
  reset(); seedUser('u-a'); seedLink('u-a', 'g-111'); seedRun('u-a', 'garmin_1', 'garmin');
  garmin.idStatus = 503;
  r = await startAndApprove('u-a');
  eq('held link, user id fails: error', await finish('u-a', r.state, r.key), { result: 'error', reason: 'exchange' });
  eq('held link, user id fails: Garmin not told', deleteCalls(), []);
  eq('held link, user id fails: link and runs kept', [doc('users/u-a/private/garmin').garminUserId, doc('garminUsers/g-111').uid, runIds('u-a')], ['g-111', 'u-a', ['garmin_1']]);

  reset(); seedUser('u-a');
  r = await startAndApprove('u-a');
  restore = failNextTransaction();
  try { res = await finish('u-a', r.state, r.key); } finally { restore(); }
  eq('storing the tokens fails: error', res, { result: 'error', reason: 'exchange' });
  eq('storing the tokens fails: undone', deleteCalls(), ['DELETE registration Bearer acc-' + tokenSeq]);
  eq('storing the tokens fails: nothing stored', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111')], [undefined, undefined]);

  reset(); seedUser('u-a'); seedLink('u-a', 'g-111');
  r = await startAndApprove('u-a');
  restore = failNextTransaction();
  try { res = await finish('u-a', r.state, r.key); } finally { restore(); }
  eq('re-link, storing fails: error', res, { result: 'error', reason: 'exchange' });
  eq('re-link, storing fails: Garmin not told', deleteCalls(), []);
  eq('re-link, storing fails: link kept', [doc('users/u-a/private/garmin').garminUserId, doc('garminUsers/g-111').uid], ['g-111', 'u-a']);

  reset(); seedUser('u-a'); seedUser('u-b'); seedLink('u-b', 'g-111');
  r = await startAndApprove('u-a');
  restore = failNextRead('garminUsers/g-111');
  try { res = await finish('u-a', r.state, r.key); } finally { restore(); }
  eq('linked elsewhere, check fails: error', res, { result: 'error', reason: 'exchange' });
  eq("linked elsewhere, check fails: that link isn't ended", deleteCalls(), []);
  eq('linked elsewhere, check fails: that link kept', [doc('garminUsers/g-111').uid, doc('users/u-b/private/garmin').garminUserId], ['u-b', 'g-111']);

  reset(); seedUser('u-a');
  r = await startAndApprove('u-a');
  restore = failNextRead('garminUsers/g-111');
  try { res = await finish('u-a', r.state, r.key); } finally { restore(); }
  eq('linked nowhere, check fails: undone', deleteCalls(), ['DELETE registration Bearer acc-' + tokenSeq]);
});

section('a link is stored whole or not at all, and one not stored is undone with Garmin', async function () {
  var parts = { tokens: 'users/u-a/private/garmin', mapping: 'garminUsers/g-111', flags: 'users/u-a' };
  var r, res, restore;
  for (var name in parts) {
    reset(); seedUser('u-a'); seedRun('u-a', 'own_1');
    r = await startAndApprove('u-a');
    restore = failNextWrite(parts[name]);
    try { res = await finish('u-a', r.state, r.key); } finally { restore(); }
    eq(name + ' write fails: error', res, { result: 'error', reason: 'exchange' });
    eq(name + ' write fails: undone with the new token', deleteCalls(), ['DELETE registration Bearer acc-' + tokenSeq]);
    eq(name + ' write fails: nothing stored', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111'), doc('users/u-a').garminConnected], [undefined, undefined, undefined]);
    eq(name + ' write fails: own runs kept', runIds('u-a'), ['own_1']);
    // Nothing is left to store pushed runs for the link the athlete was told failed.
    await push({ activities: [SUMMARY] }); await work();
    eq(name + ' write fails: a pushed run is dropped', runIds('u-a'), ['own_1']);
  }

  // A re-link whose write fails keeps the link it renews, and Garmin is not told.
  reset(); seedUser('u-a'); seedLink('u-a', 'g-111'); seedRun('u-a', 'garmin_1', 'garmin');
  r = await startAndApprove('u-a');
  restore = failNextWrite('users/u-a');
  try { res = await finish('u-a', r.state, r.key); } finally { restore(); }
  eq('re-link, flags write fails: error', res, { result: 'error', reason: 'exchange' });
  eq('re-link, flags write fails: Garmin not told', deleteCalls(), []);
  eq('re-link, flags write fails: link kept as it was', [doc('users/u-a/private/garmin').accessToken, doc('garminUsers/g-111').uid, doc('users/u-a').garminConnected, runIds('u-a')], ['stored-u-a', 'u-a', true, ['garmin_1']]);

  // The account was deleted while the link was being made.
  reset(); seedUser('u-a');
  r = await startAndApprove('u-a');
  var realGet = DocRef.prototype.get, gone = false;
  DocRef.prototype.get = function () {
    if (!gone && this.path === 'users/u-a/private/garmin') { gone = true; store.delete('users/u-a'); }
    return realGet.call(this);
  };
  try { res = await finish('u-a', r.state, r.key); } finally { DocRef.prototype.get = realGet; }
  eq('account deleted meanwhile: error', res, { result: 'error', reason: 'exchange' });
  eq('account deleted meanwhile: undone with Garmin', deleteCalls(), ['DELETE registration Bearer acc-' + tokenSeq]);
  eq('account deleted meanwhile: no tokens or mapping left', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111')], [undefined, undefined]);
});

section('activity sharing not granted: scope, and local state matches Garmin', async function () {
  reset();
  seedUser('u-a');
  garmin.permissions = ['HEALTH_EXPORT'];
  var r = await startAndApprove('u-a');
  eq('new link -> scope', await finish('u-a', r.state, r.key), { result: 'scope' });
  eq('registration deleted', calls.slice(-1), ['DELETE registration Bearer acc-' + tokenSeq]);
  eq('nothing stored', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111')], [undefined, undefined]);

  reset();
  seedUser('u-a'); seedLink('u-a', 'g-111');
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'garmin_2', 'garmin'); seedRun('u-a', 'own_1', 'fit'); seedRun('u-a', 'strava_1', 'strava');
  garmin.permissions = [];
  r = await startAndApprove('u-a');
  eq('re-link without sharing -> scope', await finish('u-a', r.state, r.key), { result: 'scope' });
  eq('registration deleted', calls.filter(function (c) { return c.indexOf('DELETE') === 0; }).length, 1);
  eq('tokens purged', doc('users/u-a/private/garmin'), undefined);
  eq('mapping purged', doc('garminUsers/g-111'), undefined);
  eq('Garmin runs purged, others kept', runIds('u-a'), ['own_1', 'strava_1']);
  eq('shown as disconnected', doc('users/u-a').garminConnected, false);
});

section('one Garmin account per ESL account, but a stale mapping does not lock it out', async function () {
  reset();
  seedUser('u-a'); seedUser('u-b'); seedLink('u-b', 'g-111');
  var r = await startAndApprove('u-a');
  eq('live link elsewhere -> inuse', await finish('u-a', r.state, r.key), { result: 'error', reason: 'inuse' });
  eq('other link not deregistered', calls.filter(function (c) { return c.indexOf('DELETE') === 0; }), []);
  eq('other link untouched', doc('garminUsers/g-111').uid, 'u-b');

  reset();
  seedUser('u-new');
  store.set('garminUsers/g-111', { uid: 'u-deleted' }); // its users/ doc is gone
  r = await startAndApprove('u-new');
  eq('stale mapping -> connected', await finish('u-new', r.state, r.key), { result: 'connected' });
  eq('mapping now points at the new account', doc('garminUsers/g-111').uid, 'u-new');
});

section('switching Garmin accounts drops the old link and its runs', async function () {
  reset();
  seedUser('u-a'); seedLink('u-a', 'g-old'); seedRun('u-a', 'garmin_old', 'garmin'); seedRun('u-a', 'own_1', 'fit');
  garmin.userId = 'g-new';
  var r = await startAndApprove('u-a');
  eq('connected', await finish('u-a', r.state, r.key), { result: 'connected' });
  eq('old account deregistered with its own token', calls.indexOf('DELETE registration Bearer stored-u-a') >= 0, true);
  eq('old mapping gone', doc('garminUsers/g-old'), undefined);
  eq('new mapping', doc('garminUsers/g-new').uid, 'u-a');
  eq('old runs gone, own kept', runIds('u-a'), ['own_1']);
});

section('endGarminLinkForDeletion tells Garmin and frees the mapping', async function () {
  reset();
  seedUser('u-a'); seedLink('u-a', 'g-111');
  eq('no warning', await g.endGarminLinkForDeletion('u-a'), null);
  eq('deregistered with the stored token', calls, ['DELETE registration Bearer stored-u-a']);
  eq('mapping gone', doc('garminUsers/g-111'), undefined);

  reset();
  seedUser('u-a');
  eq('no link -> nothing to do', await g.endGarminLinkForDeletion('u-a'), null);
  eq('no calls', calls, []);

  reset();
  seedUser('u-a'); seedLink('u-a', 'g-111');
  var p = doc('users/u-a/private/garmin');
  p.expiresAt = Date.now() - 1; p.refreshExpiresAt = Date.now() - 1;
  var w = await g.endGarminLinkForDeletion('u-a');
  eq('lapsed token -> warning', typeof w === 'string' && w.length > 0, true);
  eq('mapping still freed', doc('garminUsers/g-111'), undefined);

  reset();
  seedUser('u-a'); seedUser('u-b'); seedLink('u-b', 'g-111');
  store.set('users/u-a/private/garmin', { garminUserId: 'g-111', accessToken: 'stored-u-a', expiresAt: Date.now() + 3600e3 });
  await g.endGarminLinkForDeletion('u-a');
  eq("another account's mapping is left alone", doc('garminUsers/g-111').uid, 'u-b');

  // Mappings an earlier switch or disconnect left behind, after its tokens were gone.
  reset();
  seedUser('u-a');
  store.set('garminUsers/g-old', { uid: 'u-a' });
  store.set('garminInbox/q1', { kind: 'activities', item: { userId: 'g-old', activityId: 1 } });
  store.set('garminInbox/q2', { kind: 'activities', item: { userId: 'g-other', activityId: 2 } });
  eq('no token doc, a mapping left over -> no warning', await g.endGarminLinkForDeletion('u-a'), null);
  eq('left-over mapping freed', doc('garminUsers/g-old'), undefined);
  eq('its queued runs dropped, others kept', [store.has('garminInbox/q1'), store.has('garminInbox/q2')], [false, true]);
  eq('nothing to tell Garmin', calls, []);

  reset();
  seedUser('u-a'); seedUser('u-b'); seedLink('u-a', 'g-new'); seedLink('u-b', 'g-b');
  store.set('garminUsers/g-old', { uid: 'u-a' });
  eq('a token doc and a left-over mapping -> no warning', await g.endGarminLinkForDeletion('u-a'), null);
  eq('both freed', [doc('garminUsers/g-new'), doc('garminUsers/g-old')], [undefined, undefined]);
  eq('Garmin told once', calls, ['DELETE registration Bearer stored-u-a']);
  eq("another account's link untouched", [doc('garminUsers/g-b').uid, !!doc('users/u-b/private/garmin')], ['u-b', true]);

  // adminDeleteUser must call it before users/{uid} (and its token) is deleted.
  var src = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  var fn = src.slice(src.indexOf('exports.adminDeleteUser'));
  var unlink = fn.indexOf('garmin.endGarminLinkForDeletion(uid)');
  var wipe = fn.indexOf('db.recursiveDelete(db.collection("users").doc(uid))');
  eq('adminDeleteUser ends the Garmin link first', unlink > 0 && wipe > unlink, true);
});

// ── Push intake and the inbox worker ─────────────────────────────

// Made-up FIT files: the builder is shared with pod-fits.test.js (fit-build.js).
var fb = require('./fit-build');
var FIT_EPOCH_S = fb.FIT_EPOCH_S;
var ENUM = fb.ENUM, U8 = fb.U8, STR = fb.STR, U16 = fb.U16, S32 = fb.S32, U32 = fb.U32, F32 = fb.F32;
var fitFile = fb.fitFile, fitFileOf = fb.fitFileOf;
var RUN_SESSION = [
  [2, U32, 1800000000 - FIT_EPOCH_S], // start_time
  [5, ENUM, 1],                       // sport: running
  [8, U32, 2400000],                  // total_timer_time 2400 s
  [9, U32, 804670],                   // total_distance 8046.70 m
  [14, U16, 3353],                    // avg_speed 3.353 m/s
  [16, U8, 150], [17, U8, 171],       // avg / max heart rate
  [18, U8, 86], [92, U8, 64],         // cadence 86 per leg + 0.5
  [22, U16, 40], [23, U16, 38],       // total ascent / descent
  [24, U8, 32],                       // total_training_effect 3.2
  [89, U16, 850],                     // avg_vertical_oscillation 85.0 mm
  [91, U16, 2450],                    // avg_stance_time 245.0 ms
  [132, U16, 750],                    // avg_vertical_ratio 7.50 %
  [133, U16, 4980],                   // avg_stance_time_balance 49.80 %
  [134, U16, 12000],                  // avg_step_length 1200.0 mm
];
var BIKE_SESSION = [[2, U32, 1800000000 - 3600 - FIT_EPOCH_S], [5, ENUM, 2], [8, U32, 1800000], [16, U8, 120]];

var T0 = 1800000000000;
var SUMMARY = {
  userId: 'g-111', summaryId: 'S-9001', activityId: 9001, activityName: 'Easy run',
  activityType: 'RUNNING', startTimeInSeconds: T0 / 1000, startTimeOffsetInSeconds: -21600,
  durationInSeconds: 2400, distanceInMeters: 8046.7, averageSpeedInMetersPerSecond: 3.353,
  averageHeartRateInBeatsPerMinute: 150, maxHeartRateInBeatsPerMinute: 171,
  averageRunCadenceInStepsPerMinute: 86, steps: 7000,
  totalElevationGainInMeters: 40, totalElevationLossInMeters: 38, deviceName: 'Forerunner 965',
};
var FILE_URL = 'https://files.example.test/activity-file?id=9001&token=tok-secret-9001';
var FILE_ITEM = {
  userId: 'g-111', summaryId: 'F-9001', fileType: 'FIT', callbackURL: FILE_URL,
  activityId: 9001, activityType: 'RUNNING', activityName: 'Easy run',
  deviceName: 'Forerunner 965', startTimeInSeconds: T0 / 1000,
};
function copy(o, extra) { return Object.assign({}, o, extra); }
var RUN = 'users/u-a/garminActivities/garmin_9001';

// The browser's own imports (CSV, FIT) write no source field.
function seedRunAt(uid, id, ts, durSec, source) {
  var d = { id: id, ts: ts, durSec: durSec };
  if (source) d.source = source;
  store.set('users/' + uid + '/garminActivities/' + id, d);
}
function linked() { reset(); seedUser('u-a'); seedLink('u-a', 'g-111'); }

function mkRes() {
  return { code: null, body: null, status: function (n) { this.code = n; return this; }, send: function (b) { this.body = b; return this; } };
}
// Garmin's endpoint form drops query strings, so the key is the last path
// segment: .../garminPush/<key>.
async function push(body, path, method, query) {
  var res = mkRes();
  await g.garminPush({ method: method || 'POST', path: path == null ? '/test-push-key' : path, query: query || {}, body: body }, res);
  return res;
}
function inbox() {
  var out = [];
  store.forEach(function (d, p) { if (p.indexOf('garminInbox/') === 0) out.push(d); });
  return out;
}
function inboxSnaps(only) {
  var snaps = [];
  store.forEach(function (d, p) { if (p.indexOf('garminInbox/') === 0 && (!only || d.kind === only)) snaps.push(new Snap(new DocRef(p), d)); });
  return snaps;
}
// Runs the worker on every queued item (or every item of one kind) at once, as
// the trigger would.
async function work(only) {
  await Promise.all(inboxSnaps(only).map(function (s) { return g.onGarminInbox({ data: s }); }));
}
// As work(), but returns how many items failed in a way the trigger retries.
async function workCountingRetries() {
  var out = await Promise.allSettled(inboxSnaps().map(function (s) { return g.onGarminInbox({ data: s }); }));
  return out.filter(function (r) { return r.status === 'rejected'; }).length;
}

// The file sections need the real FIT parser from functions/node_modules.
var hasFitParser = (function () {
  try { require.resolve('fit-file-parser', { paths: [__dirname] }); return true; } catch (e) { return false; }
})();
function fitSection(name, fn) {
  if (hasFitParser) section(name, fn);
  else section(name + ' -- SKIPPED: run npm install in functions/ to test the FIT parser', async function () {});
}

section('garminPush: a wrong or missing key gets a 404 and queues nothing', async function () {
  reset();
  eq('wrong key', (await push({ activities: [SUMMARY] }, '/guess')).code, 404);
  eq('no key', (await push({ activities: [SUMMARY] }, '/')).code, 404);
  eq('the key in the query instead of the path', (await push({ activities: [SUMMARY] }, '/', 'POST', { k: 'test-push-key' })).code, 404);
  eq('the key with something after it', (await push({ activities: [SUMMARY] }, '/test-push-key/x')).code, 404);
  eq('not a POST', (await push({ activities: [SUMMARY] }, null, 'GET')).code, 404);
  delete process.env.GARMIN_PUSH_KEY;
  try {
    eq('push key not configured', (await push({ activities: [SUMMARY] })).code, 404);
  } finally {
    process.env.GARMIN_PUSH_KEY = 'test-push-key';
  }
  eq('nothing queued', inbox().length, 0);
});

section('garminPush takes the key from the end of the path, with or without the function name before it', async function () {
  reset();
  eq('/<key>', (await push({ activities: [SUMMARY] }, '/test-push-key')).code, 200);
  eq('/<key>/', (await push({ activities: [SUMMARY] }, '/test-push-key/')).code, 200);
  eq('/garminPush/<key>', (await push({ activities: [SUMMARY] }, '/garminPush/test-push-key')).code, 200);
  eq('all three queued', inbox().length, 3);
});

section('garminPush queues runs, run files, deregistrations and permission changes only', async function () {
  reset();
  var res = await push({
    activities: [SUMMARY, copy(SUMMARY, { activityId: 9002, activityType: 'CYCLING' }), copy(SUMMARY, { userId: undefined }), null],
    activityFiles: [FILE_ITEM, copy(FILE_ITEM, { activityId: 9003, activityType: 'CYCLING' })],
    deregistrations: [{ userId: 'g-111' }],
    userPermissionsChange: [{ userId: 'g-111', permissions: ['ACTIVITY_EXPORT'] }],
    somethingElse: [{ userId: 'g-111' }],
  });
  eq('answers 200', [res.code, res.body], [200, 'OK']);
  var q = inbox();
  eq('queued kinds', q.map(function (x) { return x.kind; }).sort(), ['activities', 'activityFiles', 'deregistrations', 'userPermissionsChange']);
  eq('only the run summary and run file', q.filter(function (x) { return x.item.activityId; }).map(function (x) { return x.item.activityId; }), [9001, 9001]);
  eq('each stamped on arrival', q.every(function (x) { return x.receivedAt instanceof Timestamp; }), true);
  eq('nothing sent to Garmin', calls, []);

  reset();
  eq('a kind that is not a list -> 200', (await push({ activities: SUMMARY })).code, 200);
  eq('and nothing queued', inbox().length, 0);
});

section('garminPush answers an error when queueing fails, so Garmin can send it again', async function () {
  reset();
  var realBatch = db.batch, res;
  db.batch = function () { throw new Error('backend down'); };
  try { res = await push({ deregistrations: [{ userId: 'g-111' }] }); } finally { db.batch = realBatch; }
  eq('not 2xx', res.code, 503);
  eq('error logged', logged.some(function (l) { return /garminPush error/.test(l); }), true);

  // Garmin sends it again: it is queued then.
  res = await push({ deregistrations: [{ userId: 'g-111' }] });
  eq('sent again -> 200', res.code, 200);
  eq('sent again -> queued', inbox().map(function (x) { return x.kind; }), ['deregistrations']);
});

section('garminPush stores only what the worker reads, with an expiry', async function () {
  reset();
  await push({
    activities: [copy(SUMMARY, { manual: false, userId: 111 })],
    activityFiles: [copy(FILE_ITEM, { extra: 'made-up' })],
    deregistrations: [{ userId: 'g-111', extra: 'made-up' }],
    userPermissionsChange: [{ userId: 'g-111', summaryId: 'P-1', permissions: ['ACTIVITY_EXPORT'], changeTimeInSeconds: 1800000000, extra: 'made-up' }],
  });
  var by = {};
  inbox().forEach(function (x) { by[x.kind] = x; });
  eq('summary: unread fields dropped', ['startTimeOffsetInSeconds' in by.activities.item, 'manual' in by.activities.item], [false, false]);
  eq('summary: Garmin user id stored as text', by.activities.item.userId, '111');
  eq('file: unread fields dropped', 'extra' in by.activityFiles.item, false);
  eq('file: URL kept for the worker', by.activityFiles.item.callbackURL, FILE_URL);
  eq('deregistration: the user id only', by.deregistrations.item, { userId: 'g-111' });
  eq('permission change: what was granted and when', by.userPermissionsChange.item, { userId: 'g-111', permissions: ['ACTIVITY_EXPORT'], changeTimeInSeconds: 1800000000 });
  eq('each expires a day after arrival', inbox().every(function (x) {
    return x.expireAt instanceof Timestamp && Math.round((x.expireAt.toMillis() - Date.now()) / 3600e3) === 24;
  }), true);
});

section('the inbox trigger runs one item per instance and retries what it hands back', async function () {
  var o = triggerOpts['garminInbox/{id}'];
  eq('concurrency, instances, retry', [o.concurrency, o.maxInstances, o.retry], [1, 5, true]);
});

section('a run summary becomes a Garmin run in Running Dynamics', async function () {
  linked();
  await push({ activities: [SUMMARY] });
  await work();
  var d = doc(RUN);
  eq('one run', runIds('u-a'), ['garmin_9001']);
  eq('source', d.source, 'garmin');
  eq('start', d.ts, T0);
  eq('summary fields', [d.durSec, d.avgHr, d.steps, d.cadence, d.deviceName], [2400, 150, 7000, 172, 'Forerunner 965']);
  var want = lib.runDocFromSummary(SUMMARY);
  eq('nothing the run needs is lost at intake', Object.keys(want).filter(function (k) { return JSON.stringify(d[k]) !== JSON.stringify(want[k]); }), []);
  eq('sync stamp', d.syncedAt instanceof Timestamp, true);
  eq('inbox drained', inbox().length, 0);
  eq('no Garmin calls', calls, []);
});

section('items for a Garmin account linked to nobody are dropped', async function () {
  linked();
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activities: [copy(SUMMARY, { userId: 'g-999' })], activityFiles: [copy(FILE_ITEM, { userId: 'g-999' })] });
  await work();
  eq('no runs', runIds('u-a'), []);
  eq('no download', calls, []);
  eq('inbox drained', inbox().length, 0);
});

fitSection('the activity file adds running dynamics to the run', async function () {
  linked();
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activities: [SUMMARY] }); await work();
  await push({ activityFiles: [FILE_ITEM] }); await work();
  var d = doc(RUN);
  eq('downloaded once', calls, ['GET file']);
  eq('still one run', runIds('u-a'), ['garmin_9001']);
  eq('GCT ms', d.gct, 245);
  eq('VO mm -> cm', d.vo, 8.5);
  eq('step mm -> m', d.stride, 1.2);
  eq('vertical ratio', d.vratio, 7.5);
  eq('GCT balance', d.gctBalL, 49.8);
  eq('training effect', d.aerobicTE, 3.2);
  eq('cadence from the file', d.cadence, 173);
  eq("summary's steps and title kept", [d.steps, d.title], [7000, 'Easy run']);
  eq('inbox drained', inbox().length, 0);
});

// A summary whose shared values differ from the file's (the file's are exact).
var LATE_SUMMARY = copy(SUMMARY, { averageRunCadenceInStepsPerMinute: 170, durationInSeconds: 2500, averageHeartRateInBeatsPerMinute: 149 });

fitSection('a file that lands before its summary keeps its values; a nameless one keeps the title', async function () {
  linked();
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] }); await work();
  await push({ activities: [LATE_SUMMARY] }); await work();
  var d = doc(RUN);
  eq('dynamics kept', [d.gct, d.vo, d.stride], [245, 8.5, 1.2]);
  eq("file's cadence, duration and heart rate kept", [d.cadence, d.durSec, d.avgHr], [173, 2400, 150]);
  eq('steps added', d.steps, 7000);

  linked();
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [copy(FILE_ITEM, { activityName: undefined })] }); await work();
  await push({ activities: [copy(SUMMARY, { activityName: 'Lever session' })] }); await work();
  eq('an empty title is filled from the summary', [doc(RUN).title, doc(RUN).leverTitle], ['Lever session', true]);

  // The usual order: the summary first, then a file that carries no name.
  linked();
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activities: [copy(SUMMARY, { activityName: 'Lever session' })] }); await work();
  await push({ activityFiles: [copy(FILE_ITEM, { activityName: undefined })] }); await work();
  eq("a nameless file keeps the summary's title", [doc(RUN).title, doc(RUN).leverTitle], ['Lever session', true]);
  eq('and still adds its dynamics', doc(RUN).gct, 245);
});

fitSection('a summary and its file handled at the same moment both land', async function () {
  var orders = { 'summary queued first': ['activities', 'activityFiles'], 'file queued first': ['activityFiles', 'activities'] };
  for (var name in orders) {
    linked();
    garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
    for (var i = 0; i < 2; i++) {
      var body = {};
      body[orders[name][i]] = [orders[name][i] === 'activities' ? LATE_SUMMARY : FILE_ITEM];
      await push(body);
    }
    await work();
    var d = doc(RUN);
    eq(name + ': one run', runIds('u-a'), ['garmin_9001']);
    eq(name + ": file's dynamics", [d.gct, d.vo], [245, 8.5]);
    eq(name + ": summary's steps", d.steps, 7000);
    eq(name + ": file's cadence and duration", [d.cadence, d.durSec], [173, 2400]);
  }
});

fitSection('a multisport file uses its running session', async function () {
  linked();
  garmin.files[FILE_URL] = fitFile([BIKE_SESSION, RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] }); await work();
  var d = doc(RUN);
  eq('running session', [d.ts, d.durSec, d.gct], [T0, 2400, 245]);
});

section('a file that cannot be downloaded stores nothing and keeps its URL out of the logs', async function () {
  linked();
  garmin.files[FILE_URL] = null; // not available
  await push({ activityFiles: [FILE_ITEM] }); await work();
  eq('one try', calls, ['GET file']);
  eq('no run', runIds('u-a'), []);
  eq('status logged', logged.some(function (l) { return /404/.test(l) && /u-a/.test(l); }), true);
  eq('URL and its token never logged', logged.join('\n').indexOf('files.example.test') < 0 && logged.join('\n').indexOf('tok-secret') < 0, true);
  eq('inbox drained', inbox().length, 0);
});

fitSection('a file Garmin is too busy to send is kept and lands on retry', async function () {
  linked();
  garmin.files[FILE_URL] = 429;
  await push({ activityFiles: [FILE_ITEM] });
  eq('handed back for a retry', await workCountingRetries(), 1);
  eq('item kept', inbox().length, 1);
  eq('no run yet', runIds('u-a'), []);
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await work(); // the trigger's retry
  eq('run lands with its dynamics', doc(RUN) && doc(RUN).gct, 245);
  eq('two tries', calls, ['GET file', 'GET file']);
  eq('inbox drained', inbox().length, 0);

  linked();
  garmin.files[FILE_URL] = 503;
  await push({ activityFiles: [FILE_ITEM] });
  eq('a failing file server is retried too', await workCountingRetries(), 1);
  eq('URL never logged', logged.join('\n').indexOf('tok-secret') < 0, true);
});

section('a file URL never reaches the logs, even when the request itself fails', async function () {
  linked();
  // The fake fetch throws on a URL it does not know, naming the URL.
  await push({ activityFiles: [copy(FILE_ITEM, { callbackURL: 'https://files.example.test/activity-file?id=9004&token=tok-secret-9004' })] });
  eq('an unreachable file server is retried', await workCountingRetries(), 1);
  eq('error name logged with the uid', logged.some(function (l) { return /download failed for uid u-a: Error/.test(l); }), true);
  eq('URL and token never logged', logged.join('\n').indexOf('tok-secret') < 0 && logged.join('\n').indexOf('files.example.test') < 0, true);

  linked();
  await push({ activityFiles: [copy(FILE_ITEM, { callbackURL: 'https://exa mple.test/activity-file?token=tok-secret-bad' })] });
  eq('an unusable URL is dropped, not retried', await workCountingRetries(), 0);
  eq('never fetched', calls, []);
  eq('rejection logged without the URL', [logged.some(function (l) { return /URL rejected for uid u-a/.test(l); }), logged.join('\n').indexOf('tok-secret') < 0], [true, true]);
  eq('inbox drained', inbox().length, 0);
});

var PRIV = 'users/u-a/private/garmin';
function lapseToken(msLeft) { store.set(PRIV, Object.assign({}, doc(PRIV), { expiresAt: Date.now() + msLeft })); }
// Runs fn while Garmin's token endpoint is being asked, before it answers.
function duringRenewal(fn) {
  var realFetch = global.fetch;
  global.fetch = async function (url, opts) {
    if (/oauth\/token$/.test(url)) { var r = await realFetch(url, opts); fn(); return r; }
    return realFetch(url, opts);
  };
  return function restore() { global.fetch = realFetch; };
}

fitSection("a file download carries the link's access token, renewed and stored when it has lapsed", async function () {
  linked();
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] }); await work();
  eq('a good stored token is sent as it is', garmin.fileAuth, ['Bearer stored-u-a']);
  eq('no renewal', calls, ['GET file']);
  eq('run lands', doc(RUN) && doc(RUN).gct, 245);

  var lapses = { 'a day-old token (expired)': -3600e3, 'a token about to expire': 5 * 60e3 };
  for (var name in lapses) {
    linked();
    lapseToken(lapses[name]);
    garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
    await push({ activityFiles: [FILE_ITEM] }); await work();
    var acc = 'acc-' + tokenSeq;
    eq(name + ': renewed, then downloaded', calls, ['POST token', 'GET file']);
    eq(name + ': the renewed token is sent', garmin.fileAuth, ['Bearer ' + acc]);
    eq(name + ': and stored', [doc(PRIV).accessToken, doc(PRIV).refreshToken, doc(PRIV).expiresAt > Date.now()], [acc, 'ref-' + tokenSeq, true]);
    eq(name + ': run lands', doc(RUN) && doc(RUN).gct, 245);
    eq(name + ': no token in the logs', logged.join('\n').indexOf(acc) < 0 && logged.join('\n').indexOf('stored-ref') < 0, true);
  }
});

section('a file is never downloaded without a token: a refused renewal drops it, a failing one retries', async function () {
  linked();
  lapseToken(-3600e3);
  garmin.tokenStatus = 400; garmin.tokenError = 'invalid_grant';
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] });
  eq('refused: dropped, not retried', await workCountingRetries(), 0);
  eq('refused: no download', calls, ['POST token']);
  eq('refused: no run, inbox drained', [runIds('u-a'), inbox().length], [[], 0]);
  eq('refused: stored tokens untouched', doc(PRIV).accessToken, 'stored-u-a');

  linked();
  lapseToken(-3600e3);
  garmin.tokenStatus = 503;
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] });
  eq('failing: handed back for a retry', await workCountingRetries(), 1);
  eq('failing: no download, item kept', [calls, inbox().length], [['POST token'], 1]);

  linked();
  store.set(PRIV, Object.assign({}, doc(PRIV), { expiresAt: Date.now() - 1, refreshExpiresAt: Date.now() - 1 }));
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] });
  eq('lapsed refresh token: dropped, not retried', await workCountingRetries(), 0);
  eq('lapsed refresh token: nothing asked of Garmin', calls, []);
  eq('lapsed refresh token: logged with the uid', logged.some(function (l) { return /no usable token for uid u-a/.test(l); }), true);
});

section('a disconnect during the renewal stores no tokens, writes no run and tells Garmin', async function () {
  linked();
  lapseToken(-3600e3);
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] });
  var restore = duringRenewal(function () { store.delete(PRIV); store.delete('garminUsers/g-111'); });
  try { await work(); } finally { restore(); }
  eq('no tokens stored', doc(PRIV), undefined);
  eq('no download, Garmin told with the new token', calls, ['POST token', 'DELETE registration Bearer acc-' + tokenSeq]);
  eq('no run, inbox drained', [runIds('u-a'), inbox().length], [[], 0]);
});

fitSection('two renewals at once: the one that loses uses the token the other stored', async function () {
  var other = { accessToken: 'other-acc', refreshToken: 'other-ref', expiresAt: Date.now() + 3600e3 };
  // Garmin answers this renewal, but the other one is stored first.
  linked();
  lapseToken(-3600e3);
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] });
  var restore = duringRenewal(function () { store.set(PRIV, Object.assign({}, doc(PRIV), other)); });
  try { await work(); } finally { restore(); }
  eq('answered: the stored token is sent', garmin.fileAuth, ['Bearer other-acc']);
  eq('answered: the stored tokens are kept', [doc(PRIV).accessToken, doc(PRIV).refreshToken], ['other-acc', 'other-ref']);
  eq('answered: run lands', doc(RUN) && doc(RUN).gct, 245);

  // Garmin refuses this renewal because the other one used the refresh token.
  linked();
  lapseToken(-3600e3);
  garmin.tokenStatus = 400; garmin.tokenError = 'invalid_grant';
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] });
  restore = duringRenewal(function () { store.set(PRIV, Object.assign({}, doc(PRIV), other)); });
  try { await work(); } finally { restore(); }
  eq('refused: the stored token is sent', garmin.fileAuth, ['Bearer other-acc']);
  eq('refused: run lands', doc(RUN) && doc(RUN).gct, 245);
});

section("a refused download logs a masked start of Garmin's reply", async function () {
  linked();
  garmin.files[FILE_URL] = {
    status: 400,
    body: '{"errorMessage":"Bad request for ' + FILE_URL + ' with access_token=tok-secret-x","id":"abcdefghijklmnopqrstuvwxyz0123456789","detail":"' + 'too long '.repeat(40) + '"}',
  };
  await push({ activityFiles: [FILE_ITEM] });
  eq('dropped, not retried', await workCountingRetries(), 0);
  var line = logged.filter(function (l) { return /garmin file HTTP 400 for uid u-a/.test(l); })[0] || '';
  eq("the reply's message is logged", /errorMessage.*Bad request/.test(line), true);
  eq('no URL, token or opaque id in it', [line.indexOf('files.example.test'), line.indexOf('tok-secret'), line.indexOf('abcdefghijklmnopqrstuvwxyz')], [-1, -1, -1]);
  eq('at most 200 characters of it', line.length <= 'garmin file HTTP 400 for uid u-a: '.length + 200, true);
});

section('only FIT files with a URL are downloaded', async function () {
  linked();
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [copy(FILE_ITEM, { fileType: 'TCX' }), copy(FILE_ITEM, { callbackURL: undefined })] });
  await work();
  eq('no download', calls, []);
  eq('no run', runIds('u-a'), []);
});

section("the athlete's own upload wins; an overlapping Strava run is replaced", async function () {
  linked();
  seedRunAt('u-a', '20270115080030_running', T0 + 30e3, 2390);
  await push({ activities: [SUMMARY] }); await work();
  eq('own upload covers it -> skipped', runIds('u-a'), ['20270115080030_running']);

  linked();
  seedRunAt('u-a', 'strava_1', T0 + 20e3, 2390, 'strava');
  seedRunAt('u-a', 'strava_2', T0 + 6 * 3600e3, 1800, 'strava');
  seedRunAt('u-a', 'own_later', T0 + 8 * 3600e3, 1800);
  await push({ activities: [SUMMARY] }); await work();
  eq('overlapping Strava run replaced, the rest kept', runIds('u-a'), ['garmin_9001', 'own_later', 'strava_2']);
});

// A Strava sync that read the athlete's runs before the Garmin run existed can
// write its copy afterwards.
section('a Strava copy written after the Garmin run is replaced when the summary comes again', async function () {
  linked();
  await push({ activities: [SUMMARY] }); await work();
  seedRunAt('u-a', 'strava_race', T0 + 15e3, 2395, 'strava');
  await push({ activities: [SUMMARY] }); await work();
  eq('Strava copy gone', runIds('u-a'), ['garmin_9001']);
});

fitSection('a Strava copy written after the Garmin run is replaced when its file lands', async function () {
  linked();
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activities: [SUMMARY] }); await work();
  seedRunAt('u-a', 'strava_race', T0 + 15e3, 2395, 'strava');
  seedRunAt('u-a', 'strava_other_day', T0 + 3 * 86400e3, 1800, 'strava');
  await push({ activityFiles: [FILE_ITEM] }); await work();
  eq('overlapping Strava copy gone, the rest kept', runIds('u-a'), ['garmin_9001', 'strava_other_day']);
});

section('sharing turned off in Garmin Connect pauses new runs; turned on, they resume', async function () {
  linked();
  seedRunAt('u-a', 'garmin_1', T0 - 86400e3, 1800, 'garmin');
  await push({ userPermissionsChange: [{ userId: 'g-111', permissions: [] }] }); await work();
  eq('paused', doc('users/u-a').garminSharing, false);
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activities: [SUMMARY], activityFiles: [FILE_ITEM] }); await work();
  eq('nothing new while paused', runIds('u-a'), ['garmin_1']);
  eq('no download while paused', calls, []);
  eq('link and earlier runs kept', [doc('users/u-a').garminConnected, !!doc('users/u-a/private/garmin'), doc('garminUsers/g-111').uid], [true, true, 'u-a']);

  await push({ userPermissionsChange: [{ userId: 'g-111', permissions: ['ACTIVITY_EXPORT'] }] }); await work();
  eq('resumed', doc('users/u-a').garminSharing, true);
  await push({ activities: [SUMMARY] }); await work();
  eq('runs land again', runIds('u-a'), ['garmin_1', 'garmin_9001']);
});

// A permission change queued at receivedAt, as garminPush stores it, with the
// change time Garmin sent (in seconds) when changeSec is given.
function queuePermissionChange(id, permissions, receivedAtMs, gid, changeSec) {
  var item = { userId: gid || 'g-111', permissions: permissions };
  if (changeSec !== undefined) item.changeTimeInSeconds = changeSec;
  store.set('garminInbox/' + id, { kind: 'userPermissionsChange', item: item, receivedAt: Timestamp.fromMillis(receivedAtMs) });
}
function handle(id) { return g.onGarminInbox({ data: new Snap(new DocRef('garminInbox/' + id), doc('garminInbox/' + id)) }); }

section('sharing changes handled out of order leave the latest one in place', async function () {
  var now = Date.now();
  linked();
  queuePermissionChange('p-off', [], now - 2000);
  queuePermissionChange('p-on', ['ACTIVITY_EXPORT'], now - 1000);
  await handle('p-on'); await handle('p-off');
  eq('turned off then on, handled on-first: sharing on', doc('users/u-a').garminSharing, true);
  eq('inbox drained', inbox().length, 0);
  await push({ activities: [SUMMARY] }); await work();
  eq('runs keep landing', runIds('u-a'), ['garmin_9001']);

  linked();
  queuePermissionChange('p-on', ['ACTIVITY_EXPORT'], now - 2000);
  queuePermissionChange('p-off', [], now - 1000);
  await handle('p-off'); await handle('p-on');
  eq('turned on then off, handled off-first: sharing paused', doc('users/u-a').garminSharing, false);

  // A change that reached us before the link was made is older than the
  // link's own check of what was granted.
  reset();
  seedUser('u-a');
  queuePermissionChange('p-before', [], Date.now() - 60e3);
  var r = await startAndApprove('u-a');
  eq('connected', await finish('u-a', r.state, r.key), { result: 'connected' });
  await handle('p-before');
  eq('an older change does not pause a new link', doc('users/u-a').garminSharing, true);
});

section('sharing changes are ordered by when they were made, not when they reached us', async function () {
  var nowSec = Math.floor(Date.now() / 1000);
  var OFF = { userId: 'g-111', permissions: [], changeTimeInSeconds: nowSec - 120 };
  var ON = { userId: 'g-111', permissions: ['ACTIVITY_EXPORT'], changeTimeInSeconds: nowSec - 60 };

  // Turned off, then on a minute later. The "off" push could not be queued, so
  // it comes again after the "on" has been handled.
  linked();
  var realBatch = db.batch, res;
  db.batch = function () { throw new Error('backend down'); };
  try { res = await push({ userPermissionsChange: [OFF] }); } finally { db.batch = realBatch; }
  eq('the off push is not queued', [res.code, inbox().length], [503, 0]);
  await push({ userPermissionsChange: [ON] }); await work();
  eq('turned back on', doc('users/u-a').garminSharing, true);
  await push({ userPermissionsChange: [OFF] }); await work();
  eq('the older off, sent again, leaves sharing on', doc('users/u-a').garminSharing, true);
  await push({ activities: [SUMMARY] }); await work();
  eq('runs keep landing', runIds('u-a'), ['garmin_9001']);

  // The newer change still wins when it comes last.
  linked();
  await push({ userPermissionsChange: [ON] }); await work();
  await push({ userPermissionsChange: [copy(OFF, { changeTimeInSeconds: nowSec - 30 })] }); await work();
  eq('a newer off pauses sharing', doc('users/u-a').garminSharing, false);

  // Against the link's own check of what was granted: a change made before the
  // link is older even if it reaches us afterwards; one made after it applies.
  reset();
  seedUser('u-a');
  var r = await startAndApprove('u-a');
  eq('connected', await finish('u-a', r.state, r.key), { result: 'connected' });
  queuePermissionChange('p-made-before', [], Date.now() + 60e3, 'g-111', nowSec - 60);
  await handle('p-made-before');
  eq('made before the link, received after: a new link is not paused', doc('users/u-a').garminSharing, true);
  queuePermissionChange('p-made-after', [], Date.now(), 'g-111', Math.ceil(Date.now() / 1000) + 5);
  await handle('p-made-after');
  eq('made after the link: sharing paused', doc('users/u-a').garminSharing, false);
});

section('a deregistration from Garmin deletes everything Garmin sent', async function () {
  linked();
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1'); seedRun('u-a', 'strava_1', 'strava');
  await push({ deregistrations: [{ userId: 'g-111' }] }); await work();
  eq('Garmin runs gone, the rest kept', runIds('u-a'), ['own_1', 'strava_1']);
  eq('tokens and mapping gone', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111')], [undefined, undefined]);
  eq('shown as disconnected', doc('users/u-a').garminConnected, false);
  eq('Garmin not called back', calls, []);
  await push({ activities: [SUMMARY] }); await work();
  eq('a late summary is dropped', runIds('u-a'), ['own_1', 'strava_1']);

  linked();
  seedRunNotes('u-a');
  await push({ deregistrations: [{ userId: 'g-111' }] }); await work();
  eq('Lever marks and exclusions on Garmin runs gone, own kept', runNoteIds('u-a'), OWN_NOTE_IDS);
});

section('a summary handled together with a deregistration leaves no Garmin run', async function () {
  var orders = { 'summary first': ['activities', 'deregistrations'], 'deregistration first': ['deregistrations', 'activities'] };
  for (var name in orders) {
    linked();
    var body = {};
    orders[name].forEach(function (k) { body[k] = [k === 'activities' ? SUMMARY : { userId: 'g-111' }]; });
    await push(body);
    await work();
    eq(name + ': no Garmin run', runIds('u-a'), []);
    eq(name + ': link ended', [doc('users/u-a').garminConnected, doc('garminUsers/g-111'), doc('users/u-a/private/garmin')], [false, undefined, undefined]);
  }
});

fitSection('a run whose file is still downloading when a deregistration lands is not stored', async function () {
  linked();
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  await push({ activityFiles: [FILE_ITEM] });
  await push({ deregistrations: [{ userId: 'g-111' }] });
  await work();
  eq('handled together: no Garmin run', runIds('u-a'), []);

  linked();
  seedRun('u-a', 'garmin_1', 'garmin');
  garmin.files[FILE_URL] = fitFile([RUN_SESSION]);
  var realFetch = global.fetch;
  global.fetch = async function (url, opts) {
    var r = await realFetch(url, opts);
    if (url === FILE_URL) await new Promise(function (res) { setTimeout(res, 50); });
    return r;
  };
  try {
    await push({ activityFiles: [FILE_ITEM] });
    var downloading = work();
    await new Promise(function (res) { setTimeout(res, 5); });
    await push({ deregistrations: [{ userId: 'g-111' }] });
    await work('deregistrations');
    await downloading;
  } finally {
    global.fetch = realFetch;
  }
  eq('the download had started', calls, ['GET file']);
  eq('slow file: no Garmin run left', runIds('u-a'), []);
  eq('link ended', [doc('users/u-a').garminConnected, doc('garminUsers/g-111')], [false, undefined]);
});

section('a deregistration that fails part-way is kept and finishes when retried', async function () {
  linked();
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'garmin_2', 'garmin'); seedRun('u-a', 'own_1');
  await push({ deregistrations: [{ userId: 'g-111' }] });
  var realBatch = db.batch, failed = false, retries;
  db.batch = function () {
    var b = realBatch();
    if (!failed) { failed = true; b.commit = async function () { throw new Error('DEADLINE_EXCEEDED'); }; }
    return b;
  };
  try { retries = await workCountingRetries(); } finally { db.batch = realBatch; }
  eq('handed back for a retry', retries, 1);
  eq('item kept', inbox().map(function (x) { return x.kind; }), ['deregistrations']);
  eq('the account can still be found', doc('garminUsers/g-111').uid, 'u-a');
  await work(); // the trigger's retry
  eq('Garmin runs gone, own kept', runIds('u-a'), ['own_1']);
  eq('tokens and mapping gone', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111')], [undefined, undefined]);
  eq('shown as disconnected', doc('users/u-a').garminConnected, false);
  eq('inbox drained', inbox().length, 0);
});

section('a deregistration removes queued runs and files for that Garmin account only', async function () {
  linked();
  // Items whose worker never finished (it crashed or timed out).
  store.set('garminInbox/stuck-file', { kind: 'activityFiles', item: { userId: 'g-111', callbackURL: FILE_URL } });
  store.set('garminInbox/stuck-run', { kind: 'activities', item: { userId: 'g-111', activityId: 9001 } });
  store.set('garminInbox/other', { kind: 'activities', item: { userId: 'g-222', activityId: 9002 } });
  await push({ deregistrations: [{ userId: 'g-111' }] });
  await work('deregistrations');
  eq('stuck items gone, the other account\'s kept', ['stuck-file', 'stuck-run', 'other'].map(function (id) { return store.has('garminInbox/' + id); }), [false, false, true]);
});

section('a mapping the account no longer holds writes no runs and is freed by its deregistration', async function () {
  linked(); // u-a holds g-111
  store.set('garminUsers/g-old', { uid: 'u-a' }); // left over from an earlier link
  seedRunAt('u-a', 'garmin_1', T0 - 86400e3, 1800, 'garmin');
  await push({ activities: [copy(SUMMARY, { userId: 'g-old' })] }); await work();
  eq('no run from the old account', runIds('u-a'), ['garmin_1']);
  await push({ deregistrations: [{ userId: 'g-old' }] }); await work();
  eq('old mapping freed', doc('garminUsers/g-old'), undefined);
  eq('current link and its runs kept', [doc('users/u-a/private/garmin').garminUserId, doc('garminUsers/g-111').uid, doc('users/u-a').garminConnected, runIds('u-a')], ['g-111', 'u-a', true, ['garmin_1']]);

  reset();
  store.set('garminUsers/g-111', { uid: 'u-gone' }); // the account was deleted
  await push({ deregistrations: [{ userId: 'g-111' }] });
  eq('a deleted account needs no retry', await workCountingRetries(), 0);
  eq('mapping freed', doc('garminUsers/g-111'), undefined);
  eq('no account doc made', doc('users/u-gone'), undefined);
});

section("a permission change for a left-over mapping leaves the current link's sharing alone", async function () {
  linked(); // u-a holds g-111
  store.set('garminUsers/g-old', { uid: 'u-a' }); // left over from an earlier link
  await push({ userPermissionsChange: [{ userId: 'g-old', permissions: [] }] }); await work();
  eq('current link still sharing', doc('users/u-a').garminSharing, true);
  eq('old mapping freed', doc('garminUsers/g-old'), undefined);
  eq('current mapping kept', doc('garminUsers/g-111').uid, 'u-a');
  await push({ activities: [SUMMARY] }); await work();
  eq('runs from the current link land', runIds('u-a'), ['garmin_9001']);

  reset();
  store.set('garminUsers/g-111', { uid: 'u-gone' }); // the account was deleted
  await push({ userPermissionsChange: [{ userId: 'g-111', permissions: [] }] }); await work();
  eq('an ended link: nothing written', doc('users/u-gone'), undefined);
  eq('inbox drained', inbox().length, 0);
});

section('a switch whose purge fails part-way is finished by the next try', async function () {
  reset();
  seedUser('u-a'); seedLink('u-a', 'g-old'); seedRun('u-a', 'garmin_old', 'garmin'); seedRun('u-a', 'own_1');
  garmin.userId = 'g-new';
  var r = await startAndApprove('u-a');
  var realBatch = db.batch, failed = false, res;
  db.batch = function () {
    var b = realBatch();
    if (!failed) { failed = true; b.commit = async function () { throw new Error('DEADLINE_EXCEEDED'); }; }
    return b;
  };
  try { res = await finish('u-a', r.state, r.key); } finally { db.batch = realBatch; }
  eq('first try fails', res, { result: 'error', reason: 'exchange' });
  eq('tokens gone, old mapping left', [doc('users/u-a/private/garmin'), doc('garminUsers/g-old').uid], [undefined, 'u-a']);
  await push({ userPermissionsChange: [{ userId: 'g-old', permissions: [] }] }); await work();
  eq('a permission change for the old account changes nothing', doc('users/u-a').garminSharing, true);

  r = await startAndApprove('u-a');
  eq('next try connects', await finish('u-a', r.state, r.key), { result: 'connected' });
  eq('old runs gone, own kept', runIds('u-a'), ['own_1']);
  eq('old mapping freed', doc('garminUsers/g-old'), undefined);
  eq('new link', [doc('users/u-a/private/garmin').garminUserId, doc('garminUsers/g-new').uid, doc('users/u-a').garminConnected, doc('users/u-a').garminSharing], ['g-new', 'u-a', true, true]);
  await push({ userPermissionsChange: [{ userId: 'g-old', permissions: [] }] });
  await push({ activities: [copy(SUMMARY, { userId: 'g-new' })] }); await work();
  eq('runs from the new account land', runIds('u-a'), ['garmin_9001', 'own_1']);
});

function ticks(n) {
  var p = Promise.resolve();
  for (var i = 0; i < n; i++) p = p.then(function () { return later(); });
  return p;
}

section('a deregistration for the old account during a switch leaves the new link whole', async function () {
  // The deregistration starts n event-loop turns after the switch deletes the
  // old tokens, so it lands at each step of the switch in turn.
  for (var n = 0; n <= 12; n++) {
    reset();
    seedUser('u-a'); seedLink('u-a', 'g-old'); seedRun('u-a', 'garmin_old', 'garmin'); seedRun('u-a', 'own_1');
    garmin.userId = 'g-new';
    var r = await startAndApprove('u-a');
    await push({ deregistrations: [{ userId: 'g-old' }] });
    var dereg = inboxSnaps('deregistrations')[0];
    var realDelete = DocRef.prototype._delete, started = null, res;
    DocRef.prototype._delete = function () {
      realDelete.call(this);
      if (this.path === 'users/u-a/private/garmin' && !started) {
        started = ticks(n).then(function () { return g.onGarminInbox({ data: dereg }); });
      }
    };
    try {
      res = await finish('u-a', r.state, r.key);
      await started;
    } finally {
      DocRef.prototype._delete = realDelete;
    }
    var p = doc('users/u-a/private/garmin'), u = doc('users/u-a');
    eq('n=' + n + ': connected', res, { result: 'connected' });
    eq('n=' + n + ': new tokens kept', p && p.garminUserId, 'g-new');
    eq('n=' + n + ': mappings', [doc('garminUsers/g-new') && doc('garminUsers/g-new').uid, doc('garminUsers/g-old')], ['u-a', undefined]);
    eq('n=' + n + ': shown as connected and sharing', [u.garminConnected, u.garminSharing], [true, true]);
    eq('n=' + n + ': old runs gone, own kept', runIds('u-a'), ['own_1']);
  }
});

section('an item that fails is still removed from the inbox', async function () {
  linked();
  var realTx = db.runTransaction;
  db.runTransaction = function () { return Promise.reject(new Error('ABORTED')); };
  try { await push({ activities: [SUMMARY] }); await work(); } finally { db.runTransaction = realTx; }
  eq('inbox drained', inbox().length, 0);
  eq('error logged', logged.some(function (l) { return /onGarminInbox activities error/.test(l); }), true);
  eq('no run', runIds('u-a'), []);
});

// ── Disconnect and token upkeep ──────────────────────────────────

function disconnect(uid, data) { return g.disconnectGarmin({ auth: uid ? { uid: uid } : null, data: data || {} }); }
function tokensNeverLogged() {
  var all = logged.join('\n');
  return ['acc-', 'ref-', 'stored-'].every(function (t) { return all.indexOf(t) < 0; });
}

section('disconnectGarmin tells Garmin and deletes every run Garmin sent', async function () {
  reset();
  var threw = null;
  try { await disconnect(null); } catch (e) { threw = e.code; }
  eq('signed out is refused', threw, 'unauthenticated');
  eq('no calls', calls, []);

  linked();
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'garmin_2', 'garmin'); seedRun('u-a', 'own_1'); seedRun('u-a', 'strava_1', 'strava');
  store.set('garminInbox/stuck-run', { kind: 'activities', item: { userId: 'g-111', activityId: 9001 } });
  var res = await disconnect('u-a');
  eq('returns how many runs went', res, { deleted: 2 });
  eq('Garmin told with the stored token', calls, ['DELETE registration Bearer stored-u-a']);
  eq('Garmin runs gone, the rest kept', runIds('u-a'), ['own_1', 'strava_1']);
  eq('tokens and mapping gone', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111')], [undefined, undefined]);
  eq('queued runs gone', store.has('garminInbox/stuck-run'), false);
  var u = doc('users/u-a');
  eq('shown as disconnected', [u.garminConnected, 'garminSharing' in u, 'garminConnectedAt' in u], [false, false, false]);
  eq('disconnect time stamped', u.garminDisconnectedAt instanceof Timestamp, true);
  eq('no empty note lists added', ['runLeverMarks' in u, 'runExcluded' in u], [false, false]);
  eq('count and uid logged', logged.some(function (l) { return /disconnectGarmin: purged 2 runs for uid u-a/.test(l); }), true);
  eq('no token logged', tokensNeverLogged(), true);
  await push({ activities: [SUMMARY] }); await work();
  eq('a late summary is dropped', runIds('u-a'), ['own_1', 'strava_1']);
});

section('disconnectGarmin removes Lever marks and exclusions made on Garmin runs', async function () {
  linked();
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'garmin_2', 'garmin'); seedRun('u-a', 'own_1');
  seedRunNotes('u-a');
  await disconnect('u-a');
  eq('own marks and exclusions kept, none naming a Garmin run', runNoteIds('u-a'), OWN_NOTE_IDS);
  var u = JSON.stringify(doc('users/u-a'));
  eq('no Garmin run id, start or distance left on the user doc', [u.indexOf('garmin_'), u.indexOf('5.01'), u.indexOf('1700000600000')], [-1, -1, -1]);
  eq('own mark kept whole', doc('users/u-a').runLeverMarks[0], { id: '20231114221320_treadmillrunning', lever: false, ts: 1700000000000, mi: 3.1 });

  // A link made while the purge ran keeps its flags, but the runs went, so
  // their notes go too.
  linked();
  seedRun('u-a', 'garmin_1', 'garmin');
  seedRunNotes('u-a');
  var realBatch = db.batch;
  db.batch = function () {
    var b = realBatch(), commit = b.commit;
    b.commit = function () { store.set('users/u-a/private/garmin', { garminUserId: 'g-222', accessToken: 'stored-new' }); return commit(); };
    return b;
  };
  try { await disconnect('u-a'); } finally { db.batch = realBatch; }
  eq('new link: still shown as connected', doc('users/u-a').garminConnected, true);
  eq('new link: notes on the deleted runs gone', runNoteIds('u-a'), OWN_NOTE_IDS);
});

// Another tab finishes a link for uid to gid while a disconnect runs: its token
// doc, mapping and a queued run land when the disconnect's batch number `at`
// commits (1: its runs are deleted; 2: queued items of the old link are).
function landLinkDuringBatch(uid, gid, at) {
  var realBatch = db.batch, n = 0;
  db.batch = function () {
    var b = realBatch(), commit = b.commit;
    b.commit = function () {
      if (++n === at) {
        store.set('users/' + uid + '/private/garmin', {
          accessToken: 'stored-new', refreshToken: 'stored-ref-new', garminUserId: gid,
          expiresAt: Date.now() + 3600e3, refreshExpiresAt: Date.now() + 5 * 86400e3,
        });
        store.set('garminUsers/' + gid, { uid: uid });
        Object.assign(store.get('users/' + uid), { garminConnected: true, garminSharing: true });
        store.set('garminInbox/new-run', { kind: 'activities', item: { userId: gid, activityId: 9002 } });
      }
      return commit();
    };
    return b;
  };
  return function restore() { db.batch = realBatch; };
}

section('a link finished while a disconnect runs keeps its mapping and is renewed', async function () {
  var cases = [
    ['another Garmin account, landing as the runs go', 'g-222', 1],
    ['the same Garmin account, landing as the queue is cleared', 'g-111', 2],
  ];
  for (var i = 0; i < cases.length; i++) {
    var name = cases[i][0], gid = cases[i][1];
    linked();
    seedRun('u-a', 'garmin_1', 'garmin');
    store.set('garminInbox/stuck-run', { kind: 'activities', item: { userId: 'g-111', activityId: 9001 } });
    var restore = landLinkDuringBatch('u-a', gid, cases[i][2]), res;
    try { res = await disconnect('u-a'); } finally { restore(); }
    eq(name + ': old runs deleted', [res, runIds('u-a')], [{ deleted: 1 }, []]);
    eq(name + ': new link whole', [doc('users/u-a/private/garmin').garminUserId, doc('garminUsers/' + gid) && doc('garminUsers/' + gid).uid, doc('users/u-a').garminConnected], [gid, 'u-a', true]);
    eq(name + ': its queued run kept', store.has('garminInbox/new-run'), true);
    if (gid !== 'g-111') eq(name + ': old mapping freed', doc('garminUsers/g-111'), undefined);
    calls = [];
    await g.refreshGarminTokens({});
    eq(name + ': renewed by the daily job', [calls, doc('users/u-a/private/garmin').refreshToken], [['POST token'], 'ref-' + tokenSeq]);
  }
});

// Runs fn the first time a request whose URL matches re reaches Garmin, before
// that request is answered.
function onGarminRequest(re, fn) {
  var realFetch = global.fetch, fired = false;
  global.fetch = async function (url, opts) {
    if (!fired && re.test(url)) { fired = true; await fn(); }
    return realFetch(url, opts);
  };
  return function restore() { global.fetch = realFetch; };
}

section('a link finished in another tab while disconnect is telling Garmin stays whole', async function () {
  var cases = [
    ['another Garmin account, during the deregistration', 'g-222', /\/user\/registration$/],
    ['the same Garmin account, during the deregistration', 'g-111', /\/user\/registration$/],
    ['another Garmin account, during the renewal', 'g-222', /oauth\/token$/],
  ];
  for (var i = 0; i < cases.length; i++) {
    var name = cases[i][0], gid = cases[i][1];
    linked();
    seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
    store.set('garminInbox/stuck-run', { kind: 'activities', item: { userId: 'g-111', activityId: 9001 } });
    if (/renewal/.test(name)) doc('users/u-a/private/garmin').expiresAt = Date.now() - 1;
    garmin.userId = gid;
    var r = await startAndApprove('u-a'), linkRes = null, linkedWith = null, res;
    var restore = onGarminRequest(cases[i][2], async function () {
      linkRes = await finish('u-a', r.state, r.key);
      linkedWith = 'acc-' + tokenSeq;
    });
    try { res = await disconnect('u-a'); } finally { restore(); }
    var told = /renewal/.test(name) ? 'acc-' + tokenSeq : 'stored-u-a';
    var p = doc('users/u-a/private/garmin') || {}, u = doc('users/u-a'), m = doc('garminUsers/' + gid) || {};
    eq(name + ': the other tab was told it is linked', linkRes, { result: 'connected' });
    eq(name + ': the old link told Garmin, the new one not', deletes(), ['DELETE registration Bearer ' + told]);
    // Linking another account counts as a switch, so that tab may delete the old runs first.
    eq(name + ': old runs deleted, own kept', [typeof res.deleted, runIds('u-a')], ['number', ['own_1']]);
    eq(name + ': new link whole', [p.garminUserId, p.accessToken, m.uid, u.garminConnected, u.garminSharing], [gid, linkedWith, 'u-a', true, true]);
    if (gid !== 'g-111') eq(name + ': old mapping and its queued run gone', [doc('garminUsers/g-111'), store.has('garminInbox/stuck-run')], [undefined, false]);
    eq(name + ': no token logged', tokensNeverLogged(), true);
  }
});

section('a switch that another tab beats to a link is undone with Garmin, and that link stays', async function () {
  reset();
  seedUser('u-a'); seedLink('u-a', 'g-old'); seedRun('u-a', 'garmin_old', 'garmin'); seedRun('u-a', 'own_1');
  garmin.userId = 'g-new';
  var a = await startAndApprove('u-a'), b = await startAndApprove('u-a'), resB = null;
  var first = tokenSeq + 1, second = tokenSeq + 2;
  // Tab A is switching to g-new; tab B links g-333 while A tells Garmin the old link ended.
  var restore = onGarminRequest(/\/user\/registration$/, async function () {
    garmin.userId = 'g-333';
    resB = await finish('u-a', b.state, b.key);
  });
  var resA;
  try { resA = await finish('u-a', a.state, a.key); } finally { restore(); }
  var p = doc('users/u-a/private/garmin') || {}, u = doc('users/u-a');
  eq('tab B linked', resB, { result: 'connected' });
  eq('tab A told it did not link', resA, { result: 'error', reason: 'busy' });
  eq("Garmin told of the old link and of tab A's", deletes(), ['DELETE registration Bearer stored-u-a', 'DELETE registration Bearer acc-' + first]);
  eq("tab B's link whole", [p.garminUserId, p.accessToken, doc('garminUsers/g-333') && doc('garminUsers/g-333').uid, u.garminConnected, u.garminSharing], ['g-333', 'acc-' + second, 'u-a', true, true]);
  eq('no mapping for the old account or tab A', [doc('garminUsers/g-old'), doc('garminUsers/g-new')], [undefined, undefined]);
  eq('old runs gone, own kept', runIds('u-a'), ['own_1']);
  eq('no token logged', tokensNeverLogged(), true);
});

section('a re-link without sharing keeps a link another tab made while Garmin was told', async function () {
  reset();
  seedUser('u-a'); seedLink('u-a', 'g-111'); seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
  garmin.permissions = [];
  var a = await startAndApprove('u-a'), b = await startAndApprove('u-a'), resB = null;
  var first = tokenSeq + 1, second = tokenSeq + 2;
  // Tab A re-links g-111 without sharing; tab B links g-222 while A tells Garmin.
  var restore = onGarminRequest(/\/user\/registration$/, async function () {
    garmin.userId = 'g-222'; garmin.permissions = ['ACTIVITY_EXPORT'];
    resB = await finish('u-a', b.state, b.key);
  });
  var resA;
  try { resA = await finish('u-a', a.state, a.key); } finally { restore(); }
  var p = doc('users/u-a/private/garmin') || {}, u = doc('users/u-a');
  eq('tab A: scope', resA, { result: 'scope' });
  eq('tab B linked', resB, { result: 'connected' });
  eq('Garmin told of the old link and of tab A\'s', deletes(), ['DELETE registration Bearer stored-u-a', 'DELETE registration Bearer acc-' + first]);
  eq("tab B's link whole", [p.garminUserId, p.accessToken, doc('garminUsers/g-222') && doc('garminUsers/g-222').uid, u.garminConnected], ['g-222', 'acc-' + second, 'u-a', true]);
  eq('old mapping gone', doc('garminUsers/g-111'), undefined);
  eq('old runs gone, own kept', runIds('u-a'), ['own_1']);
});

section('a re-link whose permission check fails leaves a switch or disconnect made in another tab alone', async function () {
  // Tab A re-links g-111. While it asks Garmin what was granted, another tab
  // switches u-a to g-222 (or disconnects), and then A's request fails.
  reset();
  seedUser('u-a'); seedLink('u-a', 'g-111'); seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
  var a = await startAndApprove('u-a'), b = await startAndApprove('u-a'), resB = null;
  var first = tokenSeq + 1, second = tokenSeq + 2;
  var restore = onGarminRequest(/\/user\/permissions$/, async function () {
    garmin.userId = 'g-222';
    resB = await finish('u-a', b.state, b.key);
    garmin.permStatus = 503;
  });
  var resA;
  try { resA = await finish('u-a', a.state, a.key); } finally { restore(); }
  var p = doc('users/u-a/private/garmin') || {}, u = doc('users/u-a');
  eq('switch: tab B linked', resB, { result: 'connected' });
  eq('switch: tab A told it did not link', resA, { result: 'error', reason: 'busy' });
  eq("switch: Garmin told of the old link and of tab A's", deletes(), ['DELETE registration Bearer stored-u-a', 'DELETE registration Bearer acc-' + first]);
  eq("switch: tab B's link keeps its own tokens", [p.garminUserId, p.accessToken, p.refreshToken], ['g-222', 'acc-' + second, 'ref-' + second]);
  eq("switch: tab B's mapping and flags", [doc('garminUsers/g-222') && doc('garminUsers/g-222').uid, doc('garminUsers/g-111'), u.garminConnected, u.garminSharing], ['u-a', undefined, true, true]);
  eq('switch: old runs gone, own kept', runIds('u-a'), ['own_1']);
  eq('switch: no token logged', tokensNeverLogged(), true);

  reset();
  seedUser('u-a'); seedLink('u-a', 'g-111'); seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
  a = await startAndApprove('u-a');
  first = tokenSeq + 1;
  var resD = null;
  restore = onGarminRequest(/\/user\/permissions$/, async function () {
    resD = await disconnect('u-a');
    garmin.permStatus = 503;
  });
  try { resA = await finish('u-a', a.state, a.key); } finally { restore(); }
  eq('disconnect: done', resD, { deleted: 1 });
  eq('disconnect: tab A told it did not link', resA, { result: 'error', reason: 'busy' });
  eq("disconnect: Garmin told of the old link and of tab A's", deletes(), ['DELETE registration Bearer stored-u-a', 'DELETE registration Bearer acc-' + first]);
  eq('disconnect: no token doc left behind', doc('users/u-a/private/garmin'), undefined);
  eq('disconnect: mapping gone, shown as disconnected', [doc('garminUsers/g-111'), doc('users/u-a').garminConnected], [undefined, false]);
  eq('disconnect: Garmin runs gone, own kept', runIds('u-a'), ['own_1']);
  eq('disconnect: no token logged', tokensNeverLogged(), true);
});

section('a new link whose permission check fails leaves a link another tab made to the same Garmin account alone', async function () {
  // Tab A links g-111. While it asks Garmin what was granted, tab B links
  // g-111 too (in the last case, g-222), and then A's request fails.
  var cases = [
    ['no link before', null, 'g-111'],
    ['switching from another account', 'g-old', 'g-111'],
    ['tab B links another account', null, 'g-222'],
  ];
  for (var i = 0; i < cases.length; i++) {
    var name = cases[i][0], before = cases[i][1], gidB = cases[i][2];
    reset();
    seedUser('u-a'); seedRun('u-a', 'own_1');
    if (before) { seedLink('u-a', before); seedRun('u-a', 'garmin_old', 'garmin'); }
    var a = await startAndApprove('u-a'), b = await startAndApprove('u-a'), resB = null, resA;
    var first = tokenSeq + 1, second = tokenSeq + 2;
    var restore = onGarminRequest(/\/user\/permissions$/, async function () {
      garmin.userId = gidB;
      resB = await finish('u-a', b.state, b.key);
      garmin.permStatus = 503;
    });
    try { resA = await finish('u-a', a.state, a.key); } finally { restore(); }
    var p = doc('users/u-a/private/garmin') || {}, u = doc('users/u-a'), m = doc('garminUsers/' + gidB) || {};
    var told = (before ? ['DELETE registration Bearer stored-u-a'] : [])
      .concat(gidB === 'g-111' ? [] : ['DELETE registration Bearer acc-' + first]);
    eq(name + ': tab B linked', resB, { result: 'connected' });
    eq(name + ': tab A gets an error', resA, { result: 'error', reason: 'exchange' });
    eq(name + ': Garmin told only of links that ended', deletes(), told);
    eq(name + ": tab B's link whole", [p.garminUserId, p.accessToken, p.refreshToken, m.uid, u.garminConnected, u.garminSharing], [gidB, 'acc-' + second, 'ref-' + second, 'u-a', true, true]);
    eq(name + ': no other mapping', [doc('garminUsers/g-old'), gidB === 'g-111' ? undefined : doc('garminUsers/g-111')], [undefined, undefined]);
    eq(name + ': old runs gone, own kept', runIds('u-a'), ['own_1']);
    eq(name + ': no token logged', tokensNeverLogged(), true);
  }
});

section("disconnectGarmin ends only the caller's own link", async function () {
  linked(); // u-a holds g-111
  seedUser('u-b'); seedRun('u-a', 'garmin_1', 'garmin');
  eq('nothing to delete for u-b', await disconnect('u-b', { uid: 'u-a', athleteUid: 'u-a' }), { deleted: 0 });
  eq('Garmin not called', calls, []);
  eq("u-a's link and runs kept", [doc('users/u-a/private/garmin').garminUserId, doc('garminUsers/g-111').uid, doc('users/u-a').garminConnected, runIds('u-a')], ['g-111', 'u-a', true, ['garmin_1']]);
});

section('disconnectGarmin refreshes an expired token before telling Garmin', async function () {
  linked();
  doc('users/u-a/private/garmin').expiresAt = Date.now() - 1;
  await disconnect('u-a');
  eq('refreshed, then told with the new token', calls, ['POST token', 'DELETE registration Bearer acc-' + tokenSeq]);
  eq('tokens gone', doc('users/u-a/private/garmin'), undefined);
});

section('disconnectGarmin still deletes everything when Garmin cannot be told', async function () {
  // The refresh token has lapsed: no call can be made.
  linked();
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
  var p = doc('users/u-a/private/garmin');
  p.expiresAt = Date.now() - 1; p.refreshExpiresAt = Date.now() - 1;
  eq('lapsed token: runs deleted', await disconnect('u-a'), { deleted: 1 });
  eq('lapsed token: no Garmin call', calls, []);
  eq('lapsed token: link ended', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111'), doc('users/u-a').garminConnected], [undefined, undefined, false]);

  // Garmin refuses, or cannot be reached.
  var outcomes = { 'Garmin refuses': 500, 'Garmin unreachable': 'throw' };
  for (var name in outcomes) {
    linked();
    seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
    var realFetch = global.fetch, outcome = outcomes[name];
    global.fetch = async function (url, opts) {
      if (/\/user\/registration$/.test(url)) {
        calls.push('DELETE registration');
        if (outcome === 'throw') throw new Error('connect ECONNREFUSED');
        return reply(outcome, null);
      }
      return realFetch(url, opts);
    };
    var res;
    try { res = await disconnect('u-a'); } finally { global.fetch = realFetch; }
    eq(name + ': Garmin was tried', calls, ['DELETE registration']);
    eq(name + ': runs deleted', [res, runIds('u-a')], [{ deleted: 1 }, ['own_1']]);
    eq(name + ': link ended', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111'), doc('users/u-a').garminConnected], [undefined, undefined, false]);
    eq(name + ': no token logged', tokensNeverLogged(), true);
  }
});

section('disconnectGarmin finishes a purge that failed part-way', async function () {
  reset();
  seedUser('u-a', { garminConnected: true, garminSharing: true });
  // Tokens already gone; the mapping and some runs were left behind.
  store.set('garminUsers/g-111', { uid: 'u-a' });
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
  eq('left-over runs deleted', await disconnect('u-a'), { deleted: 1 });
  eq('no Garmin call without a token', calls, []);
  eq('mapping freed', doc('garminUsers/g-111'), undefined);
  eq('shown as disconnected', doc('users/u-a').garminConnected, false);
  eq('own run kept', runIds('u-a'), ['own_1']);
});

// A link for uid to gid whose refresh token lapses in daysLeft days.
function seedLinkLapsingIn(uid, gid, daysLeft) {
  seedUser(uid); seedLink(uid, gid);
  var p = doc('users/' + uid + '/private/garmin');
  p.refreshExpiresAt = Date.now() + daysLeft * 86400e3;
  p.sharingChangedAt = 12345;
  return p;
}

section('refreshGarminTokens renews links within 30 days of lapsing, and only those', async function () {
  reset();
  seedLinkLapsingIn('u-soon', 'g-soon', 10);
  seedLinkLapsingIn('u-later', 'g-later', 45);
  store.set('garminUsers/g-gone', { uid: 'u-gone' }); // a mapping with no token left
  await g.refreshGarminTokens({});
  eq('one refresh', calls, ['POST token']);
  var p = doc('users/u-soon/private/garmin');
  eq('new tokens stored', [p.accessToken, p.refreshToken], ['acc-' + tokenSeq, 'ref-' + tokenSeq]);
  eq('new lapse time stored', Math.round((p.refreshExpiresAt - Date.now()) / 1000), 5184000);
  eq('rest of the link kept', [p.garminUserId, p.sharingChangedAt], ['g-soon', 12345]);
  eq('a link not yet due is left alone', doc('users/u-later/private/garmin').refreshToken, 'stored-ref-u-later');
  eq('no token made for a mapping without one', doc('users/u-gone/private/garmin'), undefined);
  eq('a mapping without a token is freed', doc('garminUsers/g-gone'), undefined);
  eq('count logged', logged.some(function (l) { return /refreshGarminTokens: renewed 1 of 3/.test(l); }), true);
  eq('no token logged', tokensNeverLogged(), true);
});

section('refreshGarminTokens finishes a purge that failed part-way after the tokens were gone', async function () {
  // A disconnect that fails after the link flags are cleared, while it drops
  // queued items: no Disconnect button is left to press again.
  linked();
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
  store.set('garminInbox/stuck-run', { kind: 'activities', item: { userId: 'g-111', activityId: 9001 } });
  var restore = failNextWrite('garminInbox/stuck-run'), threw = null;
  try { await disconnect('u-a'); } catch (e) { threw = e; } finally { restore(); }
  eq('the disconnect failed part-way', [!!threw, doc('users/u-a').garminConnected, store.has('garminUsers/g-111'), store.has('garminInbox/stuck-run')], [true, false, true, true]);
  calls = []; logged.length = 0;
  await g.refreshGarminTokens({});
  eq('mapping freed and queued run dropped', [doc('garminUsers/g-111'), store.has('garminInbox/stuck-run')], [undefined, false]);
  eq('no token made and Garmin not called', [doc('users/u-a/private/garmin'), calls], [undefined, []]);
  eq('own run kept, still disconnected', [runIds('u-a'), doc('users/u-a').garminConnected], [['own_1'], false]);
  eq('logged with the uid and count', logged.some(function (l) { return /finished the purge of an ended link of uid u-a; purged 0 runs/.test(l); }), true);

  // A link Garmin refused, whose purge fails while deleting its runs: the
  // tokens are gone but the runs, the flags and the mapping are left. The next
  // daily run finishes it.
  reset();
  seedLinkLapsingIn('u-a', 'g-a', 5);
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
  seedRunNotes('u-a');
  garmin.tokenStatus = 400; garmin.tokenError = 'invalid_grant';
  var realBatch = db.batch, failed = false;
  db.batch = function () {
    var b = realBatch();
    if (!failed) { failed = true; b.commit = async function () { throw new Error('DEADLINE_EXCEEDED'); }; }
    return b;
  };
  try { await g.refreshGarminTokens({}); } finally { db.batch = realBatch; }
  eq('first day: tokens gone, the rest left', [doc('users/u-a/private/garmin'), doc('garminUsers/g-a').uid, runIds('u-a'), doc('users/u-a').garminConnected], [undefined, 'u-a', ['garmin_1', 'own_1'], true]);
  calls = [];
  await g.refreshGarminTokens({});
  eq('next day: Garmin runs and mapping gone', [runIds('u-a'), doc('garminUsers/g-a')], [['own_1'], undefined]);
  eq('next day: shown as disconnected', [doc('users/u-a').garminConnected, 'garminSharing' in doc('users/u-a')], [false, false]);
  eq('next day: notes on Garmin runs gone', runNoteIds('u-a'), OWN_NOTE_IDS);
  eq('next day: no token made and Garmin not called', [doc('users/u-a/private/garmin'), calls], [undefined, []]);
  eq('no token logged', tokensNeverLogged(), true);

  // A mapping left from an earlier Garmin account of an athlete who now holds
  // another link: only the old mapping goes.
  reset();
  seedLinkLapsingIn('u-a', 'g-new', 45);
  store.set('garminUsers/g-old', { uid: 'u-a' });
  seedRun('u-a', 'garmin_1', 'garmin');
  await g.refreshGarminTokens({});
  eq('old mapping freed', doc('garminUsers/g-old'), undefined);
  eq('current link and its runs kept', [doc('users/u-a/private/garmin').garminUserId, doc('garminUsers/g-new').uid, doc('users/u-a').garminConnected, runIds('u-a')], ['g-new', 'u-a', true, ['garmin_1']]);
  eq('Garmin not called', calls, []);
});

section('refreshGarminTokens leaves alone a link made after it found the mapping without tokens', async function () {
  // linkNow runs right after the job reads u-a's token doc and finds none.
  async function jobWhileLinking(linkNow) {
    var realGet = DocRef.prototype.get, fired = false;
    DocRef.prototype.get = function () {
      var r = realGet.call(this);
      if (fired || this.path !== 'users/u-a/private/garmin') return r;
      fired = true;
      return r.then(function (s) { linkNow(); return s; });
    };
    try { await g.refreshGarminTokens({}); } finally { DocRef.prototype.get = realGet; }
  }

  // The athlete links the same Garmin account again.
  reset();
  seedUser('u-a');
  store.set('garminUsers/g-111', { uid: 'u-a' });
  await jobWhileLinking(function () { seedLink('u-a', 'g-111'); seedRun('u-a', 'garmin_1', 'garmin'); });
  eq('same account re-linked: link kept', [(doc('users/u-a/private/garmin') || {}).garminUserId, (doc('garminUsers/g-111') || {}).uid, doc('users/u-a').garminConnected, runIds('u-a')], ['g-111', 'u-a', true, ['garmin_1']]);

  // Another athlete links that Garmin account, and a run of theirs is queued.
  reset();
  seedUser('u-a'); seedUser('u-b');
  store.set('garminUsers/g-111', { uid: 'u-a' });
  await jobWhileLinking(function () {
    seedLink('u-b', 'g-111');
    store.set('garminInbox/queued', { kind: 'activities', item: { userId: 'g-111', activityId: 9001 } });
  });
  eq('linked elsewhere: that link and its queued run kept', [(doc('users/u-b/private/garmin') || {}).garminUserId, doc('garminUsers/g-111').uid, doc('users/u-b').garminConnected, store.has('garminInbox/queued')], ['g-111', 'u-b', true, true]);
  eq('Garmin not called', calls, []);
});

section('refreshGarminTokens: one failed renewal does not stop the rest', async function () {
  reset();
  seedLinkLapsingIn('u-a', 'g-a', 5);
  seedLinkLapsingIn('u-b', 'g-b', 5);
  var realFetch = global.fetch, first = true;
  global.fetch = async function (url, opts) {
    if (/oauth\/token$/.test(url) && first) { first = false; calls.push('POST token'); return reply(400, {}); }
    return realFetch(url, opts);
  };
  try { await g.refreshGarminTokens({}); } finally { global.fetch = realFetch; }
  eq('both tried', calls, ['POST token', 'POST token']);
  var kept = [doc('users/u-a/private/garmin').refreshToken, doc('users/u-b/private/garmin').refreshToken].filter(function (t) { return /^stored-/.test(t); });
  eq('the failed one keeps its stored tokens, the other is renewed', kept.length, 1);
  eq('failure logged with the uid and status only', logged.some(function (l) { return /refreshGarminTokens: uid u-[ab] failed: garmin token HTTP 400/.test(l); }), true);
  eq('count logged', logged.some(function (l) { return /renewed 1 of 2/.test(l); }), true);
  eq('no token logged', tokensNeverLogged(), true);
});

section('a link Garmin refuses at renewal ends as a deregistration would end it', async function () {
  reset();
  seedLinkLapsingIn('u-a', 'g-a', 5);
  seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
  seedRunNotes('u-a');
  garmin.tokenStatus = 400; garmin.tokenError = 'invalid_grant';
  await g.refreshGarminTokens({});
  eq('tokens, mapping and Garmin runs gone', [doc('users/u-a/private/garmin'), doc('garminUsers/g-a'), runIds('u-a')], [undefined, undefined, ['own_1']]);
  eq('shown as disconnected', doc('users/u-a').garminConnected, false);
  eq('notes on Garmin runs gone', runNoteIds('u-a'), OWN_NOTE_IDS);
  eq('Garmin asked once', calls, ['POST token']);
  eq('logged with the uid and count', logged.some(function (l) { return /Garmin refused the link of uid u-a; purged 1 runs/.test(l); }), true);
  eq('no token logged', tokensNeverLogged(), true);

  var others = { 'a server error': [500, ''], 'a bad client': [401, 'invalid_client'], 'no reason given': [400, ''] };
  for (var name in others) {
    reset();
    seedLinkLapsingIn('u-a', 'g-a', 5); seedRun('u-a', 'garmin_1', 'garmin');
    garmin.tokenStatus = others[name][0]; garmin.tokenError = others[name][1];
    await g.refreshGarminTokens({});
    eq(name + ': link and runs kept', [doc('users/u-a/private/garmin').garminUserId, doc('garminUsers/g-a').uid, runIds('u-a'), doc('users/u-a').garminConnected], ['g-a', 'u-a', ['garmin_1'], true]);
  }

  // A link renewed or made again while the refused request was out stays.
  reset();
  seedLinkLapsingIn('u-a', 'g-a', 5); seedRun('u-a', 'garmin_1', 'garmin');
  garmin.tokenStatus = 400; garmin.tokenError = 'invalid_grant';
  var realFetch = global.fetch;
  global.fetch = async function (url, opts) {
    var r = await realFetch(url, opts);
    if (/oauth\/token$/.test(url)) Object.assign(doc('users/u-a/private/garmin'), { accessToken: 'relinked', refreshToken: 'relinked-ref' });
    return r;
  };
  try { await g.refreshGarminTokens({}); } finally { global.fetch = realFetch; }
  eq('a newer link stays', [doc('users/u-a/private/garmin').refreshToken, runIds('u-a'), doc('users/u-a').garminConnected], ['relinked-ref', ['garmin_1'], true]);
});

section('a disconnect while a renewal is in flight leaves no tokens behind', async function () {
  reset();
  seedLinkLapsingIn('u-a', 'g-111', 5);
  seedRun('u-a', 'garmin_1', 'garmin');
  var realFetch = global.fetch, disconnected = null;
  global.fetch = async function (url, opts) {
    if (/oauth\/token$/.test(url) && !disconnected) {
      disconnected = disconnect('u-a');
      await disconnected;
    }
    return realFetch(url, opts);
  };
  try { await g.refreshGarminTokens({}); } finally { global.fetch = realFetch; }
  eq('disconnected', await disconnected, { deleted: 1 });
  eq('tokens stay gone', doc('users/u-a/private/garmin'), undefined);
  eq('shown as disconnected', doc('users/u-a').garminConnected, false);
  eq('mapping stays gone', doc('garminUsers/g-111'), undefined);
  eq('nothing counted as renewed', logged.some(function (l) { return /renewed 0 of 1/.test(l); }), true);

  // A newer token stored while the renewal ran (a re-link) is not overwritten.
  reset();
  seedLinkLapsingIn('u-a', 'g-111', 5);
  realFetch = global.fetch;
  global.fetch = async function (url, opts) {
    var r = await realFetch(url, opts);
    if (/oauth\/token$/.test(url)) Object.assign(doc('users/u-a/private/garmin'), { accessToken: 'relinked', refreshToken: 'relinked-ref' });
    return r;
  };
  try { await g.refreshGarminTokens({}); } finally { global.fetch = realFetch; }
  eq('the newer tokens kept', [doc('users/u-a/private/garmin').accessToken, doc('users/u-a/private/garmin').refreshToken], ['relinked', 'relinked-ref']);
  eq('a link that carries on is not deregistered', calls.filter(function (c) { return c.indexOf('DELETE') === 0; }), []);
});

// A Garmin token endpoint that refuses a refresh token it has already been
// sent once. onFirstRenewal runs when the first renewal reaches it, before
// (`before`) or after (`after`) that renewal is answered.
function refusingReusedRefreshTokens(when, onFirstRenewal) {
  var realFetch = global.fetch, used = new Set(), fired = false;
  global.fetch = async function (url, opts) {
    var rt = /oauth\/token$/.test(url) ? new URLSearchParams(opts.body).get('refresh_token') : null;
    if (!rt) return realFetch(url, opts);
    var fire = !fired;
    fired = true;
    if (fire && when === 'before') await onFirstRenewal();
    var r;
    if (used.has(rt)) { calls.push('POST token (reused, refused)'); r = reply(400, {}); }
    else { used.add(rt); r = await realFetch(url, opts); }
    if (fire && when === 'after') await onFirstRenewal();
    return r;
  };
  return function restore() { global.fetch = realFetch; };
}
function deletes() { return calls.filter(function (c) { return c.indexOf('DELETE') === 0; }); }

section('a disconnect during a renewal still has Garmin told, whichever renewal Garmin refuses', async function () {
  // The stored access token has expired, so the disconnect must renew it too.
  var orders = {
    'the daily renewal reaches Garmin first': 'after',
    "the disconnect's renewal reaches Garmin first": 'before',
  };
  for (var name in orders) {
    reset();
    var p = seedLinkLapsingIn('u-a', 'g-111', 5);
    p.expiresAt = Date.now() - 1;
    seedRun('u-a', 'garmin_1', 'garmin');
    var disconnected = null;
    var restore = refusingReusedRefreshTokens(orders[name], function () { return (disconnected = disconnect('u-a')); });
    try { await g.refreshGarminTokens({}); } finally { restore(); }
    eq(name + ': disconnected', await disconnected, { deleted: 1 });
    eq(name + ': one renewal refused', calls.filter(function (c) { return /refused/.test(c); }).length, 1);
    eq(name + ': Garmin told once, with the token Garmin issued', deletes(), ['DELETE registration Bearer acc-' + tokenSeq]);
    eq(name + ': tokens, mapping and runs gone', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111'), runIds('u-a')], [undefined, undefined, []]);
    eq(name + ': nothing counted as renewed', logged.some(function (l) { return /renewed 0 of 1/.test(l); }), true);
    eq(name + ': no token logged', tokensNeverLogged(), true);
  }
});

section('switching Garmin accounts during a renewal: the old account is told, the new link kept', async function () {
  reset();
  var p = seedLinkLapsingIn('u-a', 'g-old', 5);
  p.expiresAt = Date.now() - 1;
  garmin.userId = 'g-new';
  var r = await startAndApprove('u-a'), res = null, renewedFor = null;
  var restore = refusingReusedRefreshTokens('after', async function () {
    renewedFor = 'acc-' + tokenSeq;
    res = await finish('u-a', r.state, r.key);
  });
  try { await g.refreshGarminTokens({}); } finally { restore(); }
  var q = doc('users/u-a/private/garmin');
  eq('switch connected', res, { result: 'connected' });
  eq("the switch's own renewal was refused", calls.indexOf('POST token (reused, refused)') >= 0, true);
  eq('the old account told with the renewed token', deletes(), ['DELETE registration Bearer ' + renewedFor]);
  eq('new link kept', [q.garminUserId, q.accessToken !== renewedFor, doc('garminUsers/g-new').uid, doc('users/u-a').garminConnected], ['g-new', true, 'u-a', true]);
  eq('old mapping gone', doc('garminUsers/g-old'), undefined);
});

// Garmin accepting the requests stalls(url) picks and never answering them.
// AbortSignal.timeout is replaced so each request's own timeout fires at once
// and the test doesn't wait for it; the timeouts asked for are kept.
function stallingGarmin(stalls) {
  var realFetch = global.fetch, realTimeout = AbortSignal.timeout, asked = [];
  AbortSignal.timeout = function (ms) {
    asked.push(ms);
    var c = new AbortController();
    setTimeout(function () { c.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')); }, 5);
    return c.signal;
  };
  global.fetch = function (url, opts) {
    if (!stalls(url)) return realFetch(url, opts);
    calls.push('stalled');
    return new Promise(function (res, rej) {
      var s = opts && opts.signal;
      if (s) s.addEventListener('abort', function () { rej(s.reason); });
    });
  };
  return { asked: asked, restore: function () { global.fetch = realFetch; AbortSignal.timeout = realTimeout; } };
}
// p, or 'still waiting' if it has not settled within ms.
function within(ms, p) {
  var t;
  return Promise.race([p, new Promise(function (r) { t = setTimeout(r, ms, 'still waiting'); })]).finally(function () { clearTimeout(t); });
}

section('disconnectGarmin still deletes everything when Garmin never answers', async function () {
  var stalls = { 'the deregistration stalls': /\/user\/registration$/, 'the renewal stalls': /oauth\/token$/ };
  for (var name in stalls) {
    linked();
    seedRun('u-a', 'garmin_1', 'garmin'); seedRun('u-a', 'own_1');
    if (/renewal/.test(name)) doc('users/u-a/private/garmin').expiresAt = Date.now() - 1;
    var re = stalls[name], s = stallingGarmin(function (url) { return re.test(url); }), res;
    try { res = await within(1000, disconnect('u-a')); } finally { s.restore(); }
    eq(name + ': Garmin was tried', calls, ['stalled']);
    eq(name + ': runs deleted', [res, runIds('u-a')], [{ deleted: 1 }, ['own_1']]);
    eq(name + ': link ended', [doc('users/u-a/private/garmin'), doc('garminUsers/g-111'), doc('users/u-a').garminConnected], [undefined, undefined, false]);
    eq(name + ': each request gives up well inside the 120 s call', s.asked.length > 0 && s.asked.every(function (ms) { return ms > 0 && ms <= 20000; }), true);
    eq(name + ': no token logged', tokensNeverLogged(), true);
  }
});

section('refreshGarminTokens: a renewal Garmin never answers does not stop the rest', async function () {
  reset();
  seedLinkLapsingIn('u-a', 'g-a', 5);
  seedLinkLapsingIn('u-b', 'g-b', 5);
  var first = true, s = stallingGarmin(function (url) {
    var stall = first && /oauth\/token$/.test(url);
    if (stall) first = false;
    return stall;
  });
  var done;
  try { done = await within(1000, g.refreshGarminTokens({})); } finally { s.restore(); }
  eq('the job finishes', done, undefined);
  eq('both tried', calls, ['stalled', 'POST token']);
  eq('the stalled one logged with the uid', logged.some(function (l) { return /refreshGarminTokens: uid u-[ab] failed: .*timeout/.test(l); }), true);
  eq('count logged', logged.some(function (l) { return /renewed 1 of 2/.test(l); }), true);
  eq('the daily job has time for requests that time out', scheduleOpts.timeoutSeconds >= 300, true);
});

// ── Series for the accounts in GARMIN_SERIES_UIDS ────────────────

// Runs fn with GARMIN_SERIES_UIDS set to v, then puts it back.
async function withSeriesUids(v, fn) {
  var old = process.env.GARMIN_SERIES_UIDS;
  process.env.GARMIN_SERIES_UIDS = v;
  try { await fn(); } finally {
    if (old === undefined) delete process.env.GARMIN_SERIES_UIDS; else process.env.GARMIN_SERIES_UIDS = old;
  }
}
// Counts garminUsers queries made while fn runs.
async function countingGarminUsersQueries(fn) {
  var realGet = Query.prototype.get, n = 0;
  Query.prototype.get = function () { if (this.collPath === 'garminUsers') n++; return realGet.apply(this, arguments); };
  try { await fn(); } finally { Query.prototype.get = realGet; }
  return n;
}
function seriesIds(uid) {
  var out = [];
  store.forEach(function (d, p) { if (p.indexOf('users/' + uid + '/garminSeries/') === 0) out.push(p.slice(p.lastIndexOf('/') + 1)); });
  return out.sort();
}
// u-a (g-111) as linked() leaves it, and u-s (g-s), the account listed in
// GARMIN_SERIES_UIDS.
function linkedWithSeries() { linked(); seedUser('u-s'); seedLink('u-s', 'g-s'); }

var RIDE_SUMMARY = copy(SUMMARY, { userId: 'g-s', summaryId: 'S-9101', activityId: 9101, activityName: 'Made-up ride', activityType: 'ROAD_BIKING', averageRunCadenceInStepsPerMinute: undefined });
var SWIM_SUMMARY = copy(SUMMARY, { userId: 'g-s', summaryId: 'S-9102', activityId: 9102, activityName: 'Made-up swim', activityType: 'LAP_SWIMMING' });
var RIDE_URL = 'https://files.example.test/activity-file?id=9101&token=tok-secret-9101';
var S_RUN_URL = 'https://files.example.test/activity-file?id=9001s&token=tok-secret-9001s';
var RIDE_FILE = copy(FILE_ITEM, { userId: 'g-s', summaryId: 'F-9101', activityId: 9101, activityType: 'ROAD_BIKING', activityName: 'Made-up ride', callbackURL: RIDE_URL });
var S_RUN_FILE = copy(FILE_ITEM, { userId: 'g-s', callbackURL: S_RUN_URL });

// A made-up record message t seconds after the run's start. Raw FIT values:
// speed mm/s, altitude (m + 500) x 5, fractional cadence /128, running
// dynamics x10 (mm, ms) and x100 (percent). It carries a GPS position, which
// must never reach a stored doc.
var FIT_T0 = 1800000000 - FIT_EPOCH_S;
function recordMsg(t, v) {
  return { global: 20, fields: [
    [253, U32, FIT_T0 + t],               // timestamp
    [0, S32, 477000000], [1, S32, -1250000000], // position_lat / position_long
    [2, U16, (v.alt + 500) * 5],          // altitude
    [3, U8, v.hr],                        // heart_rate
    [4, U8, v.cad], [53, U8, 64],         // cadence per leg + 0.5
    [6, U16, v.speed],                    // speed mm/s
    [7, U16, v.power],                    // power W
    [39, U16, v.vo * 10],                 // vertical_oscillation mm
    [41, U16, v.gct * 10],                // stance_time ms
    [84, U16, v.bal * 100],               // stance_time_balance %
    [85, U16, v.step * 10],               // step_length mm
  ] };
}
// Ten seconds of 1 Hz records, two 5 s bins, and one lap.
function runFitWithRecords() {
  var msgs = [];
  for (var t = 0; t < 10; t++) {
    msgs.push(recordMsg(t, { alt: 1600 + t, hr: 150 + t, cad: 86, speed: 3300 + 10 * t, power: 300 + t, vo: 80 + t, gct: 240 + t, bal: 49 + (t < 5 ? 0 : 2), step: 1200 + t }));
  }
  msgs.push({ global: 19, fields: [[253, U32, FIT_T0 + 10], [2, U32, FIT_T0], [7, U32, 10000], [8, U32, 10000], [9, U32, 3345], [13, U16, 3345], [15, U8, 154], [19, U16, 304]] });
  msgs.push({ global: 18, fields: RUN_SESSION });
  return fitFileOf(msgs);
}
// The athlete's Connect IQ data field: its developer fields as the FIT
// describes them, [field_definition_number, base type, field_name, units].
var DATA_FIELD = [
  [0, U16, 'pod_gct_l', 'ms'], [1, U16, 'pod_gct_r', 'ms'], [2, U16, 'pod_cad', 'spm'], [3, U8, 'pod_src', ''],
  [4, F32, 'Form Score', ''], [5, F32, 'Flight Time', '%'],
  [6, F32, 'Lap GCT', 'ms'], [7, F32, 'Lap Form Score', ''], [8, U8, 'Lap Type', ''],
  [9, F32, 'Form Drift', ''], [10, F32, 'Rep Drift', ''], [11, F32, 'Recovery Drift', ''],
];
// runFitWithRecords as recorded with the data field: a developer_data_id, a
// field_description for each field, and its values on every record, the lap
// and the session. Made-up values.
function runFitWithDataField() {
  var msgs = [{ global: 207, fields: [[3, U8, 0]] }].concat(DATA_FIELD.map(function (d) {
    return { global: 206, fields: [[0, U8, 0], [1, U8, d[0]], [2, U8, d[1]], [3, STR, d[2], 32], [8, STR, d[3], 16]] };
  }));
  for (var t = 0; t < 10; t++) {
    var r = recordMsg(t, { alt: 1600 + t, hr: 150 + t, cad: 86, speed: 3300 + 10 * t, power: 300 + t, vo: 80 + t, gct: 240 + t, bal: 49, step: 1200 + t });
    r.dev = [[0, U16, 240 + t], [1, U16, t === 3 ? 0 : 250 + t], [2, U16, 176], [3, U8, t < 8 ? 2 : 1], [4, F32, 80 + t / 10], [5, F32, 12.5]];
    msgs.push(r);
  }
  msgs.push({ global: 19, fields: [[253, U32, FIT_T0 + 10], [2, U32, FIT_T0], [7, U32, 10000], [8, U32, 10000], [9, U32, 3345]],
    dev: [[6, F32, 243.4], [7, F32, 80.45], [8, U8, 1]] });
  msgs.push({ global: 18, fields: RUN_SESSION, dev: [[9, F32, -1.3], [10, F32, 2.25], [11, F32, 0]] });
  return fitFileOf(msgs);
}
// The same run from TBR Form Score 1.0, as its FIT fields are typed: Form
// Score a uint8 with 255 for no score, Lap GCT a uint16, Lap Type 2 for a run
// of one kind so far, Rec Drift and Easy Drift in the session.
function runFitWithDataFieldV1() {
  var defs = [[0, U8, 'Form Score', ''], [2, F32, 'Lap Form Score', ''], [3, U8, 'Lap Type', ''], [4, U16, 'Lap GCT', 'ms'],
    [5, F32, 'Rep Drift', '/rep'], [6, F32, 'Easy Drift', '/10min'], [7, F32, 'Form Drift', '/10min'], [15, F32, 'Rec Drift', '/rec']];
  var msgs = [{ global: 207, fields: [[3, U8, 0]] }].concat(defs.map(function (d) {
    return { global: 206, fields: [[0, U8, 0], [1, U8, d[0]], [2, U8, d[1]], [3, STR, d[2], 32], [8, STR, d[3], 16]] };
  }));
  for (var t = 0; t < 10; t++) {
    var r = recordMsg(t, { alt: 1600, hr: 150, cad: 86, speed: 3300, power: 300, vo: 80, gct: 240, bal: 49, step: 1200 });
    r.dev = [[0, U8, t < 2 || t > 4 ? 255 : 90 + t]];
    msgs.push(r);
  }
  [[2, 245, 91.5], [255, 65535, NaN]].forEach(function (l, i) {
    msgs.push({ global: 19, fields: [[253, U32, FIT_T0 + 5 + 5 * i], [2, U32, FIT_T0 + 5 * i], [7, U32, 5000], [8, U32, 5000]],
      dev: [[2, F32, l[2]], [3, U8, l[0]], [4, U16, l[1]]] });
  });
  msgs.push({ global: 18, fields: RUN_SESSION, dev: [[5, F32, NaN], [6, F32, -0.5], [7, F32, 1.5], [15, F32, 0.25]] });
  return fitFileOf(msgs);
}
function rideFitWithRecords() {
  var msgs = [];
  for (var t = 0; t < 5; t++) msgs.push({ global: 20, fields: [[253, U32, FIT_T0 + t], [3, U8, 130], [4, U8, 90], [6, U16, 9000], [7, U16, 250 + 10 * t]] });
  msgs.push({ global: 18, fields: [[2, U32, FIT_T0], [5, ENUM, 2], [8, U32, 5000], [16, U8, 130], [20, U16, 270], [34, U16, 275]] });
  return fitFileOf(msgs);
}

section('garminPush queues non-run activities only for the accounts in GARMIN_SERIES_UIDS', async function () {
  linkedWithSeries();
  var body = {
    activities: [SUMMARY, copy(SUMMARY, { activityId: 9002, activityType: 'CYCLING' }), RIDE_SUMMARY, SWIM_SUMMARY],
    activityFiles: [RIDE_FILE, copy(FILE_ITEM, { activityId: 9002, activityType: 'CYCLING' })],
  };
  var lookups;
  await withSeriesUids('u-s', async function () {
    lookups = await countingGarminUsersQueries(async function () { eq('answers 200', (await push(body)).code, 200); });
  });
  var ids = inbox().map(function (x) { return x.kind + ':' + x.item.userId + ':' + x.item.activityId; }).sort();
  eq("the listed account's ride and swim, and every run", ids,
    ['activities:g-111:9001', 'activities:g-s:9101', 'activities:g-s:9102', 'activityFiles:g-s:9101']);
  eq('garminUsers read once for the whole push', lookups, 1);

  reset(); linkedWithSeries();
  await withSeriesUids('u-s', async function () {
    lookups = await countingGarminUsersQueries(async function () { await push({ activities: [SUMMARY, copy(SUMMARY, { userId: 'g-s' })] }); });
  });
  eq('a push of runs only reads nothing', [lookups, inbox().length], [0, 2]);

  reset(); linkedWithSeries();
  lookups = await countingGarminUsersQueries(async function () { await push({ activities: [RIDE_SUMMARY] }); });
  eq('GARMIN_SERIES_UIDS unset: rides dropped as before, nothing read', [inbox().length, lookups], [0, 0]);

  reset(); seedUser('u-s');
  await withSeriesUids('u-s', async function () { await push({ activities: [RIDE_SUMMARY] }); });
  eq('a listed account with no Garmin link: dropped', inbox().length, 0);

  linkedWithSeries();
  var realGet = Query.prototype.get, res;
  Query.prototype.get = function () { if (this.collPath === 'garminUsers') return Promise.reject(new Error('backend down')); return realGet.apply(this, arguments); };
  try {
    await withSeriesUids('u-s', async function () { res = await push({ activities: [RIDE_SUMMARY] }); });
  } finally { Query.prototype.get = realGet; }
  eq('the lookup failing: an error, so Garmin sends it again', [res.code, inbox().length], [503, 0]);
});

fitSection('a run file keeps a 5 s series for every linked account, listed or not, from the real FIT parser', async function () {
  linkedWithSeries();
  garmin.files[FILE_URL] = runFitWithRecords();
  garmin.files[S_RUN_URL] = runFitWithRecords();
  await withSeriesUids('u-s', async function () {
    await push({ activityFiles: [FILE_ITEM, S_RUN_FILE] }); await work();
  });
  eq('each file downloaded once', calls, ['GET file', 'GET file']);
  eq('both runs land as before', [runIds('u-a'), runIds('u-s')], [['garmin_9001'], ['garmin_9001']]);
  eq('the run doc is unchanged by the series', doc('users/u-s/garminActivities/garmin_9001').gct, 245);
  eq('a series for an account not listed', seriesIds('u-a'), ['9001']);
  eq('a series for the listed one', seriesIds('u-s'), ['9001']);
  eq('the same series either way', doc('users/u-a/garminSeries/9001').series, doc('users/u-s/garminSeries/9001').series);
  var d = doc('users/u-s/garminSeries/9001');
  eq('identity', [d.activityId, d.sport, d.subType, d.title, d.deviceName, d.startTs], ['9001', 'running', 'running', 'Easy run', 'Forerunner 965', T0]);
  eq('step and n', [d.step, d.n], [5, 2]);
  eq('hr', d.series.hr, [152, 157]);
  eq('speed cm/s', d.series.speed, [332, 337]);
  eq('power W', d.series.power, [302, 307]);
  eq('cadence per leg + 0.5, doubled', d.series.cadence, [173, 173]);
  eq('alt dm, last in the bin', d.series.alt, [16040, 16090]);
  eq('gct ms', d.series.gct, [242, 247]);
  eq('vo mm', d.series.vo, [82, 87]);
  eq('step length mm', d.series.stepLen, [1202, 1207]);
  eq('gct balance x100', d.series.gctBalL, [4900, 5100]);
  eq('lap', d.laps, [{ startSec: 0, durSec: 10, distM: 33.5, avgHr: 154, avgSpeedCms: 335, avgPower: 304 }]);
  eq('session from the FIT', [d.session.avgHr, d.session.maxHr, d.session.avgCadence, d.session.avgGct, d.session.avgVo, d.session.avgStepLen, d.session.avgVratio, d.session.avgGctBalL, d.session.aerobicTE],
    [150, 171, 173, 245, 85, 1200, 7.5, 49.8, 3.2]);
  eq('duration and distance from the session', [d.durSec, d.distM], [2400, 8046.7]);
  eq('what the FIT lacks is null', [d.session.avgPower, d.session.normPower, d.session.trainingLoad], [null, null, null]);
  eq('stamped and marked', [d.createdAt instanceof Timestamp, d.fromFile], [true, true]);
  eq('no GPS position anywhere in it', /position|lat|long/i.test(JSON.stringify(d)), false);
  eq('no data-field keys without the data field', [Object.keys(d.series).length, 'formDrift' in d.session], [9, false]);
  eq('inbox drained', inbox().length, 0);
});

fitSection('a run recorded with TBR Form Score 1.0: its no-value codes are null, its drifts are read by their new names', async function () {
  linkedWithSeries();
  garmin.files[S_RUN_URL] = runFitWithDataFieldV1();
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [S_RUN_FILE] }); await work(); });
  var d = doc('users/u-s/garminSeries/9001');
  eq('Form Score x100; 255 = no score, never averaged in', d.series.formScore, [9300, null]);
  eq('lap type 2 kept; 255, 65535 and NaN are null', d.laps.map(function (l) { return [l.lapType, l.lapPodGct, l.lapFormScore]; }), [[2, 245, 91.5], [null, null, null]]);
  eq('session drifts', [d.session.formDrift, d.session.repDrift, d.session.recoveryDrift, d.session.easyDrift], [1.5, null, 0.25, -0.5]);
});

fitSection("a run recorded with the Connect IQ data field keeps its developer fields, from the real FIT parser", async function () {
  linkedWithSeries();
  garmin.files[S_RUN_URL] = runFitWithDataField();
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [S_RUN_FILE] }); await work(); });
  var d = doc('users/u-s/garminSeries/9001');
  eq('all fifteen series fields', Object.keys(d.series), ['power', 'speed', 'hr', 'cadence', 'alt', 'gct', 'vo', 'stepLen', 'gctBalL',
    'podGctL', 'podGctR', 'podCad', 'podSrc', 'formScore', 'swingPct']);
  eq('the base fields as without it', [d.series.hr, d.series.gct, d.series.cadence], [[152, 157], [242, 247], [173, 173]]);
  eq('pod GCT left ms', d.series.podGctL, [242, 247]);
  eq('pod GCT right ms; a 0 is no pod data', d.series.podGctR, [252, 257]);
  eq('pod cadence spm', d.series.podCad, [176, 176]);
  eq('podSrc: last in the bin', d.series.podSrc, [2, 1]);
  eq('Form Score x100, float32 noise gone', d.series.formScore, [8020, 8070]);
  eq('Flight Time percent x100', d.series.swingPct, [1250, 1250]);
  eq('lap values as written', [d.laps[0].lapPodGct, d.laps[0].lapFormScore, d.laps[0].lapType], [243.4, 80.45, 1]);
  eq('session drifts', [d.session.formDrift, d.session.repDrift, d.session.recoveryDrift], [-1.3, 2.25, 0]);
  eq('the session otherwise as without it', [d.session.avgHr, d.session.avgGct, d.durSec], [150, 245, 2400]);
  eq('the run doc is unchanged by the data field', [doc('users/u-s/garminActivities/garmin_9001').gct, Object.keys(doc('users/u-s/garminActivities/garmin_9001')).filter(function (k) { return /pod|form|drift|swing/i.test(k); })], [245, []]);
});

fitSection("an account not listed keeps the Connect IQ data field's values on its runs too", async function () {
  linked();
  garmin.files[FILE_URL] = runFitWithDataField();
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [FILE_ITEM] }); await work(); });
  var d = doc('users/u-a/garminSeries/9001');
  eq('pod GCT left and right, pod cadence', [d.series.podGctL, d.series.podGctR, d.series.podCad], [[242, 247], [252, 257], [176, 176]]);
  eq('Form Score and lap values', [d.series.formScore, d.laps[0].lapPodGct, d.laps[0].lapType], [[8020, 8070], 243.4, 1]);
  eq('session drifts', [d.session.formDrift, d.session.repDrift], [-1.3, 2.25]);
  eq('the run lands as before', runIds('u-a'), ['garmin_9001']);
});

section("an account not listed gets no series for a ride or swim, even one already queued", async function () {
  linked();
  await withSeriesUids('u-s', async function () { await push({ activities: [copy(RIDE_SUMMARY, { userId: 'g-111' })] }); await work(); });
  eq('dropped at the push', [inbox().length, seriesIds('u-a')], [0, []]);
  // A ride queued while the account was listed, handled after it was taken off.
  store.set('garminInbox/queued-ride', { kind: 'activities', item: copy(RIDE_SUMMARY, { userId: 'g-111' }), receivedAt: Timestamp.now() });
  await work();
  eq('handled with no series and no run', [seriesIds('u-a'), runIds('u-a')], [[], []]);
  await withSeriesUids('u-s', async function () { await push({ activities: [SUMMARY] }); await work(); });
  eq("its run's summary makes a series doc", [seriesIds('u-a'), doc('users/u-a/garminSeries/9001').fromFile], [['9001'], false]);
});

fitSection("a listed account's ride lands as a series doc, not a run", async function () {
  linkedWithSeries();
  garmin.files[RIDE_URL] = rideFitWithRecords();
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [RIDE_FILE] }); await work(); });
  eq('no run', runIds('u-s'), []);
  var d = doc('users/u-s/garminSeries/9101');
  eq('a ride', [d.sport, d.subType, d.title], ['cycling', 'road_biking', 'Made-up ride']);
  eq('cadence rpm, not doubled', d.series.cadence, [90]);
  eq('power and speed', [d.series.power, d.series.speed], [[270], [900]]);
  eq('session power', [d.session.avgPower, d.session.normPower], [270, 275]);
  eq('no running dynamics', [d.series.gct, d.series.vo], [[null], [null]]);
});

section("a listed account's summary for a ride or swim makes a series doc with no series", async function () {
  linkedWithSeries();
  await withSeriesUids('u-s', async function () { await push({ activities: [RIDE_SUMMARY, SWIM_SUMMARY, copy(SUMMARY, { userId: 'g-s' })] }); await work(); });
  eq('the run lands as a run', runIds('u-s'), ['garmin_9001']);
  eq('every activity has a series doc', seriesIds('u-s'), ['9001', '9101', '9102']);
  var d = doc('users/u-s/garminSeries/9102');
  eq('swim from the summary', [d.sport, d.durSec, d.distM, d.session.avgHr, d.fromFile], ['swimming', 2400, 8046.7, 150, false]);
  eq('no series until the file lands', [d.series, d.n], [undefined, undefined]);
  eq('run cadence from the summary, doubled', doc('users/u-s/garminSeries/9001').session.avgCadence, 172);
});

fitSection("a summary never overwrites a series doc's file values, in either order", async function () {
  var nameless = copy(S_RUN_FILE, { activityName: undefined });
  var lateSummary = copy(LATE_SUMMARY, { userId: 'g-s', activityName: 'Lever session' });
  var orders = { 'summary first': [lateSummary, nameless], 'file first': [nameless, lateSummary], 'at the same moment': null };
  for (var name in orders) {
    linkedWithSeries();
    garmin.files[S_RUN_URL] = runFitWithRecords();
    await withSeriesUids('u-s', async function () {
      if (orders[name]) {
        for (var i = 0; i < 2; i++) {
          var it = orders[name][i];
          await push(it.callbackURL ? { activityFiles: [it] } : { activities: [it] });
          await work();
        }
      } else {
        await push({ activities: [lateSummary] }); await push({ activityFiles: [nameless] });
        await work();
      }
    });
    var d = doc('users/u-s/garminSeries/9001');
    eq(name + ": file's duration, heart rate and cadence", [d.durSec, d.session.avgHr, d.session.avgCadence], [2400, 150, 173]);
    eq(name + ': series from the file', [d.step, d.n], [5, 2]);
    eq(name + ": the nameless file keeps the summary's title", d.title, 'Lever session');
    eq(name + ': from the file', d.fromFile, true);
  }
});

section('no series lands with sharing off, or for a mapping the account no longer holds', async function () {
  linkedWithSeries();
  store.set('users/u-s', Object.assign({}, doc('users/u-s'), { garminSharing: false }));
  await withSeriesUids('u-s', async function () { await push({ activities: [RIDE_SUMMARY] }); await work(); });
  eq('sharing off: nothing', seriesIds('u-s'), []);

  linkedWithSeries();
  store.set('users/u-s/private/garmin', Object.assign({}, doc('users/u-s/private/garmin'), { garminUserId: 'g-other' }));
  await withSeriesUids('u-s', async function () { await push({ activities: [RIDE_SUMMARY] }); await work(); });
  eq('left-over mapping: nothing', seriesIds('u-s'), []);
});

section('a deregistration or a disconnect deletes the series docs with the runs', async function () {
  linkedWithSeries();
  await withSeriesUids('u-s', async function () { await push({ activities: [RIDE_SUMMARY, copy(SUMMARY, { userId: 'g-s' })] }); await work(); });
  eq('stored first', [seriesIds('u-s').length, runIds('u-s').length], [2, 1]);
  await push({ deregistrations: [{ userId: 'g-s' }] }); await work();
  eq('deregistration: series and runs gone', [seriesIds('u-s'), runIds('u-s')], [[], []]);

  linkedWithSeries();
  await withSeriesUids('u-s', async function () { await push({ activities: [RIDE_SUMMARY] }); await work(); });
  await disconnect('u-s');
  eq('disconnect: series gone', seriesIds('u-s'), []);
  eq("another account's runs untouched", runIds('u-a').length + seriesIds('u-a').length, 0);
});

// ── Pod data at full resolution (users/{uid}/garminPodData) ──────

function podIds(uid) {
  var out = [];
  store.forEach(function (d, p) { if (p.indexOf('users/' + uid + '/garminPodData/') === 0) out.push(p.slice(p.lastIndexOf('/') + 1)); });
  return out.sort();
}
// n seconds of 1 Hz records written by the data field with a pod, and the
// run's session. Made-up values.
function podFitOf(n) {
  var msgs = [{ global: 207, fields: [[3, U8, 0]] }].concat(DATA_FIELD.slice(0, 4).map(function (d) {
    return { global: 206, fields: [[0, U8, 0], [1, U8, d[0]], [2, U8, d[1]], [3, STR, d[2], 32], [8, STR, d[3], 16]] };
  }));
  for (var t = 0; t < n; t++) {
    msgs.push({ global: 20, fields: [[253, U32, FIT_T0 + t], [0, S32, 477000000], [1, S32, -1250000000], [3, U8, 150]],
      dev: [[0, U16, 240 + t % 7], [1, U16, 250], [2, U16, 176], [3, U8, 2]] });
  }
  msgs.push({ global: 18, fields: RUN_SESSION });
  return fitFileOf(msgs);
}

fitSection("a file with pod data keeps the data field's values for every record, from the real FIT parser", async function () {
  linkedWithSeries();
  garmin.files[FILE_URL] = runFitWithDataField();
  garmin.files[S_RUN_URL] = runFitWithDataField();
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [FILE_ITEM, S_RUN_FILE] }); await work(); });
  eq('one doc, for an account listed or not', [podIds('u-a'), podIds('u-s')], [['9001'], ['9001']]);
  var d = doc('users/u-s/garminPodData/9001');
  eq('identity, count and the series start', [d.activityId, d.startTs, d.part, d.parts, d.n, doc('users/u-s/garminSeries/9001').startTs], ['9001', T0, 0, 1, 10, T0]);
  eq('every second', d.t, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  eq("the data field's six record fields, by FIT name", Object.keys(d.values), ['pod_gct_l', 'pod_gct_r', 'pod_cad', 'pod_src', 'Form Score', 'Flight Time']);
  eq('pod GCT left ms', d.values.pod_gct_l, [240, 241, 242, 243, 244, 245, 246, 247, 248, 249]);
  eq('pod GCT right ms; its 0 stays 0', d.values.pod_gct_r, [250, 251, 252, 0, 254, 255, 256, 257, 258, 259]);
  eq('pod cadence and source as written', [d.values.pod_cad[0], d.values.pod_src], [176, [2, 2, 2, 2, 2, 2, 2, 2, 1, 1]]);
  eq('Form Score as written (not x100), float32 noise gone', d.values['Form Score'], [80, 80.1, 80.2, 80.3, 80.4, 80.5, 80.6, 80.7, 80.8, 80.9]);
  eq('Flight Time percent as written', d.values['Flight Time'][9], 12.5);
  eq('stamped', d.createdAt instanceof Timestamp, true);
  eq('no GPS, nothing of Garmin own values', /position|lat|long|heart|stance|speed|power/i.test(JSON.stringify(d)), false);
  eq('the same doc for the account not listed', doc('users/u-a/garminPodData/9001').values, d.values);
  eq('the run and the series land as before', [runIds('u-s'), seriesIds('u-s'), doc('users/u-s/garminSeries/9001').series.podGctL], [['garmin_9001'], ['9001'], [242, 247]]);
});

fitSection('a file without pod values keeps no pod data', async function () {
  linkedWithSeries();
  garmin.files[S_RUN_URL] = runFitWithRecords();
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [S_RUN_FILE] }); await work(); });
  eq('no data field: none, the series as before', [podIds('u-s'), seriesIds('u-s')], [[], ['9001']]);
  linkedWithSeries();
  garmin.files[S_RUN_URL] = runFitWithDataFieldV1();
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [S_RUN_FILE] }); await work(); });
  eq('the data field with a strap only (Form Score, no pod): none', [podIds('u-s'), doc('users/u-s/garminSeries/9001').series.formScore], [[], [9300, null]]);
});

fitSection('a file with pod values keeps its pod data whatever the sport, even with no series doc', async function () {
  linked();
  garmin.files[FILE_URL] = podFitOf(5);
  // A walk queued while u-a was listed, handled after it was taken off.
  store.set('garminInbox/queued-walk', { kind: 'activityFiles', item: copy(FILE_ITEM, { activityType: 'WALKING' }), receivedAt: Timestamp.now() });
  await withSeriesUids('u-s', async function () { await work(); });
  eq('no series, no run, the pod data kept', [seriesIds('u-a'), runIds('u-a'), podIds('u-a'), doc('users/u-a/garminPodData/9001').n], [[], [], ['9001'], 5]);
});

fitSection("pod data keeps the link check: sharing off, or a mapping the account no longer holds, stores none", async function () {
  linkedWithSeries();
  garmin.files[S_RUN_URL] = runFitWithDataField();
  store.set('users/u-s', Object.assign({}, doc('users/u-s'), { garminSharing: false }));
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [S_RUN_FILE] }); await work(); });
  eq('sharing off: nothing', podIds('u-s'), []);

  linkedWithSeries();
  garmin.files[S_RUN_URL] = runFitWithDataField();
  store.set('users/u-s/private/garmin', Object.assign({}, doc('users/u-s/private/garmin'), { garminUserId: 'g-other' }));
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [S_RUN_FILE] }); await work(); });
  eq('left-over mapping: nothing', podIds('u-s'), []);
});

fitSection('a long file is kept in parts; a shorter one sent again for the activity leaves no stale part', async function () {
  linkedWithSeries();
  garmin.files[S_RUN_URL] = podFitOf(7201);
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [S_RUN_FILE] }); await work(); });
  eq('two parts', podIds('u-s'), ['9001', '9001_1']);
  var p0 = doc('users/u-s/garminPodData/9001'), p1 = doc('users/u-s/garminPodData/9001_1');
  eq('the first holds the count', [p0.part, p0.parts, p0.n, p1.part, p1.parts, p1.n], [0, 2, 7200, 1, undefined, 1]);
  eq('the second runs on', [p1.t, p1.values.pod_gct_l, p1.startTs], [[7200], [240 + 7200 % 7], T0]);
  eq('only the first is stamped', [p0.createdAt instanceof Timestamp, 'createdAt' in p1], [true, false]);

  var first = Timestamp.fromMillis(1700000000000);
  store.set('users/u-s/garminPodData/9001', Object.assign({}, p0, { createdAt: first }));
  garmin.files[S_RUN_URL] = podFitOf(10);
  await withSeriesUids('u-s', async function () { await push({ activityFiles: [S_RUN_FILE] }); await work(); });
  eq('sent again shorter: one part, the old second part gone', podIds('u-s'), ['9001']);
  var again = doc('users/u-s/garminPodData/9001');
  eq('replaced by the new file, first stamp kept', [again.parts, again.n, again.t.length, again.createdAt.toMillis()], [1, 10, 10, 1700000000000]);
});

fitSection('a disconnect between two parts leaves no pod data: the purge finds one part, the link check stops the other', async function () {
  linkedWithSeries();
  garmin.files[S_RUN_URL] = podFitOf(7201);
  var realTx = db.runTransaction, fired = false, firstPartYet = null;
  db.runTransaction = async function () {
    var out = await realTx.apply(this, arguments);
    if (!fired && store.has('users/u-s/garminPodData/9001_1')) {
      fired = true;
      firstPartYet = store.has('users/u-s/garminPodData/9001');
      await disconnect('u-s');
    }
    return out;
  };
  try {
    await withSeriesUids('u-s', async function () { await push({ activityFiles: [S_RUN_FILE] }); await work(); });
  } finally { db.runTransaction = realTx; }
  eq('the disconnect ran after the second part landed, before the first (it goes last)', [fired, firstPartYet], [true, false]);
  eq('nothing left: no part, no series, no run', [podIds('u-s'), seriesIds('u-s'), runIds('u-s')], [[], [], []]);
});

section('a deregistration or a disconnect deletes the pod data with the runs; another account keeps its own', async function () {
  linkedWithSeries();
  ['u-s', 'u-a'].forEach(function (uid) {
    store.set('users/' + uid + '/garminPodData/9001', { activityId: '9001', part: 0, parts: 2, n: 1, t: [0], values: { pod_gct_l: [240] } });
    store.set('users/' + uid + '/garminPodData/9001_1', { activityId: '9001', part: 1, n: 1, t: [7200], values: { pod_gct_l: [241] } });
  });
  await push({ deregistrations: [{ userId: 'g-s' }] }); await work();
  eq('deregistration: every part gone', podIds('u-s'), []);
  eq("another account's pod data untouched", podIds('u-a'), ['9001', '9001_1']);
  await disconnect('u-a');
  eq('disconnect: every part gone', podIds('u-a'), []);
});

(async function () {
  for (var i = 0; i < sections.length; i++) {
    say(sections[i][0]);
    try { await sections[i][1](); } catch (e) { failures++; checks++; say('  FAIL threw: ' + (e && e.stack || e)); }
  }
  say('\n' + checks + ' checks, ' + (checks - failures) + ' passed, ' + failures + ' failed');
  if (failures) process.exit(1);
})();
