"""self_contained.py <module folder> [<repo root>]: where a module might send the learner outside the page.

Reads module.json, questions.json and every lesson. Prints, per lesson, its widget (and whether
courses/widgets.js knows the id), its widgetData file (and whether it exists), and every line that names
an outside program, a download or export, outside data, code to run, the learner's own device or an
outside link. Then the same for module.json's own text (build, doneWhen, memoPrompt, summary, media) and
for live questions. A flag is a place to read, not a verdict: an in-page sheet called "the spreadsheet",
or runs synced to the site, are fine.

Lesson text is read with embedded images removed. Exit code 0 always.
"""
import sys, os, re, json

mod = os.path.abspath(sys.argv[1])
repo = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else None
if repo is None:  # walk up to the folder that holds courses/widgets.js
    d = mod
    while d != os.path.dirname(d):
        if os.path.exists(os.path.join(d, 'courses', 'widgets.js')): repo = d; break
        d = os.path.dirname(d)

known = None
if repo:
    src = open(os.path.join(repo, 'courses', 'widgets.js'), encoding='utf-8').read()
    known = set(re.findall(r"^\s*'([a-z0-9-]+)'\s*:", src, re.M))

FLAGS = [
    ('program', r"\b(python|scipy|numpy|pandas|matplotlib|jupyter|notebooks?|colab|matlab|octave|rstudio|excel|"
                r"google sheets|libreoffice|install\w*|pip|conda|ode solver|solve_ivp)\b|\bin R\b"),
    ('download', r"\b(download\w*|digiti[sz]\w*|webplotdigitizer|export\w*|upload\w*|print it out)\b"),
    ('outside data', r"\b(figshare|zenodo|github|osf\.io|physionet|kaggle|data ?set|supplementary (data|file|material))\b"),
    ('own device', r"\b(your (own )?(watch|runs?|data|foot ?pod|chest strap|strap|phone|treadmill|recordings?)|"
                   r"garmin connect|strava|coros app|record (a|your) run|film (yourself|a)|video of your)\b"),
    ('spreadsheet', r"\bspreadsheets?\b"),
    ('link', r"https?://\S+"),
]
EXERCISE = re.compile(r"^#{1,6} .*\b(build|try|exercise|practi[cs]e|your turn|do it|simulat\w*|by hand|lab|code)\b", re.I)


def clean(t):
    t = re.sub(r'src="data:image[^"]+"', 'src="IMG"', t)
    return re.sub(r'\]\(data:image[^)]+\)', '](IMG)', t)


def scan(lines, where):
    out, fence = [], None
    for i, line in enumerate(lines, 1):
        s = line.strip()
        if s.startswith('```'):
            if fence is None:
                fence = i; out.append(('code', where, i, 'code block starts' + (f' ({s[3:]})' if s[3:] else '')))
            else:
                fence = None
            continue
        if fence is not None: continue
        if EXERCISE.match(line): out.append(('task heading', where, i, s))
        for name, pat in FLAGS:
            for mo in re.finditer(pat, line, re.I):
                a = max(0, mo.start() - 70); b = min(len(line), mo.end() + 70)
                out.append((name, where, i, ('...' if a else '') + line[a:b].strip() + ('...' if b < len(line) else '')))
                break
    return out


def show(found):
    for name, where, i, text in found:
        print(f'    [{name}] {where}:{i}  {text}')


m = json.load(open(os.path.join(mod, 'module.json'), encoding='utf-8'))
print(f"== {m.get('id')} {m.get('title', '')}")
for l in m.get('lessons', []):
    path = os.path.join(mod, l['file'])
    t = clean(open(path, encoding='utf-8').read())
    w, wd = l.get('widget'), l.get('widgetData')
    ws = 'none' if not w else (w + ('' if known is None or w in known else '  <- NOT KNOWN to courses/widgets.js'))
    ds = 'none' if not wd else (wd + ('' if os.path.exists(os.path.join(mod, wd)) else '  <- FILE MISSING'))
    found = scan(t.split('\n'), l['file'])
    kinds = sorted({f[0] for f in found})
    print(f"\n-- {l['id']} {l.get('title', '')}\n   widget: {ws}; widgetData: {ds}")
    if not found: print('   no flags'); continue
    if not w and set(kinds) & {'program', 'code', 'task heading'}:
        print('   LOOK: the lesson sets a task or names a program, and has no widget')
    show(found)

print('\n-- module.json text')
texts = []
def walk(v, key):
    if isinstance(v, str): texts.append((key, v))
    elif isinstance(v, dict):
        for k, x in v.items(): walk(x, f'{key}.{k}')
    elif isinstance(v, list):
        for n, x in enumerate(v): walk(x, f'{key}[{n}]')
for k in ('summary', 'build', 'doneWhen', 'memoPrompt', 'media', 'authorNote'):
    if k in m: walk(m[k], k)
found = []
for key, v in texts:
    found += [(f[0], key, f[2], f[3]) for f in scan(v.split('\n'), key) if f[0] != 'link' or not key.startswith('media')]
show(found) if found else print('   no flags')

qp = os.path.join(mod, 'questions.json')
if os.path.exists(qp):
    print('\n-- live questions')
    found = []
    for q in json.load(open(qp, encoding='utf-8')).get('questions', []):
        if q.get('retired'): continue
        for k in ('prompt', 'hint', 'solution'):
            found += [(f[0], f"{q['id']}.{k}", f[2], f[3]) for f in scan(str(q.get(k, '')).split('\n'), k)]
    show(found) if found else print('   no flags')
