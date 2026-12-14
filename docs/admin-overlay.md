# Overlay video (admin)

`/admin/overlay/` takes one running clip and plays it back with esFormLab's pose
overlay on every frame, for the admin to watch or export as a video. It is
reached from Account, Admin tools, "Overlay video". The page shows only to the
admin account (`esLabs.ADMIN_UID`, the real uid under act-as), behind the same
auth gate as Access codes. That gate is the page's only lock: the page reads
nothing from Firestore and calls no function, so there is nothing to protect
server-side.

The video never leaves the browser. Nothing is uploaded, saved or logged
beyond the browser console (frame counts and the tracker's diagnostics).

## What it reuses

| Piece | From | Notes |
|---|---|---|
| Frame decoding | `esformlab/frame-store.js` | Higher caps than esFormLab: 1920 px, 60 fps, 1,800 frames, JPEG 0.9, 48 decoded frames cached (`STORE_OPTS` in `overlay-lib.js`). A 60 fps clip keeps every frame up to 30 s. |
| Pose | `esformlab/v2/pose-v2.js`, `EslPoseV2.trackClip` | Model `thunder`, as esFormLab's scan: the runner is tracked with Lightning, then each frame's crop is posed with MoveNet Thunder. Every stored frame is posed before playback starts. |
| Drawing | `esformlab/gait-engine.js`, `drawPose` | The same skeleton, colours, trunk line and angle arcs. The page passes `note: false` (no "pose overlay only" caption in the video) and `angles: false` when Angles is off. esFormLab passes neither, so it draws as before. |

Angles follow `drawPose`'s rule: only on a side clip, and only on frames whose
pose passes the side-view test (`isSideView`). Front and back clips get the
skeleton. The camera choice (Side / Front / Back) is made before choosing the
video.

## Player

- Scrubber, ±1 frame, play/pause, speed 0.1× / 0.25× (default) / 0.5× / 1×, loop.
- Keys: Space play/pause, ← → one frame, Shift+← → ten frames.
- Overlay and Angles toggles.
- Smooth (off by default): each point is averaged over the two frames either
  side, weighted by distance and score, never across a scene cut or between
  tracks (`smoothPoses`). Display only.
- Swap L/R: swaps the eight left/right keypoint pairs on every frame, for a
  clip where MoveNet put left and right on the wrong legs. MoveNet can also swap
  them on a few single frames as the legs cross; the page does not repair those
  (esFormLab's gait-events does, for phase picking only).
- Set start / Set end / Clear range: the range playback loops over and the
  export records.

Playback draws a frame only when the playback clock moves to a new one; the
next six frames are decoded ahead.

## Export

"Export video" records the canvas with `MediaRecorder`: the range, at the speed
selected, in real time (a 3 s range at 0.25× takes 12 s and gives a 12 s video).
Format: the first of H.264 MP4 or VP9/VP8 WebM the browser can record
(`pickMime`); recent Chrome and Edge give MP4. Bitrate about 0.15 bits per pixel
per frame at 60 fps, 4 to 24 Mbps. The file downloads as
`<clip name>-overlay-<speed>x.<ext>`, and "Download again" keeps it until the
next export or New video.

Frames are drawn with `requestFrame` on a `captureStream(0)` track where the
browser has it (each frame is pushed when drawn, at its own time); otherwise the
stream is captured at 60 fps. Moving the tab to the background stops the export
(timers are throttled there, so the timing would be wrong), and Stop cancels it;
neither saves a file.

## Limits

- Desktop tool. Every frame is held in memory as a JPEG (roughly 150-300 KB at
  1080p), so a 30 s 60 fps 1080p clip holds about 300-500 MB. It has not been
  tried on a phone.
- Posing takes time: about 1.3 s a frame on the test harness's software WebGL
  (a 10 s 30 fps clip took a little over 6 minutes there); a real GPU is far
  faster.
- The export's length can come out a few percent short of range ÷ speed: the
  recorder does not count the last frame's hold (5.83 s against 6.0 s for a
  3.0 s range at 0.5× in the harness).
- HEVC clips decode only where the browser can (Safari, Chrome with hardware
  HEVC); otherwise re-export as H.264.

## Files and tests

`admin/overlay/index.html` (page), `app.js` (DOM, playback, export),
`overlay-lib.js` (pure: playback clock, smoothing, L/R swap, recorder format,
bitrate, file name). `node admin/overlay/overlay-lib.test.js` checks the pure
part. `esformlab/gait-metrics.test.js` checks `drawPose`'s two options. Nothing
tests the page itself in a browser; it was checked in the render harness with a
CC BY treadmill clip (decode, pose of all 299 frames, playback, toggles, range,
an MP4 export that plays back, Stop, and the gate for a non-admin account).
