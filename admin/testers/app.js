// ════════════════════════════════════════════════════════════════
// admin/testers/app.js
//
// Gear testers (admin only; docs/gear-testers.md). Two views on one page:
// the admin's list of signups, and at #signup a full-screen form the admin
// hands to a runner on their own device. Both go through the admin-only
// callables in functions/gear-testers.js (submitGearTester,
// adminListGearTesters). The list is cleared before the form opens, so
// nobody holding the device sees other people's emails.
//
// The watch menu is functions/gear-tester-watches.js, the same file the
// server decides with. Pure helpers are tested in node:
// admin/testers/testers.test.js.
// ════════════════════════════════════════════════════════════════
'use strict';

var GT_DONE_MS = 30000;   // the thank-you screen clears itself for the next runner
var GT_MAX_WEEKLY = { mi: 300, km: 480 };
var gtState = { view: '', unit: 'mi', busy: false, testers: [], timer: null };

function gtEsc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function gtIsEmail(s) {
  return s.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(s);
}

// The model with this id in the watch list, or null.
function gtModel(list, id) {
  for (var i = 0; i < list.families.length; i++) {
    for (var j = 0; j < list.families[i].models.length; j++) {
      if (list.families[i].models[j].id === id) return list.families[i].models[j];
    }
  }
  return null;
}

function gtWatchOptionsHtml(list) {
  return '<option value="">Choose your watch</option>' + list.families.map(function (f) {
    return '<optgroup label="Garmin ' + gtEsc(f.family) + '">' + f.models.map(function (m) {
      return '<option value="' + gtEsc(m.id) + '">' + gtEsc(m.name) + '</option>';
    }).join('') + '</optgroup>';
  }).join('') + '<optgroup label="Any other watch"><option value="' + gtEsc(list.OTHER) + '">Other</option></optgroup>';
}

// The size buttons for a model; '' when there is nothing to ask.
function gtSizesHtml(model) {
  if (!model || model.options.length < 2) return '';
  return model.options.map(function (o) {
    return '<label class="gt-chip"><input type="radio" name="gt-size" value="' + gtEsc(o.id) + '"><span>' + gtEsc(o.size) + '</span></label>';
  }).join('');
}

// The typed answers -> { data } for submitGearTester, or { error, field }.
// v: { email, email2, model, size, weekly, unit }
function gtCheck(list, v) {
  var email = String(v.email || '').trim().toLowerCase();
  if (!email) return { error: 'Enter your email address.', field: 'gt-email' };
  if (!gtIsEmail(email)) return { error: 'That email address doesn’t look right.', field: 'gt-email' };
  if (String(v.email2 || '').trim().toLowerCase() !== email) return { error: 'The two emails don’t match.', field: 'gt-email2' };
  if (!v.model) return { error: 'Choose your watch, or Other.', field: 'gt-watch' };
  var watch = v.model;
  if (v.model !== list.OTHER) {
    var model = gtModel(list, v.model);
    if (!model) return { error: 'Choose your watch, or Other.', field: 'gt-watch' };
    if (model.options.length === 1) watch = model.options[0].id;
    else if (model.options.some(function (o) { return o.id === v.size; })) watch = v.size;
    else return { error: 'Choose which one you have, under Which one?', field: 'gt-sizes' };
  }
  var raw = String(v.weekly || '').trim().replace(',', '.');
  var weekly = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
  if (!(weekly >= 0 && weekly <= GT_MAX_WEEKLY[v.unit])) {
    return { error: 'Enter your average weekly running as a number, up to ' + GT_MAX_WEEKLY[v.unit] + ' ' + v.unit + '.', field: 'gt-weekly' };
  }
  return { data: { email: email, watch: watch, weekly: weekly, unit: v.unit } };
}

// What the runner sees once the server has answered.
function gtDoneText(res) {
  if (res.emailed !== 'sent') {
    return { ok: false, title: 'You’re signed up, but the email didn’t go out',
      body: ['Your answers are saved for ' + res.email + '. Please let us know before you hand this back, so we can send the email again.'] };
  }
  return res.qualifies
    ? { ok: true, title: 'Your watch qualifies', body: ['We’d love to have you as a gear tester. We sent the details, and a link to activate your account, to ' + res.email + '.', 'Not there in a few minutes? Check your spam folder.'] }
    : { ok: true, title: 'Thanks for signing up', body: ['Your watch model doesn’t qualify for this test, but we sent a shockwave coupon, and a link to activate your account, to ' + res.email + '.', 'Not there in a few minutes? Check your spam folder.'] };
}

function gtError(e) {
  var code = String((e && e.code) || '').replace(/^functions\//, '');
  if (code === 'permission-denied') return 'This device isn’t signed in as the admin any more. Please hand it back.';
  if (code === 'invalid-argument' || code === 'failed-precondition') return e.message;
  return 'That didn’t go through. Check the connection and try again.';
}

var GT_MAIL = {
  sent: ['Sent', 'esl-badge--good'],
  failed: ['Failed', 'esl-badge--bad'],
  not_configured: ['Not sent', 'esl-badge--warn'],
  sending: ['Not confirmed', 'esl-badge--warn']
};
function gtRowsHtml(testers) {
  if (!testers.length) return '<tr><td colspan="6"><div class="esl-empty">No signups yet. Open the signup to add the first one.</div></td></tr>';
  return testers.map(function (t, i) {
    var mail = GT_MAIL[t.emailed] || GT_MAIL.sending;
    return '<tr><td class="gt-email">' + gtEsc(t.email) + '</td>' +
      '<td>' + gtEsc(t.watchName) + (t.build ? '<div class="gt-build">' + gtEsc(t.build) + '</div>' : '') + '</td>' +
      '<td>' + (t.qualifies ? '<span class="esl-badge esl-badge--good">Yes</span>' : '<span class="esl-badge">No</span>') + '</td>' +
      '<td class="gt-nowrap">' + gtEsc(t.weekly) + ' ' + gtEsc(t.unit) + (t.unit === 'km' ? ' (' + gtEsc(t.weeklyMiles) + ' mi)' : '') + '</td>' +
      '<td class="gt-nowrap">' + (t.createdAt ? gtEsc(new Date(t.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })) : '') + '</td>' +
      '<td><div class="gt-mail"><span class="esl-badge ' + mail[1] + '">' + mail[0] + '</span>' +
        '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-gt-resend="' + i + '">Send again</button></div></td></tr>';
  }).join('');
}
function gtCountText(testers) {
  if (!testers.length) return '';
  var q = testers.filter(function (t) { return t.qualifies; }).length;
  return testers.length + (testers.length === 1 ? ' signup, ' : ' signups, ') + q + ' with a watch that qualifies. The code under a watch is the sideload build it needs.';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { gtModel: gtModel, gtWatchOptionsHtml: gtWatchOptionsHtml, gtSizesHtml: gtSizesHtml, gtCheck: gtCheck,
    gtDoneText: gtDoneText, gtError: gtError, gtRowsHtml: gtRowsHtml, gtCountText: gtCountText, GT_MAX_WEEKLY: GT_MAX_WEEKLY };
}

// ── The page ─────────────────────────────────────────────────────
function gtEl(id) { return document.getElementById(id); }
function gtCall(name, data) { return esLabs.firebase.app().functions('us-central1').httpsCallable(name)(data); }

function gtLoad() {
  var table = gtEl('gt-table');
  table.setAttribute('aria-busy', 'true');
  return gtCall('adminListGearTesters').then(function (res) {
    if (gtState.view !== 'list') return;
    gtState.testers = res.data.testers;
    gtEl('gt-body').innerHTML = gtRowsHtml(gtState.testers);
    gtEl('gt-count').textContent = gtCountText(gtState.testers);
  }).catch(function (e) {
    if (gtState.view !== 'list') return;
    gtEl('gt-body').innerHTML = '<tr><td colspan="6" class="esl-field-error">Could not load the signups: ' + gtEsc((e && e.message) || 'try again') + '</td></tr>';
  }).then(function () { table.removeAttribute('aria-busy'); });
}

function gtResend(btn) {
  var t = gtState.testers[Number(btn.getAttribute('data-gt-resend'))];
  if (!t || !window.confirm('Send the ' + (t.qualifies ? 'gear tester' : 'coupon') + ' email to ' + t.email + ' again?')) return;
  btn.disabled = true;
  gtCall('submitGearTester', { email: t.email, watch: t.watch, weekly: t.weekly, unit: t.unit }).then(function (res) {
    var sent = res.data.emailed === 'sent';
    esLabs.toast(sent ? 'Email sent to ' + t.email + '.' : 'The email to ' + t.email + ' didn’t go out.', { err: !sent });
    return gtLoad();
  }).catch(function (e) {
    btn.disabled = false;
    esLabs.toast('Could not send it: ' + ((e && e.message) || 'try again'), { err: true });
  });
}

function gtSizesShow() {
  var html = gtSizesHtml(gtModel(GearTesterWatches, gtEl('gt-watch').value));
  gtEl('gt-chips').innerHTML = html;
  gtEl('gt-sizes').hidden = !html;
}
function gtSetUnit(unit) {
  gtState.unit = unit;
  document.querySelectorAll('[data-gt-unit]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-gt-unit') === unit));
  });
}
function gtShowError(text, field) {
  ['gt-email', 'gt-email2', 'gt-watch', 'gt-weekly'].forEach(function (id) { gtEl(id).removeAttribute('aria-invalid'); });
  gtEl('gt-error').textContent = text || '';
  if (!field) return;
  var el = field === 'gt-sizes' ? document.querySelector('#gt-sizes input') : gtEl(field);
  if (field !== 'gt-sizes') el.setAttribute('aria-invalid', 'true');
  el.focus();
}

// A blank form: nothing of the last runner stays on the device.
function gtReset() {
  clearTimeout(gtState.timer);
  gtEl('gt-form').reset();
  gtSizesShow();
  gtSetUnit('mi');
  gtShowError('');
  gtEl('gt-done').hidden = true;
  gtEl('gt-done').innerHTML = '';
  gtEl('gt-form').hidden = false;
  window.scrollTo(0, 0);
}

function gtShowDone(res) {
  var t = gtDoneText(res), done = gtEl('gt-done');
  done.className = 'gt-done' + (t.ok ? '' : ' is-warn');
  done.innerHTML = '<div class="gt-tick" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">' +
    (t.ok ? '<path d="M5 12.5l4.5 4.5L19 7.5"/>' : '<path d="M12 6v7M12 17.5v.1"/>') + '</svg></div>' +
    '<h2>' + gtEsc(t.title) + '</h2>' + t.body.map(function (p) { return '<p>' + gtEsc(p) + '</p>'; }).join('') +
    '<button type="button" class="esl-btn esl-btn--lg esl-btn--block" id="gt-next">Done</button>';
  gtEl('gt-form').hidden = true;
  done.hidden = false;
  gtEl('gt-next').addEventListener('click', gtReset);
  done.focus();
  done.scrollIntoView({ block: 'center' });
  // A failed email waits for the admin to see it.
  if (t.ok) gtState.timer = setTimeout(gtReset, GT_DONE_MS);
}

function gtSubmit(ev) {
  ev.preventDefault();
  if (gtState.busy) return;
  var size = document.querySelector('input[name="gt-size"]:checked');
  var chk = gtCheck(GearTesterWatches, {
    email: gtEl('gt-email').value, email2: gtEl('gt-email2').value, model: gtEl('gt-watch').value,
    size: size ? size.value : '', weekly: gtEl('gt-weekly').value, unit: gtState.unit
  });
  gtShowError(chk.error, chk.field);
  if (chk.error) return;
  var btn = gtEl('gt-submit');
  gtState.busy = true;
  gtEl('gt-fields').disabled = true;
  btn.textContent = 'Signing you up…';
  var result = null, failure = null;
  gtCall('submitGearTester', chk.data).then(function (res) { result = res.data; }, function (e) { failure = e; }).then(function () {
    gtState.busy = false;
    gtEl('gt-fields').disabled = false;
    btn.textContent = 'Sign me up';
    if (failure) gtShowError(gtError(failure));
    else gtShowDone(result);
  });
}

// '' (signed out, or not the admin), 'list' or 'kiosk' (#signup).
function gtRender() {
  var user = esLabs.user;
  var admin = !!user && (user.realUid || user.uid) === esLabs.ADMIN_UID;
  var view = !admin ? '' : window.location.hash === '#signup' ? 'kiosk' : 'list';
  if (view === gtState.view) return;
  gtState.view = view;
  document.body.classList.toggle('gt-list', view === 'list');
  document.body.classList.toggle('gt-kiosk', view === 'kiosk');
  if (view !== 'list') {
    gtState.testers = [];
    gtEl('gt-body').innerHTML = '';
    gtEl('gt-count').textContent = '';
  }
  gtReset();
  if (view === 'list') {
    gtEl('gt-body').innerHTML = '<tr><td colspan="6"><div class="esl-loading" role="status"><span class="esl-spin" aria-hidden="true"></span>Loading signups…</div></td></tr>';
    gtLoad();
  }
}

if (typeof document !== 'undefined' && typeof esLabs !== 'undefined') {
  esLabs.mountNav('#gt-nav', { active: '' });
  esLabs.mountAuthGate('#gt-gate', {
    eyebrow: '◉ Admin',
    headline: 'Gear testers',
    sub: 'This console is restricted to the Endurance Science Labs admin account. Sign in to continue.',
    microcopy: 'Admin account only',
    requireAdmin: true,
    emailDefault: 'signin',
    foot: '<a href="/account/">&larr; Back to my account</a>'
  });
  gtEl('gt-watch').innerHTML = gtWatchOptionsHtml(GearTesterWatches);
  gtEl('gt-watch').addEventListener('change', gtSizesShow);
  gtEl('gt-form').addEventListener('submit', gtSubmit);
  // An answer changed: the last message no longer applies.
  gtEl('gt-form').addEventListener('input', function () { gtShowError(''); });
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-gt-unit],[data-gt-resend]');
    if (!t) return;
    if (t.hasAttribute('data-gt-unit')) gtSetUnit(t.getAttribute('data-gt-unit'));
    else gtResend(t);
  });
  window.addEventListener('hashchange', gtRender);
  esLabs.onAuthChange(gtRender);
}
