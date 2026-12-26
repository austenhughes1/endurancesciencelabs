// ════════════════════════════════════════════════════════════════
// esformlab/event-report.test.js
//
// The page side of event reports (event-report.js): the email check,
// its messages, the request it sends, the result text, that the page
// has every element and helper it uses, and that the shared sign-in
// screen (shared/site.js) has the setup panel the report email links
// to. Run with plain node:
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

console.log('email check');
eq('matching, cleaned', ev.eflEventCheckEmail(' Jamie@Example.test ', 'jamie@example.TEST'), { email: 'jamie@example.test' });
eq('empty', ev.eflEventCheckEmail('', '').field, 'ev-email');
eq('not an email', ev.eflEventCheckEmail('jamie@', 'jamie@').field, 'ev-email');
eq('header break', ev.eflEventCheckEmail('a@b.test\nx', 'a@b.test\nx').field, 'ev-email');
var mm = ev.eflEventCheckEmail('jamie@example.test', 'jamei@example.test');
eq('a typo in the second: points at it', mm.field, 'ev-email2');
ok('and says they differ', /don.t match/.test(mm.error));
eq('second left empty', ev.eflEventCheckEmail('jamie@example.test', '').field, 'ev-email2');

console.log('send errors');
ok('not the admin', ev.eflEventSendError({ code: 'functions/permission-denied' }).indexOf('admin') !== -1);
eq('a refused email: the server message', ev.eflEventSendError({ code: 'functions/invalid-argument', message: 'Enter the runner’s email address.' }), 'Enter the runner’s email address.');
eq('disabled account: the server message', ev.eflEventSendError({ code: 'failed-precondition', message: 'Disabled.' }), 'Disabled.');
eq('internal: retry with the reason', ev.eflEventSendError({ code: 'functions/internal', message: 'Could not save.' }), 'Could not send the report. Please try again. (Could not save.)');
eq('network: retry', ev.eflEventSendError(new Error('offline')), 'Could not send the report. Please try again.');

console.log('request');
var req = ev.eflEventRequest({
  email: 'jamie@example.test', runnerName: '  Jamie Test ', eventName: ' Spring 5K ', sessionDate: '2026-12-03',
  sex: 'female', noFront: true, phases: { l_foot: {} }, savedPhases: { l_foot: { t: 1 } }, issues: { overstriding: {} },
  images: { l_foot: 'data:image/jpeg;base64,AA' }, tzOffsetMin: 420,
});
eq('the callable payload', req, {
  runnerEmail: 'jamie@example.test', runnerName: 'Jamie Test', eventName: 'Spring 5K', sessionDate: '2026-12-03',
  selectedSex: 'female', noFront: true, phases: { l_foot: {} }, savedPhases: { l_foot: { t: 1 } },
  lastIssues: { overstriding: {} }, images: { l_foot: 'data:image/jpeg;base64,AA' }, tzOffsetMin: 420,
});
ok('no sign-in token any more', !('runnerIdToken' in req));
var r2 = ev.eflEventRequest({ email: 'a@b.test', sessionDate: '12/03/2026', runnerName: 'x'.repeat(200) });
eq('bad date dropped, names capped, defaults', [r2.sessionDate, r2.runnerName.length, r2.eventName, r2.noFront, r2.images], ['', 80, '', false, {}]);

console.log('result text');
var t = ev.eflEventResultText({ email: 'jamie@example.test', newAccount: true, pending: true, emailed: 'sent' });
eq('sent', [t.ok, t.title], [true, 'Report sent to jamie@example.test']);
ok('new: created, link to set up', t.body.indexOf('was created') !== -1 && t.body.indexOf('Google or a password') !== -1, t.body);
var tp = ev.eflEventResultText({ email: 'jamie@example.test', newAccount: false, pending: true, emailed: 'sent' });
ok('second event before setup: still waiting', tp.body.indexOf('still waiting to be set up') !== -1, tp.body);
var ts = ev.eflEventResultText({ email: 'jamie@example.test', newAccount: false, pending: false, emailed: 'sent' });
ok('set-up account: existing', ts.body.indexOf('existing account') !== -1 && ts.body.indexOf('link') === -1, ts.body);
var tf = ev.eflEventResultText({ email: 'jamie@example.test', newAccount: true, pending: true, emailed: 'failed' });
ok('failed: download it and send it yourself', !tf.ok && tf.body.indexOf('Download the PDF') !== -1 && tf.body.indexOf('jamie@example.test') !== -1, tf.body);
ok('failed: no promise of a link in an email that never went', tf.body.indexOf('The email has') === -1, tf.body);
eq('not configured reads as not sent', ev.eflEventResultText({ emailed: 'not_configured' }).ok, false);

console.log('the page has what the script uses');
var html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
var src = fs.readFileSync(path.join(__dirname, 'event-report.js'), 'utf8');
var ids = {};
src.replace(/eflEventEl\('([^']+)'\)/g, function (m, id) { ids[id] = true; });
src.replace(/\['(ev-[^\]]+)\]/g, function (m, list) { list.split(/',\s*'/).forEach(function (id) { ids[id.replace(/'/g, '')] = true; }); });
Object.keys(ids).forEach(function (id) { ok('#' + id + ' in index.html', html.indexOf('id="' + id + '"') !== -1); });
ok('loaded after the page scripts', /<script src="gait-engine\.js[^"]*"><\/script>\s*<script src="event-report\.js\?v=\d+"><\/script>/.test(html));
var pageJs = html + fs.readFileSync(path.join(__dirname, 'saved-analyses.js'), 'utf8');
['capturePhaseImages', 'eflPhasePayload', 'eflBuildSavedPhases', 'eflLocalISODate'].forEach(function (fn) {
  ok('page defines ' + fn, new RegExp('function ' + fn + '\\s*\\(').test(pageJs));
});
['eflEventOpen', 'eflEventClose', 'eflEventSubmit', 'eflEventRetry'].forEach(function (fn) {
  ok('handler ' + fn + ' defined', new RegExp('function ' + fn + '\\s*\\(').test(src));
});
var at = html.indexOf('id="event-send-card"');
ok('the card starts hidden', /id="event-send-card"[^>]*hidden/.test(html.slice(at - 80, at + 120)));
ok('the card sits inside the save section', html.indexOf('id="save-section"') < at && at < html.indexOf('id="report-section"'));
ok('no sign-in on the coach’s device', src.indexOf('signInWith') === -1 && src.indexOf('initializeApp') === -1 && html.indexOf('id="ev-google"') === -1);
ok('the dialog asks for the email twice', html.indexOf('id="ev-email"') !== -1 && html.indexOf('id="ev-email2"') !== -1);

console.log('the sign-in screen has the setup panel');
var site = fs.readFileSync(path.join(__dirname, '..', 'shared', 'site.js'), 'utf8');
var css = fs.readFileSync(path.join(__dirname, '..', 'shared', 'site.css'), 'utf8');
var fnSrc = fs.readFileSync(path.join(__dirname, '..', 'functions', 'event-report.js'), 'utf8');
ok('the gate has a setup slot', site.indexOf('data-eslabs-setup hidden') !== -1);
ok('it calls accountSetup', /cloudfunctions\.net\/accountSetup/.test(site));
ok('the report link’s parameters are the ones the gate reads', /setup=1&email=/.test(fnSrc) && site.indexOf("params.get('setup') !== '1'") !== -1 && site.indexOf("params.get('email')") !== -1);
ok('the report link goes to a page with the gate', /\/esformlab\/\?setup=1/.test(fnSrc) && fs.existsSync(path.join(__dirname, 'index.html')));
ok('a failed password sign-in checks for setup', /maybeSetup[\s\S]{0,200}auth\/invalid-credential[\s\S]{0,200}auth\/email-already-in-use/.test(site));
ok('Google in the panel suggests the email', site.indexOf('signInGoogle(email)') !== -1 && site.indexOf('login_hint') !== -1);
ok('the panel hides the usual controls', css.indexOf('.is-setup [data-eslabs-google]') !== -1);
var bumped = {};
['esformlab/index.html', 'account/index.html', 'coaching/index.html'].forEach(function (f) {
  var h = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  var m = /shared\/site\.js\?v=(\d+)/.exec(h);
  bumped[f] = m && m[1];
});
eq('site.js cache-bust the same on every page checked', Object.keys(bumped).map(function (k) { return bumped[k]; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).length, 1);

// The panel's link button: a failed check is not "already set up", and a
// slow one sends no second email.
var linkSrc = site.slice(site.indexOf('accountSetupCall(email, true).then('), site.indexOf("data-eslabs-setup-other]').addEventListener"));
ok('"already set up" only on an answer, not a failure', /r\.setup === false && !r\.error\)[\s\S]{0,300}already set up/.test(linkSrc));
ok('a slow call waits for our link before anything else', /if \(r && r\.timedOut\) return 'slow';[\s\S]*sendPasswordReset/.test(linkSrc));
ok('and says so', /how === 'slow'[\s\S]{0,200}taking longer/.test(linkSrc));

// accountSetupCall itself, with a stand-in fetch and timer.
var callSrc = site.slice(site.indexOf('function accountSetupCall('), site.indexOf('\nfunction setupMsg('));
function setupCall(fetchImpl, fireTimer) {
  var timer = function (fn) { if (fireTimer) fn(); return 0; };
  return new Function('fetch', 'ACCOUNT_SETUP_URL', 'setTimeout', callSrc + '\nreturn accountSetupCall;')(fetchImpl, 'https://example.test/accountSetup', timer);
}
function answer(status, body) { return function () { return Promise.resolve({ ok: status === 200, json: function () { return Promise.resolve(body); } }); }; }
(async function () {
  eq('an answer comes back as it is', await setupCall(answer(200, { result: { setup: true, sent: 'sent' } }))('jamie@example.test', true), { setup: true, sent: 'sent' });
  eq('not set up: as it is', await setupCall(answer(200, { result: { setup: false } }))('jamie@example.test', false), { setup: false });
  eq('a server error: marked as an error', await setupCall(answer(500, {}))('jamie@example.test', true), { setup: false, error: true });
  eq('no result: marked as an error', await setupCall(answer(200, {}))('jamie@example.test', true), { setup: false, error: true });
  eq('no network: marked as an error', await setupCall(function () { return Promise.reject(new Error('offline')); })('jamie@example.test', true), { setup: false, error: true });
  eq('too slow: timed out', await setupCall(function () { return new Promise(function () {}); }, true)('jamie@example.test', true), { setup: false, timedOut: true });

  console.log('\n' + checks + ' checks, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})();
