"""check_rewrite.py <old lesson> <new lesson> [--qrefs <dir>]: what a wording pass lost or added.

Lists equations, numbers, page/figure/table/equation references, images and headings missing from the new
text or new in it; with --qrefs (the folder qrefs.py wrote), the phrases quoted by test questions that the
old text had and the new one lost; phrases the owner has ruled out; and two rough signs of voice: how many
contractions and possessives there are, and how many uncontracted forms ("does not", "it is") are left.
Anything missing has to be deliberate and named to the owner. Exit code 0 always: read the report.
Works on stripped lessons (strip_images.py) or full ones.
"""
import sys, re, os
from collections import Counter

args = sys.argv[1:]
qdir = None
if '--qrefs' in args:
    i = args.index('--qrefs'); qdir = args[i + 1]; del args[i:i + 2]
old_p, new_p = args[0], args[1]
old, new = (open(p, encoding='utf-8').read() for p in (old_p, new_p))


def maths(t):
    disp = re.findall(r'\$\$(.+?)\$\$', t, re.S)
    rest = re.sub(r'\$\$(.+?)\$\$', ' ', t, flags=re.S)
    inl = re.findall(r'\$([^$\n]+?)\$', rest)
    return Counter(' '.join(x.split()) for x in disp + inl)


def plain(t):
    t = re.sub(r'<img[^>]*>', ' ', t)
    t = re.sub(r'!\[[^\]]*\]\([^)]*\)', ' ', t)
    t = re.sub(r'\$\$(.+?)\$\$', ' ', t, flags=re.S)
    return re.sub(r'\$[^$\n]+?\$', ' ', t)


def numbers(t):
    return Counter(re.findall(r'(?<![\w.])[−-]?\d[\d,]*(?:\.\d+)?', plain(t)))


def refs(t):
    pats = [r'pp?\. ?\d+(?:[-–]\d+)?', r'Figs?\. ?\d+[a-z]?(?:[-–]\d+)?', r'Tables? \d+', r'Eqs? ?\d+[a-zA-Z]?(?:[-–]\d+)?',
            r'Eqs? \(\d+\)', r'Supplementary [A-Za-z ]+\d', r'[Ll]esson \d+', r'Module \d+']
    return Counter(m for p in pats for m in re.findall(p, t))


def images(t):
    return re.findall(r'<img[^>]*>|!\[[^\]]*\]\([^)]*\)', t)


def heads(t):
    return [h.strip() for h in re.findall(r'^#{1,6} (.+)$', t, re.M)]


def show(label, a, b):
    miss, add = a - b, b - a
    print(f'{label}: {sum(a.values())} before, {sum(b.values())} after')
    if miss: print('  MISSING:', '; '.join(k + (f' x{v}' if v > 1 else '') for k, v in sorted(miss.items())))
    if add: print('  NEW:    ', '; '.join(k + (f' x{v}' if v > 1 else '') for k, v in sorted(add.items())))


print(f'== {os.path.basename(old_p)}: {len(plain(old).split())} -> {len(plain(new).split())} words')
show('Equations', maths(old), maths(new))
show('Numbers', numbers(old), numbers(new))
show('References', refs(old), refs(new))
io, inew = images(old), images(new)
print(f'Images: {len(io)} before, {len(inew)} after;', 'identical' if io == inew else 'DIFFERENT (tags must be kept exactly)')
ho, hn = heads(old), heads(new)
print('Headings now:', ' | '.join(hn))
for h in ['The point of this lesson', 'How to use this', 'What you should be able to do']:
    if h in ho and h not in hn: print('  MISSING REQUIRED HEADING:', h)
gone = [h for h in ho if h not in hn]
if gone: print('  Headings reworded or removed:', ' | '.join(gone))

if qdir:
    q = os.path.join(qdir, 'l' + os.path.basename(old_p)[:2] + '.md')
    if os.path.exists(q):
        for line in open(q, encoding='utf-8'):
            if line.startswith('Quoted in hint or prompt: '):
                for ph in line.split(': ', 1)[1].strip().split(' | '):
                    if ph in old and ph not in new: print('  LOST A QUOTED PHRASE:', ph)
    else:
        print('  (no questions file for this lesson in', qdir + ')')

RULED = [r'for this course', r"this course's", r'\bThis course\b', r"the ground's push", r'the upward push', r'\bthe push\b',
         r'\bdrag\b', r'\bcentre', r'\bmetre', r'centimetre', r'behaviour', r'modell', r'colour', r'\bfavour', r'analys(e|ing)\b',
         r'After this lesson you', r'By the end of this lesson', r'In plain words', r'put down to', r'on the spot',
         r'the other way round', r'\bwhilst\b', r'\bamongst\b', r'\bdigitiz', r'\bdownload', r'\bnotebook\b', r'\binstall']
for r in RULED:
    n0, n1 = len(re.findall(r, plain(old), re.I)), len(re.findall(r, plain(new), re.I))
    if n1: print(f'  RULED-OUT PHRASE "{r}": {n0} before, {n1} after')
APOS = r"\b\w+['’](?:s|t|re|ll|ve|d)\b"
UNCON = r"\b(does not|do not|did not|is not|are not|was not|were not|cannot|can not|will not|would not|could not|it is|that is|there is|you will|you are|we have)\b"
print(f"Contractions and possessives: {len(re.findall(APOS, plain(old)))} -> {len(re.findall(APOS, plain(new)))}; "
      f"uncontracted forms: {len(re.findall(UNCON, plain(old), re.I))} -> {len(re.findall(UNCON, plain(new), re.I))}")
