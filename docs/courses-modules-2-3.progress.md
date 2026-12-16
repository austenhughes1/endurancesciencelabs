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
- [ ] (f) equation sheet for both modules
- [ ] (g) package built, validator 0 errors and 0 warnings
- [ ] (h) render harness: 390 and 1280 px, light and dark
- [ ] (i) owner reads the drafts; then copied into the import folder and imported
