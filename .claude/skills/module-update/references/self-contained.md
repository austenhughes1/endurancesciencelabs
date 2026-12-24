# Self-contained lessons

The owner's rule (20 Dec 2026): a learner finishes every lesson in the page, with no outside data or
tools. Builds are guided, not tests (23 Dec 2026). The rule itself is in `docs/course-lesson-standard.md`,
"Exercises and tools". This file is how to check a module against it and fix what doesn't meet it.

## Run the audit

```bash
python3 -I .claude/skills/module-update/scripts/self_contained.py <course folder>/module-NN
```

For each lesson it prints the widget (and whether `courses/widgets.js` knows the id), the `widgetData` file
(and whether it exists), and every line that names an outside program, a download or export, outside data,
code, the learner's own device, a spreadsheet or a link. It does the same for `module.json`'s own text (the
build task, `doneWhen`, `memoPrompt`) and for live questions. The build task and `doneWhen` are what the
learner is told to hand in, so a program named there counts as much as one named in a lesson.

A flag is a place to read, not a verdict. Read the sentence it points to and sort it into one of three:

| What the line does | Verdict |
|---|---|
| Mentions a thing without asking the learner to use it ("your watch shows cadence", "a digitizing error", a licence link, "a public dataset" the tool already holds) | Fine. Leave it. |
| Asks for something an in-page tool can already do, or that only needs data shipped with the lesson | Fix it in the draft: point at the tool by name, and ship the data. |
| Asks for an outside program, a download, digitizing, code to run, or an export, and no tool fits | List it for the owner (below). |

Lessons whose title starts with "Build:" (usually each module's last) carry most of the exercises. Read
those in full, whatever the audit says.

## The tools in the page

Check `courses/widgets.js` (the registry near the end) and `docs/courses.md`, "Widgets" and "Equation
sheet", for the current list. On 24 Dec 2026 these were in the page:

- **Equation sheet** (`equations.json`): a card with a calculator for each equation, which can take the
  runner's own metrics. Any "work out X from Y" with a formula from the lessons belongs here. Add a card if
  the equation is missing, and name the card in the lesson.
- **`stride-calculator`**: cadence and contact time give step and flight time, duty factor and half-sine peak
  force.
- **`stride-build`** (Module 0 lesson 7): a sheet with the check cases and treadmill rows, every formula in
  place, and slips named when a number doesn't match.
- **`metric-table`** (Module 1 lesson 9): a table filled from the learner's synced runs.
- **`force-curve-check`** (Module 2 lesson 10): a real step, a sheet with graphs, the steady-running checks
  and a write-up box.
- **The sheet** (`courses/sheet.js`): the spreadsheet and graph inside those last two. Any widget can mount
  one, so most "use a spreadsheet" tasks become a widget that starts with a filled-in sheet.
- **The paper reader**: `#/{course}/{module}/paper/{reading}` opens a stored paper in the page. Point there,
  never at an outside PDF.
- **Garmin link card**: connects Garmin Connect from inside a lesson, so synced runs reach the metric table.

## Giving a lesson its data

- Put it in `module-NN/data/lNN-*.json` and name it in the lesson's `module.json` entry as
  `"widgetData": "data/lNN-....json"`. The widget gets it as `ctx.data`. It has to be an object, at most
  200 KB, with no list directly inside a list (Firestore can't store one). Match the shape the widget reads
  (`docs/courses.md` gives each widget's).
- Published data is credited with its licence (CC BY or similar), saying which file, subject and trial it
  came from. The open running force data already used is in memory (`reference_running_grf_datasets`).
- Made-up data is said to be made up, in the lesson and in the tool.
- A lesson that needs the learner's own runs reads them through the site (the metric table, synced runs),
  never through an export or an outside app. Ask the owner whether a learner with no synced runs should get
  an example to work with instead.

## A guided build (owner, 23 Dec 2026)

- The sheet starts with every formula already in place. Nobody types formulas or copies and pastes.
- "How to use this" goes through what each cell or column holds and why, in order.
- Every number answer box has a line under it saying what it wants and which cell has it.
- Checking is help, offered when a number doesn't match, never a grade or a hidden answer. Test wording
  ("check your own first", "right or wrong") goes.
- The maths stays: the formulas are shown beside the tool and explained in the lesson.

## When no tool fits

Don't delete the exercise or quietly water it down: the owner decides. In `DRAFTS.md`, under
"Self-contained", give each one:

- **Where**: the lesson, and the sentence or `module.json` field.
- **What it asks**: in a line ("code the model in Python with an ODE solver", "work out stiffness from two
  of your own runs").
- **Choices**, with what each costs:
  1. A new in-page tool: what the learner does step by step, what it shows, the data it starts with, and
     which existing parts it reuses (the sheet, `courses/lib/*`, a widget). It's a change to the site: a
     branch, a suite beside the code, `npm test`, `docs/courses.md`, and a push only on the owner's OK.
  2. A worked example in the lesson with every result shown, so there's nothing left to run.
  3. A smaller task that an existing tool can already do.
- **Your recommendation**, and why.

Reword the exercise in the new voice anyway, but don't change what it asks until the owner chooses.
