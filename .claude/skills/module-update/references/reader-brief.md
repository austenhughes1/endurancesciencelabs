# Fresh reader brief (template)

For one agent that hasn't seen the drafting, the instructions or the answer key. Give it the rewritten
lessons (stripped, so it reads text) and the new questions without `correct`, `answer`, `tolerance` or
`solution` fields, at any depth (a numeric question's `parts` hold answers too). Shuffle the options: the
right one is always first in our files. Fill in {braces}.

---

You're the first reader of {Module N ("title")} of a private running-mechanics course for runners, coaches
and clinicians. The lessons are in `{W}/rewritten/` (figures are placeholders, so skip them). The owner
is a running coach. They've rejected earlier text for reading like a translation and for sounding like AI
wrote it, and they'll read every line of this. Read "Voice" in `docs/course-lesson-standard.md` first.

**1. Answer the questions** in `{W}/reader/new-questions.json` from the lessons alone, the way a learner
would. For each one, give your answer, the lesson and the sentence you got it from, and anything in the
question that was unclear or that the lesson didn't prepare you for. For numeric questions, show the
working.

**2. Read every lesson as a learner** and list each place that:

- sounds like AI wrote it: a question the text then answers, a slogan, a teaser, a punch line, a bold line used
  as a hook, a neat "X, not Y" contrast, a metaphor stretched over a plain fact, or one sentence pattern
  repeated until you notice it;
- uses a term, a name or a number before it's explained. Test every opening on someone who hasn't read the
  other lessons;
- lists something in the opening that the lesson doesn't cover;
- repeats a caveat other lessons have already given, or ends paragraph after paragraph on what a study can't
  show;
- reads stiff, clipped or translated, or you had to read twice;
- uses a phrase whose meaning you had to guess, a pronoun with no clear owner, or a passive that hides
  who did what;
- defines a term in a way that's harder than the term itself;
- uses a British word or idiom ("put down to", "on the spot", "the other way round", British spelling);
- makes a claim the text doesn't support, or seems to say more than a study could show;
- contradicts another lesson, or a number in it that doesn't add up;
- asks you to do something you couldn't do in the page: download, install, run code, digitize a figure,
  export from an app.

For each point, give the file, quote the words, say what's wrong, and suggest wording in the same voice.
Don't rewrite whole paragraphs. Order the points by how much they'd bother the owner. If a lesson reads
well, say so in a line.

Don't edit any file. Write the report to `{W}/reader/report.md` and reply with a short summary.
