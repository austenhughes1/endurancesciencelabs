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
| `/admin/courses/` | Course import. |

Both pages gate with `requireAdmin` and read nothing until the admin is signed
in. Every course read and write uses the real account (`esLabs.realUser`), so
an act-as session never moves progress onto an athlete. Links to both pages sit
in the account page's Admin tools list.

A module the course lists as `planned` shows its title and done-when, locked.
A listed module that has not been imported says so. Lesson ids `test` and
`attempt` are reserved by the routes; the validator refuses them.

## Content package

`courses-content/` at the repo root, in `.gitignore`. Its README describes the
layout: `{course}/course.json`, `{course}/module-NN/module.json`,
`questions.json`, `lessons/*.md`. The fields are those of the build brief
(12 Dec 2026), checked by `courses/lib/course-validate.js`:

- every error names the file and the field (`module-00/questions.json:
  questions[7].correct: must be an option index from 0 to 3, not 7`);
- warnings (a module's status disagreeing with the course list, a groups rule
  on a random draw) do not block an import;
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
- an unknown widget id is allowed (it renders as "not available yet").

## Import

The admin chooses a course folder (or one module folder; the course must then
already be in Firestore and list it). The page reads every `.json` and `.md`
file, builds the package (`courses/lib/course-import.js`), validates it, reads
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
                                                 + numericDefaults from questions.json + importedAt
courses/{course}/modules/{module}/lessons/{id}   { title, order, minutes, sources, widget, bodyMd, importedAt }
courses/{course}/modules/{module}/questions/{id} the question as authored + order + importedAt
users/{uid}/courseState/{course}                 { lessonsDone, readingsDone, memos, parkingLot, moduleStatus, updatedAt }
users/{uid}/coursePaperNotes/{course__module__reading}  { courseId, moduleId, readingId, fields: {templateId: text}, updatedAt }
users/{uid}/courseAttempts/{auto}                one test attempt (below)
```

`lessonsDone` and `readingsDone` map `module/lesson` and `module/reading` to a
timestamp; unticking deletes the key. `memos` maps a module id to `{ text,
updatedAt }`. `parkingLot` is an array of `{ id, text, moduleId, createdAt
(ms), done }`, written whole. `moduleStatus` maps a module id to `{ status:
'passed' | 'skipped', at, attemptId, testId }`. Progress keyed to an id that no
longer exists is left in place and ignored.

Rules (`firestore.rules.txt`): `courses/**` read and write for `isAdmin()`
only; the three user subcollections for `isAdmin() && request.auth.uid ==
userId`. Tested in the emulator (project `demo-courses`): admin allowed; any
other account, signed out, and the admin on another user's progress denied.

**Questions are stored with their answers and solutions**, readable because
only the admin can read courses. Before courses open to any other account,
answers and solutions must move out of client-readable documents (for example
to a callable that marks an attempt server-side), and the rules must change
with them.

## Tests

- A test's questions are those whose `tags` include its id. `fixed`: all of
  them, in file order. `random`: `count` drawn without replacement per attempt.
- The draw and the typed answers are kept in localStorage until submit, so a
  reload mid-test loses nothing; a draft whose questions were removed by a
  re-import is dropped.
- Closed-book tests show a notice; no solution appears before submit.
- `numeric`: one box per part; plain numbers, thousands separators, a sign
  (also the Unicode minus) and surrounding spaces. Right when
  `|x - answer| <= abs` or `<= rel * |answer|` (a 1e-9 relative slack absorbs
  floating-point rounding on the boundary); the part's tolerance, else
  `numericDefaults.tolerance`. A question is right when every part is.
  `followUp` shows after submit as a self-check, not scored.
- `mc`: right when the chosen index is `correct`.
- `derivation` and `short`: optional free text; after submit the solution and
  the rubric as checkboxes. Right when every rubric item is ticked.
- Pass rules: `count` (score >= need) and `groups` (each group meets `need`,
  `"all"` or a number).
- Submitting saves the attempt: `{ courseId, moduleId, testId, testTitle,
  contentVersion, startedAt, submittedAt, questionIds, responses, verdicts,
  ticks, followUpTicks, status, score, total, passed, groups, markedAt }`.
  With self-marked questions the status is `marking` (score and pass wait);
  "Record my marks" completes it. An unfinished marking shows on the module
  page as "Finish marking".
- Passing `skip` marks the module `skipped`; passing `exit` marks it `passed`
  (a pass is never lowered to skipped).

## Rendering

Lessons, prompts, options, solutions and rubric items are markdown with LaTeX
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
step time shows "No flight phase: the half-sine model does not apply." Any
other id shows "not available yet".

## Suites

`courses/stride-model.test.js`, `course-math.test.js`, `course-grade.test.js`,
`course-validate.test.js`, `course-import.test.js`, against the made-up course
in `courses/test-fixture/` (never real content).
