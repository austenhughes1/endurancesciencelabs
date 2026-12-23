# Lesson sheets filled in, and hints on the answer boxes (2026-12-23)

Owner, 2026-12-23: "let's just have the spreadsheet fuly filled in. This is a huge pain to copy
paste and defeats the purpose of actually learning the materials. For question with an answer
input for numbers, have a hint that explains what the field is looking for, and what cel it is in
the spreadsheet."

Read as:
- Module 0 lesson 7 and Module 2 lesson 10 start with every formula already in the sheet. How to
  use this explains what each cell holds and why, instead of telling the learner what to type.
- Every number answer box (lesson 10's seven answers, and the two answers in each Part 2 card)
  gets a hint under it: what the number is, and the cell on the sheet that holds it. Lesson 7 has
  no answer boxes. The exit tests' number questions don't come from a sheet, so they're unchanged.
- Saves from before keep the learner's own formulas; blank cells get the starting sheet's
  formulas when the sample data in them is still the sample.

Branch feat/sheets-filled. Content (gitignored) drafted as edit 42 in
courses-content/sheets-filled-2026-12-23/.

- [x] (a) lib/sheet.js topUp: a newer starting sheet fills blank cells with its formulas when the
      save's sample data is intact; tests
- [x] (b) lesson 10: answer hints (what it is from the tool, the cell from the lesson's data),
      the starting speed from the example's settings, wording for a filled sheet; tests
- [x] (c) lesson 7: wording for a filled sheet (the formulas box, Check my sheet); tests
- [x] (d) content: generator for both full sheets, answer cells, lesson text drafts (edit 42)
- [x] (e) harness: new user, old saves, guided walk, phone and desktop, light and dark
- [x] (f) docs, AGENTS.md baseline, commit; report to the owner
- [x] (g) edit 42 applied, pushed (935eafb) and imported 2026-12-23: Module 0 and Module 2 alone, 2 writes each, re-plans 0 ops
