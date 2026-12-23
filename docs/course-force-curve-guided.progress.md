# Module 2 lesson 10, guided (progress)

Owner, 2026-12-23, after Module 0 lesson 7's guided version: "yes, and do lesson 10 the same way"
(lesson 7's request: "We aren't testing them; this all needs to be hand-held to tell them what to do
with explanations about why"). Branch feat/force-curve-guided, off main at 58763d3.

## Order

- [x] (a) lib: the example's `guide` (per tab, cell / what / type / fill), `dataWidth`, `putBack`
      (headings and labels back without clearing the learner's formulas); suite 134 checks
- [x] (b) view: "The formulas, cell by cell" above the sheet and above Part 2's cards, stacked on
      phones; no test wording; put-back through putBack; 112 px cells
- [x] (c) the guided layout checked in the sheet engine: every formula typed in the guide's order and
      filled the way Fill down fills gives the tool's seven answers and Part 2's four
- [x] (d) harness at 390 and 1280, light and dark, following the guide: 7 of 7 and 4 of 4 match,
      graph of speed and height, put-back keeps formulas, saved, reload keeps it; no errors, nothing
      wider than the screen
- [x] (e) content drafted, not applied: edit 40, courses-content/module-02-lesson-10-guided-draft.md
      (How to use this, three passages, the starting sheet's headings, labels and guide,
      contentVersion 2026-12-23.1); the new starting sheet is built by a script from the current one
- [x] (f) on the owner's OK ("yes, apply it, push and import Module 2", 2026-12-23): edit 40 applied
      as drafted; main fast-forwarded to c5097ea and pushed, Pages built, four changed files checked
      live byte for byte; Module 2 imported on its own (2 writes; a second plan 0 ops, the whole
      course 0 ops). Left: the owner tries it on the live lesson.

## Headings with units, saves topped up (owner, 2026-12-23: "Have the headers all filled in on the spreadsheet, with the header names and units. And ensure the sample data is always prefilled for a new user")

- [x] (g) sheet: each column as wide as its row-1 heading (up to 260 px); `S.topUp` and `S.signature`
      (suite 172); both tools top up a save on load and save `exSig`; Part 2's empty cards refilled;
      `before` in both examples (force-curve 136, stride-build 86)
- [x] (h) harness: no save, a save from before the sample (12-18 shape), a save with data, old
      headings and the learner's formulas; both lessons, 1280 dark and 390 light; the guided walk
      again (7 of 7, 4 of 4)
- [x] (i) content drafted, not applied: edit 41, courses-content/sheet-headings-2026-12-23/
- [x] (j) edit 41 applied, pushed (522946a) and imported 2026-12-23: Module 0 and Module 2 alone, 2 writes each, re-plans 0 ops
