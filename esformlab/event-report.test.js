// ════════════════════════════════════════════════════════════════
// esformlab/event-report.test.js
//
// The page side of event reports (event-report.js): its messages, the
// request it sends, the result text, and that the page has every
// element and helper it uses. Run with plain node:
//
//   node esformlab/event-report.test.js
//
// All values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), path = require('path');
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

console.log('auth messages');
eq('closing the Google window says nothing', ev.eflEventAuthMessage('auth/popup-closed-by-user'), '');
eq('a second popup request says nothing', ev.eflEventAuthMessage('auth/cancelled-popup-request'), '');
ok('email taken points to Sign in', ev.eflEventAuthMessage('auth/email-already-in-use').indexOf('Sign in instead') !== -1);
ok('weak password names the length', ev.eflEventAuthMessage('auth/weak-password').indexOf('6 characters') !== -1);
eq('wrong password and unknown user read the same', ev.eflEventAuthMessage('auth/wrong-password'), ev.eflEventAuthMessage('auth/user-not-found'));
eq('the newer invalid-credential code too', ev.eflEventAuthMessage('auth/invalid-credential'), ev.eflEventAuthMessage('auth/wrong-password'));
ok('popup blocked', ev.eflEventAuthMessage('auth/popup-blocked').indexOf('pop-ups') !== -1);
ok('anything else: a retry message', ev.eflEventAuthMessage('auth/odd').length > 0);
ok('no message is empty except the cancels', ['auth/invalid-email', 'auth/missing-password', 'auth/too-many-requests', 'auth/network-request-failed', 'auth/account-exists-with-different-credential', undefined]
  .every(function (c) { return ev.eflEventAuthMessage(c).length > 0; }));

console.log('send errors');
ok('not the admin', ev.eflEventSendError({ code: 'functions/permission-denied' }).indexOf('admin') !== -1);
eq('a stale sign-in: the server message', ev.eflEventSendError({ code: 'functions/unauthenticated', message: 'Ask them to sign in again.' }), 'Ask them to sign in again.');
eq('no email on the account: the server message', ev.eflEventSendError({ code: 'failed-precondition', message: 'No email.' }), 'No email.');
eq('internal: retry with the reason', ev.eflEventSendError({ code: 'functions/internal', message: 'Could not save.' }), 'Could not send the report. Please try again. (Could not save.)');
eq('network: retry', ev.eflEventSendError(new Error('offline')), 'Could not send the report. Please try again.');

console.log('request');
var req = ev.eflEventRequest({
  idToken: 'tok', runnerName: '  Jamie Test ', eventName: ' Spring 5K ', sessionDate: '2026-12-03',
  sex: 'female', noFront: true, phases: { l_foot: {} }, savedPhases: { l_foot: { t: 1 } }, issues: { overstriding: {} },
  images: { l_foot: 'data:image/jpeg;base64,AA' }, tzOffsetMin: 420,
});
eq('the callable payload', req, {
  runnerIdToken: 'tok', runnerName: 'Jamie Test', eventName: 'Spring 5K', sessionDate: '2026-12-03',
  selectedSex: 'female', noFront: true, phases: { l_foot: {} }, savedPhases: { l_foot: { t: 1 } },
  lastIssues: { overstriding: {} }, images: { l_foot: 'data:image/jpeg;base64,AA' }, tzOffsetMin: 420,
});
var r2 = ev.eflEventRequest({ idToken: 't', sessionDate: '12/03/2026', runnerName: 'x'.repeat(200) });
eq('bad date dropped, names capped, defaults', [r2.sessionDate, r2.runnerName.length, r2.eventName, r2.noFront, r2.images], ['', 80, '', false, {}]);

console.log('result text');
var t = ev.eflEventResultText({ email: 'jamie@example.test', newAccount: true, emailed: 'sent' });
eq('sent', [t.ok, t.title], [true, 'Report sent to jamie@example.test']);
ok('sent: account set up, signed out', t.body.indexOf('account is set up') !== -1 && t.body.indexOf('signed out') !== -1);
var t2 = ev.eflEventResultText({ email: 'jamie@example.test', newAccount: false, emailed: 'failed' });
ok('failed: download it and send it yourself', !t2.ok && t2.body.indexOf('Download the PDF') !== -1 && t2.body.indexOf('jamie@example.test') !== -1);
ok('existing account wording', t2.body.indexOf('saved to their account') !== -1);
eq('not configured reads as not sent', ev.eflEventResultText({ emailed: 'not_configured' }).ok, false);

console.log('the page has what the script uses');
var html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
var src = fs.readFileSync(path.join(__dirname, 'event-report.js'), 'utf8');
var ids = {};
src.replace(/eflEventEl\('([^']+)'\)/g, function (m, id) { ids[id] = true; });
Object.keys(ids).forEach(function (id) { ok('#' + id + ' in index.html', html.indexOf('id="' + id + '"') !== -1); });
ok('loaded after the page scripts', /<script src="gait-engine\.js[^"]*"><\/script>\s*<script src="event-report\.js\?v=\d+"><\/script>/.test(html));
var pageJs = html + fs.readFileSync(path.join(__dirname, 'saved-analyses.js'), 'utf8');
['capturePhaseImages', 'eflPhasePayload', 'eflBuildSavedPhases', 'eflLocalISODate'].forEach(function (fn) {
  ok('page defines ' + fn, new RegExp('function ' + fn + '\\s*\\(').test(pageJs));
});
['eflEventOpen', 'eflEventClose', 'eflEventGoogle', 'eflEventEmail', 'eflEventSetMode', 'eflEventRetry'].forEach(function (fn) {
  ok('handler ' + fn + ' defined', new RegExp('function ' + fn + '\\s*\\(').test(src));
});
var card = html.slice(html.indexOf('id="event-send-card"') - 80, html.indexOf('id="event-send-card"') + 120);
ok('the card starts hidden', /id="event-send-card"[^>]*hidden/.test(card));
ok('the card sits inside the save section', html.indexOf('id="save-section"') < html.indexOf('id="event-send-card"') &&
  html.indexOf('id="event-send-card"') < html.indexOf('id="report-section"'));
ok('Google always shows the account chooser', src.indexOf("prompt: 'select_account'") !== -1);
ok('the runner sign-in is never persisted', src.indexOf('Persistence.NONE') !== -1);
ok('the runner sign-in is its own app', src.indexOf("firebase.initializeApp(firebase.app().options, EFL_EVENT_APP)") !== -1);

console.log('\n' + checks + ' checks, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
