# Force curve check (Module 2, lesson 10): progress

Owner's request, 2026-12-17: an in-page tool for Module 2 lesson 10 so the
calculations can be done in the page. Owner's choice: check mode first (the
learner does the sums in their own spreadsheet, types the answers, the page
checks them), then the page's own working can be revealed.

Branch `feat/force-curve-check`. Design: docs/courses.md, "Force curve check".

## Pieces

1. [x] Arithmetic: courses/lib/force-curve.js + courses/force-curve.test.js
   (106 checks), in npm test after garmin-link. Checked against the lesson's
   figure curve (PCHIP through make-figures.py's 15 knots, sampled every 2, 4
   and 5 ms, in a scratch script, not committed): change 1.305 m/s, exact start
   -0.781, sink 4.24 cm, take-off +0.524, ends 1.72 cm up, simple start -0.652
   and 3.25 cm; the lesson prints -0.78, 4.3, +0.52, 1.7, -0.65, 3.3 (4.25 and
   3.25 rounded up). Part 2: Heiderscheit +4.80%; Lieberman 90.87 spm, 7.54%
   (measured), 92.46, 8.78% (asked for); the lesson says +4.8%, about 91 and
   7.5%, about 92 and 9%.
2. [x] The widget view (courses/force-curve.js), CSS (courses.css, chart colours
   checked with the dataviz validator on both themes' panels), registry, script tags.
3. [x] Docs: docs/courses.md "Force curve check", AGENTS.md (layout, suite, baseline).
4. [x] Browser check in the render harness (390 and 1280 px, light and dark), real
   lesson 10 from a patch of the local content: the figure's curve every 4 ms and a
   made-up forward-and-back curve pasted, answers typed (five right, two slips),
   checked, opened, charts hovered, both Part 2 cards. 0 page errors, nothing wider
   than the screen, saved under the rules emulation, everything back after a reload.
5. [x] Content (gitignored, not committed): module-02/module.json l10 and the
   build gain "widget": "force-curve-check" (validator 0 errors, 0 warnings); two
   sentences of lesson text drafted for the owner in
   courses-content/module-02-lesson-10-tool-draft.md (EDITS-pending.md edit 34),
   not applied.

LIVE 2026-12-17 at the owner's instruction ("yes apply them, push it and import"):
the two sentences applied; main fast-forwarded to c3db579 and pushed, Pages built,
the five changed course files checked live byte for byte; then imported from Node
(2 writes: l10 and the module-02 doc, 0 deletes; a second plan had 0 ops).
Left: the owner tries the tool on the live lesson. Not seen on the live site by me
(no admin browser session); the harness check above is the browser check.

## Spreadsheet and graph (2026-12-18)

Owner, 2026-12-18: "Don't we want the spreadsheet and graph tool in here too".
The first request was for the sums to be done in the page; check mode still sent
the learner to their own spreadsheet. Branch `feat/force-curve-sheet`.

Design: one sheet inside the tool with two tabs (Curve, Step rate). The learner
pastes the digitized points into it once; the page reads its points from the
columns the learner picks (time, vertical, forward-and-back, its time), so the
two paste boxes go. Formulas read like Excel's. A graph under the grid: one
column across, up to three up, each in its own panel on one x axis. Answers
can be typed or point at a cell (=G48). Part 2's cards keep their row boxes
and can put their rows in the sheet's Step rate tab.

1. [x] Engine: courses/lib/sheet.js (parse, compute in dependency order, shift,
   fill, paste, display) + courses/sheet.test.js (160 checks, incl. lesson 10's
   columns built by fill in the sheet = the tool's numbers to 1e-12), in npm test.
2. [x] Sheet view: courses/sheet.js (grid, editing, point mode, fill handle,
   copy/paste, undo, graph) + CSS. Engine 162 checks (paste turns decimal commas
   into points when no cell has a point).
3. [x] Lesson 10 tool on the sheet: points from the sheet's columns, answers from
   cells, Part 2 rows into the sheet, old saves (vert/fore text) moved into the sheet.
4. [x] Browser check in the render harness (390 dark, 1280 dark and light, real
   lesson 10 via --patch): 168 steps a learner would take (paste 48 rows, fill by
   double-click and button, point mode, copy/paste/undo, answers as cells, check
   6 of 6, graph, Part 2 rows into Step rate + SLOPE/INTERCEPT, reload restores
   all), 0 page or console errors, nothing wider than the screen. An old save
   (vert and fore text) opens in A:B and D:E with the columns picked and its
   check still standing. Fixed from the shots: a panel with one y label (ticks),
   the column pickers' width, inputs in a row lined up at the bottom.
5. [x] Docs (docs/courses.md "Sheet" and "Force curve check", AGENTS.md) and a
   draft of the lesson-text change for the owner: three sentences, edit 35 in
   courses-content (not applied).

LIVE 2026-12-18 (owner: "yes push it, apply the three sentences and import"):
main fast-forwarded to 60b1ed8 and pushed, Pages built, the five changed course
files checked live byte for byte; the three sentences applied and l10 imported
(1 write, a second plan 0 ops). Left: the owner tries the sheet on the live
lesson.

## The sheet starts with a real step (2026-12-20)

Owner, 2026-12-20: "We want to have data already in there for them on the
spreadsheet tool", then "Yes. Build it. Everything in this course should be
self-contiained, it should not require outside data or tools".

Data: one contact from Fukuchi, Fukuchi & Duarte (2017), PeerJ 5:e3298, data
at figshare 10.6084/m9.figshare.4543435, CC BY 4.0 (stated in the paper).
Runner RBDS008 (rearfoot, 69 kg), 3.5 m/s, trial RBDS008runT35forces.txt,
samples 8136 to 8216 at 300 Hz (81 readings, 266.7 ms). Step time 370 ms, the
trial's average over 79 steps (162 steps a minute). With the tool's sums,
impulse = 1.002 x body weight x step time, braking 0.226 and push-off
0.226 m/s. The data lives in the course content (courses-content, never the
repo): module-02/data/l10-example.json, named by the lesson's widgetData.

1. [x] Content pipeline: a lesson's widgetData (a JSON file in the module
   folder) validated (object, no list in a list, 200 KB) and stored in its
   lesson doc; app.js passes it to the widget as ctx.data;
   CourseForceCurve.example() reads it. force-curve 123 checks,
   course-validate 160, course-import 86.
2. [x] The tool starts from the example when nothing's saved (or a save has
   no points; its settings then follow the example); credit above the sheet;
   "Put the example step back" (columns A to C of Curve and the curve's
   settings, one Undo; the learner's own columns stay); Part 3, the write-up,
   saved (20,000 characters). Sheet API putColumns.
3. [x] The example file in courses-content (module-02/data/l10-example.json,
   3.8 KB), named by l10's widgetData; validator 0 errors, 0 warnings.
4. [x] Harness check (390 and 1280, light and dark, real l10 via a small
   patch; the full 5 MB patch is too big for the mock to keep across a reload):
   126 steps, 0 page or console errors. Built in the sheet from the example:
   5 of 5 answers match (change 1.018, start -0.5088, braking 0.2252, push-off
   0.2257, difference 0.0005); Part 2 both cards match (Lieberman 90.87 and
   7.533 from SLOPE/INTERCEPT on the prefilled Step rate tab). Reload restores
   all, the write-up too. The button puts A:C back and keeps D onward; Undo
   takes it back. A save with no points gets the example and its settings; a
   save with its own sheet is kept. Nothing wider than the screen.
5. [x] Docs (docs/courses.md "Widgets" and "Force curve check"), AGENTS.md
   baseline; draft of the lesson-text changes for the owner: edit 36,
   courses-content/module-02-lesson-10-example-draft.md (not applied).

LIVE 2026-12-20 (owner: "yes"): main pushed at b04bbbf, Pages built, nine
changed files checked live byte for byte; edit 36 applied and Module 2
imported on its own (4 writes: the module doc, l10, m2-48, m2-27 retired; a
second plan 0 ops, the whole course 0 ops). Left: the owner tries it on the
live lesson.
