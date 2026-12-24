"""unstrip_images.py <rewritten dir> <lessons dir> <map.json> <stripped dir>: put the images back.

For each lesson in <rewritten dir>, checks that it uses exactly the image keys its stripped original used,
then writes it, with the image data restored, over the file of the same name in <lessons dir>. It never
creates a new lesson file, so it can't write into the wrong folder by a typo in a name.
"""
import sys, os, re, json

rw, dst, mp, st = sys.argv[1:5]
m = json.load(open(mp, encoding='utf-8'))
pat = re.compile(r'(src="|\]\()(IMG:[^")]+)("|\))')
for f in sorted(os.listdir(rw)):
    if not f.endswith('.md'): continue
    t = open(os.path.join(rw, f), encoding='utf-8').read()
    orig = open(os.path.join(st, f), encoding='utf-8').read()
    a = sorted(x[1] for x in pat.findall(orig)); b = sorted(x[1] for x in pat.findall(t))
    assert a == b, f'{f}: image keys differ from the original: {a} vs {b}'
    target = os.path.join(dst, f)
    assert os.path.exists(target), f'{target} does not exist'
    s = pat.sub(lambda mo: mo.group(1) + m[mo.group(2)] + mo.group(3), t)
    assert 'IMG:' not in s, f
    open(target, 'w', encoding='utf-8').write(s)
    print(f, len(b), 'images back,', len(s.split()), 'words')
