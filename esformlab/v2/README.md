# esFormLab v2: gait-phase detection

esFormLab (`/esformlab/`) finds the nine phase frames (seven when the session has no
front clip, which is optional) with the v2 detection in this folder. The UI, copy,
report, saving and checkout are the page's own code; v2 changes only how the phase
frames are found and how each card's pose is computed.

The previous detection is still in `esformlab/index.html` (its scan functions are
replaced at load time, not deleted). The admin can add `?detector=v1` to the page URL
to run it, for comparison: each scan checks `isAdmin()` (the real account, so also
while acting as an athlete), and for anyone else the switch does nothing. While a v1
scan's phases are on screen a warning banner says so. `/esformlab/v2/`, where v2 was
first tried, redirects to `/esformlab/`.

How the previous detection works, and why it failed, is in `docs/esformlab.md`
(sections 6 and 14). This file covers what v2 does instead.

## Files

| file | what it is |
|---|---|
| `index.html` | A redirect to `/esformlab/` for links to the v2 preview. |
| `build-page.js` | Keeps the v2 script tags in `esformlab/index.html` current: they sit between two marker comments after the inline script and before `eflPageReady()`, and load with `?v=<content hash>` so an edited script is never served stale. After editing a v2 script, run `node esformlab/v2/build-page.js` and commit the page with it. `--check` (run by `npm test`) also fails when the page stops fitting v2: a global the v2 scripts use is no longer declared, or `autoScanAll` changed (`scan-v2.js` holds a copy of its body; update the copy, then `AUTO_SCAN_ALL_SHA`). |
| `pose-v2.js` | `EslPoseV2`: finds the runner in every stored frame and poses a square crop around them, with no state carried between calls. |
| `gait-events.js` | `EslGaitEvents.detect`: picks the phase frames from a whole clip's per-frame pose. Pure maths, no DOM; also runs in node. |
| `scan-v2.js` | Wires the two into the page: replaces `autoScanAll` and routes every later pose (cards, inspector) through the tracked poses. |
| `*.test.js` | Node tests on made-up data; all run by `npm test`. |

## What changed from the previous detection

**Pose (pose-v2.js).** The previous detection shrinks each frame to 400 px wide and passes it to
a MoveNet detector that keeps its crop between calls (and is never reset), so each
pose depends on the previous frame, often from another clip. v2 locates the runner
in every stored frame (duplicate and scene-cut detection, motion and grid seeds,
forward and backward tracking with MoveNet Lightning), then poses a square crop
around them with MoveNet Thunder, statelessly. Small runners are posed at full
model resolution. Each person it follows is a track (`frames[].trk`): a
bystander who overlaps the runner is dropped (and makes the clip "ambiguous"),
while someone in frames the runner is not in, the runner's second pass, or
another shot of a montage is kept as its own track. Growth toward the camera and
screen-recording borders are handled by the tracker.

**Phase picking (gait-events.js).** The previous detection samples 150 frames, picks each leg's
"lowest ankle" frame independently and walks a plateau (front/back: about 50
samples scored by which ankle is lower). v2 uses every frame:

- Side view: first contact and toe-off are the turning points of each ankle's
  forward/backward position relative to the hips (furthest forward, furthest
  back), with fixed offsets in seconds; nothing else marks contact. Foot
  strike is the frame where the foot first fully contacts the ground (the owner's
  definition, and the moment his elite reference frames were picked at). A shoe,
  thick-soled ones especially, can look grounded a frame or two before it truly is,
  so the detector places foot strike 0.065 s after its earliest-touch estimate, never
  past mid-stance, on the nearest frame. `contacts[].strike` is the earliest-touch
  estimate and `contacts[].load` (the name is historical) is the foot strike.
  That lands about 45 ms after the first frame where the shoe seems to touch. On the
  owner's own hand-picked frames it scores like 0.07 s (median offset 0 ms); the
  earlier setting, 0.055 s, ran about 17 ms early. 0.07 s itself fails a synthetic
  label-swap test in gait-events.test.js ("lone twin"), so `LOAD_DELAY` stays at 0.065.
  Leg identity is MoveNet's own left/right labels: the labels most frames carry
  are kept, and the few frames where they jump to the other leg (MoveNet swaps
  them on a few percent of frames, mostly as the legs cross) are repaired by
  continuity. The facing direction only says which way "forward" is; nothing
  works out which leg is near the camera. When a clip has several strides, the
  stride whose frame lands closest to the true event time is preferred. Two
  phases never share a frame. If the far leg is hidden (a rail, a treadmill panel,
  the near leg) MoveNet may put both legs' labels on the near leg, and the two legs'
  contacts coincide (a contact with one of the other leg's less than 0.15 strides,
  at most 0.1 s, away has a "twin"). When at least half the clip's contacts have a
  twin, and each leg has at least two twinned contacts, a foot-strike or toe-off
  pick from a twinned contact gets a lower confidence and a scan warning that its
  card may show the other leg. A lone twin is not a hidden leg: a brief MoveNet
  label swap leaves one spurious contact on the other leg's real one. Then no
  warning is given, and both twinned contacts count half as candidates, so each
  leg's pick takes a clean stride when it has one.
- Front and back views: mid-stance instants come from the trunk's vertical bounce,
  with the stance leg decided by leg evidence around each instant, so both legs
  are always picked. Left/right labels are put in anatomical order for the view
  (the runner's left on the image right in a front view), the legs from the hips
  and the upper body from the shoulders, separately: MoveNet sometimes mirrors only
  the legs, sometimes the whole body.
- Several tracks in one clip (another person, the runner's second pass, another
  shot): each track, and each stretch between scene cuts, is analysed on its own,
  with its own facing direction, so a pass the other way is not read backwards.
  The runner is the track posed in the most frames (pose-v2 ranks a larger, nearer
  person first). Other tracks' strides still count, at half their quality, so a
  pick lands on them only when the runner's own are missing or much worse, and the
  scan then says which cards to check. The body-size term of a stride's quality is
  measured against its own track, so a bigger person does not win on size.
- A phase is left "manual" only when the clip has no usable runner.

**Leg labels on cards.** The page computes lead/trail metrics from the pose's
left/right labels, so `scan-v2.js` relabels hips, knees and ankles on every frame
where the detector found MoveNet's labels on the wrong leg (`diag.legSwap`), and on
front/back frames the eyes, ears, shoulders, elbows and wrists where it found the
upper body mirrored (`diag.armSwap`). Without the second, a whole-body mirror would
leave the arms on the wrong side of the corrected hips and read as both arms
crossing the midline.

**Hints for the metrics.** `EslScanV2.hintsFor(videoKey, t)` returns what the scan
knows about the clip in that slot, for the page's metric code:
`{facing: 1 | -1 | null, roll: degrees | null}`. `facing` (side clips) is the
runner's direction, +1 = moving toward image +x (the same sign as gait-engine's
`dir`); with `t` (a card's time, or any inspector time) it is that of the track or
pass shown at `t`. `roll` (front and back clips) is the camera tilt from the page's
`eflClipRoll` (gait-engine.js) over the runner's posed frames: the median, over the
frames with both shoulders and both hips scored >= 0.3, of the body axis's angle
from the image vertical, `atan2(shM.x - hiM.x, hiM.y - shM.y)` in degrees; null with
fewer than 10 such frames, and null when the camera rolls during the clip (a tenth
of the frames more than 10 degrees from the median; on the lab's 15 front/back
clips, the 2 filmed while moving). If the page lacks `eflClipRoll`, scan-v2 takes
the same median itself, without that test. A clip's hints are stored as soon as it
is scanned, so the cards the scan analyses at its end already get them. It returns
`{}` under `?detector=v1`, for a slot not scanned by v2, and once the clip is
replaced by a new upload.

**User-visible differences.** The scan step text names the new stages ("finding the
runner", "posing frame k of n"); the preview shows frames about once a second
while posing; "Side poses" in scan details counts posed stored frames; cards
analyse almost instantly because poses are cached; Rescan reuses the cached poses.
The side clip's "look front- or back-facing" warning now goes by most of the
runner's posed frames, not the first few (on the lab's clips the first five poses
misjudged 6 of 40 side clips; the majority none, while it caught 8 of 8 front and 6
of 7 back clips put in the side slot); its text starts "Most of the side clip's
poses". New scan warnings appear when someone else moves across the runner, when the clip
also shows another person, another pass or another shot (naming the cards whose
frames come from it, if any), when the far leg looks hidden (naming the cards that
may show the other leg), when a clip has few strides, when a pick was placed
from the surrounding steps, or when most of a front or back clip's frames had their
legs relabelled for the slot (`diag.mirrorShare` above one half: the clip looks like
the other view, a back clip in the front box or the reverse, and the relabel puts
every left/right result on the other leg; on the lab's 19 labelled front/back clip
views the share was at most 0.19 in their own slot and at least 0.81 in the other).
A frame the
user picks where the tracker did not follow the runner (or any frame of a clip
where no runner was tracked) is posed by a single-frame search, as v1 posed any
chosen frame. If the user uploads before Thunder has loaded, the scan waits for
it ("Loading the pose model…") rather than downloading a second copy. On phones
tracking pauses 60 ms every 10 model calls, as v1's phone scan did.

**What v2 writes.** The same documents as before, with one addition: admin
`phase_labels` docs carry `detector: 'v2'` (or `'v1'` after an admin's `?detector=v1`
scan; docs written before v2 shipped have no `detector` field), and so do saved
analyses since 2026-12-25 (`EslScanV2.detectorUsed()`, through `eflDetectorUsed` in
`saved-analyses.js`; not part of the access-code fingerprint; older docs and the
event hand-off's docs have none). Since the front clip became optional they carry `noFront` (`true`
when the session had no front clip, which then has no front phases); older docs have
no `noFront` field and are three-clip sessions.

**If the page changed under v2.** `scan-v2.js` replaces or wraps `autoScanAll`,
`analyzeCard`, `epReanalyze`, `analyzePoseAtT`, `normalizeAndRetry` and
`initModel` all together or not at all. If one is missing it replaces none, logs
an error, prefixes the tab title with "[v2 NOT ACTIVE]" and the page runs the
previous detection. `npm test` catches this earlier (see `build-page.js`).

## How it was measured

In an offline lab (outside this repo; it holds private athlete clips) every foot
strike and toe-off of real user clips was hand-labelled. Each event was labelled
twice independently, and disagreements were settled on zoomed original frames.
The previous and the v2 detection were then driven headless through upload, scan and card analysis on
the same clips and scored against those labels. Frames are counted without the
duplicate frames of a screen recording. A foot-strike or toe-off pick counts as
correct when it is within 2 frames of the labelled event on the correct leg (3 when
that label is marked low-confidence); within 1 frame (2 for a low-confidence label)
is graded exact. A mid-stance pick counts as correct when it lies within 15-85% of
a labelled stance (30-70% is graded exact): of the correct leg for the front and
back views, and of either leg for the side view's single mid-stance. The labels
mark the first frame the shoe appears to touch; a foot-strike pick is scored against
the frame nearest that frame + 0.07 s (first full contact), never past the middle of
that stance. The table below was measured before that change, when foot strike was the earliest
touch. The detector itself places foot strike 0.065 s after its own first-contact
estimate (`C.LOAD_DELAY` in `gait-events.js`). That 0.07 s counts from the labelled
first touch, while `LOAD_DELAY` counts from the detector's own earliest-touch
estimate, so the two numbers are not measured from the same instant.

| | previous | v2 |
|---|---|---|
| phase picks correct, desktop (11 clip sets, 99 picks) | 41% | 94% (90% within 1 frame) |
| phase picks correct, phone emulation (3 sets, 27 picks) | 30% | 93% |
| phases not picked ("manual") | 19 of 99 | 0 |
| toe-offs correct | 36-55% | 100% |
| front/back mid-stance correct | 9-45% | 91-100% |

The detector was designed on six clip sets and checked on ten clips it never saw
(96% of picks correct). Seven of those ten are scored only on events where both
labellers agreed, which makes them a somewhat easier test.

## Known limits

- Speed on real GPUs and phones is not measured. Headless runs use software
  WebGL. The estimate is 20-35 s per 600 frames on a desktop GPU and 30-60 s per
  300 frames on a phone. Phones now pose with Thunder; v1 scanned with Lightning.
  Scan details now shows each clip's timing and memory (`clipNumbers` in
  `scan-v2.js`), with a "Copy numbers" button, so a scan's speed can be read off the
  device it ran on. The numbers stay on that device: nothing sends or saves them.
  How to read them:
  - "Track and pose" is `trackClip`'s own time (`diag.ms.total`), and "Per frame" is that
    time over the stored frames. "Check + track + pose" is its split (`pre`, `localise`,
    `pose`). That time includes a phone's 60 ms pauses and, on desktop, any wait for a model
    still downloading. "Whole scan" adds the phase picking and the previews. Neither includes
    "Capture" or a phone's cool-down between clips.
  - "Capture" is the last try's when a clip needed more than one.
  - "Stored frames" (the store's JPEGs) and "TF.js memory" (`tf.memory()` as the clip's
    scan ended) are two parts of what the page uses, not its total. The GPU figure
    counts data that the other TF.js figure may count too, so they do not add up.
- On desktop, Lightning (used to locate the runner) is an extra download of about
  4.7 MB; the previous detection loaded it only on phones.
- If Lightning has not loaded within `modelTimeoutMs` (90 s), the clip is tracked
  with Thunder, and so is every later clip until that download lands: it keeps
  going, is never started twice, and later waits for it give up at once
  (`waitModel`). On phones the scan waits for the page's Lightning the same way,
  with Cancel.
- Front/back mid-stance at 15 fps is covered by synthetic tests only; no real
  15 fps front or back clip was available.
- Side-view leg identity follows MoveNet's majority labels. A clip that MoveNet
  mislabels from start to end gets left and right swapped, and nothing in v2
  detects it; the user has to spot it on the cards (Swap L/R in the inspector).
- Whether a second track is the runner's second pass or someone else is not
  decided; the scan warns and the user checks the cards.
- The runner is the track posed in the most frames. In a montage (several shots
  cut together), that can be one short shot; the picks then often land on other
  shots whose strides are better, and the scan names every such card (all five on
  the lab's 11-shot side montage, whose shots are all of the same runner). Two
  other choices were tried on the lab's whole clips, as the page sees them in each
  slot: the track whose poses best match the slot's view (isSideView), and the track
  with the most full contacts. Labelled scores did not change, but neither changed
  the montage's picks, and together they moved 1 of 263 picks into the part of a
  clip that matches the slot, so neither was adopted.
- A clip that holds both a front and a back pass of the runner can put the front
  slot's picks in the back pass, or the other way round (both picks in 3 of the 7
  slot runs on the lab's labelled mixed clips): isSideView tells side from
  front/back, not front from back. Such a clip gets the wrong-box warning only when
  the other pass holds most of the frames on the runner's track; a pick in the other
  pass still shows left and right swapped.
- On the lab's front and back clips (25 clip views, 4,250 posed frames) MoveNet
  mirrored the whole body on 2% of frames, the legs alone on 0.2% and the upper
  body alone on 0.1%; none of the 50 picks landed on such a frame. A hidden far
  leg was flagged on 1 of 51 side clip views and whole montage clips (a treadmill
  clip with a rail in front of the far leg; 55% of its contacts twinned), none of
  them labelled real uploads. The other single side views had at most 40% of
  contacts twinned, labelled ones included, so the 50% line has little margin on
  either side; a whole mixed clip read as a side clip reached 59% (no pick came from
  a twinned contact, so nothing was flagged). Made-up clips of 2 to 4.8 s with
  brief label swaps stay under 37%, and a hidden leg gives 100%. On made-up clips
  of about two strides (1.1 and 1.4 s, 5-7 contacts) the one twin pair a swap
  leaves reached 50% or more in 22 of 240; requiring two twinned contacts on each
  leg brought the flagged ones to 8 of 240, while short hidden-leg clips stay
  flagged (240 of 240) and no lab pick moved. The half-weight for lone twins moved
  6 picks in 3 unlabelled views (each time to a stride whose left and right events
  alternate) and none in labelled ones. Beyond that set neither rate is known.

## Related

- `reference-data/index.html` (the admin reference tool) has its own copy of the previous
  `findPhases` and `refineLegPlateau`; it does not use v2.
- Saved analyses use the same Firestore schema as before, plus `noFront` (see "What
  v2 writes"). Admin frame labels (`phase_labels`) record `detector: 'v2'` or `'v1'`.
