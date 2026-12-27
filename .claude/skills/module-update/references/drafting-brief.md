# Drafting brief (template)

Fill in everything in {braces}, cut what doesn't apply, and give each agent the brief plus its lessons.
The rules live in `docs/course-lesson-standard.md`, so the brief points there and doesn't copy them.

---

# Brief: {Module N ("title")}: {wording pass | wording pass with the DD Month update folded in}

You're rewriting lessons {lNN, lNN} of Module {N} ("{title}") of a private running-mechanics course on
endurancesciencelabs.com. The readers are runners, coaches and clinicians. The owner is a running coach who
reads every lesson, and their verdict on the voice these lessons were first written in was blunt: it
"doesn't read like something a human would write", like a model wrote it in another language and it was
translated. Your job is to give these lessons the voice of the approved Module 2, without losing anything
they say.

## Read first

1. `docs/course-lesson-standard.md`, in full, and especially "Voice", "Exercises and tools" and "Test
   questions". Those are the owner's rules. Follow them.
2. One or two pairs in `{W}/refs/m2-old/` and `{W}/refs/m2-new/` (03-forces-and-speed and
   06-what-horizontal-force-costs are good ones). That difference is the target. It's a careful edit, not a
   new lesson.

## Files (under {W}/)

- `stripped/NN-*.md`: the lesson as it is now. Figures are `<img ... src="IMG:key">` placeholders. Keep
  every `<img>` tag exactly as it is, attributes and placeholder included.
- `qrefs/lNN.md`: the test questions that rely on each lesson. Their hints quote headings and phrases and
  point at tables, lists and steps. Everything they rely on has to stay, under the same words where they
  quote words.
- `update-notes/lNN-source.md` and `lNN-instructions.md` (only where there's an update): the source's new
  material, and what to bring in, where, and what has been checked against the paper. Bring in the facts,
  and write them in the new voice. Don't add facts beyond what the instructions say has been checked.
- `rewritten/`: write each finished lesson here, under the same file name.
- Before you finish, run `python3 -I {S}/check_rewrite.py stripped/NN-x.md rewritten/NN-x.md --qrefs qrefs`
  from the work folder.

## What must not change

- Every equation, character for character, unless an instruction file says otherwise.
- Every number, page, figure, table and equation reference, and every table's contents.
- Every `<img>` tag, its alt text and the facts in its caption. A caption can be reworded only to match the
  voice, and it still says what the figure is ("From Farley et al. 1993, Table 1.", "Our simulation at 5 m/s.").
  Leave a blank line between the `<img>` line and its italic caption: without it the caption's asterisks
  show on the page.
- A display equation (`$$...$$`) fits a 390 px phone: put two or three equations joined by "and" or commas
  on lines of their own, or the reader has to scroll sideways.
- The headings "The point of this lesson", "How to use this" and "What you should be able to do", and any
  heading or phrase a question quotes. Other headings can be reworded so they read better.
- What the lesson claims, in what order, with which caveats. Don't add claims, examples or sources beyond
  the instruction file. If something in the old text looks wrong, leave it and report it.
- Bold terms stay bold at first use. Lists, tables and block maths stay valid markdown.
- {Lesson-specific: e.g. "Lesson 11's exercise is waiting on the owner's decision: reword it, but don't
  change what it asks the learner to do."}

## Report back (short; don't paste the lesson)

For each lesson:

- the file you wrote;
- what `check_rewrite.py` says is missing or new, with the reason for each;
- where the update material went;
- anything in the old text you think is wrong or unclear and left alone;
- any place you weren't sure about the voice;
- anything that sends the learner outside the page.
