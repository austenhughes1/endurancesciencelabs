"""qrefs.py <questions.json> <out dir>: for each lesson, the live questions that rely on it.

A question relies on a lesson when its lesson field names it or its prompt, hint or solution says
"lesson N". Writes <out dir>/lNN.md with each question's prompt and hint and the phrases they quote,
so a rewrite keeps every heading, table, list or phrase a hint sends the learner to.
check_rewrite.py --qrefs <out dir> reports any quoted phrase a rewrite lost.
"""
import sys, json, re, os

qs = [q for q in json.load(open(sys.argv[1], encoding='utf-8'))['questions'] if not q.get('retired')]
out = sys.argv[2]
os.makedirs(out, exist_ok=True)
by = {}
for q in qs:
    text = ' '.join(str(q.get(k, '')) for k in ('prompt', 'hint', 'solution'))
    ls = {q.get('lesson')}
    for mo in re.finditer(r'[Ll]esson (\d+)', text):
        ls.add('l%02d' % int(mo.group(1)))
    for l in ls:
        if l: by.setdefault(l, []).append(q)
for l, items in sorted(by.items()):
    lines = [f'# Questions that rely on lesson {int(l[1:])}', '',
             'Keep every heading, table, chart, list, step or phrase these questions quote or point to, so their hints still work.', '']
    for q in items:
        lines.append(f"## {q['id']} ({q['type']}, lesson field {q.get('lesson')})")
        lines.append('Prompt: ' + str(q.get('prompt', '')))
        lines.append('Hint: ' + str(q.get('hint', '')))
        quoted = re.findall(r'"([^"]{3,80})"', str(q.get('hint', '')) + ' ' + str(q.get('prompt', '')))
        if quoted: lines.append('Quoted in hint or prompt: ' + ' | '.join(quoted))
        lines.append('')
    open(os.path.join(out, f'{l}.md'), 'w', encoding='utf-8').write('\n'.join(lines))
    print(l, len(items), 'questions')
