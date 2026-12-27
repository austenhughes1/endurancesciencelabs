# Courses

An admin-only section that runs a self-paced course as a web app. The first
course is "Running Mechanics and Physics". The shell (pages, code, rules) is in
this public repo; the course content is private and reaches the site only
through the import page, which writes it to Firestore.

Nothing beyond the admin's own use is built until the owner has completed
Module 4 in the app and two other people have completed Module 1.

## Pages

| Address | What |
| --- | --- |
| `/courses/` | One page, hash-routed (GitHub Pages has no rewrites). |
| `#/` | Course list; with one course it goes straight to it. |
| `#/{course}` | Summary, modules with status and progress, how the course works, parking lot. |
| `#/{course}/{module}` | Summary, done-when, tests and past attempts, lessons, readings (with paper notes), media, build, memo, sources. |
| `#/{course}/{module}/{lesson}` | Lesson body, its widget, its sources, previous and next, mark complete. |
| `#/{course}/{module}/test/{test}` | Take a test. |
| `#/{course}/{module}/attempt/{id}` | A submitted attempt: verdicts, solutions, self-marking. |
| `#/{course}/{module}/paper/{reading}` | The admin's stored copy of a reading, in the page (see Papers). |
| `#/{course}/equations[/{module}[/{lesson}]]` | The equation sheet: every open module's equations, each with a calculator; with a module or lesson it opens scrolled there (see Equation sheet). |
| `/admin/courses/` | Course import. |

Both pages gate with `requireAdmin` and read nothing until the admin is signed
in. Every course read and write uses the real account (`esLabs.realUser`), so
an act-as session never moves progress onto an athlete. Links to both pages sit
in the account page's Admin tools list.

A module the course lists as `planned` shows its title and done-when, locked.
A listed module that has not been imported says so. Lesson ids `test`,
`attempt` and `paper` and the module id `equations` are reserved by the
routes; the validator refuses them.

## Content package

`courses-content/` at the repo root, in `.gitignore`. Its README describes the
layout: `{course}/course.json`, `{course}/module-NN/module.json`,
`questions.json`, `lessons/*.md`, `module-NN/papers/{readingId}.pdf` (see
Papers) and an optional `module-NN/equations.json` (see Equation sheet). The
fields are those of the build brief
(12 Dec 2026), checked by `courses/lib/course-validate.js`:

- every error names the file and the field (`module-00/questions.json:
  questions[7].correct: must be an option index from 0 to 3, not 7`);
- warnings (a module's status disagreeing with the course list, a groups rule
  on a random draw, a time estimate) do not block an import;
- ids that reach routes or document ids (course, module, lesson, test,
  question, reading, source) are lower-case letters, digits and single
  hyphens; ids that are only keys inside a document (answer parts, template
  fields, media) may also use `_`;
- a reading's id must be in the module's `sources[]` ledger (the content
  convention: every reading is a source), as must any `sources` it lists;
- links (`freeUrl`, media `url`) must be http(s), so content can never carry
  a `javascript:` link once other accounts read it;
- a list directly inside a list is refused (Firestore cannot store it);
- a lesson file over 900 KB is refused (Firestore's 1 MiB document limit);
- an unknown widget id is allowed (it renders as "not available yet");
- the course shows no time estimates or weekly plan (the owner's decision,
  14 Dec 2026): a `weeks` field (course module list, module.json), a lesson's
  `minutes` or the course's `weeklyRhythm` is a warning, the import does not
  write `minutes`, and no page shows any of them;
- a paper must be named after a reading of its module, in lower case, start
  with `%PDF-`, and be at most 40 MB; a PDF in a `papers/` folder outside a
  module is a warning and is ignored;
- `equations.json` is checked expression by expression, and every
  rearrangement against the examples (see Equation sheet); `equations` or
  `equationConstants` (or `equationMetrics`, `equationDerived`) written in
  `module.json` is refused (they belong in `equations.json`).

The writing has its own standard, checked before an import and not by the
validator: `docs/course-lesson-standard.md`.

## Import

The admin chooses a course folder, or drags it onto the Package box (or one
module folder; the course must then already be in Firestore and list it). A
dropped folder is walked entry by entry (hidden files and folders skipped)
into the same paths the picker gives, so both make the same package. The page reads every `.json` and `.md`
file, and every PDF in a `papers/` folder as bytes with its SHA-256, builds the
package (`courses/lib/course-import.js`), validates it, reads
what Firestore holds and shows a table of what would change. Import writes
only documents whose content differs (key order and `importedAt` ignored), so
importing the same package twice writes nothing and an edited lesson rewrites
only that lesson. Lessons and questions no longer in a module are deleted
(after a confirm). Writes go in batches of 400, each document stamped
`importedAt`; a batch that fails stops the import, and importing again
finishes it. Import never touches `users/*`. Modules dropped from
`course.json` are not deleted; the course page lists modules from
`course.json`, so a stray module document is never shown.

## Firestore

```
courses/{course}                                 course.json + importedAt
courses/{course}/modules/{module}                module.json (lesson entries without bodies)
                                                 + numericDefaults from questions.json
                                                 + equations, equationConstants from equations.json (and equationMetrics,
                                                 equationDerived when it has them) + importedAt
courses/{course}/modules/{module}/lessons/{id}   { title, order, sources, widget, bodyMd, importedAt }
courses/{course}/modules/{module}/questions/{id} the question as authored + order + importedAt
courses/{course}/modules/{module}/papers/{reading}             { readingId, fileName, contentType, size, sha256, chunks, importedAt }
courses/{course}/modules/{module}/papers/{reading}/chunks/{id} { i, of, sha256, data: Bytes (at most 750,000), importedAt }
users/{uid}/courseState/{course}                 { lessonsDone, readingsDone, memos, parkingLot, moduleStatus, builds, updatedAt }
users/{uid}/coursePaperNotes/{course__module__reading}  { courseId, moduleId, readingId, fields: {templateId: text}, updatedAt }
users/{uid}/courseAttempts/{auto}                one test attempt (below)
```

`lessonsDone` and `readingsDone` map `module/lesson` and `module/reading` to a
timestamp; unticking deletes the key. `memos` maps a module id to `{ text,
updatedAt }`. `parkingLot` is an array of `{ id, text, moduleId, createdAt
(ms), done }`, written whole. `moduleStatus` maps a module id to `{ status:
'passed' | 'skipped', at, attemptId, testId }`. `builds` maps
`module/lesson` to what that lesson's widget saved (see Metric table). Progress keyed to an id that no
longer exists is left in place and ignored.

Rules (`firestore.rules.txt`): `courses/**` read and write for `isAdmin()`
only; the three user subcollections for `isAdmin() && request.auth.uid ==
userId`. Tested in the emulator (project `demo-courses`): admin allowed; any
other account, signed out, and the admin on another user's progress denied.

## Papers

The owner has copies of the papers the readings cite, paywalled ones
included. The course links to the publisher by DOI and shows the owner's own
copy inside the page; it never links to where a copy came from. A paper goes
in `module-NN/papers/{readingId}.pdf` in the content folder (git-ignored, like
the rest of the content).

- **Stored in Firestore, in chunks.** A paper doc holds the facts; its bytes
  sit in `chunks/` docs of at most 750,000 bytes (Firestore's limit is 1 MiB a
  document). Firestore was chosen over Cloud Storage because `courses/**` is
  already admin-only there, so no new rules or bucket were needed, and nothing
  makes a shareable download URL.
- **Written only when it changed.** The plan compares the paper doc, SHA-256
  included. A chunk's id starts with the first 16 hex digits of the file's
  SHA-256, so a new copy is written beside the old one: its chunks first, then
  the paper doc, then the old chunks are deleted. An import cut off midway
  leaves the old copy readable, and importing again finishes. Batches carry at
  most 4,000,000 bytes (the browser sends bytes as base64, and a request is
  limited to 10 MiB).
- **Kept or removed.** A module folder with no `papers/` keeps the papers
  stored, except one whose reading is gone, which is deleted. A folder with
  papers replaces the module's set whole: a stored paper not in it is deleted.
- **Shown in the page.** The module's readings show "Open paper" with its size
  when a copy is stored, and a lesson's sources link to it. The paper view
  reads the chunks and checks the size and SHA-256; a damaged or partial copy
  says so and asks for a fresh import.
- **Paywalled papers are view only** (owner, 2026-12-13: hosting papers is
  fine, but the view of a paywalled one must not be downloadable).
  `courses/paper-reader.js` draws each page into a canvas with PDF.js (6.5.438
  from jsdelivr, pinned with SRI; its worker is fetched with the same check and
  run from a blob URL), so the browser never gets a PDF: no object URL, no
  browser PDF toolbar, no download or new-tab link. Right-click and drag are
  off on the pages, and they do not print. Pages are drawn only near the screen
  and dropped when far from it; zoom out, fit width, zoom in. This removes
  every way the page offers the file; it cannot stop someone reading the bytes
  out of the browser's developer tools on purpose.
- **Free papers** (`access: "free"`) show in the browser's own viewer from an
  object URL, with "Open in a new tab" and "Download" (the URL is revoked on
  leaving). Some phone browsers do not show a PDF in a page; the view says to
  open it in a new tab.
- **Never public.** Papers are licensed to the owner. They are read only by
  the admin account, never committed, and **must not be served to any other
  account** if courses open to others: that means a rule that keeps
  `papers/**` admin-only while lessons open, not just leaving it as it is.

The content README in the zip says the app should never host papers; the
owner has since decided hosting is fine (2026-12-13), with paywalled papers
view only.

**Questions are stored with their answers and solutions**, readable because
only the admin can read courses. Before courses open to any other account,
answers and solutions must move out of client-readable documents (for example
to a callable that marks an attempt server-side), and the rules must change
with them.

## Tests

- A test's questions are those whose `tags` include its id. `fixed`: all of
  them, in file order. `random`: `count` drawn without replacement per attempt.
- A question whose numbers, options or key change gets a new id. The old one
  stays in `questions.json` with `"retired": true` and an empty `tags`: no test
  draws it, and a test already begun or submitted still shows what was asked and
  is marked against that. Wording and spelling may change in place.
- The draw and the typed answers are kept in localStorage until submit, so a
  reload mid-test loses nothing; a draft whose questions were removed by a
  re-import is dropped.
- Closed-book tests show a notice (no notes, lessons, papers or equation
  sheet); no solution appears before submit.
- Hints (the owner's request, 14 Dec 2026): a test with `"hints": true`
  shows each question's `hint` (markdown with LaTeX: the equation to use, the
  quantity to find first) behind a "Hint" disclosure under the prompt, and its
  start page says so. Opening a hint is not recorded and
  does not change the score. A test without `hints` shows none, even for a
  question that has one, so a question tagged for both tests can carry a hint
  for the exit test without giving it away in the skip test. The validator
  warns when hints are on and some or all of the pool's questions have none.
- `numeric`: one box per part; plain numbers, thousands separators, a sign
  (also the Unicode minus) and surrounding spaces. Right when
  `|x - answer| <= abs` or `<= rel * |answer|` (a 1e-9 relative slack absorbs
  floating-point rounding on the boundary); the part's tolerance, else
  `numericDefaults.tolerance`. A question is right when every part is.
  Also right: the answer correctly rounded to the digits typed, when that is
  within 5% (`0.09` for 0.0933, `1500` for 1498; not `0.1` for 0.0933).
  Rounding to two significant figures never moves a number more than 5%, so
  the page can promise under every numeric question that two are enough.
  The sign counts only on a part with `"signed": true`, and the page says so
  beside that box; elsewhere only the size is compared. The validator warns
  about a negative answer without it.
  `followUp` shows after submit as a self-check, not scored.
- `mc`: right when the chosen index is `correct`. The options show in a new
  order on every attempt (the owner's decision, 17 Dec 2026), drawn with the
  questions, kept in the draft and saved with the attempt as `optionOrder`
  (`{ questionId: [option index, ...] }`), so the review shows what was on the
  screen. `choice` and `correct` stay places in the question's own list. An
  attempt without `optionOrder` (saved before that date) shows the file's order.
  So no option, hint or solution may point at an option by its place; the
  validator refuses "none of the above" and the like.
- `derivation` and `short`: optional free text; after submit the solution and
  the rubric as checkboxes. Right when every rubric item is ticked.
- Pass rules: `count` (score >= need) and `groups` (each group meets `need`,
  `"all"` or a number).
- Every test can be taken ten times (the owner's decision, 17 Dec 2026;
  `MAX_ATTEMPTS` in `course-grade.js`). An attempt counts once it is submitted,
  marked or not; an unfinished draft does not. The module page, the test's start
  page and the review say how many are used, and after the tenth the test no
  longer opens while its past attempts still do. The page keeps this limit, not
  the Firestore rules, so if courses open to others it moves to the server with
  the marking (see the end of Papers).
- Submitting saves the attempt: `{ courseId, moduleId, testId, testTitle,
  contentVersion, startedAt, submittedAt, questionIds, optionOrder, responses,
  verdicts, ticks, followUpTicks, status, score, total, passed, groups,
  markedAt }`.
  With self-marked questions the status is `marking` (score and pass wait);
  "Record my marks" completes it. An unfinished marking shows on the module
  page as "Finish marking".
- Passing `skip` marks the module `skipped`; passing `exit` marks it `passed`
  (a pass is never lowered to skipped).

## Rendering

Lessons, prompts, hints, options, solutions and rubric items are markdown with LaTeX
(`$...$`, `$$...$$`, `\$` for a dollar). `courses/lib/course-math.js` pulls the
maths out to private-use-character placeholders, runs marked, sanitizes with
DOMPurify (no style, forms or inline styles), puts each formula back as an
escaped text span, then KaTeX typesets the spans. Links open in a new tab with
`rel="noopener noreferrer"`; DOIs render as `https://doi.org/<doi>`. Libraries
come from jsdelivr, pinned with SRI: marked 18.4.1, DOMPurify 3.5.1, KaTeX
0.19.1 (current stable on 12 Dec 2026). If they fail to load, text shows
plain.

## Widgets

`courses/widgets.js` renders a widget id named by a lesson (and points to it
from the module's build). Known: `stride-calculator` (arithmetic in
`courses/lib/stride-model.js`): cadence, contact time (ms) and optional mass
give step time, flight time, duty factor, half-sine peak force in body weights
(and newtons with mass) and mean force over contact; contact time at or above
step time shows "No flight phase: the half-sine model does not apply." Also
`metric-table`, `force-curve-check`, `stride-build`, `force-hr-build` and `stiffness-build`
(below). Any other id shows "not available yet".

A lesson can give its widget data to start from: `"widgetData":
"data/l10-example.json"` in its module.json entry names a JSON file in the
module folder. The validator wants an object with no list directly inside a
list (Firestore can't store one), at most 200 KB and with the lesson's text
under 900 KB; a lesson with widgetData but no widget is a warning. The import
stores it as the lesson doc's `widgetData` (only lessons that have it get the
field), and app.js hands it to the widget as `ctx.data`. Course content is
self-contained (owner, 20 Dec 2026: a lesson never needs outside data or
tools), so data a lesson's exercise needs comes this way, credited when it is
published data.

### Lesson blocks

A lesson's entry in module.json can place up to six blocks in the lesson
(owner, 27 Dec 2026: "The entire course should be self contained and not need
them to go out anywhere to do anything"), each either a tool or a box to
write in:

```json
"blocks": [
  { "id": "runner", "tool": "spring-mass-build", "before": "Part C: your own stiffness, with error bars" },
  { "id": "part-d", "write": "Part D: your page", "hint": "Markdown with LaTeX.", "words": 400 }
]
```

`before` names one of the lesson's `## ` headings; without it the block goes
after the lesson's text (and before the lesson's own `widget`). The page splits
the lesson's article there, so a block isn't styled as lesson text. A tool is
any widget id, saved as `builds["{module}/{lesson}/{id}"]`, with no
widgetData. A box to write in shows its heading, its hint and a word count
(with `words`, "aim for about …"), and saves as you type to the learner's
course state, `writing["{module}/{lesson}/{id}"]: { text, updatedAt }`. The
blocks travel in the module doc's lesson list, so a change to them rewrites
the module doc only. The validator checks the ids (lowercase, digits and
dashes, unique in the lesson), exactly one of `tool` and `write`, the heading,
`hint` (write only, at most 1,200 characters), `words` (20 to 2,000) and that
there are no other fields. The module page marks a lesson "tool" when its
widget or a block is one.

### Metric table

The owner's request (15 Dec 2026): the build lesson's table of a wearable's
metrics, filled from the runner's own synced runs. `courses/metric-table.js`
is the view, `courses/lib/metric-table.js` the arithmetic.

- **Whose runs.** The signed-in learner's; for the admin, whose own account has
  no synced runs, the owner's test account (`ADMIN_RUNS_UID` in `app.js`).
  Runs are only read. The table is saved on the learner's own account.
- **What it reads.** The last year of `users/{uid}/garminActivities` (Garmin,
  COROS, Strava and imported runs), with Training Analysis's Lever and
  exclusion marks (`shared/run-dynamics-data.js`), and pod values from the
  `listPodRuns` callable, which arrive after the table is drawn.
- **Which runs are repeats.** At least 10 minutes long, with a pace and a
  cadence, not excluded; the longest one of each local day; one surface
  (treadmill, outdoor, or Lever, which is its own group because body-weight
  support changes every metric); within a pace band. When five days have
  contact time, runs without it are left out.
- **The suggestion.** The most recent span that holds the number of days asked
  for (5, 10 or 20; 10 to start, the lesson's least is 5), at the pace with the
  most such days. A treadmill holds the speed, so it wins when it has as many
  days within the last 120. Never Lever runs. The band starts at 10 s a mile
  either way and widens (15, 20, 30) only when that finds no five days. The
  runner can change the surface, pace, band and dates, and untick runs.
- **The numbers.** Day-to-day variation is the sample SD (n - 1) of the days'
  values; smallest change is 1.96 x sqrt(2) x SD. Each metric counts its own
  days, and under five shows how many it has instead. A value is the
  whole-run average, not the steady stretch the lesson asks for: 5-second
  series are closed to clients and exist only for Garmin runs since they were
  first kept. The widget says so.
- **Warnings** when the runs come from more than one device, or only some have
  contact-time balance (the strap was probably not worn on the others).
- **The other three columns** are the learner's to write, from the papers. The
  sensor box starts with the device's name when the runs name one.
- **Connect Garmin Connect.** A runner with neither Garmin Connect nor COROS
  linked gets the connect card (`courses/garmin-link.js`): in place of the
  controls when there are no five repeat runs, under the run list when imported
  or Strava runs already fill the table. Garmin sends only runs recorded after
  the link, so the card also points to the import. Never for the admin: the
  link belongs to the signed-in account, and the admin is shown the test
  account's runs. Garmin always answers to `/coaching/`, which finishes the
  link; the press leaves the lesson's address in this tab's sessionStorage
  (`eslGarminBack`), and the coaching page goes back there with the result
  (`eslGarminResult`). When the approval ends in another tab, the runner stays
  on the coaching page. The link status comes from the user doc, through
  `RunData.S.profile`.
- **Garmin credit.** Under the title whenever the listed runs include one from
  Garmin, worded as in Training Analysis (`garminNames`).
- **Saved** in `courseState.builds["module-01/l09"]`: `{ widget, cells, sel,
  count, off, rows, devices, garmin, runs, savedAt }`. Any change saves after a moment;
  opening the lesson saves nothing. `runs` keeps each run's values, so the table
  a later module uses does not move when runs are synced or deleted.

### Force curve check

The owner's request (17 Dec 2026): Module 2 lesson 10's calculations in the
page. The owner chose check mode first: the learner does the sums in their own
spreadsheet and the page checks them, then the page's own numbers can be
opened. `courses/force-curve.js` is the view, `courses/lib/force-curve.js` the
arithmetic (suite `courses/force-curve.test.js`). Named by lesson l10 and the
module's build. Since 18 Dec 2026 ("Don't we want the spreadsheet and graph
tool in here too") the tool has its own spreadsheet and graph (Sheet, below),
so the sums can be done in the page as well as in the learner's own
spreadsheet. Since 20 Dec 2026 ("We want to have data already in there for
them", then "Everything in this course should be self-contiained") the sheet
starts with a real step, and Part 3 holds the write-up. Since 23 Dec 2026
("We aren't testing them; this all needs to be hand-held", said of Module 0
lesson 7, then "do lesson 10 the same way") it isn't a test: the lesson's How
to use this gives every formula, the cell it goes in and why, the starting
sheet has a heading over every column to fill and a label beside every
result, and the example's guide puts the same formulas next to the sheet and
Part 2's cards. "Check my answers" stays as the way to find what's off, and
the page's numbers open at any time. Since 23 Dec 2026 ("let's just have the
spreadsheet fuly filled in ... For question with an answer input for numbers,
have a hint that explains what the field is looking for, and what cel it is in
the spreadsheet") the starting sheet comes with every formula in place, How to
use this says what each cell holds and why, and every number answer box (Part
1's seven, each card's two) has a line under it: what it's asking for (the
tool's own words, `ANSWERS[].what` and `FIT_WHAT`) and the cell the example
has it in ("It's in L2 on the Curve tab."). How to fill a box in, the number
or the cell (`=L2`), is said once above them. The tool reads as filled in when
the example's D2 holds a formula; with an example without its formulas it
reads as before.

- **The example** is lesson l10's widgetData,
  `module-02/data/l10-example.json` in the course content, read by
  `CourseForceCurve.example()`: each tab's cells as tab-separated text,
  settings (time, force, mass, step, flip, columns), Part 2's rows, rate column
  and starting rates per card, a graph per tab, a credit with links, and a
  `guide`: per tab, the cells How to use this goes through, in its order, each
  with `cell` (A1 to Z999), `what`, `type` (the formula) and `fill` (it goes
  down the column), at most 60 a tab. The tool shows a tab's guide as "What's
  in each cell of the Curve tab" (closed; with an example without formulas,
  "The formulas, cell by cell", open; on a phone each row stacks, so a formula
  never wraps): the Curve tab's above the sheet, the Step rate tab's above
  Part 2's cards. `answers` maps an answer box to its cell (`dvz: "L2"`,
  `"a.rate": "C6"`: Part 1's on the Curve tab, a card's on Step rate), and
  `settings.start` (simple or exact) is the starting speed the example's
  formulas use. Only what's well formed is kept. The starting sheet itself is
  built from the guide by `courses-content/sheets-filled-2026-12-23/mk-filled.js`
  (each formula in its cell, the ones marked fill copied down to row 82). The step is one contact from Fukuchi, Fukuchi &
  Duarte (2017), PeerJ 5:e3298, data at figshare 10.6084/m9.figshare.4543435,
  CC BY 4.0: runner RBDS008 (69 kg, rearfoot), 3.5 m/s on an instrumented
  treadmill, 300 Hz, samples 8136 to 8216 of `RBDS008runT35forces.txt` (Fy
  vertical, Fx forward-and-back, braking negative), times turned into ms.
  Step time 370 ms, the trial's average over 79 steps. With the tool's sums:
  change in vertical speed 1.018 m/s, starting speed -0.509 (simple) or
  -0.671 m/s (exact), sink 4.9 or 6.6 cm, impulse 0.1% over body weight x
  step time, braking 0.226 and push-off 0.226 m/s. The Step rate tab has
  Heiderscheit's two points (A:B) and Lieberman's table (D:F), drawn as dots
  with the fitted line.
- **When it's used.** With nothing saved, or a save with no points (its
  settings then follow the example's), the tool starts from it. A save with
  its own sheet, or the old vert and fore text, keeps that. The credit sits
  above the sheet with "Put the example step back", which puts the example's
  data columns (A to C, through the last column its settings name;
  `CourseForceCurve.dataWidth`) of the Curve tab back, clearing anything else
  in them, and its formulas, headings and labels further right, without
  clearing anything else there (`putBack`), with the curve's settings, as one
  change that the sheet's Undo takes back; whatever the learner added in other
  cells, the Step rate tab, Part 2, the answers and the write-up stay.
- **The guided layout** (lesson 10's How to use this, edit 40), checked in the
  sheet engine against the tool's own numbers: Curve D acceleration
  `=(B2-69*9.81)/69`, E speed change and F height from a standing start (the
  trapezoid rule, from 0 in row 2), G speed `=E2+$L$7`, H height in cm, I and J
  the same for forward-and-back; L2 to L13 the results (change, contact,
  flight, both starting speeds, the one used, sink `=-MIN(H2:H82)`, impulse
  `=69*(L2+9.81*L3)`, body weight x step time, braking `=-MIN(J2:J82)`,
  push-off, difference), labelled in M. Step rate: Heiderscheit in C5:C7
  (interpolation), Lieberman in F8:F13 (SLOPE, INTERCEPT, the line at 84.5,
  10% less, the rate, % quicker). The cells are 112 px so the headings fit.
- **Part 3, the write-up**: one text box for what lesson 10 asks the learner
  to write, at most 20,000 characters, saved as `notes`.

- **Part 1 input.** The points are on the sheet's Curve tab. It starts with
  the headings Time, Vertical force and Forward-and-back force in A1:C1, and
  four column pickers say where the points are: time, vertical force,
  forward-and-back force (or none) and the forward-and-back curve's own time,
  since a digitizer rarely gives both curves the same times. A line under the
  pickers says what was read ("48 points from A and B, 0 to 188 ms"). A row
  without a number in both columns is left out, and one with a number in just
  one of them, or an error, is counted. Choosing the same column twice says so.
  Points out of time order are sorted, and the page says so. At most 2,000
  rows. Settings: time in ms or s, force in body weights or newtons, body
  mass (required), step time in ms (optional), and "Braking is drawn upward on
  this curve" (flips the forward-and-back sign).
- **The sums** are the lesson's own: the trapezoid rule as a running total, on
  (force - weight) / mass for vertical speed and on the speed for height. g is
  9.81. Contact time is the first point to the last. Starting speed: simple,
  -change / 2; exact, -(h0 + change x tf - g tf^2 / 2) / T_step, with h0 the
  height from a standing start and tf = T_step - contact (needs the step time;
  a step time shorter than the contact falls back to simple and says so).
  Braking and push-off split a slice at the straight-line zero crossing; giving
  each slice whole to its sign (a SUMIF on the slices) also counts as right.
- **The two checks.** Rule 1, vertical impulse against body weight x step time:
  agree within 3%, also put as change against g x tf. Rule 2, push-off minus
  braking within 0.03 m/s (lesson 2's air resistance at 4.5 m/s), rounded to
  0.01 first.
- **Answers.** Seven boxes, each a number or a cell on the Curve tab (`=E49`,
  or any formula; the value shows under the box as it's typed, and an empty
  cell, text or an error says so in place of a mark): change in vertical speed, starting speed (with the
  choice, simple or exact), how far the body sank (cm), vertical impulse (N·s),
  braking, push-off, push-off minus braking. "Check my answers" marks each: a
  match is within 2% (or 0.005 m/s, 0.05 cm, 0.5 N·s); signs count only for the
  starting speed and the difference; sizes ignore them. A miss names the slip
  when it is one: body weight left in, the other starting speed, the wrong sign,
  meters, body-weight-seconds, N·s, the impulse of force minus weight, times in
  ms or s; otherwise about how far off. Any change after checking clears the
  marks until the next check.
- **The page's numbers** (behind "Show the page's numbers", which is open to
  anyone who has pasted points): a summary beside the learner's answers, both
  checks, the first slice worked out step by step, four charts (force minus
  weight, vertical speed, height, forward-and-back) with a crosshair that reads
  every chart at one time (pointer or arrow keys), every column, and a CSV of
  each curve's columns.
- **Warnings** from the curve's own numbers: times that look like the other
  unit, a contact outside 80 to 500 ms, a vertical peak that looks like the
  other force unit, more than 1 m/s of braking or push-off, and a
  forward-and-back curve that starts positive and ends negative (the box).
- **Part 2.** A card per study (Heiderscheit et al. 2011, Lieberman et al.
  2015): rows of step rate and braking, a least-squares line (through both
  points when there are two), and where the line comes to the cut (10% to
  start) below its own value at the starting rate. Three columns give a choice
  of rate column ("Asked for" or "Measured"), each with its own starting rate
  and answers. Answers: the rate (within 0.5%) and how much quicker (within
  0.3 points or 2%). Named slips: the other rate column's answer, 10% below the
  table's own value at the starting rate, and the change in rate given as a
  percentage. The card opens to the line, the steps and a chart. Its answers
  can be cells on the Step rate tab (`=F3`), and "Put these rows in the sheet"
  copies its rows there, headed, in the first empty columns after a blank one,
  and shows that tab.
- **Chart colours**: the accent and coral hues at steps that pass the dataviz
  palette validator on each theme's panel (dark #02b49d / #f36027, light
  #088776 / #ce4606); gray is the theme's muted text colour.
- **Saved** in `courseState.builds["module-02/l10"]`: `{ widget, cols, time,
  force, mass, step, flip, start, ans, checked, shown, fits: { a, b }, notes,
  sheet, savedAt }`, everything as typed. `cols` is `{ time, vert, fore, foreTime }`,
  column letters. Each fit is `{ rows, cut, col, by, checked, shown }`, where
  `by` maps a rate column ("0" or "1") to `{ ref, rate, pct }`. `sheet` is
  `{ tabs: [{ name, cells }], active, graphs }`: `cells` is the tab's cells as
  one JSON string (rows of strings, as typed), since Firestore holds no arrays
  of arrays and a merge would keep cleared keys of a map; `graphs` is one per
  tab, in tab order, `{ x, ys, dots, fit }` or null. Past 700,000 characters of
  cells the sheet isn't saved (the last saved one stays) and the page says so.
  A save from before the sheet has `vert` and `fore` text: it opens with those
  points in the sheet (three columns in A:C, or vertical in A:B and
  forward-and-back in D:E with the pickers set), and the old fields stay in the
  document until the next save, which leaves them unread.
  Any change saves after a moment; opening the lesson saves nothing.

### Sheet

The spreadsheet in lesson 10's tool. `courses/lib/sheet.js` is the engine
(pure, no DOM; suite `courses/sheet.test.js`), `courses/sheet.js` the grid and
graph (`CourseSheetView.mount(host, { id, tabs, active, graphs, start, label,
onChange, onCompute, widths, noGraph })`). Any widget can mount one; the force
curve check, the stride build and both stretch sheets do.
`widths` (`{ tabName: { column: px } }`) gives a column a least width where
its labels sit below row 1; `noGraph` names tabs with no graph under them. `sh.putCells(tab, [{ r, c, raw }])` puts cells in as one
change Undo takes back, leaving the rest.

- **Size.** Columns A to Z, rows 1 to 1,000, 2,000 characters in a cell, per
  tab. Each tab is its own grid; the tool's are Curve and Step rate. A column
  is as wide as its heading in row 1 needs, up to 260 px (one style rule per
  wide column, measured in the grid's font), so a heading and its unit can be
  read; the rest are the widget's cell width (`--sh-cell`).
- **A save and the starting sheet** (owner, 23 Dec 2026: "Have the headers all
  filled in on the spreadsheet, with the header names and units. And ensure the
  sample data is always prefilled for a new user"). `S.topUp(cells, exCells,
  { newer, before })` gives a saved tab what the lesson's starting sheet has:
  a tab with no numbers in the columns where the starting sheet has its numbers
  gets all of it, in cells that are empty or only text; otherwise, with
  `newer`, its headings and labels go into empty cells, or over a text the
  starting sheet had there before (`before`, by address, from the example's
  `before`), and, while the tab's data is still the sample (in the columns
  where the starting sheet has numbers and no formulas, each cell the same
  number or empty), its calculation goes into the tab's empty cells: the
  formulas and the numbers in formula columns (a running total's starting 0).
  A learner's numbers and formulas are never written over, and a curve of
  their own gets no formulas made for the sample. The widgets run it on every
  load and save `exSig` (`S.signature` of the starting sheet), so a save is
  topped up once per starting sheet: a heading or formula the learner deletes
  stays deleted. The force curve check also puts the example's settings back
  when the Curve tab was filled, takes the example's starting speed when its
  formulas went in, and Part 2's cards get the studies' rows whenever they
  have none.
- **Formulas** read like Excel's: `+ - * / ^ %`, `&` for text, comparisons,
  A1 references with `$`, ranges (`B2:B48`, `B:B`) and another tab's cells
  (`'Step rate'!B2`). Precedence is Excel's (a minus sign binds tightest, so
  `-2^2` is 4; `^` goes left to right). Functions: SUM, AVERAGE, MIN, MAX,
  COUNT, SUMIF, COUNTIF, SUMPRODUCT, SLOPE, INTERCEPT, FORECAST (and
  FORECAST.LINEAR), CORREL, STDEV (and STDEV.S), AVERAGEIFS, COUNTIFS,
  FISHER, FISHERINV, INDEX, MATCH, IF, AND, OR, NOT, ABS, SQRT, EXP, LN, LOG10,
  INT, SIGN, ROUND (half away from zero), MOD, POWER, PI, SIN, COS, TAN, ASIN,
  ACOS, ATAN (radians, as in Excel), RADIANS, DEGREES. No `eval`: a parser
  and an evaluator that works through the cells in dependency order, so a
  thousand-row running total needs no recursion. A loop shows `#CIRC!`.
- **Errors** are Excel's (`#DIV/0!`, `#VALUE!`, `#REF!`, `#NAME?`, `#N/A`,
  `#NUM!`, `#CIRC!`) and carry the cell they started in. Selecting one says why
  in plain words and where it came from ("It divides by zero, or by an empty
  cell.").
- **Editing.** Type into a cell or the formula bar. Enter goes down and Tab
  across. While a formula is being typed, clicking or arrowing puts in a cell's
  address (dragging, a range), and F4 cycles the `$` signs. Fill: drag the
  corner square, or double-click it to fill as far as the column beside it
  goes; a formula's addresses shift, and two or more numbers continue as a
  series. Ctrl+D copies down. Copy, cut and paste work inside the sheet and
  with Excel, Google Sheets, CSV and digitizer exports (tabs, commas or
  semicolons; decimal commas turn into points when no cell has a point). Undo
  and redo, 200 steps. Download this tab as CSV.
- **On a phone** a tap selects a cell, and a double tap or the formula bar
  edits it. The corner square drags by touch too, and Fill down does the same
  from a button. Dragging across cells selects only with a mouse or pen, so
  the page still scrolls by touch.
- **Display.** Numbers as Excel's General format, 11 characters; text left,
  numbers right. Row 1 is read as the column headings for the pickers and the
  graph.
- **Graph**, under the grid: one column across the bottom and up to three up
  the side, each in its own panel on the same x axis (never two scales on one
  panel). Lines or dots, and with dots the least-squares line. A crosshair
  reads every panel at one row (pointer or arrow keys), and each panel has a
  text description. Colours: the force curve check's accent (dark #02b49d,
  light #088776).
- **Keyboard and screen readers.** The grid is a `role="grid"` table with the
  active cell as `aria-activedescendant`. Arrows, Home, Page Up and Down,
  Ctrl+arrows to the edge of the data, Ctrl+Home to A1, Ctrl+A for the cells in
  use, Shift to extend, F2 to edit, Delete to clear.

### Stride build

Module 0's build lesson (lesson 7): `courses/stride-build.js`, checks in
`courses/lib/stride-build.js` (pure, suite `courses/stride-build.test.js`).
The stride calculator as above, and under it, "Build it yourself": a sheet
(one tab, Stride) with the calculation in it. It isn't a test (the owner,
23 Dec 2026), and since the same day the starting sheet has the five formulas
in every row ("let's just have the spreadsheet fuly filled in"): the lesson's
How to use this says what each column does and why, and the tool repeats the
formulas in a box above the sheet ("What's in each column, in row 2:", then
how to add a row of one's own: type it in row 7, select E6 to I6 and Fill
down, or on a phone one column at a time, since touch can't drag-select).
"Check my sheet" is there for a learner who changes a formula or adds a row.
With a starting sheet without formulas (E2 not a formula) the box reads "In
row 2, type:" as before.

- **The starting sheet** is the lesson's widgetData
  (`module-00/data/l07-example.json`): `tabs.Stride`, rows tab-separated, one
  a line; `graphs.Stride` (`x`, `ys`, `dots`, `fit`); `credit` (`text`,
  `links` of `label` and `url`, http or https only). Its columns are Recording,
  Mass (kg), Cadence, Contact (s), then the five the learner builds (Step (s),
  Flight (s), Duty factor, Peak (BW), Peak (N)), then Measured (BW), the
  treadmill's peak: short, so they fit the tool's 96 px cells. Rows 2 and 3 are
  the lesson's two check cases; the rest are one runner of Fukuchi et al. 2017 (CC
  BY 4.0) at 2.5, 3.5 and 4.5 m/s, worked out from the dataset's force files
  the paper's way: 10 Hz low-pass (second order, forward and back), contact
  while vertical force is above 20 N, the average of every step in the 30 s
  trial. The graph starts as the estimate and the measured peak against
  contact time, as dots. "Put the starting sheet back" puts back only the
  cells the starting sheet fills (`sh.putCells`), formulas included, as one
  change Undo takes back; the learner's own columns and rows stay.
- **The check** finds the columns by their headings in row 1 ("Step",
  "Duty", "Peak … (BW)", "Peak … (N)", "Measured", and so on, long forms too), and
  where a heading isn't there, by where the starting sheet puts it. Every row
  below row 1 with a cadence or a contact time is checked against the stride
  model, from that row's own inputs, so a row the learner adds (their own
  watch's numbers) is checked too. A cell is right within 0.5%, close within
  2% ("Did a number get rounded along the way?"), otherwise wrong, and a wrong
  one is matched against the slips the page knows: steps per second, a stride
  instead of a step, minutes; flight the wrong way round; duty factor over one
  step, as a percentage, or of flight; the average over contact, no +1, π for
  π/2, newtons in the body-weight column; no g, g = 10; and the right formula
  on the learner's own wrong column before it. A row with only one input, a
  contact time over 2 (milliseconds), a zero, or no flight (no peak to check)
  gets a note instead. After the first check the results follow the sheet as
  it changes.
- **The page's numbers** (after "Show the page's numbers"): every checked
  row's five numbers, the measured peak and how far the half-sine reads from
  it. The formulas aren't repeated there: they're in the box above the sheet.
- **Saved** with the learner's progress, `courseState.builds["module-00/l07"]`:
  `{ sheet: { tabs: [{ name: "Stride", cells: JSON string }], active, graphs },
  checked, shown }`. A sheet over 700,000 characters isn't saved, and the page
  says so.

### Stretch sheets

`courses/stretch-sheet.js` is the frame both builds below share
(`CourseStretchSheet.mount(host, ctx, spec)`): whose stretches (two buttons),
what was left out and why, the box of formulas, "Use the … most stretches
share", "Start again" or "Put the made-up runner's sheet back", the sheet, the
results in words, and a "Before you look" box with a button that shows the
last result only when asked. A lesson's spec gives its sheet (from a pure lib),
its words, the action's cell and which runs it can use. Each of one's own runs
is one row of whole-run averages, since clients can't read laps or series; a
run counts when it isn't excluded or a Lever run, lasts at least 10 minutes,
and, outdoors, climbs no more than 10 m per km. The newest 300, oldest first.
The page starts on the saved choice, else one's own runs when there are at
least five, else the made-up runner. Saved as `{ source, before, shown,
sheets: { mine, example } }`, each sheet `{ tabs: [{ name, cells: JSON string
}], active, graphs }`; over 700,000 characters isn't saved, and the page says
so. Lap or second-by-second stretches from one's own runs would need a
callable (laps and 5-s series are only on the server) and a deploy.

### Force and heart rate

Module 4's build lesson (lesson 11), build parts 2 and 3: `courses/force-hr.js`
(a stretch sheet spec), the sheet's layout and readers in
`courses/lib/force-hr.js` (pure, suite `courses/force-hr.test.js`). Widget id `force-hr-build`. Part 2 plots heart
rate against body weight over contact time ($X = W_b/t_c$) across every pace,
and part 3 heart rate against contact time at one pace. Built 27 Dec 2026 on
the owner's word ("build the lesson 11 tool").

- **Whose stretches.** The learner's own synced runs or a made-up runner's,
  chosen by two buttons ("The test account's runs" for the admin, who reads the
  test account as the metric table does). Clients can read only whole-run
  averages, so each of one's own runs is one row: a run counts when it isn't
  excluded or a Lever run, lasts at least 10 minutes, has a contact time and a
  heart rate, and, outdoors, climbs no more than 10 m per km. The newest 300,
  oldest first. The page says how many were left out and why, credits Garmin
  where the runs came from it, and says that whole-run averages have no minute
  into the run or temperature (the learner can type those in). The made-up
  runner is the lesson's widgetData (`module-04/data/l11-example.json`:
  `runner` with `label`, `weightLb`, `restHr` and `rows`, tab-separated, one
  stretch a line): 44 stretches with minutes and temperatures, so every check
  works. The page starts on the saved choice, else one's own runs when there are
  at least five, else the made-up runner.
- **The sheet**, three tabs. Stretches: Date, Pace, Speed (m/s), Contact time
  (ms), Heart rate (bpm), Minutes into run, Temperature, then three formula
  columns in every row: H, body weight in newtons over contact time in seconds
  (`Results!$B$3*9.81/(D/1000)`); I, the Kram-Taylor power (0.262 × H); J,
  "yes" within 2% of the chosen pace. One pace: date, contact time and heart
  rate of the "yes" rows only. Results: labels in A and values in B, with
  the learner's settings in B2 to B6 (body weight in pounds, from the profile
  when it has one; the chosen pace as a speed; resting heart rate; the minute
  that splits early from later), part 2 in B9 to B16 (count, three CORRELs,
  the slope, the slope of a rise in proportion above rest, AVERAGEIFS of heart
  rate early and later at the chosen pace) and part 3 in B19 to B25 (count,
  CORREL, its 95% interval by FISHER and FISHERINV, 2/√n, STDEV, the slope).
  Results has no graph; the other two plot dots with the fitted line. A box
  above the sheet lists the formulas and what each Results cell holds. "Use
  the pace most stretches share" puts the speed with the most stretches within
  2% into B4 (ties: the smaller spread, then nearest the mean), as one change
  Undo takes back.
- **In words**, under the sheet: part 2's three reasons the tight line proves
  nothing (speed, drift, heart rate isn't metabolic rate), each with the
  learner's numbers, and the slope against a rise in proportion, with the
  note that a match wouldn't make the theory right. Part 3 asks first ("Before
  you look", a box saved with the build), then "Show what my result means"
  gives the correlation, its interval and what an interval below zero, above
  zero or across zero means.
- **Saved** as `courseState.builds["module-04/l11"]` (see Stretch sheets).

### Stiffness from your watch

Module 3's build lesson (lesson 11), part C: `courses/stiffness.js` (a stretch
sheet spec), the sheet in `courses/lib/stiffness.js` (pure, suite
`courses/stiffness.test.js`). Widget id `stiffness-build`. Built 27 Dec 2026 on
the owner's word ("use the tool for Module 3 lesson 11 too"). Parts A and B
are the spring-mass runner, below.

- **Whose stretches.** One's own runs need a cadence and a contact time; the
  page says a workout's whole-run average mixes repetitions with recoveries,
  so the learner types repetitions in from laps and marks rows easy or workout
  in column B. The made-up runner (`module-03/data/l11-example.json`: `runner`
  with `label`, `weightLb`, `legM`, `rows` of date, kind, speed, cadence,
  contact ms, vertical oscillation cm) has six easy runs, six repetitions of
  one workout and five other steady stretches, 70 kg and a 0.93 m leg like
  lesson 6's runner.
- **The sheet**, three tabs. Stretches: Date, Kind, Pace, Speed, Cadence,
  Contact time, Vertical oscillation, then in every row Morin et al.'s method
  (lesson 6): H flight time (60,000/cadence − contact), I peak force in body
  weights (π/2 × (flight/contact + 1)), J how far the body sinks, K how much
  the leg shortens (with the leg length, Results B4), L vertical and M leg
  stiffness (kN/m), N and O leg stiffness with contact time shorter and longer
  by Results B5 (7%) with the step time kept, so flight takes up the
  difference (lesson 6's runner: +18.8% and −15.1%, the lesson's 19% and 15%),
  P "yes" within 2% of the chosen cadence (Results B6) with an oscillation, Q
  the easy rows' leg stiffness. One cadence: date, flight time and
  oscillation of the "yes" rows. Results: settings in B2 to B6; step 4 in B9
  to B20 (counts, AVERAGEIFS of speed, cadence and both stiffnesses for easy
  and workout, CORREL of each stiffness with speed); step 5 in B23 to B25
  (count, CORREL and 10 × SLOPE of oscillation on flight); steps 6 and 7 in
  B28 to B31 (easy leg stiffness at the short and long contact, STDEV of Q,
  workout less easy). The Stretches graph plots both stiffnesses against
  speed; One cadence, oscillation against flight.
- **In words:** step 4 (easy against workout, with the change in cadence),
  step 5, step 6's range ("quote it as …", and a note below 3.33 m/s, the
  slowest the method was tested at), and, after "Before you look", step 7:
  the difference against the easy runs' spread, "within" (you haven't found
  one) or "beyond" (check cadence and the watch first), with at least three
  easy stretches and one workout stretch.
- **Saved** as `courseState.builds["module-03/l11"]` (see Stretch sheets).

### Spring-mass runner

Module 3's build lesson (lesson 11), parts A and B, in the page: the view
`courses/spring-mass.js`, the maths `courses/lib/spring-mass.js` (pure, suite
`courses/spring-mass.test.js`). Widget id `spring-mass-build`, placed in the
lesson as a block (Lesson blocks), so it saves as
`courseState.builds["module-03/l11/{block id}"]`. Built 27 Dec 2026 on the
owner's word: "The entire course should be self contained and not need them to
go out anywhere to do anything". It replaces the Python, notebook or outside
spreadsheet the lesson used to send learners to.

- **One contact, a row a millisecond.** The lesson's spreadsheet, filled in.
  Contact (300 rows, 0.3 s): time, x, y, the two speeds (new speed = old
  speed + acceleration × the step, then new position = old + new speed × the
  step), leg length, spring force (zero once the leg is back to L0),
  accelerations, the two forces in body weights and "foot down" (1 until the
  first row the leg is back to full length). Results: settings in B2 to B10
  (checkpoint 1's runner: 72 kg, 1 m, K_LEG 15.49, 0.5 rad from upright,
  1.6 and 0.245 √(gL0)); one contact in B13 to B23 (contact time, peaks, sink,
  take-off speed up, B19 take-off less landing, speed lost, braking impulse,
  flight, step rate); part B's start in B26 to B31 and the changes in B32 to
  B38. The sheet's trig functions (SIN … DEGREES) came with it. The graph is
  both forces against time.
- **Buttons.** Find the K_LEG, or the speed down, that makes take-off mirror
  landing (`sheetMirror`, a root search on `euler()`, which does the sheet's
  sums in the same order, so the answer is the sheet's own); "Keep these as
  the start" (B26 to B31); part B's third way, stiffness rising 1% for each 1%
  of step rate from the start (`sheetFollow`, needs the start). Each is one
  change that Undo takes back. A line under the buttons says what the contact
  gives, whether it mirrors, and part B's changes against the start.
- **Many steps.** The same runner worked out accurately (Dormand-Prince 5(4),
  relative tolerance 1e-10, take-off and falls found by bisection), apex to
  apex up to 24 steps: mass, leg, first top, speed, stiffness (kN/m) and
  angle, starting as Seyfarth et al.'s runner (80 kg, 1 m, 5 m/s, 20 kN/m,
  67°). "Run it" gives the steps, why it stopped and a chart of each top's
  height; "Try 65 to 70°" is checkpoint 2's table (6, 15, 24 … 24, 3, 1); the
  map counts 494 pairs (62–74° by 1°, 8–45 kN/m by 1) at 5, 4, 3.5 or 3 m/s
  (78, 27, 5, 0 last 24 steps), drawn a row at a time so the page stays
  responsive, with the rule k = 1600/(1 − sin α0) over it and the lasting
  band in words below.
- **Saved:** `{ sheet: { tabs, active, graphs }, many, mapSpeed }`. The
  Contact tab is saved as `{ fresh: true, cells: '' }` while it matches the
  starting sheet (300 rows of formulas would be about 200 KB); the whole save
  is then under 2 KB.

## Equation sheet

The owner's request (14 Dec 2026): one place with every equation in the
lessons, each with a calculator to try numbers in. The course page shows an
"Equation sheet" card under Modules ("N equations from the lessons, each with
a calculator") when any open module has equations; a module page, and a lesson
page whose lesson has equations, link to their part of the sheet, which opens
scrolled there. Modules the course lists as `planned` are left out. The sheet
starts with a contents list (lesson by lesson; each title jumps to its card),
then one section per module: its constants, then each lesson's equations.

**Content.** A module's optional `equations.json`, beside `module.json`. The
made-up course in `courses/test-fixture/` has one:

```json
{ "schema": 1, "moduleId": "module-00",
  "constants": [ { "id": "g", "value": 9.81, "tex": "g", "name": "Pretend gravity", "unit": "m/s²" } ],
  "equations": [ {
    "id": "pretend-step-time", "title": "Pretend step time", "lesson": "l01",
    "tex": "T_{step} = \\frac{60}{\\text{cadence}}",
    "text": "Pretend: one step lasts 60 over the cadence.",
    "vars": [
      { "id": "cadence", "tex": "\\text{cadence}", "name": "Cadence", "unit": "steps/min", "example": 180 },
      { "id": "T_step", "tex": "T_{step}", "name": "Step time", "unit": "s", "dp": 3 } ],
    "solve": [ { "for": "T_step", "expr": "60 / cadence" }, { "for": "cadence", "expr": "60 / T_step" } ],
    "also": [ { "name": "Pretend stride time", "unit": "s", "expr": "2 * T_step", "dp": 3 } ],
    "notes": [ { "if": "cadence < 150", "text": "Pretend note: a slow cadence." } ]
  } ] }
```

- `tex` is the equation as shown; `text` (markdown with LaTeX) says what it
  means. `lesson` must be one of the module's lessons.
- `vars`: at least two. `tex` is the symbol in the steps, `name` the label
  (a symbol that is only `\text{...}` is not repeated beside the name), `dp`
  (0 to 6) fixes the decimal places shown; without it a number shows 4
  significant figures, and below 0.0001 or from a billion in powers of ten.
- `solve`: the calculator finds `solve[0]` first; each further entry adds a
  choice under "Find". Every variable except the one `solve[0]` finds needs an
  `example`: the calculator starts from those numbers.
- `also`: other quantities from the same numbers, listed under the result.
- `notes`: a callout shown while its condition holds; `"level": "warn"` shows
  it as a warning.
- `metrics`, `derived` and a variable's `from`: see "A runner's numbers".
- Expressions are read by `courses/lib/course-formula.js`, never with eval:
  numbers, the equation's variable ids and the module's constant ids, `+ - * /
  ^` (`^` binds tighter than a leading minus), parentheses, `pi`, and `sqrt
  abs sin cos tan asin acos atan atan2 exp ln log10 min max`; notes add `< <=
  > >= == !=` and `&& || !`. No implicit multiplication (`2*pi`, not `2pi`);
  at most 400 characters.

**A runner's numbers** (owner, 15 Dec 2026). An input a runner cannot read
off a watch (step time, contact time in seconds, body mass in kg, speed in
m/s) can take what they do have, in Training Analysis's units: cadence, ground
contact time in ms, vertical oscillation in cm, body weight in lb, pace per
mile. The steps then show the conversion. In the fixture:

```json
"metrics": [
  { "id": "weight_lb", "tex": "\\text{weight}", "name": "Pretend body weight", "unit": "lb", "example": 154.3 },
  { "id": "pace_mi", "tex": "\\text{pace}", "name": "Pretend pace", "unit": "min/mi", "kind": "pace", "example": 402 } ],
"derived": [ { "id": "mass_kg", "tex": "m", "unit": "kg", "dp": 1, "expr": "0.4536 * weight_lb" } ],
...
{ "id": "m", "tex": "m", "name": "Mass", "unit": "kg", "example": 70, "from": { "expr": "mass_kg" } },
{ "id": "v", "tex": "v", "name": "Speed", "unit": "m/s", "example": 4, "from": { "expr": "1609.344 / pace_mi", "label": "Use pretend pace instead" } }
```

- `metrics`: what a runner types, each with its unit and an example (the
  lessons' runner). Give ids their unit (`gct_ms`), so they never clash with a
  variable's. `"kind": "pace"` is typed as minutes:seconds (6:42) or minutes
  (6.7), and its value is seconds; its unit is `min/` and the distance.
- `derived`: a quantity worked out from metrics and constants only, shown as a
  step of its own when a `from` uses it.
- `from`: how a variable's value follows from them. `expr` may use metrics,
  derived quantities, constants and the equation's other variables
  (`step_s - t_c`). `label` is the link's text: by default "Use cadence
  instead", or with `"estimate": true` "Estimate from cadence and ...", which
  also marks the first step ≈.

**Checks** (the validator, so a mistake stops the import with its path; the
fixture's step time with `"expr": "T_step / 60"` for cadence gives
`module-00/equations.json: equations[0].solve[1].expr: gives 0.00555556 for
cadence from the other examples (with T_step = 0.333333 from solve[0]), not
its example 180: check the rearrangement`):

- field types; unique equation, variable and constant ids; an id must be a
  name the expressions can use, not a function or `pi`, and a variable may not
  share a constant's id;
- every expression parses and names only the equation's variables and the
  module's constants, and a `solve` expression never uses the variable it
  finds;
- the round trip: `solve[0]` is computed from the examples, then every other
  `solve` expression must give back its variable's example from the rest (to
  one part in 10^9), so a wrong rearrangement cannot reach the page; each
  `also` must give a number;
- metrics and derived quantities: ids apart from each other, the constants and
  every variable of the module; a derived quantity uses metrics and constants
  only and gives a number at the examples;
- a `from` uses known names, at least one metric, and not its own variable; a
  variable it uses may not have a `from` that uses another; an equation asks
  for each metric once (a second `from` uses that variable instead); and at the
  metrics' examples it must come within 2% of its variable's starting value, so
  a wrong conversion (a factor of 2 or 10) stops the import and a rounded one
  does not;
- warnings: an empty `equations` list, a variable no expression uses, an
  `example` on the variable `solve[0]` finds, a metric or derived quantity
  nothing uses, a `from` on a variable the calculator only ever finds.

**Stored** on the module doc: `equations` as written, `equationConstants`
from `constants`, and `equationMetrics` and `equationDerived` when
`equations.json` has `metrics` and `derived`. The import plan shows, in the module's row, the number of
equations and those added, changed or removed (by id). Taking `equations.json`
away removes these fields at the next import.

**The calculator.** Each card has the title, the equation, its text, then
"Find" buttons (when there are several forms), one box per input with its
name, symbol and unit, and the steps: the symbol, `=` the formula in
symbols, `=` the same with the numbers in, `=` the result with its unit; then
the `also` rows and any notes that apply. Boxes read numbers as the tests do
(thousands separators, a sign, the Unicode minus). An empty or unreadable box
the current form needs says "Enter a number for ..."; a division by zero or
the square root of a negative number says there is no answer. Switching what
to find puts the last result into its box, so the numbers stay consistent;
Reset puts the examples back. The result is also announced to a screen reader.

A variable with a `from` has a link under its box ("Use cadence instead") that
swaps the box for its metrics', under the variable's name; "Use step time
instead" swaps back and keeps the number. The steps then start with each
conversion, above a dashed line: a pace as typed and in seconds, each derived
quantity, then the variable. A `from` that uses the variable being found is not
offered. Switching what to find keeps every number (a box that comes back holds
what its metrics gave), and Reset also undoes the swaps. A missing metric is
asked for by name.
Nothing is saved. A closed-book test's notice names the sheet with the notes
it rules out; the sheet itself is not hidden during a test.

## Suites

`courses/stride-model.test.js`, `course-math.test.js`, `course-grade.test.js`,
`course-validate.test.js`, `course-import.test.js`, `course-formula.test.js`,
`metric-table.test.js` (made-up runs), `force-curve.test.js` and
`sheet.test.js` (made-up curves and the published Lieberman table),
`stride-build.test.js` (the lesson's made-up check cases and others),
`force-hr.test.js` and `stiffness.test.js` (made-up stretches and runs),
against the made-up course in `courses/test-fixture/` (never real content). Papers in the tests are
made-up bytes (`load.js` `paper()`), never a real paper.
