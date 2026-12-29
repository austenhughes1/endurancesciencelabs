// ════════════════════════════════════════════════════════════════
// esformlab/v2/scan-v2.test.js
//
// Checks of scan-v2.js's pure helpers (EslScanV2._core), its all-or-nothing
// page hook-up (in a node vm), its autoScanAll with and without a front clip
// (in a node vm with the real gait-data.js and a fake page: also the side clip's
// wrong-view warning, and the hints the page's metrics get from hintsFor, at the
// scan's own card analysis and at inspector times), the camera roll through the
// page's real eflClipRoll and the arm relabel through its real
// computeFrontBackMetrics (gait-engine.js in a vm; these fail, never skip, if it
// cannot load), the ?detector=v1 switch (the admin's only: a scan runs the page's own
// v1 autoScanAll, under a banner, and EslScanV2.detectorUsed() says which ran), Scan
// details' speed and memory numbers (their words, the copy button, and that nothing sends
// them), and build-page.js's guards. Run with plain node:
//
//   node esformlab/v2/scan-v2.test.js
//
// No browser: scan-v2.js returns only its helpers when there is no document.
// Every input here is made up. The last section runs the made-up frames through
// gait-events.js to check that the hand-off between the two modules lines up.
// ════════════════════════════════════════════════════════════════
'use strict';
var path = require('path');

var Scan = require(path.join(__dirname, 'scan-v2.js'));
var C = Scan._core;

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}

var NAMES = ['nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear', 'left_shoulder', 'right_shoulder',
  'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_hip', 'right_hip', 'left_knee',
  'right_knee', 'left_ankle', 'right_ankle'];
// a made-up pose: keypoint j at (10 j, 100 + j), score 0.5 + j / 100
function pose(dx) {
  return NAMES.map(function (n, j) { return { x: 10 * j + (dx || 0), y: 100 + j, score: 0.5 + j / 100, name: n }; });
}

// ── Scan details' speed and memory numbers ──
(function () {
  var PHONE = { phone: true, caps: { maxDim: 960, maxFps: 30, maxFrames: 600 } };
  var DESK = { phone: false, caps: { maxDim: 1280, maxFps: 60, maxFrames: 900 } };
  var MB = 1048576;
  function store(over) {
    return Object.assign({ ok: true, duration: 6.2, fps: 60, extractMs: 7140, bytes: 8.1 * MB, load: { tries: 1 },
      frameCount: function () { return 186; } }, over || {});
  }
  function diag(over) {
    return Object.assign({ ms: { pre: 2210, localise: 14040, pose: 25060, total: 41310 }, msPerFrame: 222.1, backend: 'webgl',
      model: 'thunder', trackModel: 'lightning', trackFallback: null }, over || {});
  }
  function words(c) { return C.numberItems(c).map(function (x) { return x.label + ': ' + x.value; }); }
  function warned(c) { return C.numberItems(c).filter(function (x) { return x.warn; }).map(function (x) { return x.label; }); }
  var GL = { numBytes: 24.1 * MB, numBytesInGPU: 130.2 * MB };

  var side = C.clipNumbers('side', store(), diag(), 42020, GL);
  eq('numbers: one clip in words', words(side), ['Length: 6.2 s', 'Frames kept: 186 (30.0 fps)', 'Capture: 7.1 s',
    'Whole scan: 42.0 s', 'Track and pose: 41.3 s', 'Per frame: 222 ms', 'Check + track + pose: 2.2 + 14.0 + 25.1 s',
    'Models: track Lightning, pose Thunder', 'Backend: webgl', 'Stored frames: 8.1 MB', 'TF.js memory: 24.1 MB (130.2 MB on the GPU)']);
  eq('numbers: nothing flagged on webgl', warned(side), []);
  ok('numbers: the stored rate is frames over length, not the source clip\u2019s fps', Math.abs(side.storedFps - 186 / 6.2) < 1e-9);

  // the TF.js backend: anything but webgl is flagged
  ['wasm', 'cpu', 'webgpu'].forEach(function (b) {
    var c = C.clipNumbers('side', store(), diag({ backend: b }), 1, { numBytes: MB });
    eq('numbers: ' + b + ' is flagged', [warned(c), words(c)[8]], [['Backend'], 'Backend: ' + b]);
    eq('numbers: ' + b + ', no GPU figure', words(c)[10], 'TF.js memory: 1.0 MB');
  });
  eq('numbers: no backend is flagged as unknown', words(C.clipNumbers('side', store(), diag({ backend: null }), 1, GL))[8], 'Backend: unknown');

  var fell = C.clipNumbers('side', store(), diag({ trackModel: 'thunder', trackFallback: 'did not load within 90 s' }), 1, GL);
  eq('numbers: tracking that fell back to Thunder says so, flagged', [words(fell)[7], warned(fell)], ['Models: track Thunder (fell back), pose Thunder', ['Models']]);

  // numbers that are missing read "?", never 0 or NaN
  var bare = C.clipNumbers('back', store({ duration: NaN, extractMs: undefined, bytes: undefined, load: undefined }), diag({ msPerFrame: NaN, ms: { total: 9000 } }), NaN, null);
  eq('numbers: missing ones read ?', words(bare), ['Length: ?', 'Frames kept: 186', 'Capture: ?', 'Whole scan: ?',
    'Track and pose: 9.0 s', 'Per frame: ?', 'Check + track + pose: ? + ? + ? s', 'Models: track Lightning, pose Thunder', 'Backend: webgl', 'Stored frames: ?', 'TF.js memory: ?']);
  eq('numbers: a zero stays a zero', words(C.clipNumbers('side', store({ bytes: 0 }), diag(), 0, { numBytes: 0, numBytesInGPU: 0 })).slice(9),
    ['Stored frames: 0.0 MB', 'TF.js memory: 0.0 MB (0.0 MB on the GPU)']);

  eq('numbers: a clip loaded on its third try says the time is that try\u2019s', words(C.clipNumbers('side', store({ load: { tries: 3 } }), diag(), 1, GL))[2], 'Capture: 7.1 s (try 3 only)');
  var unfinished = C.clipNumbers('side', store(), null, 90400, GL);
  eq('numbers: tracking that failed keeps the rest', words(unfinished), ['Length: 6.2 s', 'Frames kept: 186 (30.0 fps)', 'Capture: 7.1 s',
    'Whole scan: 90.4 s', 'Track and pose: did not finish', 'Stored frames: 8.1 MB', 'TF.js memory: 24.1 MB (130.2 MB on the GPU)']);
  eq('numbers: ... and is flagged', warned(unfinished), ['Track and pose']);
  [null, { ok: false, duration: NaN, frameCount: function () { return 0; } }].forEach(function (st, k) {
    eq('numbers: a clip that loaded nothing (' + k + ')', C.numberItems(C.clipNumbers('front', st, null, 3, null)), [{ label: 'Frames', value: 'none loaded', warn: true }]);
  });

  // the copied text
  var back = C.clipNumbers('back', store({ duration: 5 }), diag(), 39000, GL);
  var text = C.numbersText(PHONE, [side, back]), lines = text.split('\n');
  eq('copied text: the device and its caps first', lines.slice(0, 5), ['esFormLab scan numbers', 'Device: phone', 'Caps: up to 960 px, 30 fps, 600 frames a clip', '', 'Side clip']);
  eq('copied text: every number of every clip', lines.filter(Boolean).length, 3 + 2 * (1 + 11) + 1);
  ok('copied text: the back clip after the side clip', lines.indexOf('Back clip') > lines.indexOf('Side clip') && lines.indexOf('Front clip') < 0);
  ok('copied text: says it is not the total memory', /not its total memory\.$/.test(text), text);
  ok('copied text: plain, no markup', !/[<>]|&\w+;|undefined|NaN|null/.test(text), text);
  ok('copied text: desktop and its caps', C.numbersText(DESK, [side]).indexOf('Device: desktop\nCaps: up to 1280 px, 60 fps, 900 frames a clip\n') > 0);

  // the block in Scan details
  var html = C.numbersHtml(PHONE, [side, fell]);
  ok('block: the same words as the copied text', C.numberItems(side).every(function (x) { return html.indexOf(x.label + ': <strong>' + x.value + '</strong>') > 0; }), html);
  ok('block: a warning uses the page\u2019s warn item', html.indexOf('<span class="ss-item warn">Models: <strong>track Thunder (fell back), pose Thunder</strong></span>') > 0, html);
  ok('block: says it is not the total memory', html.indexOf('not its total memory.') > 0);
  eq('block: one copy button', html.split('id="btn-copy-numbers"').length - 1, 1);
  eq('block: tags balance', [html.split('<div').length, html.split('<span').length, html.split('<strong').length],
    [html.split('</div>').length, html.split('</span>').length, html.split('</strong>').length]);
  eq('block: nothing with no clips', C.numbersHtml(PHONE, []), '');
  var bad = '<img src=x onerror="a(\'b\')">&';
  var esc = C.numbersHtml({ phone: true, caps: { maxDim: bad, maxFps: bad, maxFrames: bad } },
    [C.clipNumbers(bad, store(), diag({ backend: bad, model: bad, trackModel: bad }), 1, GL)]);
  ok('block: every value is escaped', esc.indexOf('<img') < 0 && esc.indexOf('&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;') > 0, esc);
})();

// ── toDetectFrames ──
(function () {
  var frames = [
    { i: 0, t: 0, dup: false, kps: pose(), roi: [1, 2, 3] },
    { i: 1, t: 1 / 30, dup: true, kps: null, roi: null },
    { i: 2, t: 2 / 30, kps: pose(5) }
  ];
  var d = C.toDetectFrames(frames);
  eq('detect frames: count', d.length, 3);
  eq('detect frames: i is the position', d.map(function (f) { return f.i; }), [0, 1, 2]);
  eq('detect frames: kps as [x, y, score]', d[0].kps[15], [150, 115, 0.65]);
  eq('detect frames: 17 points', d[2].kps.length, 17);
  eq('detect frames: no pose stays null', d[1].kps, null);
  eq('detect frames: dup flag', d.map(function (f) { return f.dup; }), [false, true, false]);
  eq('detect frames: times kept', d[2].t, 2 / 30);
  eq('detect frames: roi kept', d[0].roi, [1, 2, 3]);
})();

// ── legSwapAt ──
eq('legSwap: null', C.legSwapAt(null, 3), false);
eq('legSwap: clip boolean true', C.legSwapAt(true, 3), true);
eq('legSwap: clip boolean false', C.legSwapAt(false, 0), false);
eq('legSwap: array in range', C.legSwapAt([false, true, false], 1), true);
eq('legSwap: array other index', C.legSwapAt([false, true, false], 2), false);
eq('legSwap: past the end takes the nearest', C.legSwapAt([false, false, true], 7), true);
eq('legSwap: negative takes the first', C.legSwapAt([true, false], -1), true);
eq('legSwap: hole takes a neighbour', C.legSwapAt([true, undefined, undefined, undefined, false], 1), true);
eq('legSwap: empty array', C.legSwapAt([], 0), false);

// ── relabelLegs ──
(function () {
  var k = pose();
  var same = C.relabelLegs(k, false);
  ok('relabel off: a copy', same !== k && same[11] !== k[11]);
  eq('relabel off: same values', same, k);
  var sw = C.relabelLegs(k, true);
  [[11, 12], [13, 14], [15, 16]].forEach(function (p) {
    eq('relabel: ' + NAMES[p[0]] + ' takes the other leg', [sw[p[0]].x, sw[p[0]].y, sw[p[0]].score], [k[p[1]].x, k[p[1]].y, k[p[1]].score]);
    eq('relabel: ' + NAMES[p[1]] + ' takes the other leg', [sw[p[1]].x, sw[p[1]].y, sw[p[1]].score], [k[p[0]].x, k[p[0]].y, k[p[0]].score]);
    eq('relabel: names stay with the index ' + p[0], [sw[p[0]].name, sw[p[1]].name], [NAMES[p[0]], NAMES[p[1]]]);
  });
  for (var j = 0; j <= 10; j++) eq('relabel: upper body unchanged ' + NAMES[j], sw[j], k[j]);
  eq('relabel: input untouched', k[11].x, 110);
  eq('relabel twice = original', C.relabelLegs(sw, true), k);
  eq('relabel: null', C.relabelLegs(null, true), null);
})();

// ── scaleKps ──
(function () {
  var s = C.scaleKps(pose(), 0.5, 2);
  eq('scale: x', s[4].x, 20);
  eq('scale: y', s[4].y, 208);
  eq('scale: score kept', s[4].score, 0.54);
  eq('scale: name kept', s[4].name, 'right_ear');
})();

// ── mapPicks: frame index -> time ──
(function () {
  var frames = [];
  for (var i = 0; i < 40; i++) frames.push({ i: i, t: 0.1 + i / 30, kps: pose() });
  var m = C.mapPicks('side', { l_foot: 3, r_foot: 18, l_toe: 9, r_toe: 25, mid: 6 }, frames);
  eq('picks side: keys', Object.keys(m).sort(), ['l_foot', 'l_toe', 'mid', 'r_foot', 'r_toe']);
  eq('picks side: l_foot index', m.l_foot.i, 3);
  ok('picks side: l_foot time is frame 3 time', Math.abs(m.l_foot.t - (0.1 + 3 / 30)) < 1e-12);
  ok('picks side: r_toe time', Math.abs(m.r_toe.t - (0.1 + 25 / 30)) < 1e-12);
  var f = C.mapPicks('front', { l: 4, r: 12 }, frames);
  eq('picks front: page keys', Object.keys(f).sort(), ['mid_front_l', 'mid_front_r']);
  eq('picks front: l index', f.mid_front_l.i, 4);
  var b = C.mapPicks('back', { l: 30, r: null }, frames);
  eq('picks back: l', b.mid_back_l.i, 30);
  eq('picks back: missing r', b.mid_back_r, null);
  var bad = C.mapPicks('side', { l_foot: -1, r_foot: 40, l_toe: 2.5, r_toe: 'x', mid: undefined }, frames);
  eq('picks: out of range / not an index -> no pick', [bad.l_foot, bad.r_foot, bad.l_toe, bad.r_toe, bad.mid], [null, null, null, null, null]);
  var gap = frames.map(function (f) { return { i: f.i, t: f.t, kps: f.kps }; });
  gap[10].kps = null; gap[20].kps = null; gap[21].kps = null; gap[22].kps = null;
  var g = C.mapPicks('side', { l_foot: 10, r_foot: 21, l_toe: 2, r_toe: 3, mid: 4 }, gap);
  ok('picks: no-pose frame moves to a posed neighbour', (g.l_foot.i === 9 || g.l_foot.i === 11) && g.l_foot.t === gap[g.l_foot.i].t, g.l_foot);
  eq('picks: no posed frame within one interval -> pick stays', g.r_foot.i, 21);
  var none = C.mapPicks('back', null, frames);
  eq('picks: no phases', [none.mid_back_l, none.mid_back_r], [null, null]);
})();

// ── fpsOf ──
(function () {
  var t = []; for (var i = 0; i < 50; i++) t.push(i / 60);
  ok('fps 60', Math.abs(C.fpsOf(t) - 60) < 0.01, C.fpsOf(t));
  var d = []; for (i = 0; i < 50; i++) { d.push(i / 30); d.push(i / 30); }
  ok('fps ignores repeated times', Math.abs(C.fpsOf(d) - 30) < 0.01, C.fpsOf(d));
  eq('fps fallback', C.fpsOf([0], 25), 25);
})();

// ── stepInfo ──
(function () {
  var t = []; for (var i = 0; i < 100; i++) t.push(i / 25);
  var s = C.stepInfo('side', 0.8, 'posing frames', t);
  eq('step: posing text', s.text, 'Side view: posing frame 50 of 100 at 1.96s');
  eq('step: posing frame', s.k, 49);
  eq('step: last frame', C.stepInfo('back', 1, 'posing frames', t).text, 'Back view: posing frame 100 of 100 at 3.96s');
  eq('step: first frame', C.stepInfo('front', 0.6, 'posing frames', t).k, 0);
  var o = C.stepInfo('front', 0.2, 'finding the runner', t);
  eq('step: other stages', o.text, 'Front view: finding the runner…');
  eq('step: other stages have no frame', o.t, null);
})();

// ── viewWarnings ──
(function () {
  var labels = { l_foot: 'L foot strike', r_foot: 'R foot strike', l_toe: 'L toe-off', r_toe: 'R toe-off', mid: 'Mid-stance',
    mid_front_l: 'L mid-stance (front)', mid_front_r: 'R mid-stance (front)', mid_back_l: 'L mid-stance (back)', mid_back_r: 'R mid-stance (back)' };
  var full = [{ leg: 'left', strike: 1, toeOff: 5 }, { leg: 'right', strike: 9, toeOff: 13 }, { leg: 'left', strike: 17, toeOff: 21 }];
  var good = { phases: { l_foot: 1, r_foot: 9, l_toe: 5, r_toe: 13, mid: 3 }, contacts: full,
    diag: { confidence: { l_foot: 0.8, r_foot: 0.7, l_toe: 0.6, r_toe: 0.9, mid: 0.5 } } };
  eq('warn: clean side clip says nothing', C.viewWarnings('side', { ambiguous: false }, good, labels), []);
  var w = C.viewWarnings('side', { ambiguous: true }, good, labels);
  eq('warn: two people', w.length, 1);
  ok('warn: two people text', /Someone else is moving in the side clip/.test(w[0]), w);
  var few = { phases: good.phases, contacts: [{ leg: 'left', strike: 1, toeOff: 5 }, { leg: 'right', strike: 9, toeOff: null }], diag: good.diag };
  w = C.viewWarnings('side', {}, few, labels);
  ok('warn: few strides', w.length === 1 && /only one full step/.test(w[0]), w);
  w = C.viewWarnings('side', {}, { phases: good.phases, contacts: [], diag: good.diag }, labels);
  ok('warn: no stride', w.length === 1 && /no full step/.test(w[0]), w);
  var derived = { phases: good.phases, contacts: full, diag: { confidence: { l_foot: 0.8, r_foot: null, l_toe: 0.6, r_toe: null, mid: 0.5 } } };
  w = C.viewWarnings('side', {}, derived, labels);
  eq('warn: placed picks', w, ['The scan placed the R foot strike, R toe-off frames from the steps around them — check them before you review.']);
  w = C.viewWarnings('front', {}, { phases: { l: 4, r: 12 }, contacts: [], diag: { mids: 2, confidence: { l: 0.4, r: null } } }, labels);
  eq('warn: front few steps + placed pick', w, [
    'The front clip shows only 2 steps the scan could follow — a few seconds of steady running gives it more strides to choose from.',
    'The scan placed the R mid-stance (front) frame from the steps around it — check it before you review.']);
  w = C.viewWarnings('back', {}, { phases: { l: 4, r: 12 }, contacts: [], diag: { mids: 8, confidence: { l: 0.4, r: 0.3 } } }, labels);
  eq('warn: clean back clip', w, []);
  w = C.viewWarnings('back', {}, { phases: { l: null, r: null }, contacts: [], diag: { mids: 8, confidence: { l: null, r: null } } }, labels);
  eq('warn: an unpicked phase is not "placed"', w, []);
  eq('warn: no gait result', C.viewWarnings('back', {}, null, labels), []);

  // a clip that looks like the other view: most of the runner's frames relabelled (gait-events
  // diag.mirrorShare); the made-up shares straddle the one-half line
  var fbMir = function (share) { return { phases: { l: 4, r: 12 }, contacts: [], diag: { mids: 8, confidence: { l: 0.4, r: 0.3 }, mirrorShare: share } }; };
  eq('warn: front clip that looks like a back view', C.viewWarnings('front', {}, fbMir(0.93), labels), [
    'Most of the front clip’s poses look like a back view, so left and right may be on the wrong legs — if it was filmed from behind, put it in the Back view box and re-scan; if not, check left and right on the front cards before you review.']);
  eq('warn: back clip that looks like a front view', C.viewWarnings('back', {}, fbMir(0.51), labels), [
    'Most of the back clip’s poses look like a front view, so left and right may be on the wrong legs — if it was filmed from the front, put it in the Front view box and re-scan; if not, check left and right on the back cards before you review.']);
  eq('warn: half the frames relabelled is not most', C.viewWarnings('front', {}, fbMir(0.5), labels), []);
  eq('warn: a few frames relabelled (MoveNet mirrored them) says nothing', C.viewWarnings('back', {}, fbMir(0.04), labels), []);
  eq('warn: no share (too few frames) says nothing', C.viewWarnings('front', {}, fbMir(null), labels), []);
  eq('warn: a side clip never gets it', C.viewWarnings('side', {}, { phases: good.phases, contacts: full, diag: Object.assign({ mirrorShare: 1 }, good.diag) }, labels), []);

  // another person, or the runner on another pass (gait-events diag.tracks / pickTrk)
  var two = { main: 1, count: { 0: 30, 1: 51 } };
  var allMain = { l_foot: 1, r_foot: 1, l_toe: 1, r_toe: 1, mid: 1 };
  var withTracks = function (pickTrk, extra) {
    return { phases: good.phases, contacts: full, diag: Object.assign({ confidence: good.diag.confidence, tracks: two, pickTrk: pickTrk }, extra || {}) };
  };
  w = C.viewWarnings('side', { ambiguous: false }, withTracks(allMain), labels);
  eq('warn: a second track, every pick on the runner', w, ['The side clip also shows someone else or another pass — check that each side frame shows the right runner.']);
  w = C.viewWarnings('side', { ambiguous: false }, withTracks({ l_foot: 1, r_foot: 0, l_toe: 1, r_toe: 0, mid: 1 }), labels);
  eq('warn: picks on the second track are named', w, ['The side clip also shows someone else or another pass, and the R foot strike, R toe-off frames come from that part — check that they show the right runner.']);
  w = C.viewWarnings('side', { ambiguous: false }, withTracks({ l_foot: 1, r_foot: 1, l_toe: 1, r_toe: 1, mid: 0 }), labels);
  eq('warn: one pick on the second track', w, ['The side clip also shows someone else or another pass, and the Mid-stance frame comes from that part — check that it shows the right runner.']);
  w = C.viewWarnings('side', { ambiguous: true }, withTracks(allMain), labels);
  eq('warn: overlapping person and a second track say it once', w, ['Someone else is moving in the side clip — check that each side frame shows the right runner.']);
  w = C.viewWarnings('side', {}, withTracks(allMain, { tracks: { main: 0, count: { 0: 80 } } }), labels);
  eq('warn: one track, nothing to say', w, []);
  w = C.viewWarnings('back', {}, { phases: { l: 4, r: 40 }, contacts: [], diag: { mids: 8, confidence: { l: 0.4, r: 0.3 }, tracks: two, pickTrk: { l: 1, r: 0 } } }, labels);
  eq('warn: back picks on a second track use the page names', w, ['The back clip also shows someone else or another pass, and the R mid-stance (back) frame comes from that part — check that it shows the right runner.']);

  // a hidden far leg (gait-events diag.legsCoincide)
  w = C.viewWarnings('side', {}, withTracks(allMain, { tracks: null, legsCoincide: { leg: 'right', keys: ['r_foot', 'r_toe'] } }), labels);
  eq('warn: hidden far leg', w, ['The scan could not tell the legs apart in the side clip (the far leg looks hidden), so the R foot strike, R toe-off frames may show the left leg — check them before you review.']);
  w = C.viewWarnings('side', {}, withTracks(allMain, { tracks: null, legsCoincide: { leg: 'left', keys: ['l_toe'] } }), labels);
  eq('warn: hidden far leg, one pick', w, ['The scan could not tell the legs apart in the side clip (the far leg looks hidden), so the L toe-off frame may show the right leg — check it before you review.']);
})();

// ── toDetectFrames keeps the track and cut; relabelling the upper body ──
(function () {
  var d = C.toDetectFrames([{ t: 0, kps: pose(), trk: 1, cut: true }, { t: 1 / 30, kps: pose(), trk: 0 }, { t: 2 / 30, kps: null }]);
  eq('detect frames: track kept', d.map(function (f) { return f.trk; }), [1, 0, null]);
  eq('detect frames: cut kept', d.map(function (f) { return f.cut; }), [true, false, false]);
  var k = pose();
  var arms = C.relabelArms(k, true);
  [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]].forEach(function (p) {
    eq('relabel arms: ' + NAMES[p[0]] + ' takes the other side', [arms[p[0]].x, arms[p[0]].score], [k[p[1]].x, k[p[1]].score]);
    eq('relabel arms: names stay with the index ' + p[0], [arms[p[0]].name, arms[p[1]].name], [NAMES[p[0]], NAMES[p[1]]]);
  });
  for (var j = 11; j <= 16; j++) eq('relabel arms: legs unchanged ' + NAMES[j], arms[j], k[j]);
  eq('relabel arms: nose unchanged', arms[0], k[0]);
  eq('relabel arms off: same values', C.relabelArms(k, false), k);
  eq('relabelPose: legs and arms = both relabels', C.relabelPose(k, true, true), C.relabelArms(C.relabelLegs(k, true), true));
  eq('relabelPose: legs only', C.relabelPose(k, true, false), C.relabelLegs(k, true));
  eq('relabelPose: arms only', C.relabelPose(k, false, true), C.relabelArms(k, true));
  eq('relabelPose: neither = a copy', C.relabelPose(k, false, false), k);
  eq('relabelPose: input untouched', k[5].x, 50);
})();

// ── a whole-body mirror on a front frame, through the page's front/back metrics ──
// A made-up front-view runner standing tall with the wrists beside the hips (no crossing). MoveNet
// mirrors every label. gait-events flags the legs (legSwap) and the upper body (armSwap) of that
// frame; relabelling only the legs puts the hips back but leaves each wrist on the far side of the
// corrected midline, which the page reads as both arms crossing.
(function () {
  var fs = require('fs'), vm = require('vm');
  var ctx = { console: console, document: { getElementById: function () { return null; } } };
  vm.createContext(ctx);
  try {
    ['gait-data.js', 'gait-engine.js'].forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f }); });
  } catch (e) { ok('mirror: gait-data.js and gait-engine.js load in a vm (this check needs them)', false, String(e && e.message || e)); return; }
  ok('mirror: gait-engine.js declares computeFrontBackMetrics (this check needs it)', typeof ctx.computeFrontBackMetrics === 'function');
  if (typeof ctx.computeFrontBackMetrics !== 'function') return;
  // front view: the runner's left side is on the image right
  var P = { 0: [500, 200], 1: [508, 192], 2: [492, 192], 3: [516, 196], 4: [484, 196], 5: [550, 260], 6: [450, 260],
    7: [560, 330], 8: [440, 330], 9: [556, 395], 10: [444, 395], 11: [530, 410], 12: [470, 410], 13: [532, 510], 14: [468, 510], 15: [534, 610], 16: [466, 610] };
  var anat = NAMES.map(function (n, j) { return { x: P[j][0], y: P[j][1], score: 0.8, name: n }; });
  var mirrored = C.relabelPose(anat, true, true);   // MoveNet's whole-body mirror
  var cross = function (k) { var m = ctx.computeFrontBackMetrics(k); return [m.lWristCross, m.rWristCross]; };
  eq('mirror: the anatomical pose has no crossing', cross(anat), [0, 0]);
  var legsOnly = cross(C.relabelPose(mirrored, true, false));
  ok('mirror: relabelling the legs alone reads as both arms crossing (the bug)', legsOnly[0] > 0.3 && legsOnly[1] > 0.3, legsOnly);
  eq('mirror: relabelling legs and upper body reads no crossing', cross(C.relabelPose(mirrored, true, true)), [0, 0]);
})();

// ── rollOf, hintsOf, hintsAt ──
(function () {
  // an upright made-up back-view pose tilted by deg about the hip centre (positive = shoulders toward +x)
  function tilted(deg, trk, extra) {
    var r = deg * Math.PI / 180, k = pose();
    var base = { 5: [-40, -100], 6: [40, -100], 11: [-25, 0], 12: [25, 0] };
    Object.keys(base).forEach(function (j) {
      var x = base[j][0], y = base[j][1];
      k[j].x = 300 + x * Math.cos(r) - y * Math.sin(r); k[j].y = 400 + x * Math.sin(r) + y * Math.cos(r); k[j].score = 0.8;
    });
    return Object.assign({ t: 0, dup: false, trk: trk, kps: k }, extra || {});
  }
  var frames = [];
  for (var i = 0; i < 12; i++) frames.push(tilted(4 + (i % 3) - 1, 0));
  ok('roll: a 4 deg tilt toward +x reads +4', Math.abs(C.rollOf(frames, null) - 4) < 1e-9, C.rollOf(frames, null));
  var neg = [];
  for (i = 0; i < 11; i++) neg.push(tilted(-6, 0));
  ok('roll: -6 deg', Math.abs(C.rollOf(neg, 0) + 6) < 1e-9, C.rollOf(neg, 0));
  eq('roll: fewer than 10 usable frames -> null', C.rollOf(frames.slice(0, 9), null), null);
  var mixed = frames.slice(0, 9).concat([tilted(30, 1), tilted(30, 1), tilted(30, 0, { dup: true })]);
  eq('roll: other tracks and repeated pictures do not count', C.rollOf(mixed, 0), null);
  var weak = frames.map(function (f) { var g = tilted(4, 0); g.kps[11].score = 0.2; return g; });
  eq('roll: frames with an unconfident hip do not count', C.rollOf(weak, 0), null);
  eq('roll: no frames', C.rollOf([], null), null);

  var gait = { diag: { dir: -1, facingAt: [1, 1, -1, -1], tracks: { main: 0, count: { 0: 12 } } } };
  eq('hints: side facing and per-frame facing, no roll', C.hintsOf('side', gait, frames), { facing: -1, facingAt: [1, 1, -1, -1], roll: null });
  eq('hints: side without a result', C.hintsOf('side', null, frames), { facing: null, facingAt: null, roll: null });
  var hb = C.hintsOf('back', gait, frames);
  ok('hints: back has the roll and no facing', hb.facing === null && Math.abs(hb.roll - 4) < 1e-9, hb);
  ok('hints: front/back roll without a gait result', Math.abs(C.hintsOf('front', null, frames).roll - 4) < 1e-9);

  // with the page's eflClipRoll (gait-engine.js): the runner track's keypoints go to it, and a
  // camera that rolls during the clip gives no roll at all
  var fs = require('fs'), vm = require('vm'), ge = { console: console, document: { getElementById: function () { return null; } } };
  vm.createContext(ge);
  try {
    ['gait-data.js', 'gait-engine.js'].forEach(function (f) { vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ge, { filename: f }); });
  } catch (e) { ok('hints: gait-engine.js loads in a vm (eflClipRoll checks need it)', false, String(e && e.message || e)); }
  ok('hints: gait-engine.js declares eflClipRoll', typeof ge.eflClipRoll === 'function');
  if (typeof ge.eflClipRoll === 'function') {
    var clipRoll = ge.eflClipRoll;
    var hc = C.hintsOf('back', gait, frames, clipRoll);
    ok('hints, eflClipRoll: a steady 4 deg tilt reads +4', hc.facing === null && Math.abs(hc.roll - 4) < 1e-9, hc);
    var rolling = [];
    for (i = 0; i < 20; i++) rolling.push(tilted(-15 + 1.5 * i, 0));
    ok('hints, rollOf alone: a camera rolling -15 -> +13.5 deg still gets one clip roll', typeof C.rollOf(rolling, 0) === 'number');
    eq('hints, eflClipRoll: a camera rolling during the clip gives no roll', C.hintsOf('front', gait, rolling, clipRoll), { facing: null, facingAt: null, roll: null });
    var withPasser = frames.concat([tilted(40, 1), tilted(40, 1), tilted(40, 1), tilted(40, 1), tilted(40, 1)]);
    var seen = null;
    C.hintsOf('back', gait, withPasser, function (list) { seen = list.length; return clipRoll(list); });
    eq('hints, eflClipRoll: only the runner track\'s posed frames are passed', seen, frames.length);
    ok('hints, eflClipRoll: another track\'s tilt does not move the roll', Math.abs(C.hintsOf('back', gait, withPasser, clipRoll).roll - 4) < 1e-9);
    eq('hints, eflClipRoll: fewer than 10 poses -> null', C.hintsOf('back', gait, frames.slice(0, 9), clipRoll).roll, null);
    eq('hints, eflClipRoll: a non-number answer -> null', C.hintsOf('back', gait, frames, function () { return NaN; }).roll, null);
    eq('hints, eflClipRoll: side clips still get no roll', C.hintsOf('side', gait, frames, clipRoll).roll, null);
  }
  var hs = C.hintsOf('side', gait, frames);
  eq('hintsAt: the frame\'s own facing', C.hintsAt(hs, 3), { facing: -1, roll: null });
  eq('hintsAt: frame 0', C.hintsAt(hs, 0), { facing: 1, roll: null });
  eq('hintsAt: no frame -> the clip\'s facing', C.hintsAt(hs, -1), { facing: -1, roll: null });
  eq('hintsAt: past the end -> the clip\'s facing', C.hintsAt(hs, 9), { facing: -1, roll: null });
  eq('hintsAt: no hints', C.hintsAt(null, 0), {});
  eq('hintsFor outside the page: nothing known', Scan.hintsFor('side', 1), {});
})();

// ── wrongView: does the side slot's clip look front- or back-facing? ──
(function () {
  var notSide = function (k) { return !k.front; };   // stand-in for the page's isSideView
  function fr(front, trk, dup) { return { kps: { front: front }, trk: trk, dup: !!dup }; }
  var sideClip = [];
  for (var i = 0; i < 20; i++) sideClip.push(fr(i < 6, 0));   // the first 6 poses look frontal (the runner turning in)
  eq('wrongView: a side clip whose first poses look frontal is not flagged', C.wrongView(sideClip, 0, notSide), false);
  var frontClip = [];
  for (i = 0; i < 20; i++) frontClip.push(fr(i % 4 !== 0, 0));
  eq('wrongView: most poses frontal -> flagged', C.wrongView(frontClip, 0, notSide), true);
  var passer = sideClip.concat([fr(true, 1), fr(true, 1), fr(true, 1), fr(true, 1), fr(true, 1), fr(true, 1), fr(true, 1), fr(true, 1), fr(true, 1)]);
  eq('wrongView: another track\'s frontal poses do not count', C.wrongView(passer, 0, notSide), false);
  eq('wrongView: ... unless the runner\'s track is unknown', C.wrongView(passer, null, notSide), true);
  var nine = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  var dups = sideClip.slice(6, 14).concat(nine.map(function () { return fr(true, 0, true); }));
  eq('wrongView: repeated pictures do not count', C.wrongView(dups, 0, notSide), false);
  eq('wrongView: ... (the same pictures, not repeats, would be most)', C.wrongView(sideClip.slice(6, 14).concat(nine.map(function () { return fr(true, 0); })), 0, notSide), true);
  eq('wrongView: exactly half is not most', C.wrongView([fr(true, 0), fr(false, 0)], 0, notSide), false);
  eq('wrongView: no posed frames', C.wrongView([{ kps: null, trk: null }], null, notSide), false);
  eq('wrongView: no frames', C.wrongView(null, null, notSide), false);
})();

// ── hand-off to gait-events.js (made-up running pose) ──
(function () {
  var GE;
  try { GE = require(path.join(__dirname, 'gait-events.js')); } catch (e) { GE = null; }
  ok('hand-off: gait-events.js loads (this check needs it)', !!GE);
  if (!GE) return;
  // a made-up side-view runner at 30 fps facing right: legs swing in antiphase about the hip
  var fps = 30, n = 120, P = 0.7, frames = [];
  for (var i = 0; i < n; i++) {
    var t = i / fps, k = pose();
    var hipX = 300 + 2 * i, hipY = 200;
    k[5].x = hipX + 5; k[5].y = 120; k[6].x = hipX + 5; k[6].y = 120;
    k[11].x = hipX; k[11].y = hipY; k[12].x = hipX; k[12].y = hipY;
    [0, 1].forEach(function (leg) {
      var ph = 2 * Math.PI * (t / P + leg / 2), reach = 40 * Math.sin(ph), lift = Math.max(0, Math.cos(ph)) * 20;
      k[13 + leg].x = hipX + reach * 0.6; k[13 + leg].y = 250 - lift * 0.5;
      k[15 + leg].x = hipX + reach; k[15 + leg].y = 300 - lift;
    });
    k.forEach(function (p) { p.score = 0.8; });
    frames.push({ i: i, t: t, dup: false, kps: k });
  }
  var out = GE.detect({ view: 'side', meta: { fps: fps, times: frames.map(function (f) { return f.t; }), w: 1280, h: 720 },
    frames: C.toDetectFrames(frames), manifest: { view: 'side' } });
  ok('hand-off: detect returns phases', out && out.phases);
  ok('hand-off: legSwap covers every frame', out.diag && Array.isArray(out.diag.legSwap) && out.diag.legSwap.length === n);
  var m = C.mapPicks('side', out.phases, frames);
  C.SIDE_KEYS.forEach(function (key) {
    ok('hand-off: ' + key + ' picked to a frame time', m[key] && m[key].t === frames[m[key].i].t, m[key]);
  });
})();

// ── poseOrSearch: frames the tracker did not follow get the single-frame search ──
// A made-up Pose: tracked frames 0-4 have an ROI and a pose, 5-9 no ROI (runner lost).
function fakePose(trackedFrames) {
  var calls = [];
  return {
    calls: calls,
    tracked: function () { return trackedFrames ? { frames: trackedFrames } : null; },
    poseAt: async function (store, t, opts) {
      var i = store.indexAt(t), search = !!(opts && opts.search);
      calls.push({ i: i, search: search });
      if (search) return pose(100);   // the search finds someone
      var c = trackedFrames;
      if (!c) return pose(200);        // never tracked: poseAt itself searches
      return c[i] && c[i].roi ? c[i].kps : null;
    }
  };
}
function fakeStore(n) {
  return { ok: true, indexAt: function (t) { return Math.max(0, Math.min(n - 1, Math.round(t * 30))); } };
}
async function poseOrSearchChecks() {
  var tracked = [];
  for (var i = 0; i < 10; i++) tracked.push({ i: i, t: i / 30, roi: i < 5 ? [0, 0, 100] : null, kps: i < 5 ? pose(i) : null });
  tracked[3].kps = null;   // tracked frame whose pose fell under the floor
  var store = fakeStore(10);

  var P1 = fakePose(tracked);
  eq('poseOrSearch: a tracked pose is used as is', await C.poseOrSearch(P1, store, 2 / 30), pose(2));
  eq('poseOrSearch: ... without a search', P1.calls, [{ i: 2, search: false }]);

  var P2 = fakePose(tracked);
  eq('poseOrSearch: a frame without an ROI gets the search', await C.poseOrSearch(P2, store, 7 / 30), pose(100));
  eq('poseOrSearch: ... after the tracked answer', P2.calls, [{ i: 7, search: false }, { i: 7, search: true }]);

  var P3 = fakePose(tracked);
  eq('poseOrSearch: a tracked frame with no pose stays no pose', await C.poseOrSearch(P3, store, 3 / 30), null);
  eq('poseOrSearch: ... and is not searched', P3.calls.length, 1);

  var none = tracked.map(function (f) { return { i: f.i, t: f.t, roi: null, kps: null }; });
  var P4 = fakePose(none);
  ok('poseOrSearch: clip with no runner tracked: every frame can still be posed',
    (await C.poseOrSearch(P4, store, 0)) && (await C.poseOrSearch(P4, store, 9 / 30)));

  var P5 = fakePose(null);
  eq('poseOrSearch: an untracked clip is posed by poseAt alone', await C.poseOrSearch(P5, store, 1 / 30), pose(200));
  eq('poseOrSearch: ... one call', P5.calls.length, 1);
}

// ── waitFor ──
async function waitForChecks() {
  eq('waitFor: resolves with the value', await C.waitFor(Promise.resolve(7), function () {}, 5), 7);
  eq('waitFor: a failed load resolves with undefined', await C.waitFor(Promise.reject(new Error('x')), null, 5), undefined);
  var cancel = { eflCancelled: true }, n = 0, got = null;
  try { await C.waitFor(new Promise(function () {}), function () { if (++n >= 2) throw cancel; }, 5); } catch (e) { got = e; }
  ok('waitFor: a cancel while waiting rejects with the cancel', got === cancel);
}

// ── trackPacing and missingTargets ──
eq('trackPacing: phones pause as v1 did', C.trackPacing(true), { yieldEvery: 10, pauseMs: 60 });
eq('trackPacing: desktop uses trackClip defaults', C.trackPacing(false), {});
(function () {
  var all = {};
  C.TARGETS.forEach(function (n) { all[n] = 'function'; });
  eq('missingTargets: none missing', C.missingTargets(all), []);
  all.analyzePoseAtT = 'undefined';
  eq('missingTargets: a renamed function is reported', C.missingTargets(all), ['analyzePoseAtT']);
})();

// ── wantsV1 and scanDetectorFor: the ?detector=v1 switch is the admin's only ──
eq('wantsV1: ?detector=v1', C.wantsV1('?detector=v1'), true);
eq('wantsV1: among other parameters', C.wantsV1('?paid=1&detector=v1&x=2'), true);
eq('wantsV1: ?detector=v12 is not it', C.wantsV1('?detector=v12'), false);
eq('wantsV1: ?xdetector=v1 is not it', C.wantsV1('?xdetector=v1'), false);
eq('wantsV1: no query', C.wantsV1(''), false);
eq('scanDetectorFor: the admin with ?detector=v1: v1', C.scanDetectorFor('?detector=v1', true), 'v1');
eq('scanDetectorFor: anyone else with ?detector=v1: v2', C.scanDetectorFor('?detector=v1', false), 'v2');
eq('scanDetectorFor: not sure who is signed in: v2', C.scanDetectorFor('?detector=v1', undefined), 'v2');
eq('scanDetectorFor: a truthy non-boolean is not the admin', C.scanDetectorFor('?detector=v1', 'yes'), 'v2');
eq('scanDetectorFor: the admin without the switch: v2', C.scanDetectorFor('?code=ABC', true), 'v2');

// ── browser part: all of the page's functions are replaced, or none ──
function runBrowserPart(omit, search) {
  var vm = require('vm'), fs = require('fs');
  var orig = {};
  var ctx = { console: { error: function () {}, warn: function () {}, log: function () {} }, document: { title: 'esFormLab v2' },
    location: { search: search || '' },
    detector: null, Promise: Promise, setTimeout: setTimeout, clearInterval: clearInterval, setInterval: setInterval };
  ['autoScanAll', 'analyzeCard', 'epReanalyze', 'analyzePoseAtT', 'normalizeAndRetry', 'initModel'].forEach(function (n) {
    if (n === omit) return;
    orig[n] = ctx[n] = n === 'initModel' ? async function () { ctx.detector = { estimatePoses: function () {} }; } : function () {};
  });
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'scan-v2.js'), 'utf8'), ctx);
  return { ctx: ctx, orig: orig };
}
async function browserPartChecks() {
  var r = runBrowserPart('analyzePoseAtT');
  ok('browser part, a page function missing: nothing replaced', Object.keys(r.orig).every(function (n) { return r.ctx[n] === r.orig[n]; }));
  ok('browser part, a page function missing: the tab title says so', /NOT ACTIVE/.test(r.ctx.document.title));
  eq('browser part, a page function missing: reported', r.ctx.EslScanV2.inactive, ['analyzePoseAtT']);

  var r2 = runBrowserPart(null);
  ok('browser part, all present: every function replaced', Object.keys(r2.orig).every(function (n) { return r2.ctx[n] !== r2.orig[n]; }));
  ok('browser part, all present: reports itself active', r2.ctx.EslScanV2.active === true);
  var r3 = runBrowserPart(null, '?paid=1&detector=v1');
  ok('browser part, ?detector=v1: every function still replaced (each scan decides)', Object.keys(r3.orig).every(function (n) { return r3.ctx[n] !== r3.orig[n]; }));
  ok('browser part, ?detector=v1: reports itself active', r3.ctx.EslScanV2.active === true);
  eq('browser part, ?detector=v1: v2 until a scan says otherwise', r3.ctx.EslScanV2.detectorUsed(), 'v2');
  eq('browser part, a page function missing: no hints for the metrics', r.ctx.EslScanV2.hintsFor('back'), {});
  eq('browser part, a page function missing: the page\u2019s v1 detection is what ran', r.ctx.EslScanV2.detectorUsed(), 'v1');
  var r4 = runBrowserPart(null, '?detector=v12');
  ok('browser part, ?detector=v12 is not the escape hatch', r4.ctx.EslScanV2.active === true);
  await r2.ctx.initModel();
  ok('browser part: initModel installs the detector proxy', r2.ctx.detector && r2.ctx.detector.eslV2Proxy === true);
  eq('browser part: the title is untouched', r2.ctx.document.title, 'esFormLab v2');
}

// ── autoScanAll: no front clip, three clips, a front clip that failed to decode ──
// The real gait-data.js (PHASE_DEFS, eflNoFront and its helpers) and scan-v2.js run in one
// vm context; everything else autoScanAll touches on the page is a fake. Clips, poses and
// picks are made up: 90 frames at 30 fps, every frame posed, no warning-worthy picks.
var SCAN_FPS = 30, SCAN_FRAMES = 90;
function clipStore(view) {
  var times = [];
  for (var i = 0; i < SCAN_FRAMES; i++) times.push(i / SCAN_FPS);
  return { view: view, ok: true, times: times, videoWidth: 640, videoHeight: 360, nativeWidth: 1920, nativeHeight: 1080,
    duration: SCAN_FRAMES / SCAN_FPS, fps: SCAN_FPS, coverage: 1,
    frameCount: function () { return this.times.length; },
    indexAt: function (t) { return Math.max(0, Math.min(this.times.length - 1, Math.round(t * SCAN_FPS))); } };
}
// what FrameStore gives for a clip that loaded no frames; load: what loadAllVideos learned
// (default: an HEVC clip, read, tried 3 times)
function failedStore(view, load, mediaError) {
  return { view: view, ok: false, times: [], videoWidth: 0, videoHeight: 0, nativeWidth: 0, nativeHeight: 0,
    duration: NaN, fps: null, coverage: 0, frameCount: function () { return 0; }, indexAt: function () { return -1; },
    error: 'unsupported', mediaError: mediaError === undefined ? { code: 4, message: '' } : mediaError,
    load: load || { readable: true, codec: 'hevc', fourcc: 'hvc1', tries: 3 } };
}
// A top-level declaration of esformlab/index.html's inline script, by name (as page-flows.test.js).
var PAGE_SRC = require('fs').readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
var PAGE_LOAD_HELPERS = ['eflClipLoadProblem', 'eflClipLoadWarnings', 'eflClipLoadText', 'eflClipLoadDetail'];
// The page's own frame caps for a phone or a desktop (FRAME_STORE_OPTS).
function pageCaps(mobile) {
  var m = /var FRAME_STORE_OPTS = IS_MOBILE_RUNNER\s*\?\s*(\{[^{}]*\})\s*:\s*(\{[^{}]*\});/.exec(PAGE_SRC);
  if (!m) throw new Error('index.html: FRAME_STORE_OPTS = IS_MOBILE_RUNNER ? {...} : {...}; not found');
  return new Function('return ' + m[mobile ? 1 : 2])();
}
function pageDecl(name) {
  var m = new RegExp('\\n(function ' + name + '\\s*\\()').exec(PAGE_SRC);
  if (!m) throw new Error('index.html: no top-level function ' + name);
  var a = m.index + 1, b = PAGE_SRC.indexOf('\n}', a);
  return PAGE_SRC.slice(a, b + 2);
}
// a page element: records the scan bar's widths and the scan step's texts
function fakeElement(id, log) {
  var classes = [], width = '', text = '';
  var el = { id: id, innerHTML: '', hidden: false, width: 0, height: 0, style: {}, children: [],
    setAttribute: function (k, v) { this['attr:' + k] = String(v); },
    insertBefore: function (c) { this.children.unshift(c); if (log.inserted) log.inserted(c); return c; },
    classList: { add: function (c) { if (classes.indexOf(c) < 0) classes.push(c); }, contains: function (c) { return classes.indexOf(c) >= 0; } },
    getContext: function () { return { drawImage: function () {} }; } };
  Object.defineProperty(el.style, 'width', { enumerable: true, get: function () { return width; },
    set: function (v) { width = v; if (id === 'scan-bar') log.bar.push(parseFloat(v)); } });
  Object.defineProperty(el, 'textContent', { enumerable: true, get: function () { return text; },
    set: function (v) { text = String(v); if (id === 'scan-step') log.steps.push(text); } });
  return el;
}
// opts: front = videoEls.front (a store or null), uploadFront = a front file was chosen,
// mobile = IS_MOBILE_RUNNER, noFrontBefore = eflNoFront left over from an earlier session,
// isSideView = the page's (default: every pose is a side view), clipRoll = the page's
// eflClipRoll (default: none, as when gait-engine.js lacks it), page = a function of the context
// returning page globals to set before scan-v2.js loads. The fake analyzeCard records
// EslScanV2.hintsFor for its phase's clip and time when it is called (log.cardHints).
function runScan(opts) {
  var vm = require('vm'), fs = require('fs');
  var noop = function () {};
  // at: every eflScanAt call (stage:clip); failed: every eflClipFailed call [clip, stage, has an error]
  var log = { at: [], failed: [], bar: [], steps: [], warnings: [], tracked: [], detected: [], stance: [], cards: [], cardHints: {}, v1Scans: 0, real: [] };
  var els = {}, tracks = new Map(), ctx;
  // an element made by createElement is found by id only once it is in the page
  log.inserted = function (c) { if (c.id) els[c.id] = c; };
  var full = [{ leg: 'left', strike: 1, toeOff: 5 }, { leg: 'right', strike: 9, toeOff: 13 }, { leg: 'left', strike: 17, toeOff: 21 }];
  ctx = {
    console: { error: noop, warn: noop, log: noop }, location: { search: opts.search || '' },
    document: { title: 'esFormLab',
      createElement: function (tag) { var e = fakeElement('', log); e.tagName = tag; return e; },
      getElementById: function (id) {
        if (id === 'efl-v1-banner') return els[id] || null;
        // as on the page, a phase-list row exists only once the scan has written the list
        if (/^spl-/.test(id) && (els['scan-phase-list'] ? els['scan-phase-list'].innerHTML : '').indexOf('id="' + id + '"') < 0) return null;
        return els[id] || (els[id] = fakeElement(id, log));
      } },
    setTimeout: function (fn) { fn(); return 0; }, setInterval: setInterval, clearInterval: clearInterval,
    detector: { estimatePoses: async function (input) { log.real.push(input); return []; }, reset: function () { log.real.push('reset'); } },
    scanDetector: null, scanDetectorPromise: null,
    IS_MOBILE_RUNNER: !!opts.mobile, FRAME_STORE_OPTS: pageCaps(opts.mobile), LOAD_BAR_PCT: 30,
    videoEls: { side: clipStore('side'), front: opts.front, back: clipStore('back') },
    uploadedFiles: { side: { name: 'side.mp4' }, front: opts.uploadFront ? { name: 'front.mp4' } : null, back: { name: 'back.mp4' } },
    phases: {}, scanInProgress: true, isViewingSaved: false, epAnalyzing: false, expandKey: null, epCurrentT: 0,
    eflScanAt: function (stage, clip) { log.at.push(stage + ':' + (clip || 'none')); },
    eflClipFailed: function (clip, stage, err) { log.failed.push([clip, stage, !!err]); },
    eflCheckCancel: noop, clearScanWarnings: function () { log.warnings.length = 0; },
    pushScanWarning: function (m) { log.warnings.push(m); },
    showScanWarningsSummary: noop, buildPhaseGroups: noop, buildSummaryTable: noop, eflSyncWalkthroughLine: noop,
    eflTourDone: function () { return true; }, startTour: noop, isSideView: opts.isSideView || function () { return true; },
    getVideoFrame: function (store) { return Promise.resolve(store && store.ok ? {} : null); }, drawMiniSkeleton: noop,
    // the page's: builds only the session's phases, so the front ones stay undefined with no front clip
    initPhases: function (midT) {
      var t = (typeof midT === 'number' && isFinite(midT)) ? midT : 0;
      ctx.eflActivePhaseDefs().forEach(function (def) {
        var copy = ctx.eflPhaseCopy(def);
        ctx.phases[def.key] = { key: def.key, label: def.label, videoKey: def.videoKey, detectsIssue: copy.detectsIssue, t: t, detected: false, kps: null };
      });
    },
    // the page's, with its early return for a phase the session doesn't have
    applyStanceFrame: function (key, frame) {
      log.stance.push(key);
      if (!ctx.phases[key]) return;
      var item = ctx.document.getElementById('spl-' + key), tEl = ctx.document.getElementById('spl-t-' + key);
      if (frame) {
        ctx.phases[key].t = frame.t; ctx.phases[key].kps = frame.kps; ctx.phases[key].detected = true;
        if (item) item.classList.add('found');
        if (tEl) tEl.textContent = frame.t.toFixed(2) + 's';
      } else {
        if (item) item.classList.add('not-found');
        if (tEl) tEl.textContent = 'manual';
      }
    },
    // the page's own (v1) autoScanAll
    autoScanAll: async function () { log.v1Scans++; ctx.scanInProgress = false; },
    analyzeCard: function (key) {
      log.cards.push(key);
      var ph = ctx.phases[key];
      log.cardHints[key] = ctx.EslScanV2 && ph ? ctx.EslScanV2.hintsFor(ph.videoKey, ph.t) : 'no hints';
    },
    epReanalyze: noop, analyzePoseAtT: async function () {}, normalizeAndRetry: function (c) { return c; }, initModel: async function () {},
    EslPoseV2: {
      tracked: function (store) { return tracks.get(store) || null; },
      trackClip: async function (store, o) {
        log.tracked.push(store.view);
        o.onProgress(0, 'finding the runner'); o.onProgress(0.8, 'posing frames'); o.onProgress(1, 'posing frames');
        var res = { frames: store.times.map(function (t, i) { return { i: i, t: t, dup: false, roi: [0, 0, 100], kps: pose(i % 7) }; }), diag: { ambiguous: false } };
        tracks.set(store, res);
        return res;
      },
      poseAt: async function () { return null; }, poseScore: function () { return 0.8; }
    },
    EslGaitEvents: {
      detect: function (input) {
        log.detected.push(input.view);
        if (input.view === 'side') {
          return { phases: { l_foot: 3, r_foot: 18, l_toe: 9, r_toe: 25, mid: 6 }, contacts: full,
            diag: { confidence: { l_foot: 0.8, r_foot: 0.7, l_toe: 0.6, r_toe: 0.9, mid: 0.5 }, legSwap: false,
              dir: 1, facingAt: input.frames.map(function (f, k) { return k < 45 ? 1 : -1; }) } };
        }
        return { phases: { l: 4, r: 12 }, contacts: [], diag: { mids: 8, confidence: { l: 0.5, r: 0.5 }, legSwap: false, armSwap: !!opts.fbArmSwap,
          mirrorShare: opts.fbMirrorShare ? opts.fbMirrorShare[input.view] : 0 } };
      }
    }
  };
  if (opts.clipRoll) ctx.eflClipRoll = opts.clipRoll;
  if (opts.isAdmin) ctx.isAdmin = opts.isAdmin;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gait-data.js'), 'utf8'), ctx);
  // the page's own clip-load helpers, taken out of index.html; the browser plays HEVC unless opts.noHevc
  PAGE_LOAD_HELPERS.forEach(function (n) { vm.runInContext(pageDecl(n), ctx, { filename: 'index.html#' + n }); });
  ctx.eflPlaysHevc = function () { return !opts.noHevc; };
  if (opts.noFrontBefore != null) ctx.eflNoFront = opts.noFrontBefore;
  if (opts.page) Object.assign(ctx, opts.page(ctx));
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'scan-v2.js'), 'utf8'), ctx);
  return { ctx: ctx, log: log, els: els };
}
async function scanned(opts) {
  var w = runScan(opts);
  w.active = w.ctx.EslScanV2.active;
  try { await w.ctx.autoScanAll(); w.threw = null; } catch (e) { w.threw = String(e && e.stack || e); }
  return w;
}
// the bar at the stage boundaries (75, 87, 100), repeats dropped
function barStages(bar) {
  return bar.filter(function (v) { return v === 75 || v === 87 || v === 100; })
    .filter(function (v, i, a) { return i === 0 || a[i - 1] !== v; });
}
function rising(bar) { return bar.every(function (v, i) { return i === 0 || v >= bar[i - 1]; }); }
// an element the scan wrote, or a blank one if it never got that far
function elOf(w, id) { return w.els[id] || fakeElement(id, { bar: [], steps: [] }); }
function rowCount(w) { return elOf(w, 'scan-phase-list').innerHTML.split('class="spl-item"').length - 1; }
function cooldowns(w) { return w.log.steps.filter(function (s) { return /^Pausing briefly/.test(s); }).length; }
var SIDE_AND_BACK = ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid', 'mid_back_l', 'mid_back_r'];
var ALL_NINE = ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid', 'mid_front_l', 'mid_front_r', 'mid_back_l', 'mid_back_r'];

async function scanChecks() {
  // no front clip; eflNoFront still false, as on a rescan that skips startAllVideos
  var a = await scanned({ front: null, uploadFront: false });
  ok('scan, no front: v2 is active', a.active === true);
  ok('scan, no front: resolves', !a.threw, a.threw);
  eq('scan, no front: the session has no front clip', a.ctx.eflNoFront, true);
  eq('scan, no front: only side and back are tracked', a.log.tracked, ['side', 'back']);
  eq('scan, no front: ... and picked', a.log.detected, ['side', 'back']);
  eq('scan, no front: no warnings (none about the front clip)', a.log.warnings, []);
  eq('scan, no front: seven rows in the phase list', rowCount(a), 7);
  ok('scan, no front: no front rows', elOf(a, 'scan-phase-list').innerHTML.indexOf('spl-mid_front_') < 0);
  eq('scan, no front: seven phases built', Object.keys(a.ctx.phases), SIDE_AND_BACK);
  eq('scan, no front: stance frames applied to the back phases only', a.log.stance, ['mid_back_l', 'mid_back_r']);
  ok('scan, no front: back picks shown', elOf(a, 'spl-mid_back_l').classList.contains('found') && elOf(a, 'spl-t-mid_back_r').textContent === '0.40s' &&
    a.ctx.phases.mid_back_r.detected === true);
  eq('scan, no front: the bar goes 75 -> 100', barStages(a.log.bar), [75, 100]);
  ok('scan, no front: the bar only rises', rising(a.log.bar), a.log.bar);
  eq('scan, no front: done text', elOf(a, 'scan-step').textContent, 'Done — side and back videos scanned');
  eq('scan, no front: diag line', elOf(a, 'scan-diag').textContent, 'Side: 1920x1080 30fps 3.0s | Back: 1920x1080 30fps');
  var sb = elOf(a, 'scan-summary-bar').innerHTML;
  ok('scan, no front: no Front in the scan details', sb.indexOf('Front') < 0, sb);
  ok('scan, no front: totals of 7', sb.indexOf('7 of 7 auto-detected') > 0 && sb.indexOf('Auto-detected: <strong>7/7</strong>') > 0, sb);
  ok('scan, no front: nothing flagged', sb.indexOf('check these') < 0 && sb.indexOf('could not be decoded') < 0, sb);
  eq('scan, no front: cards analysed', a.log.cards, SIDE_AND_BACK);
  eq('scan, no front: scan ends', a.ctx.scanInProgress, false);

  // three clips (eflNoFront left over from an earlier session without one)
  var b = await scanned({ front: clipStore('front'), uploadFront: true, noFrontBefore: true });
  ok('scan, three clips: resolves', !b.threw, b.threw);
  eq('scan, three clips: the session has a front clip', b.ctx.eflNoFront, false);
  eq('scan, three clips: every clip tracked', b.log.tracked, ['side', 'front', 'back']);
  eq('scan, three clips: no warnings', b.log.warnings, []);
  eq('scan, three clips: nine rows in the phase list', rowCount(b), 9);
  eq('scan, three clips: nine phases built', Object.keys(b.ctx.phases), ALL_NINE);
  eq('scan, three clips: stance frames applied', b.log.stance, ['mid_front_l', 'mid_front_r', 'mid_back_l', 'mid_back_r']);
  eq('scan, three clips: the bar goes 75 -> 87 -> 100', barStages(b.log.bar), [75, 87, 100]);
  ok('scan, three clips: the bar only rises', rising(b.log.bar), b.log.bar);
  eq('scan, three clips: done text', elOf(b, 'scan-step').textContent, 'Done — all 3 videos scanned');
  eq('scan, three clips: diag line', elOf(b, 'scan-diag').textContent, 'Side: 1920x1080 30fps 3.0s | Front: 1920x1080 30fps | Back: 1920x1080 30fps');
  sb = elOf(b, 'scan-summary-bar').innerHTML;
  ok('scan, three clips: Front in the scan details', sb.indexOf('<span class="ss-item ">Front: <strong>1920x1080</strong></span>') > 0, sb);
  ok('scan, three clips: totals of 9', sb.indexOf('9 of 9 auto-detected') > 0 && sb.indexOf('Auto-detected: <strong>9/9</strong>') > 0, sb);
  eq('scan, three clips: cards analysed', b.log.cards, ALL_NINE);
  eq('scan, three clips: scan ends', b.ctx.scanInProgress, false);

  // a front clip was uploaded but failed to decode: as before, front phases and a warning
  var c = await scanned({ front: failedStore('front'), uploadFront: true });
  ok('scan, front failed: resolves', !c.threw, c.threw);
  eq('scan, front failed: the session has a front clip', c.ctx.eflNoFront, false);
  eq('scan, front failed: the failed clip is not tracked', c.log.tracked, ['side', 'back']);
  eq('scan, front failed: one warning', c.log.warnings.length, 1);
  ok('scan, front failed: the front clip didn’t load this time (HEVC plays here)', /^Front video didn’t load this time \(tried 3 times\)\. The clip is fine/.test(c.log.warnings[0]), c.log.warnings);
  ok('scan, front failed: no HEVC blame when HEVC plays here', c.log.warnings[0].indexOf('HEVC') < 0, c.log.warnings);
  eq('scan, front failed: nine rows in the phase list', rowCount(c), 9);
  ok('scan, front failed: front rows say manual', elOf(c, 'spl-mid_front_l').classList.contains('not-found') && elOf(c, 'spl-t-mid_front_r').textContent === 'manual');
  eq('scan, front failed: front phase times fall back as before', [c.ctx.phases.mid_front_l.t, c.ctx.phases.mid_front_r.t], [30 * 0.35, 30 * 0.65]);
  eq('scan, front failed: the bar goes 75 -> 87 -> 100', barStages(c.log.bar), [75, 87, 100]);
  eq('scan, front failed: done text', elOf(c, 'scan-step').textContent, 'Done — all 3 videos scanned');
  eq('scan, front failed: diag line', elOf(c, 'scan-diag').textContent, 'Side: 1920x1080 30fps 3.0s | Front: failed | Back: 1920x1080 30fps');
  sb = elOf(c, 'scan-summary-bar').innerHTML;
  ok('scan, front failed: Front: failed, with the cause, flagged', sb.indexOf('<span class="ss-item warn">Front: <strong>failed · hvc1 · media error 4 · 3 tries</strong></span>') > 0 && sb.indexOf('check these') > 0, sb);
  ok('scan, front failed: totals of 9', sb.indexOf('7 of 9 auto-detected') > 0 && sb.indexOf('Auto-detected: <strong>7/9</strong>') > 0, sb);
  ok('scan, front failed: the load note repeats the warning', sb.indexOf('&#9888; ' + c.log.warnings[0]) > 0, sb);
  eq('scan, front failed: cards analysed', c.log.cards, SIDE_AND_BACK);

  // the cause decides the words: HEVC only when the clip is HEVC and this browser plays none
  var h = await scanned({ front: failedStore('front', { readable: true, codec: 'hevc', fourcc: 'hvc1', tries: 1 }), uploadFront: true, noHevc: true });
  eq('scan, HEVC that can\u2019t play: one warning', h.log.warnings.length, 1);
  ok('scan, HEVC that can\u2019t play: says HEVC', /^Front video is HEVC \/ H\.265, which this browser can’t play\./.test(h.log.warnings[0]), h.log.warnings);
  var u = await scanned({ front: failedStore('front', { readable: false, codec: null, fourcc: null, tries: 1 }, null), uploadFront: true });
  ok('scan, unreadable file: choose it again', /^Front video couldn’t be read from this device\. Choose it again/.test(u.log.warnings[0]), u.log.warnings);
  ok('scan, unreadable file: the detail has no codec', elOf(u, 'scan-summary-bar').innerHTML.indexOf('Front: <strong>failed · unsupported</strong>') > 0, elOf(u, 'scan-summary-bar').innerHTML);
  var a264 = await scanned({ front: failedStore('front', { readable: true, codec: 'h264', fourcc: 'avc1', tries: 3 }), uploadFront: true, noHevc: true });
  ok('scan, H.264 that failed: busy, never HEVC', /^Front video didn’t load this time \(tried 3 times\)/.test(a264.log.warnings[0]) && a264.log.warnings[0].indexOf('HEVC') < 0, a264.log.warnings);
  var unk = await scanned({ front: failedStore('front', { readable: null, codec: null, fourcc: null, tries: 3 }), uploadFront: true });
  ok('scan, unknown codec: re-export only if it never loaded', /^Front video couldn’t be loaded by this browser \(tried 3 times\)\. If it has loaded before/.test(unk.log.warnings[0]), unk.log.warnings);
  // two clips with the same cause share one warning; different causes get one each
  var two = runScan({ front: failedStore('front'), uploadFront: true });
  two.ctx.videoEls.back = failedStore('back');
  await two.ctx.autoScanAll();
  eq('scan, front and back busy: one warning', two.log.warnings.length, 1);
  ok('scan, front and back busy: both named', /^Front & Back videos didn’t load this time/.test(two.log.warnings[0]), two.log.warnings);
  var mix = runScan({ front: failedStore('front', { readable: true, codec: 'hevc', fourcc: 'hvc1', tries: 1 }), uploadFront: true, noHevc: true });
  mix.ctx.videoEls.back = failedStore('back', { readable: true, codec: 'h264', fourcc: 'avc1', tries: 3 });
  await mix.ctx.autoScanAll();
  eq('scan, HEVC front and busy back: two warnings', mix.log.warnings.map(function (w) { return w.slice(0, 14); }), ['Front video is', 'Back video did']);

  // phones: one cool-down with no front clip, two with three clips
  var m1 = await scanned({ front: null, uploadFront: false, mobile: true });
  ok('scan, phone, no front: resolves', !m1.threw, m1.threw);
  eq('scan, phone, no front: one cool-down', cooldowns(m1), 1);
  var m3 = await scanned({ front: clipStore('front'), uploadFront: true, mobile: true });
  ok('scan, phone, three clips: resolves', !m3.threw, m3.threw);
  eq('scan, phone, three clips: two cool-downs', cooldowns(m3), 2);

  // the page loads the pose model on first need (eflEnsureModel): a scan that finds it not
  // started starts it, says so and waits for it, then tracks with the page's Thunder
  function later(ms, f) { return new Promise(function (r) { setTimeout(function () { r(f()); }, ms); }); }
  var fakeThunder = function () { return { estimatePoses: async function () { return []; } }; };
  var inits = 0;
  var lz = runScan({ front: null, uploadFront: false, page: function (c) {
    return { detector: null, eflEnsureModel: function () { return c.initModel(); },
      initModel: async function () { inits++; await later(30, function () { c.detector = fakeThunder(); }); } };
  } });
  await lz.ctx.autoScanAll();
  eq('scan, model not started: started once', inits, 1);
  ok('scan, model not started: says it is loading the model', lz.log.steps.indexOf('Loading the pose model…') >= 0, lz.log.steps.slice(0, 3));
  ok('scan, model not started: tracks with the page\'s Thunder (proxy installed)', lz.ctx.detector && lz.ctx.detector.eslV2Proxy === true &&
    lz.log.tracked.join() === 'side,back', lz.log.tracked);
  var steps0 = lz.log.steps.length;
  await lz.ctx.autoScanAll();
  ok('scan, model not started: a rescan neither starts nor waits for it again', inits === 1 &&
    lz.log.steps.slice(steps0).indexOf('Loading the pose model…') < 0, inits);
  // phones: the scan waits for the page's Lightning through pose-v2's own getModel/waitModel
  // (the real ones, run in the scan's context beside the fake trackClip). tf.loadGraphModel
  // records any download pose-v2 would start beside the page's.
  var poseSrc = require('fs').readFileSync(path.join(__dirname, 'pose-v2.js'), 'utf8');
  function realModels(c, downloads) {
    var fake = c.EslPoseV2;
    c.clearTimeout = clearTimeout;
    c.tf = { loadGraphModel: function () { downloads.push('lightning'); return new Promise(function () {}); },
      keep: function (t) { return t; }, tidy: function (f) { return f(); }, zeros: function () { return {}; } };
    require('vm').runInContext(poseSrc, c, { filename: 'pose-v2.js' });
    var real = c.EslPoseV2;
    fake.getModel = real.getModel; fake.waitModel = real.waitModel; fake.TRACK_MODEL = real.TRACK_MODEL;
    return fake;
  }
  // initModel sets scanDetectorPromise before Thunder resolves; the scan waits for Thunder, then
  // Lightning, then tracks (so Lightning's weights are not made inside the TF scope); a real
  // setTimeout, so pose-v2's 90 s timeout does not fire first
  var order = [], dl = [];
  var lp = runScan({ front: null, uploadFront: false, mobile: true, page: function (c) {
    return { EslPoseV2: realModels(c, dl), setTimeout: setTimeout, detector: null, eflEnsureModel: function () { return c.initModel(); },
      initModel: async function () {
        c.scanDetectorPromise = later(60, function () { order.push('lightning'); return (c.scanDetector = { moveNetModel: {} }); });
        await later(20, function () { order.push('thunder'); c.detector = fakeThunder(); });
      } };
  } });
  var tc = lp.ctx.EslPoseV2.trackClip;
  lp.ctx.EslPoseV2.trackClip = function () { order.push('track'); return tc.apply(this, arguments); };
  await lp.ctx.autoScanAll();
  eq('scan, phone, model not started: Thunder, then Lightning, then tracking', order.slice(0, 3), ['thunder', 'lightning', 'track']);
  eq('scan, phone, model not started: no Lightning downloaded beside the page\'s', dl, []);
  // phones: Cancel gets through while the page's Lightning is still loading (it never finishes
  // here; a real setTimeout, so pose-v2's 90 s timeout does not fire first)
  var cancel = new Error('scan cancelled'), got = null, t0 = Date.now(), dl2 = [];
  var hung = runScan({ front: null, uploadFront: false, mobile: true, page: function (c) {
    return { EslPoseV2: realModels(c, dl2), setTimeout: setTimeout, scanDetectorPromise: new Promise(function () {}),
      eflCheckCancel: function () { throw cancel; } };
  } });
  try { await hung.ctx.autoScanAll(); } catch (e) { got = e; }
  ok('scan, phone, Lightning still loading: Cancel gets through within a poll', got === cancel && Date.now() - t0 < 1000, [got && got.message, Date.now() - t0]);
  eq('scan, phone, Lightning still loading: no clip tracked after the cancel', hung.log.tracked, []);
  // phones: the page's Lightning stalls and pose-v2's timeout fires (this context's setTimeout
  // runs at once): the scan goes on, and pose-v2 remembers it, so the clips and a rescan do not
  // wait again. Thunder tracking for those clips is pose-v2's (pose-v2.test.js §24).
  var dl3 = [];
  var st = runScan({ front: null, uploadFront: false, mobile: true, page: function (c) {
    return { EslPoseV2: realModels(c, dl3), scanDetectorPromise: new Promise(function () {}) };
  } });
  var stErr = null;
  try { await st.ctx.autoScanAll(); await st.ctx.autoScanAll(); } catch (e) { stErr = e; }
  ok('scan, phone, Lightning stalled: the scan and a rescan go on after the timeout', !stErr && st.log.tracked.join() === 'side,back',
    [stErr && stErr.message, st.log.tracked]);
  ok('scan, phone, Lightning stalled: says it is loading the model while it waits', st.log.steps.indexOf('Loading the pose model…') >= 0);
  var stLate = null;
  try { await st.ctx.EslPoseV2.waitModel('lightning', null, 60000); } catch (e) { stLate = e; }
  ok('scan, phone, Lightning stalled: pose-v2 gives up on it at once from then on', !!(stLate && stLate.eslModelError && /still loading/.test(stLate.message)),
    stLate && stLate.message);
  eq('scan, phone, Lightning stalled: no Lightning downloaded beside the page\'s', dl3, []);

  // no front file chosen but a store left in videoEls.front: never read
  var reads = [];
  var stale = new Proxy({}, { get: function (o, k) { reads.push(String(k)); return undefined; } });
  var s = await scanned({ front: stale, uploadFront: false });
  ok('scan, no front, a store left over: resolves', !s.threw, s.threw);
  eq('scan, no front, a store left over: never read', reads, []);

  // hints for the page's metrics (EslScanV2.hintsFor), and the upper body relabelled on front/back
  // frames gait-events found mirrored (diag.armSwap)
  var h = await scanned({ front: clipStore('front'), uploadFront: true, fbArmSwap: true });
  ok('hints, scan: resolves', !h.threw, h.threw);
  var H = h.ctx.EslScanV2;
  eq('hints: side facing (the clip\'s)', H.hintsFor('side'), { facing: 1, roll: null });
  eq('hints: side facing at a frame of the other pass', H.hintsFor('side', 80 / SCAN_FPS), { facing: -1, roll: null });
  eq('hints: side facing at a frame of the first pass', H.hintsFor('side', 10 / SCAN_FPS), { facing: 1, roll: null });
  var backRoll = C.rollOf(h.ctx.EslPoseV2.tracked(h.ctx.videoEls.back).frames, null), hb = H.hintsFor('back', 0.5);
  ok('hints: back roll from the tracked poses, no facing', typeof backRoll === 'number' && hb.roll === backRoll && hb.facing === null, hb);
  ok('hints: front roll', typeof H.hintsFor('front').roll === 'number');
  eq('hints: an unknown slot', H.hintsFor('nope'), {});
  var p4 = pose(4);   // the fake tracker's pose at frame 4, where the front and back L picks are
  eq('arm relabel: the front pick\'s shoulders and wrists take the other side',
    [h.ctx.phases.mid_front_l.kps[5].x, h.ctx.phases.mid_front_l.kps[6].x, h.ctx.phases.mid_front_l.kps[9].x], [p4[6].x, p4[5].x, p4[10].x]);
  eq('arm relabel: the legs keep their labels', [h.ctx.phases.mid_back_l.kps[11].x, h.ctx.phases.mid_back_l.kps[16].x], [p4[11].x, p4[16].x]);
  eq('arm relabel: the side picks keep MoveNet\'s arms', h.ctx.phases.l_foot.kps[5].x, pose(3)[5].x);
  h.ctx.videoEls.back = clipStore('back');
  eq('hints: a newly uploaded clip has none until it is scanned', H.hintsFor('back'), {});
  var noFrontScan = await scanned({ front: null, uploadFront: false });
  eq('hints: no front clip, no front hints', noFrontScan.ctx.EslScanV2.hintsFor('front'), {});

  // the cards the scan analyses at its end already get the hints (byStore is set per clip before)
  var hc = h.log.cardHints;
  eq('hints at the first analysis: every detected card', Object.keys(hc), ALL_NINE);
  ok('hints at the first analysis: side cards have the facing at their frame, no roll',
    ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'].every(function (k) { return hc[k] && hc[k].facing === 1 && hc[k].roll === null; }), hc);
  ok('hints at the first analysis: front and back cards have the roll, no facing',
    ['mid_front_l', 'mid_front_r', 'mid_back_l', 'mid_back_r'].every(function (k) { return hc[k] && typeof hc[k].roll === 'number' && hc[k].facing === null; }), hc);
  // inspector times (epCurrentT): any time on the clip, between stored frames or past its ends
  eq('hints at an inspector time in the other pass', H.hintsFor('side', 50.4 / SCAN_FPS), { facing: -1, roll: null });
  eq('hints at an inspector time in the first pass', H.hintsFor('side', 20.3 / SCAN_FPS), { facing: 1, roll: null });
  eq('hints at an inspector time past the end', H.hintsFor('side', 99), { facing: -1, roll: null });
  eq('hints at an inspector time before the start', H.hintsFor('side', -1), { facing: 1, roll: null });
  eq('hints at a back inspector time', H.hintsFor('back', 1.234), H.hintsFor('back'));

  // the page's eflClipRoll decides the front/back roll when the page has it: it gets the runner's
  // posed keypoints, and its null (a camera that rolls) means no roll
  var rolls = [];
  var er = await scanned({ front: clipStore('front'), uploadFront: true, clipRoll: function (list) { rolls.push(list.length); return 7.5; } });
  ok('eflClipRoll: resolves', !er.threw, er.threw);
  eq('eflClipRoll: called for the front and back clips with every posed frame', rolls, [SCAN_FRAMES, SCAN_FRAMES]);
  eq('eflClipRoll: its roll reaches the first analysis', [er.log.cardHints.mid_front_l.roll, er.log.cardHints.mid_back_r.roll], [7.5, 7.5]);
  var en = await scanned({ front: clipStore('front'), uploadFront: true, clipRoll: function () { return null; } });
  eq('eflClipRoll: a rolling camera (null) gives no roll', en.ctx.EslScanV2.hintsFor('back', 1), { facing: null, roll: null });

  // the side clip's wrong-view warning goes by most of the runner's poses, not the first few
  var WRONG_VIEW = 'Most of the side clip’s poses look front- or back-facing — side-view angles need a dead-on side view.';
  var calls = 0;
  var firstFew = await scanned({ front: null, uploadFront: false, isSideView: function () { return ++calls > 5; } });
  eq('wrong view: the first five side poses frontal, the rest side: no warning', firstFew.log.warnings, []);
  var mostly = await scanned({ front: null, uploadFront: false, isSideView: function (k) { return k[0].x >= 5; } });
  eq('wrong view: 5 in 7 side poses frontal: the warning', mostly.log.warnings, [WRONG_VIEW]);

  // the front and back clips in each other's boxes: gait-events relabelled most of each clip's
  // frames (diag.mirrorShare), and the scan says so for each
  var crossed = await scanned({ front: clipStore('front'), uploadFront: true, fbMirrorShare: { front: 0.97, back: 0.9 } });
  ok('wrong box: resolves', !crossed.threw, crossed.threw);
  eq('wrong box: one warning per clip, front first', crossed.log.warnings.map(function (w) { return (/^Most of the (\w+) clip’s poses look like a (\w+) view,/.exec(w) || []).slice(1); }),
    [['front', 'back'], ['back', 'front']]);
  var oneWrong = await scanned({ front: null, uploadFront: false, fbMirrorShare: { back: 0.88 } });
  eq('wrong box: no front clip, a front clip in the back box: the warning names the Front view box',
    oneWrong.log.warnings.map(function (w) { return /put it in the Front view box/.test(w); }), [true]);
  await scanFailureChecks();
  await detectorSwitchChecks();
}

// What the page is told for the scan-failed counts: where the scan is, and the clips it gave up on.
async function scanFailureChecks() {
  var a = await scanned({ front: clipStore('front'), uploadFront: true });
  eq('failures: the scan says which clip it is on, then that the cards are up',
    a.log.at.filter(function (v, i, l) { return l[i - 1] !== v; }),
    ['scan:side', 'scan:none', 'scan:front', 'scan:none', 'scan:back', 'scan:none', 'cards:side', 'cards:front', 'cards:back']);
  eq('failures: none in a clean scan', a.log.failed, []);
  function broken(over) {
    return scanned({ front: null, uploadFront: false, page: function (c) {
      var fake = c.EslPoseV2.trackClip, detect = c.EslGaitEvents.detect;
      c.EslPoseV2.trackClip = function (store, o) { return over.track && store.view === over.view ? Promise.reject(over.track) : fake(store, o); };
      c.EslGaitEvents.detect = function (input) { if (over.pick && input.view === over.view) throw over.pick; return detect(input); };
      return {};
    } });
  }
  var t = await broken({ view: 'side', track: new Error('made up') });
  eq('failures: a clip that cannot be tracked, with its error; the scan goes on', [t.threw, t.log.failed, t.log.tracked], [null, [['side', 'track', true]], ['back']]);
  var m = await broken({ view: 'back', track: Object.assign(new Error('made up'), { eslModelError: true }) });
  eq('failures: a model that did not load is not counted as an error in our code', [m.threw, m.log.failed], [null, [['back', 'model', false]]]);
  var g = await broken({ view: 'back', pick: new Error('made up') });
  eq('failures: a clip whose phases cannot be picked', [g.threw, g.log.failed], [null, [['back', 'pick', true]]]);
  var f = await scanned({ front: failedStore('front'), uploadFront: true });
  eq('failures: a clip that loaded nothing is left to the page to count', f.log.failed, []);
  var cancel = await broken({ view: 'side', track: { eflCancelled: true } });
  eq('failures: a cancel is not one', cancel.log.failed, []);
}

// Scan details' speed and memory numbers through a whole scan, on a made-up clock that only
// tracking (40 s side, 20 s front, 30 s back) and the page's pauses move.
async function scanNumbersChecks() {
  var TOOK = { side: 40000, front: 20000, back: 30000 }, MB = 1048576;
  function numbered(opts, fail) {
    var clock = 5000, sent = [], copied = [];
    function trap(name) { return function () { sent.push(name); throw new Error(name + ' called'); }; }
    var w = runScan(Object.assign({ uploadFront: !!opts.front, page: function (c) {
      var fake = c.EslPoseV2.trackClip;
      c.EslPoseV2.trackClip = async function (store, o) {
        clock += TOOK[store.view];
        if (fail === store.view) throw Object.assign(new Error('no model'), { eslModelError: true });
        var res = await fake(store, o);
        res.diag = { ambiguous: false, ms: { pre: 1000, localise: 9000, pose: TOOK[store.view] - 10500, total: TOOK[store.view] - 500 }, msPerFrame: 101.4,
          backend: opts.backend || 'webgl', model: 'thunder', trackModel: 'lightning', trackFallback: null };
        return res;
      };
      ['side', 'front', 'back'].forEach(function (v) {
        var st = c.videoEls[v];
        if (st && st.ok) { st.extractMs = 4200; st.bytes = 3 * MB; st.load = { tries: 1, fourcc: 'avc1' }; }
        if (c.uploadedFiles[v]) c.uploadedFiles[v] = { name: 'Made Up-Runner ' + v + '.mov' };
      });
      return { performance: { now: function () { return clock; } }, setTimeout: function (fn, ms) { clock += ms || 0; fn(); return 0; },
        tf: { memory: opts.memory || function () { return { numBytes: 20 * MB, numBytesInGPU: 50 * MB }; }, engine: function () { return { startScope: function () {}, endScope: function () {} }; } },
        fetch: trap('fetch'), XMLHttpRequest: trap('XMLHttpRequest'), esLabs: { track: trap('esLabs.track') }, firebase: { firestore: trap('firestore') },
        navigator: { sendBeacon: trap('sendBeacon'), clipboard: { writeText: function (t) { copied.push(t); return opts.refuseCopy ? Promise.reject(new Error('no')) : Promise.resolve(); } } } };
    } }, opts));
    w.sent = sent; w.copied = copied; w.said = [];   // said: what the copy button has read
    w.els['btn-copy-numbers'] = { set textContent(v) { w.said.push(v); } };
    return w;
  }
  function clipsOf(text) { return text.split('\n').filter(function (l) { return /^(Side|Front|Back) clip$/.test(l); }); }
  function wholes(text) { return text.split('\n').filter(function (l) { return /^Whole scan/.test(l); }); }

  var p = numbered({ front: clipStore('front'), mobile: true });
  await p.ctx.autoScanAll();
  var html = elOf(p, 'scan-summary-bar').innerHTML;
  ok('scan numbers: inside Scan details', html.indexOf('btn-copy-numbers') > html.indexOf('<details') && html.indexOf('btn-copy-numbers') < html.indexOf('</details>'), html);
  ok('scan numbers: the phone\u2019s caps', html.indexOf('Device: <strong>phone</strong>') > 0 && html.indexOf('up to 960 px, 30 fps, 600 frames a clip') > 0, html);
  ok('scan numbers: details stay closed when nothing is wrong', html.indexOf('<details class="ss-details">') === 0, html.slice(0, 60));
  await p.els['btn-copy-numbers'].onclick();
  eq('scan numbers: the button copies once', p.copied.length, 1);
  eq('scan numbers: clips named by slot, in scan order', clipsOf(p.copied[0]), ['Side clip', 'Front clip', 'Back clip']);
  eq('scan numbers: each clip\u2019s own scan, without the cool-downs between them', wholes(p.copied[0]), ['Whole scan: 40.0 s', 'Whole scan: 20.0 s', 'Whole scan: 30.0 s']);
  ok('scan numbers: trackClip\u2019s and the store\u2019s numbers reach the text', p.copied[0].indexOf('Capture: 4.2 s\nWhole scan: 40.0 s\nTrack and pose: 39.5 s\nPer frame: 101 ms\nCheck + track + pose: 1.0 + 9.0 + 29.5 s') > 0 &&
    p.copied[0].indexOf('Stored frames: 3.0 MB\nTF.js memory: 20.0 MB (50.0 MB on the GPU)') > 0, p.copied[0]);
  ok('scan numbers: no file name on the page or in the copy', !/Made Up|Runner|\.mov/.test(html + p.copied[0]));
  eq('scan numbers: nothing sent', p.sent, []);

  // a desktop re-scan reuses the poses: the numbers stay those of the scan that made them
  var d = numbered({ front: null });
  await d.ctx.autoScanAll();
  await d.ctx.autoScanAll();
  await d.els['btn-copy-numbers'].onclick();
  eq('scan numbers, re-scan: tracked once', d.log.tracked, ['side', 'back']);
  eq('scan numbers, re-scan: no front clip, the first scan\u2019s times, and says so', [clipsOf(d.copied[0]), wholes(d.copied[0])],
    [['Side clip', 'Back clip'], ['Whole scan: 40.0 s (first scan; this one reused its poses)', 'Whole scan: 30.0 s (first scan; this one reused its poses)']]);
  ok('scan numbers: the desktop\u2019s caps', d.copied[0].indexOf('Device: desktop\nCaps: up to 1280 px, 60 fps, 900 frames a clip') > 0, d.copied[0]);

  // clips that failed: to load (the button still works after the load note is added), and to track
  var f = numbered({ front: failedStore('front') });
  await f.ctx.autoScanAll();
  await f.els['btn-copy-numbers'].onclick();
  ok('scan numbers, front failed to load: says so, the others keep theirs', f.copied[0].indexOf('Front clip\nFrames: none loaded\n\nBack clip\nLength: ') > 0, f.copied[0]);
  var t = numbered({ front: null }, 'side');
  await t.ctx.autoScanAll();
  await t.els['btn-copy-numbers'].onclick();
  ok('scan numbers, side tracking failed: its time is kept', t.copied[0].indexOf('Whole scan: 40.0 s\nTrack and pose: did not finish') > 0, t.copied[0]);

  // a wasm backend is flagged; a tf.memory() that throws costs only that figure
  var s = numbered({ front: null, backend: 'wasm', memory: function () { throw new Error('x'); } });
  await s.ctx.autoScanAll();
  html = elOf(s, 'scan-summary-bar').innerHTML;
  ok('scan numbers: a wasm backend is flagged', html.indexOf('<span class="ss-item warn">Backend: <strong>wasm</strong></span>') > 0, html);
  ok('scan numbers: no TF.js memory reading', html.indexOf('TF.js memory: <strong>?</strong>') > 0 && html.indexOf('Whole scan: <strong>40.0 s</strong>') > 0, html);

  // the clipboard refused: the textarea way, and the button says when that fails too
  async function press(w) { w.said.length = 0; await w.els['btn-copy-numbers'].onclick(); return w.said; }
  var r = numbered({ front: null, refuseCopy: true }), area = null;
  await r.ctx.autoScanAll();
  eq('copy refused, no way left: says so, then resets', await press(r), ['Couldn\u2019t copy', 'Copy numbers']);
  r.ctx.document.createElement = function () { return (area = { style: {}, setAttribute: function () {}, select: function () {}, remove: function () { this.gone = true; } }); };
  r.ctx.document.body = { appendChild: function () {} };
  r.ctx.document.execCommand = function (c) { return c === 'copy'; };
  eq('copy refused: the textarea copies it', await press(r), ['Copied', 'Copy numbers']);
  ok('copy refused: the textarea held the numbers and is gone', area && area.value === r.copied[1] && area.gone === true);
}

// ?detector=v1: the admin's scans run the page's own v1 autoScanAll under a banner; anyone else's
// run v2 as if the switch were not there. isAdmin is the page's (esLabs.isAdmin(): the real account).
async function detectorSwitchChecks() {
  var yes = function () { return true; }, no = function () { return false; };
  var stranger = await scanned({ front: null, uploadFront: false, search: '?detector=v1', isAdmin: no });
  ok('switch, not the admin: resolves', !stranger.threw, stranger.threw);
  eq('switch, not the admin: v2 scans', [stranger.log.v1Scans, stranger.log.tracked], [0, ['side', 'back']]);
  eq('switch, not the admin: v2 recorded', stranger.ctx.EslScanV2.detectorUsed(), 'v2');
  ok('switch, not the admin: no banner', !stranger.els['efl-v1-banner']);
  ok('switch, not the admin: hints as for any v2 scan', stranger.ctx.EslScanV2.hintsFor('side').facing === 1);
  var signedOut = await scanned({ front: null, uploadFront: false, search: '?detector=v1' });
  eq('switch, nobody signed in (no isAdmin yet): v2', [signedOut.log.v1Scans, signedOut.ctx.EslScanV2.detectorUsed()], [0, 'v2']);
  var throws = await scanned({ front: null, uploadFront: false, search: '?detector=v1', isAdmin: function () { throw new Error('x'); } });
  eq('switch, isAdmin throws: v2', [throws.log.v1Scans, throws.ctx.EslScanV2.detectorUsed()], [0, 'v2']);
  var adminNoSwitch = await scanned({ front: null, uploadFront: false, search: '?code=ABC', isAdmin: yes });
  eq('switch, the admin without it: v2', [adminNoSwitch.log.v1Scans, adminNoSwitch.ctx.EslScanV2.detectorUsed()], [0, 'v2']);
  ok('switch, the admin without it: no banner', !adminNoSwitch.els['efl-v1-banner']);

  var admin = false;
  var w = runScan({ front: null, uploadFront: false, search: '?paid=1&detector=v1', isAdmin: function () { return admin; } });
  var S = w.ctx.EslScanV2;
  admin = true;
  await w.ctx.autoScanAll();
  eq('switch, the admin: the page\u2019s own v1 scan ran', [w.log.v1Scans, w.log.tracked], [1, []]);
  eq('switch, the admin: v1 recorded', S.detectorUsed(), 'v1');
  var banner = w.els['efl-v1-banner'];
  ok('switch, the admin: a banner at the top of the page', banner && w.els.main && w.els.main.children[0] === banner);
  ok('switch, the admin: the banner is a warning callout that says v1', banner && banner.className === 'esl-callout esl-callout--warn' &&
    /Previous detection/.test(banner.innerHTML) && /detector: v1/.test(banner.innerHTML) && banner.style.display === '', banner && banner.innerHTML);
  eq('switch, the admin: no v2 hints under v1', S.hintsFor('side', 1), {});
  // the detector proxy hands the page's own calls straight to Thunder, as before v2
  await w.ctx.initModel();
  ok('switch, the admin: the proxy is installed', w.ctx.detector && w.ctx.detector.eslV2Proxy === true);
  var canvas = { id: 'canvas-l_foot', width: 640, height: 360 };
  w.ctx.phases.l_foot = { t: 0.1 };
  w.els['canvas-l_foot'] = canvas;
  w.ctx.analyzeCard('l_foot');
  w.log.real.length = 0;
  await w.ctx.detector.estimatePoses(canvas);
  eq('switch, the admin: a card\u2019s pose comes from Thunder, no reset', w.log.real, [canvas]);
  // signed out (or another account) before the next scan: v2 again, the banner hidden
  admin = false;
  await w.ctx.autoScanAll();
  eq('switch, next scan not the admin: v2 again', [w.log.v1Scans, w.log.tracked, S.detectorUsed()], [1, ['side', 'back'], 'v2']);
  eq('switch, next scan not the admin: the banner hidden', banner.style.display, 'none');
  ok('switch, next scan not the admin: hints back', S.hintsFor('side').facing === 1);
  w.log.real.length = 0;
  await w.ctx.detector.estimatePoses(canvas);
  eq('switch, next scan not the admin: a card\u2019s pose is v2\u2019s again (Thunder not called)', w.log.real, []);
}

// ── build-page.js: the v2 script tags in the main page, and its drift guards ──
function buildChecks() {
  var B = require(path.join(__dirname, 'build-page.js'));
  var inp = B.readInputs();
  function fails(label, src, v2, modules, re) {
    var msg = null;
    try { B.build(src, v2 || inp.v2, modules || inp.modules); } catch (e) { msg = e.message; }
    ok(label, msg && re.test(msg), msg);
  }
  var out = B.build(inp.src, inp.v2, inp.modules);
  B.V2_SCRIPTS.forEach(function (f) {
    ok('build: v2/' + f + ' loads with its content hash', out.indexOf('<script src="v2/' + f + '?v=' + B.sha(inp.v2[f]) + '"></script>') >= 0);
  });
  eq('build: running it twice changes nothing', B.build(out, inp.v2, inp.modules), out);
  ok('build: the v2 block sits after the inline script and before eflPageReady()',
    out.indexOf(B.END + '\n<script>eflPageReady();</script>') > 0 && out.lastIndexOf('</script>', out.indexOf(B.BEGIN)) > out.indexOf('async function autoScanAll'));
  ok('build: phase labels record which detection ran', /isCorrect: !!isCorrect,\n    detector: eflDetectorUsed\(\),\n/.test(out));
  ok('build: isAdmin (the page\u2019s) is one of the page globals checked', B.v2Globals(inp.v2).indexOf('isAdmin') >= 0);
  var changed = Object.assign({}, inp.v2); changed['scan-v2.js'] += '\n// edit';
  ok('build: an edited v2 script gets a new hash', B.build(out, changed, inp.modules).indexOf('scan-v2.js?v=' + B.sha(changed['scan-v2.js'])) > 0);
  fails('build: missing markers fail', inp.src.replace(B.BEGIN, ''), null, null, /markers/);
  fails('build: doubled markers fail', inp.src.replace(B.END, B.END + '\n' + B.BEGIN + '\n' + B.END), null, null, /markers/);
  fails('build: a renamed global the v2 scripts use fails',
    inp.src.replace(/\nasync function analyzePoseAtT\(/, '\nasync function analysePoseAtT('), null, null, /analyzePoseAtT/);
  fails('build: a changed autoScanAll fails until the v2 copy is reviewed',
    inp.src.replace('\nasync function autoScanAll(){\n', '\nasync function autoScanAll(){\n  // a new line\n'), null, null, /autoScanAll .*changed/);
  ok('build: eflClipRoll (gait-engine.js) is one of the page globals checked', B.v2Globals(inp.v2).indexOf('eflClipRoll') >= 0);
  var geIdx = B.V1_MODULES.indexOf('gait-engine');
  fails('build: gait-engine.js no longer declaring eflClipRoll fails', inp.src, null,
    inp.modules.map(function (m, k) { return k === geIdx ? m.replace(/\nfunction eflClipRoll\(/, '\nfunction eflClipRollX(') : m; }), /eflClipRoll/);
  ok('declares: comma-list let', B.declares('let a=1, phases={};\n', 'phases'));
  ok('declares: function', B.declares('async function foo(x){\n}\n', 'foo'));
  ok('declares: not a property', !B.declares('  obj.foo = 1;\n', 'foo'));
  ok('declares: not a nested function', !B.declares('  function foo(){}\n', 'foo'));
}

(async function () {
  await poseOrSearchChecks();
  await waitForChecks();
  await browserPartChecks();
  await scanChecks();
  await scanNumbersChecks();
  buildChecks();
  console.log('scan-v2: ' + (checks - failures) + ' of ' + checks + ' checks passed');
  if (failures) process.exit(1);
})().catch(function (e) { console.log('  FAIL threw: ' + (e && e.stack || e)); process.exit(1); });
