// ════════════════════════════════════════════════════════════════
// shared/inline-scripts.test.js
//
// Every inline <script> (one without src) in the pages below must compile.
// The other suites cut single functions out of esformlab/index.html and run
// only those, so a syntax error anywhere else in its big inline script would
// pass them all, and the browser would then drop that whole script: no
// upload, no scan. The same holds for reference-data and the admin pages.
// Run with plain node:
//
//   node shared/inline-scripts.test.js
//
// Syntax only: each block is compiled with vm.Script and never run.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');
var ROOT = path.join(__dirname, '..');
var PAGES = [
  'esformlab/index.html',
  'reference-data/index.html',
  'admin/overlay/index.html',
  'admin/codes/index.html',
];

var checks = 0, failures = 0;
function ok(name, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + name + (extra !== undefined ? ': ' + extra : '')); }
}

// The inline classic scripts of an HTML page, cut the way the browser cuts
// them (the first </script> ends a block), with the page line each starts on.
function inlineScripts(html) {
  var out = [], re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, m;
  while ((m = re.exec(html))) {
    var attrs = m[1], code = m[2];
    if (/\bsrc\s*=/i.test(attrs) || !code.trim()) continue;
    var type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs) || [])[1] || '';
    if (type && !/^(text|application)\/(javascript|ecmascript)$/i.test(type)) continue;
    var before = html.slice(0, m.index + m[0].indexOf('>') + 1);
    out.push({ code: code, line: before.split('\n').length });
  }
  return out;
}

// the cutter itself, on a made-up page
var sample = inlineScripts('<p>x</p>\n<script src="a.js"></script>\n<script>\nvar a = 1;\n</script>\n' +
  '<script type="application/ld+json">{"x":1}</script>\n<script type="module">import x from "./x.js";</script>\n<script type="text/javascript">var b = 2;</script>');
ok('cutter: skips src, JSON and module scripts', sample.length === 2, sample.length);
ok('cutter: block line numbers are page lines', sample[0] && sample[0].line === 3, sample[0] && sample[0].line);
var caught = null;
try { new vm.Script('function f(){ var broken = ; }', { filename: 'made-up.html' }); } catch (e) { caught = e; }
ok('compile: a syntax error is caught', caught instanceof SyntaxError);
var ran = false;
global.__inlineScriptsRan = function () { ran = true; };
new vm.Script('__inlineScriptsRan();', { filename: 'made-up.html' });
ok('compile: a block is never run', ran === false);
delete global.__inlineScriptsRan;

PAGES.forEach(function (page) {
  var html = fs.readFileSync(path.join(ROOT, page), 'utf8');
  var blocks = inlineScripts(html);
  ok(page + ': has inline scripts', blocks.length > 0, blocks.length);
  blocks.forEach(function (b) {
    var err = null;
    try { new vm.Script(b.code, { filename: page, lineOffset: b.line - 1 }); } catch (e) { err = e; }
    ok(page + ': the inline script at line ' + b.line + ' compiles', !err,
      err && (String(err.stack || err).split('\n').slice(0, 3).join(' | ')));
  });
});

console.log('inline-scripts: ' + (checks - failures) + ' of ' + checks + ' checks passed');
if (failures) process.exit(1);
