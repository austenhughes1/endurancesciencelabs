// ════════════════════════════════════════════════════════════════
// esformlab/event-report.test.js
//
// The page side of event reports (event-report.js): the email check,
// its messages, the request it sends, the result text, that the page
// has every element and helper it uses, that the shared sign-in
// screen (shared/site.js) has the setup panel the report email links
// to, and the hand-off on the admin's device (event-report.js in a node
// vm with a fake page): the dialog ignores Escape, shows the grading sex,
// opens Terms and Privacy in a sandboxed frame, refuses an analysis it
// sent, and clears it after the send; the admin's own profile sex never
// preselects (auth-paywall.js loadUserProfile). Run with plain node:
//
//   node esformlab/event-report.test.js
//
// All values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm');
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
ok('failed: the analysis stays until the PDF is downloaded', tf.body.indexOf('stays on the page until the PDF is downloaded') !== -1, tf.body);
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
console.log('graded as');
eq('female', ev.eflEventGradedText('female').split('.')[0], 'Graded as: Female');
eq('male', ev.eflEventGradedText('male').split('.')[0], 'Graded as: Male');
eq('not set', ev.eflEventGradedText(null).split('.')[0], 'Graded as: not set (general defaults)');
ok('says who changes it', /ask the coach to change it before you send/.test(ev.eflEventGradedText('female')));

// A function's source from a page script, by name.
function fnBody(text, name) {
  var at = text.indexOf('function ' + name + '(');
  return at === -1 ? '' : text.slice(at, text.indexOf('\n}', at) + 2);
}
function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }

// event-report.js in a vm with a fake page. o: { mobile, call(payload) -> result or throws }
function handoff(o) {
  var els = {};
  function el(id) {
    if (!els[id]) els[id] = { id: id, hidden: false, value: '', disabled: false, className: '', textContent: '', title: '', src: '', attrs: {},
      setAttribute: function (k, v) { this.attrs[k] = v; }, removeAttribute: function (k) { delete this.attrs[k]; }, focus: function () {} };
    return els[id];
  }
  el('event-modal').hidden = true;
  el('ev-doc').hidden = true;
  function store() { var m = {}; return { getItem: function (k) { return k in m ? m[k] : null; },
    setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } }; }
  var log = { dialogs: [], toasts: [], newSession: [], sexes: [], calls: [], reloads: 0, downloads: [] };
  var ctx = vm.createContext({
    console: { log: function () {}, error: function () {}, warn: function () {} },
    document: { getElementById: el, body: { appendChild: function () {}, removeChild: function () {} },
      createElement: function () { return { click: function () { log.downloads.push(this.download); } }; } },
    localStorage: store(), setTimeout: setTimeout,
    atob: function (b) { return Buffer.from(b, 'base64').toString('binary'); },
    Blob: function () {}, URL: { createObjectURL: function () { return 'blob:x'; }, revokeObjectURL: function () {} },
    esLabs: { isAdmin: function () { return true; }, isActingAs: function () { return false; },
      toast: function (t) { log.toasts.push(t); },
      openDialog: function (ov, opts) { log.dialogs.push(opts.dismissable); return { close: function () {} }; } },
    firebase: { app: function () { return { functions: function () { return { httpsCallable: function () {
      return async function (payload) { log.calls.push(payload); return { data: o.call(payload) }; }; } }; } }; } },
    IS_MOBILE_RUNNER: !!o.mobile, log: log,
  });
  // The page's side: a phone or tablet reloads on New analysis, a desktop resets in place.
  vm.runInContext('var lastIssues = { overstriding: { level: "watch" } }, phases = { l_foot: { metrics: { a: 1 } } },' +
    ' selectedSex = "female", eflNoFront = false, isViewingSaved = false;' +
    'function capturePhaseImages() { return Promise.resolve({}); }' +
    'function eflLocalISODate() { return "2026-12-03"; }' +
    'function eflPhasePayload(p) { return p; } function eflBuildSavedPhases() { return {}; }' +
    'function startNewSession(opts) { log.newSession.push(opts); if (IS_MOBILE_RUNNER) { log.reloads++; return; } lastIssues = null; phases = {}; }' +
    'function setSex(s) { log.sexes.push(s); selectedSex = s; }' +
    'function newScan() { phases = { l_foot: { metrics: { a: 2 } } }; lastIssues = { overstriding: { level: "ok" } }; }', ctx);
  vm.runInContext(src, ctx, { filename: 'event-report.js' });
  var h = { el: el, log: log, run: function (code) { return vm.runInContext(code, ctx); } };
  h.send = async function (email) {
    el('ev-runner-name').value = 'Jamie Test'; el('ev-email').value = email; el('ev-email2').value = email;
    h.run('eflEventSubmit()');
    await tick();
  };
  return h;
}
var SENT = { email: 'jamie@example.test', newAccount: true, pending: true, emailed: 'sent' };
var NOT_SENT = { email: 'jamie@example.test', newAccount: true, pending: true, emailed: 'failed', pdfBase64: 'AAEC', filename: 'esformlab-report-test.pdf' };

async function handoffChecks() {
  console.log('the hand-off on the admin’s device');
  var h = handoff({ call: function () { return SENT; } });
  h.run('eflEventOpen(null)');
  eq('the dialog opens not dismissable (Escape is ignored)', h.log.dialogs, [false]);
  ok('openDialog ignores Escape on an undismissable dialog', /if \(opts\.dismissable === false\) return;/.test(fnBody(site, 'openDialog')));
  eq('the dialog says which sex grades the report', h.el('ev-graded').textContent.split('.')[0], 'Graded as: Female');
  await h.send('jamie@example.test');
  eq('one send, graded with the sex on screen', [h.log.calls.length, h.log.calls[0] && h.log.calls[0].selectedSex], [1, 'female']);
  ok('the done panel shows', !h.el('ev-done').hidden && h.el('ev-form').hidden);
  eq('the analysis stays while the runner reads the done panel', h.log.newSession.length, 0);
  h.run('eflEventClose()');
  eq('Done clears the analysis without asking', h.log.newSession, [{ noConfirm: true }]);
  eq('and sets the grading sex back to unset', [h.log.sexes, h.run('selectedSex')], [[null], null]);
  h.run('eflEventOpen(null)');
  eq('Send can’t reopen on the cleared analysis', [h.log.dialogs.length, h.log.toasts], [1, ['Complete an analysis first.']]);
  h.run('newScan(); setSex("male"); eflEventOpen(null)');
  eq('the next runner’s analysis opens, graded as shown', [h.log.dialogs.length, h.el('ev-graded').textContent.split('.')[0]], [2, 'Graded as: Male']);
  h.run('setSex(null); eflEventClose(); eflEventOpen(null)');
  eq('an unset sex says so', h.el('ev-graded').textContent.split('.')[0], 'Graded as: not set (general defaults)');

  var x = handoff({ call: function () { return SENT; } });
  x.run('eflEventOpen(null)');
  x.el('ev-email').value = 'jamie@example.test';
  x.run('eflEventClose()');
  eq('✕ before sending: the analysis and sex stay, the email is cleared', [x.log.newSession.length, x.log.sexes.length, x.run('lastIssues !== null'), x.el('ev-email').value], [0, 0, true, '']);

  var f = handoff({ call: function () { throw Object.assign(new Error('offline'), { code: 'unavailable' }); } });
  f.run('eflEventOpen(null)');
  await f.send('jamie@example.test');
  ok('a failed send keeps the form for Try again', !f.el('ev-form').hidden && !f.el('ev-retry').hidden);
  f.run('eflEventClose(); eflEventOpen(null)');
  eq('a failed send: closing keeps the analysis, and Send opens again', [f.log.newSession.length, f.log.dialogs.length, f.log.toasts], [0, 2, []]);

  console.log('saved, but the email didn’t go out');
  var w = handoff({ call: function () { return NOT_SENT; } });
  w.run('eflEventOpen(null)');
  await w.send('jamie@example.test');
  ok('Download offered in the done panel', !w.el('ev-download').hidden && typeof w.el('ev-download').onclick === 'function');
  w.run('eflEventClose()');
  eq('Done before the download: the analysis and sex stay (the PDF isn’t lost)', [w.log.newSession.length, w.log.sexes.length, w.run('lastIssues !== null')], [0, 0, true]);
  w.run('eflEventOpen(null)');
  eq('but Send refuses the analysis it already sent', [w.log.dialogs.length, w.log.toasts], [1, ['This analysis was already sent. Start a new analysis for the next runner.']]);
  w.run('newScan(); eflEventOpen(null)');
  eq('a new scan can be sent', w.log.dialogs.length, 2);
  var d = handoff({ call: function () { return NOT_SENT; } });
  d.run('eflEventOpen(null)');
  await d.send('jamie@example.test');
  d.el('ev-download').onclick();
  eq('the PDF is downloaded', d.log.downloads, ['esformlab-report-test.pdf']);
  eq('nothing cleared until Done', d.log.newSession.length, 0);
  d.run('eflEventClose()');
  eq('Done after the download clears the analysis and the sex', [d.log.newSession, d.log.sexes], [[{ noConfirm: true }], [null]]);

  console.log('phones and tablets');
  var m = handoff({ mobile: true, call: function () { return SENT; } });
  m.run('eflEventOpen(null)');
  await m.send('jamie@example.test');
  m.run('eflEventClose()');
  eq('Done reloads without asking (as New analysis does there)', [m.log.newSession, m.log.reloads], [[{ noConfirm: true }], 1]);
  eq('no setSex on the page that is reloading (no re-grade)', m.log.sexes, []);
  m.run('eflEventOpen(null)');
  eq('until the reload, Send refuses the sent analysis', m.log.toasts, ['This analysis was already sent. Start a new analysis for the next runner.']);

  console.log('Terms and Privacy in the dialog');
  var t2 = handoff({ call: function () { return SENT; } });
  t2.run('eflEventOpen(null)');
  t2.run('eflEventShowDoc("terms")');
  eq('Terms opens in the dialog’s frame', [t2.el('ev-doc').hidden, t2.el('ev-doc-frame').src, t2.el('ev-doc-frame').title], [false, '/terms/', 'Terms']);
  t2.run('eflEventShowDoc("privacy")');
  eq('Privacy in the same frame', [t2.el('ev-doc-frame').src, t2.el('ev-doc-frame').title], ['/privacy/', 'Privacy Policy']);
  t2.run('eflEventHideDoc()');
  eq('Close empties the frame', [t2.el('ev-doc').hidden, t2.el('ev-doc-frame').src], [true, 'about:blank']);
  t2.run('eflEventShowDoc("terms"); eflEventClose()');
  eq('closing the dialog closes the frame too', [t2.el('ev-doc').hidden, t2.el('ev-doc-frame').src], [true, 'about:blank']);
}

console.log('the dialog’s markup');
var mStart = html.indexOf('<div class="esl-modal" id="event-modal"');
var modal = html.slice(mStart, html.indexOf('<div class="feedback-modal-overlay"', mStart));
ok('the dialog found', mStart !== -1 && modal.length > 1000);
ok('no link out of the dialog (no new tab on the admin’s session)', !/<a\s/i.test(modal) && modal.indexOf('_blank') === -1);
ok('Terms and Privacy open in the dialog', modal.indexOf('onclick="eflEventShowDoc(\'terms\')">Terms</button>') !== -1 &&
  modal.indexOf('onclick="eflEventShowDoc(\'privacy\')">Privacy Policy</button>') !== -1);
var frameTag = (/<iframe[^>]*id="ev-doc-frame"[^>]*>/.exec(modal) || [''])[0];
ok('the frame is sandboxed with nothing allowed (no scripts, no same origin, no popups)', / sandbox[ >]/.test(frameTag) && !/sandbox="[^"]+"/.test(frameTag) && frameTag.indexOf('allow-') === -1, frameTag);
ok('the pages it opens exist', fs.existsSync(path.join(__dirname, '..', 'terms', 'index.html')) && fs.existsSync(path.join(__dirname, '..', 'privacy', 'index.html')));
ok('the grading sex line sits in the form', /id="ev-form"[\s\S]*id="ev-graded"[\s\S]*<\/form>/.test(modal));

console.log('the admin’s own profile sex never preselects');
var auth = fs.readFileSync(path.join(__dirname, 'auth-paywall.js'), 'utf8');
// The real loadUserProfile with a profile whose gender is 'male'.
async function profileSex(admin, acting, before) {
  var got = [];
  var c = vm.createContext({ got: got, console: { warn: function () {} },
    esLabs: { isAdmin: function () { return admin; }, isActingAs: function () { return acting; },
      db: { collection: function () { return { doc: function () { return { get: function () {
        return Promise.resolve({ exists: true, data: function () { return { gender: 'male' }; } }); } }; } }; } } } });
  vm.runInContext('var selectedSex = ' + JSON.stringify(before) + '; function setSex(s) { got.push(s); selectedSex = s; }' +
    fnBody(auth, 'loadUserProfile') + '; loadUserProfile("u_test");', c);
  await tick();
  return got;
}

console.log('startNewSession without asking');
var saved = fs.readFileSync(path.join(__dirname, 'saved-analyses.js'), 'utf8');
// The real startNewSession with a fake page: [asked, reset in place, reloaded].
function newSession(opts, mobile, answer) {
  var lg = { asked: 0, reset: 0, reload: 0 };
  var c = vm.createContext({ lg: lg, IS_MOBILE_RUNNER: mobile, PHASE_DEFS: [{ key: 'l_foot' }],
    confirm: function () { lg.asked++; return answer; },
    window: { location: { reload: function () { lg.reload++; } } },
    document: { getElementById: function () { return null; }, querySelector: function () { return null; } } });
  vm.runInContext('var isViewingSaved = false, currentSavedId = "x", lastIssues = {}, phases = { l_foot: { metrics: {} } };' +
    'function closeMyAnalyses() {} function closeCompare() {} function resetApp() { lg.reset++; } function setSex() {}' +
    fnBody(saved, 'startNewSession') + '; startNewSession(' + (opts === undefined ? '' : JSON.stringify(opts)) + ');', c);
  return [lg.asked, lg.reset, lg.reload];
}
eq('New analysis still asks first (No keeps it)', newSession(undefined, false, false), [1, 0, 0]);
eq('New analysis, Yes: reset in place', newSession(undefined, false, true), [1, 1, 0]);
eq('noConfirm: reset without asking', newSession({ noConfirm: true }, false, false), [0, 1, 0]);
eq('noConfirm on a phone: reloads without asking', newSession({ noConfirm: true }, true, false), [0, 0, 1]);

(async function () {
  eq('the admin, not acting: the profile sex is skipped', await profileSex(true, false, null), []);
  eq('the admin acting as an athlete: the athlete’s profile sex', await profileSex(true, true, null), ['male']);
  eq('anyone else: their profile sex, as before', await profileSex(false, false, null), ['male']);
  eq('a sex already picked is kept', await profileSex(false, false, 'female'), []);
  await handoffChecks();
  console.log('accountSetupCall');
  eq('an answer comes back as it is', await setupCall(answer(200, { result: { setup: true, sent: 'sent' } }))('jamie@example.test', true), { setup: true, sent: 'sent' });
  eq('not set up: as it is', await setupCall(answer(200, { result: { setup: false } }))('jamie@example.test', false), { setup: false });
  eq('a server error: marked as an error', await setupCall(answer(500, {}))('jamie@example.test', true), { setup: false, error: true });
  eq('no result: marked as an error', await setupCall(answer(200, {}))('jamie@example.test', true), { setup: false, error: true });
  eq('no network: marked as an error', await setupCall(function () { return Promise.reject(new Error('offline')); })('jamie@example.test', true), { setup: false, error: true });
  eq('too slow: timed out', await setupCall(function () { return new Promise(function () {}); }, true)('jamie@example.test', true), { setup: false, timedOut: true });
  console.log('\n' + checks + ' checks, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch(function (e) { console.log('  FAIL ' + (e && e.stack || e)); process.exit(1); });
