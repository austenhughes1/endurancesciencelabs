// ════════════════════════════════════════════════════════════════
// esformlab/event-report.js -- esFormLab at events (admin only)
//
// The coach runs a runner's analysis on their own device, then hands it
// over: the runner signs in or creates an account in a dialog, and the
// server (functions/index.js sendEventReport) creates their account
// record, saves the session to it and emails them the PDF.
//
// The runner signs in through a second Firebase app ('esl-event') with
// no persistence, so the admin's own sign-in is never touched and
// nothing of the runner's is kept in this browser's storage. The runner
// is signed out of it as soon as the server answers, and when the
// dialog closes. Google sign-in always shows the account chooser, so
// one runner's Google account is never picked for the next one. (Google
// itself may still remember the account in this browser: see the note
// in the dialog.)
//
// Uses the page's globals: lastIssues, phases, selectedSex, eflNoFront,
// isViewingSaved, eflPhasePayload, eflBuildSavedPhases,
// capturePhaseImages, eflLocalISODate. Pure helpers (messages, request)
// are tested in node: esformlab/event-report.test.js.
// ════════════════════════════════════════════════════════════════

var EFL_EVENT_APP = 'esl-event';
var EFL_EVENT_KEY = 'eflEventName';   // the event's name, kept per browser for the next runner
var eflEventState = { mode: 'signup', busy: false, user: null, ov: null };

// Plain-language text for a Firebase Auth error code, or '' to say nothing.
function eflEventAuthMessage(code) {
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return '';
    case 'auth/popup-blocked':
      return 'The browser blocked the Google window. Allow pop-ups for this site and try again.';
    case 'auth/email-already-in-use':
      return 'That email already has an account. Choose "Sign in instead", or use Google if that is how it was made.';
    case 'auth/invalid-email':
      return 'That email address doesn’t look right.';
    case 'auth/missing-password':
    case 'auth/weak-password':
      return 'Choose a password of at least 6 characters.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/user-not-found':
      return 'That email and password don’t match an account. Check them, or create a new account.';
    case 'auth/account-exists-with-different-credential':
      return 'That email signs in another way. Try the other option.';
    case 'auth/too-many-requests':
      return 'Too many tries. Wait a minute and try again.';
    case 'auth/network-request-failed':
      return 'No connection. Check the internet and try again.';
    default:
      return 'Sign-in didn’t work. Please try again.';
  }
}

// Text for a failed send (a callable error).
function eflEventSendError(err) {
  var code = String((err && err.code) || '').replace(/^functions\//, '');
  var msg = err && err.message ? String(err.message) : '';
  if (code === 'permission-denied') return 'Only the admin account can send event reports. Sign in as the admin on this device.';
  if (code === 'unauthenticated' || code === 'invalid-argument' || code === 'failed-precondition') {
    return msg || 'Please sign in again.';
  }
  return 'Could not send the report. Please try again.' + (msg && code === 'internal' ? ' (' + msg + ')' : '');
}

// The callable's payload from the analysis on screen. a: { idToken, runnerName,
// eventName, sessionDate, sex, noFront, phases, savedPhases, issues, images, tzOffsetMin }
function eflEventRequest(a) {
  return {
    runnerIdToken: a.idToken,
    runnerName: String(a.runnerName || '').trim().slice(0, 80),
    eventName: String(a.eventName || '').trim().slice(0, 80),
    sessionDate: /^\d{4}-\d{2}-\d{2}$/.test(a.sessionDate || '') ? a.sessionDate : '',
    selectedSex: a.sex,
    noFront: a.noFront === true,
    phases: a.phases,
    savedPhases: a.savedPhases,
    lastIssues: a.issues,
    images: a.images || {},
    tzOffsetMin: a.tzOffsetMin
  };
}

// What the dialog says after the server answered. res: { email, newAccount, emailed }
function eflEventResultText(res) {
  res = res || {};
  var who = res.email || 'the runner';
  var acct = res.newAccount ? 'Their account is set up with this session saved.' : 'This session is saved to their account.';
  if (res.emailed === 'sent') return { ok: true, title: 'Report sent to ' + who, body: acct + ' They have been signed out on this device.' };
  return {
    ok: false,
    title: 'Saved, but the email didn’t go out',
    body: acct + ' Download the PDF and send it to ' + who + ' yourself. They have been signed out on this device.'
  };
}

// The second Firebase sign-in, never persisted.
function eflEventAuth() {
  var app;
  try { app = firebase.app(EFL_EVENT_APP); } catch (e) { app = firebase.initializeApp(firebase.app().options, EFL_EVENT_APP); }
  var auth = app.auth();
  if (!eflEventAuth.ready) eflEventAuth.ready = auth.setPersistence(firebase.auth.Auth.Persistence.NONE);
  return { auth: auth, ready: eflEventAuth.ready };
}

function eflEventSignOutRunner() {
  eflEventState.user = null;
  try {
    var a = eflEventAuth().auth;
    if (a.currentUser) return a.signOut().catch(function () {});
  } catch (e) {}
  return Promise.resolve();
}

function eflEventEl(id) { return document.getElementById(id); }

// The admin card in the save section: only the real admin, never while acting as someone.
function eflEventUpdateCard() {
  var card = eflEventEl('event-send-card');
  if (!card) return;
  var show = !!(window.esLabs && esLabs.isAdmin() && !esLabs.isActingAs());
  card.hidden = !show;
  if (show) {
    var ev = eflEventEl('event-name');
    if (ev && !ev.value) { try { ev.value = localStorage.getItem(EFL_EVENT_KEY) || ''; } catch (e) {} }
  }
}

function eflEventStatus(text, kind) {
  var s = eflEventEl('ev-status');
  if (!s) return;
  s.textContent = text || '';
  s.className = 'efl-ev-status' + (kind ? ' is-' + kind : '');
}

function eflEventSetMode(mode) {
  eflEventState.mode = mode === 'signin' ? 'signin' : 'signup';
  var signin = eflEventState.mode === 'signin';
  eflEventEl('ev-email-submit').textContent = signin ? 'Sign in and send my report' : 'Create account and send my report';
  eflEventEl('ev-mode-toggle').textContent = signin ? 'New here? Create an account instead' : 'Already have an account? Sign in instead';
  eflEventEl('ev-password').setAttribute('autocomplete', signin ? 'current-password' : 'new-password');
  eflEventStatus('');
}

function eflEventBusy(on, label) {
  eflEventState.busy = on;
  ['ev-google', 'ev-email-submit', 'ev-mode-toggle', 'ev-email', 'ev-password', 'ev-runner-name'].forEach(function (id) {
    var el = eflEventEl(id);
    if (el) el.disabled = on;
  });
  if (on && label) eflEventStatus(label, 'busy');
}

function eflEventOpen(trigger) {
  if (!lastIssues || isViewingSaved) { esLabs.toast('Complete an analysis first.', 'err'); return; }
  if (!esLabs.isAdmin() || esLabs.isActingAs()) return;
  var ev = eflEventEl('event-name');
  try { localStorage.setItem(EFL_EVENT_KEY, ev ? ev.value.trim() : ''); } catch (e) {}
  eflEventSignOutRunner();   // also sets up the runner's sign-in (never persisted)
  var ov = eflEventEl('event-modal');
  eflEventEl('ev-form').hidden = false;
  eflEventEl('ev-done').hidden = true;
  ['ev-runner-name', 'ev-email', 'ev-password'].forEach(function (id) { eflEventEl(id).value = ''; });
  eflEventSetMode('signup');
  eflEventBusy(false);
  ov.hidden = false;
  eflEventState.ov = esLabs.openDialog(ov, { trigger: trigger, initialFocus: eflEventEl('ev-runner-name'), onClose: eflEventClose });
}

function eflEventClose() {
  if (eflEventState.busy) return;
  var ov = eflEventEl('event-modal');
  if (!ov || ov.hidden) return;
  ov.hidden = true;
  eflEventEl('ev-password').value = '';
  eflEventSignOutRunner();
  if (eflEventState.ov) { eflEventState.ov.close(); eflEventState.ov = null; }
}

async function eflEventGoogle() {
  if (eflEventState.busy) return;
  var a = eflEventAuth();
  eflEventBusy(true, 'Waiting for Google…');
  try {
    // No await before the popup opens: Safari blocks a popup that is not
    // opened straight from the click. The persistence was set when the
    // dialog opened (eflEventOpen).
    var provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    var cred = await a.auth.signInWithPopup(provider);
    eflEventState.user = cred.user;
  } catch (e) {
    eflEventBusy(false);
    eflEventStatus(eflEventAuthMessage(e && e.code), 'err');
    return;
  }
  await eflEventSend();
}

async function eflEventEmail(evt) {
  if (evt && evt.preventDefault) evt.preventDefault();
  if (eflEventState.busy) return;
  var email = eflEventEl('ev-email').value.trim();
  var pw = eflEventEl('ev-password').value;
  if (!email) { eflEventStatus('Enter your email address.', 'err'); eflEventEl('ev-email').focus(); return; }
  if (!pw) { eflEventStatus('Enter a password.', 'err'); eflEventEl('ev-password').focus(); return; }
  var a = eflEventAuth();
  eflEventBusy(true, eflEventState.mode === 'signin' ? 'Signing in…' : 'Creating your account…');
  try {
    await a.ready;
    var cred = eflEventState.mode === 'signin'
      ? await a.auth.signInWithEmailAndPassword(email, pw)
      : await a.auth.createUserWithEmailAndPassword(email, pw);
    eflEventState.user = cred.user;
  } catch (e) {
    eflEventBusy(false);
    eflEventStatus(eflEventAuthMessage(e && e.code), 'err');
    if (e && e.code === 'auth/email-already-in-use') eflEventEl('ev-mode-toggle').focus();
    return;
  }
  eflEventEl('ev-password').value = '';
  await eflEventSend();
}

// Sends the analysis with the signed-in runner's token. The runner is signed
// out once the server has answered; on an error they stay signed in so Send
// can be tried again (closing the dialog signs them out).
async function eflEventSend() {
  var user = eflEventState.user;
  if (!user) { eflEventBusy(false); return; }
  eflEventBusy(true, 'Making the report and emailing it…');
  var res;
  try {
    var images = {};
    try { images = await capturePhaseImages(); } catch (e) { images = {}; }
    var dateEl = eflEventEl('save-date');
    var evEl = eflEventEl('event-name');
    var payload = eflEventRequest({
      idToken: await user.getIdToken(),
      runnerName: eflEventEl('ev-runner-name').value,
      eventName: evEl ? evEl.value : '',
      sessionDate: dateEl && dateEl.value ? dateEl.value : eflLocalISODate(new Date()),
      sex: selectedSex,
      noFront: eflNoFront === true,
      phases: eflPhasePayload(phases),
      savedPhases: eflBuildSavedPhases(),
      issues: lastIssues,
      images: images,
      tzOffsetMin: new Date().getTimezoneOffset()
    });
    var call = firebase.app().functions('us-central1').httpsCallable('sendEventReport', { timeout: 120000 });
    res = (await call(payload)).data || {};
  } catch (err) {
    console.error('sendEventReport failed:', err);
    eflEventBusy(false);
    eflEventStatus(eflEventSendError(err), 'err');
    eflEventEl('ev-retry').hidden = false;
    return;
  }
  await eflEventSignOutRunner();
  eflEventBusy(false);
  eflEventShowDone(res);
}

function eflEventRetry() {
  eflEventEl('ev-retry').hidden = true;
  if (eflEventState.user) eflEventSend();
}

function eflEventShowDone(res) {
  var t = eflEventResultText(res);
  eflEventStatus('');
  eflEventEl('ev-form').hidden = true;
  eflEventEl('ev-retry').hidden = true;
  var done = eflEventEl('ev-done');
  done.hidden = false;
  done.className = 'efl-ev-done' + (t.ok ? '' : ' is-warn');
  eflEventEl('ev-done-title').textContent = t.title;
  eflEventEl('ev-done-body').textContent = t.body;
  var dl = eflEventEl('ev-download');
  dl.hidden = !res.pdfBase64;
  dl.onclick = res.pdfBase64 ? function () { eflEventDownload(res.pdfBase64, res.filename); } : null;
  try { eflEventEl('ev-done-close').focus(); } catch (e) {}
}

function eflEventDownload(b64, filename) {
  var bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  var url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  var a = document.createElement('a');
  a.href = url;
  a.download = filename || 'esformlab-report.pdf';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
}

if (typeof window !== 'undefined' && window.esLabs && typeof esLabs.onAuthChange === 'function') {
  esLabs.onAuthChange(eflEventUpdateCard);
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { eflEventAuthMessage: eflEventAuthMessage, eflEventSendError: eflEventSendError,
    eflEventRequest: eflEventRequest, eflEventResultText: eflEventResultText };
}
