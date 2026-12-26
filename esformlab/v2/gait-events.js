// ==============================================================
//  esFormLab v2 -- gait events from per-frame pose (EslGaitEvents)
// ==============================================================
//
// Picks the gait-phase frames of one clip from per-frame MoveNet keypoints:
//
//   side view:        l_foot, r_foot  (foot strike of each leg: the frame where the foot first
//                                      FULLY contacts the ground; see C.LOAD_DELAY)
//                     l_toe,  r_toe   (toe-off of each leg)
//                     mid             (mid-stance)
//   front/back view:  l, r            (mid-stance of each leg)
//
// EslGaitEvents.detect(input) -> { phases, contacts, diag }
//
//   input = { view: 'side'|'front'|'back',
//             meta: { fps, times, w, h }          (w, h = frame size in pixels)
//             frames: [{ i, t, dup, trk, cut, kps: [[x, y, score] x17] | null }],
//             manifest: { view } }                (view is read from here if input.view is absent)
//
//   frames is every stored frame in order; i is the frame index the picks are
//   reported in, t its time in seconds, dup true when the picture repeats the
//   previous one (screen recordings, slow-motion exports). kps is MoveNet's 17
//   keypoints in pixels (BlazePose's 33 are accepted too) or null when no pose.
//   trk (optional) is pose-v2's track number of the person posed in that frame
//   (null without a pose) and cut (optional) marks the first frame after a scene
//   cut: each run of one track is analysed on its own (see segmentSeries).
//
//   diag, side view:  facing 'left'|'right' and dir -1|+1 (the runner's track; +1 = moving
//                     toward image +x), facingAt (the same per input frame: each track or pass
//                     its own), legSwap (per input frame: the frame's leg labels were found on
//                     the wrong legs), armSwap (all false), confidence ({key: number, or null when
//                     the pick was placed from the other steps}), tracks ({main, count}: the
//                     runner's track and the posed frames of each), pickTrk ({key: track of the
//                     pick's frame}), legsCoincide ({leg, keys}: picks that may show the other leg
//                     because the far leg looks hidden; else null), coincide (share of contacts
//                     with a twin on the other leg) and twinned ({left, right}: contacts with a
//                     twin, per leg; legsCoincide needs C.COINCIDE_SHARE and C.COINCIDE_MIN on
//                     each leg), swaps, spikes, P.
//   diag, front/back: facing 'toward'|'away', legSwap and armSwap (per input frame: hips, knees,
//                     ankles / shoulders, elbows, wrists, eyes, ears relabelled into anatomical
//                     order), confidence, tracks, pickTrk, mirrored, mirrorShare (share of the
//                     runner's frames whose legs were relabelled, or null; above one half the
//                     clip looks like the other view), mids, P.
//
// Nothing else is known. The runner's facing direction is inferred here, per
// track. Leg identity is MoveNet's own left/right labels: in a side view the
// labels the majority of frames carry are kept, and only the frames where they
// jump to the other leg are repaired (continuity, see repairLegs); nothing
// decides which leg is near the camera. In front/back views the labels are put
// into anatomical order for the view, hips and legs separately from shoulders,
// arms and face (fixMirror). The method is purely kinematic (no learned model):
// side-view contacts come from the turning points of each ankle's forward/
// backward position relative to the hips plus fixed time offsets; front/back
// mid-stance from the trunk's vertical bounce. Classic browser script, no
// dependencies, no DOM; node loads it through module.exports for the tests.
var EslGaitEvents = (function () {
  'use strict';

  // ════════════════════════════════════════════════════════════════
  //  Shared numerics. Plain functions on arrays.
  // ════════════════════════════════════════════════════════════════

  // MoveNet keypoint indices used here.
  var KP = { nose: 0, lEar: 3, rEar: 4, lSh: 5, rSh: 6, lHip: 11, rHip: 12, lKnee: 13, rKnee: 14, lAnk: 15, rAnk: 16 };
  // The same joints in BlazePose's 33-point layout.
  var KP33 = { nose: 0, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnk: 27, rAnk: 28 };

  function finiteOnly(a) { return a.filter(function (v) { return v != null && isFinite(v); }); }
  function median(a) {
    var b = finiteOnly(a).sort(function (x, y) { return x - y; });
    if (!b.length) return null;
    var m = b.length >> 1;
    return b.length % 2 ? b[m] : 0.5 * (b[m - 1] + b[m]);
  }
  function quantile(a, q) {
    var b = finiteOnly(a).sort(function (x, y) { return x - y; });
    if (!b.length) return null;
    var p = q * (b.length - 1), i = Math.floor(p), f = p - i;
    return i + 1 < b.length ? b[i] * (1 - f) + b[i + 1] * f : b[i];
  }
  function mean(a) { var s = 0, n = 0; for (var i = 0; i < a.length; i++) if (a[i] != null && isFinite(a[i])) { s += a[i]; n++; } return n ? s / n : null; }

  // Unique-frame series: drops duplicated pictures (a repeated picture carries no new motion and
  // would flatten velocities and shift extrema); keeps frames without pose as gaps (kps null).
  function uniqueFrames(frames) {
    var out = [];
    for (var i = 0; i < frames.length; i++) { var f = frames[i]; if (f.dup) continue; out.push(f); }
    return out;
  }

  // A keypoint, or null when its score is under the floor.
  function pt(k, j, minS) { return k && k[j] && k[j][2] >= (minS || 0) ? k[j] : null; }
  // Midpoint of two keypoints; its score is the weaker of the two.
  function mid2(a, b) { return a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.min(a[2], b[2])] : null; }

  // Time-windowed median of a series given times (null-tolerant). Used for the body scale, so a
  // single bad pose cannot change it. seg (optional): per-sample segment ids; a window then holds
  // only samples of the centre sample's segment.
  function medianFilterT(t, v, half, seg) {
    var out = new Array(v.length), lo = 0, hi = 0;
    for (var i = 0; i < v.length; i++) {
      while (t[lo] < t[i] - half - 1e-9) lo++;
      while (hi + 1 < v.length && t[hi + 1] <= t[i] + half + 1e-9) hi++;
      var w = [];
      for (var j = lo; j <= hi; j++) if (v[j] != null && (!seg || seg[j] === seg[i])) w.push(v[j]);
      out[i] = w.length ? median(w) : null;
    }
    return out;
  }

  // Local quadratic fit of v around index i using samples within +-half seconds; returns
  // {a,b,c} for v ~ a + b*(t-ti) + c*(t-ti)^2 or null. Locates an extremum between frames,
  // which matters at 15-30 fps where one frame is a large part of a stance.
  function quadFit(t, v, i, half, w) {
    var S = [0, 0, 0, 0, 0], T = [0, 0, 0], n = 0;
    function add(j) {
      if (v[j] == null) return;
      var x = t[j] - t[i], ww = w ? (w[j] || 0) : 1; if (!(ww > 0)) return;
      var p = 1;
      for (var k = 0; k < 5; k++) { S[k] += ww * p; if (k < 3) T[k] += ww * p * v[j]; p *= x; }
      n++;
    }
    var j;
    for (j = i; j >= 0 && t[i] - t[j] <= half + 1e-9; j--) add(j);
    for (j = i + 1; j < v.length && t[j] - t[i] <= half + 1e-9; j++) add(j);
    if (n < 3) return null;
    var M = [[S[0], S[1], S[2]], [S[1], S[2], S[3]], [S[2], S[3], S[4]]];
    var sol = solve3(M, T);
    return sol ? { a: sol[0], b: sol[1], c: sol[2], n: n } : null;
  }
  // 3x3 linear solve, Gauss-Jordan with partial pivoting; null when singular.
  function solve3(M, y) {
    var A = M.map(function (r, i) { return r.concat([y[i]]); });
    for (var c = 0; c < 3; c++) {
      var p = c, r;
      for (r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      if (Math.abs(A[p][c]) < 1e-12) return null;
      var tmp = A[c]; A[c] = A[p]; A[p] = tmp;
      for (r = 0; r < 3; r++) if (r !== c) { var f = A[r][c] / A[c][c]; for (var k = c; k < 4; k++) A[r][k] -= f * A[c][k]; }
    }
    return [A[0][3] / A[0][0], A[1][3] / A[1][1], A[2][3] / A[2][2]];
  }
  // Weighted least-squares line v ~ a + b*(t - t0) over index set idx.
  function lineFit(t, v, idx, t0, w) {
    var s0 = 0, s1 = 0, s2 = 0, y0 = 0, y1 = 0;
    for (var q = 0; q < idx.length; q++) {
      var j = idx[q]; if (v[j] == null) continue;
      var ww = w ? w[j] : 1, x = t[j] - t0;
      s0 += ww; s1 += ww * x; s2 += ww * x * x; y0 += ww * v[j]; y1 += ww * x * v[j];
    }
    var d = s0 * s2 - s1 * s1;
    if (s0 <= 0) return null;
    if (Math.abs(d) < 1e-12) return { a: y0 / s0, b: 0 };
    return { a: (y0 * s2 - y1 * s1) / d, b: (s0 * y1 - s1 * y0) / d };
  }

  // ════════════════════════════════════════════════════════════════
  //  Series: per unique frame, time, body scale, hip/shoulder centres,
  //  ankles and knees per MoveNet label, scores. Pure arrays.
  // ════════════════════════════════════════════════════════════════

  var MINS = 0.2; // keypoint score floor for use at all (scores are weights above this)

  function buildSeries(frames, meta) {
    var U = uniqueFrames(frames);
    var n = U.length;
    var S = { n: n, i: [], t: [], ok: [], has: [], trk: [], cut: [], hip: [], sh: [], ank: [[], []], knee: [[], []], hipL: [[], []], shL: [[], []],
      nose: [], ear: [[], []], trunk: [], core: [], w: meta.w, h: meta.h };
    var q;
    for (q = 0; q < n; q++) {
      var f = U[q], k = f.kps;
      S.i.push(f.i); S.t.push(f.t);
      S.has.push(!!k);
      S.trk.push(typeof f.trk === 'number' && isFinite(f.trk) ? f.trk : null);
      S.cut.push(!!f.cut);
      var ix = k && k.length === 33 ? KP33 : KP;
      var hip = k ? mid2(pt(k, ix.lHip, MINS), pt(k, ix.rHip, MINS)) : null;
      var sh = k ? mid2(pt(k, ix.lSh, MINS), pt(k, ix.rSh, MINS)) : null;
      // one hip/shoulder is enough in a side view (the far one is often hidden)
      if (k && !hip) hip = pt(k, ix.lHip, MINS) || pt(k, ix.rHip, MINS);
      if (k && !sh) sh = pt(k, ix.lSh, MINS) || pt(k, ix.rSh, MINS);
      S.hip.push(hip); S.sh.push(sh);
      S.ank[0].push(k ? k[ix.lAnk] : null); S.ank[1].push(k ? k[ix.rAnk] : null);
      S.knee[0].push(k ? k[ix.lKnee] : null); S.knee[1].push(k ? k[ix.rKnee] : null);
      S.hipL[0].push(k ? k[ix.lHip] : null); S.hipL[1].push(k ? k[ix.rHip] : null);
      S.shL[0].push(k ? k[ix.lSh] : null); S.shL[1].push(k ? k[ix.rSh] : null);
      S.nose.push(k ? k[ix.nose] : null);
      S.ear[0].push(k ? k[ix.lEar] : null); S.ear[1].push(k ? k[ix.rEar] : null);
      S.trunk.push(hip && sh ? Math.hypot(hip[0] - sh[0], hip[1] - sh[1]) : null);
      // core confidence: mean score of the shoulders, hips, knees and ankles (pose quality weight)
      var cs = 0, cn = 0;
      if (k) [ix.lSh, ix.rSh, ix.lHip, ix.rHip, ix.lKnee, ix.rKnee, ix.lAnk, ix.rAnk].forEach(function (j) { cs += k[j][2]; cn++; });
      S.core.push(cn ? cs / cn : 0);
      // a frame is usable when it has a pose with a hip and a shoulder centre
      S.ok.push(!!(k && hip && sh));
    }
    segmentSeries(S);
    // body scale: trunk length (shoulder centre to hip centre), median over +-0.25 s within the
    // segment; a gap takes the segment's next value (its last one at the segment's end), a segment
    // with no trunk at all the clip's median. Every distance below is in trunk lengths, so
    // thresholds do not depend on how far the runner is from the camera or on the video resolution.
    var tr = medianFilterT(S.t, S.trunk, 0.25, S.segs.length > 1 ? S.seg : null);
    var med = median(S.trunk);
    S.segs.forEach(function (g) {
      var last = null, j;
      for (j = g.a; j <= g.b; j++) if (tr[j] != null) last = tr[j];
      if (last == null) last = med;
      for (j = g.b; j >= g.a; j--) { if (tr[j] == null) tr[j] = last; else last = tr[j]; }
    });
    S.scale = tr;
    // effective frame interval: the median gap between unique frames (after duplicates are
    // dropped this is the real sampling interval, not 1/fps of the container)
    var dts = [];
    for (q = 1; q < n; q++) dts.push(S.t[q] - S.t[q - 1]);
    S.dt = median(dts) || 1 / (meta.fps || 30);
    return S;
  }

  // Segments. pose-v2 follows each person it finds as a track (frames[].trk 0, 1, ... in rank
  // order) and flags scene cuts (frames[].cut). One clip can hold the runner and someone else, the
  // runner's second pass (possibly the other way), or several shots of a montage. Each run of one
  // track with no cut inside is a segment, analysed on its own: its facing direction, leg
  // continuity, extrema, stride timing and trunk bounce never reach into another person, pass or
  // shot. A frame without pose belongs to the segment before it. Frames without trk (callers that
  // do not pass it) make one segment, as before tracks were read.
  // -> sets S.seg (segment id per unique frame) and S.segs [{a, b, trk}] (first/last index, track).
  function segmentSeries(S) {
    var seg = [], list = [], last = null;
    for (var q = 0; q < S.n; q++) {
      var tk = S.has[q] ? S.trk[q] : null;
      if (q === 0 || S.cut[q] || (tk != null && last != null && tk !== last)) list.push({ a: q, b: q, trk: tk });
      var g = list[list.length - 1];
      g.b = q;
      if (g.trk == null) g.trk = tk;
      if (tk != null) last = tk;
      seg.push(list.length - 1);
    }
    S.seg = seg; S.segs = list;
  }
  // quadFit weights that keep a local fit inside the segment of frame q (undefined with one segment)
  function segW(S, q) {
    if (S.segs.length < 2) return undefined;
    var g = S.seg[q];
    S.segWs = S.segWs || {};
    if (!S.segWs[g]) { var w = new Array(S.n); for (var j = 0; j < S.n; j++) w[j] = S.seg[j] === g ? 1 : 0; S.segWs[g] = w; }
    return S.segWs[g];
  }

  // The tracks in the clip and which one is the runner. pose-v2 ranks tracks by pose quality,
  // which favours a large, close person, so a passer-by near the camera can outrank the athlete;
  // the runner is instead the track posed in the most frames (ties: the lower track number).
  // Other tracks may be a second pass of the runner or someone else: their contacts and
  // mid-stances still compete, at OTHER_TRACK x their quality, so they are picked only when the
  // runner's own are missing or much worse. Each track's size term is measured against that
  // track's own large frames, so a bigger person does not outrank the runner by size.
  // -> {main: track | null, ids: [tracks with posed frames], count: {track: posed frames},
  //     w(trk): quality factor, ref(trk): reference body scale}
  function trackInfo(S) {
    var cnt = {}, ids = [], main = null, q;
    for (q = 0; q < S.n; q++) {
      var tk = S.has[q] ? S.trk[q] : null;
      if (tk == null) continue;
      if (!cnt[tk]) { cnt[tk] = 0; ids.push(tk); }
      cnt[tk]++;
    }
    ids.sort(function (a, b) { return a - b; });
    ids.forEach(function (id) { if (main == null || cnt[id] > cnt[main]) main = id; });
    var all = quantile(S.scale, 0.9), refs = {};
    if (ids.length > 1) ids.forEach(function (id) {
      var a = [];
      for (q = 0; q < S.n; q++) if (S.has[q] && S.trk[q] === id) a.push(S.scale[q]);
      refs[id] = quantile(a, 0.9);
    });
    return {
      main: main, ids: ids, count: cnt,
      w: function (tk) { return ids.length < 2 || tk == null || tk === main ? 1 : C.OTHER_TRACK; },
      ref: function (tk) { return ids.length > 1 && tk != null && refs[tk] != null ? refs[tk] : all; }
    };
  }
  // the track of the segment unique frame q belongs to
  function trkOf(S, q) { return S.segs[S.seg[q]].trk; }

  // ════════════════════════════════════════════════════════════════
  //  Side view: facing, leg identity repair, stride period, events,
  //  contact quality.
  // ════════════════════════════════════════════════════════════════

  // ---- constants (seconds, trunk lengths or fractions) ----
  var C = {
    MIN_ANK: 0.2,          // ankle score floor
    STRIDE_MIN: 0.45,      // plausible stride period (same leg), s
    STRIDE_MAX: 1.6,
    // The ankle's forward reach peaks at about touchdown and its backward reach at about toe-off;
    // the biases are the measured mean offsets of hand-labelled events from those extrema.
    STRIKE_BIAS: 0.01,     // tau_strike = time of max forward ankle reach (hip-relative) + bias, s
    TOE_BIAS: -0.054,      // tau_toeoff = time of max backward ankle reach + bias, s
    // Foot strike is reported as the moment the foot first FULLY contacts the ground, not the first
    // picture where the shoe seems to touch it: a shoe (thick-soled ones especially) can look
    // grounded a frame or two before it truly is. That is the owner's (a running coach's)
    // definition, and his elite reference ranges (overstriding and the other foot-strike metrics)
    // were measured on frames he picked that way, so a user's foot strike must be the same moment.
    // (The names tau_load / contacts[].load are historical: this is full contact, not load onset.)
    // Full-contact instant
    // tau_load = tau_strike + LOAD_DELAY, never later than mid-stance (load builds toward a peak at
    // mid-stance). tau_strike stays the first-contact estimate: stance windows, mid-stance, toe-off
    // and leg logic use it, and contacts[].strike reports it. On his own labelled clips his
    // foot-strike frames sit a median 0.075 s (spread 0.013 s) after tau_strike, about 50 ms after
    // the first picture with the foot down; delays of 0.065-0.075 s fit them equally well. A fixed
    // delay matched them more closely than a fraction of stance or any pose signal (knee starting
    // to flex, ankle stopping, hip dropping fastest).
    // SETTING: 0.065 s, which lands foot strike about 45 ms after the first picture with the foot
    // down. On his hand-picked frames it scores like 0.07 s (median offset 0 ms, within one frame 54
    // of 63), where the earlier setting (0.055 s, 2026-11-16) ran about 17 ms early (53 of 63).
    // 0.07 s itself makes a stride broken by a brief ankle-label swap win a pick in the synthetic
    // tests (gait-events.test.js, "lone twin"); 0.065 s passes them.
    LOAD_DELAY: 0.065,     // s after tau_strike
    EXT_HALF: 0.025,       // half-window of the local quadratic used for sub-frame extremum, s (>= 1.5 frames)
    FACING_SURE: 3,        // a segment's own facing vote counts from this size up (3 confident nose frames)
    OTHER_TRACK: 0.5,      // quality factor of contacts and mid-stances on a track other than the runner's (trackInfo)
    // A hidden far leg: where MoveNet puts both legs' labels on the near leg, the two legs' contacts
    // coincide, and the pick of one of them is a contact of the other leg. A contact has a twin when
    // the other leg has a contact in the same segment less than COINCIDE_T strides (at most
    // COINCIDE_MAX s) away, by first contact or else by toe-off: real legs alternate half a stride
    // apart. Only systematic twins mean a hidden leg: at least COINCIDE_SHARE of the clip's
    // contacts have one (a hidden leg gives about 1; the lab's normal side clips reach 0.4, see the
    // README), and at least COINCIDE_MIN on each leg (on a clip of two strides, 5-7 contacts, the
    // one pair a brief swap leaves already reaches the share). Then the confidence of a foot-strike
    // or toe-off pick whose contact has a twin is multiplied by COINCIDE_CONF (see twinPicks: when
    // both legs have such picks, only the weaker leg's). Otherwise the twins are lone ones: a brief
    // MoveNet label swap puts one spurious contact on the other leg's real one, and one of the two
    // is not that leg's contact. Both then count TWIN_PICK x as candidates (pickSide), so a leg
    // with a clean stride picks that.
    COINCIDE_T: 0.15,
    COINCIDE_MAX: 0.1,
    COINCIDE_SHARE: 0.5,
    COINCIDE_MIN: 2,
    COINCIDE_CONF: 0.25,
    TWIN_PICK: 0.5
  };

  // Facing vote over unique frames a..b: positive = the runner faces image right. Votes: nose ahead
  // of the hips, and the swing foot moving forward fast relative to the hips (swing is short and
  // fast, stance long and slow, so the hip-relative ankle velocity is skewed toward the running
  // direction).
  function facingVote(S, a, b) {
    var v = 0, w = 0, q;
    for (q = a; q <= b; q++) {
      var n = S.nose[q], h = S.hip[q], sc = S.scale[q];
      if (n && h && n[2] > 0.3) v += Math.max(-1, Math.min(1, (n[0] - h[0]) / (0.3 * sc))) * n[2];
    }
    // ankle relative velocity skewness (sign of the third moment)
    var m3 = 0;
    for (var leg = 0; leg < 2; leg++) for (q = a + 1; q <= b; q++) {
      var A = S.ank[leg][q], B = S.ank[leg][q - 1], h1 = S.hip[q], h0 = S.hip[q - 1];
      if (!A || !B || !h1 || !h0 || A[2] < C.MIN_ANK || B[2] < C.MIN_ANK) continue;
      var d = ((A[0] - h1[0]) - (B[0] - h0[0])) / S.scale[q] / (S.t[q] - S.t[q - 1]);
      m3 += d * d * d; w++;
    }
    var skew = w ? m3 / w : 0;
    // the skew vote weighs at least as much as 3 confident nose frames (10% of the frames on long
    // stretches), saturating at |skew| = 50 (trunk lengths/s)^3
    return v + (skew > 0 ? 1 : skew < 0 ? -1 : 0) * Math.max(3, 0.1 * (b - a + 1)) * Math.min(1, Math.abs(skew) / 50);
  }

  // Facing direction per unique frame: +1 = the runner faces image right. Each segment (one
  // track, no cut) takes its own vote, so a second pass the other way, or another shot, is not
  // read backwards; a segment whose own vote is weak takes the vote of the whole clip. With one
  // segment this is the clip's vote. -> {D: [+1|-1 per unique frame], dir: the clip's vote}
  function sideFacing(S) {
    var clip = facingVote(S, 0, S.n - 1), cdir = clip < 0 ? -1 : 1, D = new Array(S.n);
    S.segs.forEach(function (g) {
      var v = S.segs.length > 1 ? facingVote(S, g.a, g.b) : clip;
      g.dir = Math.abs(v) >= C.FACING_SURE ? (v < 0 ? -1 : 1) : cdir;
      for (var q = g.a; q <= g.b; q++) D[q] = g.dir;
    });
    return { D: D, dir: cdir };
  }

  // Leg identity: 2-state Viterbi over "MoveNet labels kept / swapped" with a continuity cost on the
  // hip-relative knee+ankle positions and a small prior for keeping MoveNet's own labels. In a side
  // view MoveNet often swaps left and right for a few frames when the legs cross; a leg cannot jump,
  // so the labelling that moves each leg least from frame to frame is taken. Frames found swapped
  // are relabelled here (ankle and knee). The prior keeps whichever labels most frames carry: a
  // clip that MoveNet labels the wrong way round from start to end stays that way (the facing
  // direction does not change the cost). Continuity is not carried across segments (another track,
  // pass or shot). D: facing per unique frame. Returns the swap count and the per-frame state
  // (1 = MoveNet's labels at that frame belong to the other leg).
  function repairLegs(S, D) {
    var n = S.n, INF = 1e18, q;
    function legPos(q, leg) {
      var h = S.hip[q], A = S.ank[leg][q], K = S.knee[leg][q], sc = S.scale[q], dir = D[q];
      if (!h || !A || !K || A[2] < C.MIN_ANK) return null;
      return [dir * (A[0] - h[0]) / sc, (A[1] - h[1]) / sc, dir * (K[0] - h[0]) / sc, (K[1] - h[1]) / sc];
    }
    function d2(a, b) { var s = 0; for (var k = 0; k < 4; k++) s += (a[k] - b[k]) * (a[k] - b[k]); return Math.sqrt(s); }
    // a swapped frame costs 0.35 (trunk lengths of movement): a swap is taken only when it saves more
    // leg movement than that
    var cost = [[0, 0.35]], back = [[0, 0]];
    var P = [[legPos(0, 0), legPos(0, 1)]];
    for (q = 1; q < n; q++) {
      P.push([legPos(q, 0), legPos(q, 1)]);
      var c = [INF, INF], b = [0, 0];
      for (var s = 0; s < 2; s++) {
        for (var r = 0; r < 2; r++) {
          // movement cost between consecutive frames when both legs are seen in both; a gap in
          // time is divided out so a missed frame does not look like a jump
          var tr = 0;
          var a0 = P[q - 1][r], a1 = P[q - 1][1 - r], b0 = P[q][s], b1 = P[q][1 - s];
          if (a0 && a1 && b0 && b1 && S.seg[q] === S.seg[q - 1]) {
            var dtq = Math.max(1, (S.t[q] - S.t[q - 1]) / S.dt);
            tr = (d2(a0, b0) + d2(a1, b1)) / dtq;
          }
          var v = cost[q - 1][r] + tr + (s ? 0.35 : 0);
          if (v < c[s]) { c[s] = v; b[s] = r; }
        }
      }
      cost.push(c); back.push(b);
    }
    var st = new Array(n);
    if (n) {
      st[n - 1] = cost[n - 1][0] <= cost[n - 1][1] ? 0 : 1;
      for (q = n - 1; q > 0; q--) st[q - 1] = back[q][st[q]];
    }
    var swaps = 0;
    for (q = 0; q < n; q++) if (st[q]) {
      swaps++;
      var t = S.ank[0][q]; S.ank[0][q] = S.ank[1][q]; S.ank[1][q] = t;
      t = S.knee[0][q]; S.knee[0][q] = S.knee[1][q]; S.knee[1][q] = t;
    }
    return { swaps: swaps, st: st };
  }

  // Stride period from the autocorrelation of the hip-relative ankle separation: the legs'
  // fore-aft separation repeats once per stride (one step of each leg).
  function stridePeriod(S, u) {
    var d = [], q;
    for (q = 0; q < S.n; q++) d.push(u[0][q] != null && u[1][q] != null ? u[0][q] - u[1][q] : null);
    var m = mean(d); if (m == null) return 0.7;   // no data: a typical running stride, s
    var best = null, bestR = -2;
    for (var lagT = C.STRIDE_MIN; lagT <= C.STRIDE_MAX; lagT += S.dt / 2) {
      var lag = Math.round(lagT / S.dt), s = 0, s1 = 0, s2 = 0, cnt = 0;
      for (q = 0; q + lag < S.n; q++) {
        if (d[q] == null || d[q + lag] == null || S.seg[q] !== S.seg[q + lag]) continue;
        s += (d[q] - m) * (d[q + lag] - m); s1 += (d[q] - m) * (d[q] - m); s2 += (d[q + lag] - m) * (d[q + lag] - m); cnt++;
      }
      if (cnt < 8) continue;   // too few overlapping samples for a correlation
      var r = s / Math.sqrt(s1 * s2 + 1e-12);
      if (r > bestR + 1e-9) { bestR = r; best = lag * S.dt; }
      // first strong peak wins (avoid multiples of the period)
      if (bestR > 0.5 && r < bestR - 0.3) break;
    }
    return best || 0.7;
  }

  // Sub-frame extremum of v near index q (sign +1 max, -1 min): the vertex of a local quadratic
  // (fitted inside q's segment), accepted only when the parabola opens the right way and the vertex
  // is within one frame.
  function refineExt(S, v, q, sign) {
    var f = quadFit(S.t, v, q, Math.max(C.EXT_HALF, 1.6 * S.dt), segW(S, q));
    var ts = S.t[q];
    if (f && sign * f.c < 0) { var o = -f.b / (2 * f.c); if (Math.abs(o) <= S.dt) ts += o; }
    return ts;
  }

  // Local extrema of v: a sample that is the extreme within +-half seconds of its segment, with at
  // least one sample on each side (an extremum at a gap, a segment edge or the clip edge may be a
  // cut-off slope, not a turning point). Of equal samples the later one wins: an earlier sample
  // must be beaten (>), a later one only equalled (>=), to rule the sample out.
  function extrema(S, v, sign, half) {
    var out = [];
    for (var q = 0; q < S.n; q++) {
      if (v[q] == null) continue;
      var ok = true, nl = 0, nr = 0, k, g = S.seg[q];
      for (k = q - 1; k >= 0 && S.seg[k] === g && S.t[q] - S.t[k] <= half; k--) if (v[k] != null) { nl++; if (sign * v[k] > sign * v[q]) { ok = false; break; } }
      if (!ok) continue;
      for (k = q + 1; k < S.n && S.seg[k] === g && S.t[k] - S.t[q] <= half; k++) if (v[k] != null) { nr++; if (sign * v[k] >= sign * v[q]) { ok = false; break; } }
      if (!ok || nl < 1 || nr < 1) continue;
      out.push({ q: q, ts: refineExt(S, v, q, sign), v: v[q] });
    }
    return out;
  }

  // Single-frame ankle outliers (a label jumping onto the other foot or the background for one frame):
  // the hip-relative ankle is more than 0.5 trunk lengths from the mean of its two neighbours while the
  // neighbours agree with each other. Such a point is dropped (null), not moved.
  function dropSpikes(S) {
    var dropped = 0;
    for (var leg = 0; leg < 2; leg++) {
      var rel = [], q;
      for (q = 0; q < S.n; q++) {
        var A = S.ank[leg][q], h = S.hip[q];
        rel.push(A && h && A[2] >= C.MIN_ANK ? [(A[0] - h[0]) / S.scale[q], (A[1] - h[1]) / S.scale[q]] : null);
      }
      for (q = 1; q < S.n - 1; q++) {
        var a = rel[q - 1], b = rel[q], c = rel[q + 1];
        if (!a || !b || !c || S.seg[q - 1] !== S.seg[q] || S.seg[q + 1] !== S.seg[q]) continue;
        var mx = 0.5 * (a[0] + c[0]), my = 0.5 * (a[1] + c[1]);
        var dev = Math.hypot(b[0] - mx, b[1] - my), spread = Math.hypot(a[0] - c[0], a[1] - c[1]);
        if (dev > 0.5 && dev > 1.5 * spread) { S.ank[leg][q] = null; dropped++; }
      }
    }
    return dropped;
  }

  // Side-view contacts. Each leg's hip-relative forward ankle position u (in trunk lengths,
  // positive = ahead of the hips in the running direction) swings between a forward maximum at
  // touchdown and a backward minimum at toe-off. A contact = a maximum (strike) paired with the next
  // minimum (toe-off) of the same leg in the same segment. Nothing else marks contact (no ground
  // line, no foot speed): the event times are those turning points plus fixed offsets (C).
  function detectSide(S) {
    var fc = sideFacing(S), D = fc.D;
    var rep = repairLegs(S, D);
    var spikes = dropSpikes(S);
    var T = trackInfo(S);
    var u = [[], []], sc = S.scale, leg, q, j;
    for (leg = 0; leg < 2; leg++) for (q = 0; q < S.n; q++) {
      var A = S.ank[leg][q], h = S.hip[q];
      u[leg].push(A && h && A[2] >= C.MIN_ANK ? D[q] * (A[0] - h[0]) / sc[q] : null);
    }
    var P = stridePeriod(S, u);
    var contacts = [];
    for (leg = 0; leg < 2; leg++) {
      // extrema at least a quarter stride apart: the forward and backward turning points of one leg
      // are about half a stride apart, so a quarter-stride window keeps one of each per swing
      var mx = extrema(S, u[leg], 1, 0.25 * P), mn = extrema(S, u[leg], -1, 0.25 * P);
      for (var k = 0; k < mx.length; k++) {
        var m = mx[k], nx = null;
        for (j = 0; j < mn.length; j++) if (mn[j].q > m.q) { nx = S.seg[mn[j].q] === S.seg[m.q] ? mn[j] : null; break; }
        var c = { leg: leg, tS: m.ts + C.STRIKE_BIAS, qS: m.q, amp: null };
        // the next minimum is this contact's toe-off when it comes within 3/4 of a stride and before
        // the leg's next forward maximum (a stance is shorter than a stride; past the next maximum it
        // belongs to the next contact). amp = the reach from front to back, in trunk lengths.
        if (nx && nx.ts - m.ts < 0.75 * P && (k + 1 >= mx.length || nx.q < mx[k + 1].q)) { c.tT = nx.ts + C.TOE_BIAS; c.qT = nx.q; c.amp = m.v - nx.v; }
        c.tL = loadTime(c.tS, c.tT != null && c.tT > c.tS ? c.tT - c.tS : null);
        contacts.push(c);
      }
      // a toe-off whose strike lies before the clip/visible part
      for (j = 0; j < mn.length; j++) {
        var qT = mn[j].q;
        var used = contacts.some(function (c) { return c.leg === leg && c.qT === qT; });
        if (!used) contacts.push({ leg: leg, tS: null, qS: null, tT: mn[j].ts + C.TOE_BIAS, qT: qT, amp: null });
      }
    }
    // quality of each contact: ankle and core keypoint confidence over the contact (+-2 frames),
    // the runner's size in the picture (squared: a small, far runner is much less reliable; against
    // the large frames of the contact's own track), the swing amplitude relative to the clip's
    // median (a short swing is often a mis-tracked or hidden leg; 0.7 when the contact has no
    // toe-off to measure it), the distance of the legs from the picture border (squared), and
    // OTHER_TRACK when the contact is not on the runner's track (trackInfo).
    var amps = contacts.map(function (c) { return c.amp; });
    var medAmp = median(amps) || 1;
    contacts.forEach(function (c) {
      var qs = [c.qS, c.qT].filter(function (v) { return v != null; });
      var qa = Math.min.apply(null, qs), qb = Math.max.apply(null, qs), g = S.seg[qa];
      var sAnk = [], sCore = [], scl = [], edge = [];
      for (var q = Math.max(0, qa - 2); q <= Math.min(S.n - 1, qb + 2); q++) {
        if (S.seg[q] !== g) continue;
        var A = S.ank[c.leg][q]; sAnk.push(A ? A[2] : 0); sCore.push(S.core[q]); scl.push(S.scale[q]);
        edge.push(edgeQ(S, q));
      }
      c.trk = trkOf(S, qa);
      var size = Math.min(1, (median(scl) || 0) / T.ref(c.trk));
      var ampQ = c.amp != null ? Math.min(1, c.amp / medAmp) : 0.7;
      c.quality = (mean(sAnk) || 0) * (mean(sCore) || 0) * size * size * ampQ * Math.pow(Math.min.apply(null, edge), 2) * T.w(c.trk);
    });
    var share = coincidence(S, contacts, P), twinned = [0, 0];
    contacts.forEach(function (c) { if (c.twin) twinned[c.leg]++; });
    return { dir: mainFacing(S, T, D, fc.dir), D: D, T: T, swaps: rep.swaps, swapState: rep.st, spikes: spikes, P: P, contacts: contacts,
      coincide: share, twinned: twinned };
  }

  // Systematic twins (a hidden far leg, C.COINCIDE_SHARE): at least COINCIDE_SHARE of the contacts
  // have a twin, and each leg at least COINCIDE_MIN of them. res: detectSide's result.
  function hiddenLeg(res) {
    return res.coincide >= C.COINCIDE_SHARE && Math.min(res.twinned[0], res.twinned[1]) >= C.COINCIDE_MIN;
  }

  // The runner's facing direction for the clip: the facing most of the runner's track's posed
  // frames have (the clip's vote when there are no tracks or it is a tie).
  function mainFacing(S, T, D, clipDir) {
    var v = 0;
    for (var q = 0; q < S.n; q++) if (S.has[q] && (T.main == null || S.trk[q] === T.main)) v += D[q];
    return v > 0 ? 1 : v < 0 ? -1 : clipDir;
  }

  // Twins: marks each contact whose leg-mate it cannot be told apart from (a hidden far leg whose
  // labels MoveNet put on the near leg; see C.COINCIDE_T). -> the share of all contacts with a
  // twin (hiddenLeg decides whether they are systematic); sets c.twin on each contact.
  function coincidence(S, contacts, P) {
    var thr = Math.min(C.COINCIDE_T * P, C.COINCIDE_MAX), m = 0;
    contacts.forEach(function (c) {
      var q = c.qS != null ? c.qS : c.qT;
      c.twin = contacts.some(function (o) {
        if (o.leg === c.leg || S.seg[o.qS != null ? o.qS : o.qT] !== S.seg[q]) return false;
        if (c.tS != null && o.tS != null) return Math.abs(o.tS - c.tS) < thr;
        return c.tT != null && o.tT != null && Math.abs(o.tT - c.tT) < thr;
      });
      if (c.twin) m++;
    });
    return contacts.length ? m / contacts.length : 0;
  }

  // Full-contact instant (the reported foot strike) of a contact that starts at first contact tS and
  // lasts `stance` seconds (null when unknown): LOAD_DELAY after first contact, capped at
  // mid-stance.
  function loadTime(tS, stance) {
    if (tS == null) return null;
    return tS + (stance != null ? Math.min(C.LOAD_DELAY, 0.5 * stance) : C.LOAD_DELAY);
  }

  // 1 when the legs are well inside the picture, falling to 0 as any hip/knee/ankle keypoint gets
  // within 0.4 trunk lengths of the picture border (feet cut off or squeezed against the edge).
  // A missing keypoint caps it at 0.5.
  function edgeQ(S, q) {
    var m = 1, sc = S.scale[q];
    var pts = [S.ank[0][q], S.ank[1][q], S.knee[0][q], S.knee[1][q], S.hipL[0][q], S.hipL[1][q]];
    for (var k = 0; k < pts.length; k++) {
      var p = pts[k]; if (!p) { m = Math.min(m, 0.5); continue; }
      var d = Math.min(p[0], S.w - p[0], p[1], S.h - p[1]);
      m = Math.min(m, Math.max(0, Math.min(1, d / (0.4 * sc))));
    }
    return m;
  }

  // Frame index (into the unique series) for an event time. Strike = first frame at or after tau:
  // the first picture with the foot down. Toe-off = last frame at or before tau: the last picture
  // with the foot still down. Near = the frame nearest tau, used for the loading instant (the
  // reported foot strike: load is building on both sides of it, so the nearest picture shows it
  // best; owner's rule 1) and for mid-stance.
  function frameAt(S, tau, kind) {
    var best = null, q;
    if (kind === 'near') { var d = Infinity; for (q = 0; q < S.n; q++) if (Math.abs(S.t[q] - tau) < d) { d = Math.abs(S.t[q] - tau); best = q; } return best; }
    if (kind === 'strike') { for (q = 0; q < S.n; q++) if (S.t[q] >= tau - 1e-9) { best = q; break; } if (best == null) best = S.n - 1; }
    else { for (q = S.n - 1; q >= 0; q--) if (S.t[q] <= tau + 1e-9) { best = q; break; } if (best == null) best = 0; }
    return best;
  }

  // ════════════════════════════════════════════════════════════════
  //  Side view: phase picking.
  // ════════════════════════════════════════════════════════════════

  var LEG = ['left', 'right'];
  var SIDE_KEYS = ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'];

  // Candidates in descending score; ties keep their original order, so the first candidate is
  // exactly the first-found maximum. NaN scores are never candidates.
  function ranked(list) {
    list.forEach(function (c, k) { c.k = k; });
    return list.sort(function (a, b) { return b.s - a.s || a.k - b.k; });
  }

  // Nearest unique frame to q not in `used`, preferring posed frames; `later` searches forward
  // first on equal distance. Returns q itself when every frame is used.
  function nearestFree(S, q, used, later) {
    for (var pass = 0; pass < 2; pass++) {
      for (var d = 1; d < S.n; d++) {
        var a = later ? [q + d, q - d] : [q - d, q + d];
        for (var j = 0; j < 2; j++) {
          var x = a[j];
          if (x < 0 || x >= S.n || used[S.i[x]]) continue;
          if (pass === 0 && !S.ok[x]) continue;
          return x;
        }
      }
    }
    return q;
  }

  function pickSide(S, res) {
    var ph = { l_foot: null, r_foot: null, l_toe: null, r_toe: null, mid: null };
    var conf = { l_foot: null, r_foot: null, l_toe: null, r_toe: null, mid: null };
    var from = {};   // phase key -> the contact its observed pick came from
    var contacts = [], k;
    // the foot-strike (load) frame of a contact: the picture nearest its loading instant, never
    // before its first-contact picture
    function loadQ(c) { return Math.max(frameAt(S, c.tL, 'near'), frameAt(S, c.tS, 'strike')); }
    res.contacts.forEach(function (c) {
      // strike = earliest touch, load = the reported foot strike (first full contact), toeOff = toe-off
      var o = { leg: LEG[c.leg], strike: c.tS != null ? S.i[frameAt(S, c.tS, 'strike')] : null, load: c.tL != null ? S.i[loadQ(c)] : null, toeOff: c.tT != null ? S.i[frameAt(S, c.tT, 'toe')] : null };
      contacts.push(o); c.out = o;
    });
    // a lone twin (C.TWIN_PICK) counts less as a candidate; systematic twins (a hidden leg) do not
    var lone = !hiddenLeg(res);
    // timing quality: how close the chosen frame is to the estimated event instant (owner's rule 1).
    // A toe-off frame is the last picture at or before its instant, up to a frame away; a foot-strike
    // (load) frame is the nearest picture, at most half a frame away, so its offset counts double:
    // both terms run from 1 (a picture at the instant) to 0.5 (the worst placement possible).
    function timing(tau, q, nearest) { return 1 - (nearest ? 1 : 0.5) * Math.min(1, Math.abs(S.t[q] - tau) / S.dt); }
    // Every contact of a leg is a candidate for that leg's foot strike (its loading instant) and
    // toe-off, scored by contact quality x timing (x TWIN_PICK for a lone twin); the best candidate
    // is the pick. The timing term prefers the stride whose stored frame lands closest to its
    // loading instant.
    function cands(leg, kind) {
      var out = [];
      res.contacts.forEach(function (c) {
        if (c.leg !== leg) return;
        var tau = kind === 'load' ? c.tL : c.tT; if (tau == null) return;
        var q = kind === 'load' ? loadQ(c) : frameAt(S, tau, kind);
        var s = c.quality * timing(tau, q, kind === 'load') * (lone && c.twin ? C.TWIN_PICK : 1);
        if (s > -1) out.push({ f: S.i[q], s: s, c: c });
      });
      return ranked(out);
    }
    // Mid-stance candidates: the frame nearest the midpoint of a contact that has both events.
    var midC = [];
    res.contacts.forEach(function (c) {
      if (c.tS == null || c.tT == null || c.tT <= c.tS) return;
      var tm = 0.5 * (c.tS + c.tT), q = 0, d = 1e9;
      for (var k = 0; k < S.n; k++) if (Math.abs(S.t[k] - tm) < d) { d = Math.abs(S.t[k] - tm); q = k; }
      var s = c.quality * (1 - 0.5 * Math.min(1, d / S.dt));
      if (s > -1) midC.push({ f: S.i[q], s: s });
    });
    var cand = { l_foot: cands(0, 'load'), r_foot: cands(1, 'load'), l_toe: cands(0, 'toe'), r_toe: cands(1, 'toe'), mid: ranked(midC) };
    // Two phases never share a frame. Phases choose in order of their best score; a phase whose best
    // frame is already taken falls back to its next-best candidate (for a leg, its best other
    // stride). Two strikes of different legs on one frame mean one leg's events are unreliable
    // (typically a hidden far leg whose labels sit on the near foot), and the stronger one keeps the
    // frame. When no two best frames coincide, every phase gets its best candidate.
    var order = SIDE_KEYS.filter(function (key) { return cand[key].length; });
    order.sort(function (a, b) { return cand[b][0].s - cand[a][0].s || SIDE_KEYS.indexOf(a) - SIDE_KEYS.indexOf(b); });
    var taken = {};
    order.forEach(function (key) {
      for (var j = 0; j < cand[key].length; j++) {
        var f = cand[key][j].f;
        if (taken[f]) continue;
        ph[key] = f; conf[key] = cand[key][j].s; from[key] = cand[key][j].c; taken[f] = true; return;
      }
    });
    // never give up. A missing event is derived from the events found: the same event of the other
    // leg half a stride away, or the other event of the same leg one typical stance time away.
    var tc = [];
    res.contacts.forEach(function (c) { if (c.tS != null && c.tT != null && c.tT > c.tS) tc.push(c.tT - c.tS); });
    var Tc = median(tc) || 0.38 * res.P;   // stance ~ 35-40% of a stride in running
    var Dl = loadTime(0, Tc);               // typical load delay after first contact, s
    function tauOf(key) {
      var f = ph[key]; if (f == null) return null;
      var q = S.i.indexOf(f); return q < 0 ? null : S.t[q];
    }
    var other = { l_foot: 'r_foot', r_foot: 'l_foot', l_toe: 'r_toe', r_toe: 'l_toe' };
    // foot strike (load) = toe-off - stance + load delay; toe-off = foot strike - load delay + stance
    var pair = { l_foot: ['l_toe', Dl - Tc], r_foot: ['r_toe', Dl - Tc], l_toe: ['l_foot', Tc - Dl], r_toe: ['r_foot', Tc - Dl] };
    var t0 = S.t[0], t1 = S.t[S.n - 1];
    // two passes: an event derived in the first pass can anchor another in the second
    for (var pass = 0; pass < 2; pass++) Object.keys(other).forEach(function (key) {
      if (ph[key] != null) return;
      var kind = key.indexOf('foot') > 0 ? 'near' : 'toe', tau = null;
      var to = tauOf(other[key]);
      // half a stride after the other leg's event, or before it when after would leave the clip
      if (to != null) tau = to + res.P / 2 <= t1 ? to + res.P / 2 : to - res.P / 2;
      var tp = tauOf(pair[key][0]);
      if (tau == null && tp != null) tau = tp + pair[key][1];
      if (tau != null) ph[key] = S.i[frameAt(S, Math.max(t0, Math.min(t1, tau)), kind)];
    });
    // mid-stance with no complete contact: halfway between the left first contact (foot strike
    // minus the load delay) and toe-off, else half a stance after the left first contact
    if (ph.mid == null) {
      var a = tauOf('l_foot'), b = tauOf('l_toe');
      if (a != null) a -= Dl;
      ph.mid = a != null && b != null && b > a ? S.i[frameAt(S, (a + b) / 2, 'near')] : a != null ? S.i[frameAt(S, a + Tc / 2, 'near')] : null;
    }
    // last resort (no usable motion at all): spread the phases over 30-70% of the posed frames
    var okq = [];
    for (k = 0; k < S.n; k++) if (S.ok[k]) okq.push(k);
    if (!okq.length) okq = [S.n >> 1];
    SIDE_KEYS.forEach(function (key, j) {
      if (ph[key] == null) ph[key] = S.i[okq[Math.floor((0.3 + 0.1 * j) * (okq.length - 1))]];
    });
    // Final guard on the derived picks: a derived phase that lands on a frame already used moves to
    // the nearest free frame (a strike or mid-stance forward first, where the foot is still down;
    // a toe-off backward first, for the same reason). Observed picks are placed first.
    var used = {}, fin = SIDE_KEYS.filter(function (key) { return conf[key] != null; })
      .concat(SIDE_KEYS.filter(function (key) { return conf[key] == null; }));
    fin.forEach(function (key) {
      var f = ph[key];
      if (used[f]) {
        var q = S.i.indexOf(f);
        if (q < 0) { var d = 1e9; for (var x = 0; x < S.n; x++) if (Math.abs(S.i[x] - f) < d) { d = Math.abs(S.i[x] - f); q = x; } }
        f = S.i[nearestFree(S, q, used, key.indexOf('toe') < 0)];
        ph[key] = f;
      }
      used[f] = true;
    });
    return { phases: ph, contacts: contacts, confidence: conf, from: from };
  }

  // ════════════════════════════════════════════════════════════════
  //  Front / back views: mid-stance of each leg.
  //  Mid-stance = the lowest point of the trunk's vertical oscillation (spring-mass running: the body
  //  is lowest at mid-stance), the stance leg = the extended leg whose ankle is far below the hips
  //  while the other (swing) ankle is tucked up; consecutive mid-stances alternate legs.
  // ════════════════════════════════════════════════════════════════

  var FB = {
    MIN_S: 0.2,
    STEP_MIN: 0.22,  // plausible step period (one foot to the other), s
    STEP_MAX: 0.8
  };

  // Put MoveNet's left/right labels into anatomical order for the view: in a back view the runner's
  // left side is on the image left, in a front view on the image right. The legs and the upper body
  // are decided separately, because MoveNet mirrors them separately: the legs alone when they cross
  // or blur, or the whole body when it takes the runner to face the other way. A frame whose hips
  // are the wrong way round has its legs relabelled (hip, knee and ankle labels swapped; flag). A
  // frame whose shoulders are the wrong way round has its upper body relabelled (shoulders, elbows,
  // wrists, eyes and ears; armFlag), so a whole-body mirror never leaves the arms on the wrong side
  // of the corrected hips (which would read as both arms crossing the midline). When the shoulders
  // cannot tell (one under the score floor, or the two within 0.1 trunk lengths of each other) the
  // upper body follows the legs. Only the legs are relabelled in S (the arms are not used here).
  // Returns the counts and the per-frame flags (1 = relabelled).
  function fixMirror(S, view) {
    var want = view === 'back' ? -1 : 1, fixed = 0, flag = [], armFlag = [], armFixed = 0;
    for (var q = 0; q < S.n; q++) {
      flag.push(0);
      var lh = S.hipL[0][q], rh = S.hipL[1][q];
      if (lh && rh && Math.sign(lh[0] - rh[0]) === -want) {
        fixed++; flag[q] = 1;
        var t = S.ank[0][q]; S.ank[0][q] = S.ank[1][q]; S.ank[1][q] = t;
        t = S.knee[0][q]; S.knee[0][q] = S.knee[1][q]; S.knee[1][q] = t;
        t = S.hipL[0][q]; S.hipL[0][q] = S.hipL[1][q]; S.hipL[1][q] = t;
      }
      var ls = S.shL[0][q], rs = S.shL[1][q], arm = flag[q];
      if (ls && rs && ls[2] >= MINS && rs[2] >= MINS && Math.abs(ls[0] - rs[0]) >= 0.1 * S.scale[q]) arm = Math.sign(ls[0] - rs[0]) === -want ? 1 : 0;
      armFlag.push(arm);
      if (arm) armFixed++;
    }
    return { fixed: fixed, flag: flag, armFixed: armFixed, armFlag: armFlag };
  }

  // The usable (or any) unique frame nearest tau; in segment g when g is given.
  function nearestOkQ(S, tau, g) {
    var b = null, d = 1e9;
    for (var q = 0; q < S.n; q++) { if (!S.ok[q] || (g != null && S.seg[q] !== g)) continue; var x = Math.abs(S.t[q] - tau); if (x < d) { d = x; b = q; } }
    return b;
  }
  function nearestQ(S, tau, g) {
    var b = null, d = 1e9;
    for (var q = 0; q < S.n; q++) { if (g != null && S.seg[q] !== g) continue; var x = Math.abs(S.t[q] - tau); if (x < d) { d = x; b = q; } }
    return b == null ? 0 : b;
  }

  // Period from the autocorrelation of d between pmin and pmax seconds; the first strong peak wins
  // (avoids multiples of the period). 0.7 s when there is too little data.
  function period(S, d, pmin, pmax) {
    var m = mean(d); if (m == null) return 0.7;
    var best = null, bestR = -2;
    for (var lagT = pmin; lagT <= pmax; lagT += S.dt / 2) {
      var lag = Math.max(1, Math.round(lagT / S.dt)), s = 0, s1 = 0, s2 = 0, cnt = 0;
      for (var q = 0; q + lag < S.n; q++) {
        if (d[q] == null || d[q + lag] == null || S.seg[q] !== S.seg[q + lag]) continue;
        s += (d[q] - m) * (d[q + lag] - m); s1 += (d[q] - m) * (d[q] - m); s2 += (d[q + lag] - m) * (d[q + lag] - m); cnt++;
      }
      if (cnt < 6) continue;
      var r = s / Math.sqrt(s1 * s2 + 1e-12);
      if (r > bestR + 1e-9) { bestR = r; best = lag * S.dt; }
      if (bestR > 0.4 && r < bestR - 0.3) break;
    }
    return best || 0.7;
  }

  // Every window below (detrending, the maxima, leg evidence, pose quality, regularity) stays
  // inside one segment, and the left/right alternation is counted per segment: another person,
  // pass or shot neither bounces with the runner nor keeps their step count.
  function detectFrontBack(S, view) {
    var mir = fixMirror(S, view);
    var T = trackInfo(S);
    var n = S.n, q, k, leg;
    // Share of the runner's (main track's) frames whose legs were relabelled; null with fewer than
    // 10 frames. MoveNet mirrors a runner on a few frames of a clip in the right slot; most of them
    // relabelled means the clip shows the other view (a back clip in the front slot, or the
    // reverse), and every relabel then puts left on the runner's right (scan-v2 warns).
    var mj = 0, mf = 0;
    for (q = 0; q < n; q++) {
      if (!S.hipL[0][q] || !S.hipL[1][q] || (T.main != null && S.trk[q] !== T.main)) continue;
      mj++; if (mir.flag[q]) mf++;
    }
    var mirrorShare = mj >= 10 ? Math.round(mf / mj * 100) / 100 : null;
    // trunk centre height (hips + shoulders), and per-leg ankle depth below the hips, in trunk lengths
    var cy = [], e = [[], []];
    for (q = 0; q < n; q++) {
      var h = S.hip[q], s = S.sh[q], sc = S.scale[q];
      cy.push(h && s ? 0.5 * (h[1] + s[1]) : h ? h[1] : null);
      for (leg = 0; leg < 2; leg++) {
        var A = S.ank[leg][q];
        e[leg].push(A && h && A[2] >= FB.MIN_S ? (A[1] - h[1]) / sc : null);
      }
    }
    // dif > 0: the left ankle is lower (further below the hips) than the right
    var dif = [];
    for (q = 0; q < n; q++) dif.push(e[0][q] != null && e[1][q] != null ? e[0][q] - e[1][q] : null);
    // stride period from the leg-difference signal (period = 2 steps)
    var P = period(S, dif, 2 * FB.STEP_MIN, 2 * FB.STEP_MAX);
    var step = P / 2;
    // detrended trunk height in trunk lengths: residual from a local line over +-step/2 (removes the
    // runner approaching or leaving the camera, which changes height in the picture)
    var r = new Array(n);
    for (q = 0; q < n; q++) {
      if (cy[q] == null) { r[q] = null; continue; }
      var idx = [];
      for (k = q; k >= 0 && S.seg[k] === S.seg[q] && S.t[q] - S.t[k] <= 0.5 * step; k--) idx.push(k);
      for (k = q + 1; k < n && S.seg[k] === S.seg[q] && S.t[k] - S.t[q] <= 0.5 * step; k++) idx.push(k);
      var lf = lineFit(S.t, cy, idx, S.t[q]);
      r[q] = lf ? (cy[q] - lf.a) / S.scale[q] : null;
    }
    // light smoothing (3-point mean)
    var rs = r.map(function (v, q) {
      var w = [S.seg[q - 1] === S.seg[q] ? r[q - 1] : null, v, S.seg[q + 1] === S.seg[q] ? r[q + 1] : null].filter(function (x) { return x != null; });
      return v == null ? null : w.reduce(function (a, b) { return a + b; }, 0) / w.length;
    });
    // mid-stance instants: maxima of the detrended height (image y grows downward = body lowest)
    var mids = [];
    // A maximum over +-0.35 step, with pose on both sides reaching at least 0.2 step away (so a
    // peak cut off by a pose gap or the clip edge is not taken). The window must hold a frame
    // between the two: when one frame interval is longer than the 0.15 step between them (low
    // frame rates, e.g. 15 fps at 160-180 steps/min), the window reaches one frame interval past
    // 0.2 step. At 30 fps and above 0.35 step is always the larger.
    var reach = 0.2 * step, span = Math.max(0.35 * step, reach + S.dt);
    for (q = 0; q < n; q++) {
      if (rs[q] == null) continue;
      var ok = true, tl = S.t[q], tr = S.t[q], g = S.seg[q];
      for (k = q - 1; k >= 0 && S.seg[k] === g && S.t[q] - S.t[k] <= span; k--) if (rs[k] != null) { tl = S.t[k]; if (rs[k] > rs[q]) { ok = false; break; } }
      if (!ok) continue;
      for (k = q + 1; k < n && S.seg[k] === g && S.t[k] - S.t[q] <= span; k++) if (rs[k] != null) { tr = S.t[k]; if (rs[k] >= rs[q]) { ok = false; break; } }
      if (!ok || S.t[q] - tl < reach || tr - S.t[q] < reach) continue;
      // sub-frame instant from a local quadratic, accepted within a quarter step
      var f = quadFit(S.t, rs, q, Math.max(1.6 * S.dt, 0.15 * step), segW(S, q));
      var tau = S.t[q];
      if (f && f.c < 0) { var o = -f.b / (2 * f.c); if (Math.abs(o) <= 0.25 * step) tau += o; }
      // leg evidence: which ankle is further below the hips around tau
      var ev = 0, ew = 0;
      for (k = 0; k < n; k++) if (S.seg[k] === g && Math.abs(S.t[k] - tau) <= 0.15 * step && dif[k] != null) { ev += dif[k]; ew++; }
      mids.push({ q: q, g: g, tau: tau, ev: ew ? ev / ew : 0, amp: rs[q] });
    }
    // alternation: parity of each mid-stance on a step grid; choose the parity that agrees best
    var picks = { l: null, r: null }, conf = { l: null, r: null };
    if (mids.length) {
      // step index counted incrementally (a missed instant adds one step), so a slightly wrong
      // period cannot drift the parity over a long clip; the count restarts in each segment
      var vote = {};
      mids.forEach(function (m, j) {
        var p = j ? mids[j - 1] : null;
        m.k = p && p.g === m.g ? p.k + Math.max(1, Math.round((m.tau - p.tau) / step)) : 0;
        // each instant votes with its own leg evidence, saturating at 0.3 trunk lengths
        vote[m.g] = (vote[m.g] || 0) + (m.k % 2 === 0 ? 1 : -1) * Math.max(-1, Math.min(1, m.ev / 0.3));
      });
      mids.forEach(function (m) {
        var even = m.k % 2 === 0;
        m.leg = (even === (vote[m.g] >= 0)) ? 0 : 1;
        // agreement of this instant's own evidence with the alternation
        m.agree = (m.leg === 0 ? 1 : -1) * m.ev;
      });
      var cand = [[], []];
      mids.forEach(function (m) {
        var q = nearestOkQ(S, m.tau, m.g); if (q == null) q = nearestQ(S, m.tau, m.g);
        // pose quality over the step around the instant: both ankles, the core, the picture edge
        var cf = [], edge = 1;
        for (var k = 0; k < n; k++) {
          if (S.seg[k] !== m.g || Math.abs(S.t[k] - m.tau) > 0.3 * step) continue;
          var a0 = S.ank[0][k], a1 = S.ank[1][k];
          cf.push(Math.min(a0 ? a0[2] : 0, a1 ? a1[2] : 0) * S.core[k]);
          edge = Math.min(edge, edgeQ(S, k));
        }
        // runner size relative to the large frames of the instant's track (a far runner is less
        // reliable), and OTHER_TRACK off the runner's track (trackInfo)
        var tk = S.segs[m.g].trk;
        var size = Math.min(1, S.scale[q] / (0.75 * T.ref(tk)));
        // steady running: the neighbouring mid-stances are one step away (irregular = start-up,
        // turning, or a spurious instant)
        var reg = 1, j = mids.indexOf(m);
        [mids[j - 1], mids[j + 1]].forEach(function (o) {
          if (!o || o.g !== m.g) { reg *= 0.8; return; }
          var dv = (Math.abs(o.tau - m.tau) - step) / (0.15 * step);
          reg *= Math.max(0.2, Math.exp(-0.5 * dv * dv));
        });
        m.reg = reg;
        // score: confidence x size x edge x regularity, x0.3 when the instant's own evidence
        // disagrees with the alternation, less up to 30% for a frame far from the instant
        var sc = (mean(cf) || 0) * size * edge * reg * (m.agree > 0 ? 1 : 0.3) * (1 - 0.3 * Math.min(1, Math.abs(S.t[q] - m.tau) / S.dt)) * T.w(tk);
        m.score = sc;
        if (sc > -1e9) cand[m.leg].push({ q: q, s: sc });
      });
      ranked(cand[0]); ranked(cand[1]);
      var best = [cand[0].length ? cand[0][0].q : null, cand[1].length ? cand[1][0].q : null];
      var bs = [cand[0].length ? cand[0][0].s : null, cand[1].length ? cand[1][0].s : null];
      // Two legs never share a frame (possible when sparse pose maps two instants to one posed
      // frame): the weaker leg takes its next-best instant on another frame, or none.
      if (best[0] != null && best[0] === best[1]) {
        var lo = bs[0] >= bs[1] ? 1 : 0, alt = null;
        for (var jj = 1; jj < cand[lo].length; jj++) if (cand[lo][jj].q !== best[1 - lo]) { alt = cand[lo][jj]; break; }
        best[lo] = alt ? alt.q : null; bs[lo] = alt ? alt.s : null;
      }
      // a leg with no instant of its own: one step before/after the other leg's pick
      for (var lg = 0; lg < 2; lg++) if (best[lg] == null && best[1 - lg] != null) {
        var to = S.t[best[1 - lg]], c1 = nearestOkQ(S, to + step), c2 = nearestOkQ(S, to - step);
        var d1 = c1 == null ? 1e9 : Math.abs(S.t[c1] - to - step), d2 = c2 == null ? 1e9 : Math.abs(S.t[c2] - to + step);
        best[lg] = d1 <= d2 ? c1 : c2; bs[lg] = null;
      }
      picks.l = best[0] != null ? S.i[best[0]] : null;
      picks.r = best[1] != null ? S.i[best[1]] : null;
      conf.l = picks.l != null ? bs[0] : null;
      conf.r = picks.r != null ? bs[1] : null;
    }
    // no oscillation found at all: the frame where each ankle is furthest below the hips relative to
    // the other (weighted by pose confidence); last resort 35% / 65% through the posed frames
    if (picks.l == null || picks.r == null) {
      var bl = null, br = null, vl = -1e9, vr = -1e9, okq = [];
      for (q = 0; q < n; q++) {
        if (!S.ok[q]) continue; okq.push(q);
        if (dif[q] == null) continue;
        var w = S.core[q] * edgeQ(S, q);
        if (dif[q] * w > vl) { vl = dif[q] * w; bl = q; }
        if (-dif[q] * w > vr) { vr = -dif[q] * w; br = q; }
      }
      if (!okq.length) for (q = 0; q < n; q++) okq.push(q);
      if (bl == null) bl = okq[Math.floor(0.35 * (okq.length - 1))];
      if (br == null) br = okq[Math.floor(0.65 * (okq.length - 1))];
      if (picks.l == null && bl != null) picks.l = S.i[bl];
      if (picks.r == null && br != null) picks.r = S.i[br];
    }
    // final guard: the legs never share a frame; the right (or the derived) pick moves to the
    // nearest free frame
    if (picks.l != null && picks.l === picks.r && n > 1) {
      var mv = conf.r == null || (conf.l != null && conf.l >= conf.r) ? 'r' : 'l';
      var used = {}; used[picks[mv === 'r' ? 'l' : 'r']] = true;
      var qm = S.i.indexOf(picks[mv]);
      picks[mv] = S.i[nearestFree(S, qm, used, true)]; conf[mv] = null;
    }
    return { phases: picks, contacts: [], P: P, mirrored: mir.fixed, mirrorShare: mirrorShare, mirrorFlag: mir.flag, armFlag: mir.armFlag, mids: mids.length, confidence: conf, T: T };
  }

  // ════════════════════════════════════════════════════════════════
  //  Entry point.
  // ════════════════════════════════════════════════════════════════

  // Per unique frame flags -> one boolean per input frame position. A duplicate frame repeats the
  // previous picture, so it takes that picture's flag.
  function perInputFrame(frames, flags) {
    return perInputValue(frames, flags).map(function (v) { return !!v; });
  }
  // Per unique frame values -> one value per input frame position (a duplicate takes the value of
  // the picture it repeats).
  function perInputValue(frames, vals) {
    var out = [], q = -1;
    for (var k = 0; k < frames.length; k++) {
      if (!frames[k].dup) q++;
      out.push(vals[Math.max(0, q)]);
    }
    return out;
  }
  // The track of each pick's frame: {key: track | null}.
  function pickTracks(S, phases) {
    var o = {};
    Object.keys(phases).forEach(function (key) {
      var q = phases[key] == null ? -1 : S.i.indexOf(phases[key]);
      o[key] = q < 0 ? null : trkOf(S, q);
    });
    return o;
  }
  // A hidden far leg (C.COINCIDE_T): when the twins are systematic (hiddenLeg: at least
  // COINCIDE_SHARE of the contacts, and COINCIDE_MIN on each leg), the foot-strike and toe-off
  // picks made from a contact with a twin on the other leg may show the other leg. When both legs
  // have such picks, the weaker leg's (lower summed confidence; the right on a tie) are the suspect
  // ones: MoveNet scores the labels it puts on the wrong leg lower. Their confidence is multiplied
  // by COINCIDE_CONF. Lone twins flag nothing.
  // -> {leg: 'left'|'right', keys: [phase keys]} or null.
  function twinPicks(out, res) {
    if (!hiddenLeg(res)) return null;
    var by = { left: [], right: [] }, sum = { left: 0, right: 0 };
    ['l_foot', 'l_toe', 'r_foot', 'r_toe'].forEach(function (k) {
      var c = out.from[k], leg = k.charAt(0) === 'l' ? 'left' : 'right';
      if (typeof out.confidence[k] === 'number') sum[leg] += out.confidence[k];
      if (c && c.twin) by[leg].push(k);
    });
    var leg = by.left.length && by.right.length ? (sum.right <= sum.left ? 'right' : 'left') : by.left.length ? 'left' : by.right.length ? 'right' : null;
    if (!leg) return null;
    by[leg].forEach(function (k) { out.confidence[k] *= C.COINCIDE_CONF; });
    return { leg: leg, keys: by[leg] };
  }
  // The tracks for diag: {main, count: {track: posed frames}} (main null without tracks).
  function trackDiag(T) { return { main: T.main, count: T.count }; }

  function detect(input) {
    var view = input.view || (input.manifest && input.manifest.view);
    var meta = input.meta || {};
    var frames = input.frames || [];
    var S = buildSeries(frames, meta);
    if (!S.n) {
      // nothing to work on: every phase is missing
      return { phases: view === 'side' ? { l_foot: null, r_foot: null, l_toe: null, r_toe: null, mid: null } : { l: null, r: null },
        contacts: [], diag: { view: view, legSwap: perInputFrame(frames, []), armSwap: perInputFrame(frames, []), confidence: {}, facing: null,
          dir: null, facingAt: perInputValue(frames, []), tracks: { main: null, count: {} }, pickTrk: {}, legsCoincide: null } };
    }
    if (view === 'side') {
      var res = detectSide(S);
      var out = pickSide(S, res);
      var hidden = twinPicks(out, res);
      return { phases: out.phases, contacts: out.contacts, diag: {
        view: view,
        facing: res.dir > 0 ? 'right' : 'left',   // image direction the runner (main track) faces
        dir: res.dir,                             // +1 = moving toward image +x (gait-engine's dir)
        facingAt: perInputValue(frames, res.D),   // the same, per input frame (each segment its own)
        swaps: res.swaps, spikes: res.spikes, P: res.P,
        legSwap: perInputFrame(frames, res.swapState),
        armSwap: perInputFrame(frames, []),       // side views keep MoveNet's arm labels
        tracks: trackDiag(res.T), pickTrk: pickTracks(S, out.phases),
        coincide: Math.round(res.coincide * 100) / 100,   // share of contacts with a twin on the other leg
        twinned: { left: res.twinned[0], right: res.twinned[1] },   // contacts with a twin, per leg
        legsCoincide: hidden,                     // {leg: 'left'|'right', keys: [...]} or null (twinPicks)
        confidence: out.confidence
      } };
    }
    var fb = detectFrontBack(S, view);
    return { phases: fb.phases, contacts: fb.contacts, diag: {
      view: view, facing: view === 'front' ? 'toward' : 'away', P: fb.P, mirrored: fb.mirrored, mirrorShare: fb.mirrorShare, mids: fb.mids,
      legSwap: perInputFrame(frames, fb.mirrorFlag),
      armSwap: perInputFrame(frames, fb.armFlag),
      tracks: trackDiag(fb.T), pickTrk: pickTracks(S, fb.phases),
      confidence: fb.confidence
    } };
  }

  return { detect: detect, _core: { buildSeries: buildSeries, frameAt: frameAt, facingVote: facingVote, sideFacing: sideFacing,
    trackInfo: trackInfo, fixMirror: fixMirror, C: C, FB: FB } };
})();

if (typeof module !== 'undefined') module.exports = EslGaitEvents;
