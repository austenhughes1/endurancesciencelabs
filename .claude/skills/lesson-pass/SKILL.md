---
name: lesson-pass
description: Check course lessons against the owner's lesson standard (point first, plain language, running examples, figures, how to use it, the voice, everything in the page) and draft fixes. Use before importing new or changed course lessons, or when the owner asks for a pass on a lesson. For a whole module (a new one, an update from the owner's source, or a wording pass), use module-update, which runs this pass too.
---

# Lesson pass

Argument: a module or lesson, such as `module-01` or `module-02 l03`. With none,
take the first module with lessons not passed in `courses-content/LESSON-PASSES.md`.

Read `docs/course-lesson-standard.md` in full and follow "The pass". It is the
only copy of the standard; change it there, not here. Read lesson 1 of module-04 as
the model for the voice, and lesson 8 of module-01 as the model for what a lesson
does, skipping their embedded image data.

Run `python3 -I .claude/skills/module-update/scripts/voice_check.py` on the lesson
before and after. It lists the places most likely to sound AI-written.

For a whole module, `module-update` has the workflow: a work copy, drafting agents, the checks and a
fresh reader.

Nothing is applied or imported without the owner's OK.
