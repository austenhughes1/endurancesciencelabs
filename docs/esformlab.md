# esFormLab: how it works today

This is the reference for esFormLab, the running form analysis tool served at
`/esformlab/`. It records what the tool does now: who can use what, every screen in
the order a user meets it, the processing pipeline from uploaded clip to PDF, exactly
how each gait phase is detected, the measurements and rules behind the report, what
is stored, and where phase detection goes wrong.

**Phase detection now runs the v2 code in `esformlab/v2/`** (see
`esformlab/v2/README.md`): it replaces the scan and per-frame pose functions at
load time. Sections 5.2, 5.3, 6, 13 and 14 describe the previous detection, which is
still in `index.html` and runs when the page URL has `?detector=v1` and the admin is
signed in (anyone else gets v2; a banner shows while a v1 scan's phases are on screen;
13 says what v2 changes in the contract). Elsewhere the text describes v2 and says where
`?detector=v1` differs: the scanning screen (4.3), the inspector's Analyze (4.6), the
phone table (4.14), the pipeline (section 5) and card analysis (5.4).
The UI, metrics, rules, report and data are the same under both, apart from the scan
hints (7.2, 7.4), which only v2 provides. One definition differs: v2's
foot strike is the frame where the foot first fully contacts the ground, about 45 ms
after the first frame where the shoe appears to touch it (a thick-soled shoe looks
grounded before it truly is). The detector places it 0.065 s after its own
earliest-touch estimate, which falls between frames; that matches the coach's own
picks as closely as 0.07 s, where the earlier 0.055 s ran about 17 ms early
(esformlab/v2/README.md). The page's foot-strike copy says the same.

**The front clip is optional** (since 2026-11-18): on a treadmill the console blocks
the front view. Side and back are required. A session without a front clip has seven
phases instead of nine (no `mid_front_l` / `mid_front_r`), runs five issue rules
instead of six (no arms crossing), takes hip drop and knee valgus from the back view,
and is saved with `noFront: true`. Both the v2 scan and the `?detector=v1` scan
handle it. Section 5.7 has the mechanics; the sections below say where the two kinds
of session differ. Those passages cite functions rather than line numbers.

**The 2026-11-21 audit round** changed what is measured and how it is reported. In
short, each with its section:

- metrics: the side-view test compares shoulder and hip spread with torso length
  (7.7); side angles take the runner's facing from the nose, else the eyes and ears,
  else the scan (7.2); hip drop is measured against level ground with the camera's
  tilt taken out when the scan knows it (7.4); the hip-angle text says what the
  unsigned trunk-thigh angle means, and the hip bands stop at 180 (7.1-7.3, 9.1);
- rules: only usable frames feed them, and every result says whether it was
  measured (section 8); overstriding and the foot-strike lead-foot row share one
  baseline, with a new default band (8, 9);
- v2 detection: tracks and segments, per-segment facing, the upper-body relabel,
  the hidden-leg flag and new scan warnings (4.3, 5); frame-store coverage counts
  only real holes (5.1);
- page flows: Analyze, Swap L/R and a sex change refresh a built report, and any
  change clears "Saved" (4.6, 4.7); Swap L/R works on the whole clip (4.6); the
  wrong-view warning goes by most poses (4.3); the privacy and Analyze copy (4.2,
  4.5);
- report, saved data and PDFs: "Not measured" from each check's own flag (10.1),
  saved documents cleaned on load (4.10), Compare's "Not measured" and paywall
  blur (4.10), side frames that are not side views carried into saved documents and
  PDFs (10, 11.1), the server's tables in `functions/esformlab-report-data.js`
  (10.3); checkout keeps the session's name and frames and never writes while
  acting as an athlete (4.9); a change of user reloads the page (4.1).

How this was produced: everything was first read from the code at commit `01274f4`,
and passages changed since were re-read against the code they describe; for the
2026-11-21 round that is commit `f70c178`, plus that round's verification fixes
(the file sizes above and the line ranges of `swapLegs`, `checkLegSwap`, `analyzeCard`
and the coverage helpers are current as of them). Other line numbers can be off by a
few dozen lines, because `index.html` grew by about 380 lines; the function names they
sit beside are the stable anchor. The doc itself was not checked in a browser.
esFormLab had no test suite then. Now, in node: `esformlab/detect-issues.test.js`
(the rules and the on-screen report, with and without a front clip),
`esformlab/gait-metrics.test.js` (the metric code, range lookups, the side-view test
and parity with the reference-data page's copies), `esformlab/frame-store.test.js`
(coverage and frame rate), `esformlab/saved-analyses.test.js` (hostile saved
documents, Compare, checkout autosave, local frame snapshots, the reload on a change
of user), `esformlab/page-flows.test.js` (the page helpers from `index.html`),
`functions/esformlab-report-data.test.js` (the server's tables and rules against the
page's), and the v2 suites for the v2 scan. Behaviour of the pose library was checked
against the un-minified source of the exact version the page loads
(`@tensorflow-models/pose-detection@2.1.3`). Section 16 lists what the code cannot
tell us.

Citations: `index.html:1410` means `esformlab/index.html` line 1410. Other files in
`esformlab/` are cited by bare name (`gait-engine.js:73`). Files elsewhere carry their
path from the repo root (`shared/site.js:417`).

Contents

1. What esFormLab is and who can do what
2. File map and load order
3. Terms
4. UI flow, screen by screen
5. Processing pipeline, end to end
6. The nine phases and how each is detected
7. Measurements and formulas
8. The six issue rules
9. Reference ranges
10. Report, save and PDF
11. Data written and read
12. Admin-only features
13. The contract between detection and the rest of the page
14. Known limits of phase detection
15. Other behaviour worth knowing
16. Not established from the code

---

## 1. What esFormLab is and who can do what

A runner uploads short video clips of themselves running: one from the side, one
from the back and, if they can film it, one from the front (optional; on a treadmill
the console is in the way). The page decodes each clip into still frames
in the browser, runs a pose model (MoveNet) over those frames (every stored frame
under v2; an evenly spaced sample under `?detector=v1`), and picks
one frame for each of nine gait phases (moments in the stride, listed in section 6),
or seven without a front clip.
On each picked frame it measures joint angles. The user reviews the frames,
corrects any that are wrong, and presses Complete analysis. Six rules then turn the
measurements into findings (overstriding, hip drop, arms crossing, torso position,
arm angle, knee valgus), shown as an on-page report and available as a PDF. Without
a front clip there are five: arms crossing needs the front view and is left out.

The videos never leave the browser. What does leave it:

- the numbers of a saved session (Firestore, section 11);
- up to nine (seven without a front clip) downscaled JPEG frames attached to a PDF
  request, which the server uses
  for that PDF and does not store (`functions/index.js:1360-1447`);
- feedback messages typed into the feedback form;
- admin frame labels (admin account only).

The page's own copy says the same (section 4.2). The phase frames the pre-checkout
autosave keeps so that the PDF after checkout has them stay in the browser
(IndexedDB, section 11.2).

### Access

The scan is free to try with an account. The report is paid.

| Who | What they get |
|---|---|
| Signed out | The nav and a full-page sign-in gate. The gate covers the upload screen, so nothing can be uploaded (`index.html:698-713`, `shared/site.js:1175-1205`). |
| Signed in, no pass | Upload, scan, the whole review screen and frame inspector, Complete analysis, saving sessions, My Sessions, viewing saved sessions, and Compare's angle table. Of the report they see a one-line teaser of how many issues were found and a paywall card; the report body, the measurement tables and the coaching call-to-action are blurred. Compare's issue-verdict grid is blurred behind an unlock prompt (4.10). No PDF. |
| Signed in, access code redeemed | As "no pass", plus one free full report: the user picks one analysis (with a confirm step), and that analysis's report shows in full and its PDF downloads, live and reopened from My Sessions. Every other analysis and Compare stay as "no pass". An unused one lapses 30 days after redemption (section 12.5). |
| Pass holder | Everything above plus the full report on screen, the report PDF and the comparison PDF. |
| Admin | A frame-labelling panel in the inspector (section 12) and the site-wide "act as" another user. For PDFs the server treats the admin uid as always holding a pass (`functions/index.js:1302`). The on-page blur follows the admin account's own pass state, also while acting as someone else, because the pass watchers follow the real signed-in uid (`shared/site.js:386`); the page has no admin bypass (`shared/site.js:417-429`). |

A pass is "unlocked" when any of these holds (`shared/site.js:417-429`, mirrored
server-side in `verifyActivePass`, `functions/index.js:1301-1350`):

- a Full Access (premium) coaching subscription with status `active` or `trialing`;
- `users/{uid}.features.esFormLab === true` (admin grant);
- `users/{uid}.formAnalyzerPassUntil` in the future (admin grant with an end date);
- a succeeded payment for the esFormLab pass price within the last 90 days.

The pass sold on the page is $90 for 90 days of unlimited analyses, one payment, no
subscription (`index.html:313-323`).

The on-page report is gated in the browser (`esformlab.css:59-62`); the PDFs are
enforced on the server.

---

## 2. File map and load order

Plain HTML, CSS and JavaScript, no build step, no modules. Every script shares one
global scope.

| File | Lines | Role |
|---|---|---|
| `esformlab/index.html` | 3847 | Markup for every screen and overlay (lines 1-660) and the main inline script (lines 684-3805): boot, global state, model loading, upload, scan orchestration, phase detection, review cards, frame inspector (Analyze, the per-clip Swap L/R), admin labelling, examples, guided tour, the report refresh and saved-flag helpers (`eflRefreshIssues`, `eflAnalysisChanged`), the scan hints helper (`eflMetricHints`), PDF request, re-scan and reset, feedback. |
| `esformlab/frame-store.js` | 690 | `FrameStore.prime`, `FrameStore.probe` (the file's codec, from its bytes) and `FrameStore.extract`: plays each clip once and caches its frames as JPEGs. Every frame the tool shows or poses comes from here. Its coverage maths is `FrameStore._core`; in node the file exports itself. |
| `esformlab/gait-data.js` | 304 | Data: `PHASE_DEFS` (the nine phases and their guide text), `PHASE_GROUPS`, `METRIC_ROWS`, `PHASE_METRICS`, `DEFAULTS` (reference ranges), `METRIC_BIO` (the inspector's one-sentence metric explanations), range lookups, `setSex`, `MIN_CONF`, and the keypoint side sets and `SKELETON` used for drawing. Also the optional-front-clip state `eflNoFront` and its helpers `eflActivePhaseDefs`, `eflPhaseNum`, `eflActivePhaseGroups`, `eflPhaseCopy` (section 5.7). |
| `esformlab/gait-engine.js` | 911 | Maths and drawing: `isSideView`, `drawPose`, `calcAngle`, `eflFacingDir`, `computeMetrics`, `eflBodyTilt`, `eflClipRoll`, `computeFrontBackMetrics`, `normalizeAndRetry`, `isWeakDetection`, `addFunctionalMetrics`, `REPORT_DATA` (report copy), `detectIssues` (the six rules; five without a front clip). |
| `esformlab/report-render.js` | 544 | On-screen report: issue cards and breakdowns, the teaser banner for unpaid users, the side-view summary table, the front/back table (back columns only without a front clip), and the rule for which checks were measured (`eflIssueMeasured`, shared with Compare and the server). |
| `esformlab/saved-analyses.js` | 1018 | Save and its document builder, the saved-document clean-up (`eflSanitizeSavedDoc`), My Sessions, viewing a saved session, comparing two sessions, comparison PDF request, the local frame snapshots (IndexedDB), `startNewSession`. |
| `esformlab/auth-paywall.js` | 398 | Paywall blur, pass chip, checkout with autosave and resume, the reload on a change of user and the snapshot clean-up at load, sign-in UI toggles, fetch of the live reference ranges, profile gender preselect (never the real admin's own). |
| `esformlab/access-codes.js` | 433 | Access codes (section 12.5): the `?code=` link, the user's credits, the paywall's code field and free-report offer, `eflReportUnlocked` (the pass or a spent credit, by the same fingerprint the server checks). Loaded before `auth-paywall.js`. |
| `esformlab/event-report.js` | 293 | Admin only: the event card in the save section and the runner's email dialog (section 12.4). Loaded after `gait-engine.js`. |
| `esformlab/esformlab.css` | 1326 | Page styles. Colours and shared components come from `shared/site.css`. |
| `esformlab/v2/` | | The v2 detection: `gait-events.js` (phase picking from tracked poses), `pose-v2.js` (runner tracking and stateless posing), `scan-v2.js` (replaces `autoScanAll`, proxies the detector, relabels poses, hands hints to the metrics), `build-page.js` (keeps the v2 script tags in `index.html` current and checks the page still fits v2), each with a node suite. See `esformlab/v2/README.md`. |
| `esformlab/*.test.js` | | Node suites, part of `npm test`, every measurement made up: `detect-issues` (the rules and the on-screen report, with and without a front clip), `gait-metrics` (metric code, range lookups, side-view test, parity with reference-data), `frame-store` (coverage and frame rate, with a fake video; the codec probe on made-up MP4 / MOV bytes; a refused clip's media error), `saved-analyses` (hostile saved documents, Compare, autosave, snapshots, the reload on a change of user), `page-flows` (helpers extracted from `index.html` by name, run on the real data and engine files), `access-codes` (the paywall's code states end to end against the real `functions/access-codes.js` over the in-memory Firestore, the fingerprint parity, the admin page's helpers). They run the page scripts in a node `vm` with a fake document. |

Outside the folder:

| File | What esFormLab uses it for |
|---|---|
| `shared/site.js`, `shared/site.css` | `window.esLabs`: nav, sign-in gate, auth and pass state, checkout, dialogs, toast, `ADMIN_UID`, act-as. |
| `functions/index.js` | Callable Cloud Functions `generateFormReport` and `generateComparisonReport`, and `verifyActivePass`. |
| `functions/report-renderer.js`, `functions/comparison-renderer.js` | Server-side PDF rendering (jsPDF). |
| `functions/esformlab-report-data.js` | The server's copies of the page's tables and rules, with no dependencies: `DEFAULTS`, `METRIC_BIO`, `PHASE_DEFS`, `METRIC_ROWS`, `PHASE_METRICS`, `MIN_N`, `REPORT_DATA`, the range helpers (`makeHelpers`), the measured rule, the side tag, the saved-document clean-up and the Compare verdicts. `functions/esformlab-report-data.test.js` loads the page's files in a node `vm` and checks that the copies agree, with plain node (it also renders both PDFs when jsPDF is installed). Phase keys and metric keys are shared vocabulary between page and server. |
| `reference-data/index.html` | Admin page that builds the live reference ranges (`computed_ranges`) and reads the admin frame labels. It contains its own copies of `findPhases` (line 1678) and `refineLegPlateau` (line 1939), and of `computeMetrics` (with a `facingDir` that has the eye/ear rule but no hints) and `isSideView`, which `esformlab/gait-metrics.test.js` checks against esFormLab's. |
| `firestore.rules.txt` | Rules for `users/{uid}/analyses`, `computed_ranges`, `phase_labels`, `notifications`. |
| `images/gait-helpers/` | The 16 example photos used in the inspector's "correct vs wrong frame" helper. |

### Load order (`index.html:664-684`, `:3805-3811`)

All scripts are classic blocking tags at the end of `<body>`:

1. Firebase compat 10.7.1: app, firestore, auth, functions.
2. `/shared/site.js`.
3. TensorFlow.js 4.10.0 (`tf.min.js`) and pose-detection 2.1.3, both from jsDelivr.
   No separate WASM or WebGPU backend script is loaded.
   Every CDN tag (here and in 1) carries `integrity="sha384-..."` and
   `crossorigin="anonymous"`, so the browser refuses a file whose bytes changed; both
   CDNs send `Access-Control-Allow-Origin: *`. Every other page that loads these URLs
   carries the same hashes, because Firebase keeps the session for the whole site. A
   version change needs the new file's hash
   (`curl -sSfL <url> | openssl dgst -sha384 -binary | openssl base64 -A`) on every page
   that loads it; `shared/cdn-sri.test.js` scans every page's static `<script src>` tags
   and fails on a tag without one, or on two hashes for one URL. It does not see code
   loaded at runtime: shared/run-dynamics-data.js (not loaded here) adds jszip in
   `loadFitLibs` and imports fit-file-parser's `+esm` URL, both with no hash. The model
   weights (tfhub.dev) have no hash check either.
4. `frame-store.js`, `report-render.js`, `saved-analyses.js`, `auth-paywall.js`,
   `gait-data.js`, `gait-engine.js`, each with `?v=20261121` (and `esformlab.css` in
   the head), so browsers fetch this round's copies instead of cached older ones. The
   date is bumped whenever these files change.
5. The inline script, which ends with the feedback form's key listener.
6. The v2 block, between marker comments: `v2/gait-events.js`, `v2/pose-v2.js`,
   `v2/scan-v2.js`, each with a `?v=` content hash that `esformlab/v2/build-page.js`
   keeps current. `scan-v2.js` replaces `autoScanAll`, `analyzeCard`, `epReanalyze`,
   `analyzePoseAtT`, `normalizeAndRetry` and `initModel` (all or none), so it must load
   after the inline script that declares them.
7. `<script>eflPageReady();</script>`, a tag of its own after the v2 block: it reads the
   live ranges and acknowledges a session checkout return, and loads no model. The pose
   models start on first need, through `eflEnsureModel` (the first clip picked, and at
   the latest a scan), so the call to `initModel` goes through scan-v2's wrapper (which
   installs the detector proxy once Thunder is loaded). `esformlab/v2/scan-v2.test.js`
   fails if this order changes, and `build-page.js --check` (in `npm test`) fails if
   the tags are stale.

`build-page.js --check` also hashes the body of v1's `autoScanAll` in `index.html`
(`AUTO_SCAN_ALL_SHA`, `946b9452cb821d79` since the v1 wrong-view warning moved to the
majority rule): `scan-v2.js` holds a copy of that body, so any change to it fails the
check until the copy is brought up to date and the new hash is set. It also checks
that every page global the v2 scripts use (now including `eflClipRoll`) is still
declared.

The model weights are fetched at runtime by the pose library. There is no analytics
script and no Stripe.js; checkout is a full-page redirect.

`auth-paywall.js` registers its auth and pass listeners as it loads
(`auth-paywall.js:102-121`: the snapshot clean-up once auth has resolved, the auth
listener, the pass listener), before the inline script has declared its state. The
inline script re-seeds `currentUser` and re-runs the profile load to cover that
(`index.html:778-783`).

---

## 3. Terms

| Term | Meaning here |
|---|---|
| Clip, view | One of the uploaded videos: `side`, `back` and the optional `front`. |
| Phase | One of nine named moments in the stride, each tied to one clip (section 6). Phase keys: `l_foot`, `r_foot`, `l_toe`, `r_toe`, `mid`, `mid_front_l`, `mid_front_r`, `mid_back_l`, `mid_back_r`. A session without a front clip has seven: the two `mid_front_*` phases do not exist. |
| No front clip | `eflNoFront === true`: the session has no front clip (section 5.7). |
| Frame store | The object `FrameStore.extract` returns for a clip: its frames as JPEG blobs keyed by presentation time. Held in `videoEls.side/front/back`. Despite the variable's name these are not `<video>` elements. |
| Stored frame | A frame kept in the frame store. Smaller and possibly sparser than the source video: longest side capped at 1280 px (960 on phones), at most 60 frames per second (30 on phones). "One frame" in the UI means one stored frame. |
| Keypoints (`kps`) | MoveNet's 17 body points, each `{x, y, score}`: 0 nose, 1/2 eyes, 3/4 ears, 5/6 shoulders, 7/8 elbows, 9/10 wrists, 11/12 hips, 13/14 knees, 15/16 ankles. Odd index is left, even is right. There are no heel or toe points; the ankle is the lowest point the code sees. `x`, `y` are pixels of whatever canvas was posed. |
| `MIN_CONF` | 0.25. A keypoint scoring below this is treated as missing everywhere (`gait-data.js:219`). |
| Thunder, Lightning | The two MoveNet single-pose models. Thunder is larger and more accurate (256 px input); Lightning is faster (192 px input). |
| Coarse scan | v1 only (`?detector=v1`): the first pass over a clip, a fixed number of evenly spaced samples posed on a small canvas. |
| Dense refinement | v1 only: a second pass around each leg's coarse foot strike and toe-off at 33 ms steps on full stored frames. |
| Track | v2: one person pose-v2 follows through a clip (`frames[].trk`). The runner is the track posed in the most frames; others are another person, the runner's second pass or another shot. A segment is a stretch of one track between scene cuts. |
| Hints | v2: what the scan knows about a clip, handed to the metric code (`EslScanV2.hintsFor`): the runner's facing in a side clip, the camera's tilt in a front or back clip (sections 7.2, 7.4). |
| Detected | `phases[key].detected === true`: the scan (or the user) assigned a frame to the phase. It does not mean the frame is right. |
| Analyzed | The phase has `metrics`: a pose was found on its frame and measurements computed. |
| Card | A phase's tile on the review screen. |
| Inspector | The dialog that opens from a card to check and change the frame (`#expand-overlay`). |
| Commit | Making a frame the phase's frame. Only a successful "Analyze this frame" in the inspector commits. Swap L/R also moves committed frames, between the left and right cards of one clip (4.6). |
| Measured | `issue.measured === true`: the check had at least one usable input. `false` shows as "Not measured" (sections 8, 10.1). |
| Detection quality | Strong, Fair or Weak: a grade of keypoint confidence on a frame. It says nothing about whether the frame is the right moment. |
| Phone | `IS_MOBILE_RUNNER`: the user agent contains `Mobi`, `Android`, `iPhone`, `iPad` or `iPod` (`index.html:733`). Behaviour differences key off this. Layout differences key off viewport width instead, so the two can disagree (section 4.14). |
| Sex | The grading sex chosen on the upload screen: `'male'`, `'female'` or `null`. The UI calls it gender. |

---

## 4. UI flow, screen by screen

There is no router. The page has three screen containers, `#screen-upload`,
`#screen-scanning` and `#screen-phases`, and each transition sets their
`style.display` directly. There is no separate report screen: the report, tables,
save form and paywall are children of `#screen-phases` and appear below the phase
cards. Overlays (inspector, examples, tour, My Sessions, Compare, feedback) are
siblings of `<main>` shown by adding class `open`.

### 4.1 Page load

1. No model loads on page load and nothing covers the page while one does. `initModel`
   starts once, from `eflEnsureModel`, when a signed-in user picks the first clip
   (`acceptPickedFile`), or at the latest when a scan starts (`startAllVideos`, and
   `autoScanAll` in v1 and v2). A scan that reaches its pose pass before the model is
   ready says "Loading the pose model…" and waits for it. A visitor who only signs in,
   opens My Sessions or a paid report downloads no model. Nothing gates the Analyze
   button on the model being loaded.
2. If the model fails to load, `#loader` (hidden until then) becomes an error panel under the nav:
   "Couldn't load the pose model", a "Reload page" button and the error text in a
   details element (`index.html:1135-1145`). The tool is unusable in that state.
3. The sign-in gate (`#esfl-gate`) shows a spinner while auth restores, the sign-in
   card when there is no user, and hides when there is one. Its copy: eyebrow
   "◉ Free to try", headline "Try esFormLab on your run", four bullets (upload and scan
   at no cost with every gait phase scanned; gender-specific reference data; save your
   sessions; "Your videos stay on your device — pose detection runs in your browser.
   Only the PDF report sends the phase frames to our server, which does not keep them"),
   and a footer saying the full report and PDF unlock with a one-time 90-day pass,
   plus "Not medical advice" (`index.html:708-723`). Beside the card (above it on
   screens 820 px wide or less, without its bullets) the gate's aside
   (`opts.aside` in `mountAuthGate`) offers the one-on-one session: "Rather go through
   your form with a coach?", $150 one-time and a teal "Book a session" button. Signed
   out, Book keeps the choice in this page only (`eflBookAt`, nothing in the
   browser's storage), says "First, sign in or create your free account. Checkout for
   your session opens right after." and moves focus to Continue with Google; the next
   sign-in on the page within 30 minutes asks "Continue to book your Running Form
   Analysis Session? Checkout opens next." and, on OK, opens the session checkout, so
   on a shared device nobody else is sent there by the click (`bookSessionFromGate`,
   `eflContinueSessionBooking`, auth-paywall.js). The choice is used once, asked or not.
4. The nav is the shared site nav with four esFormLab extras (`index.html:680-696`): a
   pass chip ("Pass active · Full Access", "Pass active · until <date>" or "Pass
   active"), "My Sessions" (signed in only), "↩ New analysis" (only while a session
   exists), and a file-name span that is permanently hidden by CSS. At 1140 px and
   below, My Sessions and New analysis move into the hamburger menu (pressing either
   closes the menu first, `eflCloseNavMenu`, the same two steps as site.js's
   `setMenu(host, false)`) and the pass chip is not shown at all; the chip is also hidden at 1279 px and below while a session
   exists (`esformlab.css:74-77`).
5. In the background the page fetches the live reference ranges (section 9) and, for
   a signed-in user, the saved sessions list and the profile gender. If the profile
   has `gender` of `male` or `female` and nothing is selected yet, that sex is
   preselected (`loadUserProfile` in `auth-paywall.js`). The real admin's own
   profile never preselects (acting as an athlete, the athlete's does): the admin's
   device analyses other runners, at events too (section 12.4), so the admin picks
   the sex at Step 1 each time. Once auth has resolved, the local frame
   snapshots of every other account are deleted (section 11.2).
6. The page holds one person's analysis, so when the effective user changes from a
   signed-in uid to nobody or to another uid (sign-out, another account, act-as
   starting or stopping while the page is open), it clears `currentUser`, deletes the
   local frame snapshots (waiting at most 1.5 s) and reloads
   (`eflEffectiveUserChanged`, `eflLeaveForOtherUser`, `auth-paywall.js:74-91`). The
   first sign-in from the initial null and a repeat of the same uid do nothing.

A footer with "Contact Endurance Science Labs" and "Report a bug" buttons and
Privacy and Terms links is present on every screen (`index.html:632-636`).

### 4.2 Upload screen (`#screen-upload`, `index.html:29-193`)

What the user sees, top to bottom:

0. Above the upload card, its own card (`.fs-card`) sells the one-on-one Running Form
   Analysis Session: "1-on-1 with a coach · Video or in person", what the session
   covers, $150 one-time, and a teal "Book a session" button
   (`startFormSessionCheckout`, section 4.9). After checkout we email within one
   business day to pick a time.
1. "Analyze your running form" and "Upload a side and a back clip, plus a front clip if
   you can film one. The scan runs in your browser, and your videos stay on your
   device."
2. On viewports 700 px wide or less, a notice: "Works on your phone — desktop is a
   little more precise": the scan runs on the phone and the videos stay on it; each
   clip plays through once while its frames load, then the pose scan runs; phones keep
   smaller frames and at most 30 a second (a 60 fps clip keeps every other frame); and
   back-to-back scans can run slower on a warm phone.
3. Step 1, "Select athlete gender for grading ranges": Male, Female, or "Skip — use
   general defaults". Optional; nothing checks it before a scan. A "Why pick your
   gender?" paragraph explains that angles are graded against runners of the same
   gender. A status line reports "✓ Live <sex> ranges loaded" or that defaults are in
   use.
4. Step 2, "Upload videos (side and back required, front optional)":
   - a must-read box: keep each clip to 8 seconds or less; the camera must be at the
     correct angle for the entire clip;
   - three drop zones in the order Side view, Back view, Front view (the optional one
     last: on the right on desktop, at the bottom on a phone), each with filming
     guidance (side and back include a treadmill line). A zone accepts a click, Enter
     or Space, or a dropped file. Side and back are marked REQUIRED. The front zone
     reads "Optional — skip it on a treadmill", carries an OPTIONAL pill, and says it
     adds the arms-crossing check and becomes the main view for hip drop and knee
     alignment;
   - once a front clip is chosen, a "Remove front clip" button under the front zone
     (`removeFrontClip`): it clears the file and any decoded front frames, resets the
     zone, hides itself and puts focus back on the zone. It sits beside the zone in the
     markup, not inside it, because the zone is itself a button;
   - the Analyze button, disabled until the side and back zones hold a file. Its label
     follows the files (`checkAllUploaded`): "Analyze all three →" whenever a front clip
     is chosen, "Analyze side + back →" when side and back are chosen without one, and
     "Analyze videos →" otherwise. Under it: "Side and back required · front optional ·
     MP4 / MOV / WebM · your videos stay on your device";
   - seven recording tips (the treadmill ones say to skip the front clip there, which
     leaves out the arms-crossing check; the clip-length one says each clip plays
     through once and the scan then poses every frame, so longer clips take longer to
     scan) and a privacy note: "Your videos stay on your device: the scan runs in your
     browser. Saving a session stores its results (measurements and findings, no video)
     under your account. The PDF report sends the phase frames to our server to build
     it; our server does not keep them. If you go to checkout during an analysis, this
     browser keeps that session’s frames for its PDF for up to 30 days; signing out
     removes them." The scanning card's hint says the same ("It all runs on
     your device; your videos are not uploaded").
5. Below the upload card, a banner linking to the metabolic power profile tool
   (`/esmetaboliclab/power-profile/`, `index.html:158-168`).

What happens on a pick (`acceptPickedFile`, `index.html:1156-1164`; `loadFile`,
`:1192-1207`):

- A file is accepted when its MIME type starts with `video/` or its name ends in
  `.mp4`, `.mov`, `.m4v` or `.webm`. Anything else shows "That file isn't a video —
  choose the <view>-view clip (MP4, MOV or WebM)." in that zone.
- An accepted file turns the zone green with a check mark, the file name and "Click to
  replace".
- If another zone already holds a file with the same name and size, a non-blocking
  warning appears: "This looks like the same file as the <other>-view clip — each view
  needs its own video."

That is all the validation at this point. There is no size, duration, codec or
resolution check, and the file is not opened until the scan starts. The 8-second rule
is advice only. Side and back are required and the front clip is optional; there is
no single-view mode. Whether the session has a front clip is settled when Analyze is
pressed, from whether the front zone holds a file (section 5.7).

### 4.3 Scanning screen (`#screen-scanning`, `index.html:176-196`)

Pressing Analyze (`startAllVideos`, `index.html:1388-1408`) sets `eflNoFront` from
whether a front file was chosen, hides the upload screen,
shows the scanning card, adds the "New analysis" nav button, primes the shared
`<video>` element inside the click (needed on iOS), clears the saved flag
(`eflAnalysisChanged`, section 4.7) and any Swap L/R from the last run, and starts
loading then scanning.

The card shows a title ("Scanning stride phases"), a stage line, a static hint, a
16:9 preview box, a progress bar, a step line, a "Cancel scan" button, live warnings,
a list of the session's phases (nine, or seven without a front clip) and a
diagnostics line.

The v2 scan (`autoScanAll` as replaced by `scan-v2.js`) keeps v1's stages, bar
shares, stage lines, cool-downs and finish; the step line and preview follow its own
work:

| Stage | Stage line | Preview | Step line | Bar |
|---|---|---|---|---|
| Load frames | "Loading your videos frame by frame..." | each clip plays through once | "Side video: loading frames (1 of 3)..." | 0 to 30% (10% per clip) |
| Side scan | "Scanning side view for 5 gait phases…" | a frame about once a second while posing, no skeleton; then one picked frame with its skeleton | "Side view: checking frames…", "finding the runner…", "following the runner…", then "Side view: posing frame 37 of 300 at 0.60s" (every stored frame), then "Side view: finding foot-strikes, toe-offs and mid-stance..." | 30 to 75% |
| Phones only | "Brief cool-down between scans…" | | "Pausing briefly between scans…" | 1.5 s pause |
| Front scan | "Scanning front view for L and R mid-stance frames..." | as the side scan | the same stages for the front clip, ending "Front view: finding L and R mid-stance..." | 75 to 87% |
| Phones only | cool-down again | | | 1.5 s pause |
| Back scan | "Scanning back view for L and R mid-stance frames..." | as the side scan | as the front scan | 87 to 100% |
| Finish | "Scan complete" | | "Done — all 3 videos scanned" | 100% |

If Analyze is pressed before Thunder has loaded, the step line reads "Loading the
pose model…" and the scan waits for it. A re-scan of the same clips reuses the
cached poses, so only the picking runs again.

Under `?detector=v1` the side scan poses 150 evenly spaced samples (75 on phones) with
a small skeleton on each ("Side view: scanning frame 37 of 150 at 2.43s"), adds a
"Refinement" stage ("Side view: refining foot-strike + toe-off edges...", the bar
near 75%), and the front and back scans pose 50 samples each (25 on phones; "Front
view: frame 12 of 50").

Without a front clip only the side and back clips are loaded ("(1 of 2)", 15% of the
bar per clip); the front scan and the cool-down after it are skipped; the back scan
fills 75 to 100%; the step line ends "Done — side and back videos scanned"; and the
diagnostics line has no Front entry.

The phase list starts with every row showing "--". After the side scan (and, under
v1, refinement) the five side rows update together: a detected phase turns green
with its time ("3.47s"); an undetected one turns amber and reads "manual". The front
and back rows update after their scans.

Warnings that can appear here, each repeated on the review screen under "Check these
before you review" (v2: `viewWarnings` and `autoScanAll` in `scan-v2.js`):

| Warning | Trigger |
|---|---|
| One per cause, naming the clips (`eflClipLoadWarnings`, wording in `eflClipLoadText`, both in `index.html`), each ending "— scanning continues with whatever loaded.": "<Views> couldn't be read from this device. Choose it again (New analysis)" (`unreadable`); "<Views> is HEVC / H.265, which this browser can't play. Re-export as H.264 .mp4 or open this page in another browser" (`hevc`); "<Views> didn't load this time (tried N times). The clip is fine — this browser plays its format — but the device's video decoder was busy or short on memory. Close other apps and tabs, then start a new analysis" (`busy`); "<Views> couldn't be loaded by this browser (tried N times). If it has loaded before, close other apps and tabs and start a new analysis; otherwise re-export as H.264 .mp4" (`unknown`) | a frame store has no frames after its tries (section 5.1, "Loading a clip"). The cause (`eflClipLoadProblem`): the file could not be read; else an HEVC clip on a browser that plays no HEVC (`eflPlaysHevc`, `canPlayType`); else H.264, or HEVC where HEVC plays: busy; else unknown. No front clip is not a failure; a front clip that was chosen and failed to load is. |
| "The <view> clip is very short (N s) — a few seconds of steady running gives the scan full strides to work with." | fewer than 45 stored frames, or duration under 2 s |
| "Most of the side clip’s poses look front- or back-facing — side-view angles need a dead-on side view." | more than half of the side clip's posed frames on the runner's track (repeated pictures not counted) fail the side-view test (`wrongView`). Under v1, more than half of the coarse samples left after the body-scale filter (`eflMostNotSide`). Never the first poses alone: a side clip often opens with the runner walking in or turning, and on the lab's clips the old first-poses rule misjudged 6 of 40 side clips; the majority misjudges none and still catches 8 of 8 front and 6 of 7 back clips put in the side slot. |
| "Most of the front clip’s poses look like a back view, so left and right may be on the wrong legs — if it was filmed from behind, put it in the Back view box and re-scan; if not, check left and right on the front cards before you review." (the back clip: "look like a front view", "filmed from the front", "the Front view box") | v2: more than half of the front or back clip's frames on the runner's track, with both hips, had their legs relabelled for the slot (gait-events `diag.mirrorShare`; null under 10 such frames). A clip in the other view's box (or a front clip in the back box when there is no front clip) is relabelled on nearly every frame, so every left/right result names the other leg. On the lab's 19 labelled front/back clip views the share was at most 0.19 in their own slot and at least 0.81 in the other. The labels are not changed back: a front clip MoveNet mirrored throughout looks the same from the poses |
| "No runner could be found in the <view> clip — pick its frames by hand, or film with the runner larger in the frame." | v2 posed no frame of that clip |
| "The pose model couldn’t load for the <view> clip — …" / "The <view> clip couldn’t be scanned — pick its frames by hand, or re-scan." | v2 tracking failed for that clip |
| "The <view> clip also shows someone else or another pass, and the R foot strike, R toe-off frames come from that part — check that they show the right runner." | v2: the clip has a track other than the runner's (another person, a second pass, another shot) and some picks landed on it. With no pick on it: "The <view> clip also shows someone else or another pass — check that each <view> frame shows the right runner." |
| "Someone else is moving in the <view> clip — check that each <view> frame shows the right runner." | v2: someone overlapped the runner (pose-v2's ambiguous flag) and no pick is on another track |
| "The side clip shows only one full step the scan could follow — …" (or "no full step"; front/back: "The <view> clip shows only N steps the scan could follow — …") | v2: fewer than two full side contacts, or fewer than three front/back mid-stances |
| "The scan placed the <phases> frames from the steps around them — check them before you review." | v2: a pick that no pose supported was placed from the surrounding steps |
| "The scan could not tell the legs apart in the side clip (the far leg looks hidden), so the R foot strike, R toe-off frames may show the left leg — check them before you review." | v2: at least half the side clip's contacts have a twin on the other leg, and each leg has at least two twinned contacts (section 5, "Hidden far leg"); names the flagged leg's foot-strike and toe-off picks made from twinned contacts |
| "Only part of the <view> (N% of frames) video could be loaded — re-exporting as H.264 .mp4 usually fixes this." | a clip's frame coverage is under 90%. Coverage counts only real holes (section 5.1), so a 50 fps clip on a phone, a variable-frame-rate clip or a clip over the stored-frame cap no longer triggers it. |

None of these stops the scan.

After "Scan complete" there is a fixed 700 ms pause, then the review screen replaces
the scanning card.

Cancel: "Cancel scan" sets a flag that the scan checks between units of work (v2:
also while tracking and posing a clip). The button is disabled and reads
"Cancelling…", and the step line reads "Stopping the scan…", until the scan unwinds;
then the page returns to the upload screen with the chosen files still selected (a
front clip can still be added or removed), a toast "Scan cancelled — your videos are
still selected.", and the decoded frames dropped. A clip that has started loading
finishes loading first; under v1 both leg refinements finish first too. Those are the
longest waits. Pressing Analyze again decodes every clip from scratch.

A scan that stops on an error (`eflScanStopped`) also returns to the upload screen with the
files still selected, under a "The scan stopped" message with "Try again" and "Reload page";
the message goes when a scan starts or on New analysis. If the review screen is already up,
it stays: the card the scan stopped on goes back to "pending", and a scan warning says to
open each pending card and press "Analyze this frame". Both are counted (`scan-failed`,
`docs/analytics.md`).

### 4.4 Review screen (`#screen-phases`, `index.html:197-282`)

Top to bottom:

1. Instruction banner: "Before you finish: review every card below", "Open each card,
   check the frame matches its description and aim for Strong detection — then press
   Complete analysis.", a line announcing the walkthrough (first visit only), a "Show
   me how this works (guided tour)" button, a collapsed "How this works" with four
   steps, and a colour legend (left side, right side, trunk lean, inside / above /
   below the reference band). The steps tell the user to step to a clearer frame with
   the frame buttons and press Analyze, and that analysing the same frame again gives
   the same result; nothing on the page suggests repeating Analyze on one frame.
2. "Check these before you review": the scan warnings, if any.
3. "⟳ Re-scan videos" (desktop only).
4. A collapsed "Scan details · D of 9 auto-detected" line (D of 7 without a front
   clip) with each uploaded clip's source
   size (or "failed" with what is known: the codec's fourcc, the media error code or the
   store's error, and the tries, e.g. "failed · hvc1 · media error 4 · 3 tries";
   `eflClipLoadDetail`), the side clip's duration, "Side poses: found/N" (v2: posed
   stored frames of all stored frames), the auto-detected count and which ranges are
   in use. It opens by default, flagged "check these", when a clip failed or fewer
   than 15 side poses were found; a failed clip also adds a line repeating its load
   warnings (`scan-v2.js:961-972`; v1 `index.html:1755-1775`). D is counted from
   `detected` before any card is analysed. The scanning card's diagnostics line also
   gives each clip's frame rate, the store's `fps`: the source rate from the median
   presented frame step, not the stored rate (section 5.1).
   Under v2, Scan details also shows the device class, the frame caps in force (`FRAME_STORE_OPTS`)
   and, per clip, its length, the frames kept and their stored rate, the capture,
   tracking and posing times, the time per frame, the whole scan's time, the TF.js
   backend (flagged when it is not `webgl`), the models (flagged when tracking fell back
   to Thunder) and two memory figures, with a "Copy numbers" button (`clipNumbers`,
   `numbersHtml`, `numbersText`). These stay on the device: they are not sent or
   saved, and clips are named side, front and back, never by file name.
   `esformlab/v2/README.md`, "Known limits", says how to read them.
5. The phase cards in three groups (`gait-data.js:207-211`). Without a front clip the
   two front cards are not built and the back cards are numbered 6 and 7
   (`eflActivePhaseGroups`, `eflPhaseNum`):

   | Group | Cards |
   |---|---|
   | Stride & propulsion | 1 L foot strike, 2 R foot strike, 3 L toe-off, 4 R toe-off |
   | Posture & trunk | 5 Mid-stance |
   | Hip & lateral mechanics | 6 L mid-stance (front), 7 R mid-stance (front), 8 L mid-stance (back), 9 R mid-stance (back) |

6. The fixed "Complete analysis" bar at the bottom of the viewport (section 4.7).

Each card shows its number, name, one-line description, a Side / Front / Back tag, a
status badge, "Detects: …", then a frame or a placeholder, the frame time, a hint, and
up to three measurements. Without a front clip the back cards' "Detects" line reads
"Hip drop (L), knee valgus (L)" (or R) instead of "Hip drop (L), confirms the front
view" (`eflPhaseCopy`). A card is built in one of three forms
(`eflCardHTML`, used by `buildPhaseGroups` and by `eflRenderCard` after a swap,
`index.html:2256-2300`):

| Condition | Card body | Badge | Hint |
|---|---|---|---|
| The clip did not decode (a front clip that was chosen but failed included) | "Video couldn't be loaded / Re-export as H.264 .mp4 and start a new analysis" | "no video" | "↗ Details" |
| Phase detected | the frame at the picked time | "pending" | "↗ Click to adjust" |
| Phase not detected | "Not auto-detected / Click to manually select a frame" (amber pulsing border) | "manual" | "↗ Select frame" |

The screen appears first; then each detected card is analysed one at a time in card
order (section 5.5), so the user watches badges go "pending", "analyzing", then one
of:

| Badge | Meaning |
|---|---|
| Strong / Fair / Weak | Keypoint confidence on that frame (thresholds in section 7.5). |
| Needs side view | A side-clip frame whose pose does not look side-on (`ph.sideView === false`, section 7.7). No angle measurements; the card shows "⚠ Not a side view — left out of the report", its summary column reads "side view needed", and the rules, saves and PDFs use none of its angles. |
| no pose | The full-size pose pass found nobody on the picked frame. The card turns amber and the hint reads "Pose not found — open to pick another frame". |

An analysed side card can also carry a line "⚠ Possible wrong leg — open to check"
(section 7.7). The measurements on a side card are the first three of its relevant
metrics, each with a ▸ ▴ ▾ symbol for within, above or below the reference range. A
front or back card shows hip drop with the measured stance side, "Arm crossing:
detected" (front cards only, so never without a front clip; when either wrist
crosses by more than 5% of shoulder width),
stance knee valgus when above 3°, or the average confidence if none of those apply
(`renderMiniMetricsFrontBack`, `index.html:2409-2432`).

Clicking a card, or pressing Enter or Space on it, opens the inspector.

### 4.5 Guided tour (`#tour-overlay`, `index.html:2640-2959`)

Starts by itself 600 ms after the cards finish analysing, once per browser, unless a
saved session is on screen (`index.html:1599-1602`). It can be replayed from the
banner button. Ending it any way (finishing, "Skip walkthrough ×", Escape, or
starting another flow) sets `localStorage['esfl-tour-done'] = '1'`.

It darkens the page except a spotlight around one element and shows a bubble with
"Step N of 6", progress dots, Back (hidden on step 1) and Next (reading "Got it ✓"
on step 6). The right and left arrow keys also move forward and back when focus is not
on a control. The dark mask is visual only; the page under it stays clickable
(`esformlab.css:1037-1039`). When the tour ends it closes the inspector if the tour
opened it, and hides the Complete analysis bar again if step 6 forced it into view.

| Step | Title | Spotlight |
|---|---|---|
| 1 | Review every card before you finish | the first phase card |
| 2 | Step to a better frame | the inspector's frame-step buttons (the tour opens the first detected phase, or phase 1 if none is detected) |
| 3 | Compare to correct vs. wrong reference frames | the example photos in the inspector |
| 4 | Analyze the frame on screen | "↻ Analyze this frame" |
| 5 | Jump between phases without closing the card | the "jump to" pills |
| 6 | When every card looks right, complete the analysis | the Complete analysis button (the tour closes the inspector and shows the bar even if fewer than three phases are analysed) |

Step 4 tells users: "Each click measures the frame on screen, and the same frame
always gives the same pose. If detection stays Fair or Weak, use the frame step
buttons or the examples helper to pick a clearer frame nearby, then click Analyze on
that one." Under v2 that holds: a tracked frame's pose comes from the scan's cache
(section 5). The quality-card tips say the same. Under `?detector=v1` a repeat can
still differ, for the reason in section 14.1.

While the tour runs, leaving the inspector on a moved frame does not ask whether to
keep it; the moved position is dropped.

### 4.6 Frame inspector (`#expand-overlay`, `index.html:459-566`)

The inspector is where a user checks a phase's frame and replaces it. On desktop it
is a two-column dialog; at 700 px wide or less, and in any wider window 500 px tall
or less (landscape phones), it is a full-screen single column
(`esformlab.css:403`, `:684`, `:1229`).

Left column:

- the frame canvas, with the pose overlay;
- "Frame adjustment": a quality pill (Strong / Fair / Weak detection), then six step
  buttons around a time readout: `−1s  −5f  −1f  [0.00s]  +1f  +5f  +1s`. There is no
  slider and no keyboard shortcut for stepping; these buttons are the only way to
  move;
- "↻ Analyze this frame", "⇄ Swap L/R" (reads "⇄ Undo L/R swap" while the clip is
  swapped), "✕ Clear overlay";
- "jump to:" one pill per phase of the session (nine, or seven without a front clip,
  numbered as the cards are), the open one highlighted and undetected ones in orange;
- the admin label panel (admin only).

Right column:

- the detection quality card: the level, "Good to use" (Strong) or "Usually fine to
  use" (Fair), and the sentence "This is how clearly the model saw your joints in this
  frame. Separate from whether you picked the right gait moment.", with expandable tips
  under "What does this mean?". A Weak card has no "fine to use" line and adds
  "Measurements from this frame may be unreliable." Clicking the quality pill in the
  left column scrolls to this card;
- a wrong-leg warning when one applies;
- "What to look for": the phase's description, four "Confirm this frame shows" checks
  and a tip, from `PHASE_DEFS[].guide`. Side phases add a warning that the runner must
  be dead-on side. Without a front clip the back phases' description ends "Measures
  left-stance hip drop and knee valgus." (or right) instead of confirming the front
  view (`eflPhaseCopy`);
- "Did this catch the right moment? Compare to these.": one correct example photo and
  the wrong ones, with "See full annotated guide ↗" opening a larger examples overlay;
- the overlay colour key;
- "Angle measurements" (open by default): on a side phase, each relevant metric with a
  one-sentence explanation (`METRIC_BIO`), the measured value and Within / Above /
  Below range, or "⚠ This frame looks front- or back-facing, so its side-view angles
  are left out of the report. Step to a frame where the runner is side-on and click
  ↻ Analyze." when the pose is not side-on; on a front or back phase, hip drop with the
  stance side and which hip is lower, L and R wrist crossing as a percentage of
  shoulder width (front only), stance-knee valgus (FPPA) and the average keypoint
  confidence, with no range grading (`renderExpandMetricsFrontBack`,
  `index.html:3409-3460`). Hip drop is explained as "How far the pelvis tilts from
  level during single-leg stance, whichever hip is lower (shown beside the value), a
  sign of glute medius control.", followed
  by what this frame's value is measured against (`hipDropRef`, section 7.4):
  "Measured against level, with the camera’s tilt taken out." or "On this frame it is
  measured against the trunk, so a sideways lean adds to it." (the trunk is used when
  the clip's tilt is unknown, and also on a frame that leans more than 10° from it). On a back phase the hip
  drop note adds "This back view is used to confirm hip drop findings from the front
  view.", or "With no front clip, hip drop is measured from this back view."; the
  valgus note says which value grades that leg: "The back view offers a second look
  at the same anatomy; detection uses the front-view value." when the leg's front
  frame has a reading, "The front view had no reading for this
  leg, so detection uses this back-view value." when it has none, and "With no front
  clip, detection uses this back-view value." without a front clip.

Opening (`openExpand`, `index.html:2451-2533`) shows the phase's committed frame at
`ph.t` with its stored keypoints; it does nothing for a phase the session doesn't
have (a front phase without a front clip). No pose estimation runs on open. For a phase that
was not detected, the inspector opens at a placeholder time (mid-clip for side
phases; 35% or 65% through the clip for front and back phases) with the notice "We
couldn't find this moment automatically / We've started you mid-clip. Step to the
right moment with the frame buttons, then press ↻ Analyze this frame." For a "no
pose" card the notice is "No pose found on this frame". For a clip that failed to
decode, the frame-step, Analyze and Swap L/R buttons are disabled (the jump pills and
Clear overlay stay active) and the notice gives the clip's load cause in the scan
warning's words, as one sentence ("The back video didn't load this time …";
`eflClipLoadText`). Opening also sets the Swap L/R button to the clip's state
(`eflSyncSwapBtn`).

Stepping (`epStep`, `epStepSeconds`, `epScrub`, `index.html:3224-3263`):

- `±1f` and `±5f` move by stored frames and clamp at the clip ends. `±1s` moves by a
  second and snaps to a stored frame.
- The frame redraws after a 100 ms debounce, without a skeleton.
- Stepping changes only what is displayed. The phase, its card and its measurements
  keep the committed frame.
- Once the displayed frame differs from the analysed one, the measurements and
  quality grey out, the Analyze button glows, and a note reads "Frame changed — press
  ↻ Analyze this frame to use it. Until then the card keeps the X.XX s frame, and the
  angles and quality below are from that frame."

Analyze (`epReanalyze`, which runs `eflReanalyzeOnce`) is how a user picks a phase's
frame (Swap L/R, below, also moves frames between a clip's left and right cards):

1. The displayed frame is drawn at full stored size and posed. Under v2 the detector
   proxy answers with the scan's tracked pose of that frame (scaled to the canvas), or,
   for a frame the tracker did not follow, a cached single-frame search; the weak-pose
   retry is a no-op there. Under `?detector=v1` it is posed with Thunder, and a weak
   result gets one retry on a contrast-stretched copy, used only if it is not weak
   (section 7.6). When the clip is swapped (Swap L/R, below) the pose is relabelled
   before anything reads it (`eflClipPose`).
2. No pose: the measurements panel shows "No pose detected — try a different frame"
   and nothing is committed.
3. A pose, even a weak one: the frame is committed. `ph.t`, `ph.kps`, `ph.metrics`
   and the other fields are overwritten; there is no undo. The metrics get the scan's
   hints for the clip at that frame's time (`eflMetricHints(key, runT)`, sections 7.2
   and 7.4). The card gets the new thumbnail, time, badge and measurements; an
   undetected card is rebuilt into a normal one; the side-view summary column updates
   (side-on side phases only); the Complete analysis bar is re-evaluated. If Complete
   analysis has built the report, the rules re-run and the report is redrawn
   (`eflRefreshIssues`), and the run no longer counts as saved (`eflAnalysisChanged`,
   section 4.7).
4. One run at a time, and a run is labelled with the frame it posed (`runT`), even if
   the user steps on while it runs: the card then keeps that frame, and the inspector
   shows the frame now selected as not yet analysed. A call while a run is going waits
   for it: it gets that run's promise when the run is for the frame on screen, and
   otherwise a fresh run for the frame on screen, queued after it. So the prompt's
   "↻ Analyze this frame" always ends with the frame on screen analysed. If the
   inspector closes or opens another phase before the pose comes back
   (`epInspectorSeq` changes on every open and close), the result is dropped, not
   written into whichever phase is open, and the Analyze button is put back. The phone
   Complete button is disabled while a run is going.

Leaving with a moved, un-analysed frame (close button, backdrop click, Escape, a
jump pill, or the phone Complete analysis button) opens a prompt, "Use this new
frame?", with "↻ Analyze this frame" (commits if a pose is found, then leaves) and
"Keep the previous frame".

Swap L/R (`swapLegs`, `index.html:1102-1130`) means "left and right are the wrong way
round in this clip". The page keeps one flag per clip (`eflClipSwapped`, `{side, front,
back}`), and pressing the button toggles the flag of the clip the open phase belongs
to:

1. Each left/right pair of that clip's phases trades frames (`eflSwapClipFrames`):
   `l_foot`/`r_foot`, `l_toe`/`r_toe`, `mid_front_l`/`mid_front_r`,
   `mid_back_l`/`mid_back_r`. The fields traded are `t`, `detected`, `kps`, `noPose`,
   `analyzedT`, `metrics`, `frontBackMetrics`, `sideView` and `legSwapWarning`, and
   both poses get all eight left/right keypoint pairs exchanged (eyes, ears,
   shoulders, elbows, wrists, hips, knees, ankles). So a foot strike of the leg
   MoveNet called left, which is really the right leg, moves to the R card, and its
   lead and trail angles come from the leg doing it (the old relabel-only Swap left
   the frame on the L card and put the swing leg in lead). Mid-stance has no twin: its
   pose is only relabelled.
2. Each changed phase is measured again from its stored pose with the clip's hints
   (`eflMeasurePhase`; no pose estimation), its card is redrawn (`eflRenderCard`), the
   side summary is rebuilt, the report is refreshed if built (`eflRefreshIssues`),
   the saved flag is cleared and the Complete bar re-evaluated.
3. The inspector follows the frame on screen to the card it now belongs to, and a
   toast says so: "Left and right swapped on every frame of the side clip. This frame
   is now R foot strike, and the left and right cards traded frames." ("Swap undone
   on every frame of the … clip" when it is pressed again).
4. Every later pose from that clip is relabelled the same way (`eflClipPose`): card
   analysis, inspector Analyze and the admin label tools. A re-Analyze therefore keeps
   the swap.

The button's label shows the clip's state ("⇄ Undo L/R swap" while it is swapped;
a plain button, no `aria-pressed`, because its label changes). Its tooltip: "Left and
right on the wrong legs on every card of this clip? Swap them on every frame of it;
the left and right cards trade frames." It is ignored while Analyze runs, does nothing
on a phase with no pose, and while the scan is still analyzing the cards
(`scanInProgress`) it only shows the toast "The cards are still being analyzed. Try
again when they are done." A new scan, Re-scan, New
analysis and a cancelled scan clear every flag (`eflResetClipSwap`). The PDF draws the
stored, already relabelled poses.

Clear overlay redraws the frame without the skeleton and changes nothing else.

The examples overlay (`openExamples`, `index.html:2596-2630`) shows, per phase type,
the tool's own definition of the target frame:

| Phases | Instruction shown |
|---|---|
| Foot strike | "Scrub to the **first** frame where the foot fully contacts the ground. A thick-soled shoe can look grounded a frame or two before it really is, so if you go back one frame, that foot should not yet be fully on the ground. Don't pick a frame where the foot has already rolled onto mid-foot or where the runner is fully loaded into stance." |
| Toe-off | "Scrub to the **last** frame where the trail foot is still touching the ground. The correct frame shows the forefoot in contact with the ground; the very next frame should show that foot fully in the air." |
| Mid-stance (side) | "Pick the frame where the supporting foot is **directly under your center of mass** — not in front of the body (still loading) and not behind it (starting to push off)." |
| Mid-stance (front) | "Pick a frame where the foot is firmly **planted directly underneath the body**. Avoid frames where the foot has just touched down, or where the runner is rolling onto the toes about to leave the ground." |
| Mid-stance (back) | The same, ending "...or where the runner is starting to toe off the ground." |

Side phases also get "Step 1 — Make sure the runner is dead-on side" with two
wrong-camera-angle photos among the wrong examples. Front and back phases have one
wrong-camera-angle photo among theirs.

Escape closes the topmost thing: the examples overlay if it is open, else the "Use
this new frame?" prompt, else the inspector. While the tour is running the tour
handles Escape instead. Tab is trapped inside the dialog (inside the prompt while it
is open), except while the tour runs. Focus returns to the card on close.

### 4.7 Complete analysis

The fixed bar at the bottom (`#complete-analysis-bar`) appears as soon as three of
the session's phases are analysed (`checkAllAnalyzed`, `index.html:1146-1170`). Its
text, with T the session's phase count (9, or 7 without a front clip):

- "All T phases analyzed — ready to build your report", or "D of T phases analyzed —
  N still need a frame";
- "S of T have strong detection · press Complete analysis to build your report".

Its title in the markup, before `checkAllAnalyzed` first fills it, is "Review your
frames".

Nothing requires every phase or any quality level. A side phase showing "Needs
side view" and a phase with a weak pose both count as analysed for the bar, although
the rules and the report leave the first out (sections 8, 10.1). The bar is hidden by
CSS while the inspector is open.

On phones (up to 700 px wide, or landscape up to 500 px tall) the inspector carries
its own copy, so finishing doesn't mean closing it first: a footer pinned to the
bottom of the panel (`#ep-complete`) with "D of T phases analyzed" (or "All T phases
analyzed") and the same "◉ Complete analysis →" button. `eflSyncInspectorComplete`
shows it whenever the bar is showing, except when only the tour forced the bar on; it
runs from `checkAllAnalyzed` and `openExpand`. The button goes through the same leave
check as closing (`eflRequestLeaveExpand(completeAnalysis)`), so a moved, un-analysed
frame gets the "Use this new frame?" prompt first, and is disabled while Analyze runs.
In landscape it is slimmer and the frame is capped (never below 96 px) so the frame
and the frame-step buttons still fit together. The panel ends above the act-as banner
(`--esl-bottom-inset`). Wider screens never show it. Once three phases are analysed
for real, the walkthrough's "forced" flag on the bar is cleared, so ending the tour
does not hide it.

"◉ Complete analysis →" (`completeAnalysis`, `index.html:1192-1234`) ends the tour if
it is running, closes the inspector, runs the issue rules (six, or five without a
front clip), clears the saved flag, renders the report, moves focus to the report
heading (not back to the phase card), shows the save form, the
report, the measurement tables, the coaching call-to-action and the footnotes below
the cards, applies the paywall, scrolls to the report, and hides the bar. The cards
stay on the page above; the user can scroll up and change a frame.

After that, every change to a phase rebuilds the findings at once: card analysis,
inspector Analyze, Swap L/R, a frame set by the admin label tools, and a change of
grading sex (including the profile's gender arriving after sign-in) all call
`eflRefreshIssues()` (`index.html:1175-1180`), which re-runs `detectIssues()` and
`renderReport()` whenever `lastIssues` is not null and no saved session is on screen.
So the report, Save, the pre-checkout autosave and the PDF never pair new
measurements with old findings. Swap L/R also re-evaluates the Complete bar.

The saved flag: `saveAnalysis` sets `window.__eflSavedThisRun` to the new document's
id; `eflAnalysisChanged()` (`index.html:1186-1190`) sets it back to `false` and clears
the "Saved successfully!" status. It runs on every change to the analysis: card and
inspector Analyze, Swap L/R, the start of a scan or Re-scan, Complete analysis, a
label-tool frame and a sex change under a live analysis. Opening a saved session
asks before replacing live work unless the flag is set (4.10), and the pre-checkout
autosave reuses the saved document only while it is set (4.9). Pressing Complete
again after a save therefore makes opening another session ask first.

### 4.8 The report on screen

In page order:

1. Save form (section 4.10). It sits above the report so an unpaid user can still
   reach it.
2. "Your running form report".
3. Teaser banner and paywall card (unpaid users only, section 4.9).
4. "⬇ Download full report as PDF". A second PDF button, "Or download the PDF for the
   full deep dive →", sits in the principles card (item 8).
5. Six issue cards, one per rule, in this order: Overstriding, Hip drop, Arms
   crossing midline, Torso position, Arm angle too open, Knee valgus. Each has a chip:
   Notable, Mild, ✓ Clear, or Not measured (the rule had no usable input, section
   10.1). Detected issues can carry a tag "Left side only", "Right side only" or "Both
   sides" ("arm" / "arms" for arms crossing) and a link to their breakdown. "only" is
   used only when the other side was measured; otherwise the tag reads, for example,
   "Left arm · right not measured" (`eflSideTagText`). Without a front clip there
   are five: the arms-crossing card is left out, not shown as Not measured. A front
   clip that was chosen but failed to decode keeps the card, as Not measured.
6. "Detailed breakdowns": one collapsible block per detected issue with What this
   means, Why it matters, Why this might be happening, Form cues, and a confidence
   note. The copy is `REPORT_DATA` in `gait-engine.js:325-491`.
7. A panel above the cards when nothing was detected: "No major gait-pattern flags
   detected" (its sentence leaves out "excessive arm crossover" without a front clip),
   or "N of 6 checks couldn't be run" ("N of 5" without a front clip) when some rules
   had no input.
8. "Four universal principles": a static card with an expandable deep dive.
9. "Side view measurements": a table with one column per side phase and one row per
   metric, each cell showing the value, a range symbol and Within / Above / Below
   range, or "side view needed" (warn style) for a phase whose frame is not a side
   view, or "not measured" (tooltip "Not measured in this frame: the joint was not
   clearly visible") for an angle an analyzed side frame could not give; "not
   analyzed" is only for a phase with no readings yet. Column headers open that phase in the inspector (plain text in a saved
   session); an undetected phase's header carries ⚠. The subtitle says angles are
   compared to elite reference ranges, or to a default range where there is not
   enough elite data yet.
10. "Front/back view measurements", inside the same section as item 9 and shown only
    when at least one front or back phase has measurements: stance side, hip drop,
    stance-knee FPPA and left/right wrist crossing for the four front and back phases
    (`renderFrontBackTable`, `report-render.js:319-351`). Its note says hip drop blends
    the two views and knee valgus uses the front view, or the back view for a leg the
    front view could not measure. Without a front clip it is titled "Back view
    measurements", has only the two back columns (numbered 6 and 7) and no
    wrist-crossing rows, and its note says hip drop and knee valgus use the back view.
11. Coaching call-to-action (swapped for "You have a coach" copy when the user has an
    active or trialing Standard or Full Access coaching subscription,
    `auth-paywall.js:111-126`). Beside "See coaching plans" it offers a single
    session: "Book one session · $150".
12. Two footnotes that are never blurred: "Not medical advice", and "A value looks
    wildly out of range?", which says this almost always means the wrong gait phase
    was selected or the camera was off-axis and tells the user to re-analyze that card.

Browser print gives a compact light version of the report; blurred sections are
removed from print.

### 4.9 Paywall and checkout (`auth-paywall.js:185-302`)

`applyPaywallState()` runs when a report is shown and on every pass-state change.

Unlocked: nothing is blurred; no banner; no paywall card.

Locked:

- the report body, the measurements section (both tables) and the coaching
  call-to-action get the blur;
- the report's intro line becomes "Unlock your full report to see what each finding
  means, why it might matter, and the form cues to work on.";
- a teaser banner shows how many issues were found without naming them ("N issues
  detected in your form"), or "Clean run — but there's more behind that result", or,
  when nothing was found but something could not run, "Your scan is incomplete — N of
  9 phases have no usable frame" ("of 7" without a front clip) or, with every phase
  usable but a check unmeasured, "Your scan is incomplete — N of 6 checks couldn't be
  run" ("of 5"), with a link back to the cards (`renderAnomalyBanner`,
  `report-render.js:197-262`). It counts findings and unmeasured checks with the
  report grid's own rule (`eflReportChecks`, `eflIssueFound`, `eflUnmeasuredChecks`),
  so it never says "Clean run" while the grid shows "Not measured". The words "Some
  checks couldn't run, so 'no issues' isn't a clean result yet" appear only when a
  check really was not measured; when a phase has no usable frame but every check
  still ran from the other frames, the sub-line says "Every check still ran from the
  other frames." ("…, but some on one side only." when a check ran on one side). The
  banner's glow pulses three times (about 7 s) and stops, and pauses while the
  inspector, Compare or My Sessions is open;
- the paywall card shows "Unlock your full report", $90, "90-DAY PASS · UNLIMITED
  ANALYSES" and an "Unlock pass" button. Below it, after an "or" rule, the one-on-one
  Running Form Analysis Session ($150, video call or in person in Broomfield, CO; "The
  session doesn't include the 90-day pass.") with a "Book a session · $150" button.

"Unlock pass" (`startPassCheckout`):

1. While the admin is acting as an athlete the purchase is refused first, with the
   shared act-as toast (`esLabs.requireNotActing`), before anything is written: no
   autosave, no frames, no resume id, no checkout. Purchases always go to the real
   account.
2. The button pressed (the report's, or Compare's) reads "Saving and opening
   checkout...". `autosaveAnalysisForResume` picks the session to reopen after
   checkout, stored in `localStorage['esformlab_resume_id']`:
   - a saved session on screen: that session, nothing written;
   - a live analysis saved during this run and unchanged since
     (`window.__eflSavedThisRun` holds its id, section 4.7): that document, reused;
   - otherwise a new document (`autosave: true`) built by the same builder as Save
     (`eflBuildAnalysisDoc`), named with the name and date typed on the save form, else
     "Session <YYYY-MM-DD>" with the local date; it then counts as saved for this run.
   Nothing is saved, and no id stored, when no phase has measurements or the write
   fails; checkout goes ahead anyway. The autosave exists because checkout is a
   full-page redirect that discards the videos and all in-memory state.
3. After the write or the reuse of a live analysis (not for a saved session on
   screen), the phase frames (`capturePhaseImages`, with their overlays) are kept in
   this browser only, keyed by the document's id
   (`eflStoreFrameSnapshot`, section 11.2), so the PDF after checkout still has them.
   The capture may take up to 12 s and the local write up to 3 s more; a failure only
   means no snapshot.
4. Redirects to Stripe with success URL `/esformlab/?paid=1` and cancel URL the
   current page. If starting checkout fails, an alert "Could not start checkout: …"
   shows (not for a refusal the shared module has already shown) and the button
   resets.
5. On return to `?paid=1`, a toast reads "Pass unlocked — finishing setup…" until the
   pass state arrives, then "Pass unlocked — your full report is ready." and `paid` is
   removed from the URL.
6. On any page load where the stored id is present, whether or not payment went
   through (a cancelled checkout returns to a fresh page too), the session with that
   id opens in saved view once the sessions list has loaded, and the localStorage key
   is removed (`maybeResumeAfterCheckout`, `auth-paywall.js:290-302`). The live cards
   and videos are gone at that point; the kept frames are offered to its PDF (4.11).

**One-on-one session** (`startFormSessionCheckout`; the upload-screen strip, the paywall
card's second option and the coaching call-to-action). A $150 one-time Running Form
Analysis Session with a coach, over a video call or in person in Broomfield, CO. It
does not unlock the report. The checkout runs steps 1 to 4 above with the button
reading "Opening checkout...", the session's price (`esLabs.startFormSessionCheckout`)
and success URL `/esformlab/?session=paid`; from the upload screen there is nothing to
autosave. On return, once the pose model has loaded (the loader covers toasts),
`esLabs.ackFormSessionReturn` shows "Payment received, thank you. Watch your inbox:
we'll email you within one business day to set up your session." and removes
`session` from the URL. The paid session raises a bell item for the admin and sends
the buyer and the coach an email (`functions/form-session.js`, trigger
`onFormSessionPayment`); scheduling is by email reply.

### 4.10 Save, My Sessions, saved view, Compare (`saved-analyses.js`)

Save form: session name, date (defaults to today), "Save analysis". Both fields are
required. The save writes one document (schema in section 11, including `noFront`),
marks the run saved with the new document's id (`window.__eflSavedThisRun`, 4.7),
shows "Saved successfully!", and re-enables the button after 3 s; each further press
writes another document, so the same analysis can be saved more than once. A note "No pass
yet? Save it anyway." shows for unpaid users. Under the form, "Start a new analysis"
does the same as the nav's New analysis (section 4.12).

My Sessions (nav button) lists saved sessions newest first by save time: name, date,
sex, "N issues detected" (or "No issues detected"), View and Delete (Delete asks
"Delete this analysis? This cannot be undone."), and a checkbox for comparing. The
compare bar appears only when there are two or more sessions; ticking a third box
unticks the earliest-ticked one. Pre-checkout autosaves appear here as ordinary
sessions; nothing filters or removes them, but an analysis already saved and
unchanged is reused rather than saved again (4.9). Delete also deletes the session's
local frame snapshot and, if it was this run's saved document, clears the saved flag.

Every saved document is cleaned when it is listed, opened or compared
(`eflSanitizeSavedDoc`, `saved-analyses.js:44-151`). The rules let a user write
anything into their own documents, and the admin opens them while acting as that
user with the admin's own sign-in in the tab, so only known keys pass: the sex, the
severities, the side-tag noun (`side` / `arm`), the torso cue, the views
(`front` / `back`), the stance side, `hipDropRef` and the quality are whitelisted;
`detected`, `measured`, `sideMeasured.L/R`, `sideView` and `noFront` must be
booleans; every number must be a finite number; a detected issue needs a known
severity, and `measured: false` clears a finding; name, date and details stay text and
are escaped wherever they reach `innerHTML`. The report's sinks whitelist the same
values again (`report-render.js`). `esformlab/saved-analyses.test.js` runs hostile
documents (script tags, attribute breakouts, objects for strings, NaN and strings for
numbers) through the list, the saved view, the tables and Compare.

Viewing a saved session (`viewSavedAnalysis`, `saved-analyses.js:591-697`):

- does nothing while a scan is running, apart from the toast "Wait for the scan to
  finish, or cancel it, before opening a saved session." (the scan writes into
  `phases` and reads `eflNoFront`, both of which opening a session replaces);
- asks first if live work (a report or analysed phases) would be replaced, unless it
  was saved during this run and has not changed since (the saved flag, 4.7);
- shows a sticky "Saved session" banner with the name and date and buttons "All
  sessions" and "New analysis";
- shows the report, the measurement tables, the coaching call-to-action and the
  footnotes, and hides the instruction banner, scan warnings, Re-scan, scan details,
  cards, Complete bar and save form;
- sets `eflNoFront` from the document's `noFront` before anything is built; a
  document saved before the front clip was optional has no `noFront` and opens as a
  three-clip session;
- rebuilds `phases` from the cleaned numbers with no keypoints, for the session's
  phases only (front phases left over from the session shown before are dropped). A
  side phase gets the saved `sideView` (documents saved before it was stored read as
  side views). The cards are hidden and the column headers are plain text, so there
  is no way into the inspector. The live session's decoded frames are not released;
- looks up the session's local frame snapshot and, when this browser kept one, offers
  it to the PDF as `window.eflSavedFrameImages = {docId, images}` (else `null`);
- switches the grading sex to the saved session's sex (the live choice is restored
  when the user leaves through New analysis);
- renders the report from the saved (cleaned) `issues` object; the rules are not
  re-run. Whether each check was measured comes from its stored `measured` flag, or,
  for documents saved before the flag existed, from the saved phases (10.1).

Compare: tick two sessions, press "Compare selected sessions". The overlay puts the
earlier session (by entered date, then save time) as Session A. Two pickers, "Session
A (earlier)" and "Session B (later)", let the user choose any two saved sessions; a
pair picked the wrong way round is swapped with the note "Swapped so Session A is the
earlier one". It shows a six-row "Issue changes" grid (`eflCompareIssueRows`: Notable,
Mild, Clear or Not measured in A and in B, and Improved / Same / Worsened between them,
from the saved `issues`; five rows when either session has `noFront: true`). A check
missing from a session, or not measured in it by the rule in section 10.1, reads "Not
measured" and gets "Not compared" instead of a direction. Torso position flagged in
both sessions but the other way (upright, then lean) reads "↔ Changed", as in the
comparison PDF. Then a collapsed "Angle measurements detail" table of side-view
measurements with the change coloured green when B moved closer to the middle of the
reference range, amber when further, grey when the change is under 0.5; a side phase
saved as not a side view shows no values. The range used is the one for the sex
currently selected on the page, not either session's saved sex (`runCompare`,
`saved-analyses.js:878-962`); for the foot-strike lead-foot offset it is
overstriding's pooled baseline (9.3).

Without a pass the verdicts are the paid part, as in the report: an unlock card
("Unlock your comparison", "See which issues improved or worsened between these two
sessions, and download the comparison PDF. One pass covers as many videos as you want
for 90 days.", "Unlock pass", "$90 · 90-day pass · secure checkout via Stripe") sits
above a blurred stand-in grid that holds no verdicts at all (`eflCompareLockedHtml`).
The angle table stays visible. The PDF button shows "Requires an active 90-day pass"
under it and is server-gated. When the pass arrives, an open Compare redraws
(`applyPaywallState`). Printing with Compare open prints the comparison instead of
the report.

### 4.11 PDF (`downloadReport`, `index.html:3536-3620`)

Requires a completed analysis and a signed-in user. For an unpaid user the buttons
sit inside the blurred block and cannot be clicked; if the call is made anyway the
server returns `permission-denied`.

The PDF buttons read "Generating PDF…" while the request runs. The page captures one
JPEG per detected phase that has keypoints (at most 640 px wide, quality 0.62, the
committed frame with its overlay, drawn with the clip's view so a front or back frame
gets no angle arcs), then calls `generateFormReport` with the save form's session
name (sent as both `athleteName` and `sessionName`, empty if the field is empty) and
date (today if empty), the selected sex, the phases (`eflPhasePayload`: `{metrics}`
for each phase that has `metrics`, or `{frontBackMetrics}` for a phase that has only
those, as a saved front or back phase does, plus `sideView: true|false` on side
phases; a `noPose` phase is left out), the current issues object, the images,
`noFront` (`eflNoFront === true`) and `tzOffsetMin` (`new Date().getTimezoneOffset()`,
so the cover's "Generated" date is the user's local date).
In a saved session the name and date come from the saved document instead. The PDF
comes back base64-encoded and is downloaded. Failures show an alert: a pass message
for `permission-denied`, a sign-in message for `unauthenticated`, otherwise "Could not
generate the PDF…".

With `noFront: true` the server's PDF leaves out arms crossing (its row, and "excessive
arm crossover" in the all-clear sentence), shows only the two back columns of the
measurements table, titled "Back-view measurements" with no wrist-crossing rows, and
draws no front frames.

A side phase sent with `sideView: false` gives the PDF no side angles, as on screen:
not graded, no bell curves, "not side view" in its column header and "Not a side
view: angles not used" under its captured frame (section 10.3).

From a saved session no keypoints were saved, so the frames cannot be drawn again.
The page uses the frames kept in this browser for that session instead
(`eflSavedFrameImage`: only while `window.eflSavedFrameImages.docId` is the session on
screen, and only JPEG data URLs), and in a saved session's view it never draws from
clips still loaded for a live analysis. The frames are kept only by the pre-checkout
autosave (4.9), so the PDF downloaded right after checkout, on the same browser, has
them; a session saved with Save, opened on another device, older than 30 days or
pushed out by five newer snapshots has none. The front/back measurements table is
filled from the saved phases' `frontBackMetrics`, which `frontBackMetricsOf` in
`functions/report-renderer.js` reads when `metrics` is absent.

The comparison PDF (`downloadComparisonPDF`, `saved-analyses.js:968-1015`) sends only
the two session ids (plus the athlete's uid as `ownerUid` when the admin is acting as
them); the server reads both documents itself, and leaves the arms-crossing row out
when either has `noFront: true`.

### 4.12 Re-scan, New analysis

Re-scan (desktop only, `rescan`, `index.html:3623-3666`): confirms if there is work
to lose ("Re-scan the videos? This replaces every frame you picked and your
report."), clears all phases, the report, the saved flag and every Swap L/R, and
runs the scan again on the frames already in memory. Clips are not decoded again, so
a clip that decoded with holes keeps them. Under v2 the cached poses are reused, so
only the picking runs again.

New analysis (`startNewSession`, `saved-analyses.js:402-454`; `resetApp`,
`index.html:3669-3730`):

- during a scan, which for this purpose lasts until the cards have finished analysing
  on the review screen: confirms ("Stop the scan and start over? …"), then reloads the
  page;
- on phones: confirms if there is analysed work, then always reloads the page;
- on desktop: confirms if there is analysed work, then resets in place: frames
  released, files cleared, drop zones reset (the "Remove front clip" button hidden),
  `eflNoFront` back to false, every Swap L/R cleared, the Analyze button disabled with
  its label reset, save form cleared, back to the upload screen. The selected sex is
  kept.
- from a saved session there is no confirmation; leaving restores the sex that was
  selected before the saved session opened.

### 4.13 Feedback (`index.html:3390-3456`)

The two footer buttons open a small modal with a text box ("Contact Endurance Science
Labs" or "Report a bug"). An empty message shows "Please enter a message." Send
writes one document to the `notifications` collection addressed to the admin
(`recipientUid`), with `type` `contact` or `bug_report`, `message` in the form
"[Contact] from <name> (esformlab): <text>" (or "[Bug] …"; the name is the display
name or email), `senderUid`, `read: false` and `createdAt`. Nothing else is attached:
no session, phase or device information. On success it shows "Sent! Thank you." and
closes after 1.5 s; on failure "Failed to send. Try again." The rules accept the write
only when `senderUid` is the caller's own uid (`firestore.rules.txt:210-215`). The
sender is the effective user, so an admin acting as someone sends it under that
user's name and uid, which the rules allow because the caller is the admin.

### 4.14 Phone differences

Behaviour that follows the user-agent test (`IS_MOBILE_RUNNER`):

| Area | Desktop | Phone |
|---|---|---|
| Stored frames | longest side 1280 px, up to 60 fps, up to 900 frames per clip, JPEG quality 0.82 | 960 px, 30 fps, 600 frames, quality 0.8 |
| Frame store limits | up to 300 seek-filled frames, 24 decoded frames cached for scrubbing | 150, 10 (`FRAME_STORE_OPTS`, `index.html:738-740`) |
| Frame capture speed | up to 2x playback | 1x |
| TF.js backend | automatic choice | WebGL forced, automatic if that fails (`index.html:1107-1115`) |
| Scan (v2) | Lightning tracks the runner, Thunder poses every stored frame | the same models and every stored frame (fewer, smaller frames: the row above) |
| Scan (`?detector=v1`) | coarse scans with Thunder: 150 side samples, 50 front and 50 back | Lightning (Thunder if Lightning failed to load): 75 side samples, 25 front and 25 back (back only without a front clip) |
| Pauses | none | 60 ms every 10 model calls (v1: every 10 samples); 1.5 s between views (once, before the back scan, without a front clip) |
| TF.js memory | no scope | one engine scope opened before the scan and closed after the card analysis, releasing the tensors made in between |
| Refinement (v1), cards, inspector | Thunder (v2: the cached tracked poses) | the same |
| Re-scan button | shown | hidden |
| New analysis | resets in place | reloads the page |

Layout that follows viewport width (CSS): nav extras in the hamburger at 1140 px and
below; one drop zone per row at 768 px; the phone notice on the upload screen and the
full-screen single-column inspector at 700 px (and in windows 500 px tall or less);
one card per row, and a sticky Analyze button once the side and back files are chosen,
at 600 px; stacked controls at 480 px.

Because one is a user-agent test and the other a width test, a tablet in landscape
gets the phone frame limits and pacing with the desktop layout and without the
upload-screen notice, and a narrow desktop window gets the notice with desktop
limits.

---

## 5. Processing pipeline, end to end

```
two or three files (uploadedFiles.side / back, and front when one was chosen)
  │  FrameStore.extract, one clip at a time on one <video>
  ▼
a frame store per file (videoEls.side / front / back; front stays null without a front clip)
  │  v2, per clip: EslPoseV2.trackClip finds and follows every person (tracks), poses
  │  every stored frame on a runner-centred square with Thunder (stateless), and caches
  │  the poses; EslGaitEvents.detect picks the phase frames from them
  ▼
side: l_foot, r_foot, l_toe, r_toe, mid; front (front clip only) and back: mid_*_l / mid_*_r
  each a time, detected flag and the scan's (relabelled) pose; plus the clip's hints
  │  review screen built; analyzeCard per detected phase
  │  (the detector proxy answers with the cached pose of that frame)
  ▼
per phase: keypoints, metrics (with the scan's hints), sideView, frontBackMetrics, quality badge
  │  user review in the inspector: Analyze this frame / Swap L/R (whole clip)
  ▼
per phase: user-committed time, keypoints, metrics
  │  Complete analysis: detectIssues() then renderReport();
  │  every later change re-runs both (section 4.7)
  ▼
lastIssues (six findings, five without a front clip)  ──►  on-screen report, save, PDF
```

Under `?detector=v1` the middle is the previous detection: a side coarse scan of 150
samples (75 on phones) on a canvas at most 400 px wide, the body-scale filter and
`findPhases`; `refineLegPlateau('left')`, then `('right')` at 33 ms steps on full
stored frames; then front and back scans of 50 samples each (25 on phones). Sections
5.2, 5.3 and 6 describe it.

Two separate questions are answered at different points. *Which frame* belongs to a
phase is decided by the scan (v2: `esformlab/v2/README.md`; v1: sections 6.2 to 6.6) or
by the user. *What the body is doing* in that frame is measured afterwards by
`analyzeCard` or `epReanalyze`. Under v2 the pose they measure is the scan's own: the
detector proxy (`makeProxy`, `scan-v2.js:434-457`) answers their `estimatePoses` call
with the tracked pose of the frame the canvas shows (`EslPoseV2.poseAt`), and poses
afresh only a frame the tracker did not follow (a single-frame search). Under v1 the
measurement comes from a fresh Thunder pose of that one frame, and the scan's own
poses are not used for measurements.

v2 detection in brief (the README has the detail and the lab numbers):

- **Tracks and segments.** pose-v2 follows each person it finds as a track
  (`frames[].trk`), and scan-v2 hands the tracks and scene cuts to gait-events. A
  clip is split into segments (one track, no scene cut), and each is analysed on its
  own: facing direction, leg-continuity repair, contact extrema, stride period,
  scale smoothing, front/back detrending, mid-stance maxima, left/right alternation.
- **The runner** is the track posed in the most frames (`diag.tracks.main`), not
  pose-v2's track 0, which is the best-ranked by confidence, size and length and can
  be a large passer-by near the camera. Strides and mid-stances on other tracks still
  compete at half their quality (`C.OTHER_TRACK`), and the body-size term is measured
  against each track's own frames, so a bigger person no longer wins on size while
  the runner's second pass can still supply a phase the main pass lacks. A pick on
  another track gets the "also shows someone else or another pass" warning (4.3).
- **Facing per segment.** Each segment's facing comes from its own vote; a segment
  whose vote is under 3 (`C.FACING_SURE`) takes the clip's. So an out-and-back clip's
  second pass is not read backwards. `diag.dir` is the runner's track's facing and
  `diag.facingAt` the facing per frame. A runner who turns inside one continuous
  track is not handled.
- **Leg identity** on side views is MoveNet's majority labels with continuity repair
  (`diag.legSwap`); the facing only says which way is forward. A clip MoveNet labels
  the wrong way round throughout stays that way, which is what Swap L/R is for (4.6).
- **Upper-body relabel on front and back views.** The legs are put in anatomical
  order from the hips and, separately, the eyes, ears, shoulders, elbows and wrists
  from the shoulders (`diag.armSwap`, per frame); when the shoulders cannot tell (one
  under a 0.2 score, or the two within 0.1 trunk lengths) the upper body follows the
  legs. Without this, a frame where MoveNet mirrors the whole body would come out with
  the hips corrected and the arms still mirrored, and read as both arms crossing the
  midline. scan-v2 applies both relabels to every pose it hands the page (picks,
  cards, inspector). Side views keep MoveNet's arm labels.
- **Hidden far leg.** A contact has a twin when the other leg has a contact in the
  same segment less than 0.15 stride (at most 0.1 s) away; real legs alternate half
  a stride apart. When at least half the clip's contacts have a twin
  (`C.COINCIDE_SHARE`), MoveNet has likely put both legs' labels on the near leg: the
  foot-strike and toe-off picks made from twinned contacts, on one leg only (the
  weaker by summed pick confidence when both legs have such picks), get their
  confidence multiplied by 0.25 and are named in the scan warning
  (`twinPicks`, `diag.legsCoincide = {leg, keys}`; `diag.coincide` is the share). The
  flag also needs at least two twinned contacts on each leg (`C.COINCIDE_MIN`,
  `hiddenLeg`; `diag.twinned = {left, right}`), so one brief label swap on a short
  clip is not reported as a hidden leg. On
  the lab's 45 side clip views no labelled clip is flagged. Below that share the
  twins are lone label swaps: no warning, and twinned contacts count half as
  candidates so each leg's pick takes a clean stride when it has one.
- **Hints.** `EslScanV2.hintsFor(videoKey, t)` gives the page's metric code
  `{facing: 1 | -1 | null, roll: degrees | null}` for the clip in that slot: `facing`
  for side clips (with `t`, that of the track or pass shown at `t`; +1 = moving toward
  image +x), `roll` for front and back clips (the page's `eflClipRoll` over the
  runner's posed frames, section 7.4). A clip's hints are stored as soon as it is
  scanned, so the cards analysed at the end of the scan get them. It returns `{}`
  under `?detector=v1`, when v2 is not active, for a slot v2 has not scanned, and once
  the clip is replaced by a new upload. The page asks through `eflMetricHints(key, t)`
  (`index.html:809-812`), which returns `{}` when scan-v2 is missing or throws, and
  passes the result to every `computeMetrics` and `computeFrontBackMetrics` call (card
  analysis, inspector Analyze, the label tools, re-measuring after Swap L/R).

### 5.1 Frame cache (`frame-store.js`)

Every frame the tool shows or poses is read from a frame store; no code seeks a live
`<video>` to get a frame. Each clip is played through once, muted, on the single
`<video id="capture-video">`, and every presented frame is captured with
`requestVideoFrameCallback` into a size-capped JPEG keyed by its exact presentation
time. Frames that playback missed are filled by seeking. The decoder is then
released, so only one decoder is ever live.

Options the page passes (`FRAME_STORE_OPTS`, `index.html:738-740`):

| Option | Desktop | Phone | Effect |
|---|---|---|---|
| `maxDim` | 1280 | 960 | Longest side of stored frames in px; never upscales. This is the pixel space of every full-size pose. |
| `maxFps` | 60 | 30 | Highest stored frame rate. |
| `maxFrames` | 900 | 600 | Cap per clip; longer clips are stored at a lower rate. |
| `quality` | 0.82 | 0.8 | JPEG quality. |
| `maxRate` | 2 | 1 | Fastest playback rate tried while capturing. |
| `maxSeeks` | 300 | 150 | Cap on seek-filled frames. |
| `cacheMax` | 24 | 10 | Decoded frames kept in memory at once. |

The minimum gap between stored frames is `max(1/maxFps, duration/maxFrames)`
(`frame-store.js:264`, `:492`), and a frame is kept when it is at least 0.9 of that gap
after the last kept one (`:345`). The resulting ceiling on the stored rate:

| Clip length | Desktop | Phone |
|---|---|---|
| up to 15 s | 60 fps | 30 fps |
| 20 s | 45 fps | 30 fps |
| 30 s | 30 fps | 20 fps |
| 60 s | 15 fps | 10 fps |

These are ceilings, not the rates stored. Only whole source frames are kept, so the
playback capture keeps the source rate divided by a whole number: a 60 fps clip of
20 s on desktop keeps every second frame (30 fps, not 45), and a 30 fps clip of 30 s
on a phone keeps every second frame (15 fps, not 20). A 60 fps clip on a phone keeps
every second frame up to 20 s, and fewer beyond. Because of the 0.9, a clip just over
the cap can keep every frame (a 60 fps clip of 16 s on desktop stores 960, not 900).
At the advised 8 seconds the `maxFrames` cap binds on neither; only `maxFps` limits
the rate.

The hole filler (step 4 below) usually leaves the skipped frames alone, because
those gaps are under 1.6 periods. Not always: when the minimum gap is between about
1.11 and 1.25 source frame steps, the keep rule leaves every gap two steps wide,
which is over 1.6 of the minimum gap, so step 4 seeks the skipped frames back, up to
`maxSeeks` and spread evenly. That is a 60 fps clip of about 16.7 to 18.7 s or a
30 fps clip of 33 to 37.5 s on desktop, and a 30 fps clip of about 22 to 25 s on a
phone. Such a clip ends up with an uneven mix of one- and two-step gaps (with the
fake video of `frame-store.test.js`: a 17.5 s 60 fps desktop clip stores 825 of its
1,050 frames, 300 of them seek-filled; a 23 s 30 fps phone clip 495 of 690). Those
seeks are not real holes, so they never count against coverage.

Capture, in order (`extract`, `frame-store.js:248-563`):

1. Load the file into the `<video>`; wait for metadata (6 s, then a play attempt and
   8 s more), then up to 6 s more for the first frame's data. A decode error gives
   `error: 'unsupported'`; no metadata (no video width) gives `'no-metadata'`.
2. Compute the stored size from `maxDim`.
3. Play at 1x and capture frames in the frame callback. At most six JPEG encodes are
   in flight; frames arriving past that are skipped. Every 0.5 s of media, if fewer
   than 85% of due frames were stored the playback rate halves (floor 0.5x) and the
   halved rate becomes the new ceiling; if more than 97% were, it doubles up to the
   ceiling (`maxRate` until a halving lowers it) (`:355-366`). So once a rate has
   dropped frames, capture never speeds back up. A watchdog checks every second,
   resumes playback if it paused, ends capture after 6 s without a frame, and waits
   while the tab is hidden.
4. Find gaps larger than 1.6 frame periods (the period being the larger of the
   source step and the minimum gap), including at the start and end, and fill them by
   seeking, up to `maxSeeks`, thinned evenly if there are more (`missingTargets`,
   `seekFill`, `:410-472`). Seek-filling stops early after four failed seeks in a row.
   Each target is marked real when its gap is a real hole (longer than the keep rule's
   allowance, below); real targets that end without a frame (thinned away by the cap,
   failed, or abandoned after the four failures) are recorded for coverage
   (`stats.seeks.gaveUp`).
5. If playback gave nothing, or the browser lacks `requestVideoFrameCallback`, fill
   the whole clip by seeking on a grid of at most 30 fps. This needs a known
   duration; without one the store is empty.
6. Wait up to 15 s for encodes to finish, release the decoder, build the store.

`extract` resolves with a store in every case; a clip that could not be decoded
yields a store with `ok: false` and no frames, and `mediaError` keeps the `<video>`'s
own `{code, message}` (read before the reset clears it), else `null`. Chrome gives
code 4 ("not supported") for a file it could not open at all, not only for a codec it
lacks, so the code alone does not say why.

**Loading a clip** (`loadAllVideos`, `index.html`). Before extracting, the file is
probed (`FrameStore.probe`, at most 4 s): its top-level boxes are read up to `moov`
(at the start or the end of the file, 64-bit sizes included) and the first video
sample entry gives the codec (`hvc1`/`hev1`/`dvh1`/`dvhe` HEVC, `avc1`/`avc3`/`dva1`/
`dvav` H.264, VP8/9, AV1, MPEG-4, ProRes). `readable: false` when not even the first
bytes can be read; no codec for WebM or an unknown entry. Checked against ffprobe on
65 phone originals (all agree). A store with no frames is extracted again after
1.5 s and then 4 s (`EFL_LOAD_RETRY_MS`), the last try on a new `<video>` cloned from
the old one (`eflFreshCaptureVideo`; the clips after it use the new one), unless the
cause can't change (`eflClipLoadRetries`: an unreadable file, or HEVC on a browser
without HEVC). The scan step reads "<View> video didn't load — trying again (2 of
3)..." meanwhile, and Cancel works during the pause. The store carries what was
learned as `store.load = {readable, codec, fourcc, tries}`.

Why: Chrome has no software HEVC decoder, and phones record HEVC. When the hardware
decoder is not available (memory pressure, most often just after a reload, which on a
phone follows every New analysis and Re-scan, or after a tab discard), a clip that
played before loads nothing. The old warning blamed HEVC for every empty store.

What a store exposes (`frame-store.js:116-178`):

| Member | Meaning |
|---|---|
| `ok` | at least one frame |
| `videoWidth`, `videoHeight` | stored frame size in px (0 when not ok) |
| `nativeWidth`, `nativeHeight` | the source clip's size |
| `duration` | seconds, or `NaN` |
| `fps` | the source frame rate: `round(1 / step)`, where `step` is the median gap between presented frames (gaps under 2 ms ignored; `stats.step`), or `null`. Not the stored rate: a 60 fps clip on a phone reads 60. The smallest gap is not used, because jitter or a variable frame rate makes it shorter than almost every real step (a jittery 30 fps clip used to read 35-42). |
| `coverage` | the share of the clip's timeline without real holes, 0 to 1 (below), 1 when the duration is unknown |
| `indexAt(t)` | index of the stored frame shown at `t` (v2's hints use it) |
| `times[]`, `blobs[]` | sorted presentation times and their JPEGs |
| `frameCount()` | number of stored frames |
| `image(t)` | the decoded frame shown at `t`: the last stored frame at or before `t + 0.5 ms`; the first frame if `t` is earlier than it |
| `frameTime(t)` | that frame's own presentation time |
| `step(t, n)` | presentation time of the frame `n` stored frames away, clamped to the clip |
| `release()` | drop all frames |
| `method`, `error`, `extractMs`, `bytes`, `stats` | how the clip was captured (`playback`, `playback+seek`, `seek`), the failure reason, and timings; logged to the console. Scan details shows `extractMs` and `bytes` under v2 |

`image(t)` keeps the last `cacheMax` decoded frames (least recently used first out)
and closes an evicted frame 1.5 s later, so callers draw it at once.

Coverage (`coverageOf`, `holeAllowance`, `typicalStep` in `FrameStore._core`,
`frame-store.js:180-283`) counts only real holes, stretches where the clip has frames
but none was stored. A gap between stored frames is allowed up to
`0.9 × minInterval + 1.5 × step`: what the keep rule leaves on purpose (a 50 fps clip on
a phone keeps every other frame; a clip over the frame cap keeps every Nth), plus half
a step for variable frame rates and timestamp jitter. For each gap, including from 0
to the first frame and from the last to the end, the missing time is the larger of
the excess over that allowance and the seek targets given up on inside it, never
more than the gap. The given-up targets share the loss (`gaveUpEach`): the clip span
the seek targets cover, less what the frames they found cover at the spacing the keep
rule stores (`keptSpacing`: the mean stored spacing over the last 2 s of the frames
playback presented, so a clip past the frame cap, a 50 fps phone clip or one with
jittered timestamps is not overcharged). When nothing came from playback the guide is
instead one fill period scaled by the share of tried seeks that found a new frame.
Either way a given-up target counts at most one target spacing, since a stretch with
no frame at all is already a gap. Coverage is one minus the missing time over the
duration. So
50 fps phone clips, variable-frame-rate clips (iPhone low-light, 30/60 auto),
timestamp jitter and clips over the frame cap read 100%, while a stretch the decoder
never showed, a cut-off end, or a stalled playback whose capped seek fill could fetch
only some of the rest read under 90% and get the "Only part of the video" warning
(4.3). `esformlab/frame-store.test.js` checks these cases with the real `extract` and a
fake video.

Things that follow from this and matter downstream:

- Stored frame spacing is not guaranteed uniform. Times are real presentation
  timestamps, thinned by the keep rule, with seek-filled frames inserted.
- `image(t)` never signals a hole. Across a gap, every requested time returns the
  same older frame.
- Poses are always estimated on downscaled JPEG frames, never on the source pixels.
- All frames of every loaded clip stay in memory as JPEG blobs until a reset or
  cancel.

Two helpers are the only page readers (`index.html:749-760`): `getVideoFrame(store, t)`
and `drawVideoFrame(store, t, ctx, w, h)`. pose-v2 reads the stores directly to track
and pose every frame.

### 5.2 Pose models (`initModel`, `index.html:1236-1290`)

| Variable | Model | Loaded | Used for |
|---|---|---|---|
| `detector` | MoveNet SINGLEPOSE_THUNDER | on first need (the first clip picked, or a scan) | refinement, card analysis, inspector analysis, admin labelling, and the coarse scans on desktop |
| `scanDetector` | MoveNet SINGLEPOSE_LIGHTNING | phones only, in parallel | the coarse scans on phones, falling back to `detector` if it did not load (`index.html:1415`, `:1621`) |

Both are created with `modelType` and nothing else. Every call is
`estimatePoses(canvas)` with no other argument, and only `poses[0]` is read.

Library behaviour that the page depends on (pose-detection 2.1.3, single-pose
MoveNet):

- The model does not see the whole canvas. It sees a square crop of it, resized to
  256 px (Thunder) or 192 px (Lightning).
- The crop is state held by the detector object. On a detector's first call, and
  after a reset, the crop is a centred square whose side is the image's short side.
  After each successful pose, the next crop is a square centred on the hip midpoint
  and sized from that pose, blended with the previous crop (low-pass, alpha 0.9). The
  crop is stored as fractions of the image, so it carries over between canvases of
  different sizes.
- If the pose's score (the mean score of its keypoints that score above 0.2) is
  below 0.25, the detector resets itself and returns no pose. The next call starts
  from the centred square.
- A whole-image crop (padded to a square) is used only when a pose was returned but
  its torso was not visible, or the crop computed from it would be larger than the
  image's long side.
- Keypoint smoothing is on by default but is applied only when a timestamp is
  available. A canvas has none and the page passes none, so keypoints are not
  smoothed between calls. Only the crop carries over.
- Returned keypoints are in pixels of the canvas passed in.

The page never calls `reset()` or `dispose()` on either detector.

Every pose-estimation call site:

| Where | Line | Detector | Input canvas |
|---|---|---|---|
| Side coarse scan | `index.html:1434` | Lightning on phones, else Thunder | `#scan-canvas`, at most 400 px wide |
| Front and back coarse scans | `:1644` | same | same |
| Dense refinement | `:1952` | Thunder | offscreen, full stored frame |
| Card analysis, pass 1 and retry | `:2122`, `:2136` | Thunder | the card's canvas, full stored frame; retry on a contrast-stretched copy |
| Admin labelling | `:2332` | Thunder | offscreen, full stored frame |
| Inspector Analyze, pass 1 and retry | `:3022`, `:3029` | Thunder | `#ep-canvas`, full stored frame; retry as above |

### 5.3 Scan orchestration (`autoScanAll`, `index.html:1512-1800`)

1. Clear warnings and set `eflNoFront = !uploadedFiles.front` (a re-scan comes here
   directly, so it is set again). On phones, wait for Lightning if it is still loading
   (v2: through `EslPoseV2.waitModel`, with Cancel and its 90 s timeout, then Thunder)
   and open a TF.js engine scope that is closed after the cards are analysed.
2. Warn about clips that did not decode (no front clip is not one).
3. `initPhases(sideDur / 2)`: every phase of the session (`eflActivePhaseDefs()`) becomes
   `{key, label, desc, videoKey, side, detectsIssue, guide, t, detected: false, kps: null, metrics: null, frontBackMetrics: null, sideView: true}`
   with `t` at the middle of the side clip (`index.html:793-798`); `detectsIssue` and
   `guide` come through `eflPhaseCopy`. Without a front clip `phases.mid_front_l` and
   `mid_front_r` are never created. The front (when there is one) and
   back phases are then given `t` at 35% (left) and 65% (right) of their own clip
   (`:1396-1399`). A duration that is not a positive finite number is taken as 30 s
   (for the side clip, after one 500 ms wait and a second read).
   These placeholder times remain on any phase the scan does not detect.
4. Warn about very short clips (fewer than 45 stored frames, or under 2 s).
5. Side coarse scan, body-scale filter, `findPhases` (sections 6.2 to 6.4). On
   phones every coarse loop, here and in step 7, yields 60 ms after each 10 samples.
6. `refineLegPlateau('left')`, then `('right')` (section 6.5).
7. Front scan, then back scan (section 6.6). On phones a 1.5 s pause comes before
   each of them (`index.html:1504-1508`, `:1518-1522`). Without a front clip the front
   scan and the pause before it are skipped and the back scan takes the bar from 75%.
8. Diagnostics line and the partial-coverage warning (a decoded clip whose
   `coverage` is under 0.9).
9. 700 ms pause; show the review screen; build the cards and the summary table.
10. For each phase of the session in card order, if `detected`, `await analyzeCard(key)`.
11. Start the tour on a first visit. `scanInProgress = false`.

The cancel flag is checked before each clip is loaded, at the top of every coarse
sample, before and after refinement, before each of the front and back scans, and
around the 700 ms pause. It is not checked inside a clip's frame extraction, inside
refinement, or during card analysis.

`findPhases` and each `refineLegPlateau` call are wrapped in `try/catch` that logs
and continues. Nothing else in the scan is. An exception elsewhere stops the scan:
`startAllVideos` and `rescan` hand it to `eflScanStopped` (section 4.3), which clears
`scanInProgress`, closes the TF.js scope and tells the runner. v1 does not say when its
cards are up (`eflScanAt('cards')` is v2's), so a v1 scan that fails in the card loop
goes back to the upload screen.

### 5.4 Card analysis (`analyzeCard`, `index.html:2362-2431`)

Runs once per detected phase, after the review screen is visible, one at a time in
card order: `l_foot, r_foot, l_toe, r_toe, mid, mid_front_l, mid_front_r,
mid_back_l, mid_back_r` (without the two front phases when there is no front clip).
It is called from nowhere else. Its body runs under both detectors; v2 wraps it only
to record which phase and time the canvas shows, so the detector proxy can answer
with the cached pose.

1. Draw the stored frame at `ph.t` on the card canvas at full stored size. If no frame
   comes back the canvas is left blank and still posed.
2. Pose it (v1: Thunder; v2: the proxy's cached pose, section 5).
3. No pose: badge "no pose", `ph.noPose = true`, card marked undetected. `ph.detected`
   and `ph.kps` are left as the scan set them, but readings from an earlier pose
   (`ph.metrics`, `ph.frontBackMetrics`, `ph.legSwapWarning`) are dropped: they are not
   this frame's. If the card had any, its mini metrics and wrong-leg line are cleared,
   the side summary is rebuilt and the Complete bar re-evaluated, so the summary, the
   front/back table, the analyzed count and the PDF leave the card out, as the checks
   do. The report is refreshed if built and the saved flag cleared (section 4.7). Stop.
4. Weak pose (section 7.6): pose a contrast-stretched copy once; use that result only
   if it is not weak.
5. Relabel the pose when its clip is swapped (`eflClipPose`), then `ph.kps = kps`,
   `ph.analyzedT = ph.t`.
6. Front or back phase: `ph.frontBackMetrics = computeFrontBackMetrics(kps,
   eflMetricHints(key, ph.t))`, `ph.metrics` set to the same object, `ph.sideView =
   false`. Draw the pose with `{view: 'front' | 'back'}` (overlay only, section 7.8).
7. Side phase: `ph.metrics = computeMetrics(kps, eflMetricHints(key, ph.t))`,
   `ph.sideView = isSideView(kps)`. If side view, `addFunctionalMetrics` adds the
   lead / trail / stance values, the mini metrics and summary column are filled, and
   the wrong-leg check runs. If not side view, the card shows "⚠ Not a side view — left
   out of the report" and no angles. Draw the pose with `{view: 'side'}`.
8. Set the quality badge ("Needs side view" for a side phase that failed the
   side-view test). Refresh the report if built (`eflRefreshIssues`), clear the saved
   flag, re-evaluate the Complete analysis bar.

`analyzeCard` never changes `ph.t` or `ph.detected`, and it does not judge whether
the frame is the right gait moment. The only frame-correctness signals anywhere in
the page are the side-view test and the wrong-leg check, and both only produce a
warning.

### 5.5 Review and correction

The fields of `phases[key]` over its life:

| Field | Set by | Meaning |
|---|---|---|
| `t` | `initPhases` (placeholder), the scan, `epReanalyze`, `swapLegs` (traded with the twin), admin labelling | committed frame time, seconds on that phase's clip |
| `detected` | the scan (`true`), `epReanalyze` (`true`), `swapLegs` (traded), admin labelling of a freshly posed frame (`true`) | a frame has been assigned |
| `kps` | the scan (scan poses), `analyzeCard`, `epReanalyze`, `swapLegs` (traded and relabelled), admin labelling | pose of the committed frame |
| `metrics` | `analyzeCard`, `epReanalyze`, `eflMeasurePhase` (after a swap or a label), admin labelling | side: the side metrics object; front/back: the same object as `frontBackMetrics` |
| `frontBackMetrics` | `analyzeCard`, `epReanalyze`, `eflMeasurePhase` | front and back phases only |
| `sideView` | `analyzeCard`, `epReanalyze`, `eflMeasurePhase` | side phases: result of `isSideView`; front/back: `false` |
| `analyzedT` | `analyzeCard`, `epReanalyze`, `swapLegs` (traded), admin labelling | time the current pose and metrics belong to (UI only) |
| `noPose` | `analyzeCard` (`true`), `epReanalyze` (`false`), `swapLegs` (traded), admin labelling of a fresh pose (`false`) | the card pass found no pose (UI only; never saved, but a saved `noPose` phase keeps no readings, 11.1) |
| `legSwapWarning` | `renderLegSwapWarning`, `swapLegs` (traded) | wrong-leg warning text or `null` (UI only) |

The scan also leaves stray fields on side phases: `findPhases` merges the whole
coarse sample into the phase (`lAnkleY`, `rAnkleY`, `lAnkleX`, `rAnkleX`, `hipMidX`,
`lHipExt`, `rHipExt`, `lKnAngle`, `rKnAngle`, `conf`, `scale`). Nothing reads them
afterwards.

Admin labelling sets `t`, `kps`, `metrics` and `analyzedT` (`index.html:2669-2683`).
When the labelled frame was posed fresh, it also sets `detected: true` and
`noPose: false`, measures the phase again as Analyze would (`eflMeasurePhase`:
side-view test, functional metrics, front/back readings, the clip's hints), redraws
its card, refreshes the report if built and clears the saved flag. When the phase's
own pose was reused (the displayed frame is the one last posed), nothing else
changes.

How the rest of the page tests a phase:

| Question | Test |
|---|---|
| Auto-detected? | `detected` |
| Analysed? | `metrics` is truthy (the Complete bar also accepts `frontBackMetrics`) |
| Usable pose? | `kps && !noPose` |
| Are the shown numbers from the shown frame? | `abs(epCurrentT − analyzedT) ≤ 0.001` |
| Is the shown frame committed? | `abs(epCurrentT − t) ≤ 0.001` |

The rule for corrections: a phase's frame changes only when "Analyze this frame"
finds a pose on the displayed frame (section 4.6), when Swap L/R moves the frame to
the twin card of the same clip, or when an admin label commits a frame. Stepping and
Clear overlay never change `t`.

### 5.6 From measurements to report

`detectIssues()` (`gait-engine.js:600-911`) reads `phases`, `selectedSex` and
`eflNoFront` and returns an object with six keys, or five without a front clip (no
`armsCrossing`). It runs when Complete analysis is pressed (`completeAnalysis`), and
again after every later change to a phase or to the grading sex (`eflRefreshIssues`,
section 4.7). Its result is kept in `lastIssues` and is what the on-screen report,
the save and the PDF all use. Sections 8 and 10 cover the rules and the outputs.

### 5.7 Sessions without a front clip (`gait-data.js`)

The front clip is optional because a treadmill console blocks the front view. One
global says whether a session has one:

- `eflNoFront` is `true` when the session has no front clip. `startAllVideos` and
  `autoScanAll` set it from the upload (`!uploadedFiles.front`), never from decode
  success: a front clip that was chosen but failed to decode still counts as present,
  so its cards show "Video couldn't be loaded" and arms crossing reads Not measured.
  `viewSavedAnalysis` sets it from the document's `noFront`; `resetApp` sets it back
  to `false`.
- `loadAllVideos` decodes only the clips that were chosen, so without a front clip
  `videoEls.front` stays `null` (never an empty store, which would read as a failed
  decode), and `getVideoElForPhase` returns `null` for a front phase rather than
  falling back to the side clip.

Every phase list, count, number and phase description the user sees comes from these
helpers, so a session without a front clip shows seven phases and numbers the back
phases 6 and 7:

| Helper | Returns |
|---|---|
| `eflActivePhaseDefs()` | `PHASE_DEFS`, without the two `videoKey: 'front'` phases when `eflNoFront` |
| `eflPhaseNum(key)` | the phase's number as shown: 1-based and consecutive over the active phases |
| `eflActivePhaseGroups()` | `PHASE_GROUPS` without the phases the session doesn't have (an emptied group would be dropped) |
| `eflPhaseCopy(def)` | `{detectsIssue, guide}` for the card and the inspector. Without a front clip the back phases use `detectsIssueNoFront` and `guideDescNoFront`, which say what the back view measures instead of "confirms the front view" |

What changes without a front clip: the front phases are never built, scanned, saved
or sent; arms crossing is not checked and has no key in `issues` (section 8); hip drop
and knee valgus are measured from the back frames; the save writes `noFront: true`
(section 11.1); the PDF request sends `noFront: true` (section 10.3). Anything that
loops over `PHASE_DEFS` or `PHASE_GROUPS` directly would show front phases the
session doesn't have.

---

## 6. The nine phases and how each is detected

### 6.1 The phases (`PHASE_DEFS`, `gait-data.js:195-205`)

| # | Key | Label | Clip | One-line description | Target frame, in the tool's own words |
|---|---|---|---|---|---|
| 1 | `l_foot` | L foot strike | side | Left foot first fully contacts ground | "The instant the left foot first fully contacts the ground." |
| 2 | `r_foot` | R foot strike | side | Right foot first fully contacts ground | "The instant the right foot first fully contacts the ground." |
| 3 | `l_toe` | L toe-off | side | Left foot leaving the ground | "The moment the left foot pushes off. Hip extension is at maximum." Checks include "Left heel visibly raised". |
| 4 | `r_toe` | R toe-off | side | Right foot leaving the ground | "The moment the right foot pushes off." |
| 5 | `mid` | Mid-stance | side | Body directly over support foot | "The body passes directly over the supporting foot." |
| 6 | `mid_front_l` | L mid-stance (front) | front | Left foot planted under body, front view | "A frontal view at the moment the left foot is planted directly underneath the body." |
| 7 | `mid_front_r` | R mid-stance (front) | front | Right foot planted under body, front view | mirror of 6 |
| 8 | `mid_back_l` | L mid-stance (back) | back | Left foot planted under body, rear view | "A rear view at the moment the left foot is planted directly underneath the body. Confirms left-stance hip drop from the front view." |
| 9 | `mid_back_r` | R mid-stance (back) | back | Right foot planted under body, rear view | mirror of 8 |

Section 4.6 quotes the stricter frame definitions shown with the example photos
(foot strike is the first frame of ground contact; toe-off is the last).

Without a front clip phases 6 and 7 do not exist and the back phases are shown as 6
and 7 (`eflPhaseNum`). Their "Detects" line becomes "Hip drop (L), knee valgus (L)"
and their description "A rear view at the moment the left foot is planted directly
underneath the body. Measures left-stance hip drop and knee valgus." (mirrored for
the right), from `detectsIssueNoFront` and `guideDescNoFront` (section 5.7).

Image coordinates: x grows to the right, y grows downward. "Ankle lowest in the
frame" therefore means the largest ankle y.

### 6.2 Side clip: coarse sampling (`index.html:1410-1464`)

`N` = 150 samples on desktop, 75 on phones, evenly spaced over the whole clip:
`t = min((i + 0.5) · sideDur / N, sideDur − 0.05)`.

For each sample:

1. Draw the stored frame at `t` onto `#scan-canvas`, sized `min(400, storedWidth)`
   wide with the height following the clip's aspect ratio. A landscape 16:9 clip is
   posed at 400 × 225; a portrait 9:16 clip at 400 × 711.
2. Pose that canvas. No pose, or an error, skips the sample.
3. Record:

| Field | Definition |
|---|---|
| `t` | the requested time (not the stored frame's own timestamp) |
| `lAnkleY`, `rAnkleY`, `lAnkleX`, `rAnkleX` | ankle keypoints 15 and 16 in scan-canvas pixels; `undefined` when the score is under 0.25 |
| `hipMidX` | mean x of the two hips, only when both score at least 0.25 |
| `conf` | mean score of all 17 keypoints, face included |
| `scale` | body scale: vertical distance between shoulder midpoint and hip midpoint (one shoulder or one hip is used if the other is missing); `null` with no shoulder or no hip |
| `kps` | the 17 keypoints in scan-canvas pixels |
| `lHipExt`, `rHipExt`, `lKnAngle`, `rKnAngle` | hip and knee angles; computed and never read |

Sample spacing depends only on clip length:

| Side clip length | Desktop (150) | Phone (75) |
|---|---|---|
| 5 s | 33 ms | 67 ms |
| 8 s | 53 ms | 107 ms |
| 10 s | 67 ms | 133 ms |
| 15 s | 100 ms | 200 ms |
| 20 s | 133 ms | 267 ms |
| 30 s | 200 ms | 400 ms |

### 6.3 Body-scale filter (`index.html:1468-1477`)

If at least 8 samples have a positive `scale`: take the median, and keep only samples
whose `scale` is at least 55% of it. Samples with no scale are dropped too. With
fewer than 8 values nothing is filtered. The stated purpose is to drop frames where
the runner is far from the camera.

### 6.4 Side clip: `findPhases(samples, dur)` (`index.html:1736-1933`)

Returns at once when there are no samples. Samples are sorted by time.

Building blocks:

| Helper | What it does |
|---|---|
| `localPeaks(key, 2)` | A sample is a peak when no sample within 2 positions either side (by index, not time) has a strictly greater value. Missing neighbours are ignored. The first and last samples can never be peaks. |
| `prominenceFilter(peaks, key, 0.55)` | Keeps peaks whose value is at or above the 55th-percentile value of the whole series. Skipped with fewer than 6 values. It is a cut on raw value, not a prominence measure. |
| `pickByScore(cands, ref)` | The one candidate maximising `(value − ref) · (0.5 + 0.5 · conf)`. Ties go to the earliest. |
| `plateauTol` | 5% of the median `scale`, in scan-canvas pixels; 8 px if no sample has a scale. |
| `findStancePlateau(key, peakIdx)` | `threshold = value at the peak − plateauTol`. Walk backwards from the peak: a sample that is missing or below the threshold counts as a miss; two misses in a row stop the walk; any sample at or above the threshold resets the count and becomes the new leading edge `lo`. The same walk forwards gives the trailing edge `hi`. Positions are indices into the surviving samples. |
| `tooClose(t, others)` | True when any other time is within 50 ms. |

Steps:

1. Left strike candidates: local peaks of `lAnkleY` (ankle lowest in the frame) at or
   above that series' 55th percentile. Right candidates likewise from `rAnkleY`.
2. `lPeak`: the single best left candidate in the whole clip, scored against the
   median `lAnkleY`.
3. `rPeak`: the single best right candidate in the whole clip, scored against the
   median `rAnkleY`, after removing candidates within 0.10 s of `lPeak`. Nothing else
   relates the right pick to the left one.
4. For each leg with a peak, find its plateau. If the plateau has more than one
   sample (`lo ≠ hi`): foot strike is the sample at `lo`, toe-off the sample at `hi`.
   Otherwise foot strike is the peak sample itself and there is no coarse toe-off.
5. `l_foot` and `r_foot` are marked detected whenever they exist.
6. `l_toe` is marked detected unless it is within 50 ms of either foot strike.
   `r_toe` is marked detected unless it is within 50 ms of either foot strike or of
   the left toe-off time (which counts even when `l_toe` itself was rejected).
7. Mid-stance, `pickMidStance(stanceSide, startT, endT)`:
   - If both strikes exist and the right one is later: stance side is left, window is
     from `lFoot.t + 0.02` to `rFoot.t − 0.02`. If instead the left one is later:
     stance side is right, window from `rFoot.t + 0.02` to `lFoot.t − 0.02`.
   - Candidates are samples in the window that have the stance ankle's x and
     `hipMidX`. For each, `offsetNorm = |ankleX − hipMidX| / scale`.
   - `band = max(0.04, smallest offsetNorm + 0.03)`. Among candidates within the band,
     the winner is the one with the highest `conf`; offset only breaks ties. (Without
     any scale the same is done in pixels with a band of the smallest offset + 4 px.)
   - If that yields nothing (a strike is missing, the two strikes share a time, or the
     window has no candidates), mid-stance is the middle sample of the clip:
     `samples[floor(length / 2)]`.
   - If the chosen time is within 50 ms of any coarse foot-strike or toe-off time, it
     is replaced by the nearest sample in time that is not.
   - `mid` is marked detected. Whenever at least one sample exists, `mid` is always
     detected.

Each detected phase is written as the phase object merged with the whole sample and
`detected: true`, so its `t` is the sample time and its `kps` are the scan pose in
scan-canvas pixels.

### 6.5 Side clip: dense refinement, `refineLegPlateau(side)` (`index.html:1968-2023`)

Runs for the left leg, then the right. For one leg (`l_foot` + `l_toe` with ankle
15, or `r_foot` + `r_toe` with ankle 16):

1. Skip if neither phase is detected.
2. Window: from 0.20 s before the coarse foot strike (or the toe-off if there is no
   strike) to 0.20 s after the coarse toe-off (or the strike if there is no toe-off),
   clamped to `[0.02, duration − 0.05]`. Skip if the window is under 0.08 s.
3. Step through the window every 0.033 s. At each step draw the stored frame at full
   stored size on an offscreen canvas and pose it with Thunder. A step is dropped,
   not kept as a gap, when there is no frame, no pose, or this ankle scores under
   0.25. Kept steps record `t`, `ankleY`, `scale`, `kps` in stored-frame pixels.
4. Skip if fewer than 4 steps were kept.
5. Peak: the first step with the largest `ankleY` in the window.
6. `tol` = 5% of the median `scale` of the kept steps (8 px with no scale);
   `threshold = peak ankleY − tol`.
7. Walk backwards and forwards from the peak with the same two-misses rule as the
   coarse plateau to get `lo` and `hi`.
8. If `lo = hi`, stop and keep the coarse picks.
9. Otherwise overwrite both phases: foot strike gets the time and keypoints at `lo`,
   toe-off those at `hi`, both `detected: true`.

Consequences visible in the code:

- The step is a fixed 33 ms whatever the stored frame rate. On a clip stored at
  60 fps it reads every second frame. On a clip stored below 30 fps, consecutive
  steps can return the same frame.
- Refinement marks the toe-off detected even when `findPhases` had not found one or
  had rejected it as too close to another event.
- After refinement nothing checks the four events for distinctness or order, and
  `mid` is not recomputed. `mid` keeps its coarse time.
- The times written are grid times (`t0 + k · 0.033`), not stored-frame timestamps.
  The frame store resolves each to the frame at or before it.

### 6.6 Front and back clips: `scanBestStanceFrames` (`index.html:1612-1715`)

The same function runs unchanged for the front clip and for the back clip. Without a
front clip only the back clip is scanned; given no clip, the function returns no
frames and `applyStanceFrame` ignores a phase the session doesn't have.

`NFRAMES` = 50 on desktop, 25 on phones, evenly spaced:
`t = min((i + 0.5) · dur / NFRAMES, dur − 0.05)`. The canvas is the same
at-most-400-px scan canvas.

| Clip length | Desktop (50) | Phone (25) |
|---|---|---|
| 5 s | 100 ms | 200 ms |
| 8 s | 160 ms | 320 ms |
| 10 s | 200 ms | 400 ms |
| 20 s | 400 ms | 800 ms |

A sample is unusable when: there is no frame or no pose; either ankle or either hip
scores under 0.25; or the hips are less than 10 scan-canvas pixels apart
horizontally.

For each usable sample, with `hipWidth = |lHip.x − rHip.x|` and
`bodyMidX` the hips' mean x:

```
avgConf        = mean score of all 17 keypoints
heightDiff     = (lAnkle.y − rAnkle.y) / hipWidth          positive = left ankle lower in the image
heightFactorL  = max(0,  heightDiff)
heightFactorR  = max(0, −heightDiff)
midProxL       = max(0, 1 − |lAnkle.x − bodyMidX| / hipWidth)
midProxR       = max(0, 1 − |rAnkle.x − bodyMidX| / hipWidth)
lScore         = avgConf · (0.4 + 0.6 · min(1, 2 · heightFactorL)) · (0.3 + 0.7 · midProxL)
rScore         = avgConf · (0.4 + 0.6 · min(1, 2 · heightFactorR)) · (0.3 + 0.7 · midProxR)
lScore = 0 when heightDiff < 0;   rScore = 0 when heightDiff > 0
```

So a frame can only score for the side whose ankle is lower in the image. The height
term reaches its maximum once that ankle is half a hip-width lower. The proximity
term rewards the lower ankle being close to the hip midline sideways.

Body-scale filter: with at least 8 samples having a scale (here it needs both
shoulders at 0.25 or more), samples whose scale is missing or under 55% of the median
have both scores set to 0.

Pick: `pickBestPeak` looks for local maxima within ±3 samples (±2 on phones) and
returns the highest one. Since the highest score in the clip is always a local
maximum, the result is simply the sample with the highest `lScore` for the left
phase and the highest `rScore` for the right phase, earliest on ties. A side with no
non-zero score gets no frame.

`applyStanceFrame` (`index.html:1717-1730`) writes the time and scan keypoints and
sets `detected: true`, or leaves the phase at its placeholder time.

There is no refinement pass for these four phases.

### 6.7 Summary: where each phase's time comes from

| Phase | Time comes from | Time resolution | If not detected, `t` is |
|---|---|---|---|
| `l_foot` | leading edge of the left-ankle plateau in the dense pass; else the coarse leading edge; else the coarse peak sample | 33 ms grid, or one coarse sample | middle of the side clip |
| `r_foot` | same for the right ankle | same | middle of the side clip |
| `l_toe` | trailing edge in the dense pass; else the coarse trailing edge | same | middle of the side clip |
| `r_toe` | same for the right ankle | same | middle of the side clip |
| `mid` | coarse sample between the two coarse strikes with the stance ankle's x nearest the hip midpoint (highest `conf` within the band); else the middle sample of the clip; moved if within 50 ms of a coarse event | one coarse sample | middle of the side clip |
| `mid_front_l` | highest `lScore` sample of the front clip | one sample | 35% through the front clip |
| `mid_front_r` | highest `rScore` sample of the front clip | one sample | 65% through the front clip |
| `mid_back_l` | highest `lScore` sample of the back clip | one sample | 35% through the back clip |
| `mid_back_r` | highest `rScore` sample of the back clip | one sample | 65% through the back clip |

### 6.8 Every way a phase ends the scan undetected ("manual")

All five side phases together:

- the side clip did not decode;
- no coarse sample returned a pose;
- `findPhases` threw (caught and logged).

Individually:

| Phase | Undetected when |
|---|---|
| `l_foot` | there is no interior local peak of `lAnkleY` at or above the 55th percentile: for example the left ankle scores under 0.25 on nearly all samples, too few samples survive, or the series only rises or only falls (its maximum is at an end of the list) |
| `r_foot` | the same for the right ankle, or every right candidate is within 0.10 s of the chosen left peak |
| `l_toe` | `l_foot` is undetected; or the coarse pass gave no toe-off (one-sample plateau, or within 50 ms of a strike) and refinement did not write one (window under 0.08 s, fewer than 4 dense steps with the ankle at 0.25 or more, a one-step dense plateau, or an exception) |
| `r_toe` | as `l_toe`, with the coarse closeness check also against the left toe-off |
| `mid` | only the three whole-clip cases above |
| each front or back phase | the clip did not decode; or no sample passed the gates, survived the scale filter, and had that side's ankle lower |

A detected phase can still fail at the card: "no pose", "Needs side view", a
wrong-leg warning, or simply the wrong moment. The "D of 9 auto-detected" count
(D of 7 without a front clip) covers only the scan's `detected` flags.

### 6.9 Detection constants

| Constant | Value | Where |
|---|---|---|
| Keypoint confidence floor (`MIN_CONF`) | 0.25 | `gait-data.js:192` |
| Side coarse samples | 150 desktop, 75 phone | `index.html:1410` |
| Front / back samples | 50 desktop, 25 phone | `:1618` |
| Scan canvas width | `min(400, stored width)` | `:1431`, `:1641` |
| Body-scale filter | keep ≥ 0.55 × median; needs ≥ 8 values | `:1468-1477`, `:1682-1694` |
| Local-peak neighbourhood (side) | ±2 samples | `:1830-1831` |
| Strike percentile cut | 0.55; needs ≥ 6 values | `:1776-1781` |
| Candidate score | `(value − median) · (0.5 + 0.5 · conf)` | `:1790-1793` |
| Left/right peak exclusion | 0.10 s | `:1836` |
| Plateau tolerance | 0.05 × median body scale; 8 px fallback | `:1808-1810`, `:1998-2000` |
| Plateau walk stop | 2 consecutive misses | `:1818`, `:1824`, `:2006`, `:2012` |
| Event collision distance | 0.05 s | `:1867-1870` |
| Mid-stance window inset | 0.02 s inside each strike | `:1914`, `:1917` |
| Mid-stance band | `max(0.04, min offset + 0.03)` trunk lengths; `min + 4` px fallback | `:1900`, `:1908` |
| Refinement window | coarse strike − 0.20 s to coarse toe-off + 0.20 s; minimum 0.08 s | `:1975-1980` |
| Refinement step | 0.033 s | `:1985` |
| Refinement minimum steps | 4 | `:1991` |
| Front/back hip-width gate | 10 scan-canvas px | `:1654-1655` |
| Front/back score weights | height 0.4 + 0.6; proximity 0.3 + 0.7; height saturates at 0.5 hip-widths | `:1665-1666` |
| Front/back peak spacing | `max(2, round(NFRAMES / 20))` samples | `:1698` |
| Placeholder times | side: `sideDur / 2`; front/back: 0.35 and 0.65 of the clip | `:1379`, `:1396-1399` |
| Phone pauses | 60 ms per 10 samples; 1500 ms between views | `:1421-1423`, `:1631-1633`, `:1504-1508`, `:1518-1522` |
| Last sample time | `duration − 0.05` s at most | `:1424`, `:1634` |
| Missing or bad duration | 30 s | `:1376-1377`, `:1393-1395`, `:1614` |
| Refinement clamp | window held inside `[0.02, duration − 0.05]` s | `:1978-1979` |

---

## 7. Measurements and formulas

All measurements are 2-D, in the image plane, from the 17 keypoints of one frame. A
keypoint scoring under 0.25 is treated as missing, and a metric whose inputs are
missing is simply absent.

### 7.1 `calcAngle(a, b, c)` (`gait-engine.js:88`)

The interior angle at `b` between the segments to `a` and to `c`, in degrees, 0 to
180, unsigned. Because it is unsigned it cannot tell flexion from extension: a hip
angle of 170° reads the same whether the thigh is 10° in front of or behind the
trunk line. The owner kept it unsigned (the existing elite ranges are in it); the
hip descriptions say what it measures instead (below), and no hip band goes past
180 (9.1).

### 7.2 Side-view metrics, `computeMetrics(kps, hints)` (`gait-engine.js:89-117`)

`shM` and `hiM` are the shoulder and hip midpoints. `dir` is the runner's facing,
+1 toward image +x (right) and −1 toward −x, from `eflFacingDir(kps, hiM, hints)`, in
order:

1. the nose, when it scores at least 0.25: +1 when it is right of `hiM`, else −1;
2. else the eyes against the same-side ears: for each pair (left eye 1 with left ear
   3, right eye 2 with right ear 4) where both score at least 0.25, add `eye.x −
   ear.x`, and take the sign of the sum;
3. else `hints.facing` when it is exactly 1 or −1 (v2's facing for the track or pass
   at that frame, section 5);
4. else −1, the old default.

So a runner facing right under a cap brim no longer reads as leaning backward with
the feet behind the hips. `hints` is optional and anything else in it is ignored;
under `?detector=v1` it is `{}`, and only the eye/ear rule is new. The reference-data
page's copy (`facingDir`) has the same rule without hints. `th = |hiM.y − shM.y|` is
the vertical torso height.

| Metric | Needs | Formula | Reading |
|---|---|---|---|
| `trunk` | both shoulders, both hips | `dir · atan2(shM.x − hiM.x, hiM.y − shM.y)` in degrees | lean of the hip-to-shoulder line from image vertical; positive = leaning the way the runner faces |
| `lFoot`, `rFoot` | the four torso points and that ankle | `dir · (ankle.x − hiM.x) / th` | horizontal ankle offset from the hip midpoint in torso heights; positive = ankle ahead of the hips |
| `lKnee`, `rKnee` | hip, knee, ankle | `calcAngle(hip, knee, ankle)` | 180 = straight leg |
| `lHip`, `rHip` | shoulder, hip, knee | `calcAngle(shoulder, hip, knee)` | the trunk-thigh angle: 180 = thigh in line with the trunk, smaller = thigh further in front of or behind that line (unsigned, never above 180) |
| `lElbow`, `rElbow` | shoulder, elbow, wrist | `calcAngle(shoulder, elbow, wrist)` | 180 = straight arm |

`trunk`, `lFoot` and `rFoot` all need the four torso keypoints, so one
low-confidence far-side shoulder or hip removes all three.

### 7.3 Functional metrics, `addFunctionalMetrics` (`gait-engine.js:356-406`)

Added only for side-clip phases whose frame passed the side-view test. These are
the metrics the UI and the rules actually use.

Near arm: for each arm, the mean score of whichever of its shoulder, elbow and wrist
score 0.25 or more (0 when none do); the arm with the higher mean is taken as the
camera-side arm (ties go to left). `nearElbow` is that arm's elbow angle, absent when
that elbow angle is; `nearElbowSide` is `'L'` or `'R'` and is set either way. The
phase also gets `leadSide` and `trailSide` (foot strikes and toe-offs) or `plantSide`
(`mid`), `'L'` or `'R'`, which label the values on screen and in the PDF.

Lead, trail and stance legs are assigned from the phase key, not from the pose:

| Phase | Assignment | Values copied |
|---|---|---|
| `l_foot` | lead = left | `leadKnee = lKnee`, `leadHip = lHip`, `leadFoot = lFoot` |
| `r_foot` | lead = right | `leadKnee = rKnee`, `leadHip = rHip`, `leadFoot = rFoot` |
| `l_toe` | lead = right, trail = left | `leadHip = rHip`, `trailHip = lHip` |
| `r_toe` | lead = left, trail = right | `leadHip = lHip`, `trailHip = rHip` |
| `mid` | stance = the ankle lower in the image (ties go to left) | `plantKnee`, `plantHip` from that side |

Which metrics each phase shows and saves, by their on-screen labels (`PHASE_METRICS`,
`gait-data.js:235-245`):

| Phase | Metrics |
|---|---|
| `l_foot`, `r_foot` | Trunk lean, Lead knee, Lead hip, Lead foot off., Elbow |
| `l_toe`, `r_toe` | Trunk lean, Lead hip, Trail hip, Elbow |
| `mid` | Trunk lean, Stance knee, Stance hip, Elbow |

Trunk lean shows one decimal with a sign; foot offset two decimals with a sign;
angles whole degrees (`METRIC_ROWS`). The inspector's hip explanations (`METRIC_BIO`,
`gait-data.js:97-114`) describe the unsigned angle: the hip angle is "the angle
between the trunk and the … thigh. 180° means the thigh is in line with the trunk; a
smaller angle means the thigh is further in front of or behind that line"; the lead
hip's smaller angle means the thigh is further in front (more flexion); the trail
hip's, at toe-off, where the thigh is normally behind the trunk, means more hip
extension; the stance hip close to 180° means the thigh is nearly in line with the
trunk. The server's PDF uses the same strings (10.3). The raw `lKnee`,
`rHip` and so on are computed but never displayed or saved. They are still read: by
the wrong-leg check (7.7), as the fallbacks in the overstriding and arm-angle rules
(section 8), in a live session's PDF request (10.3) and in admin labels (12.1).

A side phase whose frame fails the side-view test keeps the raw metrics from
`computeMetrics` (including `trunk`, `lFoot`, `rFoot` and the elbows) but gets no
functional ones, and `sideView: false`. Nothing grades those raw values: the rules
skip the phase (section 8), the summary column reads "side view needed", the report
counts the phase as unusable (10.1), saves record `sideView: false` (11.1), and the
PDF and Compare show and grade none of its angles (4.10, 10.3).

### 7.4 Front and back metrics, `computeFrontBackMetrics(kps, hints)` (`gait-engine.js:118-318`)

The same function serves front and back clips. Every value except hip drop is
measured relative to the runner's trunk, not to the image, so camera roll does not
change it. With both shoulders and both hips present and the torso longer than
10 px: `bodyUp` is the unit vector from hip midpoint to shoulder midpoint, and
`bodyLat` is its perpendicular, oriented so the keypoint labelled right hip is on the
positive side. Left and right come entirely from the labels (under v2, after the
scan's leg and upper-body relabel, section 5; after Swap L/R, reversed). The wrist
values also need the shoulder width along `bodyLat` above 10 px, and the valgus
values the hip width along `bodyLat` above 10 px; otherwise they stay `null`.

Hip drop is measured against level ground when the camera's tilt is known. `hints`
is optional: `{roll: degrees}`, the clip's camera tilt, used only when it is a finite
number. Under v2 it comes from the scan (`hintsFor`): `eflClipRoll(kpsList)` over the
runner's posed frames of that clip, which is the median body tilt
(`eflBodyTilt`: `atan2(shM.x − hiM.x, hiM.y − shM.y)` in degrees, image y down,
positive = body axis leaning toward image +x) over the poses whose shoulders and hips
all score at least 0.3. It is `null`, so the trunk is used, with fewer than 10 such
poses, and when the camera rolls during the clip: when the 90th percentile of the
tilts' distance from the median is over 10° (`EFL_ROLL_MAX_SPREAD`). On the lab's 15
front/back clips that spread is at most about 5° on the static-camera clips and
18-19° on the two filmed while moving, where one clip-wide roll would be 10-18° wrong
for many frames. With a roll, the hip-to-hip vector is split along the clip's own
up and horizontal (`up = (sin r, −cos r)`, `lat = (cos r, sin r)`): camera tilt
cancels, and the runner's sideways trunk lean, toward or away from the stance leg, no
longer adds to or hides the reading, as the thresholds (pelvic obliquity against
horizontal) assume. A frame whose own body tilt is more than 10° from the roll
(`EFL_ROLL_FRAME_MAX_DEV`; no static-camera lab frame reached it) keeps the trunk
reference. Without a roll (v1, before a scan, too few poses, a moving camera) the
value is trunk-relative as before: tilt cancels, but sideways lean folds in. The
result's `hipDropRef` says which: `'tilt-corrected'`, `'trunk'`, or `null` when hip
drop was not measured. The same frames are measured either way, because the
shoulders are still required. Saved sessions keep the values they were saved with.

In a live session `analyzeCard`, `epReanalyze` and `eflMeasurePhase` also set a front
or back phase's `metrics` to this same object (as the "analysed" mark), so the live
PDF request carries it under `metrics` (10.3). Saves store it only as
`frontBackMetrics`.

| Output | Formula | Reading |
|---|---|---|
| `hipDropDeg` | `atan2(abs(hhVert), abs(hhLat))` in degrees, where `hhVert` and `hhLat` are the hip-to-hip vector's components along the clip's up and horizontal (with a roll) or along `bodyUp` and `bodyLat` (without); needs `abs(hhLat) > 10` px | pelvic tilt against level (`'tilt-corrected'`) or against the trunk (`'trunk'`); unsigned, 0 = level. It does not say which hip is lower. |
| `hipDropRef` | `'tilt-corrected'`, `'trunk'` or `null` | what `hipDropDeg` was measured against; the inspector says so in its hip-drop note (4.6) |
| `hipDrop` | `hhVert / torsoLength`, in the same reference | signed ratio; positive = left hip lower. Shown only as "Left hip lower" / "Right hip lower". |
| `hipDropAbs` | `abs(hipDrop)` | not read by the rules |
| `lWristCross` | `max(0, ((lWrist − shMid) · bodyLat) / shoulderWidth)` | how far the left wrist is on the right side of the trunk midline, as a fraction of shoulder width; 0 = not crossed |
| `rWristCross` | `max(0, −((rWrist − shMid) · bodyLat) / shoulderWidth)` | same for the right wrist |
| `stanceSide` | the ankle farther down the body axis from the hip midpoint (ties go to left) | measured from the frame, independent of the phase's L or R. Stored only when a valgus value is computed. |
| `lKneeValgusDeg`, `rKneeValgusDeg` | for the stance leg only: `180 − calcAngle(hip, knee, ankle)`, positive when the knee is on the same side of the hip-to-ankle line as the opposite hip | frontal plane projection angle (FPPA); positive = valgus (knee inward), negative = varus |
| `lKneeValgus`, `rKneeValgus` | knee's distance from the hip-to-ankle line over hip width, floored at 0 | not read by the rules |
| `avgConfidence` | mean score of all 17 keypoints | used to decide whether the back view is blended into hip drop |

### 7.5 Detection quality, `getDetectionQuality(kps)` (`index.html:833-842`)

Uses the scores of ten keypoints: shoulders, elbows, hips, knees, ankles (5 to 8 and
11 to 16). Wrists and face are ignored. A missing score counts as 0.

| Level | Condition |
|---|---|
| Strong | mean ≥ 0.72 and minimum ≥ 0.4 |
| Fair | mean ≥ 0.5 and minimum ≥ 0.25 |
| Weak | anything else |

Used for the card badge, the inspector's pill and quality card, the "S of 9 have
strong detection" count (of 7 without a front clip) and the saved `quality` field
(`null` for a phase with no pose).

### 7.6 Weak-pose retry (`gait-engine.js:320-354`)

`isWeakDetection` is exactly the Weak condition above. When the first pose of a
frame is weak, `normalizeAndRetry` copies the canvas, samples luminance at every
16th pixel, and if the luminance range is above 5 and below 230 stretches every
pixel linearly to the full 0 to 255 range. The copy is posed once. The second result
replaces the first only if it is not weak. When the range is 230 or more (or 5 or
less) the copy is unchanged, so the second pass sees identical pixels.

Used in `analyzeCard` and `epReanalyze` only. The coarse scans, refinement and admin
labelling do not retry. Under v2 `scan-v2.js` wraps `normalizeAndRetry` so that the
retry asks the proxy for the same cached pose; a tracked frame's pose does not change
with contrast.

### 7.7 Side-view test and wrong-leg check

`isSideView(kps)` (`gait-engine.js:17-40`): from the side the two shoulders sit close
together in the image and so do the two hips; facing toward or away from the camera
they spread apart. With both shoulders and both hips at 0.25 or more, the frame is
side-on when

`(|lShoulder − rShoulder| + 1.5 × |lHip − rHip|) / torsoLength < 1.15`

(`SIDE_VIEW_HIP_WEIGHT`, `SIDE_VIEW_MAX_SPREAD`), where the distances are 2-D (so
camera roll does not matter) and `torsoLength` is the distance from the shoulder
midpoint to the hip midpoint. When a shoulder or hip is missing, or the torso length
is 0, it cannot tell and returns true, so it never blocks. It accepts pose-v2's
keypoints (`{x, y, score, name}`) as well as MoveNet's.

Calibrated on the lab's real MoveNet poses (2026-11), on the runner's track inside
each clip's running window: it keeps 99.7% of side-view frames (99.1% of those near a
foot contact) and rejects 78% of front-view and 91% of back-view frames; the old test
(hip x-spread over torso height under 0.7) rejected none. Over whole side clips,
which include the runner walking in, turning or far away, it keeps 97.8%, so a clip's
view is judged by the majority of its poses, never its first few (the scan warning in
4.3). The same test sets `ph.sideView` (cards, inspector), decides the overlay's
angles (7.8), and gates the rules (section 8). The reference-data page uses the same
test, and there a frame that fails it blocks saving the session until it is re-picked
(9.2).

`checkLegSwap(key, metrics)` (`index.html:951-979`) compares raw left and right
angles on the four foot-strike and toe-off phases:

| Phase | Warns when | Message |
|---|---|---|
| `l_foot` | `rKnee > lKnee + 20` | "This looks like a right foot strike, not left…" |
| `r_foot` | `lKnee > rKnee + 20` | "This looks like a left foot strike, not right…" |
| `l_toe` | `rHip > lHip + 15` | "This looks like a right-side toe-off, not left…" |
| `r_toe` | `lHip > rHip + 15` | "This looks like a left-side toe-off, not right…" |

It produces a warning on the card and in the inspector and nothing else; the text
ends "Step to the moment the left foot hits (leaves the ground) and press ↻ Analyze
this frame; if this is that moment, try a frame either side." It does not point to
Swap L/R: the whole-clip swap would move the flagged frame to the twin card, where the
same check flags it again. There is no such check for `mid` or the front and back
phases.

### 7.8 Pose overlay (`drawPose(ctx, kps, W, H, opts)`, `gait-engine.js:42-74`)

Bones and joints where both ends score at least 0.25: teal for left, orange for
right, purple for cross-body, white for face points. `opts.view` (`'side'`, `'front'`
or `'back'`) is the clip the pose came from; the page passes it at every call (cards,
inspector, swap redraws, PDF capture). The dashed gold trunk line and the arcs with
angle labels at knees, hips and elbows are drawn only when the view is side (or not
given) and the pose passes the side-view test, the same test that sets the card's
"Needs side view", so a frame the page calls unusable never shows angles. Otherwise a
caption: "Not a side view -- pose overlay only" on a side-clip frame that fails the
test, "Front/back view -- pose overlay only" on a front or back clip (and, with no
view given, on any pose that fails the test). The trunk label on the overlay is the
raw lean without the facing-direction sign, so it can show the opposite sign to the
`trunk` metric when the runner faces left.

Two options esFormLab never passes, used by the admin overlay video page
(docs/admin-overlay.md): `opts.angles === false` draws the skeleton only, and
`opts.note === false` leaves out the caption.

---

## 8. The six issue rules (`detectIssues`, `gait-engine.js:600-911`)

Each rule returns `{detected, severity, details, measured}` with `severity` `'mild'`,
`'notable'` or `null`. `measured` is `true` when the rule had at least one usable
input and `false` when it had none; then `detected` is `false` and `severity` `null`,
and the report, Compare and both PDFs show "Not measured" instead of a clear result
(section 10.1). Detected issues may add `sideSev: {L, R}` (per-side severity),
`sideTagLabel: 'arm'`, or `cueKey`; arms crossing always adds `sideMeasured: {L, R}`
and knee valgus `views`. All comparisons are strict "greater than" unless stated.
`details` is the rule's clear sentence when nothing flags, otherwise a text line of
the per-side values, z-scores or degrees and the baseline; it is saved, but nothing
on the page or in either PDF displays it.

Inputs follow the same rule as the report's usable-phase count (`eflPhaseUsable`): a
phase with no pose (`noPose`) gives nothing, and a side phase marked "Needs side
view" (`sideView === false`) gives no side metrics (`sideMetricsOf`,
`frontBackOf`), so a frame the page calls unusable never drives a finding. A side
phase without the flag (`undefined`) still counts. Every value must be a finite
number: a missing or non-number trunk, foot offset or elbow is skipped, never read as
0.

Without a front clip five rules run: rule 3 is skipped and `issues` has no
`armsCrossing` key. Hip drop and knee valgus then come from the back frames alone
(rules 2 and 6).

| # | Rule | Reads | Value graded | Mild | Notable |
|---|---|---|---|---|---|
| 1 | Overstriding | `l_foot`, `r_foot` | each side's `leadFoot` as a z-score against one pooled left+right baseline | z > 1 | z > 2 |
| 2 | Hip drop | `mid_front_l/r`, `mid_back_l/r` | `hipDropDeg` per stance side, front and back blended | > 8° (female > 9°) | > 12° (female > 13°) |
| 3 | Arms crossing midline | `mid_front_l`, `mid_front_r`; not run without a front clip | each wrist's largest crossing across the two front frames | > 0.05 of shoulder width | > 0.15 |
| 4 | Torso position | all five side phases | mean z-score of `trunk` across phases | mean z beyond ±1 | mean z beyond ±2 |
| 5 | Arm angle too open | `l_toe`, `r_toe` | mean `nearElbow` of the two toe-off frames | > mean + 2 SD | > mean + 4 SD |
| 6 | Knee valgus | `mid_front_l`, `mid_front_r`; per leg `mid_back_l`, `mid_back_r` when the front has no reading | signed FPPA of the stance knee per side | > 6° (female > 7°) | > 10° (female > 11°) |

Details per rule:

**1. Overstriding** (`:622-675`). Per side, the value is `leadFoot`, falling back to
the raw `lFoot` / `rFoot` when `leadFoot` is absent. The baseline is
`getPooledStats('leadFoot')` (9.3): this sex's pooled entry, else both sexes' pooled
entry, else this sex's per-phase foot-strike entries, else the default band.
One-directional: only a foot too far ahead flags. Top severity is the worse side.
With the default baseline (mean 0.05, SD 0.15) mild starts above +0.20 torso heights
and notable above +0.35, the owner's original thresholds. `details` names the
baseline: "elite pooled", "elite pooled, both sexes" or "default baseline", never
"elite" for the defaults. Measured when either side has a value. The foot-strike
lead-foot row on screen and in the PDF uses this same baseline (9.3), so "Above
range" there means exactly a mild or worse grade.

**2. Hip drop** (`:677-740`). Per stance side, `blendCPD(front, back)`: only one
view present gives that view's value; both present gives `(2 · front + back) / 3` if
the back frame's `avgConfidence` is at least 0.4, otherwise the front value alone.
Without a front clip every value is the back view's.
Asymmetry: when both sides exist and differ by 3° or more, the higher side is raised
one level (mild to notable; clear to mild only if its value is above 4°). The
thresholds with no sex selected are the 8° / 12° pair. Because `hipDropDeg` is
unsigned, the rule grades the size of pelvic tilt in that frame whichever way it
tilts. Each frame's value is against level ground or against the trunk, as its
`hipDropRef` says (7.4). Measured when either side has a value.

**3. Arms crossing** (`:742-777`). Front clip only. Per arm, the larger of the two
front frames' readings for that wrist. A wrist the model did not see (score under
0.25) gives `null`, which means that arm is not measured, never 0:
`sideMeasured = {L, R}` says which arms had a reading, `measured` is either, and
`sideSev` and `details` cover the measured arms only (an unmeasured arm has `sideSev`
`null` and reads "L arm: not measured"). Without a front clip (`eflNoFront`) the rule
does not run and `issues` gets no `armsCrossing` key, so the report, the PDF and
Compare leave it out rather than call it Not measured. A front clip that was chosen
but failed to decode still gets `{detected: false, measured: false, sideMeasured: {L:
false, R: false}}`, shown as Not measured.

**4. Torso position** (`:779-813`). For each usable side phase with a finite
`trunk` value, `z = (trunk − mean) / sd` against that phase's own stats (section 9).
The mean z decides: below −1 is "too upright" (`cueKey: 'torsoUpright'`), above +1 is
"excessive lean" (`'torsoLean'`). With the default stats (12.5 ± 5): mild upright
below 7.5° mean lean, notable below 2.5°; mild lean above 17.5°, notable above
22.5°. `details` names the baseline: "elite" when every phase had live ranges,
"default baseline" when none did, "elite + default baseline" for a mix. Measured
when at least one phase gave a z-score.

**5. Arm angle** (`:815-853`). Per usable toe-off frame the value is `nearElbow`,
falling back to the mean of whichever raw elbows exist; the two frames are averaged,
or the one that has a value is used alone. The baseline is the sex-combined
`arm_drive` stats (section 9). One-directional. With the default stats (80 ± 20):
mild above 120°, notable above 160°. `details` names the baseline: "elite X ± Y,
pooled sexes" (the combined document), "elite X ± Y" (the selected sex only) or
"default baseline X ± Y". Measured when either toe-off frame gave a value.

**6. Knee valgus** (`:855-908`). Per leg, from that leg's front frame, or from its
back frame when the front frame has no reading (always the case without a front
clip). The left value is `mid_front_l`'s `lKneeValgusDeg`, else `mid_back_l`'s; the
right value is `mid_front_r`'s `rKneeValgusDeg`, else `mid_back_r`'s. A value exists
only if `computeFrontBackMetrics` judged that same leg to be the stance leg in that
frame; with neither, that side is "no data". FPPA's sign test does not depend on the
camera being in front or behind, so a back-view value reads the same way. `details`
names the view each side's value came from, and `views` (`{L, R}`: `'front'`,
`'back'` or null) records it for the report (section 10.1). Varus never
flags. Asymmetry works as in hip drop (3° gap, 4° floor) on the signed values.
Measured when either leg has a value (the same as `views.L || views.R`).

---

## 9. Reference ranges

### 9.1 Defaults (`DEFAULTS`, `gait-data.js:26-51`)

The same for every phase:

| Metric | Green band | Warn band |
|---|---|---|
| `trunk` | 5 to 20 | −10 to 30 |
| knee angles | 120 to 175 | 90 to 185 |
| hip angles (`lHip`, `rHip`, `plantHip`, `leadHip`, `trailHip`) | 140 to 180 | 110 to 180 |
| elbow angles | 50 to 110 | 20 to 130 |
| foot offsets (`lFoot`, `rFoot`, `leadFoot`) | −0.175 to 0.275 | −0.4 to 0.5 |

The hip bands stop at 180 because the unsigned trunk-thigh angle cannot exceed it
(7.1); the reference-data page's plausibility limits for the five hip metrics stop
there too. The foot band is centred on 0.05 with SD 0.15 (mean = green midpoint, SD =
green width / 3), so overstriding graded on it flags a lead foot above +0.20 torso
heights as mild and above +0.35 as notable (section 8); the reference-data page's
thresholds table uses the same default (`THR_FALLBACK.leadFoot`). The server's copy
in `functions/esformlab-report-data.js` is the same, checked by its parity suite.

Only the green band is used on the page: Within, Above or Below range
(`positionLabel`, inclusive ends), and in Compare, where a change is coloured by
whether session B is closer than session A to the middle of the green band
(`runCompare`). The warn band is returned but never read.

### 9.2 Live ranges

`loadLiveRanges()` (`auth-paywall.js:22-40`) reads three public Firestore documents
at page load (`eflPageReady`), `computed_ranges/male`, `/female` and `/combined`, and keeps each
document's `phases` map. A document that fails to load or does not exist is skipped
without a message; only an unexpected exception logs a warning. Defaults stay in
force for whatever is missing. The sex card's note reads "Live <sex> ranges loaded"
whenever that sex's document exists, whether or not any entry in it is reliable.

Each document is `{sex, sampleCount, lastUpdated, phases}`. Shape, per phase and
metric: `{n, sessions, reliable, mean, sd, median, mad, center, spread, green, warn}`,
where `n` counts values, `sessions` the reference sessions they came from, `center` is
the median, `spread` is MAD × 1.4826 (the sample SD when the MAD is 0),
`green = center ± spread` and `warn = center ± 2 · spread`; entries from fewer than
five sessions carry only `{n, sessions, reliable: false}` (`computeRanges` in
`reference-data/index.html`). Two virtual phases exist: `pooled.leadFoot` (every
`l_foot` and `r_foot` `leadFoot` value pooled, so up to two values per session; each
session counts once in `sessions`) and `arm_drive.nearElbow` (per-session mean of the
two toe-off elbows, or the one present). Documents saved before `sessions` existed
lack it until the next save or `__recomputeRanges()`.

The documents are built on the admin reference-data page from frames chosen there.
Its phase list is the five side phases plus a `peak_kf` phase that esFormLab does not
have and never reads. Nothing front or back is in them; front and back are graded
with the constants in section 8. That page uses esFormLab's side-view test, and a
phase whose frame fails it is listed as an error ("doesn't look like a side view …
Pick another frame") so the session cannot be saved until it is re-picked: such a
frame has no lead, trail, stance or near-arm values, and its raw trunk and foot
values would otherwise reach `computed_ranges`. Its scan warns "Front or back view
detected" only when most scanned poses fail the test, not from the first pose. Its
foot-strike description is esFormLab's ("first fully contacts ground"); its
automatic picker is still the v1 one.

### 9.3 Lookups (`gait-data.js:53-191`)

A live entry counts when it is reliable and rests on at least 5 values and 5
sessions (`eflLiveStats`: robust `center` / `spread` first, else `mean` / `sd`). An
entry without `sessions` (an older document) counts as the fewest sessions its values
could come from: `n` for a per-phase entry, `ceil(n / 2)` for `pooled.leadFoot`
(`eflEntrySessions`, `EFL_POOLED_PER_SESSION`). The reference-data page's thresholds
table reads them the same way (`refEntrySessions`).

| Function | Returns | Live when |
|---|---|---|
| `getRange(phase, metric)` | green and warn bands | a sex is selected and that sex's entry is live. Exception: `leadFoot` at `l_foot` / `r_foot` returns overstriding's pooled baseline as bands (green = mean ± SD, warn = mean ± 2 SD, as `computed_ranges` builds them; `eflGradedBaseline`) |
| `getRangeStats(phase, metric)` | mean and SD for z-scores | same, with the same `leadFoot` exception. Default: mean = middle of the green band, SD = a third of its width (trunk 12.5 ± 5, knees 147.5 ± 18.3, hips 160 ± 13.3, elbows 80 ± 20, foot offsets 0.05 ± 0.15) |
| `getPooledStats('leadFoot')` | pooled baseline for overstriding, `{mean, sd, source, scope, n}` | in order: the selected sex's `pooled.leadFoot`; the `combined` document's `pooled.leadFoot` (so a user who skips the sex step still gets the reference data); the selected sex's live `l_foot` / `r_foot` entries, averaged (documents from before the pooled section); else the default. `scope` is `'male'`, `'female'`, `'combined'` or `'default'` |
| `getCombinedStats('arm_drive', 'nearElbow')` | baseline for arm angle, with `scope` | the `combined` document's entry is live (no sex needed); else falls back to `getRangeStats` (scope the selected sex, or `'default'`) |

So the foot-strike lead-foot row's label, symbol and (in the PDF) bell curve use the
baseline overstriding is graded on, and "Above range" there is exactly a mild or
worse grade; every other row keeps its own range. With no sex selected, overstriding,
that row and the arm-angle baseline use the combined data when it is live, everything
else uses defaults, and hip drop and knee valgus use the lower (non-female)
thresholds. The server's `makeHelpers` follows the same order (10.3).

---

## 10. Report, save and PDF

### 10.1 On-screen report (`report-render.js`)

`renderReport(issues)` draws the six cards from the issues object and the copy in
`REPORT_DATA`; without a front clip it leaves the arms-crossing card out and draws
five. Only the known severities count as a finding (`eflIssueFound`); saved documents
are user-written. Display-only helpers decide wording:

- Which checks were measured (`eflIssueMeasured(key, issue, phases)`,
  `report-render.js:68-147`), one rule shared by the screen, Compare and both server
  PDFs (`issueMeasured` in `functions/esformlab-report-data.js`, pinned on 2,500
  random cases by its suite):
  1. a result whose `measured` is a boolean is believed (every result from
     `detectIssues` since this round has one);
  2. a detected result was measured;
  3. an older result without the flag is inferred from the phases, read the way
     `detectIssues` reads them (`eflInferMeasured`: no side metrics from a phase with
     `sideView === false` or `noPose`; arms crossing needs a finite wrist reading per
     arm; overstriding a foot value per side; torso a finite trunk; arm angle an
     elbow at a toe-off; knee valgus the legs named in `views`, else, for results
     saved before the back-view fallback, the front frames only);
  4. with no phases map at all the stored result stands (measured).
  A check that was not measured shows "Not measured" and "This check couldn't run —
  <its frames> had no usable measurement." instead of "Clear". `eflCheckMeasured(key,
  issue)` applies it to the page's `phases`. Per side, `eflIssueSideMeasured` reads
  the result's `sideMeasured` (arms crossing) or infers it the same way.
  `eflCheckInputs(key)` names the frames: knee valgus reads "the front and back
  mid-stance frames", and without a front clip hip drop and knee valgus read "the
  back mid-stance frames". A knee-valgus result with no `views` (saved before the
  back-view fallback) also makes the front/back table's subtitle leave out the
  back-view clause. So an older saved session can now show "Not measured" where it
  showed Clear, mainly arms crossing on front frames with no wrist reading.
- The side tag (`eflSideTagText(issue, sideMeasured)`): "Both sides" / "Both arms";
  "Left side only" / "Right arm only" only when the other side was measured; else
  "Left side · right not measured", "Right arm · left not measured" and so on. Fixed
  words only, never stored text.
- `eflPhaseUsable(def)` (`:58-63`): a phase is usable when it is not `noPose` and has
  metrics (and, for side phases, `sideView !== false`). The count of unusable
  phases among the session's phases feeds the anomaly banner, which only a user
  without a pass sees (4.9): with nothing flagged it reads "Your scan is incomplete —
  N of 9 phases have no usable frame", or, with every phase usable but a check
  unmeasured, "… N of 6 checks couldn't be run"; with findings it appends "Note: N of
  9 phases have no usable frame" or "Note: N of 6 checks couldn't be run". Both say
  "of 7" / "of 5" without a front clip.

When nothing is flagged and at least one rule is "Not measured", the cards are
headed "N of 6 checks couldn't be run" ("N of 5" without a front clip) instead of
"No major gait-pattern flags detected".

Stored values never reach the HTML as text: the side-tag noun, the stance side, the
torso cue key and the severity are whitelisted at the sinks, and numbers must be
finite numbers (`eflNum` is strict: `typeof number` and finite). Saved documents are
also cleaned when they are loaded (4.10).

`buildSummaryTable()` and `updateSummaryCol(key)` (`:493-524`) fill the side-view
table from each phase's `metrics`; a phase with `sideView === false` reads "side view
needed" in every relevant row. `renderFrontBackTable()` (`:419-466`) fills the
front/back table from `frontBackMetrics`. The stance-side row shows the side measured
from the frame when there is one, else the side in the phase's name. Without a front
clip the table has only the two back columns, no wrist-crossing rows, and the title
"Back view measurements". Both tables number their column headers with `eflPhaseNum`.

### 10.2 Save

`saveAnalysis()` (`saved-analyses.js:225-260`) writes the document described in
section 11.1, built by `eflBuildAnalysisDoc` (`:153-192`), the same builder the
pre-checkout autosave uses. It stores `lastIssues` as they stand (kept current by
`eflRefreshIssues`, 4.7), or a fresh `detectIssues()` when no report has been built.
Side phases record `sideView`; a phase with no pose keeps its time but no readings and
a `null` quality. Keypoints, frames and scan internals are not saved, which is why a
saved session cannot be re-inspected. The pre-checkout autosave additionally keeps
the phase frames in this browser only (11.2).

### 10.3 Report PDF

Client (`downloadReport`, `index.html:3536-3620`) sends to the callable
`generateFormReport` in `us-central1`:

```
{ athleteName, sessionName, sessionDate, selectedSex,
  phases: { [phaseKey]: { metrics, sideView? } },  every phase with truthy metrics
        or { frontBackMetrics }                    a phase that has only those (saved front/back)
                                                   sideView: side phases, when it is a boolean
  lastIssues,
  images: { [phaseKey]: 'data:image/jpeg;base64,…' },
  noFront }                                 true when the session has no front clip
```

`athleteName` and `sessionName` are the same string: the saved session's `name` when
a saved session is on screen, otherwise the save form's name field (possibly empty).
`sessionDate` is the saved session's `date`, otherwise the save form's date, otherwise
today's local date. In a live session the front and back phases' `metrics` is their
`frontBackMetrics` object (7.4), so they are in `phases`; side phases send their full
`metrics`, raw keys included, and `sideView` (`eflPhasePayload`, `index.html:3520-3531`).
Images come from `capturePhaseImages()` (`:3484-3515`): for each phase with
`detected` and `kps` whose clip has a frame size, the committed frame with the pose
drawn over it (`drawPose` with the clip's view), scaled to at most 640 px wide, JPEG
quality 0.62; for a phase whose clip is not loaded, and always in a saved session's
view, the frame kept in this browser for that session, if any (4.11). The page sends
`tzOffsetMin`, so "Generated" is the user's local date.

Server (`functions/index.js:1360-1447`): rejects unauthenticated callers; requires
`verifyActivePass` (`:1301-1349`: an esFormLab pass payment in
`customers/{uid}/payments` within 90 days, `users/{uid}.features.esFormLab`
or a future `formAnalyzerPassUntil`, or an active or trialing Premium coaching
subscription); requires `lastIssues` to be an object; accepts `selectedSex` only as
`male` or `female`; trims `sessionName` and `athleteName` and cuts each to 120
characters (`cleanTitle`); copies `phases` and `lastIssues` with own keys only and no
`__proto__`, `constructor` or `prototype` key (`plainCopy`); keeps `sessionDate` only if it matches
`YYYY-MM-DD`, otherwise uses none (neither is rejected); keeps an image only under a
phase key the PDF draws, and only a `data:image/jpeg` strict base64 string of at most
400,000 characters whose bytes are a JPEG (FF D8 FF, a baseline, extended or
progressive frame header, 1 or 3 components) of at most 1920 px a side
(`functions/report-images.js`; jsPDF goes by the bytes, so a PNG, GIF or BMP labelled
JPEG would be decoded to raw pixels); any other image is left out without an error;
reads the three `computed_ranges` documents itself (`fetchLiveRanges`, each on
its own as the page does: one that fails to load or is missing stays on the
defaults, the others are used), plus the male and female `sampleCount` for the
cover line; renders with `functions/report-renderer.js`, whose
cover line and bell-curve note come from `referenceText` (the selected sex's elite data
or the general default ranges, then each measured check graded on another baseline:
overstriding, arm angle);
returns `{pdfBase64, filename}`, the filename being
`esformlab-report-<name slug>-<sessionDate or generated date>.pdf`. It writes
nothing.

`noFront` counts only when it is `true`; older clients omit it and get the
three-clip PDF. With it the renderer leaves out arms crossing (the row and its words
in the all-clear sentence), shows only the back columns of the front/back table under
the title "Back-view measurements" with no wrist rows, and skips front frames.

The renderer's tables and rules live in `functions/esformlab-report-data.js`, which
has no dependencies: `DEFAULTS` (hip bands to 180, the foot band centred on 0.05 with
SD 0.15), `METRIC_BIO` (the page's hip descriptions word for word), `PHASE_DEFS`
(foot strike "Left foot first fully contacts ground"), `METRIC_ROWS`,
`PHASE_METRICS`, `MIN_N`, `REPORT_DATA`, `makeHelpers(liveRanges, sex)` (the range
lookups in the page's order, including overstriding's pooled baseline for the
foot-strike lead-foot row and its bell curve, 9.3), the measured rule
(`issueMeasured`, 10.1), `sideTagText`, the issue and phase clean-up (`cleanIssues`,
`cleanSavedPhases`, the same rules as the page's `eflSanitizeSavedDoc`), and
`reportSummary`. `functions/esformlab-report-data.test.js` loads the page's
`gait-data.js`, `gait-engine.js`, `report-render.js` and `saved-analyses.js` in a node
`vm` and checks that the server's copies agree: the tables, the range helpers per
baseline with label and grade parity, the measured rule, the side tag, the clean-up
and the Compare verdicts; with jsPDF installed it also renders both PDFs. Change the
page and this module together. `report-renderer.js` requires the module, so it must
ship with `functions/`.

What the form PDF does with them (`renderReport`, `functions/report-renderer.js`):

- every check is classified by `reportSummary`: Notable, Mild, Clear, or NOT
  MEASURED (a grey badge) with "This check couldn't run: <inputs> had no usable
  measurement.", the inputs worded as on the page ("the back mid-stance frames"
  with no front clip);
- the all-clear headline only when nothing was found and every check ran; when
  nothing was found but some could not run, the headline is "N of M checks couldn't
  be run", saying the checks that ran found no clear issues but this is not a clean
  result yet;
- the side tag says "only" only when the other side was measured (`sideTagText`);
- a side phase with `sideView === false` gives no side metrics (`sideMetricsIn`):
  not graded, no bell curves, "not side view" in its column header (the table's
  intro explains the mark), and "Not a side view: angles not used" under its
  captured frame.

`functions/index.js` itself is unchanged by this: the payload's `phases` pass
through to the renderer.

### 10.4 Comparison PDF

Client (`downloadComparisonPDF`, `saved-analyses.js:968-1016`) sends `{idA, idB,
tzOffsetMin}` (plus `ownerUid` when an admin is acting as another user) to
`generateComparisonReport`. The server checks the pass, rejects a missing or equal
pair, uses `ownerUid` only when the caller is the admin (anyone else gets their own
uid), reads both documents from `users/{ownerUid}/analyses` (not-found if either is
missing), reads the `computed_ranges` documents (the same `fetchLiveRanges`), and renders with
`functions/comparison-renderer.js` (`functions/index.js:1457-1516`). The filename is
`esformlab-comparison-<dateA>-vs-<dateB>.pdf`. It writes nothing. The renderer leaves
the arms-crossing row out when either document has `noFront: true`. Its verdicts come
from `compareRows` in `functions/esformlab-report-data.js`, the same rule as the
page's Compare (4.10): a check missing from or not measured in either session reads
"Not measured" with no Improved / Worsened, and torso flagged both times the other way
reads "Changed". A side phase saved with `sideView: false` shows no values
(`savedSideMetrics`). The cards cut each document's `name` to 200 characters and a
`date` that is not `YYYY-MM-DD` to 40, and show `sex` only as `male` or `female`, as
the page's `eflSanitizeSavedDoc` does. In both PDFs a metric's side label prints only
as `(L)` or `(R)` (`metricSideLabel`).

---

## 11. Data written and read

### 11.1 Firestore

| Path | Operation | By | Where |
|---|---|---|---|
| `computed_ranges/{male,female,combined}` | read | every visitor (public read) | `auth-paywall.js:19-37` |
| `users/{uid}` | read `gender` | signed-in user | `auth-paywall.js:40-55` |
| `users/{uid}/analyses/{autoId}` | add, list by `createdAt desc`, delete | the user; the admin on the user's behalf (never the pre-checkout autosave, which refuses while acting) | `saveAnalysis`, `loadAnalysesList`, `deleteAnalysis` (`saved-analyses.js`); `autosaveAnalysisForResume` (`auth-paywall.js`) |
| `accessCredits` where `uid == uid` | listen | signed-in user, never while acting (section 12.5) | `eflWatchCredits` (`access-codes.js`) |
| `phase_labels/{autoId}` | add | admin only | `index.html:2347-2367` |
| `notifications/{autoId}` | add | signed-in user | `index.html:3431-3438` |

Pass state is read by `shared/site.js` from `users/{uid}` and
`customers/{uid}/payments` and `/subscriptions`; esFormLab only consumes
`esLabs.getPassState()`.

Saved session, `users/{uid}/analyses/{autoId}`:

```
name        string, the session name (autosaves: the name typed on the save form,
            else 'Session YYYY-MM-DD'; older autosaves 'Pre-checkout autosave')
date        'YYYY-MM-DD', user-entered (autosaves: the save form's date, else the
            local date at checkout)
createdAt   server timestamp
sex         'male' | 'female' | null
noFront     true | false          true when the session had no front clip; absent on
                                  documents saved before the front clip was optional,
                                  which are three-clip sessions
issues      { overstriding, hipDrop, armsCrossing, torsoPosition, armAngle, kneeValgus }
            each { detected, severity, details, measured, sideSev?, sideTagLabel?,
                   cueKey?, sideMeasured?, views? }
              measured      true | false; absent on documents saved before 2026-11-21
                            (then inferred from phases, section 10.1)
              sideMeasured  armsCrossing: { L: bool, R: bool }
              views         kneeValgus: { L, R }, each 'front' | 'back' | null; absent
                            on results saved before the back-view fallback, which
                            report-render.js reads as front-only
            (no armsCrossing when noFront is true)
phases      { [phaseKey]: {
                t                 seconds
                detected          true
                sideView          side phases: true | false (false = the frame failed
                                  the side-view test; readers use none of its angles);
                                  absent on older documents, read as true
                metrics           side phases only: that phase's relevant metric keys
                frontBackMetrics  front/back phases: the full object from section 7.4,
                                  including hipDropRef on documents saved since
                                  2026-11-21
                quality           'strong' | 'fair' | 'weak' | null
            } }                   phases with detected false are omitted, and the
                                  front phases when noFront is true; a phase with no
                                  pose keeps t and detected, no readings, quality null
autosave    true                  pre-checkout autosaves only
detector    'v2' | 'v1'           the detection that found the phases ('v1': an admin's
                                  ?detector=v1 scan); absent on documents saved before
                                  2026-12-25; not part of the access-code fingerprint
```

Save and the autosave build the document with one builder (`eflBuildAnalysisDoc`),
which strips `undefined` values and writes `noFront` as `eflNoFront === true`, so it is
always a boolean. Readers clean every document before use (4.10), so a field of the
wrong type reads as missing.
Rules: the owner can read and write; the admin uid can read and write
(`firestore.rules.txt:99-106`).

Admin label, `phase_labels/{autoId}` (rules: admin only,
`firestore.rules.txt:65-71`):

```
sessionId     random id generated once per page load
phase         phase key
videoView     'side' | 'front' | 'back'
videoW/H      stored frame size (the keypoints' pixel space)
videoDur      clip duration
autoPickedT   the phase's time when the inspector was last opened on it
t             the labelled frame's time
kps           17 keypoints
metrics       metrics object or null (raw and functional keys, or the section 7.4 object)
isCorrect     true for the chosen frame, false for its neighbours
userUid, userEmail, createdAt
actingAsUid   only while the admin acts as an athlete: that athlete's uid
```

`userUid` and `userEmail` are the labeller, the signed-in admin (`esLabs.realUser`, as on
reference-data), also while acting as an athlete (`eflLabelAuthor`). The athlete's email
is never stored; their uid is kept as `actingAsUid` only so that `adminDeleteUser` deletes
the labels with their account (it also deletes older labels whose `userUid` is theirs, from
before this field).

Feedback, `notifications/{autoId}`:
`{recipientUid: <admin>, type: 'bug_report' | 'contact', message, senderUid, read: false, createdAt}`.
`message` is `[Bug] from <name or email> (esformlab): <text>` (or `[Contact]`), with
the sender taken from `esLabs.user`, the acting-as athlete when the admin is acting.
Rules require an authenticated sender whose uid matches `senderUid`, except that the
admin may send anything (`firestore.rules.txt:194-216`). The two footer buttons that
open the form show to everyone; a signed-out visitor's message goes out with
`senderUid: 'anonymous'`, the rules reject it, and the form shows "Failed to send.
Try again."

### 11.2 Browser storage and globals

| Key | Kind | Meaning |
|---|---|---|
| `esl-theme` | localStorage | `'light'` selects the light theme (written by `shared/site.js`) |
| `esfl-tour-done` | localStorage | `'1'` once the tour has ended in any way; per browser, not per account |
| `esformlab_resume_id` | localStorage | id of the session to reopen after returning from checkout; `esLabs.signOut()` on any page removes it |
| `eflAccessCode` | localStorage | `{code, at}`: the code from a `?code=` link, for 30 days (12.5); `esLabs.signOut()` on any page removes it |
| `eslActAs` | sessionStorage | the athlete the admin is acting as, per tab (written by `shared/site.js`; honoured only for the admin) |
| `window.__eflSavedThisRun` | global | the id of the document holding this run, set by Save and by the pre-checkout autosave; `false` after any change to the analysis (`eflAnalysisChanged`, 4.7), after `resetApp`, and when that document is deleted. Suppresses the "hasn't been saved" confirm when opening a saved session (the New analysis confirm ignores it) and lets the autosave reuse the document |
| `window.eflSavedFrameImages` | global | `{docId, images: {phaseKey: dataURL}}` for the saved session on screen when this browser kept its frames, else `null`; read by `capturePhaseImages` only while `docId` is `currentSavedId` |
| `eflClipSwapped` | global | `{side, front, back}`: which clips' left/right labels are reversed (Swap L/R, 4.6); cleared by a new scan, Re-scan, New analysis and a cancelled scan |
| `esformlab-local` / `frameSnapshots` | IndexedDB | the phase frames the pre-checkout autosave kept, so the PDF after checkout has them. Key `uid + '/' + docId`, value `{images, savedAt}`; only phase keys with JPEG or PNG data URLs. Never uploaded. At most 5 kept (the oldest beyond 5 are pruned on each write) and none older than 30 days (an older one is deleted when read). Deleted with its session; all cleared on a change of user while the page is open (4.1); and once auth resolves on each page load, every other account's are deleted (all of them when signed out; while acting as an athlete, the admin's own are kept), so an expired session does not leave them; `esLabs.signOut()` on any page also deletes the whole `esformlab-local` database (best effort, `shared/site.js`). Any IndexedDB failure only means no snapshot, never a blocked checkout or session (`saved-analyses.js:256-400`, `auth-paywall.js:92-104`) |
| `eflBookAt` | global | when Book was pressed on the sign-in screen, in this page only; used once by the next sign-in within 30 minutes, which asks before opening the session checkout (4.1) |
| `window.__eflLiveSex` | global | the live sex choice while a saved session is on screen |
| `currentSavedId` | global | id of the saved session on screen, else `null`; picks the PDF's name and date and is the session resumed after checkout |
| `eflNoFront` | global (`gait-data.js`) | `true` when the session on screen has no front clip; set at Analyze and at the start of every scan from the upload, from `noFront` when a saved session opens, `false` after `resetApp` (section 5.7) |
| `phaseLabels` | global | per phase, the admin labels written this page load (`{good: [], bad: []}`), behind the panel count and the card chip |
| `SESSION_ID` | global | one random id per page load, written into admin labels; not regenerated by re-scan or reset |

### 11.3 Cloud Functions called

`generateFormReport` and `generateComparisonReport`, both callable, region
`us-central1`; for the admin, `sendEventReport`, and from the sign-in screen, `accountSetup` (12.4). Checkout goes through `esLabs.startPassCheckout` in `shared/site.js`.

---

## 12. Admin-only features

"Admin" is `esLabs.isAdmin()`: the real signed-in uid equals `ADMIN_UID`
(`shared/site.js:59`, `:1893`). It stays true while the admin is acting as another
user.

### 12.1 Frame labelling

The inspector shows an "Admin label" panel with one button, "✓ Correct frame
(auto-saves 6 neighbors as bad)", and a count "N good · M bad"
(`index.html:513-519`, `:2295-2305`).

One click (`labelCorrectFrame`, `index.html:2615-2695`) writes up to seven documents
to `phase_labels` in the production database:

1. The displayed frame as `isCorrect: true`. Its pose and metrics are reused from the
   phase when the displayed time is within 5 ms of the last time posed in the
   inspector (`epPoseFreshAt`: the phase's time at open, or the last Analyze) and the
   phase has both `kps` and `metrics`; otherwise the frame is posed fresh
   (`analyzePoseAtT`: Thunder under v1, the scan's cached pose under v2; no weak
   retry; relabelled when the clip is swapped; metrics with the clip's hints). If no
   pose is found the click aborts and writes nothing.
2. The frames 3, 2 and 1 stored frames before and after it, each posed fresh and
   written as `isCorrect: false`. A neighbour with no pose, or later than 10 ms
   before the clip's end, is skipped; the status line reports "Saved S/7 frames",
   adding "(F failed)" when any were skipped.

Each document carries `autoPickedT`, the phase's time when the inspector was last
opened on it. That is the scan's pick only if the frame has not been corrected and
the inspector reopened since.

Side effects of a click: the displayed frame is committed to the phase (`t`,
`analyzedT`, `kps`, `metrics`) and the card's time label changes. When that frame was
posed fresh, the phase is also marked `detected` (no longer `noPose`), measured again
as Analyze would (`eflMeasurePhase`: side-view test, functional metrics,
`frontBackMetrics`), and its card, the side summary, the report (if built), the saved
flag and the Complete bar are updated. When the phase's own pose was reused, nothing
else changes, because the phase already held that frame. Near a clip's ends the
neighbour offsets clamp, so a neighbour can be the same frame as the correct one and
is still written as incorrect. The card gets a small chip, `Ng/Mb` shown in
capitals.

The admin reference-data page writes to the same collection with
`source: 'reference-data'` and reads it for a frame-selection diagnostic that
compares `autoPickedT` with the correct `t` per session and phase
(`reference-data/index.html:1015-1029`, `:1169-1188`).

### 12.2 Acting as another user

When the admin acts as an athlete, `currentUser` is the athlete (`index.html:778`),
so My Sessions, saves and deletes use the athlete's `analyses` collection, the
profile read takes the athlete's `gender`, admin labels and feedback carry the
athlete's uid (11.1), and the comparison PDF request adds `ownerUid`. "Unlock pass"
is refused before anything is written (4.9), so no autosave, frame snapshot or
checkout happens in the athlete's name. The athlete's documents are cleaned before
the admin's tab renders them (4.10), so a document the athlete wrote cannot run
script with the admin's sign-in. Starting or stopping act-as changes the effective
user, so an open esFormLab page reloads (4.1); a page loaded while acting keeps only
the athlete's and the admin's own frame snapshots (11.2). The act-as choice is kept per tab in
sessionStorage (`eslActAs`). `isAdmin()` and the pass state still follow the real
account.

### 12.3 PDFs

The server treats the admin uid as always holding a pass
(`functions/index.js:1302`). The page has no such rule: `esLabs.getPassState()`
(`shared/site.js:417-451`) unlocks the report only from a Premium coaching
subscription, `features.esFormLab`, a future `formAnalyzerPassUntil` or a paid pass
on the real account. Without one of those the admin sees the paywall, whose blur
(`pointer-events: none`, `esformlab.css:59-62`) also covers the report's two PDF
buttons; the comparison PDF button is outside it and the server accepts the call.

### 12.4 Event reports (`event-report.js`, `sendEventReport`, `accountSetup`)

For form analysis at events: the coach analyses a runner on their own device and
hands the report over. Nobody signs in on the coach's device: the runner gives only
their email.

After Complete analysis, the save section shows a card, "Event: send this report to
the runner", to the real admin only (never while acting as someone;
`eflEventUpdateCard`). It has an optional event name, kept in
`localStorage.eflEventName` for the next runner, and a Send to runner button. The
button opens a dialog written for the runner: an optional name for the report, the
email, and the email again (they must match: a typo would send someone's report to a
stranger). The fields are cleared when the dialog closes.

The device stays signed in as the admin while the runner holds it, so:

- the dialog is opened not dismissable: Escape does nothing (only its ✕ or Done
  close it; a click on the backdrop never closed it);
- it shows the grading sex, "Graded as: Female", "Male" or "not set (general
  defaults)" (`eflEventGradedText`), with a line asking the runner to have the coach
  change it before sending. The admin's own profile sex is never preselected
  (section 4.1, step 5), so the sex is what the admin picked at Step 1;
- its Terms and Privacy Policy open inside the dialog (`eflEventShowDoc`), in an
  `<iframe sandbox>` with nothing allowed: no scripts (so no nav and no sign-in), an
  opaque origin (no access to the admin's stored session), no popups or new tabs, and
  no navigation of the page itself. Close (or closing the dialog) empties it;
- once the server has saved the session to the runner's account, Send refuses that
  analysis ("This analysis was already sent": `eflEventState.sentPhases`, the
  `phases` object, which every scan replaces). When the email went out, closing the
  dialog clears the analysis without asking (`eflEventClearAnalysis`:
  `startNewSession({ noConfirm: true })`) and sets the grading sex back to unset; on
  phones and tablets that is the reload New analysis does there, and the sex is left
  alone, as the reloaded page starts unset. When the email did not go out, the
  analysis stays until Download the PDF has been tapped (the done text says so), so
  Done before the download loses nothing: the admin can still make the page's own
  PDF. After the download, Done clears it as above. The downloaded PDF stays in the
  device's downloads, where a later runner could open it.

The ✕ before a send, and the browser itself (address bar, other tabs, back), still
reach the admin's signed-in page: the coach should not leave the device with the
runner.

The page captures the phase images (as for the PDF) and calls `sendEventReport`
with the admin's auth, sending the email, the runner name, the event name, the save
form's date, the PDF phases (`eflPhasePayload`), the saved phases
(`eflBuildSavedPhases`), the issues, `noFront` and the images. The server
(`functions/index.js`, helpers in `functions/event-report.js`):

1. refuses anyone but `ADMIN_UID` and anything that is not one plain email address;
2. renders the PDF titled with the typed name (untitled without one), before
   writing anything;
3. finds the Firebase Auth account for the email, or creates one with only the
   email (unverified, the typed name if any): no password and no Google link, so
   nobody can sign in to it until it is set up. The admin's own account and a
   disabled account are refused;
4. creates `users/{uid}` if missing (the coaching page's first-sign-in fields plus
   `signupSource: 'esformlab-event'` and `signupEvent`), which also runs
   `onUserSignup`; an existing doc is left as it is;
5. saves the session to `users/{uid}/analyses`, named after the event (else
   "Running form analysis"), cleaned with `cleanSavedPhases` / `cleanIssues`, with
   `source: 'event'`;
6. emails the PDF over the form-session SMTP mailbox (`SMTP_*` in
   `functions/.env`). While the account has no sign-in ("pending":
   `providerData` empty) the email has a "Set up your account" link to
   `/esformlab/?setup=1&email=…`; a set-up account's email says to sign in.

It returns `{ email, name, newAccount, pending, analysisId, emailed }`, plus the PDF
when `emailed` is not `sent` (`failed` or `not_configured`), so the dialog can offer
Download the PDF. On an error the form stays filled and Try again resends. The
account gets no pass: on the site the report is behind the paywall like any
account's.

**Setting up the account** happens on the shared sign-in screen (`shared/site.js`,
so on every page with a gate; gear testers use it too, docs/gear-testers.md). Its setup
panel says an account is waiting for that email with no password yet, and offers Continue with Google (with
the email as Google's login hint) or "Email me a link to set a password". It opens:

- from the report email's link: the gate reads `setup` and `email` from the URL,
  removes them from the address bar, and asks `accountSetup` whether the account is
  pending; if not (already set up, or unknown) it opens the email form in Sign in
  mode with the email filled in;
- after a failed email sign-in (`wrong-password` / `invalid-credential`) or a
  sign-up refused with `email-already-in-use`: the gate asks `accountSetup` before
  showing the usual message, and shows the panel instead when the account is
  pending.

`accountSetup` (callable, no sign-in; the gate calls it with `fetch`, so pages without
the Functions SDK can use it) returns `{ setup: true }` only for a pending account and
`{ setup: false }` for anything else, unknown emails included. With `send: true` it
also emails a Firebase password link for a pending account (continue URL
`/esformlab/`; the link works for one hour), at most one a minute per account.
The time of the last link is in `setupLinks/{id}`, `id` a SHA-256 of the cleaned
email (`setupLinkKey`), checked and written in one transaction: calls made together
send one link, and the throttle holds for an account with no users doc. Only the
server reads it (the rules' catch-all denies every client). When it could not send
(`failed`, `not_configured`), or the call itself failed (`error: true`: a failed
lookup, a server error, no network), the page sends Firebase's own password-reset
email instead. When the call takes over 20 s, the page sends nothing more and asks
the runner to check their inbox first, since the server's link may still arrive.

Checked in the Auth emulator (not in production): an account with only an email
refuses password sign-in with `INVALID_PASSWORD` and sign-up with `EMAIL_EXISTS`; a
Google sign-in for that email, Gmail or not, lands on the same account (same uid)
and adds Google to it; a password link sets a password on it. Production can be
stricter for non-Gmail addresses (`account-exists-with-different-credential`); the
panel then points to the password link. The question the panel answers ("is this
email's account waiting to be set up?") can be asked by anyone, so it tells them
that the email got an event report; it says nothing about any other account.

### 12.5 Access codes (`access-codes.js`, `functions/access-codes.js`, `/admin/codes/`)

A code the admin makes gives a signed-in account one free full report: one analysis
of the user's choice, its on-screen report and its PDF. It is not a Stripe coupon:
the pass unlocks on a succeeded payment for the pass price, a 100%-off Checkout
makes no payment, and Stripe has no "one analysis". So it is a fourth entitlement,
beside the paid pass, the admin grant and Full Access, and much narrower.

**Data** (all written by Cloud Functions with the admin SDK; `firestore.rules.txt`):

```
accessCodes/{CODE}            code, note, maxRedemptions, redeemBy (timestamp),
                              active, redemptions, spent, createdAt, createdBy,
                              lastRedeemedAt. No client access.
accessCredits/{CODE}__{uid}   uid, code, redeemedAt, expiresAt (redeemedAt + 30 days),
                              spentAt, analysisId, analysisIds, fingerprint.
                              Read: its owner only. Write: nobody.
accessCodeAttempts/{uid}      failures: [ms, ...] in the last 30 minutes. No client access.
```

The doc id `{CODE}__{uid}` is what makes one redemption per account per code. Codes
are stored upper case; what the user types has its spaces dropped and is upper-cased
(3 to 32 letters, digits, hyphens). Generated codes are 8 characters without
look-alikes (no 0/O, 1/I/L). A code the admin types is at least 8 characters too
(`NEW_CODE_MIN`, `createCode`). Free accounts are easy to make and the throttle
below is per account, so a short code can be swept: 3 characters of [A-Z0-9-] are
37^3 = 50,653 codes, which about 176 fresh accounts can try in a day at six tries
per half hour each; 4 characters are 1.9 million, 8 are 37^8 (3.5 trillion). A
shorter code made before the minimum still redeems: it can still be swept, so turn it
off and make a new one. Length does not protect a word or a name: a podcast's name
is a likely guess at any length, and a generated code is the safest. There is no
limit for every account together: it would let anyone with a few free accounts
block the right code for every listener. `adminDeleteUser` deletes an account's
credits and failed tries; the code's counts stay.

**Callables** (`functions/access-codes.js`, exported from `index.js`):

- `redeemAccessCode({ code })` → `{ status }`: `redeemed` (with `code`,
  `expiresAt`), `has-access`, `wrong`, `expired` (past `redeemBy`, or turned off),
  `full`, `already-redeemed`, `throttled` (with `retryAfterSec`). A caller with a
  pass, grant or Full Access gets `has-access` before the code is looked at and uses
  nothing. The throttle check, the code and credit reads, the cap check and the
  writes are one transaction: concurrent redemptions cannot pass
  `maxRedemptions`. `wrong`, `expired` and `full` count as failed tries; six in 30
  minutes and the account waits until the oldest leaves the window.
- `spendAccessCredit({ analysisId })` → `{ status }`: `spent`, `unlocked`
  (a spent credit already holds this doc or this analysis; nothing is spent),
  `has-access`, `no-credit`; with `code` and `fingerprint` for the first two.
  `analysisId` is one of the caller's saved analyses (`not-found` otherwise;
  `failed-precondition` without a report). The credit spent is the unspent, unlapsed
  one that lapses first; the code's `spent` count goes up in the same transaction.
- Admin only: `adminCreateAccessCode({ code?, redeemBy, maxRedemptions, note })`,
  `adminListAccessCodes()` (per code: redeemed / max, spent, waiting to be used,
  lapsed unused), `adminSetAccessCodeActive({ code, active })`. Off stops new
  redemptions; credits already redeemed stay usable until they lapse.

**What a credit unlocks.** Users can write their own `users/{uid}/analyses` docs, and
`generateFormReport` renders from its request payload, so neither is trusted. When a
credit is spent the server reads the saved doc and stores a SHA-256 fingerprint of
its report content on the credit. `generateFormReport`, for a caller without a pass,
takes the same fingerprint of the request payload and renders only when a spent
credit of the caller holds it (`creditUnlocks`); otherwise the same
`permission-denied` as before. Pass holders, grants, Full Access,
`generateComparisonReport` and `sendEventReport` are unchanged.

The fingerprint (`canonicalAnalysis`) is the same for the live analysis, its saved
doc and the doc reopened, though their shapes differ: side phases keep only the
finite values of their relevant `METRIC_ROWS` (the live page sends every metric and
the side labels; a save keeps the relevant ones) and `sideView !== false`;
front/back phases keep the finite readings, `stanceSide` and `hipDropRef` from
`frontBackMetrics` or `metrics` (live pages carry them in both); phases without
readings, and front phases when `noFront`, are left out; issues are `cleanIssues`'.
Names, dates, frame times and images are not part of it. A changed angle, finding,
grading sex or side-view verdict is a different analysis.

A spent credit keeps only that hash, so the canonical form is a contract with every
credit already spent: a change to it, or to what it reads from
`esformlab-report-data.js` (the phase metrics, `cleanIssues` and its 500-character
cap, the front/back keys), stops each spent credit unlocking its PDF. Both
access-codes suites check three made-up analyses against hex values pinned in
`functions/access-codes-pins.js`, page and server. Never update a pinned hex to make
them pass: keep `v: 1`, add the new form as `v: 2` beside it, and migrate the
credits (or check both versions in `creditUnlocks`) before the change ships.

**On the page** (`access-codes.js`):

- `/esformlab/?code=XXXX`: the code goes to `localStorage.eflAccessCode` (30 days)
  and off the address bar, so it survives sign-in, sign-up and a Google redirect. A
  sign-out on any page forgets it (`esLabs.signOut`, `shared/site.js`), so the next
  person at the browser isn't offered it. One
  toast says it is saved (signed out: sign in first; with a pass: not needed, and it
  is forgotten). The paywall's code field is filled with it.
- The paywall's code field ("Have a code?") is open by default for everyone the
  report is locked for, whatever way they came in. It starts folded only while a
  free report is on offer (the offer is the next step), unless a code from a link
  is waiting; "Have a code?" opens or folds it by hand.
- Redeem shows the server's answer under the field. It is refused while acting as
  someone (`esLabs.requireNotActing`), and the stored code is forgotten after any
  final answer (not after `throttled` or a network failure). A code the server
  could never know (not 3 to 32 letters, digits or hyphens, `eflCodeFormatOk`) is
  not sent: the field says what a code is, and no try is used.
- The page watches the user's own `accessCredits` (never while acting: the admin has
  access and may not read them). With an unspent, unlapsed credit the paywall card
  starts with "Your free full report … Use my free report on this analysis". After a
  confirm, the live analysis is saved as the checkout's autosave saves it (frames
  kept on the device for the PDF), and `spendAccessCredit` gets that doc's id.
- `eflReportUnlocked()` (used by `applyPaywallState`): the pass, or a spent credit
  whose `analysisIds` holds the saved doc on screen or whose `fingerprint` equals the
  page's fingerprint of the report on screen (`eflCurrentFingerprint`: the same
  normalising and SHA-256 in the browser, over what `downloadReport` sends). So a
  second Complete analysis, a second save and the reopened session stay unlocked, a
  changed analysis locks again, and the screen unlocks exactly when the PDF would
  render. Like the pass, the on-screen blur is client-side; the PDF is the server's.
- Compare, its PDF and every other analysis follow the pass only.
- Counts: `code-redeemed` and `code-spent` with `{ code }` (docs/analytics.md).

**Admin page** `/admin/codes/` (linked from Manage Users): make a code (typed or
generated, redeem-by date to the end of that day in the admin's time, most
redemptions, note), copy its `/esformlab/?code=` link, and the list with redeemed /
max, spent on a report, waiting to be used, lapsed unused, status and Turn off / on.

Redemptions of one code all update one `accessCodes` doc in a transaction; Firestore
sustains about one write a second per document and retries contended transactions,
which is plenty for an announcement but would queue a burst of hundreds in the same
second.

---

## 13. The contract between detection and the rest of the page

"Detection" here means the code that turns the frame stores (three, or two without a
front clip) into a time and a
`detected` flag per phase: the scan part of `autoScanAll`, `findPhases`,
`refineLegPlateau`, `scanBestStanceFrames` and `applyStanceFrame`
(`index.html:1512-2230`). Nothing in that range reads sign-in, pass or admin state.
Its only environment branches are `IS_MOBILE_RUNNER` and one `isViewingSaved` check
before the tour.

This section describes the v1 code. v2 (`scan-v2.js`'s `autoScanAll`) keeps the same
contract with the page: it is given the same inputs (plus `eflClipRoll` and
`uploadedFiles`), writes the same fields and DOM, and hands off in the same order. The
differences: every detected phase's `kps` is the tracked pose of its frame in
stored-frame pixels, already relabelled (legs and, on front/back views, the upper
body; section 5); each clip's hints are kept for `EslScanV2.hintsFor`; and the poses
`analyzeCard` and the inspector measure are the scan's cached ones (13.4).

### 13.1 What detection is given

| Input | Source |
|---|---|
| `videoEls.side / front / back` | frame stores from `loadAllVideos`; a failed clip is a store with `ok: false`, `videoWidth: 0` and possibly `NaN` duration; without a front clip `videoEls.front` is `null` |
| `uploadedFiles.front` | whether a front clip was chosen; `autoScanAll` sets `eflNoFront` from it |
| `detector`, `scanDetector`, `scanDetectorPromise` | `initModel` |
| `PHASE_DEFS`, `MIN_CONF`, `IS_MOBILE_RUNNER`, `LOAD_BAR_PCT` | constants |
| `eflActivePhaseDefs`, `eflPhaseCopy` | the session's phases and their copy (section 5.7) |
| `getVideoFrame`, `drawVideoFrame`, `isSideView`, `calcAngle`, `drawMiniSkeleton` | helpers |
| `eflCheckCancel()` | throws the cancel sentinel; called between units of work |
| `pushScanWarning(msg)` | adds a warning to the scanning card and the review screen |

### 13.2 What detection writes

To `phases[key]`, for every key of the session (`eflActivePhaseDefs()`): all nine, or
seven without a front clip, when `mid_front_l` and `mid_front_r` are not written at
all and stay `undefined`. Detection also writes the global `eflNoFront`.

| Field | What the page needs |
|---|---|
| the fields copied by `initPhases` | `key`, `label`, `desc`, `videoKey`, `side`, `detectsIssue`, `guide`, `metrics: null`, `frontBackMetrics: null`, `sideView: true` |
| `t` | a finite time in seconds on that phase's own clip, for every phase, detected or not. For an undetected phase it is where the inspector opens. Any value works; the frame store resolves it to the frame at or before it. |
| `detected` | boolean. `true` builds a card with a canvas and queues the card analysis. `false` builds the "Not auto-detected" placeholder card. |
| `kps` | optional at hand-off. The scan leaves its own poses here: scan-canvas pixels for `mid` and the four front and back phases, stored-frame pixels for refined foot-strike and toe-off phases. `analyzeCard` replaces them when it finds a pose. |

To the DOM, all inside `#screen-scanning`: `#scan-canvas` (resized, drawn and
posed on every coarse sample), `#scan-bar` width, `#scan-sub-text`, `#scan-step`,
`#scan-label`, `#scan-phase-list` rows `spl-<key>` and `spl-t-<key>` with classes
`found` / `not-found`, `#scan-warn-live`, `#scan-diag`, and class `loading` on
`.scan-preview`. The progress bar budget is 0 to 30% loading, 30 to 75% side, 75 to
87% front, 87 to 100% back; without a front clip, 75 to 100% back.

To globals: `scanWarnings`, `scanInProgress` (set false at the end), `eflTfScopeOpen`
on phones.

### 13.3 What happens with it next

Fixed order at hand-off (`index.html:1552-1583`): show the review screen; count
`detected` for "D of 9 auto-detected" (of 7 without a front clip);
`buildPhaseGroups()`; `buildSummaryTable()`; then `analyzeCard(key)` for each
detected phase in `eflActivePhaseDefs()` order.

Readers of the hand-off fields:

| Field | Read by |
|---|---|
| `t` | card frame (`:2085-2091`), card analysis (`:2119`), inspector open (`:2220-2226`), save, PDF image capture (`:3178`) |
| `detected` | scan phase list, auto-detected count, card form, jump pills, summary-table header warning sign, tour's choice of card to open, save (undetected phases are omitted), PDF image capture |
| `kps` | drawn only after `analyzeCard` has replaced them; see the last coupling below |

### 13.4 Couplings to know

- **The phase key carries the leg.** For the four foot-strike and toe-off phases,
  `addFunctionalMetrics` maps lead and trail to the model's left and right by key
  (`gait-engine.js:282-301`), and the wrong-leg check compares against that. "Left"
  means the leg Thunder labels left in the full-frame pose at `t`.
- **Front and back keys carry the stance side for the rules.** `detectIssues` reads
  `mid_front_l` as the left-stance frame (`gait-engine.js:561-577`, `:713-714`), while
  `computeFrontBackMetrics` works out the stance side from the pose on its own. Knee
  valgus reads `mid_back_l` / `mid_back_r` for a leg whose front frame has no
  reading, which is every leg without a front clip, so the back keys carry the stance
  side for valgus as well as hip drop.
- **The front phases may not exist.** Without a front clip `phases.mid_front_l` and
  `mid_front_r` are `undefined` and `videoEls.front` is `null`. Code that lists,
  counts or numbers phases goes through the section 5.7 helpers; looping over
  `PHASE_DEFS` directly would show phases the session doesn't have.
- **`analyzeCard` needs the card canvas**, which exists only for detected phases on a
  decoded clip.
- **v1: the pose that is measured is not the scan's pose.** Metrics come from a fresh
  Thunder pass on the full stored frame at `t`. Under v2 it is the scan's tracked pose
  of that frame (section 5), relabelled for any Swap L/R.
- **Manual and automatic picks share one measuring path.** A user correction is "the
  frame at the displayed time, one pose (plus one retry), metrics", the same steps as
  the card analysis.
- **Phase keys and metric keys are shared with the server.** The PDF renderers' copies
  of the phase and metric definitions live in `functions/esformlab-report-data.js`,
  and `functions/esformlab-report-data.test.js` fails when they drift from the page's.
- **Saved documents hold only `t`, `detected`, `sideView` and metrics (side) or
  `frontBackMetrics` (front and back) and quality** per detected phase. No detection
  internals are persisted.
- **The metrics depend on the clip's hints** under v2 (facing for side clips, camera
  tilt for front and back clips, 7.2 and 7.4); without them they fall back to the
  pose alone, so the same pose can give a different trunk sign or hip drop under v1.
- **Admin labels record `autoPickedT`** from `ph.t` at inspector open.
- **Two pixel spaces can sit in `kps`** (v1). When `analyzeCard` finds no pose it
  leaves the scan's keypoints in place and sets `noPose`. Most readers check
  `noPose`, including the save builder, which stores no readings and a `null` quality
  for such a phase. The PDF image capture checks only `detected && kps` and draws at
  stored-frame scale (`capturePhaseImages`).
- **Static copy makes statements about detection**: the phone notice "Phones keep
  smaller frames and at most 30 a second (a 60fps clip keeps every other frame)"
  (`index.html:41`); the clip-length tip "the scan then poses every frame, so longer
  clips take longer to scan" (`:140`); "MoveNet Thunder" on the loader; "every gait
  phase scanned" on the gate; "Review your frames" on the bar; and the tour, the
  instruction steps and the quality tips saying the same frame always gives the same
  pose (true under v2; under `?detector=v1` a repeat can differ, 14.1).
- **A second copy of `findPhases` and `refineLegPlateau` lives in
  `reference-data/index.html`** and is not shared code.

---

## 14. Known limits of phase detection

Each item names a mechanism in the code (or in the pose library the code calls) by
which the scan picks a wrong frame or leaves a phase undetected. The code shows that
each can happen; it does not show how often. That needs the pipeline measured on
real footage (section 16).

Two ideas run through the list. First, the scan never models a stride: it does not
find successive ground contacts, alternate legs, or check that events fall in order.
Second, a phase marked detected has had no check that its frame shows the right
moment.

### Pose input and detector state

**14.1 The detector's crop carries over between unrelated frames and is never reset.**
Each `estimatePoses` call crops the image to where the previous call's pose was
(section 5.2). The page uses one long-lived detector for everything and never calls
`reset()`. On desktop the one Thunder instance is called in this order: 150 side
samples spread across the clip, the left refinement window, the right refinement
window, 50 front samples, 50 back samples, then the cards `l_foot, r_foot, l_toe,
r_toe, mid, mid_front_l, mid_front_r, mid_back_l, mid_back_r`, then whatever the
user analyses. So the first refinement frame is cropped where the runner was at the
end of the clip, the first front frame where the side-view runner was, the first
back frame where the front-view runner was, and the first card where the back-view
runner was. Without a front clip the front samples and cards drop out of the chain,
so the first back frame is cropped where the side-view runner was. On phones
Lightning holds one chain (side, front, back) and Thunder
another (refinement, cards, inspector). When the carried crop does not contain the
runner, the pose is wrong or is rejected. The same frame can therefore give
different keypoints depending on what was posed before it. This is why a re-scan
under v1 need not reproduce the first scan, and why a repeat Analyze can differ
there, although the page's copy now says the same frame gives the same pose (true
under v2).

**14.2 After a rejected pose, the detector looks only at the centre square.** A pose
scoring under 0.25 resets the detector, and a reset detector crops a centred square
with the image's short side: the middle 56% of the width of a 16:9 frame, or the
middle 56% of the height of a 9:16 frame. A runner outside it is cut off. If that
again scores under 0.25 the detector resets again, so a runner near the edge of the
frame can go unposed for a run of samples. In the coarse scan those samples vanish
(side) or become unusable (front, back).

**14.3 The coarse scans pose a canvas at most 400 px wide.** The stored frame (up to
1280 px, or 960 px on phones) is reduced to 400 px wide before the model sees it
(`index.html:1431-1432`, `:1641-1642`). In a landscape clip the whole frame is 225 px
tall, so the runner occupies fewer pixels than the model's own 256 px input. Every
coarse ankle position, the choice of stride, mid-stance's time and all four front
and back times come from this reduced input, and on phones from the smaller
Lightning model. The pixel thresholds in the scan (plateau tolerance, the 10 px
hip-width gate) are in these pixels. Card poses are computed from a different
input: full stored frame, Thunder, a different crop history. A property the scan
relied on (this ankle lowest, this ankle under the hips, this leg labelled left)
is not guaranteed to hold in the card pose of the same frame, and a frame with a
scan pose can come back "no pose" at the card.

**14.4 One person, first result.** Every call reads `poses[0]` from a single-pose
model. Nothing chooses which person to follow when more than one is in frame; with
14.1, whichever body the crop is on stays tracked.

### Side clip

**14.5 A fixed number of samples, so time resolution falls as the clip gets longer.**
150 samples (75 on phones) cover the whole clip (table in section 6.2): 67 ms apart
on a 10 s desktop clip, 133 ms on a phone, and worse beyond that. The code's own
comment assumes 180 steps per minute (`index.html:1615-1617`), which puts successive
landings of one leg 0.67 s apart; the time a foot spends on the ground is a fraction
of that. When only one sample lands on a contact, the plateau has one sample, so the
foot strike is the ankle-lowest sample itself and there is no coarse toe-off
(`:1842-1847`). Coarse edges are always whole samples. Mid-stance is never refined
and keeps this resolution.

**14.6 Neighbourhoods and plateau walks count samples, not time.** `localPeaks`
looks ±2 positions; the plateau walk stops at two consecutive misses
(`index.html:1743-1758`, `:1815-1826`, `:2003-2014`). Samples with no pose and samples
removed by the body-scale filter are deleted from the list first, and in the dense
pass a step whose ankle scores under 0.25 is deleted rather than counted as a miss
(`:1956-1957`). After deletions, neighbours in the list can be far apart in time.
The walk tolerates one miss, so when fewer than two consecutive samples fall in the
gap between two contacts of the same leg (sparse sampling, or deleted samples), the
walk continues into the neighbouring contact. The result is a "plateau" spanning two
contacts: foot strike from one stride, toe-off from another. The refinement window
is then built from that span.

**14.7 One pick per leg for the whole clip, and the two legs are picked
independently.** The left event is the single best-scoring left-ankle peak anywhere
in the clip; the right is chosen the same way with only a 0.10 s exclusion around
the left time (`index.html:1835-1837`). Nothing ties them to the same stride or to
consecutive steps. The five side phases can come from strides seconds apart.
Mid-stance's window runs from the earlier strike to the later one, so it can span
many strides.

**14.8 The stride is chosen by "ankle lowest in the image".** The winning candidate
maximises `(ankleY − median) · (0.5 + 0.5 · conf)` (`index.html:1790-1793`). Anything
that pushes one ankle reading lower in the image wins: one outlying keypoint, the
runner being lower in the frame or closer to the camera at that moment, or camera
movement. The ankle's own score is only gated at 0.25; the weight uses the mean of
all 17 keypoints, face included, and ranges only from 0.5 to 1. On steady footage
where every contact reaches about the same height, the choice among strides is
decided by pixel-level differences.

**14.9 The plateau is anchored to its single highest sample, with a tolerance of a
few pixels.** `threshold = peak − 0.05 × median trunk length`. On the scan canvas a
40 px trunk gives a 2 px tolerance. If the anchor sample is an outlier by more than
the tolerance, every true plateau sample is under the threshold and the walk ends
after two samples. Then either the plateau collapses (coarse: foot strike is the
peak sample and there is no toe-off; dense: refinement is abandoned,
`index.html:2015`), or it has two samples and foot strike and toe-off land one or two
samples apart.

**14.10 The events are defined on the ankle keypoint, not on the foot.** MoveNet has
no heel or toe point. Toe-off is taken as the last sample where the ankle is within
5% of trunk length of its lowest image position. The tool's own target for toe-off
is the last frame with the forefoot on the ground, with the heel "visibly raised"
(section 6.1, section 4.6). A raised heel means a raised ankle, so the detected
trailing edge falls before the described frame whenever the heel lifts the ankle
past the tolerance before the toes leave. For foot strike, the leading edge is the
first sample where the ankle is within tolerance of its lowest position; how that
relates to first ground contact depends on how the foot lands.

**14.11 All ankle logic is in absolute image coordinates.** The 55th-percentile cut,
the median reference and the plateau threshold assume the ground stays at one image
height for the whole clip. The tool's guidance allows both a panning and a stationary
camera (`index.html:2596-2630`). A panning or hand-held camera, zoom, or a runner
moving toward or away from the camera changes ankle y for reasons unrelated to the
stride. The body-scale filter removes only samples under 55% of the median scale.

**14.12 Left and right come from the model, with no consistency check.** The scan
assumes keypoint 15 is the same physical leg in every coarse sample, in every dense
step (a different resolution everywhere, a different model on phones) and again in
the card pose. In a side view one leg passes in front of the other. The page itself
allows for mislabelling: it has a wrong-leg warning and a Swap L/R button. What
follows in the code when it happens:

- If both ankle keypoints sit on the same visible leg, the two series peak together.
  The only guard is the 0.10 s exclusion on the peak time, which does not stop both
  plateaus resolving to the same contact. `l_foot` and `r_foot` then share a time;
  `r_toe` is dropped as too close to the left toe-off; mid-stance falls back to the
  middle sample of the clip because neither strike is later than the other
  (`index.html:1913-1922`); and refinement can mark `r_toe` detected again from the
  same window.
- If the dense pass labels the legs the other way round from the coarse pass, the
  window was built around one leg's contact while the dense ankle series follows the
  other leg. The maximum can then sit at an edge of the window and the plateau is
  cut off by the window.
- If the card pose labels them the other way round, `addFunctionalMetrics` reports
  the wrong leg's knee, hip and foot offset as "lead", with no error. The wrong-leg
  check catches this only when the knee angles differ by more than 20° (hip angles by
  more than 15° at toe-off).

**14.13 Refinement can only repair what the coarse pass roughly found.** Its window
is the coarse contact ± 0.2 s (`index.html:1975-1979`). If the coarse pick is the
wrong stride, the wrong leg or a bridged double plateau, refinement refines that. If
the true edge is outside the window, the result stops at the window boundary. Its
step is 33 ms whatever the stored frame rate. Its peak is the plain maximum in the
window, so 14.9 applies again. Its first frame inherits the crop from the last
coarse sample (14.1).

**14.14 Refinement re-marks toe-offs and skips every cross-check.** A toe-off the
coarse pass rejected as colliding, or never found, is set `detected: true` by
refinement (`index.html:2017-2022`). After refinement nothing checks that the four
events are distinct, in a plausible order, or consistent with mid-stance, which was
chosen from the pre-refinement times.

**14.15 Mid-stance is "detected" even when it is a guess.**

- The fallback is the middle sample of the clip, an arbitrary moment, marked
  detected (`index.html:1919-1922`). It is used whenever a strike is missing, the two
  strikes share a time, or the window has no candidates.
- The test is horizontal only: stance ankle x near hip-midpoint x. Nothing requires
  that ankle to be on the ground. A leg's ankle also passes under the hips while
  swinging forward, and a window spanning more than one step (14.7) contains such
  frames.
- Within the band the winner is the highest whole-body `conf`, not the smallest
  offset (`:1902`).
- The collision rule can move a good pick to the next sample, a full sample spacing
  away (`:1923-1929`).
- The stance side is inferred from the order of the two independently chosen strikes.
- It is never refined, so its resolution is the coarse spacing.

A foot strike from a collapsed plateau is likewise the ankle-lowest sample marked
detected.

**14.16 The side-view check gates nothing in the scan.** When most of the side
clip's coarse samples fail it (after the body-scale filter), a warning is added
(`eflMostNotSide`, `index.html:1666-1668`), and nothing else happens. A diagonal
clip, or a clip dropped in the wrong zone, is scanned as if it were side-on; only
its cards then show "Needs side view" and are left out of the report.

### Front and back clips

**14.17 The score cannot tell which part of stance a frame shows.** "Planted" is
inferred only from which ankle is lower in the image, and "under the body" only from
that ankle's sideways distance to the hip midline (`index.html:1660-1669`). No term
measures where the foot is fore and aft, so nothing separates first contact,
mid-stance and late stance. The height term is at its maximum once the ankle is half
a hip-width lower; among all frames that reach it, the winner is decided by
whole-body confidence and sideways proximity.

**14.18 One sample out of 50 (or 25), with no refinement.** Samples are 160 ms apart
on an 8 s clip on desktop and 320 ms on a phone (section 6.6). The chosen time is
always one of those sample times. `pickBestPeak` is a plain maximum over the clip
(`:1697-1712`).

**14.19 Gates silently discard frames.** A frame is unusable unless both ankles and
both hips score 0.25 or more and the hips are at least 10 px apart on the 400 px
canvas (`:1650-1655`). A small or distant runner fails the hip-width gate on every
frame. The body-scale filter needs both shoulders and zeroes frames under 55% of the
median, which removes the early frames of a runner approaching from far away. When
few frames survive they may all have the same ankle lower, leaving the other side
with no candidate and the card "manual".

**14.20 Left and right are the model's labels in both views, and are decided
twice.** The same function with the same indices serves the front and the back clip.
The scan decides the side from which ankle is lower in the small scan pose. The card
then works out the stance side again from the full-frame pose, independently of the
phase's name. The two can disagree: a card titled "L mid-stance" can display "Hip
drop (right stance)". Hip drop is still read from that card as the left-stance value.
Knee valgus for a leg exists only when the two agree in that leg's front frame or,
failing that, in its back frame (the only one without a front clip); otherwise that
side is "no data".

### After the scan

**14.21 Holes in a frame store look like flat ankle height.** `image(t)` returns the
last frame at or before `t`, so across a gap consecutive sample times return the
same frame and identical keypoints (`frame-store.js:72-83`). The user is warned only
when coverage is under 90% (`index.html:1734`); coverage now counts only real holes
(5.1), so the warning is more trustworthy, but the scan still does not account for
holes.

**14.22 Nothing after the scan checks the moment.** The card analysis grades
keypoint confidence and applies the side-view test; the wrong-leg check only warns.
A phase with a Strong badge can be the wrong moment, and the quality card says so.
"D of 9 auto-detected" (of 7 without a front clip) counts `detected` flags before any
card is analysed, so it
includes mid-stance fallbacks, re-marked toe-offs and frames that go on to show "no
pose" or "Needs side view".

---

## 15. Other behaviour worth knowing

These are not about phase detection but affect what users see. Each is read from the
cited lines; none was reproduced in a browser.

Report and measurements:

- **The Complete bar needs only three analysed phases** and no quality level.
- **A PDF from a saved session has frame images only when this browser kept them**:
  the pre-checkout autosave keeps them (IndexedDB, at most 5 sessions, 30 days); a
  session saved with Save, or opened on another device, gets a PDF without frames.
  Its front/back table comes from the saved `frontBackMetrics` (4.11).
- **The PDFs' "Generated" date is the user's local date**: both requests send
  `tzOffsetMin` (`new Date().getTimezoneOffset()`), which the server's `localDateISO`
  checks (a value outside ±840 reads as UTC).
- **Older saved sessions can now read "Not measured"** where they read Clear, in the
  report, Compare and both PDFs: a result saved before the `measured` flag is judged
  from its saved phases (10.1), mainly arms crossing on front frames with no wrist
  reading.
- **A phase with no pose is left out of the PDF request** (`eflPhasePayload` skips
  `noPose` phases, and `analyzeCard` drops the readings such a card held from an
  earlier pose), so the PDF's tables and side tags agree with the page's findings.

Inspector:

- **A weak pose still commits** and counts as analysed.
- **Swap L/R moves every left/right card of the clip**, including frames the user
  picked by hand, because it reverses the clip's labels (4.6). The inspector reopens
  on the committed frame of the card the shown frame moved to, so an un-analysed
  frame step in progress is dropped.
- **A queued Analyze runs on whatever is on screen when the earlier run ends.** A
  press on another frame while a run is going is queued without recording which
  phase it was for; if the inspector has moved to another phase by the time the first
  run ends, the queued run analyses and commits that phase's displayed frame
  (`epReanalyze`, `index.html:3265-3274`). The first run's own result is dropped as
  section 4.6 says.

Scan and session:

- **A non-cancel error during a scan has no user-facing handling.** The scanning
  screen stays up; Cancel then changes its label and nothing else. "New analysis"
  (confirm, reload) is the way out.
- **`resetApp` does not reset the scan bar, phase list or step text**, so a second
  analysis on desktop opens the scanning card showing the previous run's state until
  it is overwritten.
- **An invalid file picked on a zone that already holds a valid file** shows the
  error but keeps the earlier file.
- **Pre-checkout autosaves still accumulate** in My Sessions when the analysis
  changes between checkout attempts; an unchanged, already saved run is reused (4.9).
- **The reload on a change of user happens only on an open esFormLab page.** A
  sign-out on any page also deletes the `esformlab-local` database (`shared/site.js`
  `signOut`, best effort), and the next esFormLab load deletes every other account's
  frame snapshots anyway (11.2).
- **The tour's per-frame repositioning loop stops after the first tour ends**;
  replays reposition on step change, scroll and resize only. Arrow keys do nothing
  while focus is on the Next button, which every step focuses.

Comments in the code that do not match the code: "all 7 side-view phases"
(`index.html:3620`; there are 5 side phases; the scan's "all 11 phases" and "7 side
phases" comments were corrected with the optional front clip); "native fps" for
the 33 ms refinement step (`:1673`); "best LOCAL peak per side" for a global maximum
(`:1818`); "Scan ~20 frames" (`:1800`); "avoids … mixed phases from unrelated
strides" (`:1931`); the `phaseLabels` shape (`:787`; the code uses
`{good: [], bad: []}`); "loaded after the inline block" in `report-render.js:11` and
`saved-analyses.js:12`; and the comment above the module tags (`index.html:672-676`),
which says the files "execute nothing at top level" (`auth-paywall.js` registers its
listeners as it loads).

Defined and never used: `lHipExt`, `rHipExt`, `lKnAngle`, `rKnAngle` on scan samples;
`localTroughs`, `prominenceFilterMin` and the `dur` parameter of `findPhases`;
`GROUP_STARTS`; `buildBellCurveSVG` (the page draws no bell curves; the PDF does);
`epAutoKps`, `epAutoMetrics`; the `note` text from `getDetectionQuality`; the
`METRIC_ROWS` hints; `#hdr-file` and `.ep-undetected-badge` (both hidden by CSS at
every width).

---

## 16. Not established from the code

- How often each mechanism in section 14 occurs on real clips, which phases fail
  most, and how often a phase ends "manual" versus detected but wrong. The admin
  labels in `phase_labels` and the frame-selection diagnostic on the reference-data
  page are the existing means of measuring this.
- How much MoveNet's ankle keypoint moves from frame to frame relative to the plateau
  tolerance, and how often it swaps or merges legs in a side view.
- Typical runner size and position in users' frames, which decides how much 14.2,
  14.3 and 14.19 matter.
- Whether stored-frame timestamps on real phones are regular enough for the 33 ms
  refinement grid.
- Which TF.js backend desktop browsers end up on. The page only logs it.
- Real-device behaviour of frame capture (`FrameStore.prime`, playback capture,
  seek fill).
- How the page looks and behaves in a browser. Nothing in this document was run.
