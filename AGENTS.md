# AGENTS.md: endurancesciencelabs

Read this in full before changing anything. It is the project's rules for any
agent working here.

You are the owner and long-term maintainer of this codebase, and its design is up to you.

## What this is

endurancesciencelabs.com: a coaching site and athlete tools (esFormLab,
esMetabolicLab, Training Analysis and Injury Patterns). Plain HTML, CSS and
JavaScript with no build step. Behind it is the Firebase project
`es-form-labs`: Auth, Firestore, and Cloud Functions in `functions/` (Strava
sync and webhooks, Garmin Connect link and push intake, COROS link, PDF reports, user
admin, payment hooks).

## Boundary

Production is the live site, the es-form-labs Firebase project and its
athletes' health and training data: no deploy, no push, and no write to the
real Firestore without an explicit request.

In practice: never run `firebase deploy` or any `firebase` command that
changes the project, never run a script against es-form-labs, never push
(a push to main publishes the site). If a change needs any of these to be
verified, stop and say so in the report.

## Layout

```
index.html, coaching/, shockwave/, privacy/, terms/  public pages
account/, admin/users/, admin/codes/                signed-in account and admin pages
                    (admin/codes/: esFormLab access codes; admin/users/add-user.js:
                    Add user, an account with a temporary password, optionally
                    emailed, + .test.js; docs/admin-add-user.md)
admin/courses/      Course import: validates a course content folder and writes
                    only what changed to courses/* (docs/courses.md)
admin/overlay/      Overlay video (admin only): one clip posed on every frame with
                    esFormLab's v2 tracker + Thunder, replayed with drawPose's overlay,
                    exported with MediaRecorder; nothing leaves the browser.
                    overlay-lib.js is the pure part (+ .test.js; docs/admin-overlay.md)
admin/testers/      Gear testers (admin only): the list of signups, and at #signup a
                    full-screen form handed to a runner: email, watch, weekly running
                    (+ testers.test.js; docs/gear-testers.md)
courses/            Courses (admin only): one hash-routed page (app.js), widgets.js,
                    metric-table.js (a lesson's table filled from the runner's synced
                    runs; docs/courses.md, "Metric table"), force-curve.js (Module 2
                    lesson 10: a sheet with the real step and every formula beside it,
                    the learner's answers checked on request, the page's own numbers;
                    docs/courses.md, "Force curve check"), sheet.js (the
                    spreadsheet and graph in that tool; docs/courses.md, "Sheet"),
                    stride-build.js (Module 0 lesson 7: the stride calculator and
                    a sheet whose formulas are checked row by row; docs/courses.md,
                    "Stride build"),
                    stretch-sheet.js (the frame of a sheet of the runner's steady
                    stretches, or a made-up runner's; docs/courses.md, "Stretch
                    sheets"), force-hr.js (Module 4 lesson 11: heart rate against
                    body weight over contact time; "Force and heart rate"),
                    stiffness.js (Module 3 lesson 11 part C: stiffness from a watch;
                    "Stiffness from your watch"), spring-mass.js (Module 3 lesson 11
                    parts A and B: the spring-mass runner, a 1 ms sheet and many steps;
                    "Spring-mass runner"; placed as a lesson block, "Lesson blocks"),
                    garmin-link.js (its
                    Connect Garmin Connect card; the coaching page finishes the link
                    and returns to the lesson; + .test.js),
                    paper-reader.js (paywalled papers, view only, PDF.js),
                    lib/ (validator, import plan, grading, maths protection, stride
                    model, stride-build (its checks and slips), force-curve, sheet
                    (the spreadsheet's formulas, fill and paste), force-hr and stiffness (those two sheets' layouts and readers), spring-mass (the runner worked out, its sheet and searches), course-formula: the equation sheet's expression reader and
                    its conversions from a runner's metrics;
                    pure, + .test.js beside it), test-fixture/ (a made-up
                    course). The equation sheet (#/{course}/equations) is each
                    module's equations.json with a calculator per equation
                    (docs/courses.md, "Equation sheet"). Course content is private: courses-content/ at the
                    repo root is in .gitignore and never committed; so are the
                    owner's paper PDFs in it (module-NN/papers/), stored for the
                    admin only (docs/courses.md, "Papers")
esformlab/          running form analysis; docs/esformlab.md describes it. Node suites:
                    detect-issues (rules, report), gait-metrics (metric code, ranges,
                    side-view test, reference-data parity), frame-store (coverage),
                    saved-analyses (saved docs, Compare, checkout, snapshots),
                    page-flows (index.html helpers), event-report (the admin's
                    event hand-off), access-codes (the paywall's code field and
                    free report, end to end with functions/access-codes.js);
                    nothing tests the live page in a browser
esformlab/v2/       the analyzer's phase detection (runner tracking + gait events),
                    loaded by esformlab/index.html; see esformlab/v2/README.md
esmetaboliclab/     lactate and power profiles; js/lib/ engines, js/ui/ views,
                    tests/ is a browser validation page
training-analysis/  Training Analysis and Injury Patterns page (?view=injury);
                    the view itself is shared/run-dynamics.js (its Pod runs section reads
                    the callables listPodRuns / getPodRun, functions/pod-runs.js; an
                    import sends pod .fit files to keepPodFit, functions/pod-fits.js)
running-dynamics/   redirect to /training-analysis/ for old links
shared/             modules used across pages: site.js/.css, run-dynamics.js (view),
                    run-dynamics-data.js (its numbers, + .test.js), run-load-model.js
                    (+ .test.js), injury-patterns.js, device-matrix.js. site.js also sends
                    the site traffic and error counts (analytics.test.js; docs/analytics.md)
                    and asks someone added with a temporary password to choose
                    their own (temp-password.test.js). pass-prices.test.js checks
                    that its pass and coaching prices, the 90-day pass and its
                    price-ID reader match functions/index.js and coaching/index.html;
                    signOut clears esFormLab's frames and keys in the browser
                    (sign-out.test.js); cdn-sri.test.js checks that
                    every static CDN <script src> tag in a page carries an SRI
                    hash (not the runtime loads in run-dynamics-data.js: jszip
                    in loadFitLibs and fit-file-parser's +esm import())
reference-data/     admin reference tables and measurement frameworks
functions/          Cloud Functions, Node 22: index.js, report-renderer.js,
                    comparison-renderer.js, esformlab-report-data.js (the PDFs'
                    copies of esFormLab's tables and rules, no dependencies; its
                    .test.js checks them against the page's), report-images.js
                    (the phase frames a PDF request may carry: real JPEGs of at
                    most 1920 px a side under phase keys; + .test.js), garmin.js,
                    garmin-lib.js, garmin-series.js (every athlete's Garmin runs as
                    5-s series; every sport for listed uids; a file with pod data
                    also keeps the data field's values for every record,
                    users/{uid}/garminPodData), es-mcp.js (MCP read
                    path to them; docs/garmin-series.md), pod-metrics.js (pod-run
                    maths: flight time, GCT balance, run summary, charts; Form Score
                    is never recomputed), pod-runs.js (Training Analysis's Pod runs
                    callables: the athlete, their coach, the admin), pod-fits.js
                    (keepPodFit: an import's .fit files with pod data, kept in
                    Cloud Storage podFits/{uid}/; adminDeleteUser deletes them),
                    coros.js, coros-lib.js (COROS link: OAuth, 30-minute poll,
                    purge; docs/coros.md), fit-parse.js (FIT parser, Garmin + COROS),
                    fake-firestore.js and fit-build.js (made-up FIT files; tests only),
                    access-codes-pins.js (made-up analyses and their pinned access-code
                    fingerprints; tests only),
                    form-session.js (the emails a paid one-on-one form session
                    sends over SMTP; the trigger is onFormSessionPayment in index.js),
                    event-report.js (the admin's event hand-off: sendEventReport
                    emails a runner their PDF and saves it to an account for their
                    email, made with no password; accountSetup backs the sign-in
                    screen's setup panel; docs/esformlab.md 12.4),
                    access-codes.js (esFormLab access codes: redeem, spend, the
                    PDF gate's credit check, the admin's callables;
                    docs/esformlab.md 12.5),
                    new-accounts.js (adminCreateUser: Manage Users' Add user, an
                    account with a temporary password and the welcome email;
                    docs/admin-add-user.md),
                    gear-testers.js (gear tester signup and its two emails;
                    docs/gear-testers.md), gear-tester-watches.js (the watches that
                    qualify, the TBR Garmin app's builds; /admin/testers/ loads this
                    file too), runner-account.js (the no-password account behind an
                    event report or a gear tester signup)
firestore.rules.txt the Firestore rules, kept as text
storage.rules.txt   the Cloud Storage rules (deny every client), kept as text
scripts/            register-coros-client.js (the owner runs it once),
                    backfill-pod-runs.js (marks series docs stored before hasPod and
                    brings stale pod summaries up to date; the owner runs it against
                    es-form-labs), clean-pod-run.js (one pod run's series cleaned
                    second by second from its .fit file; the owner runs it),
                    run-tests.js (npm test: every command in package.json's "tests"
                    list; offline, touches no project)
docs/               design notes
```

## Commands

From the repo root. Nothing to install.

```bash
npm test     # syntax-checks functions/*.js, runs all sixty suites, checks the v2 script tags; must exit 0
```

npm test runs package.json's "tests" list through scripts/run-tests.js. It keeps
going after a failure and lists every failed command at the end, so one red
suite never hides the others. A new suite goes in that list.

The suites one by one:

```bash
node shared/analytics.test.js
node shared/temp-password.test.js
node shared/pass-prices.test.js
node shared/sign-out.test.js
node shared/cdn-sri.test.js
node shared/run-load-model.test.js
node shared/run-dynamics-format.test.js
node shared/run-dynamics-archive.test.js
node shared/run-dynamics-garmin.test.js
node shared/run-dynamics-data.test.js
node coaching/garmin-connect.test.js
node coaching/coros-connect.test.js
node functions/garmin-lib.test.js
node functions/garmin.test.js
node functions/coros-lib.test.js
node functions/coros.test.js
node functions/garmin-series.test.js
node functions/pod-metrics.test.js
node functions/es-mcp.test.js
node functions/pod-runs.test.js
node functions/pod-fits.test.js
node functions/form-session.test.js
node functions/mailerlite.test.js
node functions/event-report.test.js
node functions/access-codes.test.js
node functions/pdf-gate.test.js
node functions/new-accounts.test.js
node admin/users/add-user.test.js
node functions/delete-user.test.js
node functions/gear-testers.test.js
node admin/testers/testers.test.js
node shared/inline-scripts.test.js        # every inline <script> of esformlab, reference-data and two admin pages compiles
node esformlab/v2/build-page.js --check   # v2 script tags in esformlab/index.html current; page still fits v2
node esformlab/v2/pose-v2.test.js
node esformlab/v2/gait-events.test.js
node esformlab/v2/scan-v2.test.js
node esformlab/detect-issues.test.js
node esformlab/gait-metrics.test.js
node esformlab/frame-store.test.js
node esformlab/saved-analyses.test.js
node functions/esformlab-report-data.test.js
node functions/report-images.test.js
node functions/report-ranges.test.js
node esformlab/page-flows.test.js
node esformlab/event-report.test.js
node esformlab/access-codes.test.js
node courses/stride-model.test.js
node courses/course-math.test.js
node courses/course-grade.test.js
node courses/course-validate.test.js
node courses/course-import.test.js
node courses/course-formula.test.js
node courses/metric-table.test.js
node courses/garmin-link.test.js
node courses/force-curve.test.js
node courses/sheet.test.js
node courses/stride-build.test.js
node courses/force-hr.test.js
node courses/stiffness.test.js
node courses/spring-mass.test.js
node admin/overlay/overlay-lib.test.js
```

There is no lint, typecheck or build. Page behaviour in a browser is not
covered by any test: say what you checked and how, or that you could not.

Baseline (2026-12-03, without `npm install` in functions/): all green. 267, 17, 40,
56, 830, 140, 64, 533, 116, 61, 93, 184, 777, 293, 186, 259, 132, 237, 112 and 197
checks, in that order; the two event-report suites added that day run 117
(functions) and 59 (esformlab) and sit after form-session and after page-flows. analytics
(2026-12-08) runs first, 58 checks. The COROS suites (2026-12-08) run 22 (coaching), 37 (lib)
and 74 checks; run-dynamics-garmin runs 59. The FIT, MCP-handshake and esFormLab PDF-render sections need
`npm install` in functions/; without it they print SKIPPED, and with it garmin,
es-mcp and esformlab-report-data run more checks (garmin 644, es-mcp 74,
esformlab-report-data 130). 2026-12-10, every athlete's runs get a series:
garmin-series runs 122, garmin 655 with `npm install`. 2026-12-10, Pod runs in Training
Analysis: garmin-series runs 132; pod-metrics (after garmin-series) 67; pod-runs (after
es-mcp) 55. 2026-12-10, pod .fit files kept from imports: run-dynamics-archive runs 74;
pod-fits (after pod-runs) 44, or 71 with `npm install`. 2026-12-10, pod data at full
resolution from Garmin files: garmin-series runs 160; garmin 684 with `npm install`.
2026-12-11, esFormLab access codes: functions/access-codes (after event-report) runs
137; esformlab/access-codes (last) 78, 81 since the code field opens for everyone (b9c84c7).
2026-12-12, Add user: shared/temp-password (after analytics) runs 24; functions/new-accounts
(after functions/access-codes) 88; admin/users/add-user (after it) 49.
2026-12-12, Courses: five suites run last, in this order: stride-model 55, course-math 53,
course-grade 92, course-validate 75, course-import 45.
2026-12-13, papers in Courses: course-validate runs 85, course-import 68.
2026-12-14, Overlay video: admin/overlay/overlay-lib runs last, 45 checks; gait-metrics runs 263
(drawPose's angles and note options).
2026-12-14, no time estimates in Courses: course-validate runs 89.
2026-12-14, exit-test hints and no weekly plan: course-grade runs 98, course-validate 94,
course-import 69.
2026-12-14, equation sheet: course-formula (after course-import) runs 84; course-validate 119,
course-import 77.
2026-12-15, runner metrics on the equation sheet: course-formula runs 109, course-validate 138,
course-import 79.
2026-12-15, metric table from synced runs: courses/metric-table (after course-formula) runs 41.
2026-12-15, Connect Garmin Connect in a lesson: courses/garmin-link (after metric-table) runs 11;
metric-table 42, coaching/garmin-connect 155.
2026-12-15, rounding and signs in course tests: course-grade runs 135, course-validate 141.
2026-12-16, gear testers: functions/gear-testers (after admin/users/add-user) runs 77;
admin/testers/testers (after it) 39. Tester perks, same day: functions/gear-testers 86.
2026-12-17, ten attempts, a new order of options and retired questions in course tests:
course-grade runs 157, course-validate 151, course-import 81.
2026-12-17, lesson 10's force curve check: courses/force-curve (after garmin-link) runs 107.
2026-12-18, lesson 10's spreadsheet and graph: courses/sheet (after force-curve) runs 162.
2026-12-19, pod run time to the tenth: shared/run-dynamics-format runs 27.
2026-12-19, pod cadence in the lap table: functions/pod-metrics runs 70.
2026-12-19, pod readings left out: functions/pod-metrics runs 83, functions/pod-runs 57.
2026-12-19, one pod run cleaned second by second: functions/pod-metrics runs 88, functions/pod-runs 69.
2026-12-19, stride length in the pod lap table: shared/run-dynamics-data runs 835.
2026-12-20, lesson 10 starts with a real step (a lesson's widgetData): courses/force-curve runs 123,
course-validate 160, course-import 86.
2026-12-20, Module 0 lesson 7's sheet: courses/stride-build (after sheet) runs 83.
2026-12-23, lesson 10 guided (its formulas beside the sheet): courses/force-curve runs 134.
2026-12-23, headings with units, saves topped up from the starting sheet: courses/sheet runs 172,
courses/force-curve 136, courses/stride-build 86.
2026-12-23, sheets filled in, answer boxes say where to look: courses/sheet runs 181,
courses/force-curve 139.
2026-12-25, test hygiene: npm test is green again without `npm install` in functions/
(form-session and event-report stub the scheduler that coros.js loads);
shared/inline-scripts (before build-page --check) runs 15; esformlab/frame-store 134
(it reads the page's FRAME_STORE_OPTS); admin/overlay/overlay-lib 46 (the 24 Mbps cap).
2026-12-25, the PDF gate run for real: functions/pdf-gate (after functions/access-codes) runs 130
checks with `npm install`, 125 without (its captured-frame render prints SKIPPED).
2026-12-25, pinned access-code fingerprints: functions/access-codes runs 142, esformlab/access-codes 90.
2026-12-25, pass prices checked across copies: shared/pass-prices (after temp-password) runs 60.
2026-12-25, PDF frames only real JPEGs: functions/report-images (after esformlab-report-data) runs 48,
or 42 without `npm install` (its jsPDF section prints SKIPPED).
2026-12-25, PDF text caps and a pinned credit fingerprint: functions/event-report runs 124,
functions/access-codes 147 (with the pinned fingerprints above); esformlab-report-data 134, or 157 with `npm install`.
2026-12-25, compressed PDFs with the logos made once: functions/esformlab-report-data runs 161
with `npm install`.
2026-12-25, one PDF range document that fails to load no longer drops the other two:
functions/report-ranges (after report-images) runs 26.
2026-12-25, MailerLite pass group only for pass payments, also when completed on a later
write; no addresses in its logs: functions/mailerlite (after form-session) runs 49.
2026-12-25, accountSetup's throttle in its own doc, in a transaction: functions/event-report
runs 137 (with the PDF text caps above), esformlab/event-report 68.
2026-12-25, typed access codes at least 8 characters, malformed codes not sent:
functions/access-codes runs 156, esformlab/access-codes 115 (with the pinned fingerprints and text caps above).
2026-12-25, frame labels by the admin, and deletion of labels and bell items about an
account: functions/delete-user (after admin/users/add-user) runs 24; esformlab/page-flows 206.
2026-12-25, sign-out clears esFormLab's keys, Google asks which account, Book asks before
checkout: shared/sign-out (after shared/pass-prices) runs 16; esformlab/access-codes 119 (the
admin page drops its codes on sign-out); esformlab/saved-analyses 239.
2026-12-25, event hand-off on the admin's device (no Escape, Graded as, Terms in the dialog,
a sent analysis refused and cleared, no admin profile sex): esformlab/event-report runs 119
(with the accountSetup checks above).
2026-12-25, ?detector=v1 for the admin only, saved analyses record their detector: esformlab/v2/scan-v2
runs 325, esformlab/saved-analyses 253, esformlab/access-codes 120, esformlab/page-flows 207 (the admin's
labels record it too).
2026-12-25, reference ranges count sessions, not values, and the PDF says what graded each
check: esformlab/gait-metrics runs 286; functions/esformlab-report-data 181, or 211 with
`npm install`.
2026-12-25, SRI on every static CDN script tag: shared/cdn-sri (after shared/sign-out) runs 547.
2026-12-25, a front or back clip that looks like the other view is flagged: esformlab/v2/gait-events
runs 805, esformlab/v2/scan-v2 334 (with the detector switch checks above).
2026-12-25, the pose model loads on first need, not on page load: esformlab/page-flows runs 217,
esformlab/v2/scan-v2 346, esformlab/v2/pose-v2 196 (a timed-out model download is kept, not
retried, and later clips use Thunder at once).
2026-12-27, Module 4 lesson 11's force and heart rate sheet: courses/force-hr (after stride-build)
runs 56; courses/sheet 210 (CORREL, STDEV, AVERAGEIFS, COUNTIFS, FISHER, FISHERINV).
2026-12-27, Module 3 lesson 11's stiffness sheet: courses/stiffness (after force-hr) runs 83.
2026-12-27, a course that needs nothing outside the page: courses/spring-mass (after stiffness) runs 90;
courses/sheet 215 (SIN to DEGREES); lesson blocks (a tool or a box to write in, placed in a lesson):
course-validate runs 171, course-import 89.
2026-12-28, the stiffness sheet's Results cells say what they wait for: courses/stiffness runs 101.
2026-12-29, Scan details shows each clip's scan time, backend and memory: esformlab/v2/scan-v2
runs 396.
2026-12-29, a scan that fails says so, failures counted: esformlab/page-flows runs 250,
shared/analytics 84, esformlab/v2/scan-v2 403.

## Conventions

- **Tests have no framework.** Each suite is a small assertion harness run
  with plain `node`, dependency-free. New tests follow the same pattern.
- **The Impact Load model has a twin.** The numbers pinned in
  `shared/run-load-model.test.js` are shared with the Lever IQ port. If one
  must change, say so in the report; the other port has to change too.
- **Athlete data is health data.** Never put real athlete data in a test,
  fixture, commit message or log. Use made-up values.
- **Course lessons have a standard.** Before importing new or changed lessons,
  or when a new module arrives, check each lesson against
  `docs/course-lesson-standard.md`: the point first, plain language, a running
  example, figures, how to use it, the owner's voice, and every exercise done in
  the page. Write new modules in that voice from the first draft (the model is
  Module 4 lesson 1); a module as its source delivers it isn't in it. Drafts go to the owner before they are applied. A whole module (a new
  one, an update or a wording pass) follows `.claude/skills/module-update/`.
- **Commit messages:** `type(scope): what the user now sees`, for example
  `fix(run-dynamics): load counts every run type`.

Global laws also apply: `/home/finalforms/my-assistant/laws.md`.
