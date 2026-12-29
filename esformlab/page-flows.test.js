// ════════════════════════════════════════════════════════════════
// esformlab/page-flows.test.js
//
// Checks of the esFormLab page's own flow helpers (the inline script in
// esformlab/index.html), run in node on top of the real gait-data.js and
// gait-engine.js. Run with plain node:
//
//   node esformlab/page-flows.test.js
//
// Each helper is taken out of index.html by name (a top-level `function name(`
// up to its closing brace in column 0, or a one-line `var name = ...`) and run
// in one node vm with small stand-ins for the DOM. Every pose below is made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}

var SRC = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
// A top-level declaration of the page's inline script, by name.
function decl(name) {
  var m = new RegExp('\\n((?:async )?function ' + name + '\\s*\\()').exec(SRC);
  if (m) { var a = m.index + 1, b = SRC.indexOf('\n}', a); return SRC.slice(a, b + 2); }
  m = new RegExp('\\n(var ' + name + '\\s*=[^\\n]*)').exec(SRC);
  if (m) return m[1];
  throw new Error('index.html: no top-level declaration of ' + name);
}

// Minimal DOM: elements by id, created on first use.
var els = {};
function el(id) {
  if (!els[id]) els[id] = { id: id, textContent: '', innerHTML: '', style: {}, hidden: false, disabled: false, attrs: {},
    setAttribute: function (k, v) { this.attrs[k] = String(v); }, getAttribute: function (k) { return this.attrs[k]; },
    querySelector: function () { return null; },
    classList: { _s: {}, add: function (c) { this._s[c] = 1; }, remove: function (c) { delete this._s[c]; },
      toggle: function (c, on) { if (on === undefined) on = !this._s[c]; if (on) this._s[c] = 1; else delete this._s[c]; return on; },
      contains: function (c) { return !!this._s[c]; } } };
  return els[id];
}
var document = { getElementById: el, createElement: function () { return { getContext: function () { return {}; } }; },
  querySelector: function () { return null; }, querySelectorAll: function () { return []; } };
var ctx = { console: console, document: document, window: {}, phases: {}, lastIssues: null };
ctx.window = ctx;
vm.createContext(ctx);
['gait-data.js', 'gait-engine.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});
function run(code) { return vm.runInContext(code, ctx); }
function load(names) { names.forEach(function (n) { vm.runInContext(decl(n), ctx, { filename: 'index.html#' + n }); }); }

// ── 1. metric hints (EslScanV2.hintsFor) ──
function hintChecks() {
  load(['getVideoKeyForPhase', 'eflMetricHints']);
  eq('hints: no scan-v2 on the page', ctx.eflMetricHints('l_foot', 1.2), {});
  ctx.EslScanV2 = {};
  eq('hints: scan-v2 without hintsFor', ctx.eflMetricHints('l_foot', 1.2), {});
  var asked = [];
  ctx.EslScanV2 = { hintsFor: function (vk, t) { asked.push([vk, t]); return vk === 'side' ? { facing: -1, roll: null } : { facing: null, roll: 2.5 }; } };
  eq('hints: side phase gets the side clip at its time', ctx.eflMetricHints('r_toe', 0.75), { facing: -1, roll: null });
  eq('hints: front phase asks the front clip', ctx.eflMetricHints('mid_front_l', 2), { facing: null, roll: 2.5 });
  eq('hints: back phase asks the back clip', ctx.eflMetricHints('mid_back_r', 3), { facing: null, roll: 2.5 });
  eq('hints: clip and time passed through', asked, [['side', 0.75], ['front', 2], ['back', 3]]);
  ctx.EslScanV2 = { hintsFor: function () { return null; } };
  eq('hints: nothing known', ctx.eflMetricHints('mid', 1), {});
  ctx.EslScanV2 = { hintsFor: function () { throw new Error('boom'); } };
  eq('hints: a throwing hintsFor never breaks Analyze', ctx.eflMetricHints('mid', 1), {});
  delete ctx.EslScanV2;

  // Every metric and overlay call on the page passes them.
  var calls = SRC.match(/compute(?:FrontBack)?Metrics\([^)]*\)/g) || [];
  ok('hints: the page measures somewhere', calls.length >= 6, calls.length);
  eq('hints: every computeMetrics / computeFrontBackMetrics call passes eflMetricHints',
    calls.filter(function (c) { return c.indexOf('eflMetricHints(') === -1; }), []);
  var draws = SRC.match(/drawPose\([^;]*;/g) || [];
  ok('hints: the page draws poses', draws.length >= 5, draws.length);
  eq('hints: every drawPose call names the clip\'s view', draws.filter(function (c) { return !/\{\s*view\s*:/.test(c); }), []);
}

// ── 2. report refresh after a change (F02) and the saved flag (F12) ──
// body(name) with comments stripped, for "this function calls that" checks.
function body(name) { return decl(name).replace(/\/\/[^\n]*/g, ''); }
function refreshChecks() {
  load(['eflRefreshIssues', 'eflAnalysisChanged']);
  var detected = 0, rendered = [];
  ctx.detectIssues = function () { detected++; return { overstriding: { detected: true } }; };
  ctx.renderReport = function (iss) { rendered.push(iss); };
  run('lastIssues = null; isViewingSaved = false;');
  eq('refresh: before Complete there is no report to redo', [ctx.eflRefreshIssues(), detected, rendered.length], [false, 0, 0]);
  run('lastIssues = {overstriding: {detected: false}};');
  eq('refresh: after Complete the checks run again', ctx.eflRefreshIssues(), true);
  eq('refresh: lastIssues is the new result', run('lastIssues'), { overstriding: { detected: true } });
  eq('refresh: the report is drawn from it', rendered, [{ overstriding: { detected: true } }]);
  run('isViewingSaved = true;');
  eq('refresh: a saved session keeps its saved findings', [ctx.eflRefreshIssues(), detected], [false, 1]);
  run('isViewingSaved = false;');

  ctx.__eflSavedThisRun = 'doc123';
  el('save-status').textContent = 'Saved successfully!';
  ctx.eflAnalysisChanged();
  eq('saved flag: cleared', ctx.__eflSavedThisRun, false);
  eq('saved flag: "Saved successfully!" goes', el('save-status').textContent, '');

  // Where the page calls them.
  ['analyzeCard', 'eflReanalyzeOnce', 'swapLegs'].forEach(function (f) {
    ok('F02: ' + f + ' refreshes the report', body(f).indexOf('eflRefreshIssues()') !== -1);
  });
  ['analyzeCard', 'eflReanalyzeOnce', 'swapLegs', 'completeAnalysis', 'rescan', 'startAllVideos', 'labelCorrectFrame'].forEach(function (f) {
    ok('F12: ' + f + ' marks the analysis changed', body(f).indexOf('eflAnalysisChanged()') !== -1);
  });
  ok('F02: Swap L/R brings the Complete bar back', body('swapLegs').indexOf('checkAllAnalyzed()') !== -1);
  ok('F12: the scan start is outside autoScanAll (v1 and v2 scanners both get it)', body('autoScanAll').indexOf('eflAnalysisChanged') === -1);
  ok('F12: a sex change under a live analysis re-grades and unsaves', /setSex = function[\s\S]*?eflRefreshIssues\(\);\s*eflAnalysisChanged\(\);/.test(SRC));
}

// ── 3. Swap L/R: a per-clip "left and right are reversed" (F36) ──
function kp(x, y, name, score) { return { x: x, y: y, score: score === undefined ? 0.9 : score, name: name }; }
var NAMES = ['nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle'];
function pose(pts) { return pts.map(function (p, i) { return kp(p[0], p[1], NAMES[i]); }); }
// A side-view runner moving toward +x at a foot strike: the keypoints labelled LEFT are on the
// striking leg (ahead, nearly straight), the ones labelled RIGHT on the swing leg behind.
function strikePose(dx) {
  dx = dx || 0;
  return pose([[340 + dx, 120], [335 + dx, 112], [336 + dx, 112], [318 + dx, 116], [320 + dx, 116], [310 + dx, 150], [312 + dx, 150],
    [290 + dx, 210], [330 + dx, 205], [315 + dx, 250], [360 + dx, 230], [300 + dx, 300], [302 + dx, 300],
    [360 + dx, 395], [262 + dx, 380], [392 + dx, 488], [215 + dx, 440]]);
}
// A front-view runner standing on the leg labelled LEFT (its ankle lower), hips level.
function frontPose() {
  return pose([[300, 100], [292, 92], [308, 92], [284, 96], [316, 96], [250, 150], [350, 150], [240, 210], [360, 210], [245, 260], [355, 260],
    [270, 300], [330, 300], [274, 400], [326, 380], [276, 500], [324, 460]]);
}
function swapChecks() {
  load(['EFL_LR_PAIRS', 'EFL_MIRROR_PHASE', 'EFL_FRAME_FIELDS', 'eflClipSwapped', 'eflRelabelLR', 'eflClipPose', 'eflSwapClipFrames',
    'eflResetClipSwap', 'eflMeasurePhase']);

  // relabel
  var p = strikePose(), r = ctx.eflRelabelLR(p);
  eq('relabel: nose stays', r[0], p[0]);
  eq('relabel: the left-hip slot holds the old right hip\'s point', [r[11].x, r[11].y], [p[12].x, p[12].y]);
  eq('relabel: the left-ankle slot holds the old right ankle\'s point', [r[15].x, r[15].y], [p[16].x, p[16].y]);
  eq('relabel: the right-wrist slot holds the old left wrist\'s point', [r[10].x, r[10].y], [p[9].x, p[9].y]);
  eq('relabel: names stay with their slot', r.map(function (k) { return k.name; }), NAMES);
  eq('relabel: the input pose is not changed', p[15].x, 392);
  ok('relabel: a copy', r !== p && r[15] !== p[16]);
  eq('relabel: twice is the original', ctx.eflRelabelLR(r), p);
  eq('relabel: no pose', ctx.eflRelabelLR(null), null);

  // the clip flag
  ctx.eflResetClipSwap();
  ok('clip pose: an unswapped clip passes poses through', ctx.eflClipPose('side', p) === p);
  run('eflClipSwapped.side = true;');
  eq('clip pose: a swapped clip relabels every pose from it', ctx.eflClipPose('side', p), r);
  ok('clip pose: the other clips are not affected', ctx.eflClipPose('back', p) === p);
  ctx.eflResetClipSwap();
  eq('clip pose: reset clears every clip', run('eflClipSwapped'), { side: false, front: false, back: false });

  // trading frames
  var phs = {
    l_foot: { t: 1.0, detected: true, kps: strikePose(), noPose: false, analyzedT: 1.0, metrics: { a: 1 }, sideView: true, legSwapWarning: null },
    r_foot: { t: 1.4, detected: false, kps: null, metrics: null, sideView: true },
    l_toe: { t: 1.2, detected: true, kps: strikePose(5), metrics: { b: 1 }, sideView: true },
    r_toe: { t: 1.6, detected: true, kps: strikePose(9), metrics: { c: 1 }, sideView: true },
    mid: { t: 1.1, detected: true, kps: strikePose(2), metrics: { d: 1 }, sideView: true }
  };
  var before = JSON.parse(JSON.stringify(phs));
  var changed = ctx.eflSwapClipFrames(phs, ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid']);
  eq('trade: every phase of the clip changed', changed.slice().sort(), ['l_foot', 'l_toe', 'mid', 'r_foot', 'r_toe']);
  eq('trade: L foot strike gets the R card\'s (empty) frame', [phs.l_foot.t, phs.l_foot.detected, phs.l_foot.kps, phs.l_foot.metrics], [1.4, false, null, null]);
  eq('trade: R foot strike gets the L card\'s frame', [phs.r_foot.t, phs.r_foot.detected, phs.r_foot.analyzedT], [1.0, true, 1.0]);
  eq('trade: ...with its pose relabelled', phs.r_foot.kps, ctx.eflRelabelLR(before.l_foot.kps));
  eq('trade: toe-offs trade too', [phs.l_toe.t, phs.r_toe.t], [1.6, 1.2]);
  eq('trade: mid-stance keeps its frame', phs.mid.t, 1.1);
  eq('trade: ...relabelled', phs.mid.kps, ctx.eflRelabelLR(before.mid.kps));
  ctx.eflSwapClipFrames(phs, ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid']);
  eq('trade: a second swap undoes the first', phs, before);
  var lone = { l_toe: { t: 2, kps: strikePose(), metrics: {} } };
  eq('trade: a phase whose twin the session lacks is only relabelled', [ctx.eflSwapClipFrames(lone, ['l_toe']), lone.l_toe.t, lone.l_toe.kps], [['l_toe'], 2, ctx.eflRelabelLR(strikePose())]);

  // with the real metric code: the lead-leg angles follow the leg doing the strike
  ctx.phases = { l_foot: { t: 1, detected: true, kps: strikePose(), metrics: {}, sideView: true },
    r_foot: { t: 1.4, detected: true, kps: ctx.eflRelabelLR(strikePose(30)), metrics: {}, sideView: true } };
  run('phases = this.phases;');
  ctx.eflMeasurePhase('l_foot'); ctx.eflMeasurePhase('r_foot');
  var lead = ctx.phases.l_foot.metrics;
  ok('measure: the strike leg is ahead (made-up pose)', lead.leadFoot > 0.4, lead.leadFoot);
  ctx.eflSwapClipFrames(ctx.phases, ['l_foot', 'r_foot']);
  ctx.eflMeasurePhase('l_foot'); ctx.eflMeasurePhase('r_foot');
  var moved = ctx.phases.r_foot.metrics;
  eq('measure: after the swap the frame is graded as the R foot strike', moved.leadSide, 'R');
  eq('measure: ...with the same lead foot, knee and hip as before', [moved.leadFoot, moved.leadKnee, moved.leadHip], [lead.leadFoot, lead.leadKnee, lead.leadHip]);
  eq('measure: the L card\'s new frame is graded on its own lead leg', ctx.phases.l_foot.metrics.leadSide, 'L');
  ok('measure: ...the strike leg there too', ctx.phases.l_foot.metrics.leadFoot > 0.4, ctx.phases.l_foot.metrics.leadFoot);
  // A relabel without moving the frame (the old Swap) would have graded the swing leg:
  var old = ctx.computeMetrics(ctx.eflRelabelLR(strikePose()));
  ctx.addFunctionalMetrics(old, 'l_foot', ctx.eflRelabelLR(strikePose()));
  ok('measure: (the old relabel-only Swap put the swing leg in lead)', old.leadFoot < 0, old.leadFoot);

  // front clip: the stance leg follows its card
  ctx.phases = { mid_front_l: { t: 1, detected: true, kps: frontPose(), metrics: {}, frontBackMetrics: {}, sideView: false },
    mid_front_r: { t: 2, detected: true, kps: ctx.eflRelabelLR(frontPose()), metrics: {}, frontBackMetrics: {}, sideView: false } };
  run('phases = this.phases;');
  ctx.eflMeasurePhase('mid_front_l');
  eq('front: the L card stands on the left leg', ctx.phases.mid_front_l.frontBackMetrics.stanceSide, 'left');
  ctx.eflSwapClipFrames(ctx.phases, ['mid_front_l', 'mid_front_r']);
  ctx.eflMeasurePhase('mid_front_r');
  eq('front: after the swap that frame stands on the right leg, on the R card', ctx.phases.mid_front_r.frontBackMetrics.stanceSide, 'right');
  ok('front: metrics and frontBackMetrics agree', ctx.phases.mid_front_r.metrics === ctx.phases.mid_front_r.frontBackMetrics);
  // a never-measured phase stays unmeasured
  ctx.phases = { mid: { t: 1, detected: true, kps: strikePose(), metrics: null } };
  run('phases = this.phases;');
  ctx.eflMeasurePhase('mid');
  eq('measure: a phase never analyzed stays unmeasured', ctx.phases.mid.metrics, null);

  // swapLegs, the button: whole clip, flag, re-renders, report, inspector follows the frame
  load(['getVideoKeyForPhase', 'eflMetricHints', 'swapLegs', 'initPhases']);
  var log = [];
  ['eflRenderCard', 'eflRefreshSummary', 'eflRefreshIssues', 'eflAnalysisChanged', 'checkAllAnalyzed', 'openExpand'].forEach(function (f) {
    ctx[f] = function (k) { log.push(k === undefined ? f : f + ':' + k); };
  });
  var toasts = [];
  ctx.esLabs = { toast: function (m) { toasts.push(m); } };
  ctx.eflResetClipSwap();
  ctx.phases = {};
  run('eflNoFront = false;');
  run('initPhases(1);');
  ctx.phases = run('phases');
  ctx.phases.l_foot.kps = strikePose(); ctx.phases.l_foot.detected = true; ctx.phases.l_foot.metrics = {}; ctx.phases.l_foot.t = 1.0;
  ctx.phases.r_foot.kps = ctx.eflRelabelLR(strikePose(30)); ctx.phases.r_foot.detected = true; ctx.phases.r_foot.metrics = {}; ctx.phases.r_foot.t = 1.4;
  ctx.phases.mid_back_l.kps = frontPose(); ctx.phases.mid_back_l.detected = true; ctx.phases.mid_back_l.metrics = {}; ctx.phases.mid_back_l.t = 3;
  var backBefore = JSON.stringify(ctx.phases.mid_back_l);
  run('expandKey = "l_foot"; epAnalyzing = false; scanInProgress = false;');
  ctx.swapLegs();
  eq('swap: the side clip is marked swapped', run('eflClipSwapped'), { side: true, front: false, back: false });
  eq('swap: the L card\'s frame moved to R foot strike', [ctx.phases.r_foot.t, ctx.phases.l_foot.t], [1.0, 1.4]);
  eq('swap: every side card redrawn, summary, report, saved flag, Complete bar, inspector on the moved frame',
    log, ['eflRenderCard:l_foot', 'eflRenderCard:r_foot', 'eflRenderCard:l_toe', 'eflRenderCard:r_toe', 'eflRenderCard:mid',
      'eflRefreshSummary', 'eflRefreshIssues', 'eflAnalysisChanged', 'checkAllAnalyzed', 'openExpand:r_foot']);
  eq('swap: the back clip is untouched', JSON.stringify(ctx.phases.mid_back_l), backBefore);
  ok('swap: the toast says what happened', /Left and right swapped on every frame of the side clip\. This frame is now R foot strike/.test(toasts[0]), toasts[0]);
  // a later Analyze of that clip gets the tracker's labels; the page relabels them
  eq('swap: a re-Analyze keeps the swap (the tracker\'s pose is relabelled)', ctx.eflClipPose('side', strikePose()), ctx.phases.r_foot.kps);
  log.length = 0; run('expandKey = "r_foot";');
  ctx.swapLegs();
  eq('swap: pressing it again undoes it', [run('eflClipSwapped.side'), ctx.phases.l_foot.t, ctx.phases.r_foot.t], [false, 1.0, 1.4]);
  eq('swap: ...and the inspector follows the frame back', log[log.length - 1], 'openExpand:l_foot');
  ok('swap: undo toast', /^Swap undone on every frame of the side clip/.test(toasts[1]), toasts[1]);
  log.length = 0; run('expandKey = "mid_back_l";');
  ctx.swapLegs();
  eq('swap: back clip: only its cards, no side summary', log.filter(function (l) { return l.indexOf('eflRender') === 0 || l === 'eflRefreshSummary'; }), ['eflRenderCard:mid_back_l', 'eflRenderCard:mid_back_r']);
  log.length = 0; run('epAnalyzing = true; expandKey = "l_foot";');
  ctx.swapLegs();
  eq('swap: ignored while Analyze runs', [log, run('eflClipSwapped.side')], [[], false]);
  run('epAnalyzing = false;');
  // The scan's card pass (autoScanAll) analyzes the cards one by one after they are clickable;
  // a Swap then would land one frame's pose under its twin's time.
  log.length = 0; run('scanInProgress = true; expandKey = "l_foot";');
  ctx.swapLegs();
  eq('swap: ignored while the scan still analyzes the cards', [log, run('eflClipSwapped.side'), ctx.phases.l_foot.t, ctx.phases.r_foot.t], [[], false, 1.0, 1.4]);
  ok('swap: ...and says why', /still being analyzed/.test(toasts[toasts.length - 1]), toasts[toasts.length - 1]);
  run('scanInProgress = false;');
  ctx.phases.l_foot.noPose = true; log.length = 0;
  ctx.swapLegs();
  eq('swap: nothing to swap on a card with no pose', log, []);

  // the page applies the clip flag to every later pose and clears it on a new scan
  ['analyzeCard', 'eflReanalyzeOnce', 'analyzePoseAtT'].forEach(function (f) {
    ok('swap: ' + f + ' relabels poses from a swapped clip', /eflClipPose\(vKey,/.test(body(f)));
  });
  ['startAllVideos', 'rescan', 'resetApp', 'eflBackToUpload'].forEach(function (f) {
    ok('swap: ' + f + ' clears it', body(f).indexOf('eflResetClipSwap()') !== -1);
  });
  ok('swap: the inspector shows the clip\'s state', body('openExpand').indexOf('eflSyncSwapBtn(key)') !== -1);
  load(['eflSyncSwapBtn']);
  ctx.eflResetClipSwap();
  var sb = el('ep-swap-btn');
  ctx.eflSyncSwapBtn('l_foot'); var offLabel = sb.innerHTML;
  run('eflClipSwapped.side = true;'); ctx.eflSyncSwapBtn('l_foot');
  eq('swap button: the label says what a press does', [offLabel, sb.innerHTML], ['&#8644; Swap L/R', '&#8644; Undo L/R swap']);
  eq('swap button: a plain button, no aria-pressed beside its changing label', [sb.attrs['aria-pressed'], /id="ep-swap-btn"[^>]*aria-pressed/.test(SRC)], [undefined, false]);
  ctx.eflResetClipSwap();
  ok('swap: the button explains what it does', /id="ep-swap-btn"[^>]*title="Left and right on the wrong legs on every card of this clip\? Swap them on every frame of it/.test(SRC));
  ok('swap: ...and says the same once the inspector syncs it', body('eflSyncSwapBtn').indexOf('Left and right on the wrong legs on every card of this clip? Swap them on every frame of it') !== -1);
  delete ctx.esLabs;
}

// ── 3b. the wrong-leg warning: a one-frame check, so it never sends people to Swap L/R ──
function legSwapChecks() {
  load(['checkLegSwap']);
  var msgs = [ctx.checkLegSwap('l_foot', { lKnee: 120, rKnee: 170 }), ctx.checkLegSwap('r_foot', { lKnee: 170, rKnee: 120 }),
    ctx.checkLegSwap('l_toe', { lHip: 140, rHip: 170 }), ctx.checkLegSwap('r_toe', { lHip: 170, rHip: 140 })];
  ok('wrong leg: all four warnings fire (made-up angles)', msgs.every(function (m) { return typeof m === 'string' && m.length > 0; }), msgs);
  eq('wrong leg: no warning points at Swap L/R', msgs.filter(function (m) { return /swap/i.test(m || ''); }), []);
  ok('wrong leg: each says to step to the moment and Analyze', msgs.every(function (m) { return /Step to the moment/.test(m) && /Analyze this frame/.test(m); }), msgs);
  eq('wrong leg: quiet when the angles agree, on other phases, and with no metrics',
    [ctx.checkLegSwap('l_foot', { lKnee: 170, rKnee: 120 }), ctx.checkLegSwap('mid', { lKnee: 100, rKnee: 170 }), ctx.checkLegSwap('l_foot', null)], [null, null, null]);
  // Why: Swap moves the frame to the twin card with its labels reversed, and the check gives the
  // same answer there, so pressing it never clears a warning. Made-up poses, seeded.
  var seed = 12345;
  function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
  var pairs = [['l_foot', 'r_foot'], ['r_foot', 'l_foot'], ['l_toe', 'r_toe'], ['r_toe', 'l_toe']];
  var fired = 0, same = 0, n = 0;
  for (var i = 0; i < 300; i++) {
    var p = strikePose().map(function (k) { return kp(k.x + (rnd() - 0.5) * 140, k.y + (rnd() - 0.5) * 140, k.name); });
    var m = ctx.computeMetrics(p), mr = ctx.computeMetrics(ctx.eflRelabelLR(p));
    pairs.forEach(function (pr) { n++; var a = !!ctx.checkLegSwap(pr[0], m), b = !!ctx.checkLegSwap(pr[1], mr); if (a) fired++; if (a === b) same++; });
  }
  ok('wrong leg: the made-up poses fire it sometimes', fired > 20, fired);
  eq('wrong leg: a frame warned on one card is warned again on its twin after Swap', same, n);
}

// ── 4. v1 scan: the wrong-view warning from most poses, not the first ──
function majorityChecks() {
  load(['eflMostNotSide']);
  var side = strikePose(), front = frontPose();
  ok('made-up poses: side reads as side, front as front', ctx.isSideView(side) && !ctx.isSideView(front));
  eq('majority: no poses, no warning', [ctx.eflMostNotSide([]), ctx.eflMostNotSide(null)], [false, false]);
  eq('majority: a side clip that opens facing the camera does not warn', ctx.eflMostNotSide([front, front, side, side, side, side, side]), false);
  eq('majority: half front/back does not warn', ctx.eflMostNotSide([front, side]), false);
  eq('majority: most poses front/back warns', ctx.eflMostNotSide([side, front, front]), true);
  eq('majority: missing poses are not counted', ctx.eflMostNotSide([null, front, undefined]), true);
  var v1 = body('autoScanAll');
  ok('v1 scan: no first-pose test any more', v1.indexOf('posesFound===1') === -1);
  ok('v1 scan: warns from the body-scale-filtered samples', /eflMostNotSide\(samples\.map/.test(v1) && v1.indexOf('filterByBodyScale') < v1.indexOf('eflMostNotSide('));
  ok('v1 scan: the warning says "most"', v1.indexOf('Most of the side clip\\u2019s poses look front- or back-facing') !== -1);
}

// ── 5. the PDF request: sideView per side phase (F06), kept frame images (F11) ──
async function pdfChecks() {
  load(['getVideoKeyForPhase', 'eflPhasePayload', 'eflSavedFrameImage', 'capturePhaseImages']);
  var payload = ctx.eflPhasePayload({
    l_foot: { metrics: { trunk: 9 }, sideView: true, kps: [1], t: 1 },
    mid: { metrics: { trunk: 4 }, sideView: false },
    r_toe: { metrics: { trunk: 6 } },
    l_toe: { metrics: null },
    mid_front_l: { metrics: { hipDropDeg: 3 }, frontBackMetrics: { hipDropDeg: 3 }, sideView: false },
    mid_back_r: { metrics: null, frontBackMetrics: { hipDropDeg: 2 } }
  });
  eq('payload: side phases carry sideView; front/back and unknown do not', payload, {
    l_foot: { metrics: { trunk: 9 }, sideView: true },
    mid: { metrics: { trunk: 4 }, sideView: false },
    r_toe: { metrics: { trunk: 6 } },
    mid_front_l: { metrics: { hipDropDeg: 3 } },
    mid_back_r: { frontBackMetrics: { hipDropDeg: 2 } }
  });
  ok('payload: downloadReport sends it', /phasePayload = eflPhasePayload\(phases\)/.test(body('downloadReport')) && /phases: phasePayload/.test(body('downloadReport')));
  eq('payload: a phase whose frame has no pose sends nothing, readings or not (the checks skip it)', ctx.eflPhasePayload({
    r_foot: { metrics: { leadFoot: 0.6 }, sideView: true, noPose: true },
    mid_back_l: { metrics: { hipDropDeg: 4 }, frontBackMetrics: { hipDropDeg: 4 }, noPose: true },
    mid_back_r: { frontBackMetrics: { hipDropDeg: 2 }, noPose: true },
    mid: { metrics: { trunk: 4 }, sideView: true, noPose: false }
  }), { mid: { metrics: { trunk: 4 }, sideView: true } });
  ok('payload: downloadReport sends the timezone offset (the cover\'s "Generated" is the local date)',
    /tzOffsetMin: new Date\(\)\.getTimezoneOffset\(\)/.test(body('downloadReport')));

  var JPG = 'data:image/jpeg;base64,AAAA';
  var drawn = [];
  ctx.drawVideoFrame = function (v, t) { drawn.push(t); return Promise.resolve(true); };
  ctx.drawPose = function () {};
  var live = { videoWidth: 640, videoHeight: 360 };
  ctx.getVideoElForPhase = function () { return ctx.__clip; };
  document.createElement = function () { return { width: 0, height: 0, getContext: function () { return { scale: function () {} }; }, toDataURL: function () { return 'data:image/jpeg;base64,LIVE'; } }; };
  run('phases = {l_foot: {detected: true, kps: null, t: 1}, r_foot: {detected: true, kps: null, t: 2}, mid: {detected: false, kps: null, t: 3}};');
  run('isViewingSaved = true; currentSavedId = "doc1";');
  ctx.eflSavedFrameImages = { docId: 'doc1', images: { l_foot: JPG, r_foot: 'javascript:alert(1)', mid: JPG } };
  ctx.__clip = null;
  eq('kept frames: the saved session\'s own images, detected phases only', await ctx.capturePhaseImages(), { l_foot: JPG });
  ctx.eflSavedFrameImages = { docId: 'other', images: { l_foot: JPG } };
  eq('kept frames: never another session\'s', await ctx.capturePhaseImages(), {});
  ctx.eflSavedFrameImages = null;
  eq('kept frames: none kept, no images (as before)', await ctx.capturePhaseImages(), {});
  ctx.eflSavedFrameImages = { docId: 'doc1', images: { l_foot: JPG } };
  ctx.__clip = live;
  eq('kept frames: a saved view never draws the live analysis\'s clips', [await ctx.capturePhaseImages(), drawn], [{ l_foot: JPG }, []]);
  run('isViewingSaved = false; currentSavedId = null; phases.l_foot.kps = [{x:1,y:1,score:1}];');
  eq('live: a loaded clip is drawn as before', [await ctx.capturePhaseImages(), drawn], [{ l_foot: 'data:image/jpeg;base64,LIVE' }, [1]]);
  var skeletons = 0; ctx.drawPose = function () { skeletons++; };
  drawn.length = 0;
  await ctx.capturePhaseImages();
  eq('live: a frame with a pose gets its skeleton', [drawn, skeletons], [[1], 1]);
  run('phases.l_foot.noPose = true;'); drawn.length = 0; skeletons = 0;
  eq('live: a frame with no pose is drawn without one, as on its card', [await ctx.capturePhaseImages(), drawn, skeletons], [{ l_foot: 'data:image/jpeg;base64,LIVE' }, [1], 0]);
  delete ctx.eflSavedFrameImages;
}

// ── 6. what the page tells athletes (F13 privacy, F14 Analyze, wave A wording) ──
function copyChecks() {
  var text = SRC.replace(/\s+/g, ' ');
  [/nothing is uploaded/i, /stored anywhere/i, /no data uploaded/i, /100% private/i, /randomness/i, /second (or third )?pass/i,
    /fixed number of samples/i, /Analyze<\/strong> again/, /re-analy[sz]e if not/i, /Side view required for angle analysis/,
    /Contralateral pelvis drop/, /they are not kept/, /elite reference data/, /based on data from elite-level marathoners/,
    /outside the elite range/, /tilt could not be estimated/].forEach(function (re) {
    ok('copy: no "' + re.source + '"', !re.test(text), (text.match(re) || [])[0]);
  });
  ['your videos stay on your device',
    'Saving a session stores its results (measurements and findings, no video) under your account.',
    'The PDF report sends the phase frames to our server to build it; our server does not keep them.',
    'If you go to checkout during an analysis, this browser keeps that session\u2019s frames for its PDF for up to 30 days; signing out removes them.',
    'Only the PDF report sends the phase frames to our server, which does not keep them',
    'The ranges below come from elite-level marathoners where there is enough data, and from a default range where there is not.',
    'bell-curve placement against the reference ranges',
    'On this frame it is measured against the trunk, so a sideways lean adds to it.',
    'Analyzing the same frame again gives the same result.',
    'the same frame always gives the same pose',
    'and the scan then poses every frame, so longer clips take longer to scan.',
    'Measured against level, with the camera\\u2019s tilt taken out.',
    'so its side-view angles are left out of the report.',
    'or to a default range where there is not enough elite data yet'].forEach(function (s) {
    ok('copy: says "' + s + '"', text.indexOf(s) !== -1);
  });
  ok('copy: never suggests slow motion', !/slow[- ]?mo(tion)?\b/i.test(text.replace(/<!--[\s\S]*?-->/g, '')));
  // The kept-frames line matches the store's limits (saved-analyses.js).
  var saved = fs.readFileSync(path.join(__dirname, 'saved-analyses.js'), 'utf8');
  ok('copy: 30 days is the frame store\'s limit', /EFL_SNAP_MAX_AGE_MS = 30 \* 24 \* 3600 \* 1000/.test(saved));
  ok('copy: a sign-out on this page clears the frames', /eflSnapClearAll\(\)/.test(fs.readFileSync(path.join(__dirname, 'auth-paywall.js'), 'utf8')));
}

// ── 6b. the phone menu closes before its extras act ──
function navChecks() {
  load(['eflCloseNavMenu']);
  var nav = el('esfl-nav'), tog = { attrs: {}, setAttribute: function (k, v) { this.attrs[k] = String(v); } };
  nav.querySelector = function (sel) { return sel === '[data-eslabs-nav-toggle]' ? tog : null; };
  nav.classList.add('menu-open'); tog.attrs['aria-expanded'] = 'true';
  ctx.eflCloseNavMenu();
  eq('phone menu: closed, and the toggle says so', [nav.classList.contains('menu-open'), tog.attrs['aria-expanded']], [false, 'false']);
  tog.attrs['aria-expanded'] = 'x';
  ctx.eflCloseNavMenu();
  eq('phone menu: a closed menu is left alone', tog.attrs['aria-expanded'], 'x');
  ['nav-mobile-my-analyses', 'nav-mobile-new-analysis'].forEach(function (id) {
    ok('phone menu: ' + id + ' closes the menu before it acts', new RegExp('id="' + id + '" onclick="eflCloseNavMenu\\(\\);').test(SRC));
  });
}

// ── 6c. the pose model loads on first need, not on page load, behind nothing ──
// eflEnsureModel, eflPageReady and acceptPickedFile run in a context of their own, with stand-ins
// for initModel, loadFile and esLabs. Whether the browser really fetches nothing before a clip is
// picked is not checked here (no browser).
function modelLoadChecks() {
  var log = [];
  var mc = vm.createContext({
    initModel: function () { log.push('initModel'); return Promise.resolve(); },
    loadLiveRanges: function () { log.push('loadLiveRanges'); },
    loadFile: function (vk) { log.push('loadFile ' + vk); },
    showZoneError: function () {},
    esLabs: { ackFormSessionReturn: function () { log.push('ack'); return false; }, track: function () {} },
    document: document
  });
  ['isVideoFile', 'eflModelPromise', 'eflEnsureModel', 'eflPageReady', 'eflClipCounted', 'acceptPickedFile'].forEach(function (n) {
    vm.runInContext(decl(n), mc, { filename: 'index.html#' + n });
  });
  mc.eflPageReady();
  eq('model: page load reads the ranges and the checkout return, and starts no model', log, ['loadLiveRanges', 'ack']);
  log.length = 0;
  mc.acceptPickedFile('side', { name: 'notes.txt', type: 'text/plain' }, null);
  eq('model: a file that is not a video starts nothing', log, []);
  mc.acceptPickedFile('side', { name: 'side.mp4', type: 'video/mp4' }, null);
  eq('model: the first clip picked starts it', log, ['loadFile side', 'initModel']);
  var p1 = mc.eflEnsureModel();
  mc.acceptPickedFile('back', { name: 'back.mov', type: '' }, null);
  ok('model: started once, and every caller gets the same load', p1 === mc.eflEnsureModel() &&
    log.filter(function (x) { return x === 'initModel'; }).length === 1, log);

  // The page's own tags and markup
  var tail = SRC.slice(SRC.lastIndexOf('<!-- /esFormLab v2 detection -->'));
  ok('model: the last tag (after the v2 block) is eflPageReady, with no initModel call',
    /^<!-- \/esFormLab v2 detection -->\n<script>eflPageReady\(\);<\/script>\n/.test(tail) && !/<script>\s*initModel\(/.test(SRC), tail.slice(0, 120));
  ok('model: #loader starts hidden (only its failure panel ever shows)', /<div id="loader" style="display:none"><\/div>/.test(SRC));
  ok('model: the failure panel is shown', /ldr\.style\.display = '';\s*\n\s*ldr\.classList\.add\('failed'\);/.test(decl('initModel')));
  ok('model: initModel no longer hides a loader or answers the checkout return',
    !/getElementById\('loader'\)\.style\.display='none'|ackFormSessionReturn|loadLiveRanges/.test(decl('initModel')));
  ok('model: a scan starts it too (startAllVideos), after FrameStore.prime',
    /FrameStore\.prime\(vid\);[\s\S]*eflEnsureModel\(\);\s*\n\s*loadAllVideos\(vid\)/.test(decl('startAllVideos')));
  // ?detector=v1 keeps the page's autoScanAll: it waits for the model before the scan uses detector
  var v1 = decl('autoScanAll');
  ok('model: the v1 scan waits for the model, with the step text, before the Lightning wait and the scan',
    /if\(!detector\)\{\s*\n\s*document\.getElementById\('scan-step'\)\.textContent = 'Loading the pose model\\u2026';\s*\n\s*await eflEnsureModel\(\);\s*\n\s*eflCheckCancel\(\);/.test(v1) &&
    v1.indexOf('await eflEnsureModel()') < v1.indexOf('await scanDetectorPromise') && v1.indexOf('await eflEnsureModel()') < v1.indexOf('var sideVid'));
}

// ── 8. a card whose frame has no pose: no readings anywhere ──
async function noPoseChecks() {
  load(['getVideoKeyForPhase', 'analyzeCard', 'eflPhasePayload']);
  var calls = [];
  ['eflCardLabel', 'eflRefreshIssues', 'eflAnalysisChanged', 'eflRefreshSummary', 'checkAllAnalyzed'].forEach(function (f) { ctx[f] = function () { calls.push(f); }; });
  ctx.detector = { estimatePoses: function () { return Promise.resolve([]); } };
  ctx.getVideoElForPhase = function () { return { videoWidth: 640, videoHeight: 360 }; };
  ctx.getVideoFrame = function () { return Promise.resolve(null); };
  ['l_foot', 'mid_back_r', 'mid'].forEach(function (k) { el('canvas-' + k).getContext = function () { return { drawImage: function () {} }; }; });
  el('metrics-mini-l_foot').innerHTML = '<span>old</span>';
  run('phases = {l_foot: {t: 1, detected: true, kps: [], metrics: {leadFoot: 0.6, lKnee: 120, rKnee: 170}, sideView: true, legSwapWarning: "x"},' +
    ' mid_back_r: {t: 2, detected: true, kps: [], metrics: {hipDropDeg: 4}, frontBackMetrics: {hipDropDeg: 4}, sideView: false},' +
    ' mid: {t: 3, detected: true, kps: [], metrics: null}};');
  await ctx.analyzeCard('l_foot');
  var ph = run('phases.l_foot');
  eq('no pose: the card\'s old readings go', [ph.noPose, ph.metrics, ph.frontBackMetrics, ph.legSwapWarning], [true, null, null, null]);
  eq('no pose: ...its frame stays', [ph.t, ph.detected], [1, true]);
  eq('no pose: ...and its mini metrics', el('metrics-mini-l_foot').innerHTML, '');
  eq('no pose: summary, Complete bar and report redone', calls, ['eflCardLabel', 'eflRefreshSummary', 'checkAllAnalyzed', 'eflRefreshIssues', 'eflAnalysisChanged']);
  calls.length = 0;
  await ctx.analyzeCard('mid_back_r');
  eq('no pose: a back card drops its readings too (no side summary to redo)',
    [run('phases.mid_back_r.metrics'), run('phases.mid_back_r.frontBackMetrics'), calls], [null, null, ['eflCardLabel', 'checkAllAnalyzed', 'eflRefreshIssues', 'eflAnalysisChanged']]);
  calls.length = 0;
  await ctx.analyzeCard('mid');
  eq('no pose: a card with no readings yet: as before', [run('phases.mid.noPose'), calls], [true, ['eflCardLabel', 'eflRefreshIssues', 'eflAnalysisChanged']]);
  eq('no pose: the PDF request leaves them all out', ctx.eflPhasePayload(run('phases')), {});
  delete ctx.detector;

  // The page and the PDF give a check the same side tag when a phase has no pose but still
  // holds readings: the real detectIssues and report-render.js, the server's reportSummary.
  var c2 = { console: console, document: { getElementById: function () { return null; } }, phases: {}, lastIssues: null,
    eflNoFront: false, isViewingSaved: false };
  c2.window = c2;
  vm.createContext(c2);
  ['gait-data.js', 'gait-engine.js', 'report-render.js'].forEach(function (f) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), c2, { filename: f });
  });
  ['getVideoKeyForPhase', 'eflPhasePayload'].forEach(function (n) { vm.runInContext(decl(n), c2, { filename: 'index.html#' + n }); });
  var S = require(path.join(__dirname, '..', 'functions', 'esformlab-report-data.js'));
  function tags(keys, noFront) {
    c2.eflNoFront = noFront;
    var issues = vm.runInContext('detectIssues()', c2);
    var payload = JSON.parse(JSON.stringify(vm.runInContext('eflPhasePayload(phases)', c2)));
    var rows = S.reportSummary(issues, payload, noFront).rows;
    return keys.map(function (k) {
      c2.__k = k;
      var page = vm.runInContext('eflSideTagText(detectIssues()[__k], eflIssueSideMeasured(__k, detectIssues()[__k], phases))', c2);
      var row = rows.filter(function (r) { return r.key === k; })[0];
      return [k, page, row ? row.sideTag : '(no row)'];
    });
  }
  // Made-up readings. Back mid-stance: L measured, R has no pose but kept old readings.
  var fbL = { hipDropDeg: 13.5, hipDrop: 1, stanceSide: 'left', lKneeValgusDeg: 3, rKneeValgusDeg: 2, avgConfidence: 0.8 };
  var fbR = { hipDropDeg: 4.0, hipDrop: -1, stanceSide: 'right', lKneeValgusDeg: 2, rKneeValgusDeg: 3, avgConfidence: 0.8 };
  c2.phases = { mid_back_l: { detected: true, kps: [], metrics: fbL, frontBackMetrics: fbL },
    mid_back_r: { detected: true, kps: [], noPose: true, metrics: fbR, frontBackMetrics: fbR } };
  vm.runInContext('phases = this.phases;', c2);
  var t1 = tags(['hipDrop', 'kneeValgus'], true);
  eq('side tag: back clip, one card with no pose: page and PDF agree', t1.map(function (r) { return r[1] === r[2]; }), [true, true]);
  ok('side tag: ...and the no-pose side reads not measured', /right not measured/.test(t1[0][1]), t1);
  // Side clip: L foot strike measured (an overstride), R has no pose but kept old readings.
  var mL = ctx.computeMetrics(strikePose()); ctx.addFunctionalMetrics(mL, 'l_foot', strikePose());
  var mR = ctx.computeMetrics(ctx.eflRelabelLR(strikePose(30))); ctx.addFunctionalMetrics(mR, 'r_foot', ctx.eflRelabelLR(strikePose(30)));
  c2.phases = { l_foot: { detected: true, kps: [], metrics: JSON.parse(JSON.stringify(mL)), sideView: true },
    r_foot: { detected: true, kps: [], noPose: true, metrics: JSON.parse(JSON.stringify(mR)), sideView: true } };
  vm.runInContext('phases = this.phases;', c2);
  var t2 = tags(['overstriding'], false);
  eq('side tag: side clip, one card with no pose: page and PDF agree', t2.map(function (r) { return r[1] === r[2]; }), [true]);
}

// ── 7. cache busting: browsers fetch this round's modules, not a cached copy ──
function cacheChecks() {
  ['esformlab.css', 'frame-store.js', 'report-render.js', 'saved-analyses.js', 'auth-paywall.js', 'gait-data.js', 'gait-engine.js'].forEach(function (f) {
    var m = new RegExp('(?:src|href)="' + f.replace('.', '\\.') + '\\?v=(\\d+)"').exec(SRC);
    ok('cache: ' + f + ' is versioned 20261121 or later', !!m && +m[1] >= 20261121, m && m[1]);
  });
}

// ── 8. loading clips: a clip that loads no frames is tried again when that can help ──
// The real loadAllVideos and its helpers, with a FrameStore whose extract() answers from a script:
// results[view] = what each try gives ('ok', or a failed store's error), in order.
async function loadChecks() {
  async function load(o) {
    var log = { tries: { side: 0, front: 0, back: 0 }, waits: [], steps: [], vids: [], released: 0, cancelAt: o.cancelAt };
    var lels = {};
    function lel(id) {
      if (!lels[id]) lels[id] = { id: id, style: {}, classList: { add: function () {}, remove: function () {} } };
      var e = lels[id];
      if (id === 'scan-step' && !e._watched) {
        e._watched = true; var t = '';
        Object.defineProperty(e, 'textContent', { get: function () { return t; }, set: function (v) { t = v; log.steps.push(v); } });
      }
      return e;
    }
    var firstVid = { name: 'capture-1', cloneNode: function () { return { name: 'capture-2' }; }, replaceWith: function (x) { log.replaced = x.name; } };
    var c = vm.createContext({
      console: { warn: function () {}, log: function () {} }, Object: Object, Promise: Promise, Math: Math,
      document: { getElementById: lel, querySelector: function () { return null; } },
      setTimeout: function (fn, ms) { log.waits.push(ms); fn(); },
      uploadedFiles: { side: { name: 's.mp4' }, front: o.noFront ? null : { name: 'f.mp4' }, back: { name: 'b.mp4' } },
      videoEls: { side: null, front: null, back: null },
      FRAME_STORE_OPTS: {}, LOAD_BAR_PCT: 30,
      eflWithTimeout: function (p) { return p; },
      eflCheckCancel: function () { if (log.cancelAt && log.tries.side >= log.cancelAt) throw { eflCancelled: true }; },
      eflPlaysHevc: function () { return !o.noHevc; },
      FrameStore: {
        prime: function () {},
        probe: function (f) { return Promise.resolve((o.probe || {})[f.name[0]] || { readable: true, codec: 'hevc', fourcc: 'hvc1' }); },
        extract: function (f, vid) {
          var view = { s: 'side', f: 'front', b: 'back' }[f.name[0]];
          var r = (o.results[view] || ['ok'])[log.tries[view]++] || 'ok';
          log.vids.push(view + '@' + vid.name);
          var st = { ok: r === 'ok', videoWidth: r === 'ok' ? 640 : 0, error: r === 'ok' ? null : r, mediaError: null,
            release: function () { log.released++; } };
          return Promise.resolve(st);
        }
      }
    });
    ['eflScanPos', 'eflScanAt', 'loadAllVideos', 'eflFreshCaptureVideo', 'eflClipLoadProblem', 'eflClipLoadRetries', 'EFL_LOAD_RETRY_MS'].forEach(function (n) {
      vm.runInContext(decl(n), c, { filename: 'index.html#' + n });
    });
    try { await c.loadAllVideos(firstVid); log.threw = null; } catch (e) { log.threw = e; }
    log.els = c.videoEls;
    log.at = c.eflScanPos;
    return log;
  }

  var a = await load({ results: {} });
  eq('load: every clip loads first time: one try each', a.tries, { side: 1, front: 1, back: 1 });
  eq('load: no waits', a.waits, []);
  eq('load: done loading, the scan is next', a.at, { stage: 'scan', clip: 'none' });
  eq('load: the try count kept', [a.els.side.load.tries, a.els.back.load.tries], [1, 1]);
  eq('load: what the probe read is kept', a.els.side.load, { readable: true, codec: 'hevc', fourcc: 'hvc1', tries: 1 });

  var b = await load({ results: { side: ['no-metadata', 'ok'] } });
  eq('load: side fails once, then loads: two tries', b.tries.side, 2);
  ok('load: side fails once: it is loaded', b.els.side.ok && b.els.side.load.tries === 2, b.els.side);
  eq('load: side fails once: one 1.5 s wait', b.waits, [1500]);
  eq('load: side fails once: the failed store is released', b.released, 1);
  ok('load: side fails once: the step says it is trying again', b.steps.indexOf('Side video didn\u2019t load \u2014 trying again (2 of 3)...') >= 0, b.steps);
  eq('load: side fails once: the same <video> throughout', b.vids, ['side@capture-1', 'side@capture-1', 'front@capture-1', 'back@capture-1']);

  var d = await load({ results: { side: ['unsupported', 'unsupported', 'unsupported', 'ok'] } });
  eq('load: side never loads: three tries, no more', d.tries.side, 3);
  eq('load: side never loads: waits 1.5 s then 4 s', d.waits, [1500, 4000]);
  ok('load: side never loads: kept as failed with its tries', !d.els.side.ok && d.els.side.load.tries === 3, d.els.side);
  eq('load: side never loads: the last try and the clips after it get a new <video>', d.vids, ['side@capture-1', 'side@capture-1', 'side@capture-2', 'front@capture-2', 'back@capture-2']);
  eq('load: side never loads: the old <video> replaced', d.replaced, 'capture-2');
  eq('load: side never loads: the others still load', [d.els.front.ok, d.els.back.ok], [true, true]);

  var h = await load({ results: { back: ['unsupported', 'ok'] }, noHevc: true });
  eq('load: HEVC on a browser without HEVC: no second try', h.tries.back, 1);
  eq('load: HEVC on a browser without HEVC: no wait', h.waits, []);

  var h264 = await load({ results: { back: ['unsupported', 'ok'] }, noHevc: true, probe: { b: { readable: true, codec: 'h264', fourcc: 'avc1' } } });
  eq('load: H.264 on a browser without HEVC: tried again', h264.tries.back, 2);

  var u = await load({ results: { side: ['unsupported', 'ok'] }, probe: { s: { readable: false, codec: null, fourcc: null } } });
  eq('load: a file that can\u2019t be read: no second try', u.tries.side, 1);

  var unk = await load({ results: { side: ['no-frames', 'ok'] }, probe: { s: { readable: null, codec: null, fourcc: null } } });
  eq('load: probe timed out: tried again', unk.tries.side, 2);

  var nf = await load({ results: { side: ['no-metadata', 'ok'] }, noFront: true });
  eq('load: no front clip: front never extracted', nf.tries.front, 0);
  eq('load: no front clip: front stays null', nf.els.front, null);

  var x = await load({ results: { side: ['no-metadata', 'ok'] }, cancelAt: 1 });
  eq('load: stopped on the side clip, and says so', x.at, { stage: 'load', clip: 'side' });
  ok('load: cancel during the wait stops the load', x.threw && x.threw.eflCancelled && x.tries.side === 1 && x.tries.back === 0, x);

  // the frame inspector's notice for a failed clip uses the same words, as one sentence
  var tc = vm.createContext({});
  vm.runInContext(decl('eflClipLoadText'), tc);
  eq('inspector: busy', tc.eflClipLoadText('busy', 'The back video', false, 3, '.'),
    'The back video didn’t load this time (tried 3 times). The clip is fine — this browser plays its format — but the device’s video decoder was busy or short on memory. Close other apps and tabs, then start a new analysis.');
  eq('inspector: HEVC', tc.eflClipLoadText('hevc', 'The side video', false, 1, '.'),
    'The side video is HEVC / H.265, which this browser can’t play. Re-export as H.264 .mp4 or open this page in another browser.');
  eq('warning: two unknown, plural', tc.eflClipLoadText('unknown', 'Side & Back videos', true, 1, '!'),
    'Side & Back videos couldn’t be loaded by this browser. If they have loaded before, close other apps and tabs and start a new analysis; otherwise re-export as H.264 .mp4!');
}

// A scan that fails: the page's real start, re-scan, cancel and failure code, with a made-up
// loadAllVideos and autoScanAll. o.load / o.scan: what they do, given the context.
function failingPage(o) {
  var log = { sent: [], errors: [], toasts: [], shown: 0 }, fels = {}, defs = [{ key: 'l_foot' }, { key: 'mid' }, { key: 'mid_back_l' }];
  function fel(id) {
    if (!fels[id]) fels[id] = { id: id, textContent: '', innerHTML: '', className: '', hidden: id === 'scan-stopped', style: {}, _c: {},
      focus: function () { log.focus = id; }, scrollIntoView: function () { log.inView = id; },
      classList: { add: function (c) { fels[id]._c[c] = 1; }, remove: function (c) { delete fels[id]._c[c]; }, toggle: function () {} } };
    return fels[id];
  }
  var noop = function () {}, stores = function () { return { ok: true, release: function () { log.released = (log.released || 0) + 1; } }; };
  var c = vm.createContext({
    console: { error: noop, warn: noop, log: noop }, Promise: Promise,
    document: { getElementById: fel, querySelector: function () { return null; }, body: fel('body') },
    esLabs: { track: function (n, d) { log.sent.push(d ? [n, d] : [n]); }, trackError: function (e) { log.errors.push(e); }, toast: function (m) { log.toasts.push(m); } },
    FrameStore: { prime: noop }, IS_MOBILE_RUNNER: !!o.phone, confirm: function () { return true; }, PHASE_DEFS: defs, tourState: { active: false },
    uploadedFiles: { side: { name: 'Made Up-Runner side.mov' }, front: o.front === undefined ? null : { name: 'Made Up-Runner front.mov' }, back: { name: 'Made Up-Runner back.mov' } },
    videoEls: { side: null, front: null, back: null }, phases: {}, lastIssues: null, eflNoFront: false, scanInProgress: false,
    tf: { engine: function () { return { endScope: function () { log.scopes = (log.scopes || 0) + 1; } }; } },
    eflAnalysisChanged: noop, eflResetClipSwap: noop, eflEnsureModel: noop, clearScanWarnings: noop, closeExpand: noop, checkAllUploaded: noop,
    eflActivePhaseDefs: function () { return defs; }, pushScanWarning: function (m) { log.warning = m; }, showScanWarningsSummary: function () { log.shown++; }, eflSyncWalkthroughLine: noop,
    loadAllVideos: async function () { c.videoEls.side = stores(); c.videoEls.back = stores(); if (o.load) await o.load(c); c.eflScanAt('scan'); },
    autoScanAll: async function () { if (o.scan) await o.scan(c, fel); c.scanInProgress = false; }
  });
  c.window = c;
  ['eflScanPos', 'eflScanAt', 'eflClipFailures', 'eflClipFailed', 'eflCountScanFailure', 'eflCountClipFailures', 'eflScanStopped', 'scanCancelRequested', 'eflTfScopeOpen',
    'EFL_SCAN_CANCELLED', 'eflResetCancel', 'eflScanCancelled', 'eflEndScan', 'eflBackToUpload', 'startAllVideos', 'rescan'].forEach(function (n) {
    vm.runInContext(decl(n), c, { filename: 'index.html#' + n });
  });
  return { c: c, log: log, el: fel, start: async function () { c.startAllVideos(); await new Promise(function (r) { setImmediate(r); }); } };
}
async function scanFailureChecks() {
  var boom = new TypeError('Made Up-Runner side.mov broke');
  function counts(p) { return p.log.sent.filter(function (s) { return s[0] === 'scan-failed'; }).map(function (s) { return [s[1].clip, s[1].stage, s[1].device].join('/'); }); }
  function screens(p) { return ['screen-upload', 'screen-scanning', 'screen-phases'].map(function (id) { return p.el(id).style.display; }); }

  // while a clip loads
  var a = failingPage({ load: function (c) { if (a.fixed) return; c.eflScanAt('load', 'back'); c.eflTfScopeOpen = true; throw boom; } });
  await a.start();
  eq('scan stopped: back on the upload screen', screens(a), ['flex', 'none', 'none']);
  eq('scan stopped: the message shows and is scrolled to, with Try again in focus', [a.el('scan-stopped').hidden, a.log.inView, a.log.focus], [false, 'scan-stopped', 'btn-scan-retry']);
  eq('scan stopped: the page is free again', [a.c.scanInProgress, a.c.eflTfScopeOpen, a.log.scopes], [false, false, 1]);
  eq('scan stopped: the clips are still selected, their frames dropped', [!!a.c.uploadedFiles.side, !!a.c.uploadedFiles.back, a.c.videoEls.side, a.log.released], [true, true, null, 2]);
  eq('scan stopped: counted once, with the clip and stage', counts(a), ['back/stopped-load/desktop']);
  ok('scan stopped: not counted as finished', a.log.sent.length === 1);
  ok('scan stopped: the error itself goes only to trackError', a.log.errors.length === 1 && a.log.errors[0] === boom);
  ok('scan stopped: no file name or message in a count', !/Made Up|Runner|broke/.test(JSON.stringify(a.log.sent)), a.log.sent);
  eq('scan stopped: not called a cancel', a.log.toasts, []);
  a.fixed = true;
  await a.start();
  eq('scan stopped, tried again: the message goes', a.el('scan-stopped').hidden, true);
  eq('scan stopped, tried again: it can finish', a.log.sent.slice(1), [['scan-finished']]);

  // while scanning, on a phone
  var s = failingPage({ phone: true, scan: function (c) { c.eflScanAt('scan', 'side'); throw boom; } });
  await s.start();
  eq('scan stopped while scanning: counted as a phone\u2019s', counts(s), ['side/stopped-scan/phone']);
  eq('scan stopped while scanning: the message shows', [screens(s)[0], s.el('scan-stopped').hidden], ['flex', false]);

  // once the review screen is up: it stays, and the card it stopped on is freed
  var k = failingPage({ scan: function (c, el) {
    el('screen-scanning').style.display = 'none'; el('screen-phases').style.display = 'block';
    c.phases = { l_foot: {}, mid: {} };
    el('badge-l_foot').textContent = 'strong'; el('badge-l_foot').className = 'pc-badge strong';
    el('badge-mid').textContent = 'analyzing'; el('loading-mid').classList.add('show'); el('badge-mid_back_l').textContent = 'pending';
    c.eflScanAt('cards', 'side'); throw boom;
  } });
  await k.start();
  eq('stopped on the cards: the review screen stays', screens(k).slice(1), ['none', 'block']);
  eq('stopped on the cards: the frames found stay', [Object.keys(k.c.phases), !!k.c.videoEls.side], [['l_foot', 'mid'], true]);
  eq('stopped on the cards: only the card it stopped on goes back to pending',
    ['l_foot', 'mid', 'mid_back_l'].map(function (n) { return k.el('badge-' + n).textContent; }), ['strong', 'pending', 'pending']);
  eq('stopped on the cards: its spinner goes', k.el('loading-mid')._c, {});
  ok('stopped on the cards: says how to finish them, in the warnings and a toast', /press Analyze this frame, or start a new analysis\.$/.test(k.log.warning) && k.log.shown === 1 && k.log.toasts.length === 1, k.log);
  ok('stopped on the cards: the button it names exists', />&#8635; Analyze this frame</.test(SRC));
  eq('stopped on the cards: the page is free, no upload message', [k.c.scanInProgress, k.el('scan-stopped').hidden], [false, true]);
  eq('stopped on the cards: counted', counts(k), ['side/stopped-cards/desktop']);

  // a cancel is not a failure
  var x = failingPage({ scan: function (c) { throw c.EFL_SCAN_CANCELLED; } });
  await x.start();
  eq('cancelled: nothing counted, no message, the toast and focus as before', [x.log.sent, x.log.errors, x.el('scan-stopped').hidden, x.log.toasts, x.log.focus],
    [[], [], true, ['Scan cancelled \u2014 your videos are still selected.'], 'btn-analyze-all']);
  eq('cancelled: back on the upload screen', screens(x), ['flex', 'none', 'none']);

  // a scan that finished without some clips: each is counted, after scan-finished
  var f = failingPage({ front: true, load: function (c) { c.videoEls.front = { ok: false }; }, scan: function (c) { c.eflClipFailed('side', 'track', boom); c.eflClipFailed('back', 'model'); } });
  await f.start();
  eq('finished with failed clips: scan-finished first', f.log.sent[0], ['scan-finished']);
  eq('finished with failed clips: one count each', counts(f), ['front/load/desktop', 'side/track/desktop', 'back/model/desktop']);
  eq('finished with failed clips: only our own error is tracked', f.log.errors.length, 1);
  await f.start();
  eq('finished with failed clips: the next scan starts its own list', counts(f).length, 6);
  var none = failingPage({});
  await none.start();
  eq('finished, no front clip chosen: nothing to count', none.log.sent, [['scan-finished']]);

  // a re-scan that stops: as the first scan, where it used to leave the scanning card up
  var r = failingPage({ scan: function (c) { if (r.again) { c.eflScanAt('scan', 'back'); throw boom; } c.eflScanAt('cards', 'back'); } });
  await r.start();
  r.again = true;
  await r.c.rescan();
  eq('re-scan stopped: the message shows', [screens(r)[0], r.el('scan-stopped').hidden, r.c.scanInProgress], ['flex', false, false]);
  eq('re-scan stopped: counted', counts(r), ['back/stopped-scan/desktop']);
  ok('scan stopped: New analysis clears the message', body('resetApp').indexOf("getElementById('scan-stopped').hidden = true") !== -1);
}

// The admin's Correct-frame labels (writePhaseLabelDoc): by the admin, never the athlete
// they are acting as; while acting only the athlete's uid is kept, never their email.
async function labelChecks() {
  var lc = vm.createContext({});
  lc.window = lc;
  ['eflLabelAuthor', 'writePhaseLabelDoc', 'getVideoElForPhase'].forEach(function (n) { vm.runInContext(decl(n), lc); });
  var added = [];
  var admin = { uid: 'admin-made-up', email: 'coach@example.test' };
  lc.esLabs = { realUser: admin,
    db: { collection: function (c) { return { add: async function (d) { added.push([c, d]); return { id: 'l' + added.length }; } }; } } };
  lc.firebase = { firestore: { FieldValue: { serverTimestamp: function () { return 'TS'; } } } };
  lc.SESSION_ID = 's1'; lc.epAutoT = 1.2; lc.PHASE_DEFS = [{ key: 'mid', videoKey: 'side' }];
  lc.videoEls = { side: { videoWidth: 640, videoHeight: 360, duration: 4 } };
  // eflDetectorUsed lives in saved-analyses.js (saved-analyses.test.js checks it); a stand-in here.
  lc.eflDetectorUsed = function () { return 'v2'; };
  var frame = { t: 1.24, kps: [{ x: 1, y: 2, score: 0.9, name: 'nose' }], metrics: null };

  lc.currentUser = admin;
  await lc.writePhaseLabelDoc('mid', frame, true);
  var d = added[0] && added[0][1];
  eq('label: written to phase_labels', added[0] && added[0][0], 'phase_labels');
  eq('label: by the admin', [d.userUid, d.userEmail], ['admin-made-up', 'coach@example.test']);
  ok('label: not acting: no actingAsUid', !('actingAsUid' in d), d);
  eq('label: records the detector the scan used (eflDetectorUsed)', d.detector, 'v2');

  lc.currentUser = { uid: 'athlete-made-up', email: 'runner@example.test', displayName: 'Made Up', isActingAs: true, realUid: admin.uid };
  await lc.writePhaseLabelDoc('mid', frame, false);
  d = added[1] && added[1][1];
  eq('label: acting: still by the admin', [d.userUid, d.userEmail], ['admin-made-up', 'coach@example.test']);
  eq('label: acting: the athlete only as actingAsUid', d.actingAsUid, 'athlete-made-up');
  ok('label: acting: the athlete\u2019s email and name are stored nowhere',
    JSON.stringify(d).indexOf('runner@example.test') === -1 && JSON.stringify(d).indexOf('Made Up') === -1, d);
  eq('label: acting: the rest of the label as before', [d.sessionId, d.phase, d.videoView, d.videoW, d.t, d.isCorrect, d.createdAt],
    ['s1', 'mid', 'side', 640, 1.24, false, 'TS']);

  lc.esLabs.realUser = null; lc.currentUser = null;
  await lc.writePhaseLabelDoc('mid', frame, true);
  d = added[2] && added[2][1];
  eq('label: nobody signed in: no author', [d.userUid, d.userEmail, 'actingAsUid' in d], [null, null, false]);
  ok('label: the writer takes its author only from eflLabelAuthor', decl('writePhaseLabelDoc').indexOf('currentUser') === -1);
}

hintChecks();
refreshChecks();
swapChecks();
legSwapChecks();
majorityChecks();
copyChecks();
navChecks();
modelLoadChecks();
cacheChecks();
pdfChecks().then(noPoseChecks).then(loadChecks).then(scanFailureChecks).then(labelChecks).then(function () {
  console.log('page-flows: ' + (checks - failures) + ' of ' + checks + ' checks passed');
  if (failures) process.exit(1);
}, function (e) { console.log('page-flows: crashed: ' + (e && e.stack || e)); process.exit(1); });
