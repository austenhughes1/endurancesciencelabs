# Drafting brief (template)

Fill in everything in {braces}, cut what doesn't apply, and give each agent the brief plus its lessons.
The rules live in `docs/course-lesson-standard.md`, so the brief points there and doesn't copy them.

---

# Brief: {Module N ("title")}: {wording pass | wording pass with the DD Month update folded in}

You're rewriting lessons {lNN, lNN} of Module {N} ("{title}") of a private running-mechanics course on
endurancesciencelabs.com. The readers are runners, coaches and clinicians. The owner is a running coach who
reads every lesson, and their verdict on earlier versions was blunt: "it's not how a human would write", "this
format screams AI". Your job is to give these lessons the voice of the approved Module 4, without losing
anything they say.

## Read first

1. `docs/course-lesson-standard.md`, in full, and especially "Voice", "Exercises and tools" and "Test
   questions". Those are the owner's rules. Follow them.
2. Lesson 1 in `{W}/refs/m4-old/` and `{W}/refs/m4-new/`, then one more pair (05-task-budget or
   07-linear-or-curved). That difference is the target. The old versions already had contractions and plain
   words, and the owner still rejected them, so changing a few phrases isn't enough. Write each paragraph again
   from what it has to say.

## What went wrong before

- Openings that asked a question and answered it, or opened on a slogan. Say what the lesson is about and why
  it matters, to someone who has read nothing else.
- Numbers and findings given before the reader knew what was measured or why it could differ.
- One metaphor carried through a lesson in place of the plain word (a fuel bill, a receipt, a switch fee).
- Bold hooks, teasers, punch lines, neat "X, not Y" contrasts, and stock phrases ("put plainly", "the catch is").
- Summaries that repeat the paragraph above them in "plain words". Make the paragraph itself plain.
- The same caveat in lesson after lesson ("your watch can't tell you who's more economical"), and paragraphs that
  keep ending on what a study can't show. Give a caveat once, in full, where its evidence is.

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
  and `python3 -I {S}/voice_check.py rewritten/NN-x.md` from the work folder.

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
- what `check_rewrite.py` says is missing or new, with the reason for each, and what `voice_check.py` still lists;
- where the update material went;
- anything in the old text you think is wrong or unclear and left alone;
- any place you weren't sure about the voice;
- anything that sends the learner outside the page.
