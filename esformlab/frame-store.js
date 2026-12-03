// ==============================================================
//  FrameStore -- decode each uploaded clip ONCE into a frame cache
// ==============================================================
//
// Every frame esFormLab shows or poses (scan, phase cards, scrubber, report
// images) is read from here instead of by seeking a live <video>.
//
// Seeking was the root of the upload failures. Each seek re-decodes from the
// previous keyframe -- on a phone's 4K / HEVC / 60fps clip that is dozens of
// frames per seek, times hundreds of seeks per scan. Seeks that overran their
// timeout silently drew a stale frame (the "one frame for the whole clip"
// scrubber), three live decoders exhausted Android's hardware decoder slots
// (one clip black), concurrent seeks on one element raced each other, and
// native-size canvases blew through iOS Safari's canvas memory cap (black
// cards and scrubber).
//
// Instead each clip is played through once, muted, on ONE shared <video>, and
// every presented frame is captured with requestVideoFrameCallback into a
// size-capped JPEG keyed by its exact presentation time. Anything the playback
// pass missed (or the whole clip, where playback capture is unavailable) is
// filled by seeking. The decoder is then released and every frame can be drawn
// instantly and deterministically.
var FrameStore = (function () {
  'use strict';

  var HAS_RVFC = typeof HTMLVideoElement !== 'undefined' &&
    'requestVideoFrameCallback' in HTMLVideoElement.prototype;

  // A canvas.toBlob encode still in flight holds a full-size snapshot; past
  // this many we skip frames (filled by seeking later) rather than pile up.
  var MAX_PENDING_ENCODES = 6;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // Resolves with the first of `events` fired on el, or null after ms.
  function waitEvent(el, events, ms) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { finish(null); }, ms);
      function finish(ev) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        events.forEach(function (n) { el.removeEventListener(n, finish); });
        resolve(ev);
      }
      events.forEach(function (n) { el.addEventListener(n, finish); });
    });
  }

  function quietPlay(vid) {
    try { var p = vid.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
  }

  // Call synchronously inside the user's click, before any await. iOS (always
  // in Low Power Mode) refuses programmatic play() on an element that was
  // never played from a user gesture; one gesture-time play() unlocks it for
  // every clip later loaded into it.
  function prime(vid) {
    vid.muted = true;
    vid.defaultMuted = true;
    vid.playsInline = true;
    vid.setAttribute('muted', '');
    vid.setAttribute('playsinline', '');
    vid.setAttribute('webkit-playsinline', '');
    quietPlay(vid);
    try { vid.pause(); } catch (e) {}
  }

  // The frame on screen at time t is the last one presented at or before t --
  // the same frame a <video> shows after seeking to t.
  function indexAt(times, t) {
    var n = times.length;
    if (!n) return -1;
    var key = t + 5e-4;
    if (!(key >= times[0])) return 0;
    var lo = 0, hi = n - 1;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (times[mid] <= key) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  function decodeViaImg(blob) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }

  function decode(blob) {
    if (!blob) return Promise.resolve(null);
    if (typeof createImageBitmap === 'function') {
      return createImageBitmap(blob).catch(function () { return decodeViaImg(blob); });
    }
    return decodeViaImg(blob);
  }

  function closeLater(p) {
    // Deferred so a caller that already holds this bitmap can finish drawing.
    p.then(function (img) {
      if (img && typeof img.close === 'function') setTimeout(function () { img.close(); }, 1500);
    });
  }

  // ── Store: one decoded clip ───────────────────────────────────────────
  //
  // Duck-types the parts of HTMLVideoElement the app reads (duration,
  // videoWidth, videoHeight). videoWidth/videoHeight are the STORED frame size,
  // which is the coordinate space every pose estimated from these frames lives
  // in; nativeWidth/nativeHeight are the original clip's.
  function Store(info) {
    this.times = info.times;
    this.blobs = info.blobs;
    this.ok = this.times.length > 0;
    this.videoWidth = this.ok ? info.width : 0;
    this.videoHeight = this.ok ? info.height : 0;
    this.nativeWidth = info.nativeWidth || 0;
    this.nativeHeight = info.nativeHeight || 0;
    this.duration = info.duration;
    this.fps = info.fps || null;
    this.coverage = info.coverage;
    this.method = info.method;
    this.error = info.error || null;
    this.mediaError = info.mediaError || null;   // {code, message} from the <video>, or null
    this.extractMs = info.extractMs || 0;
    this.bytes = info.bytes || 0;
    this.stats = info.stats || {};
    this._cache = new Map();
    this._cacheMax = info.cacheMax || 16;
  }

  Store.prototype.frameCount = function () { return this.times.length; };
  Store.prototype.indexAt = function (t) { return indexAt(this.times, t); };

  // Presentation time of the frame shown at t.
  Store.prototype.frameTime = function (t) {
    var i = this.indexAt(t);
    return i < 0 ? t : this.times[i];
  };

  // Presentation time of the frame n frames away from the one shown at t.
  Store.prototype.step = function (t, n) {
    var i = this.indexAt(t);
    if (i < 0) return t;
    return this.times[Math.max(0, Math.min(this.times.length - 1, i + n))];
  };

  // Decoded image (ImageBitmap or <img>) of the frame shown at t, or null.
  // Draw it immediately: evicted entries are closed shortly afterwards.
  Store.prototype.image = function (t) {
    var i = this.indexAt(t);
    if (i < 0) return Promise.resolve(null);
    var hit = this._cache.get(i);
    if (hit) {
      this._cache.delete(i);
      this._cache.set(i, hit);
      return hit;
    }
    var p = decode(this.blobs[i]);
    this._cache.set(i, p);
    while (this._cache.size > this._cacheMax) {
      var oldest = this._cache.keys().next().value;
      closeLater(this._cache.get(oldest));
      this._cache.delete(oldest);
    }
    return p;
  };

  Store.prototype.release = function () {
    this._cache.forEach(closeLater);
    this._cache.clear();
    this.times = [];
    this.blobs = [];
    this.ok = false;
  };

  // ── Coverage (pure; tested in node by esformlab/frame-store.test.js) ──

  // The clip's typical frame interval: the median gap between the frames playback presented
  // (gaps: seconds; gaps under 2 ms are not frame steps). The smallest gap is not it: with
  // timestamp jitter or a variable frame rate (phones lower the rate in low light) it is shorter
  // than almost every real gap. -> seconds, or 0 when no gap was seen.
  function typicalStep(gaps) {
    var g = [];
    for (var i = 0; i < (gaps ? gaps.length : 0); i++) if (gaps[i] > 0.002) g.push(gaps[i]);
    if (!g.length) return 0;
    g.sort(function (a, b) { return a - b; });
    var m = g.length >> 1;
    return g.length % 2 ? g[m] : (g[m - 1] + g[m]) / 2;
  }

  // The longest gap between stored frames with nothing missing. The keep rule stores a frame
  // once 0.9 x minInterval has passed since the last stored one, so with the clip's own frames
  // `step` apart a stored gap reaches 0.9 x minInterval + step (a 50 fps clip on a phone keeps
  // every other frame; a clip longer than the frame cap keeps every Nth). Half a step more is
  // allowed for variable frame rates and timestamp jitter. step 0 = unknown, taken as 1/30 s.
  function holeAllowance(step, minInterval) {
    return 0.9 * (minInterval > 0 ? minInterval : 0) + 1.5 * (step > 0 ? step : 1 / 30);
  }

  // Share of the clip the stored frames cover, counting only real holes: stretches where the
  // clip has frames but none was stored. Not a hole: the frames the keep rule skips on purpose
  // (holeAllowance). Two kinds of hole count:
  //  - a gap longer than the allowance (including from 0 to the first frame, and from the last
  //    frame to the end) counts as missing beyond it: playback skipped a stretch and seeking could
  //    not show it, or the end was cut off;
  //  - frames the extractor knowingly gave up on (gaveUp): when playback stalls, the seeks that
  //    fill the rest are capped (maxSeeks) and spread evenly, which leaves gaps of two or three
  //    frames that each fit inside the allowance. Each seek target thinned away, failed or
  //    abandoned in a real hole counts as `each` seconds missing.
  // Per gap the larger of the two counts (they estimate the same loss), never more than the gap.
  // times: stored frame times (s, ascending); duration (s; not finite = unknown); step: the clip's
  // frame interval (typicalStep; 0 = unknown); minInterval: the keep rule's (s); gaveUp (optional):
  // {times: given-up target times (s, ascending), each: seconds each one counts}.
  // -> 0..1 (0 without frames, 1 when the duration is unknown).
  function coverageOf(times, duration, step, minInterval, gaveUp) {
    if (!times || !times.length) return 0;
    if (!(isFinite(duration) && duration > 0)) return 1;
    var allowed = holeAllowance(step, minInterval);
    var gu = (gaveUp && gaveUp.times) || [], each = gaveUp && gaveUp.each > 0 ? gaveUp.each : 0;
    var missing = 0, prev = 0, g = 0;
    for (var i = 0; i <= times.length; i++) {
      var t = i < times.length ? times[i] : duration;
      var gap = Math.max(0, t - prev);
      var lost = 0;
      while (g < gu.length && gu[g] <= t) { lost += each; g++; }
      missing += Math.min(gap, Math.max(gap > allowed ? gap - allowed : 0, lost));
      prev = Math.max(prev, t);
    }
    return Math.max(0, Math.min(1, 1 - missing / duration));
  }

  // Mean spacing of the frames the keep rule stores (one once 0.9 x minInterval has passed since
  // the last one stored) on frames `gaps` apart: the media-time gaps playback presented, of which
  // the last 2 s count (the best guide to the frames that follow when playback stalls). Past the
  // frame cap or above maxFps that is every Nth frame; with jittered timestamps it is wider than
  // the typical gap, as frames closer than 0.9 x minInterval to the last one stored are skipped. A
  // gap over 1.5 x step is taken as frames playback dropped and split back into steps.
  // -> s, or 0 when playback stored too few frames to tell (under 8 intervals).
  function keptSpacing(gaps, step, minInterval) {
    var n0 = gaps ? gaps.length : 0, from = n0, span = 0;
    while (from > 0 && span < 2) span += gaps[--from];
    var need = 0.9 * minInterval - 1e-6, acc = 0, total = 0, n = 0;
    for (var i = from; i < n0; i++) {
      var k = step > 0 && gaps[i] > 1.5 * step ? Math.round(gaps[i] / step) : 1;
      for (var j = 0; j < k; j++) {
        acc += gaps[i] / k;
        if (acc >= need) { total += acc; n++; acc = 0; }
      }
    }
    return n >= 8 ? total / n : 0;
  }

  // Seconds of clip each given-up seek target counts for in coverageOf. The real targets span
  // (ok + dup + gaveUp) x fillPeriod of clip; with nothing lost that span would hold one frame per
  // `unit`: the spacing the keep rule stores (keptStep), never closer than the targets themselves.
  // The loss is the span less what the frames found (ok) cover, shared among the given-up targets.
  // Charging each one a full fillPeriod instead over-counts whenever the targets are closer than
  // the kept frames (a clip past the frame cap, 50 fps on a phone, one short gap or jitter setting
  // fillPeriod): several given-up targets then stand for one kept frame. A dup (a tried seek that
  // showed only a stored frame) is no frame found, but its share of the span still counts: targets
  // closer than the frames show the same frame twice. Only when the kept spacing is unknown
  // (keptStep 0: nothing came from playback) is the tried seeks' hit rate (ok / (ok + dup)) the
  // guide, and each given-up target counts fillPeriod x hit (none when every tried one showed a
  // stored frame). Either way a given-up target counts at most one target spacing: dups at or
  // wider than the kept spacing mean the clip has no frame there (a video track that ends before
  // the container, a frame rate that drops after a stall), and coverageOf's gap rule already
  // counts that stretch.
  // seeks: {ok, dup, gaveUp} counts of real targets; fillPeriod: target spacing (s); keptStep: the
  // spacing the keep rule stores (s; 0 = unknown). -> s (0 when nothing was given up).
  function gaveUpEach(seeks, fillPeriod, keptStep) {
    var ok = seeks.ok || 0, dup = seeks.dup || 0, gu = seeks.gaveUp || 0;
    if (!(gu > 0 && fillPeriod > 0)) return 0;
    if (!(keptStep > 0)) return fillPeriod * (ok + dup ? ok / (ok + dup) : 1);
    var unit = Math.max(keptStep, fillPeriod);
    var lost = (ok + dup + gu) * fillPeriod - ok * unit;
    return lost > 0 ? Math.min(fillPeriod, lost / gu) : 0;
  }

  // ── What the file holds, read from its bytes (no decoder involved) ────
  //
  // A clip that loads no frames is not always one the browser can't play: a
  // phone short on memory (often just after the page reloaded, or on a second
  // run) can fail to open the very clip it played before. The codec in the
  // file tells the two apart.

  // Sample-entry fourcc -> codec family. dvh1/dvhe: Dolby Vision on an HEVC
  // base (iPhone HDR video); dva1/dvav: on an H.264 base.
  var VIDEO_ENTRIES = {
    hvc1: 'hevc', hev1: 'hevc', dvh1: 'hevc', dvhe: 'hevc',
    avc1: 'h264', avc3: 'h264', dva1: 'h264', dvav: 'h264',
    vp09: 'vp9', vp08: 'vp8', av01: 'av1', mp4v: 'mpeg4',
    apcn: 'prores', apch: 'prores', apcs: 'prores', apco: 'prores', ap4h: 'prores', ap4x: 'prores'
  };

  // The first video sample entry in the bytes of an MP4 / MOV 'moov' box:
  // {codec, fourcc}, or null when none is found. Every 'stsd' box is
  // size(4) 'stsd' version+flags(4) count(4), then entries of size(4) type(4).
  function codecOf(bytes) {
    for (var i = 4; i + 20 <= bytes.length; i++) {
      if (bytes[i] !== 0x73 || bytes[i + 1] !== 0x74 || bytes[i + 2] !== 0x73 || bytes[i + 3] !== 0x64) continue;
      var e = i + 16;
      var fourcc = String.fromCharCode(bytes[e], bytes[e + 1], bytes[e + 2], bytes[e + 3]);
      if (Object.prototype.hasOwnProperty.call(VIDEO_ENTRIES, fourcc)) return { codec: VIDEO_ENTRIES[fourcc], fourcc: fourcc };
    }
    return null;
  }

  // Reads a picked file's top-level boxes up to its 'moov' (at the start or
  // the end of the file) and the codec inside. -> {readable, codec, fourcc}:
  // readable false when not even the first bytes could be read; codec null
  // when the file is not MP4 / MOV (WebM) or names no known video codec.
  var MAX_MOOV = 32 * 1024 * 1024;
  async function probe(file) {
    var out = { readable: false, codec: null, fourcc: null };
    if (!file || typeof file.slice !== 'function') return out;
    async function read(a, b) { return new Uint8Array(await file.slice(a, b).arrayBuffer()); }
    try {
      var size = file.size || 0;
      var h = await read(0, 16);
      out.readable = h.length > 0 || size === 0;
      for (var off = 0, n = 0; off + 8 <= size && n < 64; n++) {
        if (off > 0) h = await read(off, off + 16);
        if (h.length < 8) break;
        var len = h[0] * 16777216 + (h[1] << 16) + (h[2] << 8) + h[3];
        var type = String.fromCharCode(h[4], h[5], h[6], h[7]);
        if (!/^[a-zA-Z0-9 ©]{4}$/.test(type)) break;     // not an ISO box: not MP4 / MOV
        var hdr = 8;
        if (len === 1) {                                   // 64-bit size
          if (h.length < 16) break;
          len = (h[8] * 16777216 + (h[9] << 16) + (h[10] << 8) + h[11]) * 4294967296 +
            h[12] * 16777216 + (h[13] << 16) + (h[14] << 8) + h[15];
          hdr = 16;
        } else if (len === 0) {
          len = size - off;                                // runs to the end of the file
        }
        if (len < hdr) break;
        if (type === 'moov') {
          var found = codecOf(await read(off, off + Math.min(len, MAX_MOOV)));
          if (found) { out.codec = found.codec; out.fourcc = found.fourcc; }
          break;
        }
        off += len;
      }
    } catch (e) { /* unreadable from here on: keep what was learned */ }
    return out;
  }

  // ── Extraction ────────────────────────────────────────────────────────
  //
  // opts:
  //   maxDim      longest side of stored frames (px)
  //   maxFps      highest frame rate stored (higher-fps clips keep every Nth)
  //   maxFrames   cap per clip; long clips store a lower frame rate
  //   quality     JPEG quality
  //   maxRate     fastest playbackRate to try while capturing
  //   maxSeeks    cap on seek-filled frames
  //   cacheMax    decoded frames kept for scrubbing
  //   onProgress  function(fraction 0-1)
  async function extract(file, vid, opts) {
    opts = opts || {};
    var maxDim = opts.maxDim || 1280;
    var maxFps = opts.maxFps || 60;
    var maxFrames = opts.maxFrames || 900;
    var quality = opts.quality || 0.85;
    var maxRate = opts.maxRate || 1;
    var maxSeeks = opts.maxSeeks || 300;
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};

    var started = performance.now();
    var url = URL.createObjectURL(file);
    var slots = [];             // {t, blob} in capture order
    var pending = 0, drainWaiter = null;
    var canvas = null, ctx = null;
    var W = 0, H = 0, nativeW = 0, nativeH = 0;
    var duration = NaN, srcPeriod = 0, minInterval = 1 / maxFps;
    var srcGaps = [];           // media-time gaps between the frames playback presented
    var fillPeriod = 0;         // spacing of the seek targets (s)
    var seekLog = { ok: 0, dup: 0, gaveUp: [] };  // real seek targets: see seekFill
    var method = 'none', error = null, mediaError = null;
    var stats = { playbackFrames: 0, seekFrames: 0, stop: null, rates: [] };

    function stored(t) {
      for (var i = slots.length - 1; i >= 0; i--) if (Math.abs(slots[i].t - t) < 1e-3) return true;
      return false;
    }

    // Snapshot the element's current frame and queue its JPEG encode.
    // toBlob copies the canvas synchronously, so the one canvas is reusable.
    function grab(t) {
      try { ctx.drawImage(vid, 0, 0, W, H); } catch (e) { return false; }
      var slot = { t: t, blob: null };
      slots.push(slot);
      pending++;
      try {
        canvas.toBlob(function (b) {
          slot.blob = b;
          if (--pending === 0 && drainWaiter) drainWaiter();
        }, 'image/jpeg', quality);
      } catch (e) {
        if (--pending === 0 && drainWaiter) drainWaiter();
        return false;
      }
      return true;
    }

    function drain(ms) {
      if (pending === 0) return Promise.resolve();
      return Promise.race([
        new Promise(function (r) { drainWaiter = r; }),
        sleep(ms)
      ]);
    }

    function capturePlayback() {
      return new Promise(function (resolve) {
        var finished = false, ended = false;
        var lastMt = -1, lastStored = -Infinity, lastFrameWall = performance.now();
        var rate = 1, ceiling = maxRate, winStart = null, winCount = 0, sawFrame = false;
        var dog = setInterval(watchdog, 1000);

        function finish(reason) {
          if (finished) return;
          finished = true;
          clearInterval(dog);
          vid.removeEventListener('ended', onEnded);
          try { vid.pause(); } catch (e) {}
          resolve(reason);
        }
        function onEnded() {
          ended = true;
          // The last frame's callback can land just after 'ended'.
          setTimeout(function () { finish('ended'); }, 250);
        }
        function watchdog() {
          if (finished || ended) return;
          if (document.visibilityState !== 'visible') {
            // Phones pause media in background tabs; resume on return.
            lastFrameWall = performance.now();
            return;
          }
          if (vid.paused) quietPlay(vid);
          if (performance.now() - lastFrameWall > 6000) finish(sawFrame ? 'stalled' : 'no-frames');
        }
        function onFrame(now, meta) {
          if (finished) return;
          var mt = meta.mediaTime;
          lastFrameWall = performance.now();
          if (mt > lastMt + 1e-4) {
            sawFrame = true;
            if (lastMt >= 0) {
              var d = mt - lastMt;
              if (d > 0.002 && (!srcPeriod || d < srcPeriod)) srcPeriod = d;
              if (d > 0.002) srcGaps.push(d);
            }
            lastMt = mt;
            var keep = mt - lastStored >= minInterval * 0.9 && pending < MAX_PENDING_ENCODES;
            if (keep && grab(mt)) lastStored = mt;
            else keep = false;
            if (isFinite(duration)) onProgress(Math.min(1, mt / duration) * 0.9);

            // Every ~0.5s of media, compare frames stored against frames due.
            // Slow playback when capture can't keep up, speed it up when it
            // can -- but never back up to a rate that already dropped frames.
            if (winStart === null) { winStart = mt; winCount = 0; }
            else {
              if (keep) winCount++;
              var span = mt - winStart;
              if (span >= 0.5 && srcPeriod > 0) {
                var ratio = winCount / (span / Math.max(srcPeriod, minInterval));
                var next = rate;
                if (ratio < 0.85 && rate > 0.5) next = ceiling = Math.max(0.5, rate / 2);
                else if (ratio > 0.97 && rate < ceiling) next = Math.min(ceiling, rate * 2);
                if (next !== rate) {
                  rate = next;
                  stats.rates.push(rate + '@' + mt.toFixed(2));
                  try { vid.playbackRate = rate; } catch (e) {}
                }
                winStart = mt;
                winCount = 0;
              }
            }
          }
          vid.requestVideoFrameCallback(onFrame);
        }

        vid.addEventListener('ended', onEnded);
        vid.requestVideoFrameCallback(onFrame);
        try { vid.playbackRate = 1; } catch (e) {}
        var p;
        try { p = vid.play(); } catch (e) { finish('play-error'); return; }
        if (p && p.catch) {
          p.catch(function (e) {
            if (!sawFrame) finish('play-blocked:' + (e && e.name));
          });
        }
      });
    }

    // Seek to t and grab the frame shown there. With requestVideoFrameCallback
    // the frame's true presentation time is recorded; without it, t is.
    async function seekGrab(t) {
      var meta = null, handle = null;
      if (HAS_RVFC) handle = vid.requestVideoFrameCallback(function (now, m) { meta = m; });
      try { vid.currentTime = t; } catch (e) { return 'fail'; }
      var ev = await waitEvent(vid, ['seeked'], 5000);
      if (!ev) {
        if (handle != null) try { vid.cancelVideoFrameCallback(handle); } catch (e) {}
        return 'fail';
      }
      if (HAS_RVFC) {
        for (var w = 0; w < 6 && !meta; w++) await sleep(50);
        if (!meta && handle != null) try { vid.cancelVideoFrameCallback(handle); } catch (e) {}
      } else {
        await sleep(40);
      }
      var ft = meta ? meta.mediaTime : t;
      if (stored(ft)) return 'dup';
      return grab(ft) ? 'ok' : 'fail';
    }

    // Seek targets for frames missing from the playback capture: {t, real}, `period` apart.
    // real: the target lies in a real hole (a gap longer than holeAllowance), not in a gap the
    // keep rule or a lower frame rate leaves on purpose; only real ones can count against coverage.
    function missingTargets() {
      var times = slots.map(function (s) { return s.t; }).sort(function (a, b) { return a - b; });
      var period = Math.max(srcPeriod || 1 / 30, minInterval);
      var half = (srcPeriod || 1 / 30) / 2;
      var allowed = holeAllowance(typicalStep(srcGaps) || srcPeriod, minInterval);
      var end = isFinite(duration) ? duration : (times.length ? times[times.length - 1] + period : 0);
      var out = [];
      var prev = -period;
      fillPeriod = period;
      times.concat([end]).forEach(function (t) {
        if (t - prev > period * 1.6) {
          var real = t - Math.max(prev, 0) > allowed;
          for (var x = prev + period; x < t - period * 0.5; x += period) out.push({ t: Math.max(0, x + half), real: real });
        }
        prev = t;
      });
      return out;
    }

    // Fixed-step seek grid: used when playback capture got nothing (every target is real).
    function gridTargets() {
      var step = Math.max(1 / 30, minInterval);
      var out = [];
      fillPeriod = step;
      for (var t = 0; t < duration - 0.01; t += step) out.push({ t: t, real: true });
      return out;
    }

    // Seek every target (at most maxSeeks of them). Real targets that end up without a frame --
    // thinned away by the cap, failed, or abandoned after 4 failures in a row -- are recorded in
    // seekLog.gaveUp for coverage; seekLog.ok / .dup count the real ones tried that showed a new
    // frame / only a stored one (a stretch with no frames there to find).
    async function seekFill(targets, share0) {
      if (!targets.length) return;
      var tried = targets;
      if (targets.length > maxSeeks) {
        // Spread the budget evenly rather than filling only the start.
        var picked = {};
        tried = [];
        for (var k = 0; k < maxSeeks; k++) {
          var j = Math.floor(k * targets.length / maxSeeks);
          picked[j] = true;
          tried.push(targets[j]);
        }
        targets.forEach(function (x, idx) { if (!picked[idx] && x.real) seekLog.gaveUp.push(x.t); });
      }
      var fails = 0, i;
      for (i = 0; i < tried.length; i++) {
        while (pending >= MAX_PENDING_ENCODES) await sleep(10);
        var r = await seekGrab(tried[i].t);
        if (tried[i].real) {
          if (r === 'ok') seekLog.ok++;
          else if (r === 'dup') seekLog.dup++;
          else seekLog.gaveUp.push(tried[i].t);
        }
        if (r === 'fail') { if (++fails >= 4) break; } else fails = 0;
        onProgress(share0 + (1 - share0) * (i + 1) / tried.length);
      }
      for (i = i + 1; i < tried.length; i++) if (tried[i].real) seekLog.gaveUp.push(tried[i].t);
    }

    try {
      vid.src = url;
      vid.load();
      var ev = await waitEvent(vid, ['loadedmetadata', 'error'], 6000);
      if (!ev && !vid.error && vid.readyState < 1) {
        // Some mobile browsers defer loading until playback is requested.
        quietPlay(vid);
        ev = await waitEvent(vid, ['loadedmetadata', 'error'], 8000);
        try { vid.pause(); } catch (e) {}
      }
      if (vid.error || !vid.videoWidth) {
        throw new Error(vid.error ? 'unsupported' : 'no-metadata');
      }
      if (vid.readyState < 2) await waitEvent(vid, ['loadeddata', 'error'], 6000);

      nativeW = vid.videoWidth;
      nativeH = vid.videoHeight;
      duration = (isFinite(vid.duration) && vid.duration > 0) ? vid.duration : NaN;
      if (isFinite(duration)) minInterval = Math.max(minInterval, duration / maxFrames);
      var scale = Math.min(1, maxDim / Math.max(nativeW, nativeH));
      W = Math.max(2, Math.round(nativeW * scale));
      H = Math.max(2, Math.round(nativeH * scale));
      canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('no-canvas');

      if (HAS_RVFC) {
        var reason = await capturePlayback();
        stats.stop = reason;
        stats.playbackFrames = slots.length;
        method = 'playback';
        if (!isFinite(duration) && slots.length) {
          duration = slots[slots.length - 1].t + Math.max(srcPeriod || 1 / 30, minInterval);
        }
        if (slots.length) {
          var gaps = missingTargets();
          if (gaps.length) { method = 'playback+seek'; await seekFill(gaps, 0.9); }
        } else {
          console.warn('[frame-store] playback capture got no frames (' + reason + '); seeking instead');
        }
      }
      if (!slots.length && isFinite(duration)) {
        method = 'seek';
        await seekFill(gridTargets(), 0);
      }
      stats.seekFrames = slots.length - stats.playbackFrames;
      await drain(15000);
    } catch (e) {
      error = (e && e.message) || String(e);
    } finally {
      // the browser's own reason, read before the reset below clears it
      if (vid.error) mediaError = { code: vid.error.code, message: String(vid.error.message || '') };
      try { vid.pause(); } catch (e) {}
      try { vid.removeAttribute('src'); vid.load(); } catch (e) {}
      URL.revokeObjectURL(url);
      if (canvas) { canvas.width = 0; canvas.height = 0; }
    }

    var kept = slots.filter(function (s) { return s.blob; }).sort(function (a, b) { return a.t - b.t; });
    var bytes = 0;
    kept.forEach(function (s) { bytes += s.blob.size; });
    var keptTimes = kept.map(function (s) { return s.t; });
    // the clip's frame interval as presented (the smallest gap only if playback saw no gap at all)
    var step = typicalStep(srcGaps) || srcPeriod;
    stats.step = step ? Math.round(step * 1e5) / 1e5 : null;
    stats.seeks = { ok: seekLog.ok, dup: seekLog.dup, gaveUp: seekLog.gaveUp.length };
    // the keep rule's spacing on the frames playback presented; with too few of them, the clip's
    // frame interval rounded up to the keep rule's every Nth frame
    var keptStep = keptSpacing(srcGaps, step, minInterval) ||
      (step > 0 ? step * Math.max(1, Math.ceil(0.9 * minInterval / step - 1e-6)) : 0);
    var gaveUp = { times: seekLog.gaveUp.slice().sort(function (a, b) { return a - b; }),
      each: gaveUpEach(stats.seeks, fillPeriod, keptStep) };
    var store = new Store({
      times: keptTimes,
      blobs: kept.map(function (s) { return s.blob; }),
      width: W, height: H, nativeWidth: nativeW, nativeHeight: nativeH,
      duration: duration,
      fps: step ? Math.round(1 / step) : null,
      coverage: coverageOf(keptTimes, duration, step, minInterval, gaveUp),
      method: method,
      error: error || (kept.length ? null : 'no-frames'),
      mediaError: mediaError,
      extractMs: Math.round(performance.now() - started),
      bytes: bytes,
      stats: stats,
      cacheMax: opts.cacheMax
    });
    console.log('[frame-store] ' + (file && file.name) + ': ' + store.frameCount() + ' frames, ' +
      nativeW + 'x' + nativeH + ' -> ' + W + 'x' + H + ', ' + (store.fps || '?') + 'fps, coverage ' +
      Math.round(store.coverage * 100) + '%, ' + method + ', ' + Math.round(bytes / 1024) + 'KB, ' +
      store.extractMs + 'ms' + (store.error ? ', error: ' + store.error : '') +
      (mediaError ? ', media error ' + mediaError.code + (mediaError.message ? ' (' + mediaError.message + ')' : '') : ''), stats);
    return store;
  }

  return { prime: prime, extract: extract, probe: probe, _core: { codecOf: codecOf, typicalStep: typicalStep, holeAllowance: holeAllowance, coverageOf: coverageOf, keptSpacing: keptSpacing, gaveUpEach: gaveUpEach, indexAt: indexAt } };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = FrameStore;
