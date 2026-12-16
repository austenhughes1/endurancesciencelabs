# Courses: progress

Branch `feat/courses`, from 9d5d718 (= origin/main).
Brief (owner, 2026-12-12): an admin-only Courses section that runs a self-paced
course as a web app. v0 ships the shell and runs Module 0 of "Running Mechanics
and Physics" end to end; later modules arrive as content only. The content
package (`courses-content/`) is private and never committed.

## Order

- [x] (a) `courses-content/` in .gitignore (checked with `git check-ignore`); package placed at the repo root
- [x] (b) pure libraries + suites: validator, grading, stride model, maths protection, import plan (courses/lib/, courses/*.test.js, made-up fixture in courses/test-fixture/)
- [x] (c) Firestore rules for courses/* and users/{uid}/course* (emulator, project demo-courses: 23 checks, admin yes; other account, signed out and admin-on-another-user no; existing user-doc read and catch-all unchanged)
- [x] (d) /admin/courses/ import page
- [x] (e) /courses/ shell: course, module, lesson, test views; widgets
- [x] (f) docs/courses.md, AGENTS.md, account page link, npm test green (39 suites)
- [x] (g) local checks: validator over the real package; browser check (below)
- [x] report (2026-12-12); not deployed or pushed: waiting on the owner

## Checks (2026-12-12)

- Validator over the real `courses-content/running-mechanics`: 0 errors, 0
  warnings (21 files, 2 modules). Module 1's folder alone: 0 errors. First
  import plans 58 writes; the same package again plans 0.
- Browser, in the local render harness (mock Firebase with the site's rules
  ported, real marked/DOMPurify/KaTeX from jsdelivr), real package, admin:
  import, then each of the 16 lessons (Module 0 and 1): every formula
  typeset, 0 KaTeX errors, no stray `$`, tables rendered; lesson and reading
  ticks, paper notes, memo and a parking-lot item (add, tick) survive a
  reload; calculator in lesson 7 gives both brief vectors (0.333 s, 0.093 s,
  0.360, 2.18 BW, 1,498 N; 0.353 s, 0.093 s, 0.368, 2.13 BW, 1,255 N) and the
  no-flight message; skip test all right: passed, module "Skipped by test";
  exit test with wrong answers: 7 of 10, not passed; attempts listed on the
  module page; Module 1: 9 lessons, exit test only, no widget; Module 3
  locked. Re-import after reload: "already matches"; an edited lesson 3:
  1 write (`changed: l03`); `mc.correct` set to 7: refused,
  `module-00/questions.json: questions[7].correct`. Dark 1280 and light 390
  (no sideways overflow).
- Signed out, athlete and non-admin coach on /courses/, a module route and
  /admin/courses/: gate shown, app hidden, nothing rendered or read.
- Admin acting as an athlete: a lesson tick lands in the admin's own
  courseState; nothing is written to the athlete.
- Not checked: the real Firestore and the live site (no deploy); Safari and
  Firefox (the harness is Chromium); a folder picked by hand (the harness
  sets the folder input programmatically).
- Harness fixes made for this (in ~/esl-ux-audit/harness, outside the repo):
  its rules port gained the courses rules, and its nested-array check now
  resets inside a map, as the real SDK does (it refused
  `lessons[].sources`, which Firestore accepts).

## Decisions

- Kept from the brief: folder import in the browser; one shell with hash
  routing; self-marked rubrics; answers stored with questions while
  admin-only; one state document per course.
- Import writes only documents that differ (order-insensitive compare,
  `importedAt` ignored). That is what makes "import twice changes nothing" and
  "an edited lesson updates only that lesson" literally true.
- Routes `#/{c}/{m}/test/{t}` and `#/{c}/{m}/attempt/{id}`; the validator
  reserves lesson ids `test` and `attempt`.
- Ids that reach routes or doc ids are strict (`a-z0-9` and single hyphens);
  in-document keys (answer parts like `sem_r`, template fields, media) may use
  `_`. The real content uses underscores in part ids.
- A reading must have an entry in `sources[]` (the brief lists "a lesson or
  reading `sources` id missing"; readings carry no `sources`, and every
  reading in the content is in the ledger).
- `numericDefaults` from questions.json is stored on the module doc; question
  docs gain `order` (file order for fixed tests).
- Attempts with derivation/short questions save at submit with status
  `marking`; "Record my marks" completes them, so an abandoned marking is
  not lost. Follow-up self-checks save on any attempt and are not scored.
- Test drafts (draw + typed answers) live in localStorage until submit.
- Course page: modules first (status, lessons done, core readings done, a
  bar, passed/skipped), then how it works, then the parking lot.
- Libraries: marked 18.4.1, DOMPurify 3.5.1, KaTeX 0.19.1, pinned with SRI.
- No emoji in the UI (headless and some systems lack the font).

## To go live (owner)

1. Firestore rules: paste `firestore.rules.txt` into the console (or the
   rules-only deploy recipe) and publish. Test first in the Rules Playground:
   admin reads `courses/running-mechanics`; another uid is denied; the admin
   writes `users/<admin uid>/courseState/running-mechanics`.
2. Site: merge `feat/courses` to main and push (publishes /courses/,
   /admin/courses/ and the account page's two new links). No Cloud Function
   changes.
3. Sign in as admin, open /admin/courses/, choose
   `courses-content/running-mechanics`, review the table, Import.
4. Open /courses/ and take the Module 0 skip test.


## Live 2026-12-12

- Rules: `firebase deploy --only firestore:rules --project es-form-labs` (from a
  temp folder holding a copy of firestore.rules.txt). A signed-out REST read of
  `courses/running-mechanics` answers 403; `computed_ranges/male` still 200.
- Site: feat/courses fast-forwarded to main at 0717cb9; /courses/ and
  /admin/courses/ served.
- Waiting on the owner: import the package and take the Module 0 skip test.

## Papers in the page (2026-12-13, branch `feat/course-papers`)

Owner (2026-12-13): readings for paywalled papers had no paper; the owner has
the papers and wants the course to show its own copy in the page rather than
link out to one.

- [x] papers placed in the content folder, named after the reading
  (git-ignored): module-00 novacheck1998, winter1983, derrick2020; module-01
  kram1998, vanhooren2019, adams2016, garciapinillos2021, sheerin2019,
  oliveira2021, knudson2017, pataky2010, willy2018, taboga2021 (17.7 MB). Each
  checked by its first page; every paywalled reading in Modules 0 and 1 has
  one. No copy (all free, linked): kanko2021, uhlrich2023,
  vanmiddelaar2025, shahidi2026, godin2024, baumgartner2021, zandbergen2023.
- [x] validator (paper named after a reading, PDF, 40 MB; `paper` reserved),
  import plan (chunks, SHA-256, keep or remove), import page (reads PDFs,
  papers column), paper view, Open paper links in readings and lesson sources
- [x] the reading tick's "Read:" screen-reader text (which came along when the
  citation was copied) moved to the checkbox's aria-label
- [x] suites: course-validate 85, course-import 68; npm test green
- [x] owner (2026-12-13): hosting papers is fine; a paywalled paper's view must
  not be downloadable. Paywalled papers now open in the view-only reader
  (courses/paper-reader.js, PDF.js drawing to canvases); free ones keep the
  browser viewer with new tab and download
- [x] owner OK to commit and push (2026-12-13)
- [x] owner imported the content folder with its 13 papers (2026-12-13), after
  drag and drop was added to Course import (2cb204f, live)

Checks:

- Real package with papers: 0 errors, 0 warnings; first import 102 ops (31
  chunks) in 5 batches of at most 3.9 MB.
- Harness, admin: module-00 papers imported, "already matches" after; module
  page shows Open paper on all three readings; derrick2020 (two chunks) opened:
  the iframe's bytes are the file (1,168,058 bytes, SHA-256 equal), new-tab and
  download set (`derrick2020.pdf`); lesson sources link the paper; a reading
  with no copy says how to add one. Full package (17 MB): import done, the
  6.1 MB oliveira2021 read back from its 9 chunks with the same SHA-256.
  Headless Chromium has no PDF viewer, so the PDF drawn in the page was not
  seen; a real browser has to show that.
- Emulator, the real rules: the admin writes a 750,000-byte chunk in a batch,
  reads it back, lists and deletes; another account and signed out cannot
  read, list or write papers or chunks; a document over 1 MiB is refused
  (INVALID_ARGUMENT).
- Harness mock: firebase.firestore.Blob added (it had none).
- View-only reader, harness: winter1983 (scanned, 7 pages) drawn with ink on
  the canvases; no iframe, embed, download link or blob link on the page; only
  links are back and DOI; zoom 125% widens the pages (scrolls sideways), fit
  width brings them back; scrolled to the end, only pages near the screen are
  drawn (3 to 6 of 7); novacheck1998 (19 pages) after it, the old reader gone;
  derrick2020 (free) still has new tab and download; 390 px wide: pages fit,
  no sideways overflow.

## Equation sheet (2026-12-14, branch `feat/equation-sheet`)

Owner (2026-12-14): a section reached from the course page with every equation
covered in Module 0, each with a calculator to plug example numbers into; a
central spot for the equations and a tool in its own right.

Design: each module's content folder may hold `equations.json` (variables with
example numbers, and an expression for each variable the calculator can find);
the import puts it on the module doc; `#/{course}/equations` shows every open
module's equations with a calculator each (choose what to find, change the
numbers, see the working). Expressions are read by courses/lib/course-formula.js
(no eval); the validator checks each rearranged form against the examples.

- [x] course-formula.js + suite (parse, evaluate, TeX of the working, equation checks): 84 checks
- [x] validator (equations.json; module id "equations" reserved), import
  (buildPackage, docsFor, plan), fixture equations, suites: course-validate
  119, course-import 77; the import page's plan names equations added,
  changed and removed
- [x] page: course-page entry, sheet route, calculators, module and lesson links; styles.
  Also: the closed-book notice now names the equation sheet among what not to use;
  the parking lot's subtitle lost its "more than two sessions" (as the guard rail did)
- [x] docs/courses.md ("Equation sheet"), AGENTS.md; npm test exit 0 (course-formula 84,
  course-validate 119, course-import 77)
- [x] content: module-00/equations.json (private), 26 equations, 0 errors and 0 warnings;
  every card's starting numbers match the lesson's worked numbers
- [x] browser check (harness, fixture and the real module): 26 cards, every calculator starts with
  a result, no KaTeX errors, no page errors; Find, Reset and a bad number checked; 1280 dark and
  light, 390 and 360 light with nothing wider than the page. Fixed on the way (44599ab): jumps and
  deep links stopped under the sticky nav; "this lesson's 1 equation, each with"; a value wrapping
  from its unit. Content: two wide display equations stacked for phones
- [x] reported; owner OK, pushed 2026-12-14 (3c7a251), Pages built, live files match the commit.
- [x] imported 2026-12-14 at the owner's instruction, from Node with the page's own plan
  (52 writes, 0 deletes; course and both modules 2026-12-13.1 -> 2026-12-14.1; Module 0's
  26 equations added; papers unchanged). A second plan straight after had 0 ops.
  Left: the owner reads the lessons and the sheet on the live site
- [x] 2026-12-15, owner: the line under the sheet's title ("Every equation in the lessons so far,
  each with a calculator. ...") removed; app.js ?v=2026121501. npm test exit 0; harness 1280 dark and
  390 light: the title goes straight to "On this sheet", 26 cards, no KaTeX or page errors.
  Then, owner ("see the working sounds terrible"): the course page card's second line now reads
  "Use your own numbers or pick what to solve for, and see every step from the formula to the
  answer."; docs/courses.md and the code comment say "the steps". Harness 390 light and 1280 dark:
  card text as above, nothing overflows, no errors.
- [x] owner OK, pushed 2026-12-15 (3f42319), Pages built, live courses/index.html and app.js match the commit

## Runner metrics on the equation sheet (2026-12-15, branch feat/equation-metrics)

Owner: an input a runner cannot know (step time) should take the metrics they do have (GCT,
cadence, VO, body mass, pace) and convert, with the conversion shown ("60 / cadence").

Design: equations.json gains `metrics` (what a runner types, in Training Analysis's units:
cadence steps/min, GCT ms, VO cm, body weight lb, pace min/mi typed as m:ss) and `derived`
(worked out from metrics only: step time, contact time, mass in kg, speed, VO in metres). A
variable's `from` (an expression in those, the module's constants and the equation's other
variables) lets its box give way to the metrics ("Use cadence instead"); the working then shows
each conversion before the equation. Peak ground force, where it is an input, gets an estimate
from body weight, cadence and GCT (Lesson 2's half-sine model), marked as an estimate (≈).
Not offered where it would be circular (a box whose from uses what is found).

- [x] course-formula: parsePace/paceText, compileRun, runNeeds; checkEquation's from checks
  (names, one step at most, each metric once a card, within 2% of the starting value at the
  metrics' examples); suite 106
- [x] validator (metrics, derived, from fields; ids apart from constants and every variable;
  unused ones warned) + import (equationMetrics, equationDerived, only when given) + fixture
  (pretend-energy: mass from pretend body weight, speed from a pretend pace); course-validate 138,
  course-import 79
- [x] calculator (courses/app.js mountCalc): a link under a box swaps it for its metrics ("Use
  cadence instead" / "Use step time instead"); each conversion shown before the equation (a pace
  as m:ss and in seconds, each derived quantity, then the variable; ≈ for an estimate); Find keeps
  every number (a box coming back holds what its metrics gave); Reset undoes swaps. A missing
  metric is asked for by name. Harness, fixture: swaps, a bad pace, Find both ways, undo and Reset
  give the same answers, 0 errors; 1280 dark and 390 light, nothing overflows.
- [x] on the way: a number an expression writes prints as written (1609.344, not 1609.34), and a
  word in a product takes a times sign (0.4536 × weight); course-formula 109
- [x] docs/courses.md ("A runner's numbers", checks, stored fields, the calculator), AGENTS.md
  (layout, counts); npm test exit 0, nothing SKIPPED
- [x] content (private): 28 inputs on 16 cards take metrics; validator 0 errors / 0 warnings;
  every swap starts within 0.14% of its card's number
- [x] browser check (harness, real module): every swap, undo and Reset, and every Find choice
  with every swap on, give results with the conversion shown; 0 KaTeX or page errors; nothing
  overflows at 390 or 360 (the working text is a little smaller under 400 px)
- [x] owner OK ("yes push it and import"): pushed 2026-12-15 (23d7404), Pages built, the seven
  changed live files match the commit; then imported from Node with the page's own plan: 1 write
  (module-00: 16 equations changed, metrics and derived added), 0 deletes; a second plan had 0 ops.
  Left: the owner tries the swaps on the live sheet

## Metric table from synced runs (2026-12-15, branch feat/course-metric-table)

Owner: lesson 9's table should be built from the runner's synced Garmin or COROS runs, with a
suggested span that holds as many runs as it needs; the admin account uses the test account's.

- [x] courses/lib/metric-table.js + suite (41): repeats, span, suggestion, SD, MDC95, pods, warnings
- [x] courses/metric-table.js, widgets.js, app.js (ctx, builds), courses.css, index.html; docs, AGENTS
- [x] harness, real lesson text and made-up runs: suggestion, every control, unticking, a bad pace,
  save, reload, save on leaving, no runs, pod callable failing; 1280 and 390, nothing overflows;
  nothing written to the test account
- [x] owner OK ("yes push it and import"): pushed 2026-12-15 (79569fd), Pages built, the six changed
  live files match the commit; then imported from Node with the page's own plan: 2 writes (l09 and
  the module doc, only the widget field), 0 deletes, a second plan 0 ops. No rules or functions changed
- [ ] owner tries it on the live page: the first look at the test account's real numbers

## Connect Garmin Connect from the lesson (2026-12-15, branch feat/lesson-connect-garmin)

Owner: offer the connect UI in lesson 9's table when the runner has not connected Garmin.

- [x] courses/garmin-link.js + suite (11); the card in metric-table.js; coaching page returns to the lesson
- [x] the Garmin credit line under the table's title, missing from the first version
- [x] harness (made-up runs, the widget mounted as a learner): not linked with and without runs, linked,
  paused, COROS linked, and the trip to Garmin, /coaching/ and back; 1280 dark and 390 light
- [x] owner OK ("yes merge it and push"): pushed 2026-12-15 (4034137), the nine changed live files
  match the commit. Site only: no import, rules or functions
- [ ] a real link from the lesson: not possible while courses are admin-only, since the admin never gets the card

## Rounding and signs in course tests (2026-12-15, branch fix/course-test-rounding)

Owner: right answers were marked wrong for too few figures, or for a sign nothing asked for.

- [x] course-grade.js: the answer rounded to the digits typed counts (within 5%); the sign counts
  only on a part with `signed: true`; the page says both; validator checks `signed`
- [x] npm test exit 0, nothing SKIPPED; harness, real questions: take and review at 1280 dark and 390 light
- [x] content (private): edit 27, validator 0 errors / 0 warnings, import plan 5 writes, 0 deletes
- [x] the owner's own attempt re-marked with the new grader at the owner's request
- [x] owner OK ("yes push it and import"): pushed 2026-12-15 (e2870b4), the five changed live pages
  and scripts match the commit; then imported from Node: 5 writes, 0 deletes, a second plan 0 ops
