// ════════════════════════════════════════════════════════════════
// esformlab/frame-store.test.js
//
// Checks of FrameStore's coverage (the share of a clip that was loaded; under
// 90% the scan says "Only part of the ... video could be loaded") and of the
// frame rate it reports. Run with plain node:
//
//   node esformlab/frame-store.test.js
//
// No browser, no video: the pure maths (FrameStore._core) on made-up frame
// times, then the real FrameStore.extract driven in a node vm by a fake
// <video> that "presents" made-up frame times through requestVideoFrameCallback
// and answers seeks with the frame shown at the sought time. Clips: constant
// 24/25/30/50/60 fps, a variable frame rate (30 fps dropping to 24), timestamp
// jitter, clips longer than the stored-frame cap, and clips that really lose
// frames (a stretch the decoder never shows, the end cut off, and playback that
// stalls part-way where the capped seek fill (maxSeeks) can fetch only some of
// the rest: the frames it gives up on count as missing, in frames the keep rule
// would have stored, so a stall past the frame cap, at 50 fps on a phone or with
// jittered timestamps reads what the store really lacks).
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');

var SRC = fs.readFileSync(path.join(__dirname, 'frame-store.js'), 'utf8');
var F = require(path.join(__dirname, 'frame-store.js'));
var C = F._core;

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function near(label, got, want, tol) { ok(label, typeof got === 'number' && Math.abs(got - want) <= tol, { got: got, want: want }); }

// ── made-up frame times ──
function rng(seed) { var s = seed >>> 0 || 1; return function () { s = (s * 16807) % 2147483647; return s / 2147483647; }; }
function cfr(fps, dur) { var out = []; for (var i = 0; i / fps < dur - 1e-9; i++) out.push(i / fps); return out; }
// rates: [[fps, share of the clip], ...]
function vfr(dur, rates) {
  var out = [], t = 0;
  rates.forEach(function (r) { var end = t + dur * r[1]; while (t < end - 1e-9) { out.push(t); t += 1 / r[0]; } });
  return out;
}
function jitter(fps, dur, j, seed) {
  var r = rng(seed), out = cfr(fps, dur).map(function (t, i) { return i ? Math.max(0, t + (2 * r() - 1) * j) : 0; });
  return out.sort(function (a, b) { return a - b; });
}
function gapsOf(times) { var g = []; for (var i = 1; i < times.length; i++) g.push(times[i] - times[i - 1]); return g; }
// what the keep rule stores from presented times (FrameStore keeps a frame once 0.9 x minInterval
// has passed since the last kept one)
function keep(times, minInterval) {
  var out = [], last = -Infinity;
  times.forEach(function (t) { if (t - last >= 0.9 * minInterval) { out.push(t); last = t; } });
  return out;
}

// ── typicalStep ──
console.log('typicalStep');
near('step: 30 fps', C.typicalStep(gapsOf(cfr(30, 8))), 1 / 30, 1e-9);
near('step: 30 fps with +-5 ms jitter is still 1/30', C.typicalStep(gapsOf(jitter(30, 8, 0.005, 7))), 1 / 30, 0.002);
near('step: 30 fps for 30%, then 24 fps', C.typicalStep(gapsOf(vfr(8, [[30, 0.3], [24, 0.7]]))), 1 / 24, 1e-9);
ok('step: no gaps', C.typicalStep([]) === 0 && C.typicalStep(null) === 0);
near('step: gaps under 2 ms are not frame steps', C.typicalStep([0.001, 0.0005, 0.04, 0.04, 0.001]), 0.04, 1e-12);

// ── coverageOf ──
console.log('coverageOf');
var PHONE_MIN = 1 / 30, DESK_MIN = 1 / 60;
function cov(times, dur, minInterval) {
  var stored = keep(times, minInterval);
  return C.coverageOf(stored, dur, C.typicalStep(gapsOf(times)), minInterval);
}
ok('coverage: 30 fps, every frame', cov(cfr(30, 8), 8, DESK_MIN) === 1);
ok('coverage: 50 fps on a phone (every other frame kept)', cov(cfr(50, 8), 8, PHONE_MIN) === 1, cov(cfr(50, 8), 8, PHONE_MIN));
ok('coverage: 60 fps on a phone', cov(cfr(60, 8), 8, PHONE_MIN) === 1);
ok('coverage: 25 fps on a phone', cov(cfr(25, 8), 8, PHONE_MIN) === 1);
ok('coverage: 30 fps dropping to 24 fps (phone)', cov(vfr(8, [[30, 0.3], [24, 0.7]]), 8, PHONE_MIN) === 1);
ok('coverage: 60 fps dropping to 30 fps (desktop)', cov(vfr(8, [[60, 0.5], [30, 0.5]]), 8, DESK_MIN) === 1);
ok('coverage: 30 fps, +-5 ms jitter (desktop)', cov(jitter(30, 8, 0.005, 7), 8, DESK_MIN) === 1);
// longer than the cap: minInterval = duration / maxFrames
ok('coverage: phone, 30 fps, 30 s (600-frame cap)', cov(cfr(30, 30), 30, 30 / 600) === 1);
ok('coverage: phone, 30 fps, 23 s', cov(cfr(30, 23), 23, 23 / 600) === 1);
ok('coverage: desktop, 60 fps, 20 s (900-frame cap)', cov(cfr(60, 20), 20, 20 / 900) === 1);
ok('coverage: desktop, 30 fps, 40 s', cov(cfr(30, 40), 40, 40 / 900) === 1);
// real holes
var holed = cfr(30, 8).filter(function (t) { return t < 3 || t >= 5; });
near('coverage: 2 s of an 8 s clip never loaded', C.coverageOf(holed, 8, 1 / 30, DESK_MIN), 0.75, 0.01);
var cutEnd = cfr(30, 8).filter(function (t) { return t < 5.6; });
near('coverage: the last 30% never loaded', C.coverageOf(cutEnd, 8, 1 / 30, DESK_MIN), 0.7, 0.01);
var lateStart = cfr(30, 8).filter(function (t) { return t >= 1; });
near('coverage: the first second never loaded', C.coverageOf(lateStart, 8, 1 / 30, DESK_MIN), 0.875, 0.01);
ok('coverage: one missing frame is not a hole', C.coverageOf(cfr(30, 8).filter(function (t, i) { return i !== 100; }), 8, 1 / 30, DESK_MIN) > 0.995);
ok('coverage: no frames', C.coverageOf([], 8, 1 / 30, DESK_MIN) === 0);
ok('coverage: unknown duration', C.coverageOf([0, 0.1], NaN, 1 / 30, DESK_MIN) === 1);
ok('coverage: unknown step taken as 1/30 s', C.coverageOf(cfr(30, 8), 8, 0, DESK_MIN) === 1);
// frames the extractor gave up on: playback stopped at 5 s of a 15 s clip and the capped seeks
// filled every other frame of the rest, so each stored gap (2 frames) fits inside the allowance
var stallAll = cfr(30, 15);
var stallKept = stallAll.filter(function (t, i) { return t < 5 || i % 2 === 0; });
var stallGaveUp = stallAll.filter(function (t, i) { return t >= 5 && i % 2 === 1; }).map(function (t) { return t + 1 / 60; });
ok('coverage: the thinned stall fits the allowance gap by gap (why gaveUp is needed)', C.coverageOf(stallKept, 15, 1 / 30, PHONE_MIN) === 1);
near('coverage: thinned stall, each given-up frame counts', C.coverageOf(stallKept, 15, 1 / 30, PHONE_MIN, { times: stallGaveUp, each: 1 / 30 }), 2 / 3, 0.01);
ok('coverage: given-up frames with each = 0 count nothing', C.coverageOf(stallKept, 15, 1 / 30, PHONE_MIN, { times: stallGaveUp, each: 0 }) === 1);
// a 2 s hole whose seeks all failed: the gap and its given-up targets are one loss, not two
var holeGaveUp = cfr(30, 8).filter(function (t) { return t >= 3 && t < 5; });
near('coverage: a failed hole is not counted twice', C.coverageOf(holed, 8, 1 / 30, DESK_MIN, { times: holeGaveUp, each: 1 / 30 }), 0.75, 0.01);
// given-up targets count at most their gap, and after the last stored frame too
near('coverage: given-up targets never count more than their gap', C.coverageOf(cfr(30, 8).filter(function (t, i) { return i !== 1 && i !== 2; }), 8, 1 / 30, DESK_MIN, { times: [0.05, 0.05, 0.05, 0.05, 0.05], each: 1 }), 1 - 0.1 / 8, 1e-6);
// (last stored frame at 236/30 s: a 0.133 s end gap, 0.068 s past the desktop allowance)
near('coverage: given-up targets after the last stored frame count', C.coverageOf(cfr(30, 8).slice(0, 237), 8, 1 / 30, DESK_MIN, { times: [7.95], each: 0.12 }), 1 - 0.12 / 8, 1e-6);
// (first stored frame at 0.1 s: 0.035 s past the allowance)
near('coverage: given-up targets before the first stored frame count', C.coverageOf(cfr(30, 8).slice(3), 8, 1 / 30, DESK_MIN, { times: [0.02, 0.05], each: 0.04 }), 1 - 0.08 / 8, 1e-6);
ok('coverage: holeAllowance, phone 30 fps', Math.abs(C.holeAllowance(1 / 30, PHONE_MIN) - 0.08) < 1e-9);

// ── keptSpacing: the spacing the keep rule stores, from the frames playback presented ──
console.log('keptSpacing');
near('kept spacing: 30 fps, every frame kept', C.keptSpacing(gapsOf(cfr(30, 4)), 1 / 30, PHONE_MIN), 1 / 30, 1e-9);
near('kept spacing: desktop 60 fps past the frame cap keeps every other frame', C.keptSpacing(gapsOf(cfr(60, 4)), 1 / 60, 20 / 900), 1 / 30, 1e-9);
near('kept spacing: 50 fps on a phone keeps every other frame', C.keptSpacing(gapsOf(cfr(50, 4)), 1 / 50, PHONE_MIN), 0.04, 1e-9);
near('kept spacing: phone 30 fps past the frame cap (23 s)', C.keptSpacing(gapsOf(cfr(30, 4)), 1 / 30, 23 / 600), 2 / 30, 1e-9);
var jit8 = jitter(30, 15, 0.008, 5), jitKept = keep(jit8, PHONE_MIN).filter(function (t) { return t >= 13; });
near('kept spacing: jittered timestamps on a phone skip frames, so it is wider than 1/30 s',
  C.keptSpacing(gapsOf(jit8), C.typicalStep(gapsOf(jit8)), PHONE_MIN), (jitKept[jitKept.length - 1] - jitKept[0]) / (jitKept.length - 1), 0.002);
ok('kept spacing: jittered, wider than the typical gap', C.keptSpacing(gapsOf(jit8), C.typicalStep(gapsOf(jit8)), PHONE_MIN) > 1.2 / 30);
near('kept spacing: frames playback dropped count as the steps they were',
  C.keptSpacing(gapsOf(cfr(30, 4).filter(function (t, i) { return i % 5 !== 3; })), 1 / 30, PHONE_MIN), 1 / 30, 1e-9);
near('kept spacing: only the last 2 s count (30 fps, then 24 fps)', C.keptSpacing(gapsOf(vfr(8, [[30, 0.5], [24, 0.5]])), 1 / 24, PHONE_MIN), 1 / 24, 1e-9);
ok('kept spacing: under 8 intervals is unknown', C.keptSpacing(gapsOf(cfr(30, 0.2)), 1 / 30, PHONE_MIN) === 0 && C.keptSpacing([], 1 / 30, PHONE_MIN) === 0);

// ── gaveUpEach: seconds each given-up seek target counts for ──
console.log('gaveUpEach');
// targets as far apart as the kept frames: each given-up one is one frame lost (the count rule)
near('given up: targets at the kept spacing, each one counts a full target spacing', C.gaveUpEach({ ok: 150, dup: 0, gaveUp: 150 }, 1 / 30, 1 / 30), 1 / 30, 1e-9);
// dups at the kept spacing mean no frame there, which the gap rule already counts: a given-up
// target never counts more than one target spacing
near('given up: dups never make a given-up target count more than one target spacing', C.gaveUpEach({ ok: 100, dup: 50, gaveUp: 150 }, 1 / 30, 1 / 30), 1 / 30, 1e-9);
near('given up: dups toward a span closer than the kept frames still count', C.gaveUpEach({ ok: 100, dup: 50, gaveUp: 150 }, 1 / 45, 1 / 30), ((100 + 50 + 150) / 45 - 100 / 30) / 150, 1e-9);
// desktop 60 fps, 20 s: 450 targets 1/45 s apart after a stall at 10 s, 300 sought, every one a
// new frame: 300 frames 1/30 s apart is all the keep rule would store there, nothing is lost
ok('given up: targets closer than the kept frames, found frames at the kept spacing: nothing lost', C.gaveUpEach({ ok: 300, dup: 0, gaveUp: 150 }, 1 / 45, 1 / 30) < 0.001 / 150);
// phone 50 fps (kept 0.04 s apart), targets 1/30 s apart: 210 targets over 7 s, 150 found
near('given up: phone 50 fps, the loss is the kept frames not found', C.gaveUpEach({ ok: 150, dup: 0, gaveUp: 60 }, 1 / 30, 0.04) * 60, 7 - 150 * 0.04, 1e-9);
ok('given up: nothing given up counts nothing', C.gaveUpEach({ ok: 300, dup: 20, gaveUp: 0 }, 1 / 30, 1 / 30) === 0);
// kept spacing unknown (nothing from playback): the tried seeks' hit rate decides
near('given up: kept spacing unknown, counts target spacing x hit rate', C.gaveUpEach({ ok: 120, dup: 30, gaveUp: 90 }, 1 / 30, 0), 0.8 / 30, 1e-9);
ok('given up: kept spacing unknown and every tried seek showed a stored frame: nothing there to find', C.gaveUpEach({ ok: 0, dup: 150, gaveUp: 90 }, 1 / 30, 0) === 0);

// ── the real extract(), driven by a fake <video> ──
// frameTimes: the presentation times the clip has; shown: the ones playback presents (default all);
// seekable: whether a seek can show a frame that playback did not present (default true).
function makeWorld(frameTimes, duration, shown, seekable) {
  var presented = shown || frameTimes;
  function FakeVideo() {
    this.listeners = {}; this.cbs = []; this.paused = true; this.playbackRate = 1; this.readyState = 0;
    this.videoWidth = 0; this.videoHeight = 0; this.duration = NaN; this.error = null; this._idx = 0; this._handle = 0; this._ct = 0; this._src = null;
  }
  FakeVideo.prototype.addEventListener = function (n, f) { (this.listeners[n] = this.listeners[n] || []).push(f); };
  FakeVideo.prototype.removeEventListener = function (n, f) { var a = this.listeners[n] || [], i = a.indexOf(f); if (i >= 0) a.splice(i, 1); };
  FakeVideo.prototype.emit = function (n) { (this.listeners[n] || []).slice().forEach(function (f) { f({ type: n }); }); };
  FakeVideo.prototype.load = function () {
    var v = this; if (!v._src) return;
    setTimeout(function () { v.videoWidth = 1920; v.videoHeight = 1080; v.duration = duration; v.readyState = 4; v.emit('loadedmetadata'); }, 1);
  };
  Object.defineProperty(FakeVideo.prototype, 'src', { get: function () { return this._src; }, set: function (x) { this._src = x; } });
  FakeVideo.prototype.removeAttribute = function () { this._src = null; };
  FakeVideo.prototype.setAttribute = function () {};
  FakeVideo.prototype.requestVideoFrameCallback = function (f) { this.cbs.push(f); return ++this._handle; };
  FakeVideo.prototype.cancelVideoFrameCallback = function () {};
  FakeVideo.prototype.play = function () {
    var v = this;
    if (!v.paused) return Promise.resolve();
    v.paused = false;
    var tick = function () {
      if (v.paused) return;
      if (v._idx >= presented.length) { v.paused = true; v.emit('ended'); return; }
      var t = presented[v._idx++], cbs = v.cbs; v.cbs = [];
      cbs.forEach(function (f) { f(0, { mediaTime: t }); });
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
    return Promise.resolve();
  };
  FakeVideo.prototype.pause = function () { this.paused = true; };
  Object.defineProperty(FakeVideo.prototype, 'currentTime', {
    get: function () { return this._ct; },
    set: function (t) {
      var v = this; v._ct = t;
      setTimeout(function () {
        // the frame shown at t: the last one at or before t (of the presented ones when not seekable)
        var list = seekable === false ? presented : frameTimes, ft = list[0];
        for (var i = 0; i < list.length; i++) { if (list[i] <= t + 1e-9) ft = list[i]; else break; }
        var cbs = v.cbs; v.cbs = [];
        cbs.forEach(function (f) { f(0, { mediaTime: ft }); });
        v.emit('seeked');
      }, 1);
    }
  });
  var ctx = {
    HTMLVideoElement: FakeVideo, console: { log: function () {}, warn: function () {} },
    document: { visibilityState: 'visible', createElement: function () {
      return { width: 0, height: 0, getContext: function () { return { drawImage: function () {} }; }, toBlob: function (cb) { setTimeout(function () { cb({ size: 1000 }); }, 0); } };
    } },
    URL: { createObjectURL: function () { return 'blob:made-up'; }, revokeObjectURL: function () {} },
    performance: performance, setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval,
    Promise: Promise, Map: Map
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: 'frame-store.js' });
  return { FrameStore: ctx.FrameStore, video: new FakeVideo() };
}
// the page's FRAME_STORE_OPTS, read from esformlab/index.html so these checks
// follow any retune of the phone and desktop caps
var PAGE_OPTS = (function () {
  var html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  var m = /var FRAME_STORE_OPTS = IS_MOBILE_RUNNER\s*\?\s*(\{[^{}]*\})\s*:\s*(\{[^{}]*\});/.exec(html);
  if (!m) throw new Error('FRAME_STORE_OPTS = IS_MOBILE_RUNNER ? {...} : {...}; not found in esformlab/index.html');
  return { phone: vm.runInNewContext('(' + m[1] + ')'), desk: vm.runInNewContext('(' + m[2] + ')') };
})();
var PHONE = PAGE_OPTS.phone, DESK = PAGE_OPTS.desk;
ok('page opts: both presets carry every cap',
  ['maxDim', 'maxFps', 'maxFrames', 'quality', 'maxRate', 'maxSeeks', 'cacheMax'].every(function (k) { return typeof PHONE[k] === 'number' && typeof DESK[k] === 'number'; }), PAGE_OPTS);
ok('page opts: the coverage checks above use the page\'s frame rates', PHONE_MIN === 1 / PHONE.maxFps && DESK_MIN === 1 / DESK.maxFps, PAGE_OPTS);
async function extract(frameTimes, duration, opts, shown, seekable) {
  var w = makeWorld(frameTimes, duration, shown, seekable);
  return w.FrameStore.extract({ name: 'made-up.mp4' }, w.video, opts);
}

async function extractChecks() {
  console.log('extract (fake video)');
  var cases = [
    ['phone, 50 fps, 8 s', cfr(50, 8), 8, PHONE, 50],
    ['phone, 30 fps dropping to 24 fps', vfr(8, [[30, 0.3], [24, 0.7]]), 8, PHONE, 24],
    ['desktop, 60 fps dropping to 30 fps', vfr(8, [[60, 0.5], [30, 0.5]]), 8, DESK, null],
    ['desktop, 30 fps, +-5 ms jitter', jitter(30, 8, 0.005, 7), 8, DESK, 30],
    ['desktop, 30 fps, one frame 8 ms early', cfr(30, 8).map(function (t, i) { return i === 100 ? t - 0.008 : t; }), 8, DESK, 30],
    ['phone, 30 fps, 23 s', cfr(30, 23), 23, PHONE, 30],
    ['desktop, 60 fps, 20 s', cfr(60, 20), 20, DESK, 60],
    ['desktop, 30 fps, 40 s', cfr(30, 40), 40, DESK, 30],
    ['phone, 30 fps, 8 s', cfr(30, 8), 8, PHONE, 30],
    ['desktop, 25 fps, 8 s', cfr(25, 8), 8, DESK, 25]
  ];
  for (var k = 0; k < cases.length; k++) {
    var c = cases[k], st = await extract(c[1], c[2], c[3]);
    ok(c[0] + ': stored frames', st.ok && st.frameCount() > 0, st.error);
    ok(c[0] + ': coverage 100% (no "only part of the video" warning)', st.coverage === 1, { coverage: st.coverage, frames: st.frameCount() });
    if (c[4] != null) ok(c[0] + ': fps ' + c[4], st.fps === c[4], st.fps);
  }
  // real losses: playback never presents 3-5 s and seeking cannot show those frames either
  var all = cfr(30, 8), shown = all.filter(function (t) { return t < 3 || t >= 5; });
  var lost = await extract(all, 8, DESK, shown, false);
  ok('desktop, 2 s never decoded: under 90%', lost.coverage < 0.9 && lost.coverage > 0.7, lost.coverage);
  var tail = await extract(all, 8, PHONE, all.filter(function (t) { return t < 5; }), false);
  ok('phone, the last 3 s never decoded: under 90%', tail.coverage < 0.9 && tail.coverage > 0.55, tail.coverage);
  // a stretch playback skipped but seeking can show is filled, and counts
  var filled = await extract(all, 8, DESK, shown, true);
  ok('desktop, 2 s skipped by playback but seekable: filled, 100%', filled.coverage === 1 && filled.frameCount() === all.length, { coverage: filled.coverage, frames: filled.frameCount() });

  // playback stalls part-way; seeking can show every frame of the rest, but only maxSeeks of
  // them are sought (spread evenly), so the stored gaps are 2-3 frames: a real loss
  var stalls = [
    // [label, fps, seconds, playback stops at (s), opts, coverage of the old count-based rule]
    ['phone, 30 fps, 15 s, playback stops at 5 s', 30, 15, 5, PHONE, 0.67],
    ['phone, 30 fps, 20 s, playback stops at 8 s', 30, 20, 8, PHONE, 0.65],
    ['phone, 30 fps, 10 s, playback stops at 3 s', 30, 10, 3, PHONE, 0.80],
    ['desktop, 30 fps, 30 s, playback stops at 8 s', 30, 30, 8, DESK, 0.60]
  ];
  for (k = 0; k < stalls.length; k++) {
    var s = stalls[k], sAll = cfr(s[1], s[2]);
    var stl = await extract(sAll, s[2], s[4], sAll.filter(function (t) { return t < s[3]; }), true);
    ok(s[0] + ', thinned seek fill: under 90% (the "only part of the video" warning)', stl.coverage < 0.9, stl.coverage);
    near(s[0] + ': coverage counts the frames never sought', stl.coverage, s[5], 0.02);
    ok(s[0] + ': stats.seeks lists the frames given up', stl.stats.seeks && stl.stats.seeks.gaveUp > 0 && stl.stats.seeks.ok > 0, stl.stats.seeks);
  }
  // the same stall on a variable-frame-rate clip (30 fps, then 24 fps from 30% on)
  var vAll = vfr(15, [[30, 0.3], [24, 0.7]]);
  var vStall = await extract(vAll, 15, PHONE, vAll.filter(function (t) { return t < 5; }), true);
  ok('phone, 30 -> 24 fps, 15 s, playback stops at 5 s: under 90%', vStall.coverage < 0.9, vStall.coverage);
  // a stall the seek budget fills completely is no loss
  var short = cfr(30, 8), fullFill = await extract(short, 8, PHONE, short.filter(function (t) { return t < 6; }), true);
  ok('phone, 30 fps, 8 s, playback stops at 6 s, every frame sought: 100%', fullFill.coverage === 1 && fullFill.frameCount() === short.length, { coverage: fullFill.coverage, frames: fullFill.frameCount() });
  // past the frame cap the keep rule stores every other frame; a stall there is still a loss,
  // while the targets the cap leaves between kept frames are not
  var long = cfr(30, 30), longStall = await extract(long, 30, PHONE, long.filter(function (t) { return t < 10; }), true);
  ok('phone, 30 fps, 30 s, playback stops at 10 s: under 90%', longStall.coverage < 0.9 && longStall.coverage > 0.4, longStall.coverage);

  // Stalls where the seek targets are closer than the frames the store keeps (past the frame cap,
  // 50 fps on a phone, one short gap or jitter setting the target spacing): several given-up
  // targets stand for one kept frame. Coverage follows the truth: the frames the keep rule would
  // store after the stall that the store lacks, times their spacing.
  var truthStalls = [
    // [label, frame times, seconds, opts, playback stops at (s), tolerance (default 0.03)]
    ['desktop, 60 fps, 20 s (past the frame cap), playback stops at 10 s', cfr(60, 20), 20, DESK, 10],
    ['desktop, 60 fps, 20 s, playback stops at 8 s', cfr(60, 20), 20, DESK, 8],
    ['desktop, 30 fps, 40 s (past the frame cap), playback stops at 20 s', cfr(30, 40), 40, DESK, 20],
    ['phone, 30 fps, 30 s (past the frame cap), playback stops at 18 s', cfr(30, 30), 30, PHONE, 18],
    ['phone, 50 fps, 12 s, playback stops at 5 s', cfr(50, 12), 12, PHONE, 5],
    // (the seek-found frames land 0.02-0.08 s apart; the widest pass the hole allowance: 95%)
    ['phone, 50 fps, 12 s, playback stops at 6 s', cfr(50, 12), 12, PHONE, 6, 0.06],
    ['desktop, 30 fps, 15 s, one frame 16 ms early, playback stops at 9 s', cfr(30, 15).map(function (t, i) { return i === 40 ? t - 0.016 : t; }), 15, DESK, 9],
    ['desktop, 30 fps, 15 s, one frame 12 ms early, playback stops at 5 s', cfr(30, 15).map(function (t, i) { return i === 40 ? t - 0.012 : t; }), 15, DESK, 5],
    ['desktop, 30 fps, +-8 ms jitter, 15 s, playback stops at 7.5 s', jitter(30, 15, 0.008, 5), 15, DESK, 7.5],
    ['phone, 30 fps, +-8 ms jitter, 15 s, playback stops at 9 s', jitter(30, 15, 0.008, 5), 15, PHONE, 9],
    ['phone, 30 fps, +-8 ms jitter, 15 s, playback stops at 5.3 s', jitter(30, 15, 0.008, 5), 15, PHONE, 5.3]
  ];
  for (k = 0; k < truthStalls.length; k++) {
    var ts = truthStalls[k], tAll = ts[1], tDur = ts[2], tStop = ts[4];
    var tMin = Math.max(1 / ts[3].maxFps, tDur / ts[3].maxFrames);
    var tStore = await extract(tAll, tDur, ts[3], tAll.filter(function (t) { return t < tStop; }), true);
    var due = keep(tAll, tMin).filter(function (t) { return t >= tStop; });
    var have = tStore.times.filter(function (t) { return t >= tStop; }).length;
    var spacing = (due[due.length - 1] - due[0]) / (due.length - 1);
    var truth = 1 - Math.max(0, due.length - have) * spacing / tDur;
    near(ts[0] + ': coverage follows the frames lost (' + Math.round(truth * 100) + '%)', tStore.coverage, truth, ts[5] || 0.03);
    ok(ts[0] + ': the "only part of the video" warning only if the loss is real', (tStore.coverage < 0.9) === (truth < 0.9), { coverage: tStore.coverage, truth: truth });
  }
}

// ── what a file holds: FrameStore.probe on made-up MP4 / MOV bytes ──
// One ISO box: size, type, body.
function box(type, body) {
  var b = Buffer.alloc(8 + body.length);
  b.writeUInt32BE(8 + body.length, 0); b.write(type, 4, 'latin1'); Buffer.from(body).copy(b, 8);
  return b;
}
// A moov with an audio track and a video track whose sample entry is `fourcc` (audio first, as
// phones often write them).
function moov(fourcc) {
  // version+flags (0), entry count (1), then the one sample entry
  function stsd(entry) { var head = Buffer.alloc(8); head.writeUInt32BE(1, 4); return box('stsd', Buffer.concat([head, box(entry, Buffer.alloc(70))])); }
  function trak(entry) { return box('trak', box('mdia', box('minf', box('stbl', stsd(entry))))); }
  return box('moov', Buffer.concat([box('mvhd', Buffer.alloc(100)), trak('mp4a'), trak(fourcc)]));
}
// An mdat of n bytes with a 64-bit size field.
function bigMdat(n) {
  var h = Buffer.alloc(16); h.writeUInt32BE(1, 0); h.write('mdat', 4, 'latin1');
  h.writeUInt32BE(Math.floor((16 + n) / 4294967296), 8); h.writeUInt32BE((16 + n) >>> 0, 12);
  return Buffer.concat([h, Buffer.alloc(n)]);
}
async function probeChecks() {
  console.log('probe (made-up files)');
  var ftyp = box('ftyp', Buffer.from('isom\0\0\0\0isomiso2avc1mp41', 'latin1'));
  async function p(parts) { return F.probe(new Blob(parts)); }
  var r = await p([ftyp, moov('hvc1'), box('mdat', Buffer.alloc(5000))]);
  ok('moov first, hvc1: hevc', r.readable === true && r.codec === 'hevc' && r.fourcc === 'hvc1', r);
  r = await p([ftyp, box('mdat', Buffer.alloc(200000)), moov('avc1')]);
  ok('moov last, avc1: h264', r.readable && r.codec === 'h264' && r.fourcc === 'avc1', r);
  r = await p([box('ftyp', Buffer.from('qt  \0\0\0\0qt  ', 'latin1')), box('wide', Buffer.alloc(0)), bigMdat(300000), moov('dvh1')]);
  ok('MOV, 64-bit mdat, Dolby Vision on HEVC: hevc', r.readable && r.codec === 'hevc' && r.fourcc === 'dvh1', r);
  r = await p([ftyp, moov('hev1')]);
  ok('hev1: hevc', r.codec === 'hevc', r);
  r = await p([ftyp, moov('vp09')]);
  ok('vp09: vp9', r.codec === 'vp9', r);
  r = await p([ftyp, moov('xyz1')]);
  ok('unknown video entry: no codec', r.readable && r.codec === null, r);
  r = await p([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0])]);
  ok('WebM: readable, no codec', r.readable && r.codec === null, r);
  r = await p([ftyp, box('mdat', Buffer.alloc(100))]);
  ok('no moov: readable, no codec', r.readable && r.codec === null, r);
  r = await F.probe({ size: 1000, slice: function () { return { arrayBuffer: function () { return Promise.reject(new Error('NotReadableError')); } }; } });
  ok('a file that can\u2019t be read: unreadable', r.readable === false && r.codec === null, r);
  r = await F.probe(null);
  ok('no file: unreadable', r.readable === false, r);
  var whole = Buffer.concat([ftyp, moov('hvc1')]);
  ok('codecOf on the bytes', JSON.stringify(C.codecOf(new Uint8Array(whole))) === JSON.stringify({ codec: 'hevc', fourcc: 'hvc1' }));
}

// A clip the browser refuses: the store has no frames and keeps the <video>'s own error.
async function refusedCheck() {
  console.log('extract (refused clip)');
  var w = makeWorld(cfr(30, 4), 4);
  w.video.load = function () {
    var v = this; if (!v._src) { v.error = null; return; }
    setTimeout(function () { v.error = { code: 4, message: 'DEMUXER_ERROR_COULD_NOT_OPEN' }; v.emit('error'); }, 1);
  };
  var st = await w.FrameStore.extract({ name: 'made-up.mp4' }, w.video, PHONE);
  ok('refused: no frames', !st.ok && st.frameCount() === 0);
  ok('refused: error unsupported', st.error === 'unsupported', st.error);
  ok('refused: the media error kept, though the reset cleared it on the element', st.mediaError && st.mediaError.code === 4 && st.mediaError.message === 'DEMUXER_ERROR_COULD_NOT_OPEN' && w.video.error === null, st.mediaError);
  var good = await extract(cfr(30, 4), 4, PHONE);
  ok('a clip that loads: no media error', good.ok && good.mediaError === null, good.mediaError);
}

(async function () {
  await probeChecks();
  await refusedCheck();
  await extractChecks();
  console.log(checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})().catch(function (e) { console.log('  FAIL threw: ' + (e && e.stack || e)); process.exit(1); });
