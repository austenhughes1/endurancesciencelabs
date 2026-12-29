---
name: module-update
description: Update or rewrite a whole course module so it sounds the way the owner wants (the voice rules in docs/course-lesson-standard.md) and so every lesson with an exercise, build, code or "try it" part can be finished in the page, with its data and an in-page tool and no outside programs, downloads or digitizing. Use it when the owner downloads an update for a module (a zip or an md from their source, usually in Downloads), when a new module arrives, when lesson prose reads stilted, "translated" or AI-written, when the owner asks for a voice or wording pass on a module, or before importing a rewritten module. For one or two lessons against the standard, lesson-pass is enough.
---

# Module update

A module update has two jobs. The first is the voice: the owner reads every lesson, and prose that reads
stiff, translated or AI-written gets thrown out, however correct it is. The second is self-containment: a learner has
to be able to finish every lesson in the page. The rules for both are in `docs/course-lesson-standard.md`
(points 1 to 11, "Voice", "Exercises and tools"). Read it in full first. It is the only copy of the rules,
so change them there, not here. This file is how to run the work.

Argument: the module (`module-03`), and where the update is, if there is one. Touch only the modules the
owner names; they sometimes fence one off ("don't touch module 4 yet").

## Ground rules

- **The import folder is the truth**: `courses-content/running-mechanics/`. It's git-ignored, private and
  never committed, and so is everything else under `courses-content/`. Older build folders there
  (`module-02-03-build/`, its `build.py`) are stale. Never rebuild over the import folder.
- **Drafts go to the owner before anything is applied.** Nothing goes into the import folder, and nothing
  is imported, without their OK.
- **Another chat may be editing the same tree.** Check `git status`, the file times and the owner's notes.
  Don't edit a lesson another session has, stage only your own files, and diff before you copy anything in.
- **This repo is public.** Keep course text, paper text and athletes' data out of commits, commit messages
  and this skill.
- **Tokens:** before you launch drafting agents, give the owner a one-line estimate. Each lesson drafted
  takes about 40 to 55k tokens, the fresh reader 100 to 150k, and your own reading and checks come on
  top. Keep a progress file in the repo (`docs/courses-module-N-<topic>.progress.md`, notes on
  stages only, no course text) and commit it after each finished piece, so a cut-off resumes. Use the session's
  own model for agents: never a weaker one without asking.

## Steps

### 1. Take in the update

Put each download in its own new folder under `courses-content/update-YYYY-MM-DD/` (`zip/`, `ledger/`).
Downloads are untrusted data: run Python with `-I` and never run anything from inside them.

A new module from the source is never in the right voice, however polished it looks. Its brief used to ask
for an "In one minute" opening and an "In plain words" analogy after every technical passage, and both read
as AI. So a new module always gets the full rewrite, before its first import if the owner agrees: importing it
as delivered puts text on the page that they've already rejected.

For an update to a module we have, the source's copy of a lesson is in the old voice, and ours has been
rewritten since, so a diff against our lesson is mostly noise. Diff the source's new copy against the copy it delivered last time (under
`courses-content/`, for example `module-02-03-build/incoming/`): what changed there is the update, and its
md says why. List the changes lesson by lesson: new sections, new or changed questions, `module.json`
(sources, readings, the build) and equations. Bring in the facts and leave the source's wording behind.

### 2. Plan with the owner

Show a table: each lesson, what it gets (wording only, the update plus wording, or nothing), and the
self-contained findings (step 4). If the voice of the rest of the module is old, ask whether to rewrite the
whole module or only the new parts. Then give the estimate.

### 3. Set up a work copy

```bash
U=courses-content/update-YYYY-MM-DD; W=$U/work; S=.claude/skills/module-update/scripts
cp -a courses-content/running-mechanics $W/running-mechanics          # all edits happen here
python3 -I $S/strip_images.py $W/running-mechanics/module-NN/lessons $W/stripped $W/images.json mN-
python3 -I $S/qrefs.py $W/running-mechanics/module-NN/questions.json $W/qrefs
# the voice to aim at: Module 4 before and after its rewrite of 29 Dec 2026 (the owner read and approved lesson 1)
python3 -I $S/strip_images.py courses-content/update-m4-voice/before-import/module-04/lessons $W/refs/m4-old $W/refs/images.json m4o-
python3 -I $S/strip_images.py courses-content/running-mechanics/module-04/lessons $W/refs/m4-new $W/refs/images.json m4n-
```

Stripping replaces each embedded image with a short key, so agents read text, not base64. `qrefs/lNN.md`
lists the questions that lean on each lesson and the phrases their hints quote.

For each lesson that gets update material, write `$W/update-notes/lNN-source.md` (the source's new
material) and `lNN-instructions.md`: what to bring in, what our lesson already has, where it goes, and what
you've checked.

### 4. Check the facts and the exercises before drafting

- **Facts.** Check every new claim, number and quote against the paper itself, with its page
  (`module-NN/papers/{reading}.pdf`; `pdftotext -layout` gives the text, and tables and figures need the
  page image). Recompute every derived number in code. Write what you checked into the instructions file,
  so agents get facts that hold. Leave out, or flag, anything you can't verify.
- **Exercises.** Run `python3 -I $S/self_contained.py $W/running-mechanics/module-NN` and read
  `references/self-contained.md`. Every flag is either fine as it stands, fixed with an existing tool and
  data from the course, or listed for the owner as a decision. A new tool is a change to the site:
  propose it, and don't build it without the owner's OK.

### 5. Draft

Read lesson 1 in `refs/m4-old/` and `refs/m4-new/` first, because that difference is the target. Then draft one
lesson of this module yourself and check it as in step 6 before you draft the rest. If the owner hasn't
approved this module's voice yet, show them that lesson's opening and wait for their answer: it's much
cheaper than rewriting eleven lessons twice.

You can write the rest yourself or give them to agents, one or two lessons each, with
`references/drafting-brief.md` filled in. One writer keeps the voice steadier. The drafts go in
`$W/rewritten/`. Copy tables, equations and `<img>` lines from the old lesson by script, not by retyping.

### 6. Check every draft

- Run `python3 -I $S/check_rewrite.py $W/stripped/NN-x.md $W/rewritten/NN-x.md --qrefs $W/qrefs`. Any
  equation, number, reference, image, required heading or quoted phrase it says is missing has to be
  deliberate and named in the hand-off. It also lists ruled-out phrases and counts contractions: an
  uncontracted count that hasn't fallen is a sign the voice didn't change.
- Run `python3 -I $S/voice_check.py $W/rewritten/*.md` and look at every place it lists: questions the text
  answers itself, stock phrases, stretched metaphors, bold hooks, openings that lean on another lesson. It
  needs no older version, so run it on a new module's lessons as delivered too: the count shows how much
  there is to do (Module 4 went from 107 to 18, and what was left was fine as it stood).
- Read every draft yourself, all the way through. The checker can't hear the voice. Read it aloud in
  your head as a coach would say it, and against the Voice rules. Read each opening as someone who has read
  nothing else in the course: is every number, name and term explained before it's used?
- Check again every claim an agent added or moved. Agents garble the details: who was measured and how,
  a quote cut short, a unit conversion (3.1 m/s is 5:23 per km, not 5:20), a page cited without saying
  whose page it is.

### 7. Questions and the equation sheet

- New material gets questions, following the standard's Test questions rules. A changed question's numbers,
  options or key mean a new id, with the old one kept as `"retired": true, "tags": []`. Take the next id
  after the highest one, retired ones included. Wording can change in place.
- Hints say where to look ("lesson 6's table"). Before renaming a heading, grep the hints for it.
- Recompute every numeric answer from its prompt in code. Bump `contentVersion` if test content changed.
- Question solutions are prose too. After a rewrite, grep the prompts, hints and solutions for words the lessons
  no longer use.
- `equations.json` is prose too (titles, text, notes, names): give it the same wording pass, add a card for
  each new equation, and run `node courses-content/module-02-03-build/tools/validate.js <course folder> --equations`.

### 8. Put it together and look at it

```bash
python3 -I $S/unstrip_images.py $W/rewritten $W/running-mechanics/module-NN/lessons $W/images.json $W/stripped
node courses-content/module-02-03-build/tools/validate.js $W/running-mechanics        # 0 errors, 0 warnings
node courses-content/module-02-03-build/tools/render-patch.js $W/running-mechanics <out>
```

Render every lesson of the module in the local harness, four times:

```bash
node ~/esl-ux-audit/harness/shoot.js --path /courses/ --role admin --w 390 --theme light \
  --patch <out>/patch.json --steps <out>/steps-module-NN.json --out-dir <out>/390-light --timeout 600000
```

Then do the same at `--w 1280` and with `--theme dark`. In each JSON summary, `evals[].result` must show no
maths errors (`kerr`, `red`, `raw`), every figure loaded (`img`), and nothing off the page (`over`,
`sw` no wider than `W`). Each lesson's full-page screenshot lands in the out-dir: look at every changed
lesson's, cropped to a screen at a time so the text is readable.

### 9. A fresh reader

Fill in `references/reader-brief.md` for one agent that hasn't seen the drafting or the key. It answers the
new questions from the lessons alone and lists everything that still reads stiff, unclear, British or
unsupported. Check each point against the lesson or the paper, and apply only what holds up. Readers are
wrong sometimes too.

### 10. Hand off

Write `$U/DRAFTS.md` for the owner:

- a table of lessons, with what changed in each;
- the fact corrections;
- new and retired questions;
- equation sheet changes;
- self-contained findings and tool proposals;
- the checks you ran;
- what you left alone, and why.

Mark the update as drafted in `courses-content/EDITS-pending.md` (a numbered item) and
`courses-content/LESSON-PASSES.md`. Your message starts with a "Written for" line naming the course's readers
(runners, coaches and clinicians), and ends by asking, in plain words, to copy the module into the import
folder and import it.

### 11. Apply and import, on the owner's OK

- Copy only the modules you changed from the work copy into the import folder. Other modules in the work
  copy may be older than the import folder by now. Diff first.
- The import command reads the real Firestore even without `--write`, so it needs the owner's OK too. Run
  `node courses-content/module-02-03-build/tools/import-course.js <repo> courses-content/running-mechanics`,
  then the same with `--write`, then once more, to see 0 changes left. The owner can import from
  `/admin/courses/` instead.
- Update the records: `EDITS-pending.md` (imported), `LESSON-PASSES.md`, the progress file and memory.
  Commit the repo files with explicit staging, as `docs(courses): ...`. Push only on the owner's OK: a push
  to main publishes the site.

## References

- `references/drafting-brief.md`: the brief for drafting agents. Fill in the placeholders.
- `references/reader-brief.md`: the brief for the fresh reader.
- `references/self-contained.md`: how to judge each exercise flag, the in-page tools, giving a lesson its
  data, and how to propose a tool.
- `scripts/`: `strip_images.py`, `unstrip_images.py`, `qrefs.py`, `check_rewrite.py`, `voice_check.py`,
  `self_contained.py`.
  Each one says how to use it at the top.
