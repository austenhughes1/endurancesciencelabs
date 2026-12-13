// ════════════════════════════════════════════════════════════════
// courses/lib/course-math.js
//
// Markdown + LaTeX for lessons and questions, with no build step
// (docs/courses.md). Maths is protected before markdown runs, or markdown
// eats underscores and backslashes inside formulas:
//
//   1. protectMath(md): pull $$...$$ and $...$ spans (and escaped \$) out to
//      placeholders made of private-use characters, which no markdown rule
//      touches and no author types.
//   2. markdown (marked), then sanitize (DOMPurify): done by renderMarkdown
//      with the libraries passed in.
//   3. restoreMath(html, spans): put each span back as an empty-of-markup
//      <span class="crs-math"> holding only its escaped TeX source.
//   4. typeset(root, katex) in the page turns those spans into KaTeX output.
//
// Pure apart from typeset (which takes a DOM root). Browser: window.CourseMath.
// Node: require('./course-math.js'). Tested by courses/course-math.test.js.
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var OPEN = '', CLOSE = '', DOLLAR = '';
var TOKEN_RE = /(\d+)/g;
var PARA_TOKEN_RE = /<p>\s*(\d+)\s*<\/p>/g;

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function isSpace(c) { return c === ' ' || c === '\t' || c === '\n' || c === '\r'; }

// Index of the closing $ for an inline span opened at `start` (the $), or -1.
// A closing $ is not escaped, not preceded by whitespace and not followed by a
// digit (so "$5 and $10" stays prose); a blank line ends the search.
function findInlineClose(s, start) {
  for (var j = start + 1; j < s.length; j++) {
    var c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '\n' && s[j + 1] === '\n') return -1;
    if (c === '$') {
      if (isSpace(s[j - 1])) return -1;
      if (/[0-9]/.test(s[j + 1] || '')) return -1;
      return j;
    }
  }
  return -1;
}

// Index of the closing $$ for a display span opened at `start`, or -1.
function findDisplayClose(s, start) {
  for (var j = start + 2; j < s.length - 1; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '$' && s[j + 1] === '$') return j;
  }
  return -1;
}

// md -> { text, spans: [{ tex, display }] }. Code spans and fenced code are
// left alone, so a $ inside them stays literal.
function protectMath(md) {
  var s = String(md == null ? '' : md).replace(/\r\n?/g, '\n');
  var spans = [], out = '', i = 0, n = s.length, lineStart = true;
  while (i < n) {
    var c = s[i];
    // Fenced code block: copy through to the closing fence.
    if (lineStart && s.slice(i, i + 3) === '```') {
      var fenceEnd = s.indexOf('\n```', i + 3);
      var stop = fenceEnd === -1 ? n : s.indexOf('\n', fenceEnd + 4);
      if (stop === -1) stop = n;
      out += s.slice(i, stop); i = stop; lineStart = false; continue;
    }
    if (c === '`') {
      var run = /^`+/.exec(s.slice(i))[0];
      var close = s.indexOf(run, i + run.length);
      if (close !== -1) { out += s.slice(i, close + run.length); i = close + run.length; lineStart = false; continue; }
      out += run; i += run.length; lineStart = false; continue;
    }
    if (c === '\\') {
      if (s[i + 1] === '$') { out += DOLLAR; i += 2; lineStart = false; continue; }
      out += s.slice(i, i + 2); i += 2; lineStart = false; continue;
    }
    if (c === '$' && s[i + 1] === '$') {
      var dEnd = findDisplayClose(s, i);
      if (dEnd !== -1) {
        spans.push({ tex: s.slice(i + 2, dEnd).trim(), display: true });
        out += OPEN + (spans.length - 1) + CLOSE; i = dEnd + 2; lineStart = false; continue;
      }
      out += '$$'; i += 2; lineStart = false; continue;
    }
    if (c === '$' && i + 1 < n && !isSpace(s[i + 1])) {
      var iEnd = findInlineClose(s, i);
      if (iEnd !== -1) {
        spans.push({ tex: s.slice(i + 1, iEnd), display: false });
        out += OPEN + (spans.length - 1) + CLOSE; i = iEnd + 1; lineStart = false; continue;
      }
    }
    out += c; lineStart = (c === '\n'); i++;
  }
  return { text: out, spans: spans };
}

function mathSpan(span) {
  return '<span class="crs-math' + (span.display ? ' crs-math--display' : '') + '" data-display="' +
    (span.display ? '1' : '0') + '">' + escapeHtml(span.tex) + '</span>';
}

// Put the spans back into sanitized HTML. A display span alone in a paragraph
// replaces the paragraph (a <div>, so the block is valid HTML).
function restoreMath(html, spans) {
  spans = spans || [];
  var out = String(html).replace(PARA_TOKEN_RE, function (m, k) {
    var sp = spans[Number(k)];
    if (!sp || !sp.display) return m;
    return '<div class="crs-math-block">' + mathSpan(sp) + '</div>';
  });
  out = out.replace(TOKEN_RE, function (m, k) {
    var sp = spans[Number(k)];
    return sp ? mathSpan(sp) : '';
  });
  return out.replace(//g, '$');
}

var SANITIZE = { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select'], FORBID_ATTR: ['style'] };

// Markdown -> safe HTML with math placeholders filled. libs: { marked, DOMPurify }.
// options.inline: render a short string without wrapping it in <p>.
function renderMarkdown(md, libs, options) {
  options = options || {};
  var p = protectMath(md);
  var html = options.inline ? libs.marked.parseInline(p.text, { gfm: true }) : libs.marked.parse(p.text, { gfm: true, breaks: false });
  html = libs.DOMPurify ? libs.DOMPurify.sanitize(html, SANITIZE) : html;
  return restoreMath(html, p.spans);
}

// Browser: KaTeX over every .crs-math in root, and external links in a new tab.
function typeset(rootEl, katex) {
  var nodes = rootEl.querySelectorAll('.crs-math');
  for (var i = 0; i < nodes.length; i++) {
    var el = nodes[i];
    if (el.getAttribute('data-typeset') === '1') continue;
    var tex = el.textContent;
    try {
      katex.render(tex, el, { displayMode: el.getAttribute('data-display') === '1', throwOnError: false, trust: false, output: 'htmlAndMathml' });
      el.setAttribute('data-typeset', '1');
    } catch (e) {
      el.textContent = tex;
      el.classList.add('crs-math--error');
    }
  }
  var links = rootEl.querySelectorAll('a[href]');
  for (var k = 0; k < links.length; k++) {
    var href = links[k].getAttribute('href') || '';
    if (href.charAt(0) === '#') continue;
    links[k].setAttribute('target', '_blank');
    links[k].setAttribute('rel', 'noopener noreferrer');
  }
}

function doiUrl(doi) {
  var d = String(doi || '').trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '');
  return d ? 'https://doi.org/' + d : '';
}

var api = { protectMath: protectMath, restoreMath: restoreMath, renderMarkdown: renderMarkdown, typeset: typeset, doiUrl: doiUrl, escapeHtml: escapeHtml, SANITIZE: SANITIZE };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseMath = api;
})(this);
