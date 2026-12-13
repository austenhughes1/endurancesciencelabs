// ════════════════════════════════════════════════════════════════
// courses/course-math.test.js
//
// Maths protection for lessons and questions (courses/lib/course-math.js):
// formulas leave the markdown text before markdown runs and come back intact.
// The suite is dependency-free, so markdown here is a stand-in that does the
// damage a real one does to unprotected maths (underscores to <em>, backslash
// escapes eaten, table cells split on "|"). A control case shows it does.
//   node courses/course-math.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var M = require('./lib/course-math.js');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  if (got !== want) { failures++; console.log('  FAIL ' + label + ':\n    got  ' + JSON.stringify(got) + '\n    want ' + JSON.stringify(want)); }
}
function ok(label, cond) { eq(label, !!cond, true); }

// What markdown does to text it thinks is prose.
function mangle(text) {
  return text
    .replace(/\\([!-\/:-@\[-`{-~])/g, '$1')            // backslash escapes: \, -> ,  \! -> !  \{ -> {
    .replace(/_([^_\s][^_]*?)_/g, '<em>$1</em>');      // _emphasis_
}
// A stand-in for marked: paragraphs, pipe tables, the mangling above.
var fakeMarked = {
  parse: function (text) {
    return text.split(/\n{2,}/).map(function (block) {
      var lines = block.split('\n');
      if (lines.length >= 2 && /^\|.*\|$/.test(lines[0]) && /^\|[\s:|-]+\|$/.test(lines[1])) {
        var rows = lines.filter(function (l, i) { return i !== 1; }).map(function (l) {
          return '<tr>' + l.slice(1, -1).split('|').map(function (c) { return '<td>' + mangle(c.trim()) + '</td>'; }).join('') + '</tr>';
        });
        return '<table>' + rows.join('') + '</table>';
      }
      return '<p>' + mangle(block) + '</p>';
    }).join('\n');
  },
  parseInline: function (text) { return mangle(text); }
};
var identityPurify = { sanitize: function (h) { return h; } };
var LIBS = { marked: fakeMarked, DOMPurify: identityPurify };

// The TeX source of every math span in rendered HTML, unescaped.
function texOut(html) {
  var out = [], re = /<span class="crs-math[^"]*" data-display="(\d)">([\s\S]*?)<\/span>/g, m;
  while ((m = re.exec(html))) out.push((m[1] === '1' ? 'D:' : 'I:') + m[2].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
  return out;
}

// ── Control: the stand-in really does damage unprotected maths ──
eq('control: unprotected $F_{max}$ next to snake_case is mangled', mangle('snake_case_words and F_{max} and t_{c}'),
  'snake<em>case</em>words and F<em>{max} and t</em>{c}');
eq('control: unprotected \\, and \\! are eaten', mangle('a\\!b\\,c'), 'a!b,c');

// ── $F_{max}$ next to other underscores ──
(function () {
  var md = 'Prose with snake_case_words next to $F_{max}$ and $t_{c}$ here.';
  var p = M.protectMath(md);
  eq('F_max: two inline spans', p.spans.length, 2);
  eq('F_max: span 1 intact', p.spans[0].tex, 'F_{max}');
  eq('F_max: span 2 intact', p.spans[1].tex, 't_{c}');
  ok('F_max: no maths underscore left in the markdown text', p.text.indexOf('{max}') === -1 && p.text.indexOf('t_{') === -1);
  var html = M.renderMarkdown(md, LIBS);
  eq('F_max: maths comes back intact', texOut(html).join(' | '), 'I:F_{max} | I:t_{c}');
  ok('F_max: the prose underscores are markdown\'s business', /snake<em>case<\/em>words/.test(html));
})();

// ── A display block spanning lines, with \tfrac, \big(, \! and \, ──
(function () {
  var tex = '\\frac{F_{max}}{mg} = \\tfrac{\\pi}{2}\\big(\\frac{t_f}{t_c} + 1\\big) \\qquad a\\!b\\,c';
  var md = 'Before.\n\n$$\n' + tex + '\n$$\n\nAfter.';
  var p = M.protectMath(md);
  eq('display: one span', p.spans.length, 1);
  eq('display: marked as display', p.spans[0].display, true);
  eq('display: tex exact (trimmed)', p.spans[0].tex, tex);
  ok('display: no backslash left in the text', p.text.indexOf('\\') === -1);
  var html = M.renderMarkdown(md, LIBS);
  eq('display: comes back exact', texOut(html)[0], 'D:' + tex);
  ok('display: alone in its paragraph -> a block div, not inside <p>', /<div class="crs-math-block"><span class="crs-math crs-math--display" data-display="1">/.test(html) && !/<p><span class="crs-math crs-math--display"/.test(html));
  var multi = M.protectMath('$$a = b\n+ c\n\n$$');
  eq('display: may span lines, even a blank one', multi.spans[0].tex, 'a = b\n+ c');
  var inline = M.renderMarkdown('Text $$x_1$$ inline.', LIBS);
  ok('display inside a sentence stays a span in its paragraph', /<p>Text <span class="crs-math crs-math--display" data-display="1">x_1<\/span> inline\.<\/p>/.test(inline));
})();

// ── A pipe table whose cells contain inline maths ──
(function () {
  var md = '| Name | Formula |\n| --- | --- |\n| row_one | $x_{1} = |a|$ |\n| row_two | $\\sqrt{2}\\,\\text{N·m}$ |';
  var p = M.protectMath(md);
  eq('table: two spans', p.spans.length, 2);
  eq('table: pipes inside maths stay in the maths', p.spans[0].tex, 'x_{1} = |a|');
  eq('table: the markdown text keeps one cell per column', p.text.split('\n')[2].split('|').length, 4);
  var html = M.renderMarkdown(md, LIBS);
  eq('table: maths comes back in its cells', texOut(html).join(' | '), 'I:x_{1} = |a| | I:\\sqrt{2}\\,\\text{N·m}');
  ok('table: cell holds the span', /<td><span class="crs-math" data-display="0">x_\{1\} = \|a\|<\/span><\/td>/.test(html));
})();

// ── ·, ² and × in plain text ──
(function () {
  var md = '2·3 = 6, 5² is 25, 4 × 2 = 8 and N·s.';
  var p = M.protectMath(md);
  eq('unicode prose: no spans', p.spans.length, 0);
  eq('unicode prose: text untouched', p.text, md);
  eq('unicode prose: rendered untouched', M.renderMarkdown(md, LIBS), '<p>' + md + '</p>');
  eq('unicode inside maths kept', M.protectMath('$\\text{N·m}$ and $5^2 \\times 2$').spans.map(function (s) { return s.tex; }).join(' / '), '\\text{N·m} / 5^2 \\times 2');
})();

// ── An escaped \$ ──
(function () {
  var md = 'It costs \\$5, and \\$10 more, beside $x$.';
  var p = M.protectMath(md);
  eq('escaped $: only the real maths is a span', p.spans.length, 1);
  eq('escaped $: span is x', p.spans[0].tex, 'x');
  ok('escaped $: no $ or backslash reaches markdown', p.text.indexOf('$') === -1 && p.text.indexOf('\\') === -1);
  eq('escaped $: rendered as a literal dollar', M.renderMarkdown(md, LIBS).replace(/<span[^>]*>x<\/span>/, 'X'), '<p>It costs $5, and $10 more, beside X.</p>');
  eq('escaped $ inside maths stays TeX', M.protectMath('$\\$5$').spans[0].tex, '\\$5');
})();

// ── Prose dollars, code, edge cases ──
eq('currency "$5 and $10" is prose', M.protectMath('pay $5 and $10 today').spans.length, 0);
eq('"$ x$" (space after the opener) is prose', M.protectMath('a $ x$ b').spans.length, 0);
eq('"$x $" (space before the closer) is prose', M.protectMath('a $x $ b').spans.length, 0);
eq('an unclosed $ is prose', M.protectMath('just one $ sign').text, 'just one $ sign');
eq('an unclosed $$ is prose', M.protectMath('$$ never closed').text, '$$ never closed');
eq('inline maths stops at a blank line', M.protectMath('$a\n\nb$').spans.length, 0);
eq('inline maths may wrap one line', M.protectMath('$a +\nb$').spans[0].tex, 'a +\nb');
eq('a code span keeps its dollars', M.protectMath('use `$x_1$` here').spans.length, 0);
eq('a fenced block keeps its dollars', M.protectMath('```\n$x_1$\n```\n\n$y$').spans.map(function (s) { return s.tex; }).join(','), 'y');
eq('CRLF line ends normalised', M.protectMath('$$a\r\nb$$').spans[0].tex, 'a\nb');
eq('two inline spans side by side', M.protectMath('$a$$b$').spans.map(function (s) { return s.tex; }).join(','), 'a,b');
eq('null input is empty', M.protectMath(null).text, '');

// ── restoreMath escapes the TeX it puts back ──
(function () {
  var html = M.renderMarkdown('Bad $<img src=x onerror=alert(1)>$ maths', LIBS);
  ok('TeX is escaped into a text node', html.indexOf('<img') === -1 && html.indexOf('&lt;img src=x onerror=alert(1)&gt;') !== -1);
  eq('an unknown placeholder is dropped', M.restoreMath('<p>\uE000' + 9 + '\uE001</p>', []), '<p></p>');
  eq('restoreMath with no spans leaves html alone', M.restoreMath('<p>hi</p>'), '<p>hi</p>');
})();

// ── renderMarkdown passes options and sanitizes ──
(function () {
  var seen = null;
  var html = M.renderMarkdown('**a** $b$', { marked: { parse: function () { return 'x'; }, parseInline: function (t) { return 'inline:' + t; } },
    DOMPurify: { sanitize: function (h, cfg) { seen = cfg; return h.replace(/<script.*?<\/script>/g, ''); } } }, { inline: true });
  ok('inline option uses parseInline', /^inline:\*\*a\*\* <span class="crs-math"/.test(html));
  ok('sanitize gets the shared config', seen === M.SANITIZE);
  ok('the sanitize config forbids style and form controls', M.SANITIZE.FORBID_TAGS.indexOf('style') !== -1 && M.SANITIZE.FORBID_TAGS.indexOf('input') !== -1 && M.SANITIZE.FORBID_ATTR.indexOf('style') !== -1);
  var dirty = M.renderMarkdown('x', { marked: { parse: function () { return '<p>a</p><script>bad()</script>'; } }, DOMPurify: { sanitize: function (h) { return h.replace(/<script.*?<\/script>/g, ''); } } });
  eq('sanitized before maths is restored', dirty, '<p>a</p>');
})();

// ── DOIs ──
eq('doi -> doi.org link', M.doiUrl('10.1016/S0966-6362(97)00038-6'), 'https://doi.org/10.1016/S0966-6362(97)00038-6');
eq('doi already a link', M.doiUrl('https://doi.org/10.1/x'), 'https://doi.org/10.1/x');
eq('doi: prefix dropped', M.doiUrl('doi: 10.1/x'), 'https://doi.org/10.1/x');
eq('no doi -> empty', M.doiUrl(null), '');

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
