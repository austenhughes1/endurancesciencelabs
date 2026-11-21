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
  run('expandKey = "l_foot"; epAnalyzing = false;');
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
  ctx.phases.l_foot.noPose = true; log.length = 0;
  ctx.swapLegs();
  eq('swap: nothing to swap on a card with no pose', log, []);

  // the page applies the clip flag to every later pose and clears it on a new scan
  ['analyzeCard', 'eflReanalyzeOnce', 'analyzePoseAtT'].forEach(function (f) {
    ok('swap: ' + f + ' relabels poses from a swapped clip', /eflClipPose\(vKey,/.test(body(f)));
  });
  ['startAllVideos', 'rescan', 'resetApp', 'eflScanCancelled'].forEach(function (f) {
    ok('swap: ' + f + ' clears it', body(f).indexOf('eflResetClipSwap()') !== -1);
  });
  ok('swap: the inspector shows the clip\'s state', body('openExpand').indexOf('eflSyncSwapBtn(key)') !== -1);
  ok('swap: the button explains what it does', /id="ep-swap-btn"[^>]*title="Left and right on the wrong legs\? Swap them on every frame of this clip/.test(SRC));
  delete ctx.esLabs;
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
  delete ctx.eflSavedFrameImages;
}

// ── 6. what the page tells athletes (F13 privacy, F14 Analyze, wave A wording) ──
function copyChecks() {
  var text = SRC.replace(/\s+/g, ' ');
  [/nothing is uploaded/i, /stored anywhere/i, /no data uploaded/i, /100% private/i, /randomness/i, /second (or third )?pass/i,
    /fixed number of samples/i, /Analyze<\/strong> again/, /re-analy[sz]e if not/i, /Side view required for angle analysis/,
    /Contralateral pelvis drop/].forEach(function (re) {
    ok('copy: no "' + re.source + '"', !re.test(text), (text.match(re) || [])[0]);
  });
  ['your videos stay on your device',
    'Saving a session stores its results (measurements and findings, no video) under your account.',
    'The PDF report sends the phase frames to our server to build it; they are not kept.',
    'Only the PDF report sends the phase frames to our server, and they are not kept',
    'Analyzing the same frame again gives the same result.',
    'the same frame always gives the same pose',
    'and the scan then poses every frame, so longer clips take longer to scan.',
    'Measured against level, with the camera\\u2019s tilt taken out.',
    'so its side-view angles are left out of the report.',
    'or to a default range where there is not enough elite data yet'].forEach(function (s) {
    ok('copy: says "' + s + '"', text.indexOf(s) !== -1);
  });
  ok('copy: never suggests slow motion', !/slow[- ]?mo(tion)?\b/i.test(text.replace(/<!--[\s\S]*?-->/g, '')));
}

// ── 7. cache busting: browsers fetch this round's modules, not a cached copy ──
function cacheChecks() {
  ['esformlab.css', 'frame-store.js', 'report-render.js', 'saved-analyses.js', 'auth-paywall.js', 'gait-data.js', 'gait-engine.js'].forEach(function (f) {
    var m = new RegExp('(?:src|href)="' + f.replace('.', '\\.') + '\\?v=(\\d+)"').exec(SRC);
    ok('cache: ' + f + ' is versioned 20261121 or later', !!m && +m[1] >= 20261121, m && m[1]);
  });
}

hintChecks();
refreshChecks();
swapChecks();
majorityChecks();
copyChecks();
cacheChecks();
pdfChecks().then(function () {
  console.log('page-flows: ' + (checks - failures) + ' of ' + checks + ' checks passed');
  if (failures) process.exit(1);
}, function (e) { console.log('page-flows: crashed: ' + (e && e.stack || e)); process.exit(1); });
