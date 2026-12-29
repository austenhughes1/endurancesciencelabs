# Courses: Module 4 (Energetics), voice pass: progress

Owner, 2026-12-29, on lesson 1's opening: it isn't how a person would write, it reads as AI, and
it uses ideas the reader hasn't been given yet. Then: "Start your own tree and PR for these".

Later the same day: rewrite lessons 2 to 11 the same way, and update the skill and instructions so
future modules are written in this style from the start. Then: "push and import".

Content is private, so this file says only what stage the work is at. Branch
`docs/module-4-voice`, worktree `~/esl-module-4-voice`. The course text stays in the main
checkout's `courses-content/` (git-ignored), in `update-m4-voice/`: `stripped/` (the old lessons
without their images), `src/` and `assemble.py` (the rewrites), `rewritten/`, `work/` (the whole
course with the new Module 4 in it), `fix_questions.py` and `fix_questions2.py` (test and card
wording), `before-import/` (a backup of what was live).

## Order

- [x] (a) all eleven lessons read; all eleven need the pass, the openings most
- [x] (b) the owner's points added to `docs/course-lesson-standard.md`, "Voice"
- [x] (c) lesson 1 drafted; the owner read it and approved it as written
- [x] (d) lessons 2 to 11 rewritten in that voice, `check_rewrite.py` run on each
- [x] (e) test solutions, equation cards and the module summary: the old metaphors taken out
- [x] (f) the standard, `module-update`, `lesson-pass`, their briefs and AGENTS.md say to write new
      modules this way from the first draft; new `voice_check.py` lists the places to look at
- [x] (g) a fresh reader on the whole module, its points checked against the papers before they were
      applied (`apply_reader.py`, `fix_questions3.py`)
- [x] (h) validator, then every lesson rendered at 390 and 1280 px, light and dark
- [x] (i) copied into the import folder and imported 2026-12-29: 44 writes, 0 deletes, a second plan had
      0 ops (contentVersion 2026-12-29.1)

Left for the owner: read lessons 2 to 11 in the page, and put the corrected build brief
(`courses-content/esl-courses-build-brief.md`) in the claude.ai course project.
