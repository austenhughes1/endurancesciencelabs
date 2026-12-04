// ════════════════════════════════════════════════════════════════
// esformlab/event-report.js -- esFormLab at events (admin only)
//
// The coach runs a runner's analysis on their own device, then hands it
// over: the runner types their email (twice) in a dialog, and the
// server (functions/index.js sendEventReport) finds or creates the
// account for that email, saves the session to it and emails them the
// PDF with a link to finish setting up the account. Nobody signs in on
// the coach's device; the runner sets up Google or a password later
// from the email (the setup panel in shared/site.js).
//
// Uses the page's globals: lastIssues, phases, selectedSex, eflNoFront,
// isViewingSaved, eflPhasePayload, eflBuildSavedPhases,
// capturePhaseImages, eflLocalISODate. Pure helpers (checks, messages,
// request) are tested in node: esformlab/event-report.test.js.
// ════════════════════════════════════════════════════════════════

var EFL_EVENT_KEY = 'eflEventName';   // the event's name, kept per browser for the next runner
var eflEventState = { busy: false, ov: null };

// A plausible single address (the server checks again).
function eflEventIsEmail(s) {
  return typeof s === 'string' && s.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(s);
}

// The typed email and its confirmation -> { email } or { error, field }.
function eflEventCheckEmail(email, confirm) {
  var e = String(email || '').trim().toLowerCase();
  var c = String(confirm || '').trim().toLowerCase();
  if (!e) return { error: 'Enter your email address.', field: 'ev-email' };
  if (!eflEventIsEmail(e)) return { error: 'That email address doesn’t look right.', field: 'ev-email' };
  if (c !== e) return { error: 'The two emails don’t match. Check them and try again.', field: 'ev-email2' };
  return { email: e };
}

// Text for a failed send (a callable error).
function eflEventSendError(err) {
  var code = String((err && err.code) || '').replace(/^functions\//, '');
  var msg = err && err.message ? String(err.message) : '';
  if (code === 'permission-denied') return 'Only the admin account can send event reports. Sign in as the admin on this device.';
  if (code === 'invalid-argument' || code === 'failed-precondition') return msg || 'Check the email and try again.';
  return 'Could not send the report. Please try again.' + (msg && code === 'internal' ? ' (' + msg + ')' : '');
}

// The callable's payload from the analysis on screen. a: { email, runnerName,
// eventName, sessionDate, sex, noFront, phases, savedPhases, issues, images, tzOffsetMin }
function eflEventRequest(a) {
  return {
    runnerEmail: a.email,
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

// What the dialog says after the server answered. res: { email, newAccount, pending, emailed }
function eflEventResultText(res) {
  res = res || {};
  var who = res.email || 'the runner';
  var acct = res.newAccount
    ? 'An account for ' + who + ' was created with this session saved to it. The email has a link to finish setting it up with Google or a password.'
    : res.pending
      ? 'This session is saved to the account for ' + who + ', which is still waiting to be set up. The email has the setup link.'
      : 'This session is saved to the existing account for ' + who + '.';
  if (res.emailed === 'sent') return { ok: true, title: 'Report sent to ' + who, body: acct };
  return {
    ok: false,
    title: 'Saved, but the email didn’t go out',
    body: acct.replace(' The email has a link to finish setting it up with Google or a password.', '')
      .replace(' The email has the setup link.', '') +
      ' Download the PDF and send it to ' + who + ' yourself.'
  };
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

function eflEventBusy(on, label) {
  eflEventState.busy = on;
  ['ev-send', 'ev-email', 'ev-email2', 'ev-runner-name'].forEach(function (id) {
    var el = eflEventEl(id);
    if (el) el.disabled = on;
  });
  if (on && label) eflEventStatus(label, 'busy');
}

function eflEventOpen(trigger) {
  if (!lastIssues || isViewingSaved) { esLabs.toast('Complete an analysis first.', { err: true }); return; }
  if (!esLabs.isAdmin() || esLabs.isActingAs()) return;
  var ev = eflEventEl('event-name');
  try { localStorage.setItem(EFL_EVENT_KEY, ev ? ev.value.trim() : ''); } catch (e) {}
  var ov = eflEventEl('event-modal');
  eflEventEl('ev-form').hidden = false;
  eflEventEl('ev-done').hidden = true;
  eflEventEl('ev-retry').hidden = true;
  ['ev-runner-name', 'ev-email', 'ev-email2'].forEach(function (id) {
    var el = eflEventEl(id);
    el.value = '';
    el.removeAttribute('aria-invalid');
  });
  eflEventStatus('');
  eflEventBusy(false);
  ov.hidden = false;
  eflEventState.ov = esLabs.openDialog(ov, { trigger: trigger, initialFocus: eflEventEl('ev-runner-name'), onClose: eflEventClose });
}

function eflEventClose() {
  if (eflEventState.busy) return;
  var ov = eflEventEl('event-modal');
  if (!ov || ov.hidden) return;
  ov.hidden = true;
  // Nothing of this runner stays on the device for the next one.
  ['ev-runner-name', 'ev-email', 'ev-email2'].forEach(function (id) { var el = eflEventEl(id); if (el) el.value = ''; });
  if (eflEventState.ov) { eflEventState.ov.close(); eflEventState.ov = null; }
}

function eflEventSubmit(evt) {
  if (evt && evt.preventDefault) evt.preventDefault();
  if (eflEventState.busy) return;
  ['ev-email', 'ev-email2'].forEach(function (id) { eflEventEl(id).removeAttribute('aria-invalid'); });
  var chk = eflEventCheckEmail(eflEventEl('ev-email').value, eflEventEl('ev-email2').value);
  if (chk.error) {
    eflEventStatus(chk.error, 'err');
    var f = eflEventEl(chk.field);
    f.setAttribute('aria-invalid', 'true');
    try { f.focus(); } catch (e) {}
    return;
  }
  eflEventSend(chk.email);
}

// Sends the analysis for this email. On an error the form stays filled so
// Try again can resend.
async function eflEventSend(email) {
  eflEventEl('ev-retry').hidden = true;
  eflEventBusy(true, 'Making your report and emailing it…');
  var res;
  try {
    var images = {};
    try { images = await capturePhaseImages(); } catch (e) { images = {}; }
    var dateEl = eflEventEl('save-date');
    var evEl = eflEventEl('event-name');
    var payload = eflEventRequest({
      email: email,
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
  eflEventBusy(false);
  eflEventShowDone(res);
}

function eflEventRetry() { eflEventSubmit(); }

function eflEventShowDone(res) {
  var t = eflEventResultText(res);
  eflEventStatus('');
  eflEventEl('ev-form').hidden = true;
  eflEventEl('ev-retry').hidden = true;
  ['ev-runner-name', 'ev-email', 'ev-email2'].forEach(function (id) { eflEventEl(id).value = ''; });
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
  module.exports = { eflEventIsEmail: eflEventIsEmail, eflEventCheckEmail: eflEventCheckEmail,
    eflEventSendError: eflEventSendError, eflEventRequest: eflEventRequest, eflEventResultText: eflEventResultText };
}
