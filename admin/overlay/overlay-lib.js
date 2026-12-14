// ════════════════════════════════════════════════════════════════
// admin/overlay/overlay-lib.js
//
// The pure half of the admin overlay video page (docs/admin-overlay.md):
// the playback clock, display-only pose smoothing, the L/R swap, the
// recorder format and the export's file name. No DOM; overlay-lib.test.js
// runs it in node.
// ════════════════════════════════════════════════════════════════
(function (root) {
  'use strict';

  var MIN_CONF = 0.25;   // the overlay's own floor (gait-data.js MIN_CONF)

  // Frame store options. esFormLab's desktop caps are 1280 px and 900 frames; this page keeps
  // more so the export is sharp and a 60 fps clip stays 60 fps up to 30 s.
  var STORE_OPTS = { maxDim: 1920, maxFps: 60, maxFrames: 1800, quality: 0.9, maxRate: 2, maxSeeks: 300, cacheMax: 48 };

  var SPEEDS = [0.1, 0.25, 0.5, 1];

  // The media time shown elapsedSec of wall time after starting at startT, playing at speed,
  // inside [a, b] (b = the last frame's time). One extra frame step (endPad) is held at the
  // end so the last frame is on screen for a frame. -> {t, ended}
  function clockAt(startT, elapsedSec, speed, a, b, loop, endPad) {
    var pad = endPad > 0 ? endPad : 0;
    var span = Math.max(0, b - a) + pad;
    var t = startT + Math.max(0, elapsedSec) * (speed > 0 ? speed : 1);
    if (t <= b + pad) return { t: Math.min(Math.max(t, a), b), ended: false };
    if (!loop || !(span > 0)) return { t: b, ended: true };
    var w = a + ((t - a) % span);
    return { t: Math.min(w, b), ended: false };
  }

  // Median gap between stored frame times (the clock's endPad), or 1/30 s.
  function typicalStep(times) {
    var d = [];
    for (var i = 1; i < times.length; i++) { var g = times[i] - times[i - 1]; if (g > 0.002) d.push(g); }
    if (!d.length) return 1 / 30;
    d.sort(function (x, y) { return x - y; });
    return d[Math.floor((d.length - 1) / 2)];
  }

  // The 8 left/right keypoint pairs (eyes, ears, shoulders, elbows, wrists, hips, knees, ankles).
  var PAIRS = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16]];
  function swapLR(kps) {
    if (!kps) return kps;
    var out = kps.slice();
    PAIRS.forEach(function (p) {
      var l = kps[p[0]], r = kps[p[1]];
      out[p[0]] = r ? { x: r.x, y: r.y, score: r.score, name: l && l.name } : r;
      out[p[1]] = l ? { x: l.x, y: l.y, score: l.score, name: r && r.name } : l;
    });
    return out;
  }

  // Display-only smoothing. frames: trackClip's [{kps, trk, cut}]. Each keypoint of a posed
  // frame becomes the weighted mean of the same keypoint over the frames within radius that
  // belong to the same track and the same shot (frames[m].cut starts a new shot at m), weights
  // (radius + 1 - distance) x score, using only points at or above MIN_CONF. A point under
  // MIN_CONF on its own frame stays as it is (the overlay does not draw it). Scores are kept.
  // -> a new kps array per frame (null where the frame has no pose).
  function smoothPoses(frames, radius) {
    var r = Math.max(0, radius | 0);
    var n = frames.length, out = new Array(n);
    for (var i = 0; i < n; i++) {
      var f = frames[i];
      if (!f || !f.kps) { out[i] = null; continue; }
      if (!r) { out[i] = f.kps; continue; }
      var lo = i, hi = i;
      while (lo > 0 && i - lo < r && !frames[lo].cut && frames[lo - 1]) lo--;
      while (hi < n - 1 && hi - i < r && !frames[hi + 1].cut) hi++;
      var k = f.kps.map(function (p, j) {
        if (!p || !(p.score >= MIN_CONF)) return p;
        var sx = 0, sy = 0, sw = 0;
        for (var m = lo; m <= hi; m++) {
          var g = frames[m];
          if (!g || !g.kps || g.trk !== f.trk) continue;
          var q = g.kps[j];
          if (!q || !(q.score >= MIN_CONF)) continue;
          var w = (r + 1 - Math.abs(m - i)) * q.score;
          sx += w * q.x; sy += w * q.y; sw += w;
        }
        return sw > 0 ? { x: sx / sw, y: sy / sw, score: p.score, name: p.name } : p;
      });
      out[i] = k;
    }
    return out;
  }

  // The recorder format: the first the browser can record. isTypeSupported = MediaRecorder's.
  var MIMES = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4',
    'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  function pickMime(isTypeSupported) {
    for (var i = 0; i < MIMES.length; i++) {
      var ok = false;
      try { ok = !!isTypeSupported(MIMES[i]); } catch (e) { ok = false; }
      if (ok) return { mime: MIMES[i], ext: MIMES[i].indexOf('mp4') >= 0 ? 'mp4' : 'webm' };
    }
    return null;
  }

  // Bits per second for a w x h export: about 0.15 bits per pixel per frame at 60 fps,
  // between 4 and 24 Mbps.
  function exportBitrate(w, h) {
    return Math.round(Math.max(4e6, Math.min(24e6, w * h * 60 * 0.15)));
  }

  // "IMG_0412.MOV", 0.25, 'mp4' -> "IMG_0412-overlay-0.25x.mp4"
  function exportName(fileName, speed, ext) {
    var base = String(fileName || 'clip').replace(/\.[^./\\]+$/, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'clip';
    var sp = String(Math.round((speed > 0 ? speed : 1) * 100) / 100);
    return base + '-overlay-' + sp + 'x.' + (ext || 'webm');
  }

  // 1.234 -> "1.23 s"
  function fmtTime(t) { return (isFinite(t) ? t : 0).toFixed(2) + ' s'; }

  var api = { MIN_CONF: MIN_CONF, STORE_OPTS: STORE_OPTS, SPEEDS: SPEEDS, clockAt: clockAt, typicalStep: typicalStep,
    swapLR: swapLR, smoothPoses: smoothPoses, pickMime: pickMime, exportBitrate: exportBitrate,
    exportName: exportName, fmtTime: fmtTime };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EslOverlayLib = api;
})(this);
