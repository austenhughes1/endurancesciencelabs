// ════════════════════════════════════════════════════════════════
// shared/cdn-sri.test.js
//
// Every static CDN <script src> tag in a page is pinned with Subresource
// Integrity, as courses/index.html first did. Firebase keeps the signed-in
// session for the whole origin, so one page loading a changed file is
// enough: every .html page is checked, not only esFormLab's.
//   - every external <script src> tag in every .html page carries
//     integrity="sha384-..." and crossorigin="anonymous" (the browser
//     refuses a file whose bytes changed; the CDNs send
//     Access-Control-Allow-Origin: *, which crossorigin needs);
//   - its URL pins an exact version, so the hash stays valid;
//   - one URL has one hash on every page and in shared/site.js's
//     load-order comment, so a version bump that misses a page fails here;
//   - the only tags without a hash are the ones in EXEMPT, each with
//     its reason, and each still in use.
// A new page copied without the hashes fails. A new or upgraded library
// needs its hash:
//   curl -sSfL <url> | openssl dgst -sha384 -binary | openssl base64 -A
//
// What it does not check: code that a script loads at runtime. Known gaps,
// listed in RUNTIME_GAPS below (none is on an esFormLab page):
//   - loadFitLibs in shared/run-dynamics-data.js adds jszip with
//     createElement('script') and no s.integrity / s.crossOrigin (it could
//     take them, the way courses/paper-reader.js does);
//   - importFitParser there runs import() of fit-file-parser's +esm URL.
//     import() takes no integrity, and +esm pulls further files; it needs
//     self-hosting or a hashed static bundle.
// Run with plain node:
//
//   node shared/cdn-sri.test.js
//
// Reads the pages as text; nothing reaches the network. It cannot tell a
// wrong hash from a right one: load a page once after a change.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), path = require('path');
var ROOT = path.join(__dirname, '..');

// Scripts that load without a hash today, and why.
var EXEMPT = {
  'https://calendar.google.com/calendar/scheduling-button-script.js':
    'Google serves it unversioned and changes it; a hash would break the booking button',
  'https://cdn.plot.ly/plotly-2.35.2.min.js': 'esMetabolicLab; not hashed yet',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js': 'esMetabolicLab; not hashed yet',
};

// CDN code loaded at runtime with no hash (see the header). Listed so the
// gap stays written down: once one is fixed, drop it here.
var RUNTIME_GAPS = [
  { file: 'shared/run-dynamics-data.js', text: "s.src='https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'",
    why: 'loadFitLibs: createElement script, no integrity' },
  { file: 'shared/run-dynamics-data.js', text: "import('https://cdn.jsdelivr.net/npm/fit-file-parser@3.0.2/+esm')",
    why: 'importFitParser: import() cannot take integrity' },
];

// Folders that are not site pages: dot folders (.git, .history, .claude),
// installed packages, and the private course content.
var SKIP_DIRS = { node_modules: 1, 'courses-content': 1 };

var checks = 0, failures = 0;
function eq(name, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + name + ': got ' + g + ', want ' + w); }
}
function ok(name, cond) { checks++; if (!cond) { failures++; console.log('  FAIL ' + name); } }

function attr(tag, name) {
  var m = new RegExp('\\s' + name + '\\s*=\\s*(?:(["\'])([^"\']*)\\1|([^\\s"\'>]+))', 'i').exec(tag);
  return m ? (m[2] !== undefined ? m[2] : m[3]) : null;
}

// Every <script ...> opening tag whose src is not on this site.
function externalScripts(html) {
  var out = [], re = /<script\b[^>]*>/gi, m;
  while ((m = re.exec(html))) {
    var src = attr(m[0], 'src');
    if (src && /^(https?:)?\/\//i.test(src.trim())) out.push({ tag: m[0], src: src.trim() });
  }
  return out;
}

function htmlPages(dir, rel, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
    var r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (e.name.charAt(0) !== '.' && !SKIP_DIRS[e.name]) htmlPages(path.join(dir, e.name), r, out);
    } else if (/\.html$/i.test(e.name)) out.push(r);
  });
  return out;
}

function count(text, needle) { return text.split(needle).length - 1; }

// The parser itself, on made-up markup.
var sample = externalScripts('<script src="/shared/site.js"></script>\n' +
  '<script src="https://cdn.example.test/lib@1.2.3/a.js" integrity="sha384-AAAA" crossorigin="anonymous"></script>\n' +
  "<SCRIPT defer src='//cdn.example.test/b@2.0.0/b.js'></SCRIPT>\n" +
  '<script\n  src="https://cdn.example.test/c@3.0.0/c.js"\n  integrity="sha384-BBBB"></script>\n' +
  '<script src=https://cdn.example.test/d@4.0.0/d.js></script>\n' +
  "<script>var x = '<script src=\"x\">';</script>");
eq('finds external tags only: either quote, none, protocol-relative, split over lines',
  sample.map(function (s) { return s.src; }),
  ['https://cdn.example.test/lib@1.2.3/a.js', '//cdn.example.test/b@2.0.0/b.js',
   'https://cdn.example.test/c@3.0.0/c.js', 'https://cdn.example.test/d@4.0.0/d.js']);
eq('reads integrity', attr(sample[0].tag, 'integrity'), 'sha384-AAAA');
eq('reads integrity across lines', attr(sample[2].tag, 'integrity'), 'sha384-BBBB');
eq('a tag without it reads null', attr(sample[1].tag, 'integrity'), null);

var pages = htmlPages(ROOT, '', []).sort();
var hashOf = {}, where = {}, used = {}, onPage = {};

function checkTag(name, t, seenAt) {
  if (EXEMPT[t.src]) { used[t.src] = true; ok(name + ': exempt tag has no integrity to keep in step', attr(t.tag, 'integrity') === null); return; }
  var integrity = attr(t.tag, 'integrity');
  ok(name + ': has integrity', integrity !== null);
  ok(name + ': integrity is one sha384 hash', /^sha384-[A-Za-z0-9+/]{64}$/.test(integrity || ''));
  eq(name + ': crossorigin', attr(t.tag, 'crossorigin'), 'anonymous');
  ok(name + ': https', /^https:\/\//.test(t.src));
  ok(name + ': exact version in the URL', /(@|\/)\d+\.\d+\.\d+\//.test(t.src) && !/@(latest|next)\b/.test(t.src));
  if (hashOf[t.src] === undefined) { hashOf[t.src] = integrity; where[t.src] = seenAt; }
  else eq(name + ': same hash as on ' + where[t.src], integrity, hashOf[t.src]);
  if (seenAt !== 'shared/site.js') onPage[t.src] = true;
}

pages.forEach(function (page) {
  var html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  var tags = externalScripts(html);
  // The libraries that see the session or the video: every mention is a tag the parser found.
  ['gstatic.com/firebasejs/', '/tf.min.js', '/pose-detection.min.js'].forEach(function (needle) {
    var n = count(html, needle);
    if (n) eq(page + ': every ' + needle + ' is a script tag found',
      tags.filter(function (t) { return t.src.indexOf(needle) >= 0; }).length, n);
  });
  tags.forEach(function (t) { checkTag(page + ' ' + t.src, t, page); });
});

// The load-order comment new pages are copied from.
var siteJs = fs.readFileSync(path.join(ROOT, 'shared/site.js'), 'utf8');
var header = siteJs.slice(0, siteJs.indexOf('\n// Then call:')).replace(/\n\/\/\s*/g, ' ');
var headerTags = externalScripts(header);
eq('shared/site.js comment: shows the four Firebase scripts', headerTags.length, 4);
headerTags.forEach(function (t) { checkTag('shared/site.js comment ' + t.src, t, 'shared/site.js'); });

Object.keys(EXEMPT).forEach(function (u) { ok('EXEMPT still used: ' + u, used[u] === true); });

// So a broken page walk or parser can't pass by finding nothing. Floors,
// not today's counts: a page or tag removed later still passes.
ok('pages scanned (' + pages.length + ')', pages.length >= 20);
ok('esformlab/index.html is scanned', pages.indexOf('esformlab/index.html') >= 0);
['gstatic.com/firebasejs/', '/tf.min.js', '/pose-detection.min.js'].forEach(function (needle) {
  var n = Object.keys(onPage).filter(function (u) { return u.indexOf(needle) >= 0; }).length;
  ok('at least one hashed ' + needle + ' tag in a page', n >= 1);
});

RUNTIME_GAPS.forEach(function (g) {
  var src = fs.readFileSync(path.join(ROOT, g.file), 'utf8');
  ok('known runtime gap still there (' + g.file + ', ' + g.why + ')', src.indexOf(g.text) >= 0);
});

console.log('cdn-sri: ' + (checks - failures) + '/' + checks + ' checks passed');
if (failures) process.exit(1);
