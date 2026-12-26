// ════════════════════════════════════════════════════════════════
// functions/delete-user.test.js
//
// Manage Users' permanent delete (index.js adminDeleteUser), run over the
// in-memory Firestore in fake-firestore.js with stand-ins for Firebase Auth,
// Functions and the Garmin, COROS and pod-file modules:
//   - only the admin deletes, never the admin account, and not while a
//     Stripe subscription is active;
//   - the deleted account's users and customers docs, training plans,
//     notifications addressed to them or sent by them, their coaching
//     requests and the bell items about those, credits and signups go;
//   - so do the admin's bell items about them (athleteUid: form session,
//     in-person and coaching-subscription payments), which carry no
//     senderUid;
//   - so do the admin's esFormLab frame labels (phase_labels) made while
//     acting as them: actingAsUid, or the older ones with their uid as
//     userUid;
//   - other people's docs and labels stay.
// Run with plain node:
//
//   node functions/delete-user.test.js
//
// All ids, emails and names here are made up (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs');
var path = require('path');
var ff = require('./fake-firestore');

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
  checks++;
  try { await p; failures++; console.log('  FAIL ' + label + ': did not throw'); } catch (e) {
    if (e.code !== code) { failures++; console.log('  FAIL ' + label + ': threw ' + e.code + ' ' + e.message); }
  }
}

// The admin uid, read from index.js (never written out here).
var SRC = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
var ADMIN = (/const ADMIN_UID = "([^"]+)"/.exec(SRC) || [])[1];

var store = ff.store;
var db = Object.assign({}, ff.db, {
  // A doc and everything under it.
  recursiveDelete: async function (ref) {
    Array.from(store.keys()).forEach(function (p) { if (p === ref.path || p.indexOf(ref.path + '/') === 0) store.delete(p); });
  },
});
var authDeleted = [];
var calls = [];
var fakes = {
  'firebase-admin': {
    initializeApp: function () {},
    firestore: Object.assign(function () { return db; }, { FieldValue: ff.FieldValue, Timestamp: ff.Timestamp }),
    auth: function () { return { deleteUser: async function (uid) { authDeleted.push(uid); } }; },
    storage: function () { throw new Error('no storage in this test'); },
  },
  'firebase-functions/v2/https': {
    onRequest: function (o, fn) { return fn || o; }, onCall: function (o, fn) { return fn || o; },
    HttpsError: function (c, m) { var e = new Error(m); e.code = c; return e; },
  },
  'firebase-functions/v2/firestore': {
    onDocumentWritten: function (o, fn) { return fn; }, onDocumentCreated: function (o, fn) { return fn; },
  },
  './report-renderer': { renderReport: function () {} },
  './comparison-renderer': { renderComparisonReport: function () {} },
  './garmin': { endGarminLinkForDeletion: async function (uid) { calls.push('garmin ' + uid); return null; } },
  './coros': { endCorosLinkForDeletion: async function (uid) { calls.push('coros ' + uid); return null; } },
  './pod-fits': { deleteFor: async function (uid) { calls.push('podFits ' + uid); return 0; } },
  './es-mcp': { esMcp: function () {} },
  nodemailer: { createTransport: function () { return { sendMail: async function () { throw new Error('no mail in this test'); } }; } },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var index = require('./index');
Module._load = realLoad;
var del = index.adminDeleteUser;

function seed() {
  store.clear();
  var U = 'u_gone', O = 'u_other';
  store.set('users/' + U, { email: 'gone@example.test', displayName: 'Gone Runner' });
  store.set('users/' + U + '/analyses/a1', { name: 'made-up analysis' });
  store.set('users/' + O, { email: 'other@example.test', coachUid: U });
  store.set('customers/' + U, { email: 'gone@example.test' });
  store.set('customers/' + U + '/payments/pi_1', { status: 'succeeded' });
  store.set('trainingPlans/p1', { athleteUid: U });
  store.set('trainingPlans/p2', { athleteUid: O });
  // bell items
  store.set('notifications/to_them', { recipientUid: U, type: 'coach_message' });
  store.set('notifications/from_them', { recipientUid: ADMIN, senderUid: U, type: 'bug_report' });
  store.set('notifications/form_session_paid_pi_1', { recipientUid: ADMIN, type: 'form_session_paid', athleteUid: U, paymentId: 'pi_1', senderEmail: 'gone@example.test', message: 'Gone Runner paid for a one-on-one running form analysis session ($150.00).' });
  store.set('notifications/in_person_paid_pi_2', { recipientUid: ADMIN, type: 'in_person_paid', athleteUid: U, paymentId: 'pi_2' });
  store.set('notifications/coaching_sub_sub_1_x', { recipientUid: ADMIN, type: 'coaching_subscription_changed', athleteUid: U, subscriptionId: 'sub_1' });
  store.set('notifications/new_sub_2', { recipientUid: ADMIN, type: 'new_coaching_subscription', athleteUid: U, subscriptionId: 'sub_2' });
  store.set('notifications/req_item', { recipientUid: 'u_coach', type: 'coaching_request', requestId: 'r1' });
  store.set('notifications/about_other', { recipientUid: ADMIN, type: 'form_session_paid', athleteUid: O, paymentId: 'pi_3' });
  store.set('notifications/other_bug', { recipientUid: ADMIN, senderUid: O, type: 'bug_report' });
  store.set('coachingRequests/r1', { athleteUid: U, coachUid: 'u_coach' });
  store.set('coachingRequests/r2', { athleteUid: O, coachUid: 'u_coach' });
  store.set('accessCredits/c1', { uid: U });
  store.set('accessCodeAttempts/' + U, { n: 1 });
  store.set('gearTesters/' + U, { email: 'gone@example.test' });
  // the admin's frame labels
  store.set('phase_labels/acting', { userUid: ADMIN, userEmail: 'coach@example.test', actingAsUid: U, kps: [{ x: 1, y: 2 }] });
  store.set('phase_labels/old_acting', { userUid: U, userEmail: 'gone@example.test', kps: [{ x: 3, y: 4 }] });
  store.set('phase_labels/admin_own', { userUid: ADMIN, userEmail: 'coach@example.test', kps: [{ x: 5, y: 6 }] });
  store.set('phase_labels/acting_other', { userUid: ADMIN, actingAsUid: O, kps: [{ x: 7, y: 8 }] });
  return U;
}
function has(p) { return store.has(p); }

async function main() {
  ok('index.js has an admin uid', typeof ADMIN === 'string' && ADMIN.length > 0);
  eq('exported', typeof del, 'function');

  // ── who may delete ──
  seed();
  await rejects('signed out', del({ auth: null, data: { uid: 'u_gone' } }), 'unauthenticated');
  await rejects('not the admin', del({ auth: { uid: 'u_other' }, data: { uid: 'u_gone' } }), 'permission-denied');
  await rejects('no uid', del({ auth: { uid: ADMIN }, data: {} }), 'invalid-argument');
  await rejects('the admin account', del({ auth: { uid: ADMIN }, data: { uid: ADMIN } }), 'failed-precondition');
  store.set('customers/u_gone/subscriptions/s1', { status: 'active' });
  await rejects('an active subscription', del({ auth: { uid: ADMIN }, data: { uid: 'u_gone' } }), 'failed-precondition');
  eq('refused: nothing deleted', [has('users/u_gone'), has('phase_labels/acting'), has('notifications/form_session_paid_pi_1'), authDeleted.length], [true, true, true, 0]);

  // ── a deletion ──
  var U = seed();
  store.set('customers/' + U + '/subscriptions/s1', { status: 'canceled' });
  var out = await del({ auth: { uid: ADMIN }, data: { uid: U } });
  eq('done', out && out.success, true);
  eq('links ended and pod files deleted first', calls, ['garmin u_gone', 'coros u_gone', 'podFits u_gone']);
  eq('the Auth account', authDeleted, [U]);
  eq('users and customers docs with their subcollections', [has('users/u_gone'), has('users/u_gone/analyses/a1'), has('customers/u_gone'), has('customers/u_gone/payments/pi_1')], [false, false, false, false]);
  eq('their coach link cleared on their athletes', store.get('users/u_other').coachUid, null);
  eq('their training plan', [has('trainingPlans/p1'), has('trainingPlans/p2')], [false, true]);
  eq('notifications to them and from them', [has('notifications/to_them'), has('notifications/from_them')], [false, false]);
  eq('their coaching request and its bell item', [has('coachingRequests/r1'), has('notifications/req_item'), has('coachingRequests/r2')], [false, false, true]);
  eq('credits, tries and tester signup', [has('accessCredits/c1'), has('accessCodeAttempts/u_gone'), has('gearTesters/u_gone')], [false, false, false]);
  eq('the admin\u2019s bell items about them (athleteUid)', [
    has('notifications/form_session_paid_pi_1'), has('notifications/in_person_paid_pi_2'),
    has('notifications/coaching_sub_sub_1_x'), has('notifications/new_sub_2')], [false, false, false, false]);
  eq('frame labels made while acting as them, new and old', [has('phase_labels/acting'), has('phase_labels/old_acting')], [false, false]);
  eq('other people\u2019s items stay', [has('notifications/about_other'), has('notifications/other_bug'), has('users/u_other')], [true, true, true]);
  eq('the admin\u2019s own labels and labels for someone else stay', [has('phase_labels/admin_own'), has('phase_labels/acting_other')], [true, true]);
  var left = Array.from(store.keys()).filter(function (p) { return JSON.stringify(store.get(p)).indexOf('gone@example.test') !== -1; });
  eq('nothing left holds their email', left, []);

  // ── the header comment says so ──
  var head = SRC.slice(SRC.indexOf('//  adminDeleteUser'), SRC.indexOf('exports.adminDeleteUser'));
  ok('header lists the bell items about them', head.indexOf('athleteUid') !== -1);
  ok('header lists the frame labels', head.indexOf('phase_labels') !== -1);

  console.log('delete-user: ' + (checks - failures) + '/' + checks + ' checks passed');
  if (failures) process.exit(1);
}
main().catch(function (e) { console.error(e); process.exit(1); });
