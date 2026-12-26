// ════════════════════════════════════════════════════════════════
// Saved analyses + comparison UI for esFormLab.
//
// Extracted from the main esformlab/index.html inline <script>. All
// referenced globals (currentUser, savedAnalysesList, isViewingSaved,
// phases, lastIssues, selectedSex, PHASE_DEFS, METRIC_ROWS, isRelevant,
// metricSideLabel, getRange, detectIssues, renderReport, resetApp,
// signInWithGoogle, IS_MOBILE_RUNNER, the firebase compat object)
// remain defined in the main inline script; eflNoFront,
// eflActivePhaseDefs and eflPhaseCopy come from gait-data.js, and
// eflIssueMeasured / eflPhaseIn from report-render.js. Both
// scripts share the global scope; this file is loaded after the
// inline block so the function declarations are hoisted before any
// user interaction.
//
// Also here: the saved-doc clean-up (every doc from Firestore passes
// eflSanitizeSavedDoc before anything shows it), the one phase-entry
// builder for Save and the pre-checkout autosave, the local frame
// snapshots (IndexedDB, never uploaded) and the Compare verdicts.
// ════════════════════════════════════════════════════════════════

// ==============================================================
//  SAVE / LOAD / COMPARE
// ==============================================================

// "2026-10-04" -> "Oct 4, 2026" for display (falls back to the raw value).
function eflFmtDate(raw) {
  if (!raw) return '';
  try {
    var dt = new Date(String(raw) + 'T12:00:00');
    if (isNaN(dt.getTime())) return String(raw);
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch (e) { return String(raw); }
}

// Saved-analysis names/dates/ids are free text from the user's own doc, and
// the admin views them too when acting as that user -- escape before any
// innerHTML (text or quoted attribute).
function escSaved(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// -- Saved-doc clean-up -------------------------------------------
// The rules let a user write anything into their own analyses docs, and the
// admin opens them while acting as that user, with the admin's own sign-in in
// the tab. So every doc is cleaned when it is listed, opened or compared:
// only known keys pass, enums are whitelisted, booleans must be booleans and
// numbers finite numbers. Free text (name, date, details) stays text and is
// escaped wherever it reaches innerHTML. The issue rules match cleanIssue in
// functions/esformlab-report-data.js (checked by its test).
var EFL_ISSUE_KEYS = ['overstriding', 'hipDrop', 'armsCrossing', 'torsoPosition', 'armAngle', 'kneeValgus'];
var EFL_FB_NUM_KEYS = ['hipDrop', 'hipDropAbs', 'hipDropDeg', 'lWristCross', 'rWristCross',
  'lKneeValgus', 'rKneeValgus', 'lKneeValgusDeg', 'rKneeValgusDeg', 'avgConfidence'];
var EFL_SIDE_LABEL_KEYS = ['nearElbowSide', 'leadSide', 'trailSide', 'plantSide'];
function eflCleanNum(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
function eflCleanSev(v) { return v === 'mild' || v === 'notable' ? v : null; }
function eflCleanView(v) { return v === 'front' || v === 'back' ? v : null; }
function eflIsObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function eflCleanIssue(key, raw) {
  if (!eflIsObj(raw)) return null;
  var sev = eflCleanSev(raw.severity);
  var out = { detected: raw.detected === true && sev !== null, severity: null,
    details: typeof raw.details === 'string' ? raw.details.slice(0, 500) : '' };
  if (out.detected) out.severity = sev;
  if (typeof raw.measured === 'boolean') out.measured = raw.measured;
  if (out.measured === false) { out.detected = false; out.severity = null; }
  if (raw.sideSev && typeof raw.sideSev === 'object') out.sideSev = { L: eflCleanSev(raw.sideSev.L), R: eflCleanSev(raw.sideSev.R) };
  var sm = raw.sideMeasured;
  if (sm && typeof sm === 'object' && typeof sm.L === 'boolean' && typeof sm.R === 'boolean') out.sideMeasured = { L: sm.L, R: sm.R };
  if (raw.sideTagLabel === 'side' || raw.sideTagLabel === 'arm') out.sideTagLabel = raw.sideTagLabel;
  if (key === 'torsoPosition' && (raw.cueKey === 'torsoUpright' || raw.cueKey === 'torsoLean')) out.cueKey = raw.cueKey;
  if (raw.views && typeof raw.views === 'object') out.views = { L: eflCleanView(raw.views.L), R: eflCleanView(raw.views.R) };
  return out;
}
function eflCleanIssues(raw) {
  var out = {};
  if (!raw || typeof raw !== 'object') return out;
  EFL_ISSUE_KEYS.forEach(function(k) {
    var iss = Object.prototype.hasOwnProperty.call(raw, k) ? eflCleanIssue(k, raw[k]) : null;
    if (iss) out[k] = iss;
  });
  return out;
}
// Side metrics: the METRIC_ROWS keys as finite numbers, the side labels as 'L'|'R'.
function eflCleanSideMetrics(raw) {
  if (!eflIsObj(raw)) return null;
  var out = {};
  METRIC_ROWS.forEach(function(r) { var v = eflCleanNum(raw[r.key]); if (v !== null) out[r.key] = v; });
  EFL_SIDE_LABEL_KEYS.forEach(function(k) { if (raw[k] === 'L' || raw[k] === 'R') out[k] = raw[k]; });
  return out;
}
function eflCleanFrontBack(raw) {
  if (!eflIsObj(raw)) return null;
  var out = {};
  EFL_FB_NUM_KEYS.forEach(function(k) { out[k] = eflCleanNum(raw[k]); });
  out.stanceSide = raw.stanceSide === 'left' || raw.stanceSide === 'right' ? raw.stanceSide : null;
  out.hipDropRef = raw.hipDropRef === 'tilt-corrected' || raw.hipDropRef === 'trunk' ? raw.hipDropRef : null;
  return out;
}
function eflCleanPhase(def, raw) {
  if (!eflIsObj(raw)) return null;
  var t = eflCleanNum(raw.t);
  var out = { t: t !== null ? t : 0, detected: raw.detected === true,
    quality: raw.quality === 'strong' || raw.quality === 'fair' || raw.quality === 'weak' ? raw.quality : null };
  if (def.videoKey === 'side') {
    if (typeof raw.sideView === 'boolean') out.sideView = raw.sideView;
    var m = eflCleanSideMetrics(raw.metrics);
    if (m) out.metrics = m;
  } else {
    var f = eflCleanFrontBack(raw.frontBackMetrics);
    if (f) out.frontBackMetrics = f;
  }
  return out;
}
// A saved doc's phases map, cleaned (cleanSavedPhases on the server is the same); null when
// the doc has no phases map (then nothing is inferred from it).
function eflCleanSavedPhases(raw) {
  if (!eflIsObj(raw)) return null;
  var out = {};
  PHASE_DEFS.forEach(function(def) {
    var p = Object.prototype.hasOwnProperty.call(raw, def.key) ? eflCleanPhase(def, raw[def.key]) : null;
    if (p) out[def.key] = p;
  });
  return out;
}
// A clean copy of a saved analysis doc (never the doc itself); idempotent.
function eflSanitizeSavedDoc(raw) {
  var d = eflIsObj(raw) ? raw : {};
  var ca = d.createdAt;
  var out = {
    name: typeof d.name === 'string' ? d.name.slice(0, 200) : '',
    date: typeof d.date === 'string' ? d.date.slice(0, 40) : '',
    createdAt: ca && typeof ca.toMillis === 'function' ? ca
      : (ca && typeof ca === 'object' && eflCleanNum(ca.seconds) !== null ? { seconds: ca.seconds } : null),
    sex: d.sex === 'male' || d.sex === 'female' ? d.sex : null,
    noFront: d.noFront === true,
    phases: eflCleanSavedPhases(d.phases),
    issues: eflCleanIssues(d.issues)
  };
  if (d.autosave === true) out.autosave = true;
  if (d.detector === 'v2' || d.detector === 'v1') out.detector = d.detector;
  return out;
}
function eflSanitizeSavedItem(item) {
  return { id: String(item && item.id != null ? item.id : ''), data: eflSanitizeSavedDoc(item && item.data) };
}

// -- Saving -----------------------------------------------------------
// One phase-entry builder for Save and the pre-checkout autosave. Side phases record
// sideView (false = the frame failed the side-view test, so readers use none of its angles);
// a phase with no pose on its frame (noPose) keeps its time but none of its readings,
// the way detectIssues ignores it.
function eflBuildSavedPhases() {
  var out = {};
  eflActivePhaseDefs().forEach(function(def) {
    var ph = phases[def.key];
    if (!ph || !ph.detected) return;
    var entry = { t: ph.t, detected: true };
    var usable = !ph.noPose;
    if (def.videoKey === 'side') {
      if (typeof ph.sideView === 'boolean') entry.sideView = ph.sideView;
      if (usable && ph.metrics) {
        entry.metrics = {};
        METRIC_ROWS.forEach(function(r) {
          if (isRelevant(def.key, r.key) && ph.metrics[r.key] !== undefined) {
            entry.metrics[r.key] = ph.metrics[r.key];
          }
        });
      }
    } else if (usable && ph.frontBackMetrics) {
      entry.frontBackMetrics = ph.frontBackMetrics;
    }
    var q = usable && ph.kps ? getDetectionQuality(ph.kps) : null;
    entry.quality = q ? q.level : null;
    out[def.key] = entry;
  });
  return out;
}
// The detection that found the phases on screen: 'v2', or 'v1' (an admin's ?detector=v1 scan,
// or v2 not running on the page). EslScanV2.detectorUsed() when the v2 scripts give it.
function eflDetectorUsed() {
  var s = typeof EslScanV2 !== 'undefined' ? EslScanV2 : null;
  var d = null;
  try { d = s && typeof s.detectorUsed === 'function' ? s.detectorUsed() : null; } catch (e) {}
  if (d === 'v2' || d === 'v1') return d;
  return s && s.active === true ? 'v2' : 'v1';
}
// The whole doc for users/{uid}/analyses, ready for add() (undefined fields dropped).
// detector is a record of how the phases were found; it is not part of the access-code
// fingerprint (canonicalAnalysis in functions/access-codes.js reads phases, issues, sex, noFront).
function eflBuildAnalysisDoc(name, date, opts) {
  var data = {
    name: name,
    date: date,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    sex: selectedSex,
    // True when the session has no front clip: no front phases, no arms-crossing check.
    noFront: eflNoFront === true,
    phases: eflBuildSavedPhases(),
    issues: lastIssues || detectIssues(),
    detector: eflDetectorUsed()
  };
  if (opts && opts.autosave) data.autosave = true;
  return stripUndefinedDeep(data);
}
function eflLocalISODate(dt) {
  var p = function(n) { return (n < 10 ? '0' : '') + n; };
  return dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate());
}
// The name and date typed on the save form, else a dated default ('Session 2026-11-21').
function eflSessionNameDate() {
  var nEl = document.getElementById('save-name'), dEl = document.getElementById('save-date');
  var name = nEl && typeof nEl.value === 'string' ? nEl.value.trim() : '';
  var date = dEl && /^\d{4}-\d{2}-\d{2}$/.test(dEl.value || '') ? dEl.value : eflLocalISODate(new Date());
  return { name: name || ('Session ' + date), date: date };
}

// Firestore rejects any document containing undefined. The analysis payload is
// assembled from many optional blocks (one per phase), so one missed field
// must not break every save: drop undefined object fields, null them in arrays.
// Only plain objects are walked — Firestore sentinels like serverTimestamp()
// pass through untouched.
function stripUndefinedDeep(v) {
  if (Array.isArray(v)) {
    return v.map(function(x) { return x === undefined ? null : stripUndefinedDeep(x); });
  }
  if (v && typeof v === 'object' && v.constructor === Object) {
    var out = {};
    Object.keys(v).forEach(function(k) {
      if (v[k] !== undefined) out[k] = stripUndefinedDeep(v[k]);
    });
    return out;
  }
  return v;
}

async function saveAnalysis() {
  if (!currentUser) { signInWithGoogle(); return; }
  var nameVal = document.getElementById('save-name').value.trim();
  var dateVal = document.getElementById('save-date').value;
  var statusEl = document.getElementById('save-status');
  if (!nameVal) { statusEl.textContent = 'Please enter a session name.'; statusEl.style.color = 'var(--warn-ink)'; return; }
  if (!dateVal) { statusEl.textContent = 'Please select a date.'; statusEl.style.color = 'var(--warn-ink)'; return; }

  var btn = document.getElementById('btn-save');
  btn.disabled = true; btn.textContent = 'Saving...';

  try {
    var data = eflBuildAnalysisDoc(nameVal, dateVal);
    var db = firebase.firestore();
    var ref = await db.collection('users').doc(currentUser.uid).collection('analyses').add(data);
    // The id of the doc holding this run, until the analysis changes (index.html clears it).
    window.__eflSavedThisRun = ref.id;
    statusEl.textContent = 'Saved successfully!';
    statusEl.style.color = 'var(--good-ink)';
    btn.textContent = 'Saved';
    btn.disabled = true;
    await loadAnalysesList();
    setTimeout(function() { btn.textContent = 'Save analysis'; btn.disabled = false; }, 3000);
  } catch(e) {
    statusEl.textContent = 'Save failed: ' + e.message;
    statusEl.style.color = 'var(--bad-ink)';
    btn.textContent = 'Save analysis';
    btn.disabled = false;
  }
}

// -- Local frame snapshots ----------------------------------------
// A saved session has no video, so its PDF would have no frames. Before the
// checkout redirect, the pre-checkout autosave keeps the phase frames (with
// their overlays, from capturePhaseImages) in this browser only: IndexedDB db
// 'esformlab-local', store 'frameSnapshots', key uid + '/' + docId, value
// {images, savedAt}. Never uploaded. At most 5 are kept, none older than 30
// days; deleting the saved session deletes its snapshot, and every snapshot
// goes when the signed-in user changes or signs out on this page. A sign-out
// elsewhere is caught on the next load: once auth resolves, every other
// account's snapshots go (all of them when signed out). Opening a saved session
// sets window.eflSavedFrameImages = {docId, images} (else null), which the
// PDF download uses for phases whose clip is not loaded. Any IndexedDB
// failure only means no snapshot: it never blocks checkout or opening.
var EFL_SNAP_DB = 'esformlab-local', EFL_SNAP_STORE = 'frameSnapshots';
var EFL_SNAP_MAX = 5, EFL_SNAP_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
function eflSnapKey(uid, docId) { return String(uid) + '/' + String(docId); }
// Settles with fallback when p has not settled within ms (or rejects).
function eflWithTimeout(p, ms, fallback) {
  return new Promise(function(resolve) {
    var done = false;
    var t = setTimeout(function() { if (!done) { done = true; resolve(fallback); } }, ms);
    Promise.resolve(p).then(function(v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
      function() { if (!done) { done = true; clearTimeout(t); resolve(fallback); } });
  });
}
// Runs fn(store, result) in one transaction; resolves with result.value once it commits.
function eflSnapTx(mode, fn) {
  return new Promise(function(resolve, reject) {
    var idb = typeof indexedDB !== 'undefined' ? indexedDB : null;
    if (!idb) { reject(new Error('IndexedDB unavailable')); return; }
    var req;
    try { req = idb.open(EFL_SNAP_DB, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = function() {
      var udb = req.result;
      if (!udb.objectStoreNames.contains(EFL_SNAP_STORE)) udb.createObjectStore(EFL_SNAP_STORE);
    };
    req.onblocked = function() { reject(new Error('IndexedDB blocked')); };
    req.onerror = function() { reject(req.error || new Error('IndexedDB open failed')); };
    req.onsuccess = function() {
      var db = req.result, result = { value: undefined };
      try {
        var tx = db.transaction(EFL_SNAP_STORE, mode);
        tx.oncomplete = function() { db.close(); resolve(result.value); };
        tx.onerror = tx.onabort = function() { db.close(); reject(tx.error || new Error('IndexedDB transaction failed')); };
        fn(tx.objectStore(EFL_SNAP_STORE), result);
      } catch (e) { try { db.close(); } catch (e2) {} reject(e); }
    };
  });
}
// Which keys to drop: entries older than 30 days, then the oldest beyond the newest 5.
// entries: [{key, savedAt}].
function eflSnapPrunePlan(entries, now) {
  var drop = [], keep = [];
  entries.forEach(function(e) {
    if (!(typeof e.savedAt === 'number' && isFinite(e.savedAt)) || now - e.savedAt > EFL_SNAP_MAX_AGE_MS) drop.push(e.key);
    else keep.push(e);
  });
  keep.sort(function(a, b) { return b.savedAt - a.savedAt; });
  keep.slice(EFL_SNAP_MAX).forEach(function(e) { drop.push(e.key); });
  return drop;
}
// Only phase keys with JPEG/PNG data URLs.
function eflSnapCleanImages(images) {
  var out = {}, n = 0;
  if (!images || typeof images !== 'object') return out;
  PHASE_DEFS.forEach(function(def) {
    var v = Object.prototype.hasOwnProperty.call(images, def.key) ? images[def.key] : null;
    if (typeof v === 'string' && /^data:image\/(jpeg|png);base64,/.test(v)) { out[def.key] = v; n++; }
  });
  return n ? out : null;
}
function eflSnapPut(uid, docId, images) {
  var clean = eflSnapCleanImages(images);
  if (!uid || !docId || !clean) return Promise.resolve(false);
  var now = Date.now();
  return eflSnapTx('readwrite', function(store, result) {
    store.put({ images: clean, savedAt: now }, eflSnapKey(uid, docId));
    var entries = [];
    var cur = store.openCursor();
    cur.onsuccess = function() {
      var c = cur.result;
      if (c) { entries.push({ key: c.key, savedAt: c.value && c.value.savedAt }); c.continue(); return; }
      eflSnapPrunePlan(entries, now).forEach(function(k) { store.delete(k); });
      result.value = true;
    };
  });
}
// The snapshot's images, or null (none, too old, or IndexedDB unavailable).
function eflSnapGet(uid, docId) {
  if (!uid || !docId) return Promise.resolve(null);
  var key = eflSnapKey(uid, docId);
  return eflSnapTx('readwrite', function(store, result) {
    var g = store.get(key);
    g.onsuccess = function() {
      var v = g.result;
      if (!v) { result.value = null; return; }
      if (!(typeof v.savedAt === 'number' && Date.now() - v.savedAt <= EFL_SNAP_MAX_AGE_MS)) { store.delete(key); result.value = null; return; }
      result.value = eflSnapCleanImages(v.images);
    };
  }).catch(function() { return null; });
}
function eflSnapDelete(uid, docId) {
  if (!uid || !docId) return Promise.resolve();
  return eflSnapTx('readwrite', function(store) { store.delete(eflSnapKey(uid, docId)); }).catch(function() {});
}
function eflSnapClearAll() {
  return eflSnapTx('readwrite', function(store) { store.clear(); }).catch(function() {});
}
// Deletes every snapshot that is not one of these users' (keys are uid + '/' + docId).
function eflSnapKeepOnly(uids) {
  var prefixes = (uids || []).filter(function(u) { return !!u; }).map(function(u) { return String(u) + '/'; });
  return eflSnapTx('readwrite', function(store) {
    var cur = store.openCursor();
    cur.onsuccess = function() {
      var c = cur.result;
      if (!c) return;
      var k = String(c.key);
      if (!prefixes.some(function(p) { return k.indexOf(p) === 0; })) store.delete(c.key);
      c.continue();
    };
  }).catch(function() {});
}
// Capture this run's phase frames and keep them for docId. Resolves true when stored; never
// rejects. Capturing the frames may take up to 12 s; the local write has its own 3 s cap, so
// a stalled IndexedDB (local and optional) never holds checkout for the capture's budget.
var EFL_SNAP_CAPTURE_MS = 12000, EFL_SNAP_WRITE_MS = 3000;
function eflStoreFrameSnapshot(uid, docId) {
  var capture = Promise.resolve().then(function() {
    return typeof capturePhaseImages === 'function' ? capturePhaseImages() : null;
  });
  return eflWithTimeout(capture, EFL_SNAP_CAPTURE_MS, null).then(function(images) {
    if (!images) return false;
    return eflWithTimeout(eflSnapPut(uid, docId, images), EFL_SNAP_WRITE_MS, false);
  });
}
// Opening a saved session: no snapshot until it is found for this doc.
function eflLoadSavedFrameImages(uid, docId) {
  window.eflSavedFrameImages = null;
  return eflWithTimeout(eflSnapGet(uid, docId), 5000, null).then(function(images) {
    if (images && typeof currentSavedId !== 'undefined' && currentSavedId === docId) {
      window.eflSavedFrameImages = { docId: docId, images: images };
    }
    return window.eflSavedFrameImages;
  });
}

// opts.noConfirm: no "discard?" question (event-report.js, after a send).
function startNewSession(opts) {
  var ask = !(opts && opts.noConfirm === true);
  var wasSaved = isViewingSaved;
  currentSavedId = null;
  // Mid-scan: the scan loop can't be stopped in place, so start over with a reload.
  if (typeof scanInProgress !== 'undefined' && scanInProgress) {
    if (confirm('Stop the scan and start over? The page will reload and you\u2019ll pick your videos again.')) window.location.reload();
    return;
  }
  if (!isViewingSaved && ask) {
    var hasAnalysis = PHASE_DEFS.some(function(d) { return phases[d.key] && phases[d.key].metrics; });
    if (IS_MOBILE_RUNNER) {
      if (hasAnalysis && !confirm('Start a new analysis? The page will reload \u2014 save first if you want to keep this analysis. You\u2019ll need to pick your videos again.')) return;
    } else if (hasAnalysis && !confirm('Start a new analysis? This discards your current analysis if it hasn\u2019t been saved.')) return;
  }
  // Mobile only: hard-reload instead of in-place reset. The previous scan leaves
  // accumulated TF.js / WebGL / decoder state that dramatically slows subsequent
  // scans -- a behavior the user can already reproduce manually by NOT reloading.
  // location.reload() restores a clean slate.
  if (IS_MOBILE_RUNNER) {
    window.location.reload();
    return;
  }
  isViewingSaved = false;
  lastIssues = null;
  var saveEl = document.getElementById('save-section');
  if (saveEl) saveEl.style.display = 'none';
  var banner = document.getElementById('saved-view-banner');
  if (banner) banner.style.display = 'none';
  var reportEl = document.getElementById('report-section');
  if (reportEl) reportEl.style.display = 'none';
  var summaryEl = document.getElementById('summary-section');
  if (summaryEl) summaryEl.style.display = 'none';
  var ccaNS = document.getElementById('coaching-cta-section');
  if (ccaNS) ccaNS.style.display = 'none';
  var rfnNS = document.getElementById('report-footnotes');
  if (rfnNS) rfnNS.style.display = 'none';
  // Restore elements that viewSavedAnalysis hides
  var instrBanner = document.querySelector('#screen-phases > .instr-banner');
  if (instrBanner) instrBanner.style.display = '';
  var phaseGroupsEl = document.getElementById('phase-groups');
  if (phaseGroupsEl) phaseGroupsEl.style.display = '';
  var scanSummaryBar = document.getElementById('scan-summary-bar');
  if (scanSummaryBar) scanSummaryBar.style.display = '';
  var reviewActions = document.getElementById('review-actions');
  if (reviewActions) reviewActions.style.display = '';
  closeMyAnalyses();
  closeCompare();
  resetApp();
  var clickHintNS = document.getElementById('summary-click-hint');
  if (clickHintNS) clickHintNS.textContent = 'Click any column header to open and re-examine that phase.';
  // Viewing a saved session switched the grading sex; restore the live choice.
  if (wasSaved) setSex(window.__eflLiveSex || null);
}

function openMyAnalyses() {
  var maOv = document.getElementById('my-analyses-overlay');
  var wasOpen = maOv.classList.contains('open');
  maOv.classList.add('open');
  if (!wasOpen) esLabs.openDialog(maOv, { initialFocus: maOv.querySelector('.ma-hdr .ep-close'), onClose: closeMyAnalyses });
  if (currentUser) loadAnalysesList();
  else {
    // Google popups fail in in-app browsers / without sessionStorage: offer the email sign-in instead.
    var signInBtn = (esLabs.googleOAuthAvailable && esLabs.googleOAuthAvailable())
      ? '<button class="btn-main" onclick="signInWithGoogle()">Continue with Google</button>'
      : '<button class="btn-main" onclick="closeMyAnalyses();signInWithGoogle()">Sign in</button>';
    document.getElementById('ma-list').innerHTML = '<div style="text-align:center;padding:40px"><div style="font-size:15px;font-weight:700;margin-bottom:6px">Save your sessions — free</div><div style="font-size:12px;color:var(--muted2);margin-bottom:14px">One-tap signup. Your videos never leave your browser.</div>' + signInBtn + '</div>';
  }
}
function closeMyAnalyses() {
  var maOv = document.getElementById('my-analyses-overlay');
  if (!maOv.classList.contains('open')) return;
  maOv.classList.remove('open');
  esLabs.closeDialog(maOv);
}

async function loadAnalysesList() {
  if (!currentUser) return;
  var listEl = document.getElementById('ma-list');
  listEl.innerHTML = '<div style="text-align:center;padding:20px;color:var(--muted2)">Loading...</div>';
  try {
    var db = firebase.firestore();
    var snap = await db.collection('users').doc(currentUser.uid).collection('analyses').orderBy('createdAt', 'desc').get();
    savedAnalysesList = [];
    // Cleaned on the way in: nothing below (list, view, Compare, PDF payload) sees the raw doc.
    snap.forEach(function(doc) { savedAnalysesList.push(eflSanitizeSavedItem({ id: doc.id, data: doc.data() })); });

    if (savedAnalysesList.length === 0) {
      listEl.innerHTML = '<div style="text-align:center;padding:40px;color:var(--muted2)">No saved sessions yet. Complete an analysis and save it to see it here.</div>';
      return;
    }

    listEl.innerHTML = savedAnalysesList.map(function(item, idx) {
      var d = eflSanitizeSavedDoc(item.data);
      var issueCount = 0;
      Object.keys(d.issues).forEach(function(k) { if (d.issues[k].detected) issueCount++; });
      var issueSummary = issueCount > 0 ? issueCount + ' issue' + (issueCount > 1 ? 's' : '') + ' detected' : 'No issues detected';
      var nameEsc = escSaved(d.name || 'Untitled');
      return '<div class="ma-item">' +
        '<input type="checkbox" class="ma-compare-check" data-id="' + escSaved(item.id) + '" aria-label="Compare ' + nameEsc + '" onchange="updateCompareSelection(this)">' +
        '<div class="ma-item-info">' +
          '<div class="ma-item-name">' + nameEsc + '</div>' +
          '<div class="ma-item-date">' + escSaved(eflFmtDate(d.date)) + (d.sex ? ' · ' + escSaved(d.sex.charAt(0).toUpperCase() + d.sex.slice(1)) : '') + '</div>' +
          '<div class="ma-item-issues">' + issueSummary + '</div>' +
        '</div>' +
        '<div class="ma-item-actions">' +
          '<button type="button" class="ma-action-btn view esl-btn esl-btn--sm esl-btn--outline" data-action="view" data-id="' + escSaved(item.id) + '">View</button>' +
          '<button type="button" class="ma-action-btn delete esl-btn esl-btn--sm esl-btn--danger" data-action="delete" data-id="' + escSaved(item.id) + '">Delete</button>' +
        '</div>' +
      '</div>';
    }).join('');

    // Show compare bar if 2+ sessions exist
    var compareBar = document.getElementById('ma-compare-bar');
    if (compareBar) compareBar.style.display = savedAnalysesList.length >= 2 ? 'block' : 'none';
    eflCompareOrder = [];
    updateCompareSelection();

    // Attach event delegation for action buttons
    listEl.removeEventListener('click', handleAnalysisAction);
    listEl.addEventListener('click', handleAnalysisAction);
  } catch(e) {
    listEl.innerHTML = '<div style="text-align:center;padding:20px;color:var(--bad-ink)">Failed to load: ' + escSaved(e && e.message) + '</div>';
  }
}

function handleAnalysisAction(e) {
  var btn = e.target.closest('.ma-action-btn');
  if (!btn) return;
  var action = btn.getAttribute('data-action');
  var id = btn.getAttribute('data-id');
  if (!action || !id) return;
  if (action === 'view') viewSavedAnalysis(id);
  else if (action === 'delete') deleteAnalysis(id);
}

// Ticked rows in click order: a third tick replaces the oldest click (esflpdf-11).
var eflCompareOrder = [];
function updateCompareSelection(el) {
  if (el && el.dataset && el.dataset.id) {
    var id = el.dataset.id;
    eflCompareOrder = eflCompareOrder.filter(function(x) { return x !== id; });
    if (el.checked) eflCompareOrder.push(id);
  }
  // Drop ids whose box is no longer ticked (e.g. after a list reload).
  eflCompareOrder = eflCompareOrder.filter(function(x) {
    var cb = document.querySelector('.ma-compare-check[data-id="' + (window.CSS && CSS.escape ? CSS.escape(x) : x) + '"]');
    return cb && cb.checked;
  });
  // Ticked boxes we haven't seen a click for (set programmatically) join at the end.
  Array.prototype.forEach.call(document.querySelectorAll('.ma-compare-check:checked'), function(cb) {
    var cid = cb.getAttribute('data-id');
    if (cid && eflCompareOrder.indexOf(cid) === -1) eflCompareOrder.push(cid);
  });
  while (eflCompareOrder.length > 2) {
    var oldest = eflCompareOrder.shift();
    var ocb = document.querySelector('.ma-compare-check[data-id="' + (window.CSS && CSS.escape ? CSS.escape(oldest) : oldest) + '"]');
    if (ocb) ocb.checked = false;
  }
  var count = eflCompareOrder.length;
  var btn = document.getElementById('ma-compare-btn');
  var hint = document.getElementById('ma-compare-hint');
  if (!btn) return;
  btn.disabled = count !== 2;
  if (hint) hint.textContent = count === 2 ? '2 sessions selected' : count === 1 ? '1 selected \u2014 pick one more to compare' : 'Select 2 sessions to compare';
}

function compareSelected() {
  if (eflCompareOrder.length !== 2) return;
  var idA = eflCompareOrder[0];
  var idB = eflCompareOrder[1];
  closeMyAnalyses();
  openCompare(idA, idB);
}

async function deleteAnalysis(id) {
  if (!confirm('Delete this analysis? This cannot be undone.')) return;
  try {
    var db = firebase.firestore();
    var uid = currentUser.uid;
    await db.collection('users').doc(uid).collection('analyses').doc(id).delete();
    // Its local frame snapshot goes too, and a later checkout must not resume the deleted doc.
    eflSnapDelete(uid, id);
    if (window.__eflSavedThisRun === id) window.__eflSavedThisRun = false;
    await loadAnalysesList();
  } catch(e) {
    alert('Delete failed: ' + e.message);
  }
}

async function viewSavedAnalysis(id) {
  // A running scan writes into phases and reads eflNoFront, both of which opening a session replaces.
  if (typeof scanInProgress !== 'undefined' && scanInProgress) {
    if (window.esLabs && esLabs.toast) esLabs.toast('Wait for the scan to finish, or cancel it, before opening a saved session.');
    return;
  }
  if (typeof tourState !== 'undefined' && tourState.active) endTour(true);
  var item = savedAnalysesList.find(function(a) { return a.id === id; });
  if (!item) return;
  // Unsaved live work (a report, or analysed phases) would be replaced: ask first.
  var hasLiveWork = lastIssues !== null || PHASE_DEFS.some(function(pd) { return phases[pd.key] && phases[pd.key].metrics; });
  if (!isViewingSaved && hasLiveWork && !window.__eflSavedThisRun &&
      !confirm('Open this saved session? Your current analysis hasn\u2019t been saved and will be replaced.')) return;
  var d = eflSanitizeSavedDoc(item.data);
  // The session's own front-clip state, before anything below builds phases or renders.
  // Docs saved before the front clip was optional have no noFront field: three clips.
  eflNoFront = d.noFront === true;
  if (!isViewingSaved) window.__eflLiveSex = selectedSex;
  currentSavedId = id;
  // This session's local frame snapshot, if this browser kept one (for the PDF's frames).
  if (currentUser && currentUser.uid) eflLoadSavedFrameImages(currentUser.uid, id);
  else window.eflSavedFrameImages = null;
  var rpmVS = document.getElementById('report-print-meta');
  if (rpmVS) rpmVS.textContent = '';
  var saveNameVS = document.getElementById('save-name');
  if (saveNameVS) saveNameVS.value = '';

  closeMyAnalyses();
  isViewingSaved = true;

  // Hide upload/scanning screens, show phases container (report lives inside it)
  document.getElementById('screen-upload').style.display = 'none';
  document.getElementById('screen-scanning').style.display = 'none';
  document.getElementById('screen-phases').style.display = 'block';
  // Hide the instruction banner and phase cards (no video data for saved analyses)
  var instrBanner = document.querySelector('#screen-phases > .instr-banner');
  if (instrBanner) instrBanner.style.display = 'none';
  var scanSummaryBar = document.getElementById('scan-summary-bar');
  if (scanSummaryBar) scanSummaryBar.style.display = 'none';
  var reviewActions = document.getElementById('review-actions');
  if (reviewActions) reviewActions.style.display = 'none';
  var scanWarnBox = document.getElementById('scan-warnings');
  if (scanWarnBox) scanWarnBox.hidden = true;
  var clickHint = document.getElementById('summary-click-hint');
  if (clickHint) clickHint.textContent = 'Open a live analysis to re-examine phases.';
  document.body.classList.add('esfl-has-session');
  var phaseGroupsEl = document.getElementById('phase-groups');
  if (phaseGroupsEl) phaseGroupsEl.style.display = 'none';
  var bar = document.getElementById('complete-analysis-bar');
  if (bar) bar.classList.remove('show');

  // Show saved view banner
  var banner = document.getElementById('saved-view-banner');
  document.getElementById('saved-view-name').textContent = d.name || 'Untitled';
  document.getElementById('saved-view-date').textContent = eflFmtDate(d.date);
  banner.style.display = 'flex';

  // Set sex
  setSex(d.sex || null);

  // Populate phases from saved data. With no front clip the front phases don't exist,
  // so drop any left over from the session shown before.
  var activeDefs = eflActivePhaseDefs();
  PHASE_DEFS.forEach(function(def) { if (activeDefs.indexOf(def) === -1) delete phases[def.key]; });
  activeDefs.forEach(function(def) {
    var saved = d.phases ? d.phases[def.key] : null;
    var copy = eflPhaseCopy(def);
    phases[def.key] = {
      key: def.key, label: def.label, desc: def.desc, videoKey: def.videoKey,
      side: def.side, detectsIssue: copy.detectsIssue, guide: copy.guide,
      t: saved ? saved.t : 0, detected: saved ? saved.detected : false,
      kps: null, metrics: saved && saved.metrics ? saved.metrics : null,
      frontBackMetrics: saved && saved.frontBackMetrics ? saved.frontBackMetrics : null,
      // A side frame saved as "not a side view" stays one (docs from before have no flag).
      sideView: saved && def.videoKey === 'side' && typeof saved.sideView === 'boolean' ? saved.sideView : true
    };
  });

  // Set issues for PDF generation
  lastIssues = d.issues;

  // Show report
  var reportEl = document.getElementById('report-section');
  if (reportEl) reportEl.style.display = 'block';
  renderReport(d.issues);

  // Show summary table
  var summaryEl = document.getElementById('summary-section');
  if (summaryEl) summaryEl.style.display = 'block';
  buildSummaryTable();
  PHASE_DEFS.forEach(function(def) {
    if (phases[def.key] && phases[def.key].metrics && def.videoKey === 'side') {
      updateSummaryCol(def.key);
    }
  });
  var ccaSV = document.getElementById('coaching-cta-section');
  if (ccaSV) ccaSV.style.display = 'block';
  var rfnSV = document.getElementById('report-footnotes');
  if (rfnSV) rfnSV.style.display = 'grid';
  applyPaywallState();

  // Hide save section (it is a saved analysis already)
  var saveEl = document.getElementById('save-section');
  if (saveEl) saveEl.style.display = 'none';
}



// Chronological order for Compare: user-entered date, then save time (esflpdf-02).
function eflOrderKey(item) {
  var d = (item && item.data) || {};
  var ca = d.createdAt;
  var ts = ca && ca.toMillis ? ca.toMillis() : (ca && ca.seconds ? ca.seconds * 1000 : 0);
  return [d.date || '', ts];
}
function isLater(a, b) {
  var ka = eflOrderKey(a), kb = eflOrderKey(b);
  return ka[0] > kb[0] || (ka[0] === kb[0] && ka[1] > kb[1]);
}

function openCompare(idA, idB) {
  document.getElementById('compare-overlay').classList.add('open');
  document.body.classList.add('compare-open');
  var picker = document.getElementById('compare-picker');
  if (savedAnalysesList.length < 2) {
    picker.innerHTML = '<div style="text-align:center;padding:20px;color:var(--muted2)">You need at least 2 saved sessions to compare.</div>';
    document.getElementById('compare-results').innerHTML = '';
    eflOpenCompareDialog();
    return;
  }

  // Sessions sharing a date also show the save time so the two can be told apart.
  var dateCounts = {};
  savedAnalysesList.forEach(function(item) { var k = item.data.date || ''; dateCounts[k] = (dateCounts[k] || 0) + 1; });
  var optionsHtml = savedAnalysesList.map(function(item) {
    var label = eflFmtDate(item.data.date);
    if (dateCounts[item.data.date || ''] > 1) {
      var ts = eflOrderKey(item)[1];
      if (ts) label += ' \u00b7 ' + new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    }
    return '<option value="' + escSaved(item.id) + '">' + escSaved(item.data.name || 'Untitled') + (label ? ' (' + escSaved(label) + ')' : '') + '</option>';
  }).join('');

  picker.innerHTML = '<div class="compare-pick-row">' +
    '<div class="compare-pick"><label for="compare-a">Session A (earlier)</label><select class="save-input" id="compare-a" onchange="runCompare()">' + optionsHtml + '</select></div>' +
    '<div class="compare-vs">vs</div>' +
    '<div class="compare-pick"><label for="compare-b">Session B (later)</label><select class="save-input" id="compare-b" onchange="runCompare()">' + optionsHtml + '</select></div>' +
  '</div>' +
  '<p class="compare-swap-hint esl-caption" id="compare-swap-hint" role="status" hidden></p>';

  if (!idA || !idB) {
    // Default to the two most-recently-saved sessions when no IDs are supplied.
    idA = savedAnalysesList[1].id;
    idB = savedAnalysesList[0].id;
  }
  // Always render A as the OLDER session by the user-entered analysis date.
  // Callers (the My Analyses checkbox flow, "Compare with this") may pass
  // them in arbitrary order; the labels promise A=earlier / B=later, so we
  // sort here rather than asking each caller to.
  var aItem = savedAnalysesList.find(function(x) { return x.id === idA; });
  var bItem = savedAnalysesList.find(function(x) { return x.id === idB; });
  if (aItem && bItem && isLater(aItem, bItem)) {
    var tmp = idA; idA = idB; idB = tmp;
  }
  document.getElementById('compare-a').value = idA;
  document.getElementById('compare-b').value = idB;
  runCompare();
  eflOpenCompareDialog();
}

// Compare dialog semantics (a11y-13): focus the first picker, trap Tab, Escape closes.
function eflOpenCompareDialog() {
  var cOv = document.getElementById('compare-overlay');
  esLabs.openDialog(cOv, { initialFocus: document.getElementById('compare-a') || cOv.querySelector('.compare-hdr .ep-close'), onClose: closeCompare });
}

function closeCompare() {
  var cOv = document.getElementById('compare-overlay');
  if (!cOv.classList.contains('open')) return;
  cOv.classList.remove('open');
  document.body.classList.remove('compare-open');
  esLabs.closeDialog(cOv);
}

// -- Compare verdicts ---------------------------------------------
// One row per check for two saved sessions (same rule as compareRows in
// functions/esformlab-report-data.js, so the comparison PDF says the same).
// A check missing from a session, or not measured in it (eflIssueMeasured),
// reads "Not measured", and then there is no Improved/Worsened. Arms crossing
// is left out when either session had no front clip.
var EFL_COMPARE_ISSUES = [
  { key: 'overstriding', title: 'Overstriding' },
  { key: 'hipDrop', title: 'Hip drop' },
  { key: 'armsCrossing', title: 'Arms crossing midline' },
  { key: 'torsoPosition', title: 'Torso position' },
  { key: 'armAngle', title: 'Arm angle' },
  { key: 'kneeValgus', title: 'Knee valgus' }
];
function eflCmpSevRank(issue) {
  if (!issue || !issue.detected) return 0;
  if (issue.severity === 'mild') return 1;
  if (issue.severity === 'notable') return 2;
  return 0;
}
// [{key, title, a: {state, cue}, b: {state, cue}, dir}]: state 'notable'|'mild'|'clear'|'unmeasured';
// dir 'improved'|'same'|'worsened'|'changed' (torso flagged both times, the other way)|null.
function eflCompareIssueRows(dA, dB) {
  var a0 = dA && typeof dA === 'object' ? dA : {}, b0 = dB && typeof dB === 'object' ? dB : {};
  var noFront = a0.noFront === true || b0.noFront === true;
  var issuesA = eflCleanIssues(a0.issues), issuesB = eflCleanIssues(b0.issues);
  var phasesA = eflCleanSavedPhases(a0.phases), phasesB = eflCleanSavedPhases(b0.phases);
  function cell(key, iss, phs) {
    if (!iss || !eflIssueMeasured(key, iss, phs)) return { state: 'unmeasured', cue: null };
    return { state: iss.detected ? iss.severity : 'clear', cue: iss.detected && iss.cueKey ? iss.cueKey : null };
  }
  return EFL_COMPARE_ISSUES.filter(function(ik) { return !(noFront && ik.key === 'armsCrossing'); }).map(function(ik) {
    var a = issuesA[ik.key] || null, b = issuesB[ik.key] || null;
    var ca = cell(ik.key, a, phasesA), cb = cell(ik.key, b, phasesB);
    var dir = null;
    if (ca.state !== 'unmeasured' && cb.state !== 'unmeasured') {
      if (ik.key === 'torsoPosition' && a.detected && b.detected && (a.cueKey || null) !== (b.cueKey || null)) dir = 'changed';
      else {
        var rA = eflCmpSevRank(a), rB = eflCmpSevRank(b);
        dir = rB < rA ? 'improved' : rB === rA ? 'same' : 'worsened';
      }
    }
    return { key: ik.key, title: ik.title, a: ca, b: cb, dir: dir };
  });
}
// A saved session's side metrics for one phase, or null (none, or not a side view).
function eflSavedSideMetrics(doc, pk) {
  var def = PHASE_DEFS.find(function(d) { return d.key === pk; });
  var raw = doc && eflIsObj(doc.phases) && Object.prototype.hasOwnProperty.call(doc.phases, pk) ? doc.phases[pk] : null;
  var ph = def ? eflCleanPhase(def, raw) : null;
  if (!ph || ph.sideView === false) return null;
  return ph.metrics || null;
}
var EFL_CMP_DIR_HTML = { improved: '&#9660; Improved', worsened: '&#9650; Worsened', same: '&#8212; Same', changed: '&#8596; Changed' };
function eflCmpBadge(cell) {
  if (cell.state === 'notable') return '<span class="esl-badge esl-badge--bad">Notable</span>';
  if (cell.state === 'mild') return '<span class="esl-badge esl-badge--warn">Mild</span>';
  if (cell.state === 'unmeasured') return '<span class="esl-badge cmp-unmeasured" title="No usable frame for this check in this session">Not measured</span>';
  return '<span class="esl-badge">Clear</span>';
}
// nameA/nameB arrive escaped.
function eflCompareGridHtml(rows, nameA, nameB) {
  var html = '<div class="compare-grid">';
  html += '<div class="cmp-head" aria-hidden="true"><span>Issue</span><span>' + nameA + '</span><span>Change</span><span>' + nameB + '</span></div>';
  rows.forEach(function(row) {
    var dirHtml = row.dir ? '<span class="cmp-dir direction-' + row.dir + '">' + EFL_CMP_DIR_HTML[row.dir] + '</span>'
      : '<span class="cmp-dir direction-na">Not compared</span>';
    html += '<div class="compare-issue-row">' +
      '<span class="cmp-issue">' + row.title + '</span>' +
      '<span class="cmp-a"><span class="cmp-sess">Session A</span>' + eflCmpBadge(row.a) + '</span>' +
      dirHtml +
      '<span class="cmp-b"><span class="cmp-sess">Session B</span>' + eflCmpBadge(row.b) + '</span>' +
    '</div>';
  });
  return html + '</div>';
}
// Without a pass the verdicts are the paid part, as in the report: the unlock prompt, then
// the grid blurred. The blurred grid is a stand-in with no verdicts in it at all.
function eflCompareLockedHtml(dA, dB) {
  var noFront = dA.noFront === true || dB.noFront === true;
  var html = '<div class="paywall-card cmp-unlock">' +
    '<div class="pw-title">Unlock your comparison</div>' +
    '<div class="pw-sub">See which issues improved or worsened between these two sessions, and download the comparison PDF. One pass covers as many videos as you want for 90 days.</div>' +
    '<button type="button" class="pw-btn" onclick="startPassCheckout(this)">Unlock pass</button>' +
    '<div class="pw-foot">$90 &middot; 90-day pass &middot; secure checkout via Stripe</div>' +
  '</div>';
  html += '<div class="compare-grid paywall-blur cmp-grid-locked" aria-hidden="true" inert>';
  html += '<div class="cmp-head"><span>Issue</span><span>Session A</span><span>Change</span><span>Session B</span></div>';
  var stub = '<span class="esl-badge">&#8226;&#8226;&#8226;&#8226;</span>';
  EFL_COMPARE_ISSUES.forEach(function(ik) {
    if (noFront && ik.key === 'armsCrossing') return;
    html += '<div class="compare-issue-row"><span class="cmp-issue">' + ik.title + '</span>' +
      '<span class="cmp-a">' + stub + '</span><span class="cmp-dir direction-na">&#8212;</span><span class="cmp-b">' + stub + '</span></div>';
  });
  return html + '</div>';
}

// For non-side-specific phases (mid), the L/R assignments
// depend on which leg happened to be captured. To compare sessions fairly,
// we normalize by pairing metrics by functional role rather than L/R label.
// Pairs: lKnee/rKnee, lHip/rHip, lElbow/rElbow, lFoot/rFoot
// For each pair, we pick the value closer to the "primary" role for that phase:
//   swing: the extending leg (higher knee angle)
function runCompare() {
  var idA = document.getElementById('compare-a').value;
  var idB = document.getElementById('compare-b').value;
  var resultsEl = document.getElementById('compare-results');

  if (idA === idB) {
    resultsEl.innerHTML = '<div style="text-align:center;padding:20px;color:var(--muted2)">Select two different analyses to compare.</div>';
    return;
  }

  var itemA = savedAnalysesList.find(function(a) { return a.id === idA; });
  var itemB = savedAnalysesList.find(function(a) { return a.id === idB; });
  if (!itemA || !itemB) return;
  // Keep the "A = earlier" promise when the user picks them the other way round.
  var swapHint = document.getElementById('compare-swap-hint');
  if (isLater(itemA, itemB)) {
    var tmpItem = itemA; itemA = itemB; itemB = tmpItem;
    idA = itemA.id; idB = itemB.id;
    document.getElementById('compare-a').value = idA;
    document.getElementById('compare-b').value = idB;
    if (swapHint) { swapHint.textContent = 'Swapped so Session A is the earlier one'; swapHint.hidden = false; }
  } else if (swapHint) { swapHint.hidden = true; }

  var dA = eflSanitizeSavedDoc(itemA.data), dB = eflSanitizeSavedDoc(itemB.data);

  var nameA = escSaved(dA.name || 'Session A'), nameB = escSaved(dB.name || 'Session B');
  var passOk = !(window.esLabs && esLabs.getPassState) || !!(esLabs.getPassState() || {}).unlocked;
  var html = '<div class="compare-results-inner">';

  html += '<div class="compare-dl"><button class="btn-download-report" onclick="downloadComparisonPDF()">' +
            '<span class="bdr-icon">&#11015;</span>' +
            '<span>Download comparison report as PDF</span>' +
            '<span class="bdr-sub">save &middot; share &middot; print</span>' +
          '</button>' +
          (passOk ? '' : '<p class="esl-caption compare-pass-hint">Requires an active 90-day pass</p>') +
          '</div>';
  html += '<h3 class="compare-subhead">Issue changes</h3>';
  html += passOk ? eflCompareGridHtml(eflCompareIssueRows(dA, dB), nameA, nameB) : eflCompareLockedHtml(dA, dB);

  html += '<div class="compare-details-wrap">';
  html += '<button class="compare-details-toggle" onclick="this.classList.toggle(\'open\');document.getElementById(\'compare-detail-table\').classList.toggle(\'open\')">Angle measurements detail <span class="toggle-arrow">&#9660;</span></button>';
  html += '<div class="compare-details-table" id="compare-detail-table">';

  var sidePhases = ['l_foot','r_foot','l_toe','r_toe','mid'];
  html += '<table class="stbl" style="min-width:500px"><thead><tr><th>Phase</th><th>Metric</th><th>' + nameA + '</th><th>' + nameB + '</th><th>Change</th></tr></thead><tbody>';

  sidePhases.forEach(function(pk) {
    // A phase whose frame was not a side view (sideView === false) shows no values.
    var mA = eflSavedSideMetrics(dA, pk);
    var mB = eflSavedSideMetrics(dB, pk);
    var phaseDef = PHASE_DEFS.find(function(d) { return d.key === pk; });
    var phaseLabel = phaseDef ? phaseDef.label : pk;

    {
      // Compare using METRIC_ROWS + isRelevant (functional keys for bilateral, L/R for side-specific)
      METRIC_ROWS.forEach(function(r) {
        if (!isRelevant(pk, r.key)) return;
        var vA = mA ? eflCleanNum(mA[r.key]) : null;
        var vB = mB ? eflCleanNum(mB[r.key]) : null;
        var fA = vA != null ? r.fmt(vA) : '\u2013';
        var fB = vB != null ? r.fmt(vB) : '\u2013';
        var delta = '';
        var deltaStyle = 'color:var(--muted2)';
        if (vA != null && vB != null) {
          var diff = vB - vA;
          delta = (diff > 0 ? '+' : '') + diff.toFixed(1);
          var rng = getRange(pk, r.key);
          var center = (rng.green[0] + rng.green[1]) / 2;
          var distA = Math.abs(vA - center);
          var distB = Math.abs(vB - center);
          if (Math.abs(diff) < 0.5) deltaStyle = 'color:var(--muted2)';
          else if (distB < distA) deltaStyle = 'color:var(--good-ink)';
          else deltaStyle = 'color:var(--warn-ink)';
        }
        html += '<tr><td class="row-label">' + phaseLabel + '</td><td class="row-label">' + r.label + '</td><td style="font-family:var(--mono);font-size:12px">' + fA + '</td><td style="font-family:var(--mono);font-size:12px">' + fB + '</td><td style="font-family:var(--mono);font-size:12px;font-weight:700;' + deltaStyle + '">' + delta + '</td></tr>';
      });
    }
  });

  html += '</tbody></table>';
  html += '<p class="cmp-legend">Change: green = closer to the middle of the reference range than in Session A \u00b7 amber = further from it \u00b7 grey = changed by less than 0.5.</p>';
  html += '</div></div>';
  html += '</div>';

  resultsEl.innerHTML = html;
}

// Calls the server-rendered generateComparisonReport Cloud Function,
// which enforces the active-pass check and ownership of both analyses
// server-side. Replaces the old in-browser jsPDF renderer.
async function downloadComparisonPDF() {
  if (!currentUser) { alert('Please sign in to download the comparison report.'); return; }
  var idA = document.getElementById('compare-a') ? document.getElementById('compare-a').value : null;
  var idB = document.getElementById('compare-b') ? document.getElementById('compare-b').value : null;
  if (!idA || !idB || idA === idB) { alert('Select two different analyses to compare.'); return; }

  var btnEls = Array.prototype.slice.call(document.querySelectorAll('button[onclick*="downloadComparisonPDF"]'));
  var origLabels = btnEls.map(function(b) { return b.innerHTML; });
  btnEls.forEach(function(b) { b.disabled = true; b.innerHTML = 'Generating PDF…'; });

  try {
    var fns = firebase.app().functions('us-central1');
    var call = fns.httpsCallable('generateComparisonReport');
    // tzOffsetMin: "Generated" on the cover is the user's local date (the server's localDateISO).
    var payload = { idA: idA, idB: idB, tzOffsetMin: new Date().getTimezoneOffset() };
    // Admin acting as an athlete: the server reads the athlete's analyses (functions allow admin ownerUid).
    if (esLabs.isActingAs && esLabs.isActingAs() && currentUser && currentUser.uid) payload.ownerUid = currentUser.uid;
    var res = await call(payload);
    var data = res && res.data ? res.data : {};
    if (!data.pdfBase64) throw new Error('Empty response from comparison renderer.');

    var binary = atob(data.pdfBase64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    var blob = new Blob([bytes], { type: 'application/pdf' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = data.filename || ('esformlab-comparison-' + new Date().toISOString().slice(0,10) + '.pdf');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
  } catch (err) {
    console.error('downloadComparisonPDF failed:', err);
    var code = err && err.code;
    if (code === 'functions/permission-denied' || code === 'permission-denied') {
      alert('An active esFormLab pass is required to download the comparison report.');
    } else if (code === 'functions/unauthenticated' || code === 'unauthenticated') {
      alert('Please sign in to download the comparison report.');
    } else if (code === 'functions/not-found' || code === 'not-found') {
      alert('Could not find one or both selected analyses.');
    } else {
      alert('Could not generate the comparison PDF. Please try again in a moment.\n\n' + (err && err.message ? err.message : ''));
    }
  } finally {
    btnEls.forEach(function(b, i) { b.disabled = false; b.innerHTML = origLabels[i]; });
  }
}
