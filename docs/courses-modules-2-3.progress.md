# Courses: Modules 2 and 3, progress

Owner, 2026-12-15: "Module 2 and 3 zips are in downloads. Build those, and make
sure to pass through them with the course rules we've set."

Content is private, so this file says only what stage the work is at. The build
is in `courses-content/module-02-03-build/` (git-ignored):

- `incoming/` the two modules as delivered, never edited;
- `fact-check/` one report per group of lessons, each claim against its paper;
- `tools/` the build, check and import scripts;
- `running-mechanics/` the built package. Not the import folder: an import of
  `courses-content/running-mechanics` cannot pick it up.

Drafts to read: `courses-content/module-0[23]-lesson-NN-draft.md`. Figures:
`courses-content/module-0[23]-figures/`.

## Order

- [x] (a) both modules read in full: 21 lessons, 86 questions, module.json
- [x] (b) papers collected; Crossref checked for corrections (none registered)
- [x] (c) every claim checked against its paper, page images for tables
      (all eight reports in)
- [x] (d) lesson pass: verdicts, drafts, figures
      (all 21 lessons drafted, corrected from the reports and compared with the
      originals for anything technical lost)
- [x] (e) questions: hints, answer order, self-contained prompts, `signed`
      (86 written; `tools/build_questions.py` assembles them and
      `tools/verify_answers.py` recomputes all 105 keyed numbers)
- [x] (f) equation sheet for both modules (22 and 33 equations; every form
      round-trips in `tools/validate.js --equations`)
- [x] (g) package built by `tools/build.py`, validator 0 errors and 0 warnings,
      alone and laid over a copy of the import folder
- [x] (h) render harness: 84 lesson views (390 and 1280 px, light and dark), module
      pages, equation sheet, the whole question pool taken and marked. Found and
      fixed on this branch in `courses/courses.css`: three things too wide for a
      phone. `npm test` exits 0
- [x] (h2) one fresh lay reader per module; each finding checked against its paper,
      then the lessons, questions and pass notes changed. All checks in (g) and (h)
      run again afterwards
- [x] (h3) one core reading, until now only an abstract, read in full and used in three
      Module 3 lessons (2026-12-17); (g), the lesson views and `npm test` run again
- [x] (i) owner's OK, 2026-12-17: push the phone fix, copy both modules into the
      import folder, import. Pushed with this file. The copy and the import are
      recorded in `courses-content/EDITS-pending.md`

## Next batch, 2026-12-17

Owner: "Yes, do all four, push and import", then "Go ahead and make all tests 10
attempts, as well. We aren't trying to make people fail."

- [x] (a) page: a test's options in a new order on every attempt; each test can be
      taken ten times. Driven in the render harness at 390 and 1280 px: order kept
      over a reload and in the review, an attempt from before the change, the tenth
      attempt and after it, a test with written answers
- [x] (b) new numbers in the questions whose answers the lessons print: 26, because a
      search part by part found one more. Each has a new id; the old one stays, `retired`
      and in no test, so a test already begun or submitted still shows what was asked
- [x] (c) one more question in Module 3, on its last main idea: a link between runners
      does not say what happens when one runner changes. The pool is now 50
- [x] (d) Modules 0 and 1 in American spelling, the one figure included; a missing
      digit carried in a few printed sums
- [x] (e) checks: `npm test`, validator, every keyed number recomputed, the render
      harness over all four modules. A reader who had not seen the key solved the 27
      new questions and got every answer right; its points on wording were checked
      against the lessons and papers, and 14 were taken. Then everything ran again:
      `npm test` exits 0, the validator gives 0 errors and 0 warnings, 171 keyed
      numbers recomputed, 148 lesson views, the module pages and equation sheet, the
      whole pool of Modules 2 and 3 taken and marked, the ten attempts and the order
      of options (36 checks at 390 and at 1280 px), and a test begun or submitted
      before the change (14 checks)
- [x] (f) push, then import: 71f040a pushed and live; imported the same day once the
      site served it: 82 writes, 0 deletes, a second plan 0 ops, signed-out reads still
      refused. Recorded in `courses-content/EDITS-pending.md`, item 30
