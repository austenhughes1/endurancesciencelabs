"""strip_images.py <lessons dir> <out dir> <map.json> [prefix]: lessons without their embedded images.

Each src="data:image/..." (an <img> tag) and each ](data:image/...) (a markdown image) becomes a short key,
IMG:<prefix><first two characters of the file name>-<n>, and the image data goes to map.json, so a lesson
can be read and rewritten without hundreds of KB of base64. unstrip_images.py puts the data back.
Give each module its own prefix (m3-) when two modules share a map.
"""
import sys, os, re, json

src, out, mp = sys.argv[1], sys.argv[2], sys.argv[3]
prefix = sys.argv[4] if len(sys.argv) > 4 else ''
os.makedirs(out, exist_ok=True)
m = json.load(open(mp, encoding='utf-8')) if os.path.exists(mp) else {}
pat = re.compile(r'(src="|\]\()(data:image[^")]+)("|\))')
for f in sorted(os.listdir(src)):
    if not f.endswith('.md'): continue
    t = open(os.path.join(src, f), encoding='utf-8').read()
    n = [0]
    def rep(mo):
        n[0] += 1
        key = f'IMG:{prefix}{f[:2]}-{n[0]}'
        m[key] = mo.group(2)
        return mo.group(1) + key + mo.group(3)
    s = pat.sub(rep, t)
    assert 'data:image' not in s, f'{f}: an image the pattern missed'
    open(os.path.join(out, f), 'w', encoding='utf-8').write(s)
    print(f, n[0], 'images,', len(s.split()), 'words')
json.dump(m, open(mp, 'w', encoding='utf-8'))
