# Course lesson standard

Every course lesson is checked against this before it is imported, whether it
is new, rewritten or arriving with a new module. The owner asked for it on
15 Dec 2026 after Module 1 lesson 8 was rewritten this way ("Huge improvement
on the rewrite"). That lesson is the model:
`courses-content/running-mechanics/module-01/lessons/08-curves-not-peaks.md`.
For the voice, the model is Module 4 as rewritten on 29 Dec 2026, lesson 1 above
all (see Voice).

Each lesson has two readers. One is a runner, coach or clinician who is bright
and motivated but has no background in statistics or engineering. The other is
comfortable with the maths and wants to follow it. The plain explanation comes
first and stands on its own; the maths comes right after it, in full. The owner,
15 Dec 2026: the aim was never to remove the statistics, only to add enough
simple explanation around it.

## What a lesson must do

1. **Open with the point, and give it context.** The first paragraph says what
   the lesson is about and why it matters, in plain words, to someone who has read
   nothing else in the course. Not the study, the method or its history, and no
   result before the reader knows what was measured (see Voice).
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

11. **Keep everything in the page.** A learner can finish every lesson without
   outside data or tools: whatever a lesson asks them to do comes with its data
   and an in-page tool (see Exercises and tools).

Length follows from this. Adding context is fine; padding is not. A lesson that
already does these things is left alone, and the headings need not match lesson 8's.

## Voice

The owner's rulings of 17 to 20 and 29 Dec 2026. They apply to everything a
learner reads, from the first draft of a new module: lessons, question prompts,
hints and solutions, equation sheet cards, captions and module summaries.

The model is Module 4 as rewritten on 29 Dec 2026. The owner read its lesson 1 and
asked for the rest of the module, and every module after it, to be written that
way. Two earlier versions show what to avoid. Modules 2 and 3 as first written
read like something translated into English: choppy, with invented plain words.
Module 4 as first rewritten followed the rules made after that, with contractions
and ordinary words, and still "screams AI": slogans, teasers, stretched metaphors
and openings that skipped the context. Plain language never meant short sentences.

Before a draft is finished, read each opening as someone who has read nothing else,
then read the lesson aloud. If a coach wouldn't say a sentence to a runner standing
in front of them, rewrite it. Then run
`.claude/skills/module-update/scripts/voice_check.py` on it, which lists the places
most likely to break these rules. A clean report doesn't mean the lesson sounds right.

- **Write the way a good coach explains it out loud.** Sentences connect and vary
  in length, and the idea comes before the numbers. Use contractions (it's,
  doesn't, you'll).
- **Use the words people already know**: "vertical force", "forward-and-back
  force", "air resistance". Never invent a plain stand-in ("the ground's push",
  "the upward push", "the push"), and never write "drag".
- **Give advice as reasons, not orders.** "Do not build a cue on it." becomes a
  sentence that says why the cue would not work.
- **Every phrase means something on a close read.** No phrase the reader has to
  decode ("as if there were one of each", "comes and goes with"), no pronoun
  without a clear owner ("which one they mean"), no passive that hides who or
  what does it ("the body is caught": by what?).
- **No written-by-AI patterns** (owner, 29 Dec 2026, on Module 4 lesson 1):
  - a question the text then answers ("What does it cost? That depends.");
  - a slogan or a neat contrast ("X is a summary, not a cause");
  - a teaser: a finding hinted at before the reader knows what it's about;
  - a punch line at the end of a paragraph, repeating what it just said;
  - a bold sentence used as a hook. A bold label that names what follows is fine
    ("Limits of the study.");
  - a metaphor carried through the text in place of the plain word (a fuel bill, a
    receipt, a fee, an overhead). One comparison to explain a hard idea is good,
    and then the text goes back to the real words;
  - stock phrases: "put plainly", "in plain words", "the catch is", "here's the
    thing", "a closer look", "the whole story", "worth asking".
- **No set-piece summaries.** A lesson has no "In one minute" box, and a technical
  passage isn't followed by an "In plain words" paragraph that says it again. The
  explanation itself is plain, and the maths comes after it. (The "In plain words"
  line that ends a test question's worked solution stays, and it's a plain sentence,
  not an analogy.)
- **An opening makes sense to someone who has read nothing else.** Before a
  number, say what was measured and what makes it differ. "19% more, depending on
  what was subtracted" means nothing until the reader knows that a body uses
  energy standing still and that some studies take that off. Don't lean on an
  earlier lesson's terms or authors without saying what they are.
- **Spell out a choice in full words.** "Whether energy use is measured over time
  or over distance", not "per minute or per meter". "Before we get into the
  physiology", not "before any physiology starts". "Reported", not "written down".
- **The opening matches the lesson.** If it lists what's coming, the list names the
  same things as the sections do.
- **Say what people did.** "Taylor's group trained their animals for months, then
  measured their oxygen use", not "oxygen use was measured in trained animals". Give
  the reason for a method with the method.
- **Economy words.** A runner is "more economical" or "uses less energy", never
  "cheaper to run", "thrifty" or "costly". "Cost" is fine for a measured energy cost,
  once the lesson has said what it is.
- **No learning-objective filler** in the running text ("After this lesson you
  can..."). The closing "What you should be able to do" stays.
- **Define a term only if the definition is easier than the term.** "Center of
  mass" on its own beat a long definition of it. Ground a claim in an everyday
  picture (swing your arms on slick ice and you won't slide anywhere), not an
  abstract one.
- **Accuracy over tidiness.** Never round a claim into one the paper didn't make.
  The impact always happens: say it may not show as its own peak, never that it
  is absent.
- **American idiom as well as spelling**: not "put down to", "on the spot" or
  "the other way round".
- **A cross-reference gives its reason** in one natural sentence.
- **The owner's own paragraphs go in as written**, with only grammar and term
  fixes, each one named to the owner.
- **Rulings on running claims.** Braking is never "cheap" or harmless: some is
  needed to push off, and for the same push-off, less unnecessary braking leaves
  you faster. Cues are movement changes ("relax the shoulders"), never "brake
  less". Stride gets longer at speed mostly through flight time: "longer stride
  length", not "longer steps".

A wording pass changes only the wording. It keeps every claim, number, page,
equation, figure, caveat and order of argument, and every heading or phrase a
test question quotes.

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

## Exercises and tools

The owner's rulings of 20 and 23 Dec 2026: the course is self-contained, and
the learner is guided through a build, not tested on it.

- Never send the learner outside the page. That means no downloading a file, no
  installing or running a program (a spreadsheet program, Python, a notebook),
  no digitizing a figure and no exporting from a watch app.
- **The data comes with the lesson**: a table in the text, or the lesson's
  `widgetData` file (`docs/courses.md`, Widgets). Published data is credited,
  with its licence; made-up data is said to be made up.
- **The tool is in the page**: the equation sheet, the lesson's widget, or the
  paper reader for a stored paper. `docs/courses.md` lists the widgets. An id
  the page doesn't know shows "not available yet", so a lesson names one that
  exists.
- The learner's own runs, synced to the site, count as inside the course (the
  metric table reads them). A link to a watch maker's app or an export does not.
- **A build is guided.** Its sheet starts with every formula in place, and
  "How to use this" says what each cell holds and why. Each number answer box
  says what it wants and which cell has it. Checking is offered as help when a
  number doesn't match, never as a grade.
- Where no tool fits, don't delete the exercise or quietly rewrite it. List it
  for the owner with the choices: a new in-page tool (a change to the site), a
  worked example with every result shown, or a smaller task an existing tool
  can do. The owner decides.

## The pass

1. Read the whole module first: its lessons, `module.json`, and the questions tied
   to each lesson.
2. Judge each lesson against the eleven points and the voice. Give the owner one table: lesson,
   verdict (leave, touch up, rewrite) and the main reason. Most good lessons need
   little.
3. Draft the changes outside the import folder
   (`courses-content/module-NN-lesson-NN-draft.md`), so an import cannot publish
   them early. Compare each draft with the lesson it
   replaces and list anything technical that was dropped. Give the owner the
   drafts to read.
4. Once the owner agrees, apply them and number them in
   `courses-content/EDITS-pending.md`.
5. Check: `voice_check.py` on each lesson, the import's validator (0 errors), then each changed lesson in the local
   render harness at 390 px and 1280 px, light and dark: figures load, no maths
   errors, nothing runs off the page. Look at a screenshot. After a wording pass,
   a fresh reader who hasn't seen the drafting or the answer key reads the lessons
   for anything that still sounds stiff or unclear and answers the new questions.
   Each of its points is checked against the lesson or the paper before it is
   applied. In Module 3, a reader still found about a hundred after the drafting.
6. Record each lesson in `courses-content/LESSON-PASSES.md` (verdict and date),
   including the ones left alone.
7. Import only when the owner says so.

A lesson not marked as passed in `LESSON-PASSES.md`, or rewritten since, has not
been through this. If the owner asks for an import that contains one, say which
before importing and offer the pass. It is their call to import anyway.

The page at `/admin/courses/` does not check any of this. It checks the format
only, so a folder imported there by hand skips the pass.
