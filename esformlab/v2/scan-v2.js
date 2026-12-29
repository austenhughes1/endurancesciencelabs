// ==============================================================
//  esFormLab v2 -- scan orchestration and pose hand-off (scan-v2.js)
// ==============================================================
//
// Loaded by the generated v2 page after the inline script, gait-events.js and
// pose-v2.js, and before the page's last tag (eflPageReady). Classic scripts share globals, so
// this file replaces three things the inline script declared, without
// touching its code:
//
//   autoScanAll   v1's body with only the sampling and detection core
//                 replaced: for each decoded clip, EslPoseV2.trackClip poses
//                 every stored frame on a runner-centred square (stateless),
//                 EslGaitEvents.detect picks the gait-phase frames from those
//                 poses, and each pick becomes phases[key] = {t: that frame's
//                 time, detected: true, kps: that frame's pose}. Everything the
//                 user sees (stages, bar shares, step text, phase list, warnings,
//                 phone cool-downs and TF scope, diag line, summary bar, cards,
//                 tour, cancel) is v1's, except the side clip's wrong-view
//                 warning, which goes by most of the runner's posed frames
//                 (wrongView) instead of the first few, and Scan details' speed and
//                 memory numbers (clipNumbers), which stay on the device. Without a
//                 front clip only the side and back clips are scanned and the front
//                 phases are left out.
//   detector      after initModel loads Thunder, the global becomes a thin proxy.
//                 Its estimatePoses(canvas) answers with the tracked pose of the
//                 (clip, time) the canvas was drawn from (EslPoseV2.poseAt),
//                 scaled to the canvas, for the canvases analyzeCard, epReanalyze
//                 and analyzePoseAtT pose. Those three functions are wrapped only
//                 to record which (phase, time) their canvas shows. Any other
//                 canvas goes to the real Thunder detector, reset first so the
//                 call does not inherit the previous call's crop. moveNetModel is
//                 passed through (pose-v2.js reuses those weights).
//   labels        every pose handed to the page has its leg keypoints (11/12,
//                 13/14, 15/16) relabelled where gait-events' diag.legSwap says
//                 so, and its upper body (eyes, ears, shoulders, elbows, wrists)
//                 where diag.armSwap says so. Side view: legSwap undoes the
//                 frames where MoveNet's labels jump to the other leg; the
//                 labels most of the clip carries are kept, so a clip MoveNet
//                 labels the wrong way round throughout stays that way.
//                 Front/back: legs and upper body are each put in anatomical
//                 order for the view (the runner's left on the image right in a
//                 front view), decided separately. Swap L/R in the inspector
//                 works on these labels.
//   hints         EslScanV2.hintsFor(videoKey, t) gives the page's metric code
//                 what the scan knows about a clip: the runner's facing in a
//                 side clip (at time t: that pass's), the camera tilt (roll) of a
//                 front/back clip (the page's eflClipRoll over the runner's
//                 poses: null when the camera rolls during the clip). Each clip's
//                 hints are stored as soon as it is scanned, so the cards the
//                 scan analyses at its end already get them.
//
// "No pose" behaves as before: estimatePoses resolves to [] when no runner is found
// at that frame. A frame the tracker did not follow (a frame the user chose away
// from the tracked runner, or any frame of a clip where no runner was tracked) is
// posed by poseAt's single-frame search, as v1 posed any chosen frame. If one of
// the page functions above is missing, nothing is replaced and the page runs v1
// detection (console error, "[v2 NOT ACTIVE]" in the tab title). ?detector=v1 in the
// URL runs the previous detection for a scan, for comparison, but only when the admin is
// signed in (also while acting as an athlete); for anyone else it does nothing. A banner
// says so while that scan's phases are on screen, and EslScanV2.detectorUsed() ('v2' |
// 'v1') is what a saved analysis records. The pure helpers are in EslScanV2._core and
// are tested in node by scan-v2.test.js.
var EslScanV2 = (function () {
  'use strict';

  var SIDE_KEYS = ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'];
  // gait-events' front/back picks (l, r) -> the page's phase keys
  var FB_KEYS = { front: { l: 'mid_front_l', r: 'mid_front_r' }, back: { l: 'mid_back_l', r: 'mid_back_r' } };
  var LEG_PAIRS = [[11, 12], [13, 14], [15, 16]];
  // the upper body's left/right pairs: eyes, ears, shoulders, elbows, wrists
  var ARM_PAIRS = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]];
  var VIEW_LABEL = { side: 'Side', front: 'Front', back: 'Back' };

  // ── pure helpers (node-tested) ─────────────────────────────────────────

  // trackClip frames -> gait-events input frames (kps as [x, y, score] arrays; no pose -> null).
  // trk (which tracked person the pose is of) and cut (first frame after a scene cut) go along, so
  // gait-events analyses each track on its own and keeps the picks on the runner.
  function toDetectFrames(frames) {
    return frames.map(function (f, k) {
      return {
        i: k, t: f.t, dup: !!f.dup, roi: f.roi || null,
        trk: typeof f.trk === 'number' ? f.trk : null, cut: !!f.cut,
        kps: f.kps ? f.kps.map(function (p) { return [p.x, p.y, p.score]; }) : null
      };
    });
  }

  // Is frame position i's leg labelling swapped? legSwap: an array over frame positions or one
  // boolean for the clip. A position the array does not cover takes the nearest covered one.
  function legSwapAt(legSwap, i) {
    if (legSwap == null) return false;
    if (!Array.isArray(legSwap)) return !!legSwap;
    if (!legSwap.length) return false;
    i = Math.max(0, Math.min(legSwap.length - 1, i | 0));
    if (i >= 0 && i < legSwap.length && legSwap[i] != null) return !!legSwap[i];
    for (var d = 1; d < legSwap.length; d++) {
      if (i - d >= 0 && i - d < legSwap.length && legSwap[i - d] != null) return !!legSwap[i - d];
      if (i + d >= 0 && i + d < legSwap.length && legSwap[i + d] != null) return !!legSwap[i + d];
    }
    return false;
  }

  // A copy of kps ({x, y, score, name} x17) with the leg keypoints moved to the other side when
  // swap is true. Names stay with their index, so index 11 is always named left_hip.
  function relabelLegs(kps, swap) { return swapPairs(kps, swap ? LEG_PAIRS : []); }
  // The same for the upper body (eyes, ears, shoulders, elbows, wrists).
  function relabelArms(kps, swap) { return swapPairs(kps, swap ? ARM_PAIRS : []); }
  // Both: the pose the page gets for a frame whose legs (legSwap) and upper body (armSwap) gait-events
  // found on the wrong side.
  function relabelPose(kps, legs, arms) { return swapPairs(kps, (legs ? LEG_PAIRS : []).concat(arms ? ARM_PAIRS : [])); }
  function swapPairs(kps, pairs) {
    if (!kps) return null;
    var out = kps.map(function (p) { return p ? { x: p.x, y: p.y, score: p.score, name: p.name } : p; });
    pairs.forEach(function (pr) {
      var a = out[pr[0]], b = out[pr[1]];
      if (!a || !b) return;
      var ax = a.x, ay = a.y, as = a.score;
      a.x = b.x; a.y = b.y; a.score = b.score;
      b.x = ax; b.y = ay; b.score = as;
    });
    return out;
  }

  function scaleKps(kps, sx, sy) {
    if (!kps) return null;
    return kps.map(function (p) { return p ? { x: p.x * sx, y: p.y * sy, score: p.score, name: p.name } : p; });
  }

  // gait-events' picks (frame indices) -> {pageKey: {i, t} | null}. An index that is not a
  // frame of the clip counts as no pick.
  function mapPicks(view, picks, frames) {
    var keys = view === 'side' ? SIDE_KEYS.map(function (k) { return [k, k]; })
      : [['l', FB_KEYS[view].l], ['r', FB_KEYS[view].r]];
    var out = {};
    keys.forEach(function (kk) {
      var i = picks ? picks[kk[0]] : null;
      var ok = typeof i === 'number' && isFinite(i) && i === Math.floor(i) && i >= 0 && i < frames.length &&
        frames[i] && isFinite(frames[i].t);
      out[kk[1]] = ok ? { i: posedNear(frames, i), t: null } : null;
      if (out[kk[1]]) out[kk[1]].t = frames[out[kk[1]].i].t;
    });
    return out;
  }

  // A pick on a frame without a pose (gait-events derives some picks from the strides around
  // them) moves to the nearest posed frame within one frame interval; otherwise it stays.
  function posedNear(frames, i) {
    if (frames[i].kps) return i;
    var dts = [];
    for (var k = Math.max(1, i - 6); k <= Math.min(frames.length - 1, i + 6); k++) {
      var d = frames[k].t - frames[k - 1].t; if (d > 1e-4) dts.push(d);
    }
    dts.sort(function (a, b) { return a - b; });
    var step = dts.length ? dts[dts.length >> 1] : 1 / 30, best = i, bd = Infinity;
    for (var j = Math.max(0, i - 8); j <= Math.min(frames.length - 1, i + 8); j++) {
      if (!frames[j].kps) continue;
      var dt = Math.abs(frames[j].t - frames[i].t);
      if (dt <= step * 1.01 && dt < bd) { bd = dt; best = j; }
    }
    return best;
  }

  // Frames per second from stored frame times (median interval); fallback when unknown.
  function fpsOf(times, fallback) {
    var d = [];
    for (var k = 1; k < times.length; k++) { var x = times[k] - times[k - 1]; if (x > 1e-4) d.push(x); }
    if (!d.length) return fallback || 30;
    d.sort(function (a, b) { return a - b; });
    var m = d[d.length >> 1];
    return Math.round(1000 / m) / 1000;
  }

  // Step line and preview time during trackClip, in the v1 voice ("Side view: scanning frame 37
  // of 150 at 2.43s"). fraction and text come from trackClip's onProgress.
  function stepInfo(view, fraction, text, times) {
    var label = VIEW_LABEL[view] || view;
    var n = times.length;
    if (text === 'posing frames' && n) {
      var k = Math.max(0, Math.min(n - 1, Math.round((fraction - 0.6) / 0.4 * n) - 1));
      return { k: k, t: times[k], text: label + ' view: posing frame ' + (k + 1) + ' of ' + n + ' at ' + times[k].toFixed(2) + 's' };
    }
    return { k: -1, t: null, text: label + ' view: ' + (text || 'checking frames') + '…' };
  }

  // Scan warnings for one clip, in the page's voice. poseDiag = trackClip's diag, gait = detect()'s
  // result (or null), labels = {pageKey: phase label}.
  function viewWarnings(view, poseDiag, gait, labels) {
    var name = view;
    var msgs = [];
    var d = gait ? gait.diag || {} : {};
    var picked = gait ? gait.phases || {} : {};
    var keyOf = function (k) { return view === 'side' ? k : FB_KEYS[view][k]; };
    var nameList = function (ks) { return ks.map(function (k) { return labels[keyOf(k)] || keyOf(k); }); };
    var frameWord = function (n) { return 'frame' + (n > 1 ? 's' : ''); };
    // Another person, or the runner on another pass or in another shot. pose-v2 warns (ambiguous)
    // when someone overlaps the runner; gait-events reports every other track it was given and
    // which picks landed on one (the runner's own picks are preferred, so this is rare).
    var tr = d.tracks || null, others = [];
    if (tr && tr.main != null) Object.keys(tr.count || {}).forEach(function (k) { if (Number(k) !== tr.main && tr.count[k] > 0) others.push(Number(k)); });
    var onOther = others.length ? Object.keys(d.pickTrk || {}).filter(function (k) {
      return picked[k] != null && d.pickTrk[k] != null && d.pickTrk[k] !== tr.main;
    }) : [];
    if (onOther.length) {
      var on = nameList(onOther), many = on.length > 1;
      msgs.push('The ' + name + ' clip also shows someone else or another pass, and the ' + on.join(', ') + ' ' + frameWord(on.length) +
        ' come' + (many ? '' : 's') + ' from that part — check that ' + (many ? 'they show' : 'it shows') + ' the right runner.');
    } else if (poseDiag && poseDiag.ambiguous) {
      msgs.push('Someone else is moving in the ' + name + ' clip — check that each ' + name + ' frame shows the right runner.');
    } else if (others.length) {
      msgs.push('The ' + name + ' clip also shows someone else or another pass — check that each ' + name + ' frame shows the right runner.');
    }
    if (!gait) return msgs;
    // Most of the runner's frames had their legs relabelled for this slot (gait-events
    // mirrorShare): the clip looks like the other view (a back clip in the front slot, or the
    // reverse), and the relabel then puts every left/right result on the other leg. On the lab's
    // 19 labelled front/back clip views the share was at most 0.19 in their own slot and at least
    // 0.81 in the other one. The labels are left as relabelled: only the user knows which it is.
    if (view !== 'side' && typeof d.mirrorShare === 'number' && d.mirrorShare > 0.5) {
      var other = view === 'front' ? 'back' : 'front';
      msgs.push('Most of the ' + name + ' clip’s poses look like a ' + other + ' view, so left and right may be on the wrong legs — if it was filmed from ' +
        (other === 'back' ? 'behind' : 'the front') + ', put it in the ' + VIEW_LABEL[other] + ' view box and re-scan; if not, check left and right on the ' +
        name + ' cards before you review.');
    }
    if (view === 'side') {
      var full = (gait.contacts || []).filter(function (c) { return c && c.strike != null && c.toeOff != null; }).length;
      if (full < 2) {
        msgs.push('The side clip shows ' + (full ? 'only one full step' : 'no full step') +
          ' the scan could follow — a few seconds of steady running gives it more strides to choose from.');
      }
    } else if (typeof d.mids === 'number' && d.mids < 3) {
      msgs.push('The ' + name + ' clip shows only ' + (d.mids === 1 ? 'one step' : d.mids + ' steps') +
        ' the scan could follow — a few seconds of steady running gives it more strides to choose from.');
    }
    // A pick with no confidence was not seen in the poses: it was placed from the other steps.
    var conf = d.confidence || {};
    var guessed = Object.keys(conf).filter(function (k) { return conf[k] == null && picked[k] != null; });
    if (guessed.length) {
      var names = nameList(guessed);
      msgs.push('The scan placed the ' + names.join(', ') + ' ' + frameWord(names.length) +
        ' from the steps around ' + (names.length > 1 ? 'them' : 'it') + ' — check ' + (names.length > 1 ? 'them' : 'it') + ' before you review.');
    }
    // A hidden far leg: these picks may be the other leg's events (gait-events twinPicks).
    var hid = d.legsCoincide;
    if (view === 'side' && hid && hid.keys && hid.keys.length) {
      var hk = hid.keys.filter(function (k) { return picked[k] != null; }), hn = nameList(hk);
      if (hn.length) {
        msgs.push('The scan could not tell the legs apart in the side clip (the far leg looks hidden), so the ' + hn.join(', ') + ' ' +
          frameWord(hn.length) + ' may show the ' + (hid.leg === 'right' ? 'left' : 'right') + ' leg — check ' + (hn.length > 1 ? 'them' : 'it') + ' before you review.');
      }
    }
    return msgs;
  }

  // Camera tilt of a front/back clip: the median over the runner's posed frames of the angle of the
  // body axis (hip midpoint to shoulder midpoint) from the image vertical, in degrees,
  // atan2(shM.x - hiM.x, hiM.y - shM.y) (image y grows downward; positive = the axis leans toward
  // image +x). Frames with both shoulders and both hips scored >= 0.3 count; repeated pictures do
  // not. trk: the runner's track (null: every track). -> degrees, or null with fewer than 10 frames.
  // hintsOf uses it only when the page's eflClipRoll (the same median, plus the moving-camera
  // test) is missing.
  function rollOf(frames, trk) {
    var a = [];
    (frames || []).forEach(function (f) {
      var k = f && f.kps;
      if (!k || f.dup || (trk != null && f.trk !== trk)) return;
      var ls = k[5], rs = k[6], lh = k[11], rh = k[12];
      if (!ls || !rs || !lh || !rh || ls.score < 0.3 || rs.score < 0.3 || lh.score < 0.3 || rh.score < 0.3) return;
      var sx = (ls.x + rs.x) / 2, sy = (ls.y + rs.y) / 2, hx = (lh.x + rh.x) / 2, hy = (lh.y + rh.y) / 2;
      if (Math.hypot(sx - hx, sy - hy) < 1e-6) return;
      a.push(Math.atan2(sx - hx, hy - sy) * 180 / Math.PI);
    });
    if (a.length < 10) return null;
    a.sort(function (x, y) { return x - y; });
    var m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  // Does the clip in the side slot look front- or back-facing? Most of the runner's posed frames
  // (track trk; null: every track; repeated pictures not counted) fail isSide (the page's
  // isSideView). The majority, not the first few frames: on the lab's clips the first five poses
  // misjudged 6 of 40 side clips, the majority none, while it caught 8 of 8 front and 6 of 7 back
  // clips put in the side slot. -> true to warn.
  function wrongView(frames, trk, isSide) {
    var n = 0, bad = 0;
    (frames || []).forEach(function (f) {
      if (!f || !f.kps || f.dup || (trk != null && f.trk !== trk)) return;
      n++;
      if (!isSide(f.kps)) bad++;
    });
    return n > 0 && bad * 2 > n;
  }

  // What the page's metric code may use about a scanned clip (EslScanV2.hintsFor):
  //   side:        facing  +1 / -1 (the runner moves toward image +x / -x; gait-engine's dir), the
  //                main track's, and facingAt per stored frame (each track or pass its own);
  //   front/back:  roll    the camera tilt of the runner's track: clipRoll (the page's eflClipRoll,
  //                gait-engine.js) of its posed frames' keypoints, which also gives null when the
  //                camera rolls during the clip; rollOf without it.
  // In a side view the body axis leans with the runner, so it says nothing about the camera: no
  // roll; front/back views have no facing. gait = detect()'s result or null, frames = trackClip's,
  // clipRoll = function(kpsList) -> degrees | null, or null.
  function hintsOf(view, gait, frames, clipRoll) {
    var d = gait && gait.diag ? gait.diag : {};
    if (view === 'side') {
      return { facing: d.dir === 1 || d.dir === -1 ? d.dir : null, facingAt: Array.isArray(d.facingAt) ? d.facingAt : null, roll: null };
    }
    var main = d.tracks && d.tracks.main != null ? d.tracks.main : null;
    var roll;
    if (typeof clipRoll === 'function') {
      var kpsList = (frames || []).filter(function (f) { return f && f.kps && !f.dup && (main == null || f.trk === main); })
        .map(function (f) { return f.kps; });
      roll = clipRoll(kpsList);
      if (!(typeof roll === 'number' && isFinite(roll))) roll = null;
    } else roll = rollOf(frames, main);
    return { facing: null, facingAt: null, roll: roll };
  }
  // hints (hintsOf) -> {facing, roll} for the stored frame at index i (i < 0: the clip's facing).
  function hintsAt(h, i) {
    if (!h) return {};
    var f = h.facing;
    if (h.facingAt && i >= 0 && i < h.facingAt.length && (h.facingAt[i] === 1 || h.facingAt[i] === -1)) f = h.facingAt[i];
    return { facing: f === 1 || f === -1 ? f : null, roll: typeof h.roll === 'number' && isFinite(h.roll) ? h.roll : null };
  }

  // The pose of the frame shown at t, as the page gets it. Pose = EslPoseV2 (or a stand-in).
  // poseAt answers a tracked clip's frame from the track, and answers null where the tracker
  // kept no runner (none within poseAt's gap; every frame of a clip where it found no runner).
  // Such a frame is one the user chose (the scan's picks are all posed frames), and v1 posed
  // any chosen frame with full-frame Thunder, so it gets poseAt's single-frame search instead.
  // A frame the tracker did follow keeps the track's answer, even when that is null.
  async function poseOrSearch(Pose, store, t) {
    var kps = await Pose.poseAt(store, t);
    if (kps) return kps;
    var c = Pose.tracked(store);
    var i = typeof store.indexAt === 'function' ? store.indexAt(t) : -1;
    if (!c || !c.frames || !c.frames[i] || c.frames[i].roi) return null;
    return Pose.poseAt(store, t, { search: true });
  }

  // Resolves with promise's value (a rejection resolves with undefined), polling checkCancel
  // every pollMs while it waits; rejects with whatever checkCancel throws.
  function waitFor(promise, checkCancel, pollMs) {
    return new Promise(function (resolve, reject) {
      var done = false, iv = null;
      function fin(f, v) { if (done) return; done = true; if (iv) clearInterval(iv); f(v); }
      Promise.resolve(promise).then(function (v) { fin(resolve, v); }, function () { fin(resolve, undefined); });
      if (typeof checkCancel === 'function') {
        iv = setInterval(function () { try { checkCancel(); } catch (e) { fin(reject, e); } }, pollMs > 0 ? pollMs : 200);
      }
    });
  }

  // trackClip pacing. Phones pause 60 ms every 10 model calls, as v1's phone scan did, to limit
  // thermal throttling; elsewhere trackClip's default 0 ms yields.
  function trackPacing(isMobile) { return isMobile ? { yieldEvery: 10, pauseMs: 60 } : {}; }

  // The page functions scan-v2 replaces or wraps; types = {name: typeof name}. -> the names that
  // are not functions. Any one missing means the page changed under v2: nothing is replaced.
  var TARGETS = ['autoScanAll', 'analyzeCard', 'epReanalyze', 'analyzePoseAtT', 'normalizeAndRetry', 'initModel'];
  function missingTargets(types) {
    return TARGETS.filter(function (n) { return !types || types[n] !== 'function'; });
  }

  // ?detector=v1: the page URL's query asks for the previous detection.
  function wantsV1(search) { return /(?:^|[?&])detector=v1(?:&|$)/.test(String(search || '')); }
  // The detection one scan runs: 'v1' only when the URL asks for it and the admin is signed in
  // (admin: the page's isAdmin(), the real account, so also while acting as an athlete).
  // Anyone else gets v2, whatever the link says.
  function scanDetectorFor(search, admin) { return admin === true && wantsV1(search) ? 'v1' : 'v2'; }

  // ── Scan details: each clip's speed and memory ──
  // For reading a scan's cost off the device it ran on. Shown on the page (numbersHtml) and copied
  // by its button (numbersText), never sent or saved. A clip goes by its slot, never by its
  // file name, which can be a runner's name.
  function numOr(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
  function escHtml(v) {
    return String(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  // The numbers of one scanned clip. store: its FrameStore store; diag: trackClip's, or null when
  // tracking did not finish; scanMs: the clip's whole scan (tracking, posing, phase picking,
  // previews; not its capture, and not a phone's cool-down between clips); mem: tf.memory() as
  // that scan ended, or null.
  function clipNumbers(view, store, diag, scanMs, mem) {
    var ms = (diag && diag.ms) || {}, n = store && store.ok ? store.frameCount() : 0, dur = numOr(store && store.duration);
    return {
      view: view, frames: n, durationS: dur, storedFps: n && dur > 0 ? n / dur : null,
      captureMs: numOr(store && store.extractMs), tries: (store && store.load && store.load.tries) || 1,
      tracked: !!(diag && diag.ms), trackPoseMs: numOr(ms.total), checkMs: numOr(ms.pre), trackMs: numOr(ms.localise), poseMs: numOr(ms.pose),
      msPerFrame: numOr(diag && diag.msPerFrame), scanMs: numOr(scanMs), reused: false,
      backend: (diag && diag.backend) || null, poseModel: (diag && diag.model) || null, trackModel: (diag && diag.trackModel) || null,
      fellBack: !!(diag && diag.trackFallback),
      storedBytes: numOr(store && store.bytes), tfBytes: numOr(mem && mem.numBytes), gpuBytes: numOr(mem && mem.numBytesInGPU)
    };
  }
  function tenths(ms) { return ms == null ? '?' : (ms / 1000).toFixed(1); }
  function secs(ms) { return ms == null ? '?' : tenths(ms) + ' s'; }
  function megs(b) { return b == null ? '?' : (b / 1048576).toFixed(1) + ' MB'; }
  function modelName(m) { return m ? m.charAt(0).toUpperCase() + m.slice(1) : '?'; }
  // One clip's numbers in words: [{label, value, warn}], the same for the page and the copied text.
  function numberItems(c) {
    if (!c.frames) return [{ label: 'Frames', value: 'none loaded', warn: true }];
    var out = [];
    function add(label, value, warn) { out.push({ label: label, value: value, warn: !!warn }); }
    add('Length', secs(c.durationS == null ? null : c.durationS * 1000));
    add('Frames kept', c.frames + (c.storedFps == null ? '' : ' (' + c.storedFps.toFixed(1) + ' fps)'));
    add('Capture', secs(c.captureMs) + (c.tries > 1 ? ' (try ' + c.tries + ' only)' : ''));
    add('Whole scan', secs(c.scanMs) + (c.reused ? ' (first scan; this one reused its poses)' : ''));
    if (c.tracked) {
      add('Track and pose', secs(c.trackPoseMs));
      add('Per frame', c.msPerFrame == null ? '?' : Math.round(c.msPerFrame) + ' ms');
      add('Check + track + pose', tenths(c.checkMs) + ' + ' + tenths(c.trackMs) + ' + ' + tenths(c.poseMs) + ' s');
      add('Models', 'track ' + modelName(c.trackModel) + (c.fellBack ? ' (fell back)' : '') + ', pose ' + modelName(c.poseModel), c.fellBack);
      add('Backend', c.backend || 'unknown', c.backend !== 'webgl');
    } else add('Track and pose', 'did not finish', true);
    add('Stored frames', megs(c.storedBytes));
    add('TF.js memory', megs(c.tfBytes) + (c.gpuBytes == null ? '' : ' (' + megs(c.gpuBytes) + ' on the GPU)'));
    return out;
  }
  // device: {phone: the page's IS_MOBILE_RUNNER, caps: its FRAME_STORE_OPTS}
  function deviceWords(device) {
    var o = (device && device.caps) || {};
    return { kind: device && device.phone ? 'phone' : 'desktop',
      caps: 'up to ' + (o.maxDim || '?') + ' px, ' + (o.maxFps || '?') + ' fps, ' + (o.maxFrames || '?') + ' frames a clip' };
  }
  var MEMORY_NOTE = 'Stored frames and TF.js memory are two parts of what this page uses, not its total memory.';
  // Scan details' block: the device, each clip, the copy button. '' with no clips.
  function numbersHtml(device, clips) {
    if (!clips || !clips.length) return '';
    var d = deviceWords(device), group = '<div class="ss-items" style="row-gap:4px;margin-top:8px;padding-top:8px;border-top:1px solid var(--border)">';
    function item(label, value, warn) {
      return '<span class="ss-item' + (warn ? ' warn' : '') + '">' + escHtml(label) + ': <strong>' + escHtml(value) + '</strong></span>';
    }
    return group + item('Device', d.kind) + item('Caps', d.caps) + '</div>' +
      clips.map(function (c) {
        return group + '<span class="ss-item" style="flex-basis:100%"><strong>' + escHtml(VIEW_LABEL[c.view] || c.view) + ' clip</strong></span>' +
          numberItems(c).map(function (x) { return item(x.label, x.value, x.warn); }).join('') + '</div>';
      }).join('') +
      group + '<span class="ss-item" style="flex-basis:100%">' + escHtml(MEMORY_NOTE) + '</span>' +
      '<button type="button" class="esl-btn esl-btn--sm esl-btn--outline" id="btn-copy-numbers">Copy numbers</button></div>';
  }
  // The same numbers as plain text, for the copy button.
  function numbersText(device, clips) {
    var d = deviceWords(device), lines = ['esFormLab scan numbers', 'Device: ' + d.kind, 'Caps: ' + d.caps];
    (clips || []).forEach(function (c) {
      lines.push('', (VIEW_LABEL[c.view] || c.view) + ' clip');
      numberItems(c).forEach(function (x) { lines.push(x.label + ': ' + x.value); });
    });
    return lines.concat('', MEMORY_NOTE).join('\n');
  }

  var core = {
    SIDE_KEYS: SIDE_KEYS, FB_KEYS: FB_KEYS, LEG_PAIRS: LEG_PAIRS, ARM_PAIRS: ARM_PAIRS, toDetectFrames: toDetectFrames, legSwapAt: legSwapAt,
    relabelLegs: relabelLegs, relabelArms: relabelArms, relabelPose: relabelPose, scaleKps: scaleKps, mapPicks: mapPicks, fpsOf: fpsOf,
    stepInfo: stepInfo, viewWarnings: viewWarnings, wrongView: wrongView, rollOf: rollOf, hintsOf: hintsOf, hintsAt: hintsAt,
    poseOrSearch: poseOrSearch, waitFor: waitFor, trackPacing: trackPacing, TARGETS: TARGETS, missingTargets: missingTargets,
    wantsV1: wantsV1, scanDetectorFor: scanDetectorFor,
    clipNumbers: clipNumbers, numberItems: numberItems, numbersHtml: numbersHtml, numbersText: numbersText
  };
  // EslScanV2.hintsFor when v2 is not running: nothing known
  function noHints() { return {}; }
  if (typeof document === 'undefined') return { _core: core, hintsFor: noHints };

  // ── browser part ───────────────────────────────────────────────────────
  /* global videoEls, phases, detector, scanDetector, scanDetectorPromise, PHASE_DEFS, IS_MOBILE_RUNNER, FRAME_STORE_OPTS, LOAD_BAR_PCT,
     getVideoFrame, isSideView, drawMiniSkeleton, eflCheckCancel, pushScanWarning, clearScanWarnings, initPhases,
     eflClipLoadWarnings, eflClipLoadDetail, eflPlaysHevc,
     applyStanceFrame, showScanWarningsSummary, buildPhaseGroups, buildSummaryTable, analyzeCard, selectedSex,
     eflSyncWalkthroughLine, isViewingSaved, eflTourDone, startTour, scanInProgress, eflTfScopeOpen, tf,
     EslPoseV2, EslGaitEvents, initModel, epReanalyze, analyzePoseAtT, normalizeAndRetry, epAnalyzing, expandKey,
     epCurrentT, getVideoKeyForPhase, eflNoFront, uploadedFiles, eflActivePhaseDefs, eflClipRoll, isAdmin, eflEnsureModel,
     eflScanAt, eflClipFailed */

  // ?detector=v1 in the page URL: the previous detection (still in the main page's code), for
  // the admin's comparisons. Who is signed in is known only after this script loads, so each
  // scan decides (autoScanAll below, scanDetectorFor); for anyone but the admin the switch
  // does nothing.
  var loadSearch = '';   // the page URL's query when it loaded (the page later drops ?code= and ?paid=)
  try { loadSearch = String((typeof location !== 'undefined' && location.search) || ''); } catch (e) {}
  var wantV1 = wantsV1(loadSearch);

  // Replace all of the page's functions or none: if one is gone (renamed in the main page after
  // this page was built), the page stays v1 throughout and says so.
  var missing = missingTargets({
    autoScanAll: typeof autoScanAll, analyzeCard: typeof analyzeCard, epReanalyze: typeof epReanalyze,
    analyzePoseAtT: typeof analyzePoseAtT, normalizeAndRetry: typeof normalizeAndRetry, initModel: typeof initModel
  });
  if (missing.length) {
    console.error('[esfl v2] NOT ACTIVE: the page no longer has ' + missing.join(', ') + '; the page runs v1 detection. Run node esformlab/v2/build-page.js to see what changed.');
    try { document.title = '[v2 NOT ACTIVE] ' + document.title; } catch (e) {}
    return { _core: core, active: false, inactive: missing, hintsFor: noHints, detectorUsed: function () { return 'v1'; } };
  }

  var byStore = new WeakMap();   // store -> {frames, diag, gait, legSwap, armSwap, posed, hints} of its last scan
  var canvasCtx = new WeakMap(); // canvas -> {key, t}: which phase and time the canvas was drawn from
  var anonCtx = null;            // {key, t} of the analyzePoseAtT call in flight (its canvas is private)
  var realDetector = null;
  // The detection behind the phases on screen: 'v2', or 'v1' after an admin's ?detector=v1 scan
  // (until the next scan). Under 'v1' the proxy passes every call to Thunder and there are no hints.
  var scanMode = 'v2';

  // This scan's detection (scanDetectorFor), with the banner that says when it is the previous one.
  function chooseScanMode() {
    var admin = false;
    try { admin = wantV1 && typeof isAdmin === 'function' && isAdmin() === true; } catch (e) {}
    scanMode = scanDetectorFor(loadSearch, admin);
    if (wantV1) {
      console.log(scanMode === 'v1' ? '[esfl v2] ?detector=v1 (admin): running the previous detection'
        : '[esfl v2] ?detector=v1 is for the admin only: running v2');
    }
    showV1Banner(scanMode === 'v1');
    return scanMode;
  }
  // A warning callout at the top of the page while a v1 scan's phases are on screen.
  function showV1Banner(on) {
    try {
      var el = document.getElementById('efl-v1-banner');
      if (!on) { if (el) el.style.display = 'none'; return; }
      if (!el) {
        var host = document.getElementById('main') || document.body;
        if (!host || typeof document.createElement !== 'function') return;
        el = document.createElement('div');
        el.id = 'efl-v1-banner';
        el.className = 'esl-callout esl-callout--warn';
        el.setAttribute('role', 'status');
        el.style.margin = '12px auto';
        el.style.maxWidth = '960px';
        el.innerHTML = '<p class="esl-callout-title">Previous detection (?detector=v1, admin only)</p>' +
          'The last scan on this page ran the retired v1 detection, not v2. Its phases, metrics and report are v1’s, ' +
          'and an analysis saved from it records detector: v1. Remove ?detector=v1 from the URL and re-scan for v2.';
        host.insertBefore(el, host.firstChild);
      }
      el.style.display = '';
    } catch (e) {}
  }

  function labelsByKey() {
    var o = {};
    PHASE_DEFS.forEach(function (d) { o[d.key] = d.label; });
    return o;
  }
  function viewOfKey(key) {
    var d = PHASE_DEFS.filter(function (p) { return p.key === key; })[0];
    return d ? d.videoKey : null;
  }
  function isCancel(e) { return !!(e && e.eflCancelled); }

  // The tracked pose for (phase key, t), legs and upper body relabelled, in stored-frame pixels;
  // null if none.
  async function poseFor(key, t) {
    var view = viewOfKey(key);
    var store = view && videoEls[view];
    if (!store || !store.ok) return null;
    var kps = await poseOrSearch(EslPoseV2, store, t);
    if (!kps) return null;
    var st = byStore.get(store);
    var i = store.indexAt(t);
    return relabelPose(kps, st ? legSwapAt(st.legSwap, i) : false, st ? legSwapAt(st.armSwap, i) : false);
  }

  // EslScanV2.hintsFor(videoKey, t): what the metric code may use about the clip in that slot
  // ('side' | 'front' | 'back'), from its last scan: {facing: +1 | -1 | null, roll: degrees | null}
  // (hintsOf; with t, facing is that of the stored frame shown at t). {} when the clip has not
  // been scanned by v2, or its scan is stale (a new upload is a new store; its poses are cached
  // with the scan).
  function hintsFor(videoKey, t) {
    if (scanMode === 'v1') return {};
    var store = videoEls && videoEls[videoKey];
    var st = store ? byStore.get(store) : null;
    if (!st || !st.hints) return {};
    var cached = EslPoseV2.tracked(store);
    if (!cached || cached.frames !== st.frames) return {};
    var i = typeof t === 'number' && isFinite(t) && typeof store.indexAt === 'function' ? store.indexAt(t) : -1;
    return hintsAt(st.hints, i);
  }

  // ── the detector proxy ──
  function makeProxy(real) {
    return {
      eslV2Proxy: true,
      get moveNetModel() { return real.moveNetModel; },
      reset: function () { if (real.reset) real.reset(); },
      dispose: function () { if (real.dispose) real.dispose(); },
      estimatePoses: async function (input, cfg) {
        if (scanMode === 'v1') return real.estimatePoses(input, cfg);   // v1's own Thunder calls, as before v2
        var ctx = input && canvasCtx.get(input);
        if (!ctx && anonCtx && input && !(input.id)) ctx = anonCtx;
        if (!ctx) {
          // not one of the page's measuring canvases: a plain Thunder call, without the previous crop
          try { if (real.reset) real.reset(); } catch (e) {}
          return real.estimatePoses(input, cfg);
        }
        var view = viewOfKey(ctx.key), store = view && videoEls[view];
        var kps = null;
        try { kps = await poseFor(ctx.key, ctx.t); } catch (e) { console.warn('[esfl v2] pose at ' + ctx.key + ' ' + ctx.t + ':', e && e.message); }
        if (!kps || !store) return [];
        var sx = (input.width || store.videoWidth) / store.videoWidth, sy = (input.height || store.videoHeight) / store.videoHeight;
        if (sx !== 1 || sy !== 1) kps = scaleKps(kps, sx, sy);
        return [{ keypoints: kps, score: EslPoseV2.poseScore(kps) }];
      }
    };
  }
  function installProxy() {
    if (detector && !detector.eslV2Proxy) { realDetector = detector; detector = makeProxy(realDetector); }
  }

  // ── wrappers that record which (phase, time) a canvas shows ──
  var _initModel = initModel;
  var initPromise = null;   // the page's Thunder load (initModel), so the scan can wait for it
  initModel = function () {
    var p = (async function (self, args) { var r = await _initModel.apply(self, args); installProxy(); return r; })(this, arguments);
    initPromise = p;
    return p;
  };

  var _analyzeCard = analyzeCard;
  analyzeCard = function (key) {
    var c = document.getElementById('canvas-' + key), ph = phases[key];
    if (c && ph) canvasCtx.set(c, { key: key, t: ph.t });
    return _analyzeCard.apply(this, arguments);
  };
  var _epReanalyze = epReanalyze;
  epReanalyze = function () {
    if (!epAnalyzing && expandKey) {
      var c = document.getElementById('ep-canvas');
      if (c) canvasCtx.set(c, { key: expandKey, t: epCurrentT });
    }
    return _epReanalyze.apply(this, arguments);
  };
  var _analyzePoseAtT = analyzePoseAtT;
  analyzePoseAtT = async function (t, phaseKey) {
    var mine = { key: phaseKey, t: t };
    anonCtx = mine;
    try { return await _analyzePoseAtT.apply(this, arguments); }
    finally { if (anonCtx === mine) anonCtx = null; }
  };
  // the weak-pose retry poses a brightened copy of the canvas: same frame, same answer
  var _normalizeAndRetry = normalizeAndRetry;
  normalizeAndRetry = function (src) {
    var out = _normalizeAndRetry.apply(this, arguments);
    var ctx = src && canvasCtx.get(src);
    if (ctx && out) canvasCtx.set(out, ctx);
    else if (anonCtx && out) canvasCtx.set(out, anonCtx);
    return out;
  };

  // ── preview drawing on #scan-canvas (as v1: <= 400 px wide, small skeleton) ──
  var previewBusy = false;
  async function drawPreview(store, t, kps) {
    var sc = document.getElementById('scan-canvas');
    if (!sc || !store || !store.ok) return;
    var img = await getVideoFrame(store, t);
    if (!img) return;
    sc.width = Math.min(400, store.videoWidth || 400);
    sc.height = store.videoWidth > 0 ? Math.round(sc.width * store.videoHeight / store.videoWidth) : 225;
    var ctx = sc.getContext('2d');
    try { ctx.drawImage(img, 0, 0, sc.width, sc.height); } catch (e) { return; }
    if (kps) drawMiniSkeleton(ctx, kps, sc.width / store.videoWidth, sc.height / store.videoHeight);
  }

  // Track, pose and pick one clip. Returns {res, gait, picks: {key: {i, t, kps}}} or null when the
  // clip gives nothing (warnings pushed here). Cancel passes through.
  async function scanView(view, store, barStart, barEnd) {
    if (!store || !store.ok || !store.frameCount()) return null;
    var label = VIEW_LABEL[view];
    var bar = document.getElementById('scan-bar'), step = document.getElementById('scan-step'), lab = document.getElementById('scan-label');
    var times = store.times.slice();
    var prev = byStore.get(store), res = null;
    var cached = EslPoseV2.tracked(store);
    if (prev && cached && cached.frames === prev.frames) {
      res = prev;   // Re-scan of the same clip: the poses are the same, only the picking runs again
      bar.style.width = Math.round(barEnd) + '%';
    } else {
      var lastDraw = 0;
      try {
        res = await EslPoseV2.trackClip(store, Object.assign({
          model: 'thunder',
          checkCancel: eflCheckCancel,
          onProgress: function (f, text) {
            bar.style.width = Math.round(barStart + Math.max(0, Math.min(1, f)) * (barEnd - barStart)) + '%';
            var si = stepInfo(view, f, text, times);
            step.textContent = si.text;
            if (si.t != null) {
              lab.textContent = si.t.toFixed(2) + 's (' + view + ')';
              var now = Date.now();
              if (!previewBusy && now - lastDraw > 1000) {
                lastDraw = now; previewBusy = true;
                drawPreview(store, si.t, null).then(function () { previewBusy = false; }, function () { previewBusy = false; });
              }
            }
          }
        }, trackPacing(IS_MOBILE_RUNNER)));
      } catch (e) {
        if (isCancel(e)) throw e;
        eflCheckCancel();
        console.error('[esfl v2] ' + view + ' pose tracking failed:', e);
        pushScanWarning(e && e.eslModelError
          ? 'The pose model couldn’t load for the ' + view + ' clip — check your connection, then re-scan (or pick its frames by hand).'
          : 'The ' + view + ' clip couldn’t be scanned — pick its frames by hand, or re-scan.');
        if (e && e.eslModelError) eflClipFailed(view, 'model');   // the network's doing, not our code's
        else eflClipFailed(view, 'track', e);
        return null;
      }
    }
    eflCheckCancel();
    var frames = res.frames || [];
    var posed = frames.filter(function (f) { return !!f.kps; }).length;
    if (!posed) {
      pushScanWarning('No runner could be found in the ' + view + ' clip — pick its frames by hand, or film with the runner larger in the frame.');
      byStore.set(store, { frames: frames, diag: res.diag, gait: null, legSwap: null, armSwap: null, posed: 0, hints: null });
      return { res: res, gait: null, picks: null, posed: 0, n: frames.length };
    }
    step.textContent = view === 'side' ? 'Side view: finding foot-strikes, toe-offs and mid-stance...' : label + ' view: finding L and R mid-stance...';
    var gait = null;
    try {
      gait = EslGaitEvents.detect({
        view: view,
        meta: { fps: store.fps || fpsOf(times, 30), times: times, w: store.videoWidth, h: store.videoHeight },
        frames: toDetectFrames(frames),
        manifest: { view: view }
      });
    } catch (e) {
      console.error('[esfl v2] ' + view + ' gait events failed:', e);
      eflClipFailed(view, 'pick', e);
    }
    var legSwap = gait && gait.diag ? gait.diag.legSwap : null;
    var armSwap = gait && gait.diag ? gait.diag.armSwap || null : null;
    byStore.set(store, { frames: frames, diag: res.diag, gait: gait, legSwap: legSwap, armSwap: armSwap, posed: posed,
      hints: hintsOf(view, gait, frames, typeof eflClipRoll === 'function' ? eflClipRoll : null) });
    viewWarnings(view, res.diag, gait, labelsByKey()).forEach(pushScanWarning);
    var picks = {};
    var m = gait ? mapPicks(view, gait.phases, frames) : {};
    Object.keys(m).forEach(function (key) {
      var p = m[key];
      picks[key] = p ? { i: p.i, t: p.t, kps: relabelPose(frames[p.i].kps, legSwapAt(legSwap, p.i), legSwapAt(armSwap, p.i)) } : null;
    });
    // show one picked frame with its skeleton, as v1 left its last sample on the preview
    var show = picks.mid || picks[(FB_KEYS[view] || {}).l] || null;
    if (show) { try { await drawPreview(store, show.t, show.kps); } catch (e) {} }
    return { res: res, gait: gait, picks: picks, posed: posed, n: frames.length };
  }

  // ── Scan details' speed and memory numbers (clipNumbers) ──
  var numbersOf = new WeakMap();   // store -> the numbers of the scan that posed it
  function clock() { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }
  // scanView, timed; adds the clip's numbers to list. A re-scan that reused the clip's poses keeps
  // the numbers of the scan that made them.
  async function timedScan(list, view, store, barStart, barEnd) {
    var before = store ? byStore.get(store) : null, t0 = clock();
    eflScanAt('scan', view);
    var r = await scanView(view, store, barStart, barEnd), ms = clock() - t0;
    eflScanAt('scan');
    var nums = before && r && r.res === before ? numbersOf.get(store) : null;
    if (nums) nums = Object.assign({}, nums, { reused: true });
    else {
      nums = clipNumbers(view, store, r && r.res ? r.res.diag : null, ms, tfMemory());
      if (store) numbersOf.set(store, nums);
    }
    list.push(nums);
    return r;
  }
  function tfMemory() {
    try { return typeof tf !== 'undefined' && tf.memory ? tf.memory() : null; } catch (e) { return null; }
  }
  // Copy text to the clipboard; resolves true when it worked. The hidden textarea is for browsers
  // without the clipboard API or that refuse it (as site.js's copyPageLink).
  function copyText(text) {
    function byHand() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        ta.remove();
        return !!ok;
      } catch (e) { return false; }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, byHand);
    }
    return Promise.resolve(byHand());
  }
  function wireCopyNumbers(device, clips) {
    var btn = document.getElementById('btn-copy-numbers');
    if (!btn) return;
    btn.onclick = function () {
      return copyText(numbersText(device, clips)).then(function (ok) {
        btn.textContent = ok ? 'Copied' : 'Couldn’t copy';
        setTimeout(function () { btn.textContent = 'Copy numbers'; }, 2000);
      });
    };
  }

  // ── autoScanAll: v1's body, with the sampling and detection core replaced ──
  // (the admin's ?detector=v1 scans run the page's own v1 autoScanAll instead)
  var _autoScanAll = autoScanAll;
  autoScanAll = async function () {
    if (chooseScanMode() === 'v1') return _autoScanAll.apply(this, arguments);
    clearScanWarnings();
    // No front clip chosen: only the side and back clips are scanned (rescan comes here directly).
    eflNoFront = !uploadedFiles.front;
    // v2: wait for the page's Thunder, so pose-v2 reuses it instead of downloading a second copy
    // it would keep for the session. The page starts it on the first clip picked (eflEnsureModel);
    // start it here if it has not started.
    if (!detector && !initPromise && typeof eflEnsureModel === 'function') eflEnsureModel();
    if (!detector && initPromise) {
      var stepEl = document.getElementById('scan-step');
      if (stepEl) stepEl.textContent = 'Loading the pose model…';
      await waitFor(initPromise, eflCheckCancel, 200);
    }
    // Phones: the page's Lightning too (initModel starts it before Thunder resolves), before the
    // TF scope below opens, so its weights are not created inside it. pose-v2's waitModel waits
    // for the page's copy with Cancel and its timeout; a timeout is remembered there, so every
    // clip (and a rescan) tracks with Thunder at once instead of waiting again.
    if (IS_MOBILE_RUNNER && scanDetectorPromise && !scanDetector) {
      var stepL = document.getElementById('scan-step');
      if (stepL) stepL.textContent = 'Loading the pose model…';
      try { await EslPoseV2.waitModel(EslPoseV2.TRACK_MODEL, eflCheckCancel); }
      catch (e) { if (!e || !e.eslModelError) throw e; }
    }
    installProxy();
    var tfScopeOpen = false;
    var tfMemPre = 0;
    if (IS_MOBILE_RUNNER && typeof tf !== 'undefined' && tf.engine) {
      try {
        tfMemPre = (tf.memory && tf.memory().numBytes) || 0;
        tf.engine().startScope();
        tfScopeOpen = true;
        eflTfScopeOpen = true;
      } catch (e) {
        console.warn('[esfl] could not open tf scope:', e && e.message);
      }
    }
    var sideVid = videoEls.side;
    var frontVid = eflNoFront ? null : videoEls.front;   // null with no front clip
    var backVid = videoEls.back;

    // clips that loaded no frames, with the cause (no front clip: nothing to warn about; one
    // that was uploaded but failed to load still warns)
    var loadWarnings = eflClipLoadWarnings(eflPlaysHevc());
    loadWarnings.forEach(pushScanWarning);

    var sideDur = sideVid.duration;
    if (!isFinite(sideDur) || isNaN(sideDur) || sideDur <= 0) { await new Promise(function (r) { setTimeout(r, 500); }); sideDur = sideVid.duration; }
    if (!isFinite(sideDur) || isNaN(sideDur) || sideDur <= 0) sideDur = 30;

    initPhases(sideDur / 2);

    [['side', 'Side', sideVid], ['front', 'Front', frontVid], ['back', 'Back', backVid]].forEach(function (c) {
      var st = c[2];
      if (!st || !st.ok) return;
      var dur = st.duration;
      if (st.frameCount() < 45 || (isFinite(dur) && dur < 2)) {
        pushScanWarning('The ' + c[1].toLowerCase() + ' clip is very short (' + (isFinite(dur) ? dur : 0).toFixed(1) + ' s) — a few seconds of steady running gives the scan full strides to work with.');
      }
    });

    if (!eflNoFront) {
      var frontDur = frontVid.duration;
      if (!isFinite(frontDur) || isNaN(frontDur) || frontDur <= 0) frontDur = 30;
      phases.mid_front_l.t = frontDur * 0.35;
      phases.mid_front_r.t = frontDur * 0.65;
    }
    var backDur = backVid.duration;
    if (!isFinite(backDur) || isNaN(backDur) || backDur <= 0) backDur = 30;
    phases.mid_back_l.t = backDur * 0.35;
    phases.mid_back_r.t = backDur * 0.65;

    document.getElementById('scan-phase-list').innerHTML = eflActivePhaseDefs().map(function (p) {
      return '<div class="spl-item" id="spl-' + p.key + '"><div class="spl-dot"></div><span class="spl-name">' + p.label + '</span><span class="spl-time" id="spl-t-' + p.key + '">--</span></div>';
    }).join('');

    // ---- STEP 1: side clip (v2: every stored frame posed, then gait events) ----
    document.getElementById('scan-sub-text').textContent = 'Scanning side view for ' + PHASE_DEFS.filter(function (d) { return d.videoKey === 'side'; }).length + ' gait phases…';
    eflCheckCancel();
    var clipNums = [];   // each clip's speed and memory, for Scan details
    var side = await timedScan(clipNums, 'side', sideVid, LOAD_BAR_PCT, 75);
    var posesFound = side ? side.posed : 0;
    var N = side ? side.n : 0;
    if (side && side.posed) {
      // the facing check, on the runner's posed frames (v1 looked at its first pose)
      var sideDiag = side.gait && side.gait.diag, sideMain = sideDiag && sideDiag.tracks ? sideDiag.tracks.main : null;
      if (wrongView(side.res.frames, sideMain, isSideView)) {
        pushScanWarning('Most of the side clip’s poses look front- or back-facing — side-view angles need a dead-on side view.');
      }
    }
    if (side && side.picks) {
      SIDE_KEYS.forEach(function (key) {
        var p = side.picks[key];
        if (!p) return;
        phases[key].t = p.t;
        phases[key].kps = p.kps;
        phases[key].detected = true;
      });
    }

    eflCheckCancel();
    SIDE_KEYS.forEach(function (key) {
      var ph = phases[key]; var item = document.getElementById('spl-' + key); var tEl = document.getElementById('spl-t-' + key);
      if (!item || !tEl) return;
      if (ph && ph.detected) { item.classList.add('found'); tEl.textContent = ph.t.toFixed(2) + 's'; } else { item.classList.add('not-found'); tEl.textContent = 'manual'; }
    });

    if (IS_MOBILE_RUNNER) {
      document.getElementById('scan-sub-text').textContent = 'Brief cool-down between scans…';
      document.getElementById('scan-step').textContent = 'Pausing briefly between scans…';
      await new Promise(function (r) { setTimeout(r, 1500); });
    }

    // ---- STEPS 2 and 3: front and back clips (no front clip: the back scan fills 75-100%) ----
    var fbStages = eflNoFront ? [['back', backVid, 75, 100]] : [['front', frontVid, 75, 87], ['back', backVid, 87, 100]];
    for (var s = 0; s < fbStages.length; s++) {
      var view = fbStages[s][0];
      if (s > 0 && IS_MOBILE_RUNNER) {
        document.getElementById('scan-sub-text').textContent = 'Brief cool-down between scans…';
        document.getElementById('scan-step').textContent = 'Pausing briefly between scans…';
        await new Promise(function (r) { setTimeout(r, 1500); });
      }
      eflCheckCancel();
      document.getElementById('scan-sub-text').textContent = 'Scanning ' + view + ' view for L and R mid-stance frames...';
      document.getElementById('scan-bar').style.width = fbStages[s][2] + '%';
      var r = await timedScan(clipNums, view, fbStages[s][1], fbStages[s][2], fbStages[s][3]);
      var keys = FB_KEYS[view];
      applyStanceFrame(keys.l, r && r.picks ? r.picks[keys.l] : null);
      applyStanceFrame(keys.r, r && r.picks ? r.picks[keys.r] : null);
    }

    // Finalize (v1 from here on)
    document.getElementById('scan-bar').style.width = '100%';
    document.getElementById('scan-step').textContent = eflNoFront ? 'Done — side and back videos scanned' : 'Done — all 3 videos scanned';
    document.getElementById('scan-sub-text').textContent = 'Scan complete';

    var diag = document.getElementById('scan-diag'); diag.style.display = 'block';
    var fmtClip = function (v) { return v.ok ? (v.nativeWidth + 'x' + v.nativeHeight + (v.fps ? ' ' + v.fps + 'fps' : '')) : 'failed'; };
    diag.textContent = 'Side: ' + fmtClip(sideVid) + ' ' + sideDur.toFixed(1) + 's' + (eflNoFront ? '' : ' | Front: ' + fmtClip(frontVid)) + ' | Back: ' + fmtClip(backVid);

    var partial = [['Side', sideVid], ['Front', frontVid], ['Back', backVid]].filter(function (p) { return p[1] && p[1].ok && p[1].coverage < 0.9; });
    if (partial.length) {
      var partialMsg = 'Only part of the ' + partial.map(function (p) { return p[0].toLowerCase() + ' (' + Math.round(p[1].coverage * 100) + '% of frames)'; }).join(', ') +
        ' video could be loaded — re-exporting as H.264 .mp4 usually fixes this.';
      diag.innerHTML += '<br>&#9888; ' + partialMsg;
      pushScanWarning(partialMsg);
    }

    eflCheckCancel();
    await new Promise(function (r) { setTimeout(r, 700); });
    eflCheckCancel();
    document.getElementById('screen-scanning').style.display = 'none';
    document.getElementById('screen-phases').style.display = 'block';
    document.getElementById('btn-rescan').style.display = IS_MOBILE_RUNNER ? 'none' : 'inline-flex';
    var reviewActionsEl = document.getElementById('review-actions');
    if (reviewActionsEl) reviewActionsEl.style.display = IS_MOBILE_RUNNER ? 'none' : '';
    showScanWarningsSummary();
    var activeDefs = eflActivePhaseDefs();
    var detected = activeDefs.filter(function (d) { return phases[d.key] && phases[d.key].detected; }).length;
    var sb = document.getElementById('scan-summary-bar'); sb.style.display = 'flex';
    var sexInfo = selectedSex ? '<span class="ss-item ' + selectedSex + '">Ranges: <strong>' + selectedSex + '</strong></span>' : '<span class="ss-item">Ranges: <strong>default</strong></span>';
    var fmtDim = eflClipLoadDetail;
    var sideFailed = (sideVid.videoWidth || 0) === 0;
    var frontFailed = !eflNoFront && (frontVid.videoWidth || 0) === 0;
    var backFailed = (backVid.videoWidth || 0) === 0;
    var device = { phone: IS_MOBILE_RUNNER, caps: FRAME_STORE_OPTS };
    var ssWarn = sideFailed || frontFailed || backFailed || posesFound < 15;
    sb.innerHTML = '<details class="ss-details"' + (ssWarn ? ' open' : '') + '><summary>Scan details &middot; ' + detected + ' of ' + activeDefs.length + ' auto-detected' + (ssWarn ? ' &middot; <span class="ss-warn-flag">check these</span>' : '') + '</summary><div class="ss-items">' +
      '<span class="ss-item ' + (sideFailed ? 'warn' : '') + '">Side: <strong>' + fmtDim(sideVid) + '</strong></span>' +
      (eflNoFront ? '' : '<span class="ss-item ' + (frontFailed ? 'warn' : '') + '">Front: <strong>' + fmtDim(frontVid) + '</strong></span>') +
      '<span class="ss-item ' + (backFailed ? 'warn' : '') + '">Back: <strong>' + fmtDim(backVid) + '</strong></span>' +
      '<span class="ss-item">Duration: <strong>' + sideDur.toFixed(1) + 's</strong></span>' +
      '<span class="ss-item ' + (posesFound < 15 ? 'warn' : '') + '">Side poses: <strong>' + posesFound + '/' + N + '</strong></span>' +
      '<span class="ss-item">Auto-detected: <strong>' + detected + '/' + activeDefs.length + '</strong></span>' + sexInfo + '</div>' + numbersHtml(device, clipNums) + '</details>';
    if (loadWarnings.length) {
      sb.innerHTML += '<span class="ss-item warn" style="flex-basis:100%">&#9888; ' + loadWarnings.join(' ') + '</span>';
    }
    wireCopyNumbers(device, clipNums);   // after the last write to sb.innerHTML, which would drop the handler
    buildPhaseGroups(); buildSummaryTable();
    for (var di = 0; di < activeDefs.length; di++) {
      var dKey = activeDefs[di].key;
      eflScanAt('cards', activeDefs[di].videoKey);   // the review screen is up: a failure keeps it
      if (phases[dKey] && phases[dKey].detected) await analyzeCard(dKey);
    }
    if (tfScopeOpen) {
      try {
        var tfMemBefore = (tf.memory && tf.memory().numBytes) || 0;
        tf.engine().endScope();
        eflTfScopeOpen = false;
        var tfMemAfter = (tf.memory && tf.memory().numBytes) || 0;
        console.log('[esfl] tf memory bytes  pre-scan=' + tfMemPre + '  end-of-scan=' + tfMemBefore + '  after-cleanup=' + tfMemAfter);
      } catch (e) { console.warn('[esfl] tf scope close failed:', e && e.message); }
    }
    eflSyncWalkthroughLine();
    if (!isViewingSaved && !eflTourDone()) {
      setTimeout(function () { startTour(); }, 600);
    }
    scanInProgress = false;
  };

  return {
    _core: core,
    active: true,
    poseFor: poseFor,
    hintsFor: hintsFor,
    lastScan: function (view) { var s = videoEls[view]; return s ? byStore.get(s) || null : null; },
    detectorUsed: function () { return scanMode; },
    realDetector: function () { return realDetector; }
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EslScanV2;
