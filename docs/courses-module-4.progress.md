# Courses: Module 4 (Energetics), progress

Owner, 2026-12-26: "module 4 is in downloads, please import it, then run the skill to do all
checks and update it".

Content is private, so this file says only what stage the work is at. The downloads are in
`courses-content/update-2026-12-26/` (git-ignored): `zip/` the source's course folder as
delivered, `ledger/` its source ledger for the module, `brief/` its build brief, `papers-src/`
the papers. The work copy is `courses-content/update-2026-12-26/work/`.

## Order

- [x] (a) downloads taken in; the zip is byte for byte the one of 20 December, so Module 4 is
      new and the other four modules have no update in it
- [x] (b) Module 4 imported as delivered, 2026-12-26, at the owner's instruction: 74 writes,
      0 deletes, a second plan 0 ops; time estimates removed, the module unlocked in the course
      list. No lesson has been through the lesson standard yet
- [x] (c) work copy, the audits (self-contained, question references), the papers gathered:
      twenty of the 25 as PDFs; five open-access ones can't be downloaded here and are read
      from their full text
- [x] (d) all six fact-check reports in (`work/fact-check/m4-*.md`): every claim and number
      checked against its paper, derived numbers worked out in code; the rulings on what to
      apply, lesson by lesson, are in `work/fact-check/DECISIONS.md`
- [x] (d2) figures: 20 drawn for lessons 1 to 10 (lesson 11 has none), each opened and looked
      at; scripts and PNGs in `courses-content/module-04-figures/`, hand-over notes in
      `work/figures/lNN.md`, keys in `work/figures/keys*.json`
- [x] (e1) lesson 11 drafted and read (`work/rewritten/`)
- [x] (e2) lessons 1 to 10 drafted, one agent each, into `work/rewritten/`; a lesson is
      done when its file is there, the checker passes and it has been read in full. The usage
      limit cut the first round off (2026-12-26). Picked up 2026-12-27: lessons 1, 2, 3 and 5
      were complete (checker clean, figure tags exact) and kept; lessons 4, 6, 7, 8, 9 and 10
      relaunched. All ten in and read in full 2026-12-27, with small fixes after reading
      (wording, two claims narrowed to what the papers say, lessons made to agree with each
      other)
- [x] (f1) the equation sheet: 30 cards over lessons 1 to 11, the validator's equation check
      0 errors and 0 warnings; still to be read against the lessons
- [x] (e) lessons drafted to the standard and the voice, with figures
- [x] (f) questions (hints, own numbers, option order), the equation sheet, the module file:
      45 questions given new ids (m4-62 to m4-106) and the old ones retired, 16 changed in
      place, every live question has a hint; answers recomputed by script and a sample by hand;
      contentVersion 2026-12-26.1; validator 0 errors, 0 warnings. Lessons assembled with their
      20 figures and the 20 stored papers copied into the work copy
- [x] (g) checks, 2026-12-27: validator 0 errors and 0 warnings (module and equation sheet);
      every live numeric answer recomputed by script; the rewrite checker on all eleven lessons;
      44 renders (eleven lessons, 390 and 1280 px, light and dark) with no maths errors, no raw
      markdown, nothing too wide, no equation scrolling sideways, every figure loaded; every
      lesson looked at whole at 390 px. A fresh reader went through all eleven lessons and the
      new questions; the points that held up were applied. Two harness fixes along the way: its
      mock Firebase failed the pages' integrity hashes (the live hashes match the real files),
      and full-page shots taller than 8,192 px wrap back to the top, so tall lessons are now
      shot in pieces
- [x] (h) drafts to the owner, 2026-12-27: `update-2026-12-26/DRAFTS.md`; EDITS-pending item 44
      and LESSON-PASSES rows added (drafted, not imported). Two open decisions for the owner:
      lesson 11's build parts 2 and 3 need an in-page tool, and five open-access papers have no
      stored PDF
- [x] (i) into the import folder and imported again, 2026-12-27, on the owner's OK: module-04 only,
      after a diff; 168 writes, 0 deletes; a second plan 0 ops
- [x] (j) lesson 11's build tool (owner, 2026-12-27: "build the lesson 11 tool"), for build parts
      2 and 3: built on branch feat/m4-l11-build (47c9149), npm test green, rendered at 390 and 1280;
      the lesson's new text and data are in the work copy
- [x] (k) on the owner's OK (2026-12-27): main pushed at 851d48b, then module-04 copied and imported
      (contentVersion 2026-12-27.1): 2 writes, 0 deletes; a second plan 0 ops
