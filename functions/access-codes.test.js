// ════════════════════════════════════════════════════════════════
// functions/access-codes.test.js
//
// esFormLab access codes (functions/access-codes.js) over the in-memory
// Firestore in fake-firestore.js:
//   - codes are case-insensitive, spaces ignored; generated codes avoid
//     look-alike characters;
//   - only the admin makes, lists and turns off codes;
//   - redeeming: wrong, expired, turned off, fully used, already redeemed,
//     "you already have access" (which uses nothing up); one redemption per
//     account per code; the cap holds when many redeem at once; failed tries
//     are throttled per account; a code the admin types is at least as long
//     as a generated one, and an older short code still redeems;
//   - spending: one credit unlocks one saved analysis; again on the same
//     analysis uses nothing; a second analysis needs a second credit; a
//     credit lapses 30 days after redemption; pass holders never spend;
//   - the PDF gate: a payload unlocks only when it is the analysis a spent
//     credit holds, whether it comes from the live page or the saved doc,
//     and not after the numbers change; three made-up analyses keep the
//     fingerprints pinned in access-codes-pins.js (spent credits hold them);
//   - index.js asks the gate only for callers without a pass, exports the
//     callables, deletes credits with the account; the rules keep codes,
//     credits and tries server-only.
// Run with plain node:
//
//   node functions/access-codes.test.js
//
// All ids, codes and values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs');
var path = require('path');
var ff = require('./fake-firestore');

function HttpsError(code, message) { this.code = code; this.message = message; }
var firestoreFn = function () { return ff.db; };
firestoreFn.Timestamp = ff.Timestamp;
firestoreFn.FieldValue = ff.FieldValue;
var fakes = {
  'firebase-admin': { firestore: firestoreFn },
  'firebase-functions/v2/https': { onCall: function (opts, fn) { fn.opts = opts; return fn; }, HttpsError: HttpsError },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var ac = require('./access-codes');
Module._load = realLoad;
var pins = require('./access-codes-pins');

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
async function rejects(label, p, code) {
  try { await p; checks++; failures++; console.log('  FAIL ' + label + ': did not throw'); }
  catch (e) { eq(label, e && e.code, code); }
}

var DAY = 24 * 3600 * 1000;
var T0 = Date.UTC(2026, 11, 11, 18, 0, 0);
var ADMIN = ac.ADMIN_UID;
var store = ff.store;
function doc(p) { return store.get(p); }
function ms(v) { return v && v.toMillis ? v.toMillis() : v; }
function reset() { store.clear(); }
// Who has a pass, an admin grant or Full Access (verifyActivePass in index.js).
var withAccess = new Set();
ac.setFullAccessCheck(async function (uid) { return uid === ADMIN || withAccess.has(uid); });

// ── A made-up analysis in the two shapes the server sees ──
// live(): what the page's PDF request sends for a live analysis (every metric,
// front/back readings as metrics too, side labels, a no-pose phase left out).
// saved(): the users/{uid}/analyses doc the page writes for the same analysis.
function issues(seed) {
  return {
    overstriding: { detected: true, severity: 'mild', details: 'Lead foot ' + (0.2 + seed).toFixed(2) + ' ahead', measured: true,
      sideSev: { L: 'mild', R: null }, sideMeasured: { L: true, R: true }, sideTagLabel: 'side', extra: 'dropped' },
    hipDrop: { detected: false, severity: null, details: '', measured: true, views: { L: 'back', R: 'back' } },
    armsCrossing: { detected: false, severity: null, details: '', measured: true },
    torsoPosition: { detected: true, severity: 'notable', details: 'Upright', cueKey: 'torsoUpright', measured: true },
    armAngle: { detected: false, severity: null, details: '', measured: true },
    kneeValgus: { detected: false, severity: null, details: '', measured: false },
  };
}
function fb(seed) {
  return { hipDrop: 3.1 + seed, hipDropAbs: 3.1 + seed, hipDropDeg: 4.2, lWristCross: 0.02, rWristCross: -0.01,
    lKneeValgus: 0.1, rKneeValgus: 0.12, lKneeValgusDeg: 5.5, rKneeValgusDeg: 6.25, avgConfidence: 0.81,
    stanceSide: 'left', hipDropRef: 'tilt-corrected' };
}
function sideAll(seed) {
  return { trunk: 6.4 + seed, lKnee: 151.2, rKnee: 149.9, lHip: 170.1, rHip: 168.3, lElbow: 80.5, rElbow: 82.25,
    lFoot: 0.21, rFoot: 0.19, plantKnee: 140.5, plantHip: 172.75, leadKnee: 160.125, leadHip: 150.5, leadFoot: 0.2 + seed,
    trailHip: 195.5, nearElbow: 79.5, nearElbowSide: 'L', leadSide: 'L', trailSide: 'R', plantSide: 'R' };
}
var RELEVANT = {
  l_foot: ['trunk', 'leadKnee', 'leadHip', 'leadFoot', 'nearElbow'], r_foot: ['trunk', 'leadKnee', 'leadHip', 'leadFoot', 'nearElbow'],
  l_toe: ['trunk', 'leadHip', 'trailHip', 'nearElbow'], r_toe: ['trunk', 'leadHip', 'trailHip', 'nearElbow'],
  mid: ['trunk', 'plantKnee', 'plantHip', 'nearElbow'],
};
function pick(o, keys) { var out = {}; keys.forEach(function (k) { if (o[k] !== undefined) out[k] = o[k]; }); return out; }
function live(seed, opts) {
  opts = opts || {};
  var phases = {};
  Object.keys(RELEVANT).forEach(function (k) {
    phases[k] = { metrics: sideAll(seed) };
    if (k === 'mid') phases[k].sideView = true;   // the page sends sideView only when it is a boolean
  });
  if (!opts.noFront) {
    phases.mid_front_l = { metrics: fb(seed) }; phases.mid_front_r = { metrics: fb(seed) };
  }
  phases.mid_back_l = { metrics: fb(seed) };
  // mid_back_r had no pose: the page sends nothing for it
  return { athleteName: 'Runner A', sessionName: 'Runner A', sessionDate: '2026-12-11', selectedSex: 'female',
    phases: phases, lastIssues: issues(seed), images: { l_foot: 'data:image/jpeg;base64,AAAA' }, noFront: !!opts.noFront, tzOffsetMin: 420 };
}
function saved(seed, opts) {
  opts = opts || {};
  var phases = {};
  Object.keys(RELEVANT).forEach(function (k) {
    phases[k] = { t: 1.25, detected: true, quality: 'strong', metrics: pick(sideAll(seed), RELEVANT[k]) };
    if (k === 'mid') phases[k].sideView = true;
  });
  if (!opts.noFront) {
    phases.mid_front_l = { t: 2, detected: true, quality: 'fair', frontBackMetrics: fb(seed) };
    phases.mid_front_r = { t: 2.5, detected: true, quality: 'fair', frontBackMetrics: fb(seed) };
  }
  phases.mid_back_l = { t: 3, detected: true, quality: 'weak', frontBackMetrics: fb(seed) };
  phases.mid_back_r = { t: 3.5, detected: true, quality: null };   // no pose: no readings
  // The page stores lastIssues as it is; Firestore keeps every field.
  return { name: 'Runner A', date: '2026-12-11', sex: 'female', noFront: !!opts.noFront, phases: phases, issues: issues(seed) };
}
function putAnalysis(uid, id, d) { store.set('users/' + uid + '/analyses/' + id, JSON.parse(JSON.stringify(d))); }
function putCode(code, fields) {
  store.set('accessCodes/' + code, Object.assign({ code: code, note: '', maxRedemptions: 100, redeemBy: ff.Timestamp.fromMillis(T0 + 7 * DAY),
    active: true, redemptions: 0, spent: 0, createdAt: ff.Timestamp.fromMillis(T0 - DAY) }, fields || {}));
}

async function main() {
  // ── 1. codes as typed ──
  eq('upper case', ac.normalizeCode('podcast'), 'PODCAST');
  eq('spaces dropped', ac.normalizeCode('  pod cast-26 '), 'PODCAST-26');
  eq('too short', ac.normalizeCode('ab'), null);
  eq('too long', ac.normalizeCode('A'.repeat(33)), null);
  eq('symbols refused', ac.normalizeCode('POD/CAST'), null);
  eq('a path is refused', ac.normalizeCode('../users'), null);
  eq('not a string', ac.normalizeCode(42), null);
  var gen = ac.generateCode();
  ok('generated: 8 characters, no look-alikes', /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/.test(gen), gen);
  ok('generated codes differ', ac.generateCode() !== ac.generateCode());

  // The admin uid is the one index.js and the rules use.
  var idx = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  var rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules.txt'), 'utf8');
  ok('ADMIN_UID matches index.js', idx.indexOf('const ADMIN_UID = "' + ADMIN + '"') !== -1);
  ok('ADMIN_UID matches the rules', rules.indexOf('request.auth.uid == "' + ADMIN + '"') !== -1);

  // ── 2. the admin makes codes ──
  reset();
  await rejects('make: signed out', ac.adminCreateAccessCode({ data: {} }), 'unauthenticated');
  await rejects('make: not the admin', ac.adminCreateAccessCode({ auth: { uid: 'u-athlete' }, data: { code: 'X1X', redeemBy: Date.now() + DAY, maxRedemptions: 5 } }), 'permission-denied');
  eq('nothing made by a refused call', store.size, 0);
  var made = await ac.createCode({ code: ' pod-Show ', redeemBy: T0 + 10 * DAY, maxRedemptions: 50, note: 'The Long Run podcast' }, T0);
  eq('typed code kept, upper case', made, { code: 'POD-SHOW' });
  var c = doc('accessCodes/POD-SHOW');
  eq('code doc', { code: c.code, note: c.note, max: c.maxRedemptions, by: ms(c.redeemBy), active: c.active, r: c.redemptions, s: c.spent },
    { code: 'POD-SHOW', note: 'The Long Run podcast', max: 50, by: T0 + 10 * DAY, active: true, r: 0, s: 0 });
  await rejects('same code again', ac.createCode({ code: 'pod-show', redeemBy: T0 + DAY, maxRedemptions: 1 }, T0), 'already-exists');
  eq('the first is untouched', doc('accessCodes/POD-SHOW').maxRedemptions, 50);
  var g = await ac.createCode({ code: '', redeemBy: T0 + DAY, maxRedemptions: 1 }, T0);
  ok('no code typed: one generated', /^[A-Z2-9]{8}$/.test(g.code) && store.has('accessCodes/' + g.code), g);
  await rejects('redeem-by in the past', ac.createCode({ redeemBy: T0 - 1, maxRedemptions: 1 }, T0), 'invalid-argument');
  await rejects('redeem-by years out', ac.createCode({ redeemBy: T0 + 800 * DAY, maxRedemptions: 1 }, T0), 'invalid-argument');
  await rejects('max 0', ac.createCode({ redeemBy: T0 + DAY, maxRedemptions: 0 }, T0), 'invalid-argument');
  await rejects('max not whole', ac.createCode({ redeemBy: T0 + DAY, maxRedemptions: 2.5 }, T0), 'invalid-argument');
  await rejects('max as text', ac.createCode({ redeemBy: T0 + DAY, maxRedemptions: '5' }, T0), 'invalid-argument');
  await rejects('bad code text', ac.createCode({ code: 'no/slashes', redeemBy: T0 + DAY, maxRedemptions: 5 }, T0), 'invalid-argument');
  // Typed codes are at least as long as a generated one: free accounts make a
  // short code easy to sweep (37^3 = 50,653 codes at six tries per account per
  // half hour).
  eq('a typed code is at least the generated length', [ac.NEW_CODE_MIN, ac.GEN_LENGTH], [8, 8]);
  await rejects('3 characters: refused', ac.createCode({ code: 'tbr', redeemBy: T0 + DAY, maxRedemptions: 5 }, T0), 'invalid-argument');
  await rejects('7 characters: refused', ac.createCode({ code: 'podcast', redeemBy: T0 + DAY, maxRedemptions: 5 }, T0), 'invalid-argument');
  await rejects('7 after spaces are dropped: refused', ac.createCode({ code: ' pod cast ', redeemBy: T0 + DAY, maxRedemptions: 5 }, T0), 'invalid-argument');
  ok('... nothing made', !store.has('accessCodes/TBR') && !store.has('accessCodes/PODCAST'));
  var tooShort = null;
  try { await ac.createCode({ code: 'run-26', redeemBy: T0 + DAY, maxRedemptions: 5 }, T0); } catch (e) { tooShort = e.message; }
  eq('... the admin is told the length', tooShort, 'A code you type is 8 to 32 letters, digits or hyphens.');
  eq('8 characters: made', await ac.createCode({ code: 'podcast1', redeemBy: T0 + DAY, maxRedemptions: 5 }, T0), { code: 'PODCAST1' });
  eq('32 characters: made', (await ac.createCode({ code: 'A'.repeat(32), redeemBy: T0 + DAY, maxRedemptions: 5 }, T0)).code.length, 32);
  var viaCall = await ac.adminCreateAccessCode({ auth: { uid: ADMIN }, data: { code: 'calltest', redeemBy: Date.now() + DAY, maxRedemptions: 3 } });
  eq('the admin callable makes one', viaCall, { code: 'CALLTEST' });

  // ── 3. redeeming ──
  reset(); withAccess.clear();
  putCode('PODCAST', { maxRedemptions: 2 });
  await rejects('redeem: signed out', ac.redeemAccessCode({ data: { code: 'PODCAST' } }), 'unauthenticated');
  eq('wrong code', await ac.redeem('u1', 'NOPE', T0), { status: 'wrong' });
  eq('a failed try is counted', doc('accessCodeAttempts/u1').failures, [T0]);
  var r1 = await ac.redeem('u1', 'podcast', T0 + 1000);
  eq('redeemed, case-insensitive', r1, { status: 'redeemed', code: 'PODCAST', expiresAt: T0 + 1000 + 30 * DAY });
  var cr = doc('accessCredits/PODCAST__u1');
  eq('credit doc', { uid: cr.uid, code: cr.code, at: ms(cr.redeemedAt), exp: ms(cr.expiresAt), spent: cr.spentAt, a: cr.analysisId, fp: cr.fingerprint },
    { uid: 'u1', code: 'PODCAST', at: T0 + 1000, exp: T0 + 1000 + 30 * DAY, spent: null, a: null, fp: null });
  eq('count 1', doc('accessCodes/PODCAST').redemptions, 1);
  eq('same account again', await ac.redeem('u1', 'PODCAST', T0 + 2000), { status: 'already-redeemed' });
  eq('count still 1', doc('accessCodes/PODCAST').redemptions, 1);
  eq('already redeemed is not a failed try', doc('accessCodeAttempts/u1').failures.length, 1);
  withAccess.add('u-pass');
  eq('a pass holder: already has access', await ac.redeem('u-pass', 'PODCAST', T0), { status: 'has-access' });
  ok('... and uses nothing', !store.has('accessCredits/PODCAST__u-pass') && doc('accessCodes/PODCAST').redemptions === 1);
  ok('... and is no failed try', !store.has('accessCodeAttempts/u-pass'));
  eq('the admin (also when acting as someone): has access', await ac.redeem(ADMIN, 'PODCAST', T0), { status: 'has-access' });
  eq('second account', (await ac.redeem('u2', 'PODCAST', T0)).status, 'redeemed');
  eq('third account: fully used', await ac.redeem('u3', 'PODCAST', T0), { status: 'full' });
  eq('count stops at the cap', doc('accessCodes/PODCAST').redemptions, 2);
  ok('no credit for the third', !store.has('accessCredits/PODCAST__u3'));
  putCode('OLD', { redeemBy: ff.Timestamp.fromMillis(T0 - 1) });
  eq('past redeem-by: expired', await ac.redeem('u4', 'OLD', T0), { status: 'expired' });
  putCode('OFF', { active: false });
  eq('turned off: expired', await ac.redeem('u4', 'OFF', T0), { status: 'expired' });
  eq('not a code at all: wrong', await ac.redeem('u4', '!!', T0), { status: 'wrong' });
  eq('u4 has three failed tries', doc('accessCodeAttempts/u4').failures.length, 3);
  putCode('TBR');
  eq('a 3-character code made before the 8-character minimum still redeems', (await ac.redeem('u4', 'tbr', T0)).status, 'redeemed');

  // The cap holds when many accounts redeem at the same moment.
  putCode('RUSH', { maxRedemptions: 3 });
  var rush = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (i) { return ac.redeem('rush' + i, 'rush', T0); }));
  eq('3 redeemed of 10', rush.filter(function (r) { return r.status === 'redeemed'; }).length, 3);
  eq('7 fully used', rush.filter(function (r) { return r.status === 'full'; }).length, 7);
  eq('count is 3', doc('accessCodes/RUSH').redemptions, 3);
  eq('3 credits', Array.from(store.keys()).filter(function (k) { return k.indexOf('accessCredits/RUSH__') === 0; }).length, 3);
  // One account pressing twice at once gets one credit.
  putCode('TWICE');
  var twice = await Promise.all([ac.redeem('u5', 'TWICE', T0), ac.redeem('u5', 'TWICE', T0)]);
  eq('double press: one redeemed, one already', twice.map(function (r) { return r.status; }).sort(), ['already-redeemed', 'redeemed']);
  eq('double press: counted once', doc('accessCodes/TWICE').redemptions, 1);

  // Throttle: FAIL_LIMIT failed tries in the window, then even a right code waits.
  putCode('RIGHT');
  for (var i = 0; i < ac.FAIL_LIMIT; i++) await ac.redeem('u6', 'GUESS' + i, T0 + i * 1000);
  var th = await ac.redeem('u6', 'RIGHT', T0 + 10000);
  eq('throttled', th.status, 'throttled');
  eq('wait until the first failure leaves the window', th.retryAfterSec, Math.ceil((ac.FAIL_WINDOW_MS - 10000) / 1000));
  ok('throttled: nothing redeemed', !store.has('accessCredits/RIGHT__u6'));
  eq('a throttled try is not counted again', doc('accessCodeAttempts/u6').failures.length, ac.FAIL_LIMIT);
  eq('another account is not throttled', (await ac.redeem('u7', 'RIGHT', T0 + 10000)).status, 'redeemed');
  eq('after the window: works', (await ac.redeem('u6', 'RIGHT', T0 + ac.FAIL_WINDOW_MS + 1)).status, 'redeemed');

  // ── 4. spending a credit ──
  reset(); withAccess.clear();
  putCode('PODCAST'); putCode('SECOND');
  putAnalysis('u1', 'a1', saved(0));
  putAnalysis('u1', 'a2', saved(1));
  eq('no credit yet', await ac.spend('u1', 'a1', T0), { status: 'no-credit' });
  await ac.redeem('u1', 'PODCAST', T0);
  await rejects('spend: signed out', ac.spendAccessCredit({ data: { analysisId: 'a1' } }), 'unauthenticated');
  await rejects('spend: no analysis id', ac.spend('u1', '', T0), 'invalid-argument');
  await rejects('spend: a path for an id', ac.spend('u1', '../a1', T0), 'invalid-argument');
  await rejects('spend: missing analysis', ac.spend('u1', 'nope', T0), 'not-found');
  await rejects("spend: someone else's analysis id", ac.spend('u2', 'a1', T0), 'not-found');
  putAnalysis('u1', 'empty', { name: 'x', phases: {}, issues: {} });
  await rejects('spend: an analysis without a report', ac.spend('u1', 'empty', T0), 'failed-precondition');
  withAccess.add('u1');
  eq('pass holder: has access, credit kept', await ac.spend('u1', 'a1', T0), { status: 'has-access' });
  eq('... credit still unused', doc('accessCredits/PODCAST__u1').spentAt, null);
  withAccess.delete('u1');
  eq('spent', await ac.spend('u1', 'a1', T0 + 5000), { status: 'spent', code: 'PODCAST', fingerprint: ac.fingerprintSavedDoc(saved(0)) });
  cr = doc('accessCredits/PODCAST__u1');
  eq('credit holds the analysis', { at: ms(cr.spentAt), a: cr.analysisId, ids: cr.analysisIds, fp: cr.fingerprint },
    { at: T0 + 5000, a: 'a1', ids: ['a1'], fp: ac.fingerprintSavedDoc(saved(0)) });
  eq('code counts the spend', doc('accessCodes/PODCAST').spent, 1);
  eq('same analysis again: already unlocked, nothing spent', await ac.spend('u1', 'a1', T0 + 6000), { status: 'unlocked', code: 'PODCAST', fingerprint: ac.fingerprintSavedDoc(saved(0)) });
  eq('... still one spend', doc('accessCodes/PODCAST').spent, 1);
  eq('another analysis: no credit left', await ac.spend('u1', 'a2', T0), { status: 'no-credit' });
  // The same analysis saved a second time is the same analysis.
  putAnalysis('u1', 'a1copy', saved(0));
  eq('a second save of it: unlocked', (await ac.spend('u1', 'a1copy', T0)).status, 'unlocked');
  eq('... and named on the credit', doc('accessCredits/PODCAST__u1').analysisIds, ['a1', 'a1copy']);
  eq('... still one spend', doc('accessCodes/PODCAST').spent, 1);
  // A second code gives a second credit.
  await ac.redeem('u1', 'SECOND', T0);
  eq('second credit spent on the other analysis', (await ac.spend('u1', 'a2', T0)).code, 'SECOND');
  // The credit that lapses first is used first; a lapsed one never.
  reset(); putCode('EARLY'); putCode('LATE');
  putAnalysis('u8', 'x', saved(0));
  await ac.redeem('u8', 'LATE', T0 + DAY);
  await ac.redeem('u8', 'EARLY', T0);
  eq('the one lapsing first', (await ac.spend('u8', 'x', T0 + 2 * DAY)).code, 'EARLY');
  reset(); putCode('LAPSE');
  putAnalysis('u9', 'x', saved(0));
  await ac.redeem('u9', 'LAPSE', T0);
  eq('day 30 minus a second: still good', (await ac.spend('u9', 'x', T0 + 30 * DAY - 1000)).status, 'spent');
  reset(); putCode('LAPSE');
  putAnalysis('u9', 'x', saved(0));
  await ac.redeem('u9', 'LAPSE', T0);
  eq('30 days on: lapsed', await ac.spend('u9', 'x', T0 + 30 * DAY), { status: 'no-credit' });
  eq('a lapsed credit cannot be redeemed afresh', await ac.redeem('u9', 'LAPSE', T0 + 30 * DAY), { status: 'already-redeemed' });
  // Two spends at once from one credit: one spends, the other finds it used.
  reset(); putCode('ONE');
  putAnalysis('u10', 'p', saved(0)); putAnalysis('u10', 'q', saved(1));
  await ac.redeem('u10', 'ONE', T0);
  var both = await Promise.all([ac.spend('u10', 'p', T0), ac.spend('u10', 'q', T0)]);
  eq('two analyses at once: one spent', both.map(function (r) { return r.status; }).sort(), ['no-credit', 'spent']);
  eq('code counts one spend', doc('accessCodes/ONE').spent, 1);

  // ── 5. the analysis fingerprint ──
  eq('live page and saved doc: the same fingerprint', ac.fingerprintPayload(live(0)), ac.fingerprintSavedDoc(saved(0)));
  eq('without a front clip too', ac.fingerprintPayload(live(0, { noFront: true })), ac.fingerprintSavedDoc(saved(0, { noFront: true })));
  // The saved doc reopened: the page cleans it and sends its phases as they are, sideView true by default.
  var reopened = saved(0);
  var rp = {};
  Object.keys(reopened.phases).forEach(function (k) {
    var p = reopened.phases[k];
    if (p.metrics) rp[k] = { metrics: p.metrics, sideView: true };
    else if (p.frontBackMetrics) rp[k] = { frontBackMetrics: p.frontBackMetrics };
  });
  eq('reopened session: the same fingerprint',
    ac.fingerprintPayload({ phases: rp, lastIssues: reopened.issues, selectedSex: 'female', noFront: false }), ac.fingerprintSavedDoc(saved(0)));
  var named = live(0); named.athleteName = 'Someone else'; named.sessionDate = '2020-01-01'; named.images = {};
  eq('names, dates and images are not part of it', ac.fingerprintPayload(named), ac.fingerprintPayload(live(0)));
  ok('another analysis differs', ac.fingerprintPayload(live(1)) !== ac.fingerprintPayload(live(0)));
  var oneNum = live(0); oneNum.phases.mid.metrics.plantKnee += 0.001;
  ok('one angle changed differs', ac.fingerprintPayload(oneNum) !== ac.fingerprintPayload(live(0)));
  var sexed = live(0); sexed.selectedSex = 'male';
  ok('other grading sex differs', ac.fingerprintPayload(sexed) !== ac.fingerprintPayload(live(0)));
  var iss = live(0); iss.lastIssues.hipDrop.detected = true; iss.lastIssues.hipDrop.severity = 'notable';
  ok('another finding differs', ac.fingerprintPayload(iss) !== ac.fingerprintPayload(live(0)));
  var notSide = live(0); notSide.phases.mid.sideView = false;
  ok('a frame that is not a side view differs', ac.fingerprintPayload(notSide) !== ac.fingerprintPayload(live(0)));
  var extraFront = live(0, { noFront: true }); extraFront.phases.mid_front_l = { metrics: fb(5) };
  eq('front phases ignored without a front clip', ac.fingerprintPayload(extraFront), ac.fingerprintPayload(live(0, { noFront: true })));
  var junk = live(0); junk.phases.l_foot.metrics.lKnee = 999; junk.phases.mid_back_l.metrics.junk = 5;
  eq('readings the report does not use are not part of it', ac.fingerprintPayload(junk), ac.fingerprintPayload(live(0)));
  ok('an empty payload has its own fingerprint', ac.fingerprintPayload({}) !== ac.fingerprintPayload(live(0)));
  // Pinned: a spent credit stores only this hash, so a change here stops every spent
  // credit's PDF. The values are what the code gave on 2026-12-25 (f26c76b).
  var GOLDEN = {
    athleteName: 'Made-up Runner', sessionName: 'Made-up Runner', sessionDate: '2026-01-02', selectedSex: 'male', noFront: false,
    phases: {
      l_foot: { metrics: { trunk: 7.5, leadKnee: 158.25, leadHip: 151, leadFoot: 0.18, nearElbow: 81.5, lKnee: 150, leadSide: 'L', nearElbowSide: 'R' } },
      l_toe: { metrics: { trunk: 8, leadHip: 149.5, trailHip: 194, nearElbow: 80, leadSide: 'R', trailSide: 'L' } },
      mid: { metrics: { trunk: 6.5, plantKnee: 141, plantHip: 171.5, nearElbow: 79, plantSide: 'L' }, sideView: true },
      mid_front_l: { metrics: { hipDrop: 2.5, hipDropAbs: 2.5, hipDropDeg: 3.75, lWristCross: 0.01, rWristCross: -0.02, lKneeValgusDeg: 4.5, rKneeValgusDeg: 5, avgConfidence: 0.8, stanceSide: 'left', hipDropRef: 'trunk' } },
      mid_back_r: { frontBackMetrics: { hipDrop: 1.5, hipDropDeg: 2.25, rKneeValgusDeg: 6.5, stanceSide: 'right', hipDropRef: 'tilt-corrected' } },
    },
    lastIssues: {
      overstriding: { detected: true, severity: 'mild', details: 'Lead foot ahead', measured: true, sideSev: { L: 'mild', R: null }, sideMeasured: { L: true, R: true }, sideTagLabel: 'side' },
      hipDrop: { detected: false, severity: null, details: '', measured: true },
      torsoPosition: { detected: true, severity: 'notable', details: 'Upright', cueKey: 'torsoUpright', measured: true },
    },
  };
  var GOLDEN_FP = '330939181fe5671bf53d889829068f439c2c7c1ccd1a51ab015b425e435c53c3';
  eq('pinned fingerprint of a fixed payload', ac.fingerprintPayload(GOLDEN), GOLDEN_FP);
  eq('pinned fingerprint without a front clip', ac.fingerprintPayload(Object.assign({}, GOLDEN, { noFront: true })),
    'ca65a71bcb7ea70de8e0d233f0485bd6d3129c34dd92a744286ff32b121e97ee');
  eq('pinned fingerprint of the test analysis, live and saved', [ac.fingerprintPayload(live(0)), ac.fingerprintSavedDoc(saved(0))],
    ['01b5108a3bfd83cd08cd2eac452644244aa304b0b0549d859c5f3931a1acf1b9', '01b5108a3bfd83cd08cd2eac452644244aa304b0b0549d859c5f3931a1acf1b9']);
  // The PDF's text caps (index.js parseReportInput) leave the fingerprint alone.
  var texty = JSON.parse(JSON.stringify(GOLDEN));
  texty.athleteName = texty.sessionName = 'N'.repeat(100000);
  texty.phases.l_foot.metrics.leadSide = 'L'.repeat(100000);
  texty.phases.mid.metrics.plantSide = 'left';
  eq('long names and side labels: the same fingerprint', ac.fingerprintPayload(texty), GOLDEN_FP);
  var proto = JSON.parse(JSON.stringify(GOLDEN).replace('"phases":{', '"phases":{"__proto__":{"mid_back_l":{"metrics":{"hipDropDeg":9.9}}},'));
  eq('a phase under "__proto__": the same fingerprint', ac.fingerprintPayload(proto), GOLDEN_FP);
  ok('hasReport: a real one', ac.hasReport(saved(0)));
  ok('hasReport: no phases', !ac.hasReport({ issues: issues(0), phases: {} }));
  ok('hasReport: nothing', !ac.hasReport(null));
  // Pinned hex values (access-codes-pins.js). A spent credit holds only this
  // hash, so a change here revokes the PDF of every credit already spent: keep
  // canonical v: 1, add v: 2 beside it and migrate, never just update the hex.
  pins.CASES.forEach(function (c) {
    eq('pinned fingerprint, ' + c.name, ac.fingerprintPayload(c.payload()), c.fingerprint);
    if (c.saved) eq('pinned fingerprint, ' + c.name + ', saved doc', ac.fingerprintSavedDoc(c.saved()), c.fingerprint);
  });
  eq('canonical form: version 1', ac.canonicalAnalysis().v, 1);

  // ── 6. the PDF gate (generateFormReport for callers without a pass) ──
  reset(); putCode('PODCAST');
  putAnalysis('u1', 'a1', saved(0));
  await ac.redeem('u1', 'PODCAST', T0);
  eq('redeemed but unspent: no PDF', await ac.creditUnlocks('u1', live(0)), null);
  await ac.spend('u1', 'a1', T0);
  eq('spent: the live analysis renders', await ac.creditUnlocks('u1', live(0)), 'PODCAST');
  eq('spent: the reopened one renders',
    await ac.creditUnlocks('u1', { phases: rp, lastIssues: reopened.issues, selectedSex: 'female', noFront: false }), 'PODCAST');
  eq('long after: still renders (a spent credit never lapses)', await ac.creditUnlocks('u1', live(0)), 'PODCAST');
  eq('another analysis: refused', await ac.creditUnlocks('u1', live(1)), null);
  eq('one angle changed: refused', await ac.creditUnlocks('u1', oneNum), null);
  eq('the same analysis from another account: refused', await ac.creditUnlocks('u2', live(0)), null);
  eq('no uid: refused', await ac.creditUnlocks('', live(0)), null);
  // Editing the saved doc after the spend unlocks nothing new.
  putAnalysis('u1', 'a1', saved(3));
  eq('doc rewritten afterwards: its new content is refused', await ac.creditUnlocks('u1', live(3)), null);
  eq('... and spending again does not move the credit', (await ac.spend('u1', 'a1', T0)).status, 'unlocked');
  eq('... the credit keeps the first fingerprint', doc('accessCredits/PODCAST__u1').fingerprint, ac.fingerprintSavedDoc(saved(0)));
  eq('... still refused', await ac.creditUnlocks('u1', live(3)), null);

  // ── 7. the admin's list and the off switch ──
  reset(); withAccess.clear();
  putCode('LIST', { maxRedemptions: 10, note: 'Show' });
  putAnalysis('l1', 'a', saved(0));
  await ac.redeem('l1', 'LIST', T0);            // spent
  await ac.spend('l1', 'a', T0);
  await ac.redeem('l2', 'LIST', T0);            // open
  await ac.redeem('l3', 'LIST', T0 - 31 * DAY); // lapsed (redeemed 31 days ago)
  var list = await ac.listCodes(T0);
  eq('list', list.codes.map(function (x) { return [x.code, x.note, x.active, x.maxRedemptions, x.redemptions, x.spent, x.open, x.lapsed]; }),
    [['LIST', 'Show', true, 10, 3, 1, 1, 1]]);
  await rejects('list: not the admin', ac.adminListAccessCodes({ auth: { uid: 'l1' } }), 'permission-denied');
  await rejects('off: not the admin', ac.adminSetAccessCodeActive({ auth: { uid: 'l1' }, data: { code: 'LIST', active: false } }), 'permission-denied');
  eq('turned off', await ac.adminSetAccessCodeActive({ auth: { uid: ADMIN }, data: { code: 'list', active: false } }), { code: 'LIST', active: false });
  eq('off: new redemptions refused', (await ac.redeem('l4', 'LIST', T0)).status, 'expired');
  putAnalysis('l2', 'b', saved(1));
  eq('off: a credit already redeemed still spends', (await ac.spend('l2', 'b', T0)).status, 'spent');
  await ac.setActive({ code: 'LIST', active: true });
  eq('on again: redeems', (await ac.redeem('l5', 'LIST', T0)).status, 'redeemed');
  await rejects('off: unknown code', ac.setActive({ code: 'NOSUCH', active: false }), 'not-found');
  await rejects('off: no flag', ac.setActive({ code: 'LIST' }), 'invalid-argument');

  // ── 8. index.js and the rules ──
  var gen1 = idx.slice(idx.indexOf('exports.generateFormReport'), idx.indexOf('exports.sendEventReport'));
  ok('generateFormReport asks the credit only without a pass', /if \(!hasPass && !\(await creditUnlocksReport\(uid, request\.data \|\| \{\}\)\)\)/.test(gen1));
  ok('generateFormReport still refuses with the same error', gen1.indexOf('"An active esFormLab pass is required to download the report."') !== -1);
  var send = idx.slice(idx.indexOf('exports.sendEventReport'), idx.indexOf('exports.accountSetup'));
  ok('sendEventReport does not use credits', send.indexOf('creditUnlocks') === -1 && send.indexOf('accessCodes') === -1);
  var cmp = idx.slice(idx.indexOf('exports.generateComparisonReport'), idx.indexOf('exports.listAllUsers'));
  ok('Compare stays behind the pass', cmp.indexOf('creditUnlocks') === -1 && cmp.indexOf('verifyActivePass(uid)') !== -1);
  ok('the credit check falls back on verifyActivePass', idx.indexOf('accessCodes.setFullAccessCheck(verifyActivePass)') !== -1);
  ['redeemAccessCode', 'spendAccessCredit', 'adminCreateAccessCode', 'adminListAccessCodes', 'adminSetAccessCodeActive'].forEach(function (n) {
    ok('index.js exports ' + n, idx.indexOf('exports.' + n + ' = accessCodes.' + n + ';') !== -1);
  });
  var del = idx.slice(idx.indexOf('exports.adminDeleteUser'));
  ok('deleting an account deletes its credits', del.indexOf('db.collection("accessCredits").where("uid", "==", uid)') !== -1);
  ok('... and its failed tries', del.indexOf('db.collection("accessCodeAttempts").doc(uid)') !== -1);
  var rule = function (name) {
    var a = rules.indexOf('match /' + name + '/');
    return a === -1 ? '' : rules.slice(a, rules.indexOf('\n    }', a) + 6);
  };
  ok('rules: codes have no client access', /allow read, write: if false;/.test(rule('accessCodes')));
  ok('rules: tries have no client access', /allow read, write: if false;/.test(rule('accessCodeAttempts')));
  var credRule = rule('accessCredits');
  ok('rules: a user reads only their own credits', /allow read: if request\.auth != null\s*&& resource\.data\.uid == request\.auth\.uid;/.test(credRule), credRule);
  ok('rules: nobody writes credits', /allow write: if false;/.test(credRule));
  ok('rules: before the catch-all', rules.indexOf('match /accessCredits/') < rules.indexOf('match /{document=**}'));

  console.log('access-codes: ' + (checks - failures) + '/' + checks + ' checks passed');
  if (failures) process.exit(1);
}
main().catch(function (e) { console.error(e); process.exit(1); });
