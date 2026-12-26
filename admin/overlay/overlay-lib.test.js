// node admin/overlay/overlay-lib.test.js
// Checks the pure helpers of the admin overlay video page. Every pose below is made up.
'use strict';
var L = require('./overlay-lib.js');

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function near(label, got, want, tol) {
  checks++;
  if (typeof got !== 'number' || Math.abs(got - want) > (tol || 1e-9)) { failures++; console.log('  FAIL ' + label + ': got ' + got + ', want ' + want); }
}

// ── clockAt ──
var pad = 1 / 60;
near('clock: starts where it was started', L.clockAt(1, 0, 1, 0, 4, false, pad).t, 1);
near('clock: 1 s of wall at 0.25x is 0.25 s of media', L.clockAt(1, 1, 0.25, 0, 4, false, pad).t, 1.25);
near('clock: 1 s of wall at 1x', L.clockAt(0, 1, 1, 0, 4, false, pad).t, 1);
eq('clock: inside the end pad the last frame holds, not ended', L.clockAt(3.99, 0.02, 1, 0, 4, false, pad), { t: 4, ended: false });
eq('clock: past the end without loop -> ended on the last frame', L.clockAt(3, 5, 1, 0, 4, false, pad), { t: 4, ended: true });
var w = L.clockAt(3, 2, 1, 0, 4, true, 0);
near('clock: loop wraps to the start of the range', w.t, 1);
eq('clock: a loop never ends', w.ended, false);
near('clock: loop inside a trimmed range [1, 2]', L.clockAt(1.5, 1, 1, 1, 2, true, 0).t, 1.5);
near('clock: a start before the range is clamped', L.clockAt(0, 0, 1, 1, 2, false, 0).t, 1);
eq('clock: an empty range ends at once', L.clockAt(1, 1, 1, 1, 1, true, 0), { t: 1, ended: true });
near('clock: a bad speed counts as 1x', L.clockAt(0, 1, 0, 0, 4, false, 0).t, 1);

// ── typicalStep ──
near('step: 60 fps times', L.typicalStep([0, 1 / 60, 2 / 60, 3 / 60, 5 / 60]), 1 / 60, 1e-9);
near('step: one frame -> 1/30', L.typicalStep([0]), 1 / 30);
near('step: duplicate times ignored', L.typicalStep([0, 0.001, 0.034, 0.067]), 0.033, 1e-9);

// ── swapLR ──
function pose(x, score) {
  var k = [];
  for (var j = 0; j < 17; j++) k.push({ x: x + j, y: 10 * j, score: score == null ? 0.9 : score, name: 'k' + j });
  return k;
}
var p = pose(100), s = L.swapLR(p);
eq('swap: left hip takes the right hip\'s point', [s[11].x, s[11].y], [p[12].x, p[12].y]);
eq('swap: right ankle takes the left ankle\'s point', [s[16].x, s[16].y], [p[15].x, p[15].y]);
eq('swap: names stay with their slot', [s[11].name, s[12].name], ['k11', 'k12']);
eq('swap: the nose stays', s[0], p[0]);
eq('swap: twice is the original', L.swapLR(s).map(function (q) { return [q.x, q.y]; }), p.map(function (q) { return [q.x, q.y]; }));
eq('swap: the input is not changed', p[11].x, 111);
eq('swap: null stays null', L.swapLR(null), null);

// ── smoothPoses ──
function fr(x, opts) { opts = opts || {}; return { kps: opts.none ? null : pose(x, opts.score), trk: opts.trk == null ? 0 : opts.trk, cut: !!opts.cut }; }
var frames = [fr(0), fr(10), fr(20), fr(30), fr(40)];
var sm = L.smoothPoses(frames, 1);
near('smooth: a straight line stays on the line', sm[2][5].x, 25, 1e-9);
near('smooth: the first frame averages with its one neighbour (2:1)', sm[0][5].x, (2 * 5 + 1 * 15) / 3, 1e-9);
eq('smooth: radius 0 returns the poses', L.smoothPoses(frames, 0)[3], frames[3].kps);
var jitter = [fr(0), fr(30), fr(0)];
near('smooth: a one-frame spike is pulled in', L.smoothPoses(jitter, 1)[1][5].x, (1 * 5 + 2 * 35 + 1 * 5) / 4, 1e-9);
var cut = [fr(0), fr(0), fr(100, { cut: true }), fr(100)];
near('smooth: never across a scene cut (before)', L.smoothPoses(cut, 2)[1][5].x, 5, 1e-9);
near('smooth: never across a scene cut (after)', L.smoothPoses(cut, 2)[2][5].x, 105, 1e-9);
var trk = [fr(0), fr(100, { trk: 1 }), fr(0)];
near('smooth: never mixes tracks', L.smoothPoses(trk, 1)[0][5].x, 5, 1e-9);
var gap = [fr(0), fr(0, { none: true }), fr(0)];
eq('smooth: a frame without a pose stays null', L.smoothPoses(gap, 1)[1], null);
var weak = [fr(0), fr(50, { score: 0.1 }), fr(0)];
eq('smooth: a weak point on its own frame is left alone', L.smoothPoses(weak, 1)[1][5], weak[1].kps[5]);
near('smooth: weak neighbours are not averaged in', L.smoothPoses(weak, 1)[0][5].x, 5, 1e-9);
eq('smooth: scores are kept', L.smoothPoses(frames, 2)[2][5].score, 0.9);
eq('smooth: input not changed', frames[2].kps[5].x, 25);

// ── pickMime ──
eq('mime: mp4 with H.264 when it records it', L.pickMime(function (m) { return /mp4|webm/.test(m); }), { mime: 'video/mp4;codecs=avc1.640028', ext: 'mp4' });
eq('mime: webm vp9 otherwise', L.pickMime(function (m) { return /webm/.test(m); }), { mime: 'video/webm;codecs=vp9', ext: 'webm' });
eq('mime: nothing recordable -> null', L.pickMime(function () { return false; }), null);
eq('mime: a throwing check counts as no', L.pickMime(function (m) { if (/mp4/.test(m)) throw new Error('x'); return true; }).ext, 'webm');

// ── exportBitrate, exportName, fmtTime ──
eq('bitrate: 1080p gets 0.15 bits per pixel at 60 fps, under the cap', L.exportBitrate(1920, 1080), 18662400);
eq('bitrate: 4K is capped at 24 Mbps', L.exportBitrate(3840, 2160), 24e6);
eq('bitrate: tiny frame floors at 4 Mbps', L.exportBitrate(320, 240), 4e6);
eq('name: a phone clip at quarter speed', L.exportName('IMG_0412.MOV', 0.25, 'mp4'), 'IMG_0412-overlay-0.25x.mp4');
eq('name: spaces and odd characters', L.exportName('my run (side).mp4', 1, 'webm'), 'my-run-side-overlay-1x.webm');
eq('name: no name', L.exportName('', 0.1, 'mp4'), 'clip-overlay-0.1x.mp4');
eq('time: two decimals', L.fmtTime(1.234), '1.23 s');
eq('speeds offered', L.SPEEDS, [0.1, 0.25, 0.5, 1]);
ok('store keeps 60 fps for 30 s', L.STORE_OPTS.maxFps === 60 && L.STORE_OPTS.maxFrames >= 1800);

console.log('overlay-lib: ' + (checks - failures) + ' of ' + checks + ' checks passed');
if (failures) process.exit(1);
