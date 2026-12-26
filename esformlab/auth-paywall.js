// ════════════════════════════════════════════════════════════════
// esformlab/auth-paywall.js
//
// esFormLab-specific paywall + post-auth UI hooks. All cross-site
// auth / pass / billing logic lives in /shared/site.js (esLabs) --
// this file only wires the shared state to esFormLab's page-specific
// DOM: the blur on the report, the "My Sessions" button, save buttons,
// the auto-save-before-checkout flow, and the read-only fetch of the
// computed_ranges/{sex} reference data.
//
// Globals consumed (set by the main inline script):
//   currentUser, auth2, selectedSex, liveRanges, MIN_N, PHASE_DEFS,
//   METRIC_ROWS, isRelevant, phases, lastIssues, savedAnalysesList,
//   setSex, viewSavedAnalysis, loadAnalysesList, updateRangesStatus,
//   getDetectionQuality, eflNoFront, eflActivePhaseDefs,
//   capturePhaseImages; from saved-analyses.js: eflBuildAnalysisDoc,
//   eflSessionNameDate, eflStoreFrameSnapshot, eflSnapClearAll,
//   eflSnapKeepOnly, eflWithTimeout, runCompare.
// ════════════════════════════════════════════════════════════════

// -- Read-only fetch of the computed_ranges reference data --------
async function loadLiveRanges() {
  try {
    var db = esLabs.db;
    var results = await Promise.allSettled([
      db.collection('computed_ranges').doc('male').get(),
      db.collection('computed_ranges').doc('female').get(),
      db.collection('computed_ranges').doc('combined').get(),
    ]);
    var mSnap = results[0], fSnap = results[1], cSnap = results[2];
    if (mSnap.status==='fulfilled'&&mSnap.value.exists) liveRanges.male     = mSnap.value.data().phases||null;
    if (fSnap.status==='fulfilled'&&fSnap.value.exists) liveRanges.female   = fSnap.value.data().phases||null;
    if (cSnap.status==='fulfilled'&&cSnap.value.exists) liveRanges.combined = cSnap.value.data().phases||null;
    var mN = liveRanges.male     ? Object.keys(liveRanges.male).length     : 0;
    var fN = liveRanges.female   ? Object.keys(liveRanges.female).length   : 0;
    var cN = liveRanges.combined ? Object.keys(liveRanges.combined).length : 0;
    console.log('esFormLab: loaded live ranges -- male: '+mN+', female: '+fN+', combined: '+cN+' phases');
    updateRangesStatus();
  } catch (e) { console.warn('esFormLab: could not fetch live ranges.', e.message); }
}

// -- esFormLab-specific reactions to auth state changes -----------
// The profile's gender preselects the grading sex, but never the real admin's
// own (unless acting as an athlete, whose profile it then is): the admin's
// device analyses other runners, at events too (event-report.js), and the
// admin's sex would grade them silently. The admin picks it at Step 1.
function loadUserProfile(uid) {
  try {
    if (esLabs.isAdmin() && !esLabs.isActingAs()) return;
    esLabs.db.collection('users').doc(uid).get().then(function (doc) {
      if (doc.exists) {
        var data = doc.data();
        if (data.gender && (data.gender === 'male' || data.gender === 'female') && !selectedSex) {
          setSex(data.gender);
        }
      }
    }).catch(function (e) {
      console.warn('Could not load user profile:', e.message);
    });
  } catch (e) {
    console.warn('loadUserProfile error:', e.message);
  }
}

// Inline onclick="" handlers still call these by name -- keep as
// thin wrappers over esLabs.
function signInWithGoogle() {
  if (esLabs.user) { currentUser = esLabs.user; updateAuthUI(); return; }
  var showGate = function () {
    if (typeof esLabs.openSignIn === 'function') { esLabs.openSignIn(); return; }
    if (typeof esflGate !== 'undefined' && esflGate && esflGate.show) esflGate.show();
  };
  if (!esLabs.googleOAuthAvailable()) { showGate(); return; }
  var p = esLabs.signInGoogle();
  if (p && p.catch) p.catch(function (e) { console.warn('Google sign-in failed:', e && e.message); showGate(); });
}
function signOutUser() { esLabs.signOut(); }
function openCustomerPortal() { return esLabs.openCustomerPortal(); }

// The page holds one person's analysis (phases, report, saved session, grading sex), so when
// the effective user changes away from a signed-in uid -- sign-out, another account, act-as
// starting or stopping -- the page reloads instead of showing it to the next person. First
// sign-in (from the initial null) and the same uid again (a repeat notification) do nothing.
// The local frame snapshots are cleared first. Returns the promise that ends in the reload.
var eflAuthUid;   // undefined until the first notification
function eflEffectiveUserChanged(uid) {
  var prev = eflAuthUid;
  eflAuthUid = uid;
  return !!prev && prev !== uid;
}
function eflLeaveForOtherUser() {
  // Nothing can be saved to either account while the reload is pending.
  currentUser = null;
  savedAnalysesList = [];
  return eflWithTimeout(eflSnapClearAll(), 1500, null).then(function () { window.location.reload(); });
}
// A sign-out or switch on another page (or a session that expired between visits) never
// reaches this page's listener, so once auth has resolved on each page load the snapshots
// of every other account go: all of them when nobody is signed in, else all but the
// signed-in user's (and, while acting as an athlete, the admin's own). Never blocks anything.
function eflPruneSnapshotsFor(user) {
  if (!user || !user.uid) return eflWithTimeout(eflSnapClearAll(), 5000, null);
  var keep = [user.uid];
  if (user.realUid) keep.push(user.realUid);
  return eflWithTimeout(eflSnapKeepOnly(keep), 5000, null);
}
if (typeof esLabs.whenAuthReady === 'function') {
  esLabs.whenAuthReady().then(eflPruneSnapshotsFor, function () {});
}

// Wire auth + pass state from the shared module to esFormLab's DOM.
esLabs.onAuthChange(async function (user) {
  if (eflEffectiveUserChanged(user && user.uid ? user.uid : null)) return eflLeaveForOtherUser();
  currentUser = user;
  updateAuthUI();
  eflHandlePaidReturn();
  if (user) {
    await loadAnalysesList();
    loadUserProfile(user.uid);
    maybeResumeAfterCheckout();
    eflContinueSessionBooking();
  } else {
    savedAnalysesList = [];
  }
});

esLabs.onPassChange(function () { applyPaywallState(); eflHandlePaidReturn(); });

// -- Ownership-aware UI (D7): pass chip, owned upsells, post-checkout toast --
function eflPassChipText(ps) {
  if (!ps || !ps.unlocked) return '';
  if (ps.source === 'coaching-bundle') return 'Pass active \u00b7 Full Access';
  if (ps.until) {
    try {
      var d = new Date(ps.until * 1000);
      if (!isNaN(d.getTime())) return 'Pass active \u00b7 until ' + d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (e) {}
  }
  return 'Pass active';
}
function eflUpdateOwnedUI() {
  var ps = esLabs.getPassState ? esLabs.getPassState() : null;
  var chip = document.getElementById('esfl-pass-chip');
  if (chip) {
    var txt = (typeof currentUser !== 'undefined' && currentUser) ? eflPassChipText(ps) : '';
    chip.textContent = txt;
    chip.hidden = !txt;
  }
  // "No pass yet? Save it anyway." only for people without a pass.
  var note = document.getElementById('save-pass-note');
  if (note) note.hidden = !!(ps && ps.unlocked);
  // Coaching subscribers: no upsell to coaching they already have.
  var cca = document.getElementById('coaching-cta-section');
  if (cca) {
    if (cca.__eflSellHtml == null) cca.__eflSellHtml = cca.innerHTML;
    var coached = !!(ps && ps.hasCoaching);
    if (coached && !cca.__eflCoachMode) {
      cca.innerHTML = '<div class="cca-eyebrow">&#9670; You have a coach</div>' +
        '<h2 class="cca-title">Talk it through with your coach</h2>' +
        '<div class="cca-body">Bring these findings to your next check-in and work through the cues together.</div>' +
        '<a href="/coaching/" class="cca-btn">Go to coaching <span class="cca-arrow">&#8594;</span></a>';
      cca.__eflCoachMode = true;
    } else if (!coached && cca.__eflCoachMode) {
      cca.innerHTML = cca.__eflSellHtml;
      cca.__eflCoachMode = false;
    }
  }
}
// Back from Stripe (?paid=1): acknowledge now, confirm once the webhook has granted the pass.
var eflPaidToast = null;
function eflHandlePaidReturn() {
  var params;
  try { params = new URLSearchParams(window.location.search); } catch (e) { return; }
  if (params.get('paid') !== '1') return;
  var ps = esLabs.getPassState ? esLabs.getPassState() : null;
  if (ps && ps.unlocked) {
    if (eflPaidToast) eflPaidToast.dismiss();
    eflPaidToast = null;
    esLabs.toast('Pass unlocked \u2014 your full report is ready.');
    try {
      params.delete('paid');
      var qs = params.toString();
      history.replaceState(history.state, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
    } catch (e) {}
  } else if (!eflPaidToast && esLabs.user) {
    eflPaidToast = esLabs.toast('Pass unlocked \u2014 finishing setup\u2026', { timeout: 10 * 60 * 1000 });
  }
}

// -- Paywall blur toggle ------------------------------------------
// The report shows in full with the pass, or when an access-code credit was spent on the
// saved analysis on screen (eflReportUnlocked, access-codes.js). Compare stays on the pass.
function eflReportShowsFull() {
  if (typeof eflReportUnlocked === 'function') return eflReportUnlocked();
  return !!esLabs.getPassState().unlocked;
}
function applyPaywallState() {
  eflUpdateOwnedUI();
  var full = eflReportShowsFull();
  if (typeof eflRenderCodeUI === 'function') eflRenderCodeUI();
  var locked = document.getElementById('report-locked-content');
  var summary = document.getElementById('summary-section');
  var coachingCta = document.getElementById('coaching-cta-section');
  var footnotes = document.getElementById('report-footnotes');
  var paywall = document.getElementById('paywall-card');
  var anomalyBanner = document.getElementById('anomaly-banner');
  // The disclaimer footnotes always stay readable; the intro matches what a locked user sees.
  if (footnotes) footnotes.classList.remove('paywall-blur');
  var reportSub = document.getElementById('report-section-sub');
  if (reportSub) {
    if (reportSub.__eflUnlockedHtml == null) reportSub.__eflUnlockedHtml = reportSub.innerHTML;
    if (full) reportSub.innerHTML = reportSub.__eflUnlockedHtml;
    else reportSub.textContent = 'Unlock your full report to see what each finding means, why it might matter, and the form cues to work on.';
  }
  // An open Compare shows or blurs its verdicts by the pass too (F38): redraw it.
  var cmpOv = document.getElementById('compare-overlay');
  if (cmpOv && cmpOv.classList && cmpOv.classList.contains('open') && document.getElementById('compare-a') &&
      typeof runCompare === 'function') {
    try { runCompare(); } catch (e) { console.warn('compare redraw failed:', e && e.message); }
  }
  if (full) {
    if (locked) locked.classList.remove('paywall-blur');
    if (summary) summary.classList.remove('paywall-blur');
    if (coachingCta) coachingCta.classList.remove('paywall-blur');
    if (paywall) paywall.style.display = 'none';
    if (anomalyBanner) anomalyBanner.style.display = 'none';
  } else {
    if (locked) locked.classList.add('paywall-blur');
    if (summary) summary.classList.add('paywall-blur');
    if (coachingCta) coachingCta.classList.add('paywall-blur');
    if (paywall) paywall.style.display = 'block';
    if (anomalyBanner && anomalyBanner.getAttribute('data-populated') === '1') {
      anomalyBanner.style.display = 'flex';
    }
  }
}

// -- Stripe checkouts with pre-save autosave ------------------------
// btn: the button pressed, which shows progress (may be null). start: starts the
// shared module's checkout and returns its promise.
async function eflCheckoutWithAutosave(btn, busyLabel, start, what) {
  if (!currentUser) { signInWithGoogle(); return; }
  // Purchases always go to the real account (owner decision D7): while acting as an athlete,
  // refuse here, before anything is written to the athlete's sessions. requireNotActing shows
  // the refusal toast itself.
  if (esLabs.requireNotActing && !esLabs.requireNotActing()) return;
  var originalLabel = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = busyLabel; btn.setAttribute('data-efl-label', originalLabel); }
  try {
    // Stripe Checkout is a full-page redirect, so all in-memory state
    // (videos, scrubbed frames, computed angles) gets cleared on return.
    // Save the analysis to the user's library first so we can auto-load
    // it back after payment via the resume flag in localStorage.
    var resumeId = await autosaveAnalysisForResume();
    if (resumeId) {
      try { localStorage.setItem('esformlab_resume_id', resumeId); } catch (e) {}
    }
    await start();
  } catch (e) {
    // A refusal the shared module already showed (e.handled) needs no second message.
    if (!(e && e.handled)) {
      console.error(what + ' error:', e);
      alert('Could not start checkout: ' + (e && e.message ? e.message : e));
    }
    if (btn) { btn.disabled = false; btn.textContent = originalLabel; btn.removeAttribute('data-efl-label'); }
  }
}

// Back from Stripe with the browser's Back button, the page can come from the back/forward
// cache with the checkout button still disabled and saying "Opening checkout...": restore it.
window.addEventListener('pageshow', function (e) {
  if (!e.persisted) return;
  document.querySelectorAll('[data-efl-label]').forEach(function (b) {
    b.disabled = false;
    b.textContent = b.getAttribute('data-efl-label');
    b.removeAttribute('data-efl-label');
  });
});

// The 90-day pass. trigger: the button pressed (the report's #paywall-cta-btn when omitted).
function startPassCheckout(trigger) {
  var btn = trigger && trigger.nodeType === 1 ? trigger : document.getElementById('paywall-cta-btn');
  return eflCheckoutWithAutosave(btn, 'Saving and opening checkout...', function () {
    return esLabs.startPassCheckout({
      successUrl: window.location.origin + '/esformlab/?paid=1',
      cancelUrl: window.location.href
    });
  }, 'startPassCheckout');
}

// The one-on-one Running Form Analysis Session (upload screen, paywall, coaching CTA).
// Back from Stripe with ?session=paid, which esLabs.ackFormSessionReturn acknowledges.
function startFormSessionCheckout(trigger) {
  var btn = trigger && trigger.nodeType === 1 ? trigger : null;
  return eflCheckoutWithAutosave(btn, 'Opening checkout...', function () {
    return esLabs.startFormSessionCheckout({
      successUrl: window.location.origin + '/esformlab/?session=paid',
      cancelUrl: window.location.href
    });
  }, 'startFormSessionCheckout');
}

// "Book a session" on the sign-in screen. Signed out, the choice is kept in this page only
// (eflBookAt, never in the browser's storage: Google's popup and the email forms all finish
// in the same page load) and the visitor is pointed to the sign-in card; once they sign in,
// eflContinueSessionBooking asks before it opens the session checkout, so on a shared device
// the next person to sign in isn't sent there by someone else's click.
var EFL_BOOK_TTL_MS = 30 * 60 * 1000;
var eflBookAt = null;
function bookSessionFromGate(btn) {
  if (currentUser) return startFormSessionCheckout(document.querySelector('.fs-card-btn') || btn);
  eflBookAt = Date.now();
  var host = btn && btn.closest ? btn.closest('.eslabs-gate') : null;
  var note = host ? host.querySelector('.efl-gs-note') : null;
  if (note) note.textContent = 'First, sign in or create your free account. Checkout for your session opens right after.';
  var google = host ? host.querySelector('[data-eslabs-google]') : null;
  if (google && google.focus) google.focus();
}
// After sign-in: if Book was pressed on the sign-in screen on this page within the last 30
// minutes, ask, then open the session checkout. The choice is used once, asked or not.
// Returns true when the checkout started.
function eflContinueSessionBooking() {
  var at = eflBookAt;
  eflBookAt = null;
  var age = Date.now() - Number(at);
  if (!at || !(age >= 0 && age <= EFL_BOOK_TTL_MS)) return false;
  if (!window.confirm('Continue to book your Running Form Analysis Session? Checkout opens next.')) return false;
  startFormSessionCheckout(document.querySelector('.fs-card-btn'));
  return true;
}

// Returns the id of the saved session to reopen after checkout, or null. A saved session
// being viewed resumes itself; a live analysis already saved this run and unchanged since
// (window.__eflSavedThisRun holds its doc id) is reused rather than saved twice; otherwise
// the live analysis is saved under the name and date typed on the save form, else a dated
// default ("Session 2026-11-21"). After the write or reuse its phase frames are kept in this
// browser (eflStoreFrameSnapshot) so the PDF after checkout still has them.
async function autosaveAnalysisForResume() {
  // Unlocking from a saved session resumes that session instead of saving a copy.
  if (isViewingSaved && typeof currentSavedId !== 'undefined' && currentSavedId) return currentSavedId;
  if (!currentUser) return null;
  var uid = currentUser.uid;
  var hasData = PHASE_DEFS.some(function (d) { return phases[d.key] && phases[d.key].metrics; });
  if (!hasData) return null;
  var id = null;
  if (typeof window.__eflSavedThisRun === 'string' && window.__eflSavedThisRun) {
    id = window.__eflSavedThisRun;
  } else {
    try {
      var meta = eflSessionNameDate();
      var data = eflBuildAnalysisDoc(meta.name, meta.date, { autosave: true });
      var ref = await esLabs.db.collection('users').doc(uid).collection('analyses').add(data);
      id = ref.id;
      window.__eflSavedThisRun = id;
    } catch (e) {
      console.warn('autosave before checkout failed:', e && e.message);
      return null;
    }
  }
  await eflStoreFrameSnapshot(uid, id);
  return id;
}

function maybeResumeAfterCheckout() {
  try {
    var id = localStorage.getItem('esformlab_resume_id');
    if (!id) return;
    var found = (savedAnalysesList || []).find(function (a) { return a.id === id; });
    if (!found) return; // list not ready -- next call will pick it up
    localStorage.removeItem('esformlab_resume_id');
    viewSavedAnalysis(id);
  } catch (e) {
    console.warn('resume after checkout failed:', e.message);
  }
}

// -- esFormLab-specific nav button visibility ---------------------
//
// The shared nav (esLabs.mountNav) handles the auth pill, sign-in
// button, and the responsive hamburger. This function only toggles
// the visibility of the esFormLab-specific extras inside the nav --
// "My Sessions" button, in-page Save button -- plus the in-page
// sign-in-to-save CTA.
function updateAuthUI() {
  var myAnalysesBtn = document.getElementById('btn-my-analyses');
  var saveBtn = document.getElementById('btn-save');
  var signInSaveBtn = document.getElementById('btn-sign-in-save');
  var mobileMyAnalyses = document.getElementById('nav-mobile-my-analyses');

  if (currentUser) {
    if (myAnalysesBtn) myAnalysesBtn.style.display = 'inline-flex';
    if (mobileMyAnalyses) mobileMyAnalyses.style.display = 'block';
    if (saveBtn) saveBtn.style.display = 'inline-flex';
    if (signInSaveBtn) signInSaveBtn.style.display = 'none';
  } else {
    if (myAnalysesBtn) myAnalysesBtn.style.display = 'none';
    if (mobileMyAnalyses) mobileMyAnalyses.style.display = 'none';
    if (saveBtn) saveBtn.style.display = 'none';
    if (signInSaveBtn) signInSaveBtn.style.display = 'inline-flex';
  }
  eflUpdateOwnedUI();
}
