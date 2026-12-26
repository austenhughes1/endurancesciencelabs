// ════════════════════════════════════════════════════════════════
// esformlab/access-codes.js
//
// Access codes on the esFormLab page (docs/esformlab.md 12.5). A code the
// admin makes gives a signed-in account one free full report: redeeming it
// gives a credit, and the credit, spent on one analysis, unlocks that
// analysis's report on screen and its PDF. Everything else stays behind the
// pass. The server decides (functions/access-codes.js: redeemAccessCode,
// spendAccessCredit; generateFormReport checks the PDF); this file is the
// page's side:
//   - /esformlab/?code=XXXX: the code is kept in this browser (localStorage,
//     so it survives sign-in and sign-up) and taken off the address; the
//     paywall's "Have a code?" field is filled with it;
//   - the signed-in user's credits (accessCredits, which they may read) are
//     watched; none are read while the admin acts as someone;
//   - eflReportUnlocked(): the pass, or a spent credit naming the saved
//     analysis on screen (the same client-side level as the pass: the PDF
//     is what the server checks);
//   - the paywall card's code field and its "use your free report" offer.
//
// Loaded before auth-paywall.js, whose applyPaywallState calls
// eflReportUnlocked and eflRenderCodeUI. Globals read when called:
// currentUser, isViewingSaved, currentSavedId (index.html),
// autosaveAnalysisForResume, applyPaywallState, signInWithGoogle
// (auth-paywall.js).
// ════════════════════════════════════════════════════════════════

var EFL_CODE_KEY = 'eflAccessCode';
var EFL_CODE_TTL_MS = 30 * 24 * 3600 * 1000;
var eflCredits = [];            // [{ id, code, expiresAt, spentAt, analysisIds }] (ms)
var eflCreditsUid = null;       // whose credits eflCredits holds
var eflCreditsStop = null;      // detaches the watcher
var eflCodeFormPref = null;     // the user's own open/closed choice ("Have a code?"), else null

// What the user typed, as the server reads it: spaces dropped, upper case.
function eflCleanCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, '').toUpperCase().slice(0, 40);
}
// Whether a cleaned code is one the server could know (normalizeCode in
// functions/access-codes.js): anything else is never sent, so a typo with a
// stray symbol doesn't use up one of the account's tries.
function eflCodeFormatOk(code) {
  return /^[A-Z0-9-]{3,32}$/.test(code);
}

// -- The code kept in this browser ---------------------------------
function eflStoredCode() {
  try {
    var v = JSON.parse(localStorage.getItem(EFL_CODE_KEY) || 'null');
    if (!v || typeof v.code !== 'string' || !v.code) return '';
    if (!(Date.now() - v.at < EFL_CODE_TTL_MS)) { localStorage.removeItem(EFL_CODE_KEY); return ''; }
    return v.code;
  } catch (e) { return ''; }
}
function eflKeepCode(code) {
  try { localStorage.setItem(EFL_CODE_KEY, JSON.stringify({ code: code, at: Date.now() })); } catch (e) {}
}
function eflForgetCode() {
  try { localStorage.removeItem(EFL_CODE_KEY); } catch (e) {}
}

// ?code=XXXX: keep it, and drop it from the address so a reload or a shared
// link doesn't carry it. Returns the code, or '' when there was none.
function eflTakeCodeFromUrl() {
  var params;
  try { params = new URLSearchParams(window.location.search); } catch (e) { return ''; }
  if (!params.has('code')) return '';
  var code = eflCleanCode(params.get('code'));
  try {
    params.delete('code');
    var qs = params.toString();
    history.replaceState(history.state, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
  } catch (e) {}
  if (code) eflKeepCode(code);
  return code;
}
var eflArrivedCode = eflTakeCodeFromUrl();
var eflArrivalNoticeShown = false;

// One message on arrival from a ?code= link, once sign-in (and, signed in,
// the pass state) is known.
function eflCodeArrivalNotice() {
  if (!eflArrivedCode || eflArrivalNoticeShown || !window.esLabs) return;
  if (!esLabs.authResolved) return;
  var user = esLabs.user;
  var ps = esLabs.getPassState ? esLabs.getPassState() : null;
  if (user && !(ps && ps.loaded)) return;
  eflArrivalNoticeShown = true;
  var code = eflArrivedCode;
  if (!user) {
    esLabs.toast('Code ' + code + ' saved. Sign in or create your free account, run your analysis, then use the code on your report.', { timeout: 15000 });
  } else if (ps && ps.unlocked) {
    eflForgetCode();
    esLabs.toast('You already have full access, so you don’t need code ' + code + '.', { timeout: 10000 });
  } else {
    esLabs.toast('Code ' + code + ' saved. Run your analysis, then use the code on your report to unlock it.', { timeout: 15000 });
  }
}

// -- Credits -------------------------------------------------------
function eflMs(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  return null;
}
function eflCreditFromDoc(id, d) {
  d = d || {};
  var ids = Array.isArray(d.analysisIds) ? d.analysisIds.filter(function (x) { return typeof x === 'string'; }) : [];
  if (typeof d.analysisId === 'string' && ids.indexOf(d.analysisId) === -1) ids.push(d.analysisId);
  return { id: id, code: typeof d.code === 'string' ? d.code : '', expiresAt: eflMs(d.expiresAt),
    spentAt: eflMs(d.spentAt), analysisIds: ids, fingerprint: typeof d.fingerprint === 'string' ? d.fingerprint : null };
}

// -- The analysis fingerprint, as the server takes it -----------------
// canonicalAnalysis + stableJson + sha256 in functions/access-codes.js, over
// the PDF request's report part (what downloadReport sends), so the report on
// screen unlocks exactly when its PDF would render: after a second "Complete
// analysis", for a second save of the same analysis, and reopened from My
// Sessions. access-codes.test.js checks both give the same hex.
var EFL_FP_FB_KEYS = ['hipDrop', 'hipDropAbs', 'hipDropDeg', 'lWristCross', 'rWristCross',
  'lKneeValgus', 'rKneeValgus', 'lKneeValgusDeg', 'rKneeValgusDeg', 'avgConfidence'];
function eflFpObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function eflFpNum(v) { return typeof v === 'number' && isFinite(v); }
function eflCanonicalAnalysis(phs, issues, sex, noFront) {
  var out = { v: 1, sex: sex === 'male' || sex === 'female' ? sex : null, noFront: noFront === true,
    phases: {}, issues: eflCleanIssues(issues) };
  phs = eflFpObj(phs) ? phs : {};
  PHASE_DEFS.forEach(function (def) {
    if (out.noFront && def.videoKey === 'front') return;
    var ph = Object.prototype.hasOwnProperty.call(phs, def.key) && eflFpObj(phs[def.key]) ? phs[def.key] : null;
    if (!ph || ph.noPose === true) return;
    if (def.videoKey === 'side') {
      if (!eflFpObj(ph.metrics)) return;
      var m = {};
      METRIC_ROWS.forEach(function (r) {
        if (isRelevant(def.key, r.key) && eflFpNum(ph.metrics[r.key])) m[r.key] = ph.metrics[r.key];
      });
      out.phases[def.key] = { sideView: ph.sideView !== false, m: m };
    } else {
      var src = eflFpObj(ph.frontBackMetrics) ? ph.frontBackMetrics : eflFpObj(ph.metrics) ? ph.metrics : null;
      if (!src) return;
      var f = {};
      EFL_FP_FB_KEYS.forEach(function (k) { if (eflFpNum(src[k])) f[k] = src[k]; });
      if (src.stanceSide === 'left' || src.stanceSide === 'right') f.stanceSide = src.stanceSide;
      if (src.hipDropRef === 'tilt-corrected' || src.hipDropRef === 'trunk') f.hipDropRef = src.hipDropRef;
      out.phases[def.key] = f;
    }
  });
  return out;
}
function eflStableJson(v) {
  if (Array.isArray(v)) return '[' + v.map(eflStableJson).join(',') + ']';
  if (eflFpObj(v)) {
    return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + eflStableJson(v[k]); }).join(',') + '}';
  }
  return JSON.stringify(v === undefined ? null : v);
}
// SHA-256 of a string's UTF-8 bytes, as hex (synchronous: applyPaywallState is).
var EFL_SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
function eflSha256Hex(str) {
  var s = unescape(encodeURIComponent(str)), n = s.length, i, t;
  var total = ((n + 8) >> 6) * 16 + 16, w = new Array(total);
  for (i = 0; i < total; i++) w[i] = 0;
  for (i = 0; i < n; i++) w[i >> 2] |= (s.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
  w[n >> 2] |= 0x80 << (24 - (n % 4) * 8);
  w[total - 2] = Math.floor(n * 8 / 0x100000000);
  w[total - 1] = (n * 8) | 0;
  var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var W = new Array(64);
  for (var j = 0; j < total; j += 16) {
    for (t = 0; t < 64; t++) {
      if (t < 16) { W[t] = w[j + t] | 0; continue; }
      var x = W[t - 15], y = W[t - 2];
      var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (t = 0; t < 64; t++) {
      var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      var t1 = (h + S1 + ((e & f) ^ (~e & g)) + EFL_SHA_K[t] + W[t]) | 0;
      var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      var t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map(function (v) { return ('0000000' + (v >>> 0).toString(16)).slice(-8); }).join('');
}
// The fingerprint of the report on screen (the PDF request's report part), or
// null when there is no report.
function eflCurrentFingerprint() {
  if (typeof lastIssues === 'undefined' || !lastIssues || typeof phases === 'undefined' ||
      typeof eflPhasePayload !== 'function') return null;
  try {
    return eflSha256Hex(eflStableJson(eflCanonicalAnalysis(eflPhasePayload(phases), lastIssues,
      typeof selectedSex !== 'undefined' ? selectedSex : null, typeof eflNoFront !== 'undefined' && eflNoFront === true)));
  } catch (e) { return null; }
}

// Watches the signed-in user's own credits. Not while the admin acts as someone:
// the rules let only the owner read them, and the admin has full access anyway.
function eflWatchCredits(user) {
  var uid = user && user.uid && !user.realUid ? user.uid : null;
  if (uid === eflCreditsUid) return;
  if (eflCreditsStop) { try { eflCreditsStop(); } catch (e) {} eflCreditsStop = null; }
  eflCredits = [];
  eflCreditsUid = uid;
  if (!uid) return;
  try {
    eflCreditsStop = esLabs.db.collection('accessCredits').where('uid', '==', uid).onSnapshot(function (snap) {
      eflCredits = snap.docs.map(function (d) { return eflCreditFromDoc(d.id, d.data()); });
      if (typeof applyPaywallState === 'function') applyPaywallState();
    }, function (err) {
      console.warn('access credits:', err && err.message);
    });
  } catch (e) { console.warn('access credits watch failed:', e && e.message); }
}

// The saved analysis on screen: the session opened from My Sessions, else the
// doc holding the live analysis (saved this run and unchanged since), else null.
function eflCurrentAnalysisId() {
  if (typeof isViewingSaved !== 'undefined' && isViewingSaved) {
    return (typeof currentSavedId !== 'undefined' && currentSavedId) ? currentSavedId : null;
  }
  var s = window.__eflSavedThisRun;
  return typeof s === 'string' && s ? s : null;
}
// The spent credit that unlocked analysis `id`, or null.
function eflCreditFor(id) {
  if (!id) return null;
  for (var i = 0; i < eflCredits.length; i++) {
    var c = eflCredits[i];
    if (c.spentAt && c.analysisIds.indexOf(id) !== -1) return c;
  }
  return null;
}
// The unused, unlapsed credit that lapses first, or null.
function eflOpenCredit(now) {
  now = now || Date.now();
  var open = eflCredits.filter(function (c) { return !c.spentAt && c.expiresAt && c.expiresAt > now; });
  open.sort(function (a, b) { return a.expiresAt - b.expiresAt; });
  return open[0] || null;
}
function eflHasPass() {
  var ps = window.esLabs && esLabs.getPassState ? esLabs.getPassState() : null;
  return !!(ps && ps.unlocked);
}
// The spent credit holding fingerprint `fp`, or null.
function eflCreditForFingerprint(fp) {
  if (!fp) return null;
  for (var i = 0; i < eflCredits.length; i++) {
    if (eflCredits[i].spentAt && eflCredits[i].fingerprint === fp) return eflCredits[i];
  }
  return null;
}
// Whether the report on screen shows in full: the pass, or a credit spent on it
// (its saved doc, or the same analysis by fingerprint).
function eflReportUnlocked() {
  if (eflHasPass()) return true;
  if (!eflCredits.some(function (c) { return c.spentAt; })) return false;
  return !!eflCreditFor(eflCurrentAnalysisId()) || !!eflCreditForFingerprint(eflCurrentFingerprint());
}

function eflFmtDay(ms) {
  try { return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }
  catch (e) { return ''; }
}

// -- The paywall card's code field and free-report offer -------------
// Called by applyPaywallState whenever the card may change.
function eflRenderCodeUI() {
  var offer = document.getElementById('pw-credit');
  var offerText = document.getElementById('pw-credit-text');
  var form = document.getElementById('pw-code-form');
  var toggle = document.getElementById('pw-code-toggle');
  var input = document.getElementById('pw-code-input');
  var credit = (typeof currentUser !== 'undefined' && currentUser) ? eflOpenCredit() : null;
  if (offer) {
    offer.hidden = !credit;
    if (credit && offerText) {
      offerText.textContent = 'You have one free full report' + (credit.code ? ' from code ' + credit.code : '') +
        '. Use it on this analysis to unlock its full report and PDF. Use it by ' + eflFmtDay(credit.expiresAt) + '.';
    }
  }
  var stored = eflStoredCode();
  if (input && stored && !input.value && document.activeElement !== input) input.value = stored;
  var open = eflCodeFormIsOpen(credit, stored);
  if (form) form.hidden = !open;
  if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
}

// The code field is open by default, so everyone on the paywall sees it. While a free
// report is on offer it starts folded (the offer is the next step); a code from a
// ?code= link always opens it; "Have a code?" opens or folds it by hand.
function eflCodeFormIsOpen(credit, stored) {
  if (stored) return true;
  if (eflCodeFormPref !== null) return eflCodeFormPref;
  return !credit;
}
function eflToggleCodeForm() {
  var credit = (typeof currentUser !== 'undefined' && currentUser) ? eflOpenCredit() : null;
  eflCodeFormPref = !eflCodeFormIsOpen(credit, eflStoredCode());
  eflRenderCodeUI();
  var input = document.getElementById('pw-code-input');
  var form = document.getElementById('pw-code-form');
  if (form && !form.hidden && input && input.focus) input.focus();
}

function eflCodeMessage(text, kind) {
  var el = document.getElementById('pw-code-msg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'pw-code-msg' + (kind ? ' pw-code-msg--' + kind : '');
}

// What each answer of redeemAccessCode says; kind good | bad.
function eflRedeemMessage(res) {
  var s = res && res.status;
  if (s === 'redeemed') {
    return { kind: 'good', text: 'Code accepted. You have one free full report: use it on this analysis, or on another one by ' +
      eflFmtDay(res.expiresAt) + '.' };
  }
  if (s === 'has-access') return { kind: 'good', text: 'You already have full access, so this code wasn’t needed and wasn’t used.' };
  if (s === 'wrong') return { kind: 'bad', text: 'That code isn’t right. Check the spelling and try again.' };
  if (s === 'expired') return { kind: 'bad', text: 'That code has expired.' };
  if (s === 'full') return { kind: 'bad', text: 'That code has been fully used.' };
  if (s === 'already-redeemed') return { kind: 'bad', text: 'You’ve already redeemed this code on this account.' };
  if (s === 'throttled') {
    var min = Math.max(1, Math.ceil((res.retryAfterSec || 60) / 60));
    return { kind: 'bad', text: 'Too many tries. Try again in ' + min + ' minute' + (min === 1 ? '' : 's') + '.' };
  }
  return { kind: 'bad', text: 'We couldn’t check the code. Try again in a moment.' };
}

var eflRedeeming = false;
async function eflRedeemCode(ev) {
  if (ev && ev.preventDefault) ev.preventDefault();
  if (eflRedeeming) return false;
  if (typeof currentUser === 'undefined' || !currentUser) { signInWithGoogle(); return false; }
  // Codes go to the real account, as purchases do: refuse while acting as someone.
  if (esLabs.requireNotActing && !esLabs.requireNotActing()) return false;
  var input = document.getElementById('pw-code-input');
  var btn = document.getElementById('pw-code-btn');
  var code = eflCleanCode(input ? input.value : '');
  if (!code) { eflCodeMessage('Enter your code.', 'bad'); return false; }
  if (!eflCodeFormatOk(code)) {
    eflForgetCode();   // a link's code like this would never work
    eflCodeMessage('A code is 3 to 32 letters, digits or hyphens. Check what you typed.', 'bad');
    return false;
  }
  eflRedeeming = true;
  var label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
  eflCodeMessage('');
  var res = null;
  try {
    var call = esLabs.firebase.app().functions('us-central1').httpsCallable('redeemAccessCode');
    res = ((await call({ code: code })) || {}).data || null;
  } catch (e) {
    console.warn('redeemAccessCode failed:', e && e.message);
  }
  eflRedeeming = false;
  if (btn) { btn.disabled = false; btn.textContent = label; }
  var s = res && res.status;
  // A final answer about this code: stop offering it from the link.
  if (s && s !== 'throttled') eflForgetCode();
  if (s === 'redeemed') {
    esLabs.track('code-redeemed', { code: res.code });
    // Shown now; the watcher brings the stored credit right after.
    if (!eflCredits.some(function (c) { return c.code === res.code; })) {
      eflCredits.push({ id: res.code + '__' + currentUser.uid, code: res.code, expiresAt: res.expiresAt, spentAt: null, analysisIds: [] });
    }
    if (input) input.value = '';
    eflCodeFormPref = null;   // folds while the new free report is on offer
  }
  var m = eflRedeemMessage(res);
  eflCodeMessage(m.text, m.kind);
  if (typeof applyPaywallState === 'function') applyPaywallState();
  // The offer sits at the top of the card, above the field: bring it into view.
  var offer = document.getElementById('pw-credit');
  if (s === 'redeemed' && offer && !offer.hidden) {
    var reduce = esLabs.prefersReducedMotion && esLabs.prefersReducedMotion();
    try { offer.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }); } catch (e) {}
    var useBtn = document.getElementById('pw-credit-btn');
    try { if (useBtn) useBtn.focus({ preventScroll: true }); } catch (e) {}
  }
  return false;
}

// "Use my free report on this analysis": confirm, save the analysis if it isn't
// saved yet (as checkout does), then spend the credit on that saved doc.
var eflSpending = false;
async function eflUseCredit(btn) {
  if (eflSpending) return;
  if (typeof currentUser === 'undefined' || !currentUser) { signInWithGoogle(); return; }
  if (esLabs.requireNotActing && !esLabs.requireNotActing()) return;
  var credit = eflOpenCredit();
  if (!credit) { if (typeof applyPaywallState === 'function') applyPaywallState(); return; }
  if (!window.confirm('Use your free full report on this analysis?\n\n' +
      'Its full report and PDF stay unlocked, in My Sessions too. The free report can’t be moved to another analysis, ' +
      'and changing a frame afterwards makes this a different analysis.')) return;
  eflSpending = true;
  var label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Unlocking…'; }
  var done = function () { eflSpending = false; if (btn) { btn.disabled = false; btn.textContent = label; } };
  var id = null;
  try { id = await autosaveAnalysisForResume(); } catch (e) { id = null; }
  if (!id) {
    done();
    esLabs.toast('We couldn’t save this analysis, so the free report wasn’t used. Try again.', { err: true });
    return;
  }
  var res = null, err = null;
  try {
    var call = esLabs.firebase.app().functions('us-central1').httpsCallable('spendAccessCredit');
    res = ((await call({ analysisId: id })) || {}).data || null;
  } catch (e) { err = e; }
  done();
  var s = res && res.status;
  if (s === 'spent' || s === 'unlocked') {
    if (s === 'spent') {
      esLabs.track('code-spent', { code: res.code || credit.code });
      credit.spentAt = Date.now();
      credit.analysisIds = [id];
      credit.fingerprint = res.fingerprint || null;
    } else if (!eflCreditFor(id)) {
      var holder = eflCredits.filter(function (c) { return c.spentAt && c.code === res.code; })[0];
      if (holder) holder.analysisIds.push(id);
    }
    if (typeof applyPaywallState === 'function') applyPaywallState();
    esLabs.toast('Full report unlocked. Its PDF is ready to download.');
  } else if (s === 'has-access') {
    if (typeof applyPaywallState === 'function') applyPaywallState();
    esLabs.toast('You already have full access, so your free report wasn’t used.');
  } else if (s === 'no-credit') {
    esLabs.toast('Your free report has lapsed or was already used.', { err: true });
  } else {
    console.warn('spendAccessCredit failed:', err && err.message);
    esLabs.toast('We couldn’t unlock the report. Try again in a moment.' + (err && err.message ? ' (' + err.message + ')' : ''), { err: true });
  }
}

if (window.esLabs) {
  esLabs.onAuthChange(function (user) {
    eflWatchCredits(user);
    eflCodeArrivalNotice();
  });
  esLabs.onPassChange(function () { eflCodeArrivalNotice(); });
}
