// ════════════════════════════════════════════════════════════════
// admin/users/add-user.js
//
// Manage Users' "Add user" dialog. The admin types the person's email,
// an optional name and role, and a temporary password (one is made for
// them; they can change it), and chooses whether to email the person
// their sign-in details. adminCreateUser (functions/new-accounts.js)
// makes the account; the dialog then shows the details with a Copy
// button, so they can be passed on by hand when no email went out.
// The person is asked to choose their own password after they sign in
// (shared/site.js, users/{uid}.tempPassword).
//
// The helpers at the top have no DOM; admin/users/add-user.test.js
// checks them. docs/admin-add-user.md.
// ════════════════════════════════════════════════════════════════
'use strict';

var MU_SITE = 'https://endurancesciencelabs.com';
// No 0/O, 1/I/l: the password may be read off a screen or out loud.
var MU_PW_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
var MU_PW_MIN = 8, MU_PW_MAX = 128;   // as functions/new-accounts.js

// A temporary password like "Kq7m-Xp3t-Rw9z": three groups of four, with
// an upper-case letter, a lower-case letter and a digit.
// randInt(n) -> 0..n-1, uniform; the page uses crypto.getRandomValues.
function muGenPassword(randInt) {
  for (;;) {
    var groups = [];
    for (var g = 0; g < 3; g++) {
      var s = '';
      for (var i = 0; i < 4; i++) s += MU_PW_ALPHABET.charAt(randInt(MU_PW_ALPHABET.length));
      groups.push(s);
    }
    var pw = groups.join('-');
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[0-9]/.test(pw)) return pw;
  }
}
function muCryptoRandInt(n) {
  var buf = new Uint32Array(1), lim = Math.floor(0x100000000 / n) * n;
  do { crypto.getRandomValues(buf); } while (buf[0] >= lim);
  return buf[0] % n;
}

// The form's values -> { field, message } for the first problem, or null.
// The server checks the same things; this keeps the round trip for real errors.
function muAddProblem(v) {
  var email = String(v.email || '').trim();
  if (!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(email)) return { field: 'email', message: 'Enter the person’s email address.' };
  if (String(v.name || '').indexOf('@') !== -1) return { field: 'name', message: 'Enter a name, not an email address.' };
  var pw = String(v.password || '');
  if (pw.length < MU_PW_MIN || pw.length > MU_PW_MAX) return { field: 'password', message: 'The temporary password must be ' + MU_PW_MIN + ' to ' + MU_PW_MAX + ' characters.' };
  if (/\s/.test(pw)) return { field: 'password', message: 'The temporary password can’t contain spaces.' };
  return null;
}

function muSignInUrl(email) {
  return MU_SITE + '/account/?setup=1&email=' + encodeURIComponent(email);
}

// What "Copy sign-in details" copies.
function muCredText(email, password) {
  return 'Email: ' + email + '\nTemporary password: ' + password + '\nSign in: ' + muSignInUrl(email) + '\n';
}

function muAddEsc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// The dialog after adminCreateUser answered. res: its data; password: what was sent.
function muAddResultHtml(res, password) {
  var who = res.name ? muAddEsc(res.name) + ' (' + muAddEsc(res.email) + ')' : muAddEsc(res.email);
  var how = {
    sent: ['good', 'Account created and emailed', 'We emailed ' + muAddEsc(res.email) + ' their email and temporary password.'],
    skipped: ['good', 'Account created', 'No email was sent. Pass these sign-in details on to them.'],
    failed: ['warn', 'Account created, but the email didn’t send', 'Pass these sign-in details on to them by hand. The server log has the mail error.'],
    not_configured: ['warn', 'Account created, but email isn’t set up', 'SMTP_USER and SMTP_PASS aren’t set for the functions, so nothing was emailed. Pass these sign-in details on by hand.']
  }[res.emailed] || ['warn', 'Account created', 'Pass these sign-in details on to them.'];
  return '<div class="esl-callout esl-callout--' + how[0] + '" role="status">'
    + '<p class="esl-callout-title">' + how[1] + '</p>'
    + '<p class="mu-add-p">' + who + ' is a new ' + (res.role === 'coach' ? 'coach' : 'athlete') + '. ' + how[2] + '</p>'
    + '</div>'
    + '<dl class="mu-add-creds">'
    + '<dt>Email</dt><dd>' + muAddEsc(res.email) + '</dd>'
    + '<dt>Temporary password</dt><dd class="mu-add-pw">' + muAddEsc(password) + '</dd>'
    + '<dt>Sign in</dt><dd>' + muAddEsc(muSignInUrl(res.email)) + '</dd>'
    + '</dl>'
    + '<p class="esl-hint">They’ll be asked to choose their own password after they sign in. The temporary password isn’t kept anywhere: copy it now if you need it.</p>';
}

// ── The dialog ───────────────────────────────────────────────────
(function () {
  if (typeof document === 'undefined') return;
  var overlay = document.getElementById('mu-add');
  var openBtn = document.getElementById('mu-add-btn');
  if (!overlay || !openBtn) return;
  var form = document.getElementById('mu-add-form');
  var done = document.getElementById('mu-add-done');
  var err = document.getElementById('mu-add-error');
  var submit = document.getElementById('mu-add-submit');
  var f = {
    email: document.getElementById('mu-add-email'),
    name: document.getElementById('mu-add-name'),
    role: document.getElementById('mu-add-role'),
    password: document.getElementById('mu-add-password'),
    send: document.getElementById('mu-add-send')
  };
  var dialog = null, busy = false, created = false, lastCreds = '';

  function newPassword() { f.password.value = muGenPassword(muCryptoRandInt); }
  function showError(field, msg) {
    err.textContent = msg || '';
    Object.keys(f).forEach(function (k) { f[k].removeAttribute('aria-invalid'); });
    if (field && f[field]) { f[field].setAttribute('aria-invalid', 'true'); try { f[field].focus(); } catch (e) {} }
  }
  function resetForm() {
    form.reset();
    f.send.checked = true;
    newPassword();
    showError(null, '');
    form.hidden = false;
    done.hidden = true;
    done.innerHTML = '';
  }
  function open() {
    resetForm();
    created = false;
    overlay.hidden = false;
    // Escape is handled below, so it can wait while a create is under way.
    dialog = esLabs.openDialog(overlay, { trigger: openBtn, initialFocus: f.email, dismissable: false });
  }
  function hide() {
    if (busy) return;
    overlay.hidden = true;
    if (dialog) { dialog.close(); dialog = null; }
    lastCreds = '';
    done.innerHTML = '';
    f.password.value = '';
    if (created && typeof window.muRetryLoad === 'function') window.muRetryLoad();
    created = false;
  }

  openBtn.addEventListener('click', open);
  overlay.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); hide(); }
  });
  overlay.addEventListener('click', function (e) {
    var t = e.target;
    if (t.closest('[data-mu-add-close]')) { hide(); return; }
    if (t.closest('[data-mu-add-newpw]')) { newPassword(); f.password.focus(); return; }
    if (t.closest('[data-mu-add-another]')) { resetForm(); f.email.focus(); return; }
    if (t.closest('[data-mu-add-copy]')) { copy(t.closest('[data-mu-add-copy]')); }
  });

  form.addEventListener('input', function (e) {
    if (e.target.getAttribute('aria-invalid') === 'true') showError(null, '');
  });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    var v = { email: f.email.value.trim(), name: f.name.value.trim(), role: f.role.value, password: f.password.value, sendEmail: f.send.checked };
    var p = muAddProblem(v);
    if (p) { showError(p.field, p.message); return; }
    showError(null, '');
    busy = true;
    submit.disabled = true;
    submit.textContent = v.sendEmail ? 'Creating and emailing…' : 'Creating…';
    esLabs.firebase.app().functions('us-central1').httpsCallable('adminCreateUser')(v).then(function (res) {
      var d = (res && res.data) || {};
      created = true;
      lastCreds = muCredText(d.email, v.password);
      form.hidden = true;
      done.innerHTML = muAddResultHtml(d, v.password)
        + '<div class="mu-add-done-actions">'
        + '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-mu-add-copy>Copy sign-in details</button>'
        + '<span class="mu-add-grow"></span>'
        + '<button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-mu-add-another>Add another</button>'
        + '<button type="button" class="esl-btn esl-btn--sm" data-mu-add-close>Done</button>'
        + '</div>';
      done.hidden = false;
      f.password.value = '';
      var c = done.querySelector('[data-mu-add-copy]');
      try { c.focus(); } catch (e2) {}
    }).catch(function (e2) {
      var code = String(e2 && e2.code || '').replace(/^functions\//, '');
      showError(code === 'already-exists' || /email/i.test(e2 && e2.message || '') ? 'email' : null,
        (e2 && e2.message && code !== 'internal' && code !== 'unavailable') ? e2.message
          : 'Could not create the account. Check your connection and try again.');
    }).then(function () {
      busy = false;
      submit.disabled = false;
      submit.textContent = 'Create account';
    });
  });

  function copy(btn) {
    var text = lastCreds;
    function said(ok) {
      btn.textContent = ok ? 'Copied' : 'Select and copy them above';
      setTimeout(function () { btn.textContent = 'Copy sign-in details'; }, 2500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { said(true); }, function () { said(false); });
    } else {
      said(false);
    }
  }
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { muGenPassword: muGenPassword, muAddProblem: muAddProblem, muSignInUrl: muSignInUrl, muCredText: muCredText, muAddResultHtml: muAddResultHtml, MU_PW_ALPHABET: MU_PW_ALPHABET };
}
