# Course lesson standard

Every course lesson is checked against this before it is imported, whether it
is new, rewritten or arriving with a new module. The owner asked for it on
15 Dec 2026 after Module 1 lesson 8 was rewritten this way ("Huge improvement
on the rewrite"). That lesson is the model:
`courses-content/running-mechanics/module-01/lessons/08-curves-not-peaks.md`.

Each lesson has two readers. One is a runner, coach or clinician who is bright
and motivated but has no background in statistics or engineering. The other is
comfortable with the maths and wants to follow it. The plain explanation comes
first and stands on its own; the maths comes right after it, in full. The owner,
15 Dec 2026: the aim was never to remove the statistics, only to add enough
simple explanation around it.

## What a lesson must do

1. **Open with the point.** The first paragraph says what the reader will
   understand or do differently, in plain words. Not the study, the method or
   its history.
2. **Say why before how.** The problem comes first, then the method that solves
   it. A method is explained as a few plain steps,
   then its maths (point 9).
3. **Use running.** The example that carries the lesson is people running.
   Walking, another sport or a single subject does not carry a lesson. If nothing
   better exists, the lesson says so and says what does and does not transfer.
4. **Explain each term at first use,** in the same sentence. Symbols and
   abbreviations too, including the ones printed inside a figure.
5. **Give one everyday comparison** for the hardest idea, if a true one exists.
6. **Show the key figure.** If the lesson leans on the shape of a curve, a
   pattern or a setup, the reader sees it on the page, with a short guide to the
   lines, the colours and where to look.
7. **Keep the result and its limits together.** What was found, in whom, and what
   it does not show: cause, size, other runners, other speeds. "No link found" is
   not "no link".
8. **End with use.** What to ask of the next paper, or what it means for the
   reader's own watch, training or athletes. Then "What you should be able to do".

9. **Keep the maths.** A rewrite adds plain words around the statistics; it does
   not replace them. Equations, named methods (Bonferroni, Butterworth), settings
   and assumptions stay, each explained in plain words where it appears. If
   something technical really should go, list it for the owner with the reason.

10. **Spell in American English**, figures included. Quotes, titles and names keep
   their own spelling.

Length follows from this. Adding context is fine; padding is not. A lesson that
already does these things is left alone, and the headings need not match lesson 8's.

## Evidence rules

- Every number and finding comes from a paper read in full, with its page. Check
  for a correction or retraction, and read it. A new paper goes into
  `module.json` as a reading and as a source.
- Figures in tables and text are checked against the page image, not only the
  extracted text. Anything the course worked out itself is marked as worked out.
  Say what it came from, not who it was made for: "estimated from air resistance
  equations", "worked out from Table 2", "read off Fig. 6", "our simulation".
  Never "for this course" or "this course's" (owner, 17 Dec 2026).
- Prefer a paper that is free to read when two would serve equally well.
- A rewrite may not quietly change a number, an answer or a claim. List each one
  that changes, and update the test questions, hints and solutions that used the
  old example. Bump the module's `contentVersion` only if test content changed.

## Test questions

The owner's decisions of 17 Dec 2026, made for Modules 2 and 3:

- The lessons do not print the answer to a question. Give the question its own
  numbers: another row of the same paper, or a made-up runner, said to be made up.
- Every lesson's main idea has a question.
- No option, hint or solution points at an option by its place ("the second one",
  "none of the above"): the page shows the options in a new order on every attempt.
- To change a question's numbers, options or key, give it a new id and retire the
  old one (`docs/courses.md`, Tests), so attempts already taken still show what
  was asked.

## Figures

- **From a paper:** only if its licence allows reuse (CC BY and similar). Credit
  the paper, figure and page, name and link the licence, and say if it is cropped.
- **From a paywalled paper:** do not copy it. Point to the page in the stored
  paper (`#/{course}/{module}/paper/{reading}`), or draw our own.
- **Our own drawing:** labelled as an illustration. Never made to look like data.
  The caption says what the figure is or where its numbers come from, for example
  "Half-sine model at 180 steps per minute with 240 ms of contact." or "From Munro
  et al. 1987, Tables 2 and 3.", not "Drawn for this course from ...".
- Crop to what the text talks about, so its labels read on a phone.
- Embed it in the lesson on one line:
  `<img width="320" alt="..." src="data:image/png;base64,...">`. The page has no
  image styles, so a wider image runs off a phone. The whole lesson file must stay
  under 900 KB. Keep the source PNG in `courses-content/module-NN-figures/`.
- The `alt` text says what the figure shows.

## The pass

1. Read the whole module first: its lessons, `module.json`, and the questions tied
   to each lesson.
2. Judge each lesson against the ten points. Give the owner one table: lesson,
   verdict (leave, touch up, rewrite) and the main reason. Most good lessons need
   little.
3. Draft the changes outside the import folder
   (`courses-content/module-NN-lesson-NN-draft.md`), so an import cannot publish
   them early. Compare each draft with the lesson it
   replaces and list anything technical that was dropped. Give the owner the
   drafts to read.
4. Once the owner agrees, apply them and number them in
   `courses-content/EDITS-pending.md`.
5. Check: the import's validator (0 errors), then each changed lesson in the local
   render harness at 390 px and 1280 px, light and dark: figures load, no maths
   errors, nothing runs off the page. Look at a screenshot.
6. Record each lesson in `courses-content/LESSON-PASSES.md` (verdict and date),
   including the ones left alone.
7. Import only when the owner says so.

A lesson not marked as passed in `LESSON-PASSES.md`, or rewritten since, has not
been through this. If the owner asks for an import that contains one, say which
before importing and offer the pass. It is their call to import anyway.

The page at `/admin/courses/` does not check any of this. It checks the format
only, so a folder imported there by hand skips the pass.
