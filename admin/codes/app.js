// ════════════════════════════════════════════════════════════════
// admin/codes/app.js
//
// "Access codes": the admin makes esFormLab access codes and sees how they
// did (docs/esformlab.md 12.5). Everything goes through the admin-only
// callables in functions/access-codes.js: adminCreateAccessCode,
// adminListAccessCodes, adminSetAccessCodeActive. The rules give clients
// no access to accessCodes, so the gate below is only the page's UX.
// esformlab/access-codes.test.js checks the helpers here.
// ════════════════════════════════════════════════════════════════
'use strict';

var AC_SITE = 'https://endurancesciencelabs.com';
var acCodes = [];
var acLoaded = false;
var acGen = 0;   // goes up on sign-out, so an answer that arrives after it is dropped

function acEsc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// 'YYYY-MM-DD' from the date field -> the end of that day in this browser's time, ms; else null.
function acRedeemByMs(v) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  if (!m) return null;
  var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999);
  return isNaN(d.getTime()) ? null : d.getTime();
}
function acDateInput(ms) {
  var d = new Date(ms), p = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function acFmtDay(ms) {
  if (!ms) return '';
  try { return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
  catch (e) { return ''; }
}
function acLink(code) { return AC_SITE + '/esformlab/?code=' + encodeURIComponent(code); }

// The table body for a list from adminListAccessCodes.
function acRowsHtml(list, now) {
  now = now || Date.now();
  if (!list.length) return '<tr><td colspan="9" class="esl-small">No codes yet.</td></tr>';
  return list.map(function (c) {
    var ended = !c.active || (c.redeemBy && c.redeemBy < now);
    var full = c.redemptions >= c.maxRedemptions;
    var status = !c.active ? '<span class="esl-badge">Off</span>'
      : (c.redeemBy && c.redeemBy < now) ? '<span class="esl-badge">Expired</span>'
      : full ? '<span class="esl-badge esl-badge--warn">Fully used</span>'
      : '<span class="esl-badge esl-badge--good">On</span>';
    var code = acEsc(c.code);
    return '<tr class="' + (ended ? 'ac-off' : '') + '">' +
      '<td><span class="ac-code">' + code + '</span></td>' +
      '<td>' + acEsc(c.note) + '</td>' +
      '<td class="num">' + Number(c.redemptions) + ' / ' + Number(c.maxRedemptions) + '</td>' +
      '<td class="num">' + Number(c.spent) + '</td>' +
      '<td class="num">' + Number(c.open) + '</td>' +
      '<td class="num">' + Number(c.lapsed) + '</td>' +
      '<td>' + acEsc(acFmtDay(c.redeemBy)) + '</td>' +
      '<td>' + status + '</td>' +
      '<td><div class="ac-actions">' +
        '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-ac-copy="' + code + '">Copy link</button>' +
        '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-ac-toggle="' + code + '" data-ac-on="' + (c.active ? '0' : '1') + '">' +
          (c.active ? 'Turn off' : 'Turn on') + '</button>' +
      '</div></td></tr>';
  }).join('');
}

function acFns() { return esLabs.firebase.app().functions('us-central1'); }
function acError(e) { return (e && e.message) ? e.message : 'Something went wrong. Try again.'; }

function acLoad() {
  var table = document.getElementById('ac-table');
  var gen = acGen;
  table.setAttribute('aria-busy', 'true');
  return acFns().httpsCallable('adminListAccessCodes')().then(function (res) {
    if (gen !== acGen) return;
    acCodes = (res && res.data && res.data.codes) || [];
    document.getElementById('ac-body').innerHTML = acRowsHtml(acCodes);
    acLoaded = true;
  }).catch(function (e) {
    if (gen !== acGen) return;
    document.getElementById('ac-body').innerHTML = '<tr><td colspan="9" class="esl-field-error">Could not load the codes: ' + acEsc(acError(e)) + '</td></tr>';
  }).then(function () { table.removeAttribute('aria-busy'); });
}

function acCreate(ev) {
  ev.preventDefault();
  var err = document.getElementById('ac-error');
  var btn = document.getElementById('ac-create');
  err.textContent = '';
  var redeemBy = acRedeemByMs(document.getElementById('ac-by').value);
  var max = Number(document.getElementById('ac-max').value);
  if (!redeemBy) { err.textContent = 'Pick a redeem-by date.'; return; }
  if (!Number.isInteger(max) || max < 1) { err.textContent = 'Most redemptions is a whole number, 1 or more.'; return; }
  var payload = {
    code: document.getElementById('ac-code').value.trim(),
    redeemBy: redeemBy,
    maxRedemptions: max,
    note: document.getElementById('ac-note').value.trim()
  };
  btn.disabled = true; btn.textContent = 'Creating…';
  var gen = acGen;
  acFns().httpsCallable('adminCreateAccessCode')(payload).then(function (res) {
    if (gen !== acGen) return;
    var code = res && res.data && res.data.code;
    document.getElementById('ac-made').innerHTML = '<div class="esl-callout" role="note"><p class="esl-callout-title">Code ' +
      acEsc(code) + ' is live</p>Share it as typed, or as this link (it fills the code in after sign-in):<br>' +
      '<span class="ac-link">' + acEsc(acLink(code)) + '</span> ' +
      '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-ac-copy="' + acEsc(code) + '">Copy link</button></div>';
    document.getElementById('ac-code').value = '';
    document.getElementById('ac-note').value = '';
    return acLoad();
  }).catch(function (e) {
    err.textContent = acError(e);
  }).then(function () { btn.disabled = false; btn.textContent = 'Create code'; });
}

function acToggle(code, on, btn) {
  if (!on && !window.confirm('Turn off ' + code + '? Nobody new can redeem it. Free reports already redeemed with it stay usable until they lapse.')) return;
  btn.disabled = true;
  acFns().httpsCallable('adminSetAccessCodeActive')({ code: code, active: on }).then(function () {
    esLabs.toast(code + (on ? ' is on.' : ' is off.'));
    return acLoad();
  }).catch(function (e) {
    btn.disabled = false;
    esLabs.toast('Could not change ' + code + ': ' + acError(e), { err: true });
  });
}

function acCopy(code) {
  var link = acLink(code);
  var done = function () { esLabs.toast('Copied ' + link); };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(link).then(done, function () { window.prompt('Copy the link:', link); });
  } else {
    window.prompt('Copy the link:', link);
  }
}

// Signed out, or another account: the codes leave the page, not only the view,
// so nobody at this tab can read them afterwards (the page doesn't reload).
function acForget() {
  acGen++;
  acCodes = [];
  acLoaded = false;
  document.getElementById('ac-body').innerHTML = '';
  document.getElementById('ac-made').innerHTML = '';
}

if (typeof esLabs !== 'undefined' && document.getElementById('ac-app')) {
  esLabs.mountNav('#ac-nav', { active: '' });
  esLabs.mountAuthGate('#ac-gate', {
    eyebrow: '◉ Admin',
    headline: 'Access codes',
    sub: 'This console is restricted to the Endurance Science Labs admin account. Sign in to continue.',
    microcopy: 'Admin account only',
    requireAdmin: true,
    emailDefault: 'signin',
    foot: '<a href="/account/">&larr; Back to my account</a>'
  });
  document.getElementById('ac-by').value = acDateInput(Date.now() + 30 * 24 * 3600 * 1000);
  document.getElementById('ac-form').addEventListener('submit', acCreate);
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-ac-copy],[data-ac-toggle]') : null;
    if (!t) return;
    if (t.hasAttribute('data-ac-copy')) acCopy(t.getAttribute('data-ac-copy'));
    else acToggle(t.getAttribute('data-ac-toggle'), t.getAttribute('data-ac-on') === '1', t);
  });
  esLabs.onAuthChange(function (user) {
    var app = document.getElementById('ac-app');
    if (user && (user.realUid || user.uid) === esLabs.ADMIN_UID) {
      app.classList.add('show');
      if (!acLoaded) acLoad();
    } else {
      app.classList.remove('show');
      acForget();
    }
  });
}
