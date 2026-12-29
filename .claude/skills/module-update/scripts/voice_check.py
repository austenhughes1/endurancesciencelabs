"""voice_check.py <lesson.md> [more lessons]: places in a lesson that may sound AI-written or skip the context.

It needs no older version, so run it on a new module's lessons as well as on a rewrite. It lists:
  OPENING   a question in "The point of this lesson", or a first paragraph that leans on another lesson
  QUESTION  a question in the prose (usually one the text goes on to answer)
  PHRASE    stock phrases and stretched metaphors the owner has ruled out
  BOLD      a paragraph that opens on a whole bold sentence (a hook; labels such as "Limits of the study." are skipped)
and counts ", not ..." contrasts per 1,000 words. The rules are in docs/course-lesson-standard.md, "Voice".
Quotes, tables, equations, figures, "How to use this" and "What you should be able to do" are skipped where
they'd only add noise. Every line is a place to look at, not an error. A clean report doesn't mean the
lesson sounds right: read it aloud. Exit code 0 always.
"""
import sys, re

PHRASES = [r'fuel bill', r'switch fee', r'\breceipt\b', r'\boverhead\b', r'sweet[- ]spot', r'\btangled\b', r'bookkeeping',
           r'\bthrift(?:y|ier|iest)\b', r'cheaper to run', r'costly runner', r'\bput (?:plainly|simply|together)\b,?', r'in plain (?:words|terms)',
           r'in one (?:minute|breath)', r'the short version', r'the catch is', r"here's (?:the thing|why|where)", r"that's the thing to see",
           r'\bthe (?:real|practical) question\b', r'(?:deserves?|needs?) a (?:closer|second) look', r'another matter', r'a word trap',
           r'\bturns? out to be\b', r'comes? down to', r'the whole story', r'worth (?:asking|remembering|knowing)', r'so far, so good',
           r'pays? (?:far |much )?(?:more|less) (?:fuel|per)', r'before any \w+ starts', r'written down']


def clean(t):
    t = re.sub(r'<img[^>]*>|!\[[^\]]*\]\([^)]*\)', ' ', t)
    t = re.sub(r'\$\$.+?\$\$', ' ', t, flags=re.S)
    t = re.sub(r'\$[^$\n]+?\$', 'X', t)
    return re.sub(r'["\u201c][^"\u201d\n]*["\u201d]', '"..."', t)


for path in sys.argv[1:]:
    t = clean(open(path, encoding='utf-8').read())
    sec, first, out, words, nots = '', False, [], 0, 0
    for block in re.split(r'\n\s*\n', t):
        b = block.strip()
        if not b or b.startswith('|'): continue
        if b.startswith('#'):
            sec = b.lstrip('# ').split('\n')[0]; first = True; continue
        words += len(b.split()); nots += len(re.findall(r', not (?:a|an|the|by|from|in|of|to|\w+ing)\b', b))
        end = sec == 'What you should be able to do'
        for s in re.findall(r'[^.?!\n]*\?', b):
            s = s.strip()
            if s and not end: out.append(('OPENING ' if sec == 'The point of this lesson' else 'QUESTION', sec, s))
        if sec == 'The point of this lesson' and first and re.match(r"[^.?!]*\blessons? \d+", b, re.I):
            out.append(('OPENING ', sec, 'first sentence leans on another lesson: does it say what that lesson found? ' + b[:90]))
        for p in PHRASES:
            for m in re.finditer(p, b, re.I):
                out.append(('PHRASE  ', sec, '...' + b[max(0, m.start() - 40):m.end() + 40].replace('\n', ' ') + '...'))
        m = re.match(r'\*\*([^*]+[.?!])\*\*', b)
        label = m and re.match(r'(?:\d\. )?(?:How|Why|What|Which|Where|Limits|The)\b(?!.*\?)|.*(?:\d{4}|\))\.$', m.group(1))
        if m and not label and len(m.group(1).split()) > 3 and sec != 'How to use this':
            out.append(('BOLD    ', sec, m.group(1)))
        first = False
    print(f'== {path.split("/")[-1]}: {words} words, {len(out)} places to look at, '
          f'{1000 * nots / max(words, 1):.1f} ", not ..." per 1,000 words')
    for kind, s, x in out: print(f'  {kind} [{s}] {x}')
