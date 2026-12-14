// ════════════════════════════════════════════════════════════════
// admin/overlay/app.js
//
// "Overlay video" (docs/admin-overlay.md): the admin drops in one running
// clip, it is decoded into a frame store (esformlab/frame-store.js), every
// frame is posed with MoveNet Thunder through esFormLab's v2 tracker
// (EslPoseV2.trackClip), and a player draws each frame with drawPose
// (esformlab/gait-engine.js). Export records the canvas with MediaRecorder.
// Nothing leaves the browser: no upload, no Firestore, no functions.
// The pure parts are in overlay-lib.js (+ .test.js).
// ════════════════════════════════════════════════════════════════
'use strict';

var OL = window.EslOverlayLib;
var OV = {
  store: null, frames: null, smoothed: null, times: [], step: 1 / 30, fileName: '',
  view: 'side', speed: 0.25, loop: true, show: true, angles: true, smooth: false, swap: false,
  i: 0, a: 0, b: 0, playing: false, raf: 0, clockT: 0, clockWall: 0,
  drawing: false, wantIdx: -1, loading: false, cancel: false, exporting: null, url: null
};

function $(id) { return document.getElementById(id); }
function ovNow() { return performance.now(); }
function ovSetError(msg) { $('ov-error').textContent = msg || ''; }
function ovSetPressed(el, on) { el.setAttribute('aria-pressed', on ? 'true' : 'false'); }

// ── Loading ──
function ovProgress(frac, text) {
  $('ov-bar').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
  if (text) $('ov-step').textContent = text;
}
function ovCheckCancel() { if (OV.cancel) { var e = new Error('cancelled'); e.ovCancel = true; throw e; } }

function ovLoadError(store) {
  if (!store) return 'The video could not be read.';
  if (store.error === 'unsupported' || store.error === 'no-metadata') {
    return 'This browser could not decode the video. iPhone clips are HEVC: re-export it as an H.264 .mp4, or try it in Chrome or Safari on a Mac.';
  }
  return 'No frames could be read from the video (' + (store.error || 'unknown') + ').';
}

async function ovLoad(file) {
  if (OV.loading || OV.exporting) return;
  if (!file) return;
  if (file.type && file.type.indexOf('video/') !== 0) { ovSetError('That is not a video file.'); return; }
  var vid = $('ov-video');
  FrameStore.prime(vid);   // inside the user's gesture (iOS)
  ovReset();
  ovSetError('');
  OV.loading = true; OV.cancel = false; OV.fileName = file.name || 'clip';
  $('ov-progress').hidden = false;
  $('ov-file').textContent = OV.fileName + ' · ' + (file.size / 1048576).toFixed(1) + ' MB · ' + OV.view + ' view';
  ovProgress(0, 'Reading the video frame by frame…');
  var store = null;
  try {
    store = await FrameStore.extract(file, vid, Object.assign({
      onProgress: function (p) { ovProgress(0.3 * p, 'Reading the video frame by frame… ' + Math.round(p * 100) + '%'); }
    }, OL.STORE_OPTS));
    ovCheckCancel();
    if (!store.ok) { ovSetError(ovLoadError(store)); store.release(); store = null; return; }
    var tracked = await EslPoseV2.trackClip(store, {
      model: 'thunder',
      checkCancel: ovCheckCancel,
      onProgress: function (f, text) {
        ovProgress(0.3 + 0.7 * f, 'Posing every frame' + (text ? ' (' + text + ')' : '') + '… ' + Math.round(f * 100) + '%');
      }
    });
    ovCheckCancel();
    var frames = tracked.frames || [];
    var posed = frames.filter(function (f) { return f.kps; }).length;
    if (!posed) { ovSetError('No runner was found in this video.'); EslPoseV2.forget(store); store.release(); store = null; return; }
    OV.store = store; OV.frames = frames; OV.smoothed = null;
    OV.times = store.times.slice(); OV.step = OL.typicalStep(OV.times);
    OV.a = 0; OV.b = OV.times.length - 1; OV.i = 0;
    console.log('[overlay] ' + OV.times.length + ' frames at ' + store.videoWidth + 'x' + store.videoHeight +
      ', source ' + (store.fps || '?') + ' fps, ' + posed + ' posed', tracked.diag);
    ovShowPlayer(posed);
    store = null;
  } catch (e) {
    if (e && (e.ovCancel || e.eslStoreReleased)) ovSetError('');
    else { console.error('[overlay]', e); ovSetError('Something went wrong: ' + (e && e.message || e)); }
  } finally {
    if (store) { try { EslPoseV2.forget(store); store.release(); } catch (e2) {} }
    OV.loading = false;
    $('ov-progress').hidden = true;
  }
}

function ovShowPlayer(posed) {
  var c = $('ov-canvas');
  c.width = OV.store.videoWidth; c.height = OV.store.videoHeight;
  var sc = $('ov-scrub');
  sc.max = String(OV.times.length - 1); sc.value = '0';
  $('ov-player').hidden = false;
  $('ov-drop').hidden = true;
  $('ov-export-status').textContent = 'Records the start-to-end range at the speed above, as it plays. Keep this tab in front while it records.';
  ovRangeText();
  ovShow(0);
  esLabs.toast(posed + ' of ' + OV.times.length + ' frames posed.');
}

function ovReset() {
  ovPause();
  if (OV.store) { try { EslPoseV2.forget(OV.store); OV.store.release(); } catch (e) {} }
  if (OV.url) { URL.revokeObjectURL(OV.url); OV.url = null; }
  OV.store = null; OV.frames = null; OV.smoothed = null; OV.times = [];
  $('ov-download').hidden = true;
  $('ov-player').hidden = true;
  $('ov-drop').hidden = false;
}

// ── Drawing ──
function ovKps(i) {
  var f = OV.frames && OV.frames[i];
  if (!f || !f.kps) return null;
  var k = f.kps;
  if (OV.smooth) {
    if (!OV.smoothed) OV.smoothed = OL.smoothPoses(OV.frames, 2);
    k = OV.smoothed[i] || k;
  }
  return OV.swap ? OL.swapLR(k) : k;
}

// Draws frame i once its image is decoded. Returns a promise for the draw.
async function ovDraw(i) {
  var st = OV.store;
  if (!st) return;
  var img = await st.image(OV.times[i]);
  if (st !== OV.store || !img) return;
  var c = $('ov-canvas'), ctx = c.getContext('2d'), W = c.width, H = c.height;
  ctx.drawImage(img, 0, 0, W, H);
  var k = OV.show ? ovKps(i) : null;
  if (k) drawPose(ctx, k, W, H, { view: OV.view, angles: OV.angles, note: false });
  for (var n = 1; n <= 6 && i + n < OV.times.length; n++) st.image(OV.times[i + n]);   // decode ahead
}

function ovReadout(i) {
  $('ov-time').textContent = OL.fmtTime(OV.times[i] || 0) + ' · ' + (i + 1) + ' / ' + OV.times.length;
  $('ov-scrub').value = String(i);
}

// Show frame i: the latest request wins; a draw in flight is followed by the newest one.
function ovShow(i) {
  if (!OV.store) return;
  i = Math.max(0, Math.min(OV.times.length - 1, i | 0));
  OV.i = i; ovReadout(i);
  OV.wantIdx = i;
  if (OV.drawing) return;
  OV.drawing = true;
  (function loop() {
    var want = OV.wantIdx;
    ovDraw(want).catch(function (e) { console.warn('[overlay] draw', e); }).then(function () {
      if (OV.wantIdx !== want && OV.store) loop();
      else OV.drawing = false;
    });
  })();
}
function ovRedraw() { ovShow(OV.i); }

// ── Playback ──
function ovPlay() {
  if (!OV.store || OV.playing || OV.exporting) return;
  if (OV.i < OV.a || OV.i >= OV.b) OV.i = OV.a;
  OV.playing = true;
  OV.clockT = OV.times[OV.i]; OV.clockWall = ovNow();
  $('ov-play').innerHTML = '&#10073;&#10073; Pause';
  OV.raf = requestAnimationFrame(ovTick);
}
function ovPause() {
  if (!OV.playing) return;
  OV.playing = false;
  cancelAnimationFrame(OV.raf);
  $('ov-play').innerHTML = '&#9654; Play';
}
function ovTick() {
  if (!OV.playing || !OV.store) return;
  var c = OL.clockAt(OV.clockT, (ovNow() - OV.clockWall) / 1000, OV.speed, OV.times[OV.a], OV.times[OV.b], OV.loop, OV.step);
  var idx = Math.max(OV.a, Math.min(OV.b, OV.store.indexAt(c.t)));
  if (idx !== OV.i) ovShow(idx);
  if (c.ended) { ovPause(); return; }
  OV.raf = requestAnimationFrame(ovTick);
}
function ovStepBy(n) { ovPause(); ovShow(OV.i + n); }
function ovSetSpeed(s) {
  if (OV.playing) { OV.clockT = OV.times[OV.i]; OV.clockWall = ovNow(); }
  OV.speed = s;
  Array.prototype.forEach.call($('ov-speed').children, function (b) { ovSetPressed(b, Number(b.dataset.speed) === s); });
}

// ── Range ──
function ovRangeText() {
  var whole = OV.a === 0 && OV.b === OV.times.length - 1;
  $('ov-range').textContent = 'Range: ' + (whole ? 'whole clip' : OL.fmtTime(OV.times[OV.a]) + ' – ' + OL.fmtTime(OV.times[OV.b]));
}
// The range always keeps at least two frames.
function ovSetStart() { OV.a = Math.max(0, Math.min(OV.i, OV.b - 1)); ovRangeText(); }
function ovSetEnd() { OV.b = Math.min(OV.times.length - 1, Math.max(OV.i, OV.a + 1)); ovRangeText(); }
function ovClearRange() { OV.a = 0; OV.b = OV.times.length - 1; ovRangeText(); }

// ── Export ──
function ovSleepUntil(t) {
  return new Promise(function (r) { var d = t - ovNow(); if (d > 1) setTimeout(r, d); else r(); });
}
function ovSetBusy(on) {
  ['ov-play', 'ov-back', 'ov-fwd', 'ov-scrub', 'ov-new', 'ov-in', 'ov-out', 'ov-clear-range'].forEach(function (id) { $(id).disabled = on; });
  Array.prototype.forEach.call($('ov-speed').children, function (b) { b.disabled = on; });
  $('ov-export').textContent = on ? 'Stop' : 'Export video';
}

async function ovExport() {
  if (OV.exporting) { OV.exporting.stop = true; return; }
  if (!OV.store) return;
  var c = $('ov-canvas');
  if (typeof MediaRecorder === 'undefined' || !c.captureStream) { ovExportStatus('This browser cannot record a canvas. Use Chrome, Edge, Firefox or Safari 14.1+.'); return; }
  var fmt = OL.pickMime(function (m) { return MediaRecorder.isTypeSupported(m); });
  if (!fmt) { ovExportStatus('This browser cannot record video.'); return; }
  ovPause();
  var job = OV.exporting = { stop: false, hidden: false };
  var onVis = function () { if (document.hidden) { job.hidden = true; job.stop = true; } };
  document.addEventListener('visibilitychange', onVis);
  ovSetBusy(true);
  var stream = c.captureStream(0), track = stream.getVideoTracks()[0];
  var manual = track && typeof track.requestFrame === 'function';
  if (!manual) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = c.captureStream(60); track = stream.getVideoTracks()[0]; }
  var chunks = [];
  var rec = new MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: OL.exportBitrate(c.width, c.height) });
  rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
  var stopped = new Promise(function (r) { rec.onstop = r; });
  var speed = OV.speed, a = OV.a, b = OV.b, t0 = OV.times[a];
  try {
    await ovDraw(a);               // first frame on the canvas before recording starts
    rec.start(500);
    var wall0 = ovNow();
    for (var i = a; i <= b && !job.stop; i++) {
      var img = OV.store.image(OV.times[i]);
      await img;                   // decode first, then wait for its moment
      await ovSleepUntil(wall0 + (OV.times[i] - t0) / speed * 1000);
      await ovDraw(i);
      ovReadout(i);
      if (manual) track.requestFrame();
      if ((i - a) % 10 === 0) ovExportStatus('Recording… ' + Math.round((i - a + 1) / (b - a + 1) * 100) + '%');
    }
    if (!job.stop) {               // hold the last frame for one frame step
      await ovSleepUntil(ovNow() + OV.step / speed * 1000);
      if (manual) track.requestFrame();
    }
  } catch (e) {
    console.error('[overlay] export', e);
    job.error = e;
  }
  if (rec.state !== 'inactive') rec.stop();
  await stopped;
  stream.getTracks().forEach(function (t) { t.stop(); });
  document.removeEventListener('visibilitychange', onVis);
  OV.exporting = null;
  ovSetBusy(false);
  if (job.error) { ovExportStatus('Export failed: ' + (job.error.message || job.error)); return; }
  if (job.stop) {
    ovExportStatus(job.hidden ? 'Export stopped: the tab went to the background, which breaks the timing. Keep it in front and export again.' : 'Export stopped.');
    return;
  }
  var blob = new Blob(chunks, { type: fmt.mime.split(';')[0] });
  if (OV.url) URL.revokeObjectURL(OV.url);
  OV.url = URL.createObjectURL(blob);
  var name = OL.exportName(OV.fileName, speed, fmt.ext);
  var link = $('ov-download');
  link.href = OV.url; link.download = name; link.hidden = false;
  link.click();
  ovExportStatus('Saved ' + name + ' (' + (blob.size / 1048576).toFixed(1) + ' MB, ' + fmt.ext.toUpperCase() + ').');
}
function ovExportStatus(t) { $('ov-export-status').textContent = t; }

// ── Wiring ──
function ovToggle(id, key, after) {
  $(id).addEventListener('click', function () {
    OV[key] = !OV[key]; ovSetPressed($(id), OV[key]);
    if (after) after();
    ovRedraw();
  });
}

function ovInit() {
  OL.SPEEDS.forEach(function (s) {
    var b = document.createElement('button');
    b.type = 'button'; b.dataset.speed = String(s); b.textContent = s + '×';
    ovSetPressed(b, s === OV.speed);
    b.addEventListener('click', function () { ovSetSpeed(s); });
    $('ov-speed').appendChild(b);
  });
  Array.prototype.forEach.call($('ov-view').children, function (b) {
    b.addEventListener('click', function () {
      OV.view = b.dataset.view;
      Array.prototype.forEach.call($('ov-view').children, function (x) { ovSetPressed(x, x === b); });
    });
  });
  $('ov-input').addEventListener('change', function (e) { var f = e.target.files && e.target.files[0]; e.target.value = ''; ovLoad(f); });
  var drop = $('ov-drop');
  drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
  drop.addEventListener('drop', function (e) {
    e.preventDefault(); drop.classList.remove('over');
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    ovLoad(f);
  });
  $('ov-cancel').addEventListener('click', function () { OV.cancel = true; $('ov-step').textContent = 'Stopping…'; });
  $('ov-play').addEventListener('click', function () { if (OV.playing) ovPause(); else ovPlay(); });
  $('ov-back').addEventListener('click', function () { ovStepBy(-1); });
  $('ov-fwd').addEventListener('click', function () { ovStepBy(1); });
  $('ov-scrub').addEventListener('input', function (e) { ovPause(); ovShow(Number(e.target.value)); });
  ovToggle('ov-loop', 'loop');
  ovToggle('ov-show', 'show');
  ovToggle('ov-angles', 'angles');
  ovToggle('ov-smooth', 'smooth');
  ovToggle('ov-swap', 'swap');
  $('ov-in').addEventListener('click', ovSetStart);
  $('ov-out').addEventListener('click', ovSetEnd);
  $('ov-clear-range').addEventListener('click', ovClearRange);
  $('ov-export').addEventListener('click', ovExport);
  $('ov-new').addEventListener('click', function () { ovReset(); });
  document.addEventListener('keydown', function (e) {
    if (!OV.store || OV.exporting || $('ov-player').hidden) return;
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
    if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'A') { e.preventDefault(); if (OV.playing) ovPause(); else ovPlay(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); ovStepBy(e.shiftKey ? -10 : -1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); ovStepBy(e.shiftKey ? 10 : 1); }
  });
  window.addEventListener('beforeunload', function () { if (OV.store) OV.store.release(); });
}

if (typeof esLabs !== 'undefined' && $('ov-app')) {
  esLabs.mountNav('#ov-nav', { active: '' });
  esLabs.mountAuthGate('#ov-gate', {
    eyebrow: '◉ Admin',
    headline: 'Overlay video',
    sub: 'This tool is restricted to the Endurance Science Labs admin account. Sign in to continue.',
    microcopy: 'Admin account only',
    requireAdmin: true,
    emailDefault: 'signin',
    foot: '<a href="/account/">&larr; Back to my account</a>'
  });
  ovInit();
  esLabs.onAuthChange(function (user) {
    var app = $('ov-app');
    if (user && (user.realUid || user.uid) === esLabs.ADMIN_UID) app.classList.add('show');
    else { app.classList.remove('show'); if (OV.store) ovReset(); }
  });
}
