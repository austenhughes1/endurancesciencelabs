# Module 0 lesson 7's sheet ("stride-build"), progress

Owner, 2026-12-20: "Everything in this course should be self-contained, it should not
require outside data or tools", then "yes" to going ahead with Module 0 lesson 7.

Lesson 7 (the module's build) asked for "a notebook or a spreadsheet" and for cadence and
contact time "from one recording" found elsewhere. The tool puts both in the page: the stride
calculator as before, and under it a sheet that starts with the lesson's two check cases and
three real treadmill recordings (one runner of Fukuchi et al. 2017 at 2.5, 3.5 and 4.5 m/s,
the same runner as Module 2 lesson 10, worked out the dataset's way: 10 Hz low-pass, contact
above 20 N). The learner writes five formulas in row 2, fills them down and checks them; the
page says which slip a wrong column looks like, then can show its own numbers and formulas.

## Order

- [x] (a) courses/lib/stride-build.js (pure) + courses/stride-build.test.js
- [x] (b) courses/stride-build.js (view), registered in widgets.js, scripts in courses/index.html, CSS
- [x] (c) docs/courses.md, AGENTS.md, package.json
- [x] (d) content: module-00/data/l07-example.json, module.json wiring (widget, widgetData,
      source); validator
- [x] (e) harness: phone and desktop, light and dark, a learner's steps, reload
      Done 2026-12-20: suite 83 checks; npm test exit 0; harness at 390 and 1280, light and
      dark, 115 steps each (slips named, all 30 cells right, reload, put back, undo, the
      calculator, a save with its own sheet): no page or console errors, nothing wider than
      the screen. Fixed on the way: short headings (96 px cells), the sheet's highlighted
      row numbers were see-through over scrolled cells (lesson 10's too).
- [x] (f) lesson text and build task drafted for the owner (not applied): edit 38,
      courses-content/module-00-lesson-07-sheet-draft.md
- [x] (g) on the owner's OK ("Yes", 2026-12-20): edit 38 applied as drafted; main fast-forwarded
      to 51b8e45 and pushed, Pages built, six changed files checked live byte for byte; Module 0
      imported on its own (2 writes: the module doc and l07; a second plan 0 ops, the whole
      course 0 ops). Left: the owner tries it on the live lesson.

## Guided (owner, 2026-12-23: "We aren't testing them; this all needs to be hand-held")

- [x] (h) tool: formulas box above the sheet, no test wording, the reveal shows numbers
      only; harness at 390 and 1280, light and dark, following the drafted text exactly
- [x] (i) lesson text drafted (not applied): edit 39,
      courses-content/module-00-lesson-07-guided-draft.md, a How to use this section with
      each column's formula and why
- [x] (j) on the owner's OK ("yes", 2026-12-23): edit 39 applied as drafted; main fast-forwarded
      to 12ebd72 and pushed, Pages built, three changed files checked live byte for byte; Module 0
      imported on its own (2 writes; a second plan 0 ops, the whole course 0 ops)
