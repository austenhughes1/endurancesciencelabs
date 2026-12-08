// ════════════════════════════════════════════════════════════════
// functions/coros.test.js
//
// The COROS link in functions/coros.js, against an in-memory Firestore and a
// fake COROS (nothing leaves this process). Run with plain node:
//
//   node functions/coros.test.js
//
// All ids, tokens and runs are made up. Never put real athlete data here
// (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module'), fs = require('fs'), path = require('path');
var fake = require('./fake-firestore');
var store = fake.store, Timestamp = fake.Timestamp, db = fake.db, DocRef = fake.DocRef;
var HOUR = 3600e3, DAY = 24 * HOUR;

// ── Fake COROS ───────────────────────────────────────────────────
var coros, tokenSeq = 0, calls, spies = {};
function jwt(c) { return 'h.' + Buffer.from(JSON.stringify(c)).toString('base64url') + '.s'; }
function resetCoros() {
  calls = [];
  coros = { sub: 'c-1', scope: 'openid mcp.tools', tokenError: '', revokeStatus: 200, badTokens: {}, runs: [], files: {}, list: null, onFile: null };
}
function reply(status, body) {
  return { ok: status < 300, status: status, headers: { get: function (h) { return h === 'content-type' ? 'application/json' : null; } },
    json: async function () { return body; }, text: async function () { return JSON.stringify(body === undefined ? null : body); } };
}
function listText() {
  if (coros.list) return coros.list;
  if (!coros.runs.length) return 'No sport records found from a to b.';
  return 'Sport Records (' + coros.runs.length + ' records)\n\n' + coros.runs.map(function (r, i) {
    return (i + 1) + '. Outdoor Run — 2026-11-27\n   Location: ' + (r.title || 'Outdoor Run') + '\n   Time Window: startTimestamp=' + r.start / 1000 + ' | endTimestamp=' + (r.start / 1000 + 2400) +
      '\n   LabelId: ' + r.id + ' | SportType: ' + (r.sport || 100);
  }).join('\n\n');
}
global.fetch = async function (url, opts) {
  var m = /^https:\/\/mcpus\.coros\.com\/(oauth2\/token|oauth2\/revoke|mcp)$/.exec(url);
  if (!m) throw new Error('unexpected fetch ' + url);
  if (m[1] === 'oauth2/token') {
    var q = new URLSearchParams(opts.body);
    calls.push('token ' + q.get('grant_type') + (q.get('refresh_token') ? ' ' + q.get('refresh_token') : ''));
    if (spies.token) await spies.token();
    if (coros.tokenError) return reply(400, { error: coros.tokenError });
    tokenSeq++;
    return reply(200, { access_token: 'acc-' + tokenSeq, refresh_token: 'ref-' + tokenSeq, id_token: coros.sub ? jwt({ sub: coros.sub }) : undefined, expires_in: 2592000, scope: coros.scope });
  }
  if (m[1] === 'oauth2/revoke') { calls.push('revoke ' + new URLSearchParams(opts.body).get('token')); return reply(coros.revokeStatus, {}); }
  var token = opts.headers.Authorization.slice(7), msg = JSON.parse(opts.body);
  if (coros.badTokens[token]) return reply(401);
  var ok = function (result) { return reply(200, { jsonrpc: '2.0', id: msg.id, result: result }); };
  if (msg.method === 'initialize') return ok({});
  var a = msg.params.arguments;
  if (msg.params.name === 'querySportRecords') { calls.push('list'); coros.lastList = a; return ok({ content: [{ type: 'text', text: JSON.stringify(listText()) }] }); }
  if (msg.params.name !== 'downloadActivityFitFiles') throw new Error('tool not allowed: ' + msg.params.name);
  calls.push('file ' + a.labelId);
  if (coros.onFile) await coros.onFile(a.labelId);
  var f = coros.files[a.labelId];
  if (typeof f === 'string') return ok({ isError: false, content: [{ type: 'text', text: f }] });
  var r = coros.runs.find(function (x) { return x.id === a.labelId; });
  var session = { sport: 'running', start_time: r.start + 2000, total_distance: 8046.7, total_timer_time: 2390, avg_stance_time: 245 };
  return ok({ content: [{ type: 'resource', resource: { blob: Buffer.concat([Buffer.alloc(8), Buffer.from('.FIT'), Buffer.from(JSON.stringify([session]))]).toString('base64') } }] });
};

var fakes = {
  'firebase-admin': { firestore: Object.assign(function () { return db; }, { FieldValue: fake.FieldValue, Timestamp: Timestamp }) },
  'firebase-functions/v2/https': { onCall: function (o, fn) { return fn; }, onRequest: function (o, fn) { return fn; }, HttpsError: function (code, m) { var e = new Error(m); e.code = code; return e; } },
  'firebase-functions/v2/scheduler': { onSchedule: function (o, fn) { return fn; } },
  './fit-parse': { parseFit: async function (buf) { return { sessions: JSON.parse(buf.subarray(12).toString()) }; } },
};
process.env.COROS_CLIENT_ID = 'client-1';
var realLoad = Module._load;
Module._load = function (r) { return Object.prototype.hasOwnProperty.call(fakes, r) ? fakes[r] : realLoad.apply(this, arguments); };
var c = require('./coros');
Module._load = realLoad;

var say = console.log, logged = [];
console.log = console.warn = console.error = function () { logged.push(Array.prototype.join.call(arguments, ' ')); };

// ── Harness ──────────────────────────────────────────────────────
var failures = 0, checks = 0, sections = [];
function eq(label, got, want) {
  checks++;
  var a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; say('  FAIL ' + label + ': got ' + a + ', want ' + b); }
}
function section(name, fn) { sections.push([name, fn]); }
function reset() { store.clear(); resetCoros(); logged.length = 0; spies = {}; ['u-a', 'u-b'].forEach(function (u) { store.set('users/' + u, { name: u }); }); }
function doc(p) { return store.get(p); }
function link(uid) { return doc('users/' + uid + '/private/coros'); }
function patchLink(uid, p) { store.set('users/' + uid + '/private/coros', Object.assign({}, link(uid), p)); }
function maps() { var n = []; store.forEach(function (d, p) { if (p.indexOf('corosUsers/') === 0) n.push(d.uid); }); return n.sort(); }
function runIds(uid) { var o = []; store.forEach(function (d, p) { if (p.indexOf('users/' + uid + '/garminActivities/') === 0) o.push(d.id); }); return o.sort(); }
function seedRun(uid, id, source, ts) { store.set('users/' + uid + '/garminActivities/' + id, { id: id, source: source, ts: ts, durSec: 2400 }); }
function count(prefix) { return calls.filter(function (x) { return x.indexOf(prefix) === 0; }).length; }
function as(uid, data) { return { auth: uid ? { uid: uid } : null, data: data || {} }; }
async function callback(query) { var u; await c.corosCallback({ query: query }, { redirect: function (x) { u = x; } }); return new URL(u).searchParams; }
async function approve(uid) {
  var u = new URL((await c.createCorosAuthUrl(as(uid))).url), state = u.searchParams.get('state');
  return { url: u, state: state, key: (await callback({ state: state, code: 'code' })).get('key') };
}
async function connect(uid, sub) { if (sub) coros.sub = sub; var r = await approve(uid); return c.finishCorosLink(as(uid, { state: r.state, key: r.key })); }
async function refused(p) { try { await p; return null; } catch (e) { return e.code; } }
// n runs, one a day, the newest started 3 hours ago
function days(n) { var t = Math.floor(Date.now() / 1000) * 1000 - 3 * HOUR, o = []; for (var i = 0; i < n; i++) o.push({ id: String(7001 + i), start: t - i * DAY }); return o; }

// ── Link ─────────────────────────────────────────────────────────
section('a link is started, approved and finished by one account', async function () {
  reset();
  eq('signed out', [await refused(c.createCorosAuthUrl(as(null))), await refused(c.finishCorosLink(as(null))), await refused(c.disconnectCoros(as(null))), await refused(c.syncCoros(as(null)))],
    ['unauthenticated', 'unauthenticated', 'unauthenticated', 'unauthenticated']);
  store.set('corosAuth/old', { uid: 'u-a', expireAt: Timestamp.fromMillis(Date.now() - 1) });
  var r = await approve('u-a');
  eq('expired attempt swept', store.has('corosAuth/old'), false);
  eq('PKCE S256', r.url.searchParams.get('code_challenge_method'), 'S256');
  eq('a replayed callback', (await callback({ state: r.state, code: 'x' })).get('reason'), 'state');
  eq('another account', await c.finishCorosLink(as('u-b', { state: r.state, key: r.key })), { result: 'error', reason: 'account' });
  eq('one try only', await c.finishCorosLink(as('u-a', { state: r.state, key: r.key })), { result: 'error', reason: 'state' });
  r = await approve('u-a');
  eq('wrong key', await c.finishCorosLink(as('u-a', { state: r.state, key: 'guess' })), { result: 'error', reason: 'state' });
  eq('code never exchanged', calls, []);
  eq('connected', await connect('u-a'), { result: 'connected' });
  eq('stored', [link('u-a').accessToken, maps(), doc('users/u-a').corosConnected], ['acc-' + tokenSeq, ['u-a'], true]);
  eq('declined', (await callback({ state: new URL((await c.createCorosAuthUrl(as('u-a'))).url).searchParams.get('state'), error: 'access_denied' })).get('coros'), 'denied');
  eq('a state with a slash', (await callback({ state: 'a/b', code: 'x' })).get('reason'), 'params');
});

section('one COROS account links to one ESL account', async function () {
  reset();
  await connect('u-a', 'c-1');
  calls = [];
  eq('second account refused', await connect('u-b', 'c-1'), { result: 'error', reason: 'inuse' });
  eq('its new tokens revoked', count('revoke'), 2);
  eq('first link untouched', [maps(), !!link('u-a'), link('u-b')], [['u-a'], true, undefined]);
  seedRun('u-b', 'coros_1', 'coros', Date.now());
  await connect('u-b', 'c-2');
  eq('a linked account refused someone else\'s COROS keeps its own', [await connect('u-b', 'c-1'), runIds('u-b')], [{ result: 'error', reason: 'inuse' }, ['coros_1']]);
  store.delete('users/u-a/private/coros');
  eq('a left-over mapping is taken over', await connect('u-b', 'c-1'), { result: 'connected' });
  eq('switching accounts dropped the old runs and mapping', [runIds('u-b'), maps()], [[], ['u-b']]);
});

section('approvals that cannot be used are revoked', async function () {
  reset(); coros.scope = 'openid';
  eq('no data access', await connect('u-a'), { result: 'scope' });
  coros.scope = ''; coros.sub = '';
  eq('no user id', await connect('u-a'), { result: 'error', reason: 'exchange' });
  eq('both revoked, nothing stored', [count('revoke'), link('u-a'), maps()], [4, undefined, []]);
});

section('a reconnect keeps the ledger and ends the old tokens', async function () {
  reset(); await connect('u-a'); coros.runs = days(1); await c.syncCoros(as('u-a'));
  patchLink('u-a', { refusedAt: 5 }); var old = link('u-a').refreshToken; calls = [];
  eq('connected', await connect('u-a'), { result: 'connected' });
  eq('old refresh token revoked', calls.indexOf('revoke ' + old) >= 0, true);
  eq('live again, ledger kept', [link('u-a').refusedAt, Object.keys(link('u-a').seen)], [undefined, ['7001']]);
});

// ── Sync ─────────────────────────────────────────────────────────
section('new runs are stored once, without the route', async function () {
  reset(); await connect('u-a'); coros.runs = days(2); coros.runs.push({ id: '7999', start: Date.now() - HOUR, sport: 200 }); calls = [];
  eq('two added', await c.syncCoros(as('u-a')), { status: 'ok', added: 2 });
  eq('newest first, the ride never fetched', calls, ['list', 'file 7001', 'file 7002']);
  eq('runs', runIds('u-a'), ['coros_7001', 'coros_7002']);
  eq('asked for runs only', coros.lastList.sportTypeCodes, [100, 101, 102, 103]);
  eq('from 7 days before the link', coros.lastList.startDate, new Date(link('u-a').linkedAt - 7 * DAY).toISOString().slice(0, 10).replace(/-/g, ''));
  eq('pressed again at once', (await c.syncCoros(as('u-a'))).status, 'skipped');
  calls = []; await c.corosPoll();
  eq('the poll fetches nothing twice', calls, ['list']);
});

section('one run, once', async function () {
  reset(); await connect('u-a'); coros.runs = days(4); calls = [];
  var t = coros.runs.map(function (r) { return r.start; });
  seedRun('u-a', 'strava1', 'strava', t[0] + 30000);
  seedRun('u-a', '2026_running', undefined, t[1] + 1000);
  seedRun('u-a', 'garmin_5', 'garmin', t[2]);
  await c.corosPoll();
  eq('Strava replaced; upload and Garmin copies kept', runIds('u-a'), ['2026_running', 'coros_7001', 'coros_7004', 'garmin_5']);
  eq('no file spent on runs already held', count('file'), 2);
});

section('the file allowance', async function () {
  reset(); await connect('u-a'); coros.runs = days(12); calls = [];
  await c.corosPoll();
  eq('10 per sync, newest first', [count('file'), runIds('u-a').indexOf('coros_7012')], [10, -1]);
  await c.corosPoll();
  eq('the rest next time', count('file'), 12);
  coros.runs.unshift({ id: '8001', start: Date.now() - HOUR });
  patchLink('u-a', { spent: Array(40).fill(Date.now() - HOUR) }); await c.corosPoll();
  eq('none past 40 in 24 hours', count('file'), 12);
  patchLink('u-a', { spent: Array(40).fill(Date.now() - 25 * HOUR) }); await c.corosPoll();
  eq('again a day later', count('file'), 13);

  reset(); await connect('u-a'); coros.runs = days(3); calls = [];
  coros.files['7001'] = 'Daily limit of 50 files exceeded'; await c.corosPoll(); await c.corosPoll();
  eq('a quota error stops the files', count('file'), 1);
  delete coros.files['7001']; patchLink('u-a', { quotaUntil: Date.now() - 1 }); await c.corosPoll();
  eq('and nothing is lost', runIds('u-a').length, 3);
});

section('failures are retried, not lost', async function () {
  reset(); await connect('u-a'); coros.runs = days(1); coros.files['7001'] = 'Tool call anomalies detected'; calls = [];
  await c.corosPoll(); await c.corosPoll();
  eq('not at once', count('file'), 1);
  for (var i = 0; i < 12; i++) {
    var s = link('u-a').seen['7001'];
    patchLink('u-a', { seen: { 7001: s.next ? Object.assign({}, s, { next: 1 }) : s }, spent: [] });
    await c.corosPoll();
  }
  eq('8 tries in all', count('file'), 8);

  reset(); await connect('u-a'); coros.runs = days(1); coros.files['7001'] = 'This activity is still in progress';
  await c.corosPoll(); delete coros.files['7001'];
  patchLink('u-a', { seen: { 7001: { tries: 0, next: 1, at: Date.now() } } }); await c.corosPoll();
  eq('a run still going comes later', runIds('u-a'), ['coros_7001']);

  reset(); await connect('u-a'); coros.list = 'Records: Secret Town loop';
  eq('unreadable list', await c.syncCoros(as('u-a')), { status: 'failed', added: 0 });
  eq('logged without its text', [logged.some(function (l) { return /could not be read/.test(l); }), /Secret|acc-|ref-/.test(logged.join())], [true, false]);
  eq('lease released', link('u-a').leaseUntil, 0);
});

section('tokens are renewed and kept', async function () {
  reset(); await connect('u-a'); patchLink('u-a', { expiresAt: Date.now() + 6 * DAY }); var old = link('u-a').refreshToken; calls = [];
  await c.corosPoll();
  eq('renewed a week ahead, new pair stored', [calls[0], link('u-a').refreshToken], ['token refresh_token ' + old, 'ref-' + tokenSeq]);
  coros.badTokens[link('u-a').accessToken] = 1; coros.runs = days(1); await c.corosPoll();
  eq('a refused access token: one renewal, then the run', runIds('u-a'), ['coros_7001']);

  patchLink('u-a', { expiresAt: 1 }); coros.tokenError = 'invalid_client'; await c.corosPoll();
  eq('a client problem is not the athlete\'s', [link('u-a').refusedAt, doc('users/u-a').corosReconnect], [undefined, undefined]);
  coros.tokenError = 'invalid_grant'; await c.corosPoll();
  eq('refused: asks to reconnect, runs kept', [doc('users/u-a').corosReconnect, runIds('u-a').length], [true, 1]);
  calls = []; await c.corosPoll();
  eq('COROS is left alone', calls, []);
  patchLink('u-a', { refusedAt: Date.now() - 31 * DAY }); await c.corosPoll();
  eq('30 days later the runs go', [runIds('u-a'), link('u-a'), doc('users/u-a').corosConnected], [[], undefined, false]);
});

section('two syncs never run on one link', async function () {
  reset(); await connect('u-a'); coros.runs = days(2); calls = [];
  var r = await Promise.all([c.syncCoros(as('u-a')), c.corosPoll(), c.syncCoros(as('u-a'))]);
  eq('each file once', count('file'), 2);
});

// ── Ending ───────────────────────────────────────────────────────
section('disconnect revokes at COROS and deletes what COROS sent', async function () {
  reset(); await connect('u-a', 'c-1'); await connect('u-b', 'c-2');
  seedRun('u-a', 'coros_1', 'coros', 1); seedRun('u-a', 'own', undefined, 1); seedRun('u-a', 's', 'strava', 1); seedRun('u-b', 'coros_2', 'coros', 1);
  Object.assign(doc('users/u-a'), { runLeverMarks: [{ id: 'coros_1' }, { id: 'own' }], runExcluded: [{ id: 'coros_1' }] });
  var p = link('u-a'); calls = [];
  eq('one deleted', await c.disconnectCoros(as('u-a')), { deleted: 1 });
  eq('both tokens revoked', calls, ['revoke ' + p.refreshToken, 'revoke ' + p.accessToken]);
  eq('own and Strava runs stay', runIds('u-a'), ['own', 's']);
  eq('notes on COROS runs gone', [doc('users/u-a').runLeverMarks, doc('users/u-a').runExcluded], [[{ id: 'own' }], []]);
  eq('link gone, the other account untouched', [link('u-a'), maps(), runIds('u-b')], [undefined, ['u-b'], ['coros_2']]);
  coros.revokeStatus = 500;
  eq('COROS down: still deleted here', [await c.disconnectCoros(as('u-b')), maps()], [{ deleted: 1 }, []]);
});

section('a disconnect during a sync leaves no run behind', async function () {
  reset(); await connect('u-a'); coros.runs = days(2);
  coros.onFile = async function () { coros.onFile = null; await c.disconnectCoros(as('u-a')); };
  await c.corosPoll();
  eq('nothing stored after', [runIds('u-a'), link('u-a'), count('file')], [[], undefined, 1]);

  reset(); await connect('u-a'); patchLink('u-a', { expiresAt: 1 });
  spies.token = async function () { spies.token = null; await c.disconnectCoros(as('u-a')); };
  await c.corosPoll();
  eq('tokens renewed meanwhile are revoked, not stored', [link('u-a'), calls.indexOf('revoke ref-' + tokenSeq) >= 0], [undefined, true]);
});

section('a purge that fails part-way is finished by the poll', async function () {
  reset(); await connect('u-a'); seedRun('u-a', 'coros_1', 'coros', 1);
  var real = DocRef.prototype.delete;
  DocRef.prototype.delete = function () { DocRef.prototype.delete = real; return Promise.reject(new Error('backend down')); };
  var failed = false; try { await c.disconnectCoros(as('u-a')); } catch (e) { failed = true; }
  eq('failed, marked ending', [failed, link('u-a').ending], [true, true]);
  coros.runs = days(1); await c.corosPoll();
  eq('finished, nothing new stored', [runIds('u-a'), link('u-a'), maps()], [[], undefined, []]);
});

section('account deletion ends the link first', async function () {
  reset(); await connect('u-a'); calls = [];
  eq('no warning', await c.endCorosLinkForDeletion('u-a'), null);
  eq('revoked and freed', [count('revoke'), link('u-a'), maps()], [2, undefined, []]);
  eq('never linked', await c.endCorosLinkForDeletion('u-b'), null);
  await connect('u-a'); coros.revokeStatus = 500;
  eq('a warning when COROS refuses', typeof await c.endCorosLinkForDeletion('u-a'), 'string');
  var src = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8'), fn = src.slice(src.indexOf('exports.adminDeleteUser'));
  var at = fn.indexOf('coros.endCorosLinkForDeletion(uid)');
  eq('adminDeleteUser calls it before the wipe', at > 0 && fn.indexOf('db.recursiveDelete(db.collection("users").doc(uid))') > at, true);
});

section('the rules keep clients out', async function () {
  var rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules.txt'), 'utf8');
  ['corosAuth/{state}', 'corosUsers/{key}', 'private/{docId}'].forEach(function (m) {
    eq(m, new RegExp('match /' + m.replace(/[{}]/g, '\\$&') + ' \\{\\s*allow read, write: if false;').test(rules), true);
  });
  ['corosConnected', 'corosReconnect', 'corosConnectedAt', 'corosDisconnectedAt'].forEach(function (f) {
    eq(f + ' protected', rules.slice(rules.indexOf('function protectedUserFields'), rules.indexOf('function isPlainNewUser')).indexOf("'" + f + "'") > 0, true);
  });
});

(async function () {
  for (var i = 0; i < sections.length; i++) {
    say(sections[i][0]);
    try { await sections[i][1](); } catch (e) { failures++; checks++; say('  FAIL threw: ' + (e && e.stack || e)); }
  }
  say('\n' + checks + ' checks, ' + failures + ' failed');
  if (failures) process.exit(1);
})();
