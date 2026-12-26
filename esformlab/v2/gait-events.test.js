// ════════════════════════════════════════════════════════════════
// esformlab/v2/gait-events.test.js
//
// Checks of the gait-event detector (EslGaitEvents). Run with plain node:
//
//   node esformlab/v2/gait-events.test.js
//
// No video, no pose model, no athlete data: every runner here is SYNTHETIC. A
// generator draws MoveNet-style keypoints (17 x [x, y, score], pixels) for a
// runner with a known stride: periodic hip and ankle trajectories whose first
// contacts and toe-offs are known to the millisecond, plus small keypoint noise.
// Foot strike is the moment the foot first FULLY contacts the ground (the
// owner's definition, not the first picture where the shoe seems to touch); for
// the synthetic runner that is its first contact + LOAD_DELAY (55 ms), so
// l_foot/r_foot are checked against that instant and contacts[].strike stays
// first contact.
// Side views (facing left and right), front and back views; 15, 30 and 60 fps;
// duplicated frames; a run of frames with MoveNet's left/right labels swapped;
// a clip only two strides long; a clip that also holds a bigger passer-by, or
// the runner's second pass the other way (pose-v2 tracks, frames[].trk); a
// hidden far leg, and brief label swaps that only look like one (a lone twin),
// on clips of two strides too; front/back frames where MoveNet mirrors the whole
// body.
//
// The kinematics follow running: the ankle's hip-relative forward reach peaks
// just before touchdown (10 ms) and its backward reach just after toe-off
// (54 ms, the foot keeps travelling back as it leaves the ground); the trunk is
// lowest at mid-stance and bobs twice per stride.
// ════════════════════════════════════════════════════════════════
'use strict';
var path = require('path');

var G = require(path.join(__dirname, 'gait-events.js'));

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (got !== want) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function section(name, fn) { console.log(name); fn(); }

// ── seeded noise ──────────────────────────────────────────────────
function rng(seed) {
  var a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }

// ── synthetic runner ──────────────────────────────────────────────
// the synthetic runner's loading instant: 55 ms after first contact (gait-events.js C.LOAD_DELAY)
var LOAD_DELAY = 0.055;
// o: view 'side'|'front'|'back', facing +1 (image right) / -1 (side only), fps (container rate),
//    dur (s), P (stride, s), Tc (stance, s), t0 (first left strike, s), dupEvery (every Nth frame
//    repeats the previous picture), swap: [t_from, t_to] pictures whose leg labels MoveNet swaps,
//    swapWhat: 'leg' (hip, knee, ankle) | 'ankle' | 'body' (every left/right pair: the whole body
//    mirrored), noise (px), seed, sc (trunk length, px), x0 (hip x at mid-clip, px), rScore (the
//    right leg's keypoint score), shScore (the shoulders' score), hy0 (hip height, px).
var W = 1280, H = 720;
function runner(o) {
  var view = o.view, dir = o.facing || 1, fps = o.fps, P = o.P || 0.72, Tc = o.Tc || 0.24;
  var t0 = o.t0 != null ? o.t0 : 0.2, sc = o.sc || 150, noise = o.noise != null ? o.noise : 1.0;
  var r = rng(o.seed || 1);
  var N = Math.round(o.dur * fps);
  var STRIKE_LEAD = 0.01, TOE_LAG = 0.054;
  // strike time of leg (0 left, 1 right) in stride k
  function strike(leg, k) { return t0 + leg * P / 2 + k * P; }
  // phase within the leg's own stride, from its last strike
  function since(leg, t) { var x = (t - strike(leg, 0)) % P; return x < 0 ? x + P : x; }
  // hip-relative forward ankle displacement (px): max at strike - 10 ms, min at toe-off + 54 ms
  function reach(leg, t) {
    var tm = since(leg, t + STRIKE_LEAD), D = Tc + STRIKE_LEAD + TOE_LAG, a = 0.6 * sc, c = 0.05 * sc;
    return tm < D ? c + a * Math.cos(Math.PI * tm / D) : c - a * Math.cos(Math.PI * (tm - D) / (P - D));
  }
  // foot lift above the ground (px): 0 in stance, a sine arch over the swing
  function lift(leg, t) {
    var x = since(leg, t);
    return x <= Tc ? 0 : 0.5 * sc * Math.sin(Math.PI * (x - Tc) / (P - Tc));
  }
  function J(x, y, s) { return [x + noise * gauss(r), y + noise * gauss(r), s]; }
  var frames = [], times = [], truth = { strikes: [[], []], loads: [[], []], toes: [[], []], mids: [[], []] }, prev = null;
  for (var k = 0; k * P + t0 - P < o.dur + P; k++) for (var leg = 0; leg < 2; leg++) {
    var s = strike(leg, k - 1);
    truth.strikes[leg].push(s); truth.loads[leg].push(s + LOAD_DELAY); truth.toes[leg].push(s + Tc); truth.mids[leg].push(s + Tc / 2);
  }
  var swapped = [];
  for (var f = 0; f < N; f++) {
    var t = f / fps;
    times.push(t);
    if (o.dupEvery && f % o.dupEvery === o.dupEvery - 1 && prev) {
      frames.push({ i: f, t: t, dup: true, kps: prev.kps.map(function (p) { return p.slice(); }) });
      swapped.push(swapped[swapped.length - 1]);
      continue;
    }
    var kps = new Array(17);
    var hx = (o.x0 != null ? o.x0 : W / 2) + (o.travel || 0) * dir * (t - o.dur / 2);
    // trunk lowest at each mid-stance (twice per stride), 0.04 trunk lengths of bob
    var hy = (o.hy0 != null ? o.hy0 : 330) + 0.04 * sc * Math.cos(2 * Math.PI * (t - (t0 + Tc / 2)) / (P / 2));
    var grow = 1 + (o.grow || 0) * t;
    var ground = hy + 1.9 * sc * grow;
    if (view === 'side') {
      kps[0] = J(hx + dir * 0.32 * sc, hy - 1.45 * sc, 0.9);              // nose
      kps[1] = J(hx + dir * 0.30 * sc, hy - 1.5 * sc, 0.8); kps[2] = J(hx + dir * 0.30 * sc, hy - 1.5 * sc, 0.5);
      kps[3] = J(hx + dir * 0.15 * sc, hy - 1.45 * sc, 0.7); kps[4] = J(hx + dir * 0.15 * sc, hy - 1.45 * sc, 0.4);
      kps[5] = J(hx + dir * 0.1 * sc, hy - sc, 0.85); kps[6] = J(hx + dir * 0.1 * sc, hy - sc, 0.6);
      kps[7] = J(hx, hy - 0.55 * sc, 0.7); kps[8] = J(hx, hy - 0.55 * sc, 0.5);
      kps[9] = J(hx + dir * 0.3 * sc, hy - 0.35 * sc, 0.7); kps[10] = J(hx + dir * 0.3 * sc, hy - 0.35 * sc, 0.5);
      for (var lg = 0; lg < 2; lg++) {
        var ax = hx + dir * reach(lg, t), ay = ground - lift(lg, t);
        var kx = hx + 0.5 * (ax - hx) + dir * (0.15 * sc + 0.4 * lift(lg, t)), ky = hy + 0.5 * (ay - hy);
        var sco = lg === 0 ? 0.85 : o.rScore != null ? o.rScore : 0.7;
        kps[11 + lg] = J(hx + (lg ? -2 : 2), hy, sco);
        kps[13 + lg] = J(kx, ky, sco);
        kps[15 + lg] = J(ax, ay, sco);
      }
    } else {
      // front view: the runner's left side is on the image right; back view: on the image left
      var side = view === 'front' ? 1 : -1, g = sc * grow;
      kps[0] = J(hx, hy - 1.45 * g, 0.9);
      kps[1] = J(hx + side * 0.06 * g, hy - 1.5 * g, 0.8); kps[2] = J(hx - side * 0.06 * g, hy - 1.5 * g, 0.8);
      kps[3] = J(hx + side * 0.12 * g, hy - 1.45 * g, 0.7); kps[4] = J(hx - side * 0.12 * g, hy - 1.45 * g, 0.7);
      kps[5] = J(hx + side * 0.35 * g, hy - g, 0.85); kps[6] = J(hx - side * 0.35 * g, hy - g, 0.85);
      kps[7] = J(hx + side * 0.45 * g, hy - 0.55 * g, 0.7); kps[8] = J(hx - side * 0.45 * g, hy - 0.55 * g, 0.7);
      kps[9] = J(hx + side * 0.4 * g, hy - 0.2 * g, 0.6); kps[10] = J(hx - side * 0.4 * g, hy - 0.2 * g, 0.6);
      for (lg = 0; lg < 2; lg++) {
        var sx = lg === 0 ? side : -side;
        var fy = ground - lift(lg, t) * grow;
        kps[11 + lg] = J(hx + sx * 0.25 * g, hy, 0.85);
        kps[13 + lg] = J(hx + sx * 0.2 * g, hy + 0.5 * (fy - hy) - 0.3 * lift(lg, t), 0.8);
        kps[15 + lg] = J(hx + sx * 0.14 * g, fy, 0.8);
      }
    }
    if (o.shScore != null) { kps[5][2] = o.shScore; kps[6][2] = o.shScore; }
    var sw = !!(o.swap && t >= o.swap[0] && t <= o.swap[1]);
    if (sw) {
      var idx = o.swapWhat === 'ankle' ? [15] : o.swapWhat === 'body' ? [1, 3, 5, 7, 9, 11, 13, 15] : [11, 13, 15];
      idx.forEach(function (j) { var x = kps[j]; kps[j] = kps[j + 1]; kps[j + 1] = x; });
    }
    swapped.push(sw);
    prev = { i: f, t: t, dup: false, kps: kps };
    frames.push(prev);
  }
  return {
    input: { view: view, meta: { fps: fps, times: times, w: W, h: H }, frames: frames, manifest: { view: view } },
    truth: truth, swapped: swapped
  };
}

// ── truth: frames as the detector reports them ────────────────────
// Unique pictures only (a duplicate shows an earlier picture). A first contact (strike) is the
// first picture at or after its instant; a toe-off the last picture at or before the toe-off; a
// foot strike (full contact) and a mid-stance the picture nearest the instant.
function uniq(input) { return input.frames.filter(function (f) { return !f.dup; }); }
function frameOf(U, tau, kind) {
  var q;
  if (kind === 'strike') { for (q = 0; q < U.length; q++) if (U[q].t >= tau - 1e-9) return q; return null; }
  if (kind === 'toe') { for (q = U.length - 1; q >= 0; q--) if (U[q].t <= tau + 1e-9) return q; return null; }
  var b = null, d = 1e9;
  for (q = 0; q < U.length; q++) if (Math.abs(U[q].t - tau) < d) { d = Math.abs(U[q].t - tau); b = q; }
  return b;
}
// distance in pictures from the pick to the nearest true event of the given leg(s) inside the clip
function err(sim, pick, kind, legs) {
  var U = uniq(sim.input), qp = -1, best = 1e9;
  for (var q = 0; q < U.length; q++) if (U[q].i === pick) qp = q;
  if (qp < 0) return null;
  var tEnd = U[U.length - 1].t;
  legs.forEach(function (leg) {
    var list = kind === 'strike' ? sim.truth.strikes[leg] : kind === 'load' ? sim.truth.loads[leg] : kind === 'toe' ? sim.truth.toes[leg] : sim.truth.mids[leg];
    list.forEach(function (tau) {
      if (tau < 0 || tau > tEnd) return;
      var qt = frameOf(U, tau, kind);
      if (qt != null) best = Math.min(best, Math.abs(qt - qp));
    });
  });
  return best;
}
// a pick is of the right leg when it is nearer a true event of that leg than of the other one
function checkSide(name, sim) {
  var out = G.detect(sim.input), ph = out.phases;
  var keys = ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'];
  keys.forEach(function (k) { ok(name + ': ' + k + ' picked', ph[k] != null, ph); });
  var spec = { l_foot: ['load', 0], r_foot: ['load', 1], l_toe: ['toe', 0], r_toe: ['toe', 1] };
  Object.keys(spec).forEach(function (k) {
    var e = err(sim, ph[k], spec[k][0], [spec[k][1]]), eo = err(sim, ph[k], spec[k][0], [1 - spec[k][1]]);
    ok(name + ': ' + k + ' within 1 frame of a true ' + (spec[k][1] ? 'right ' : 'left ') + spec[k][0], e != null && e <= 1, { pick: ph[k], err: e });
    ok(name + ': ' + k + ' is the anatomical ' + (spec[k][1] ? 'right' : 'left') + ' leg', e != null && eo != null && e < eo, { err: e, otherLegErr: eo });
  });
  checkLoadInStance(name, sim, out);
  var em = err(sim, ph.mid, 'mid', [0, 1]);
  ok(name + ': mid within 1 frame of a true mid-stance', em != null && em <= 1, { pick: ph.mid, err: em });
  noShared(name, ph, keys);
  noDupPick(name, sim, ph, keys);
  eq(name + ': no hidden-leg flag', out.diag.legsCoincide, null);
  return out;
}
// Foot strike (full contact) lies between first contact and mid-stance: each foot-strike pick sits in
// the first half of a true stance of its leg (from its first-contact picture to its mid-stance
// picture), and so does every contact's load frame, which is never before its own strike frame.
function checkLoadInStance(name, sim, out) {
  var U = uniq(sim.input), tEnd = U[U.length - 1].t;
  function qOf(f) { for (var q = 0; q < U.length; q++) if (U[q].i === f) return q; return -1; }
  function inFirstHalf(f, legs) {
    var qp = qOf(f);
    return qp >= 0 && legs.some(function (leg) {
      return sim.truth.strikes[leg].some(function (s, k) {
        var tm = sim.truth.mids[leg][k];
        if (s < 0 || tm > tEnd) return false;
        var qa = frameOf(U, s, 'strike'), qm = frameOf(U, tm, 'mid');
        return qa != null && qm != null && qp >= qa && qp <= qm;
      });
    });
  }
  ['l_foot', 'r_foot'].forEach(function (k, leg) {
    ok(name + ': ' + k + ' lies between a true first contact and mid-stance of its leg', inFirstHalf(out.phases[k], [leg]), { pick: out.phases[k] });
  });
  var bad = out.contacts.filter(function (c) {
    if (c.strike == null) return c.load != null;
    if (c.load == null || c.load < c.strike) return true;
    return c.toeOff != null && c.load > c.strike + (c.toeOff - c.strike) / 2 + 1;
  });
  ok(name + ': every contact reports a load frame from its strike frame to its mid-stance', !bad.length, bad.slice(0, 4));
  // contacts[].strike stays first contact (the lab's event metrics compare it with first contact)
  var far = out.contacts.filter(function (c) {
    if (c.strike == null) return false;
    var e = err(sim, c.strike, 'strike', [c.leg === 'left' ? 0 : 1]);
    return e == null || e > 1;
  });
  ok(name + ': contacts[].strike within 1 frame of a true first contact', !far.length, far.slice(0, 4));
}
function checkFrontBack(name, sim) {
  var out = G.detect(sim.input), ph = out.phases;
  ok(name + ': l picked', ph.l != null, ph); ok(name + ': r picked', ph.r != null, ph);
  ['l', 'r'].forEach(function (k, leg) {
    var e = err(sim, ph[k], 'mid', [leg]), eo = err(sim, ph[k], 'mid', [1 - leg]);
    ok(name + ': ' + k + ' within 1 frame of a true ' + (leg ? 'right' : 'left') + ' mid-stance', e != null && e <= 1, { pick: ph[k], err: e });
    ok(name + ': ' + k + ' is the anatomical ' + (leg ? 'right' : 'left') + ' leg', e != null && eo != null && e < eo, { err: e, otherLegErr: eo });
  });
  noShared(name, ph, ['l', 'r']);
  noDupPick(name, sim, ph, ['l', 'r']);
  return out;
}
function noShared(name, ph, keys) {
  var seen = {}, dup = null;
  keys.forEach(function (k) { if (ph[k] != null) { if (seen[ph[k]] != null) dup = [seen[ph[k]], k]; seen[ph[k]] = k; } });
  ok(name + ': no two phases on one frame', dup == null, { phases: ph, shared: dup });
}
function noDupPick(name, sim, ph, keys) {
  var dupSet = {};
  sim.input.frames.forEach(function (f) { if (f.dup) dupSet[f.i] = true; });
  ok(name + ': no pick on a duplicate frame', keys.every(function (k) { return !dupSet[ph[k]]; }), ph);
}
function checkLegSwap(name, sim, out) {
  var ls = out.diag.legSwap;
  eq(name + ': legSwap has one entry per input frame', ls.length, sim.input.frames.length);
  var wrong = [];
  for (var k = 0; k < ls.length; k++) if (ls[k] !== sim.swapped[k]) wrong.push(k);
  ok(name + ': legSwap true exactly on the swapped frames', !wrong.length,
    { wrongAt: wrong.slice(0, 12), swapped: sim.swapped.reduce(function (a, s, k) { if (s) a.push(k); return a; }, []) });
}

// ── side views ────────────────────────────────────────────────────
[15, 30, 60].forEach(function (fps) {
  [1, -1].forEach(function (dir) {
    var face = dir > 0 ? 'right' : 'left';
    section('side, facing ' + face + ', ' + fps + ' fps', function () {
      var sim = runner({ view: 'side', facing: dir, fps: fps, dur: 3.0, seed: fps * 10 + (dir > 0 ? 1 : 2) });
      var out = checkSide('side ' + face + ' ' + fps, sim);
      eq('side ' + face + ' ' + fps + ': facing', out.diag.facing, face);
      checkLegSwap('side ' + face + ' ' + fps, sim, out);
      ok('side ' + face + ' ' + fps + ': every observed pick has a confidence',
        ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'].every(function (k) { return typeof out.diag.confidence[k] === 'number'; }), out.diag.confidence);
    });
  });
});

section('side, overground pass (runner crosses the picture), 30 fps', function () {
  var sim = runner({ view: 'side', facing: -1, fps: 30, dur: 2.5, travel: 160, seed: 7 });
  checkSide('side travel', sim);
});

// MoveNet swaps the whole leg (hip, knee, ankle) for a few pictures around a foot strike, where
// the legs are far apart (a swap that starts or ends while the legs cross is ambiguous by nature).
[15, 30, 60].forEach(function (fps) {
  [1, -1].forEach(function (dir) {
    var face = dir > 0 ? 'right' : 'left';
    section('side, facing ' + face + ', ' + fps + ' fps, leg labels swapped for ~0.13 s', function () {
      // left strike of stride 2 at 0.2 + 1.44 = 1.64 s; legs well apart from 1.58 to 1.71 s
      var sim = runner({ view: 'side', facing: dir, fps: fps, dur: 3.0, swap: [1.58, 1.71], seed: 300 + fps + dir });
      var nsw = sim.swapped.filter(Boolean).length;
      ok('swap ' + face + ' ' + fps + ': the generator swapped some frames', nsw >= 2, nsw);
      var out = checkSide('swap ' + face + ' ' + fps, sim);
      checkLegSwap('swap ' + face + ' ' + fps, sim, out);
    });
  });
});

section('side, 30 fps, only the ankle labels swapped for ~0.13 s', function () {
  var sim = runner({ view: 'side', facing: 1, fps: 30, dur: 3.0, swap: [1.58, 1.71], swapWhat: 'ankle', seed: 41 });
  var out = checkSide('ankle swap', sim);
  checkLegSwap('ankle swap', sim, out);
});

// A brief ankle-label swap can leave one spurious contact on the other leg's real one (a lone twin,
// C.COINCIDE_T). That is not a hidden far leg: no flag, no lowered confidence, and the twinned
// contacts count less as candidates (C.TWIN_PICK), so the pick takes a clean stride of its own leg.
// (Before, both clips below were flagged 'far leg looks hidden' with r_toe on the left leg.)
[[4, -1], [7, 1]].forEach(function (c) {
  section('side, 60 fps, a 0.15 s ankle-label swap leaves a lone twin (seed ' + c[0] + ')', function () {
    var sim = runner({ view: 'side', facing: c[1], fps: 60, dur: 3.0, seed: c[0], swap: [1.2, 1.35], swapWhat: 'ankle', noise: 1 });
    var out = G.detect(sim.input), ph = out.phases, name = 'lone twin ' + c[0];
    // the picks only: contacts[] still lists the spurious contact the swap made
    var spec = { l_foot: ['load', 0], r_foot: ['load', 1], l_toe: ['toe', 0], r_toe: ['toe', 1] };
    Object.keys(spec).forEach(function (k) {
      var e = err(sim, ph[k], spec[k][0], [spec[k][1]]), eo = err(sim, ph[k], spec[k][0], [1 - spec[k][1]]);
      ok(name + ': ' + k + ' within 1 frame of a true ' + (spec[k][1] ? 'right ' : 'left ') + spec[k][0], e != null && e <= 1, { pick: ph[k], err: e });
      ok(name + ': ' + k + ' is the anatomical ' + (spec[k][1] ? 'right' : 'left') + ' leg', e != null && eo != null && e < eo, { err: e, otherLegErr: eo });
    });
    noShared(name, ph, ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid']);
    eq(name + ': no hidden-leg flag', out.diag.legsCoincide, null);
    ok(name + ': no confidence lowered to a hidden leg\'s', ['l_foot', 'r_foot', 'l_toe', 'r_toe'].every(function (k) { return out.diag.confidence[k] > 0.2; }), out.diag.confidence);
    ok(name + ': some contact has a twin, but under COINCIDE_SHARE', out.diag.coincide > 0 && out.diag.coincide < G._core.C.COINCIDE_SHARE, out.diag.coincide);
  });
});
section('side, brief leg or ankle label swaps over many made-up clips: never the hidden-leg flag', function () {
  var flagged = 0, n = 0, maxShare = 0;
  for (var seed = 1; seed <= 40; seed++) [30, 60].forEach(function (fps) {
    var o = { view: 'side', facing: seed % 2 ? 1 : -1, fps: fps, dur: 2 + (seed % 5) * 0.7, seed: 500 + seed, P: 0.62 + (seed % 7) * 0.03,
      Tc: 0.2 + (seed % 4) * 0.02, noise: 1 + (seed % 3) * 2, swap: [0.5 + (seed % 5) * 0.2, 0.65 + (seed % 5) * 0.2], swapWhat: seed % 2 ? 'ankle' : 'leg' };
    var out = G.detect(runner(o).input);
    n++;
    if (out.diag.legsCoincide) flagged++;
    maxShare = Math.max(maxShare, out.diag.coincide);
  });
  eq('label swaps: clips flagged as a hidden leg (of ' + n + ')', flagged, 0);
  ok('label swaps: the share of twinned contacts stays under COINCIDE_SHARE', maxShare < G._core.C.COINCIDE_SHARE, maxShare);
});

// On a clip of about two strides (5-7 contacts) the one twin pair a brief label swap leaves already
// reaches COINCIDE_SHARE. A hidden leg twins contacts on each leg stride after stride, so the flag
// also needs COINCIDE_MIN twinned contacts on each leg. (Before, the clips below were flagged 'far
// leg looks hidden' and the picks' confidence cut to a quarter.)
function shortSwap(seed, fps, dur) {
  var s0 = 0.3 + (seed % 5) * 0.1 * dur / 2;
  return runner({ view: 'side', facing: seed % 2 ? 1 : -1, fps: fps, dur: dur, seed: 900 + seed, P: 0.62 + (seed % 7) * 0.03,
    Tc: 0.2 + (seed % 4) * 0.02, noise: 1 + (seed % 3) * 2, swap: [s0, s0 + 0.15], swapWhat: seed % 2 ? 'ankle' : 'leg' });
}
[[11, 30, 1.1], [11, 60, 1.1], [27, 60, 1.4]].forEach(function (c) {
  section('side, two strides only, one 0.15 s label swap leaves one twin pair (seed ' + c[0] + ', ' + c[1] + ' fps, ' + c[2] + ' s)', function () {
    var out = G.detect(shortSwap(c[0], c[1], c[2]).input), d = out.diag, name = 'two-stride swap ' + c.join('/');
    ok(name + ': the twins reach COINCIDE_SHARE (the case this guards)', d.coincide >= G._core.C.COINCIDE_SHARE, d.coincide);
    ok(name + ': but one leg has fewer than COINCIDE_MIN twinned contacts', Math.min(d.twinned.left, d.twinned.right) < G._core.C.COINCIDE_MIN, d.twinned);
    eq(name + ': no hidden-leg flag', d.legsCoincide, null);
    ok(name + ': every phase picked', ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'].every(function (k) { return out.phases[k] != null; }), out.phases);
  });
});
section('side, two strides only, one brief label swap, over many made-up clips: the hidden-leg flag is rare', function () {
  var flagged = 0, n = 0, onePair = 0, allTwinned = true;
  for (var seed = 1; seed <= 60; seed++) [30, 60].forEach(function (fps) {
    [1.1, 1.4].forEach(function (dur) {
      var d = G.detect(shortSwap(seed, fps, dur).input).diag;
      n++;
      if (d.coincide >= G._core.C.COINCIDE_SHARE && Math.min(d.twinned.left, d.twinned.right) < G._core.C.COINCIDE_MIN) onePair++;
      if (!d.legsCoincide) return;
      flagged++;
      if (Math.min(d.twinned.left, d.twinned.right) < G._core.C.COINCIDE_MIN) allTwinned = false;
    });
  });
  ok('two-stride swaps: clips at COINCIDE_SHARE with one twin pair exist (' + onePair + ' of ' + n + ')', onePair >= 10, onePair);
  ok('two-stride swaps: at most 10 of ' + n + ' flagged (22 before COINCIDE_MIN)', flagged <= 10, flagged);
  ok('two-stride swaps: a flagged clip has COINCIDE_MIN twinned contacts on each leg', allTwinned);
});
section('side, two strides only, far leg hidden: still flagged', function () {
  var flagged = 0, n = 0;
  for (var seed = 1; seed <= 30; seed++) [30, 60].forEach(function (fps) {
    [1.1, 1.4].forEach(function (dur) {
      var sim = runner({ view: 'side', facing: seed % 2 ? 1 : -1, fps: fps, dur: dur, seed: 900 + seed, P: 0.62 + (seed % 7) * 0.03,
        Tc: 0.2 + (seed % 4) * 0.02, noise: 1 + (seed % 3) * 2 });
      sim.input.frames.forEach(function (f) {
        if (f.kps) [11, 13, 15].forEach(function (j) { f.kps[j + 1] = [f.kps[j][0], f.kps[j][1], f.kps[j][2] * 0.8]; });
      });
      n++;
      if (G.detect(sim.input).diag.legsCoincide) flagged++;
    });
  });
  eq('two-stride hidden leg: clips flagged (of ' + n + ')', flagged, n);
});

// A rail or the near leg hides the far leg: MoveNet puts both legs' labels on the near leg for the
// whole clip. Leg identity is then unknowable; the detector must still pick every phase on distinct
// frames (the case behind the "two phases on one frame" guard), and it must say that the weaker
// leg's foot strike and toe-off may show the other leg, with lowered confidence.
[[30, 1], [60, -1]].forEach(function (c) {
  var fps = c[0], dir = c[1];
  section('side, far leg hidden (both leg labels on the near leg), ' + fps + ' fps, facing ' + (dir > 0 ? 'right' : 'left'), function () {
    var sim = runner({ view: 'side', facing: dir, fps: fps, dur: 3.0, seed: 61 + fps });
    // the far leg's labels sit on the near leg, scored lower (MoveNet is less sure of them)
    sim.input.frames.forEach(function (f) {
      if (f.kps) [11, 13, 15].forEach(function (j) { f.kps[j + 1] = [f.kps[j][0], f.kps[j][1], 0.6]; });
    });
    var out = G.detect(sim.input), ph = out.phases, keys = ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'];
    keys.forEach(function (k) { ok('hidden leg ' + fps + ': ' + k + ' picked', ph[k] != null, ph); });
    noShared('hidden leg ' + fps, ph, keys);
    var h = out.diag.legsCoincide;
    ok('hidden leg ' + fps + ': flagged', h != null, out.diag);
    if (h) {
      eq('hidden leg ' + fps + ': the weaker (right) leg is the suspect one', h.leg, 'right');
      ok('hidden leg ' + fps + ': its foot strike and toe-off are named', h.keys.indexOf('r_foot') >= 0 && h.keys.indexOf('r_toe') >= 0, h);
      ok('hidden leg ' + fps + ': their confidence is lowered below the left leg\'s',
        out.diag.confidence.r_foot < 0.5 * out.diag.confidence.l_foot && out.diag.confidence.r_toe < 0.5 * out.diag.confidence.l_toe, out.diag.confidence);
    }
    ok('hidden leg ' + fps + ': most contacts have a twin', out.diag.coincide >= 0.5, out.diag.coincide);
  });
});

// ── several tracks in one side clip (pose-v2's frames[].trk) ──────
// parts: [{sim, range: [t0, t1], trk}] made at the same fps and duration; a frame whose time lies in
// a part's range shows that part's person (track trk), other frames have no pose. cutAt: the time of
// a frame flagged as the first after a scene cut.
function splice(parts, cutAt) {
  var base = parts[0].sim.input, frames = [];
  base.frames.forEach(function (f0, k) {
    var f = { i: k, t: f0.t, dup: false, kps: null, trk: null };
    parts.forEach(function (p) {
      if (f0.t >= p.range[0] - 1e-9 && f0.t <= p.range[1] + 1e-9) { var src = p.sim.input.frames[k]; f.kps = src.kps; f.dup = src.dup; f.trk = p.trk; }
    });
    if (cutAt != null && Math.abs(f0.t - cutAt) < 1e-6) f.cut = true;
    frames.push(f);
  });
  return { input: { view: base.view, meta: base.meta, frames: frames, manifest: base.manifest }, parts: parts };
}
function partAt(sp, f) {
  var t = sp.input.frames[f].t;
  return sp.parts.filter(function (p) { return t >= p.range[0] - 1e-9 && t <= p.range[1] + 1e-9; })[0] || null;
}
// every side pick within 1 frame of a true event of its leg, of the person shown in its frame;
// wantTrk: the track every pick must be on (or undefined)
function checkSpliced(name, sp, wantTrk) {
  var out = G.detect(sp.input), ph = out.phases;
  var spec = { l_foot: ['load', 0], r_foot: ['load', 1], l_toe: ['toe', 0], r_toe: ['toe', 1], mid: ['mid', null] };
  Object.keys(spec).forEach(function (k) {
    var p = ph[k] == null ? null : partAt(sp, ph[k]);
    ok(name + ': ' + k + ' is on a posed frame', p != null, { pick: ph[k] });
    if (!p) return;
    if (wantTrk !== undefined) eq(name + ': ' + k + ' is on the runner\'s track', p.trk, wantTrk);
    var leg = spec[k][1];
    if (leg == null) {
      var em = err(p.sim, ph[k], 'mid', [0, 1]);
      ok(name + ': mid within 1 frame of a true mid-stance', em != null && em <= 1, { pick: ph[k], err: em });
      return;
    }
    var e = err(p.sim, ph[k], spec[k][0], [leg]), eo = err(p.sim, ph[k], spec[k][0], [1 - leg]);
    ok(name + ': ' + k + ' within 1 frame of a true ' + (leg ? 'right ' : 'left ') + spec[k][0], e != null && e <= 1, { pick: ph[k], err: e });
    ok(name + ': ' + k + ' is the anatomical ' + (leg ? 'right' : 'left') + ' leg', e != null && eo != null && e < eo, { err: e, otherLegErr: eo });
  });
  noShared(name, ph, Object.keys(spec));
  return out;
}

// A bigger person (someone running past nearer the camera) crosses the picture after the runner has
// gone. pose-v2 ranks the bigger person first (track 0); the runner is posed in more frames. (The
// picture is 1000 px tall here so the bigger person's feet stay in it.)
[1, -1].forEach(function (dir) {
  section('side, the runner then a bigger passer-by (another track), facing ' + (dir > 0 ? 'right' : 'left'), function () {
    var a = runner({ view: 'side', facing: dir, fps: 30, dur: 3.0, seed: 71, x0: 520 });
    var b = runner({ view: 'side', facing: -dir, fps: 30, dur: 3.0, seed: 72, sc: 240, hy0: 400, P: 0.8, t0: 0.05, x0: 760 });
    var sp = splice([{ sim: a, range: [0, 1.7], trk: 1 }, { sim: b, range: [1.95, 2.95], trk: 0 }]);
    sp.input.meta = { fps: 30, times: a.input.meta.times, w: W, h: 1000 };
    var out = checkSpliced('passer-by ' + dir, sp, 1);
    eq('passer-by ' + dir + ': the runner is the track posed in most frames', out.diag.tracks.main, 1);
    eq('passer-by ' + dir + ': pickTrk names the runner\'s track', JSON.stringify(out.diag.pickTrk), JSON.stringify({ l_foot: 1, r_foot: 1, l_toe: 1, r_toe: 1, mid: 1 }));
    eq('passer-by ' + dir + ': the runner\'s facing', out.diag.dir, dir);
  });
});

// The runner passes the camera, turns out of shot and comes back the other way: pose-v2 keeps the
// return as a second track. Each pass is read in its own direction, so every pick is on the right
// leg whichever pass it comes from.
[[30, 1], [60, -1]].forEach(function (c) {
  var fps = c[0], dir = c[1];
  section('side, out and back past the camera (two tracks, two directions), ' + fps + ' fps', function () {
    var a = runner({ view: 'side', facing: dir, fps: fps, dur: 3.2, seed: 81 + fps });
    var b = runner({ view: 'side', facing: -dir, fps: fps, dur: 3.2, seed: 82 + fps, t0: 0.31 });
    var sp = splice([{ sim: a, range: [0, 1.5], trk: 0 }, { sim: b, range: [1.9, 3.2], trk: 1 }]);
    var out = checkSpliced('out and back ' + fps, sp);
    var fa = out.diag.facingAt;
    eq('out and back ' + fps + ': facingAt per input frame', fa.length, sp.input.frames.length);
    ok('out and back ' + fps + ': first pass read as facing ' + dir, sp.input.frames.every(function (f, k) { return f.t > 1.5 || fa[k] === dir; }));
    ok('out and back ' + fps + ': return pass read as facing ' + (-dir), sp.input.frames.every(function (f, k) { return f.t < 1.9 || fa[k] === -dir; }));
    eq('out and back ' + fps + ': the clip facing is the main track\'s', out.diag.dir, dir);
    // the same clip with the passes as one track but a scene cut between them reads the same way
    var cutSp = splice([{ sim: a, range: [0, 1.5] }, { sim: b, range: [1.9, 3.2] }], sp.input.frames.filter(function (f) { return f.t >= 1.9 - 1e-9; })[0].t);
    var cut = checkSpliced('out and back ' + fps + ', cut, no tracks', cutSp);
    ok('out and back ' + fps + ', cut, no tracks: each side of the cut in its own direction',
      cutSp.input.frames.every(function (f, k) { return f.t > 1.5 && f.t < 1.9 || cut.diag.facingAt[k] === (f.t <= 1.5 ? dir : -dir); }));
    // without tracks or cuts the clip is one stretch with one facing direction (as before tracks were read)
    var oneSp = splice([{ sim: a, range: [0, 1.5] }, { sim: b, range: [1.9, 3.2] }]);
    var one = G.detect(oneSp.input);
    ok('out and back ' + fps + ', no tracks, no cut: one facing direction', one.diag.facingAt.every(function (v) { return v === one.diag.dir; }), one.diag.facingAt);
  });
});

// The runner's own pass hides the right ankle (scored under the floor), so its right-leg events
// come from a second pass of the same runner: they are used, not placed from the steps around.
section('side, the right leg seen only on a second pass (another track)', function () {
  var a = runner({ view: 'side', facing: 1, fps: 30, dur: 3.0, seed: 91, rScore: 0.1 });
  var b = runner({ view: 'side', facing: 1, fps: 30, dur: 3.0, seed: 92 });
  var sp = splice([{ sim: a, range: [0, 1.75], trk: 0 }, { sim: b, range: [2.0, 3.0], trk: 1 }]);
  var out = G.detect(sp.input), ph = out.phases;
  eq('second pass: the runner\'s main track', out.diag.tracks.main, 0);
  ['r_foot', 'r_toe'].forEach(function (k) {
    eq('second pass: ' + k + ' comes from the second pass', out.diag.pickTrk[k], 1);
    ok('second pass: ' + k + ' was seen (has a confidence)', typeof out.diag.confidence[k] === 'number', out.diag.confidence);
    var p = partAt(sp, ph[k]), kind = k === 'r_foot' ? 'load' : 'toe';
    var e = p ? err(p.sim, ph[k], kind, [1]) : null;
    ok('second pass: ' + k + ' within 1 frame of a true right ' + kind, e != null && e <= 1, { pick: ph[k], err: e });
  });
  eq('second pass: l_foot stays on the main track', out.diag.pickTrk.l_foot, 0);
});

section('side, duplicate frames (every 3rd picture repeated), 60 fps container', function () {
  var sim = runner({ view: 'side', facing: -1, fps: 60, dur: 3.0, dupEvery: 3, swap: [1.58, 1.71], seed: 51 });
  var out = checkSide('dups', sim);
  checkLegSwap('dups', sim, out);
});

section('side, duplicate frames (every 2nd picture repeated: 15 fps content in 30 fps)', function () {
  var sim = runner({ view: 'side', facing: 1, fps: 30, dur: 3.0, dupEvery: 2, seed: 52 });
  checkSide('dups 2', sim);
});

[15, 30, 60].forEach(function (fps) {
  section('side, two strides only (' + fps + ' fps)', function () {
    var sim = runner({ view: 'side', facing: 1, fps: fps, dur: 1.6, t0: 0.12, seed: 60 + fps });
    checkSide('two strides ' + fps, sim);
  });
});

// ── front / back views ───────────────────────────────────────────
['front', 'back'].forEach(function (view) {
  [15, 30, 60].forEach(function (fps) {
    section(view + ', ' + fps + ' fps', function () {
      var sim = runner({ view: view, fps: fps, dur: 3.0, grow: view === 'front' ? 0.05 : -0.05, seed: (view === 'front' ? 700 : 800) + fps });
      var out = checkFrontBack(view + ' ' + fps, sim);
      checkLegSwap(view + ' ' + fps, sim, out);
      // the picks should come from the trunk-bob mid-stances, not the last-resort rule
      ok(view + ' ' + fps + ': mid-stances found from the trunk bob, picks carry a confidence',
        out.diag.mids > 0 && typeof out.diag.confidence.l === 'number' && typeof out.diag.confidence.r === 'number',
        { mids: out.diag.mids, confidence: out.diag.confidence });
      eq(view + ' ' + fps + ': in its own slot no frame relabelled (mirrorShare 0)', out.diag.mirrorShare, 0);
    });
  });
  section(view + ', 30 fps, MoveNet mirrors the leg labels for ~0.2 s', function () {
    var sim = runner({ view: view, fps: 30, dur: 3.0, swap: [1.2, 1.4], seed: view === 'front' ? 901 : 902 });
    var out = checkFrontBack(view + ' mirrored', sim);
    checkLegSwap(view + ' mirrored', sim, out);
  });
  section(view + ', two strides only, 30 fps', function () {
    var sim = runner({ view: view, fps: 30, dur: 1.6, t0: 0.12, seed: view === 'front' ? 911 : 912 });
    checkFrontBack(view + ' two strides', sim);
  });
  // The legs and the upper body are put in anatomical order separately (diag.legSwap for hips,
  // knees and ankles; diag.armSwap for shoulders, elbows, wrists, eyes and ears).
  section(view + ', 30 fps, MoveNet mirrors the WHOLE body for ~0.2 s', function () {
    var sim = runner({ view: view, fps: 30, dur: 3.0, swap: [1.2, 1.4], swapWhat: 'body', seed: view === 'front' ? 921 : 922 });
    var out = checkFrontBack(view + ' body mirrored', sim);
    checkLegSwap(view + ' body mirrored', sim, out);
    eq(view + ' body mirrored: armSwap true exactly on the mirrored frames', JSON.stringify(out.diag.armSwap), JSON.stringify(sim.swapped));
  });
  // Every frame's labels the other way round for the slot. From the poses alone this is the same
  // as a clip of the other view in this slot (next section): every frame is relabelled, and
  // mirrorShare says so (scan-v2 then warns that the clip may be in the wrong box).
  section(view + ', 30 fps, every frame\'s labels the other way round for the slot', function () {
    var sim = runner({ view: view, fps: 30, dur: 3.0, swap: [0, 3], swapWhat: 'body', seed: view === 'front' ? 923 : 924 });
    var out = G.detect(sim.input);
    ok(view + ' all mirrored: legs relabelled on every frame', out.diag.legSwap.every(Boolean));
    ok(view + ' all mirrored: arms relabelled on every frame', out.diag.armSwap.every(Boolean));
    eq(view + ' all mirrored: mirrorShare 1', out.diag.mirrorShare, 1);
  });
  // A true clip of the other view, labelled anatomically, put in this slot: the relabel puts left
  // on the runner's right on (nearly) every frame. mirrorShare is above one half; in its own slot 0.
  section(view + ', 30 fps, a ' + (view === 'front' ? 'back' : 'front') + ' clip in the ' + view + ' slot', function () {
    var other = view === 'front' ? 'back' : 'front';
    [11, 12, 13].forEach(function (seed) {
      var sim = runner({ view: other, fps: 30, dur: 3.0, seed: seed });
      var own = G.detect(sim.input);
      var out = G.detect({ view: view, meta: sim.input.meta, frames: sim.input.frames, manifest: { view: view } });
      eq(other + ' clip seed ' + seed + ', own slot: mirrorShare 0', own.diag.mirrorShare, 0);
      ok(other + ' clip seed ' + seed + ' in the ' + view + ' slot: mirrorShare above one half', out.diag.mirrorShare > 0.5, out.diag.mirrorShare);
      ok(other + ' clip seed ' + seed + ' in the ' + view + ' slot: legs relabelled on most frames',
        out.diag.legSwap.filter(Boolean).length * 2 > out.diag.legSwap.length, out.diag.legSwap.filter(Boolean).length);
    });
  });
  section(view + ', 30 fps, under 10 frames with both hips: no mirrorShare', function () {
    var sim = runner({ view: view, fps: 30, dur: 0.3, seed: view === 'front' ? 929 : 930 });
    eq(view + ' 9 frames: mirrorShare null', G.detect(sim.input).diag.mirrorShare, null);
  });
  section(view + ', 30 fps, MoveNet mirrors the legs only: the arms keep their labels', function () {
    var sim = runner({ view: view, fps: 30, dur: 3.0, swap: [1.2, 1.4], seed: view === 'front' ? 925 : 926 });
    var out = G.detect(sim.input);
    checkLegSwap(view + ' legs mirrored', sim, out);
    ok(view + ' legs mirrored: no arm relabelled', !out.diag.armSwap.some(Boolean), out.diag.armSwap);
  });
  section(view + ', 30 fps, whole body mirrored with unconfident shoulders: the arms follow the legs', function () {
    var sim = runner({ view: view, fps: 30, dur: 3.0, swap: [1.2, 1.4], swapWhat: 'body', shScore: 0.1, seed: view === 'front' ? 927 : 928 });
    var out = G.detect(sim.input);
    eq(view + ' weak shoulders: armSwap = legSwap', JSON.stringify(out.diag.armSwap), JSON.stringify(out.diag.legSwap));
    ok(view + ' weak shoulders: the mirrored frames relabelled', out.diag.armSwap.some(Boolean));
  });
});
section('side views keep MoveNet\'s arm labels', function () {
  var sim = runner({ view: 'side', facing: 1, fps: 30, dur: 2.0, seed: 931 });
  var out = G.detect(sim.input);
  ok('side: armSwap all false, one per frame', out.diag.armSwap.length === sim.input.frames.length && !out.diag.armSwap.some(Boolean));
});

// ── degenerate input ─────────────────────────────────────────────
section('no pose at all', function () {
  var sim = runner({ view: 'side', facing: 1, fps: 30, dur: 1.0 });
  sim.input.frames.forEach(function (f) { f.kps = null; });
  var threw = null, out = null;
  try { out = G.detect(sim.input); } catch (e) { threw = e.message; }
  ok('no pose: does not throw', threw == null, threw);
  if (out) eq('no pose: legSwap length', out.diag.legSwap.length, sim.input.frames.length);
  var none = G.detect({ view: 'front', meta: { fps: 30, times: [], w: W, h: H }, frames: [], manifest: { view: 'front' } });
  ok('empty clip: phases null', none.phases.l === null && none.phases.r === null, none.phases);
});

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
