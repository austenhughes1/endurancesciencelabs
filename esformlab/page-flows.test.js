// ════════════════════════════════════════════════════════════════
// esformlab/page-flows.test.js
//
// Checks of the esFormLab page's own flow helpers (the inline script in
// esformlab/index.html), run in node on top of the real gait-data.js and
// gait-engine.js. Run with plain node:
//
//   node esformlab/page-flows.test.js
//
// Each helper is taken out of index.html by name (a top-level `function name(`
// up to its closing brace in column 0, or a one-line `var name = ...`) and run
// in one node vm with small stand-ins for the DOM. Every pose below is made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}

var SRC = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
// A top-level declaration of the page's inline script, by name.
function decl(name) {
  var m = new RegExp('\\n((?:async )?function ' + name + '\\s*\\()').exec(SRC);
  if (m) { var a = m.index + 1, b = SRC.indexOf('\n}', a); return SRC.slice(a, b + 2); }
  m = new RegExp('\\n(var ' + name + '\\s*=[^\\n]*)').exec(SRC);
  if (m) return m[1];
  throw new Error('index.html: no top-level declaration of ' + name);
}

// Minimal DOM: elements by id, created on first use.
var els = {};
function el(id) {
  if (!els[id]) els[id] = { id: id, textContent: '', innerHTML: '', style: {}, hidden: false, disabled: false, attrs: {},
    setAttribute: function (k, v) { this.attrs[k] = String(v); }, getAttribute: function (k) { return this.attrs[k]; },
    classList: { _s: {}, add: function (c) { this._s[c] = 1; }, remove: function (c) { delete this._s[c]; },
      toggle: function (c, on) { if (on === undefined) on = !this._s[c]; if (on) this._s[c] = 1; else delete this._s[c]; return on; },
      contains: function (c) { return !!this._s[c]; } } };
  return els[id];
}
var document = { getElementById: el, createElement: function () { return { getContext: function () { return {}; } }; },
  querySelector: function () { return null; }, querySelectorAll: function () { return []; } };
var ctx = { console: console, document: document, window: {}, phases: {}, lastIssues: null };
ctx.window = ctx;
vm.createContext(ctx);
['gait-data.js', 'gait-engine.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});
function run(code) { return vm.runInContext(code, ctx); }
function load(names) { names.forEach(function (n) { vm.runInContext(decl(n), ctx, { filename: 'index.html#' + n }); }); }

// ── 1. metric hints (EslScanV2.hintsFor) ──
function hintChecks() {
  load(['getVideoKeyForPhase', 'eflMetricHints']);
  eq('hints: no scan-v2 on the page', ctx.eflMetricHints('l_foot', 1.2), {});
  ctx.EslScanV2 = {};
  eq('hints: scan-v2 without hintsFor', ctx.eflMetricHints('l_foot', 1.2), {});
  var asked = [];
  ctx.EslScanV2 = { hintsFor: function (vk, t) { asked.push([vk, t]); return vk === 'side' ? { facing: -1, roll: null } : { facing: null, roll: 2.5 }; } };
  eq('hints: side phase gets the side clip at its time', ctx.eflMetricHints('r_toe', 0.75), { facing: -1, roll: null });
  eq('hints: front phase asks the front clip', ctx.eflMetricHints('mid_front_l', 2), { facing: null, roll: 2.5 });
  eq('hints: back phase asks the back clip', ctx.eflMetricHints('mid_back_r', 3), { facing: null, roll: 2.5 });
  eq('hints: clip and time passed through', asked, [['side', 0.75], ['front', 2], ['back', 3]]);
  ctx.EslScanV2 = { hintsFor: function () { return null; } };
  eq('hints: nothing known', ctx.eflMetricHints('mid', 1), {});
  ctx.EslScanV2 = { hintsFor: function () { throw new Error('boom'); } };
  eq('hints: a throwing hintsFor never breaks Analyze', ctx.eflMetricHints('mid', 1), {});
  delete ctx.EslScanV2;

  // Every metric and overlay call on the page passes them.
  var calls = SRC.match(/compute(?:FrontBack)?Metrics\([^)]*\)/g) || [];
  ok('hints: the page measures somewhere', calls.length >= 6, calls.length);
  eq('hints: every computeMetrics / computeFrontBackMetrics call passes eflMetricHints',
    calls.filter(function (c) { return c.indexOf('eflMetricHints(') === -1; }), []);
  var draws = SRC.match(/drawPose\([^;]*;/g) || [];
  ok('hints: the page draws poses', draws.length >= 5, draws.length);
  eq('hints: every drawPose call names the clip\'s view', draws.filter(function (c) { return !/\{\s*view\s*:/.test(c); }), []);
}

// ── 2. report refresh after a change (F02) and the saved flag (F12) ──
// body(name) with comments stripped, for "this function calls that" checks.
function body(name) { return decl(name).replace(/\/\/[^\n]*/g, ''); }
function refreshChecks() {
  load(['eflRefreshIssues', 'eflAnalysisChanged']);
  var detected = 0, rendered = [];
  ctx.detectIssues = function () { detected++; return { overstriding: { detected: true } }; };
  ctx.renderReport = function (iss) { rendered.push(iss); };
  run('lastIssues = null; isViewingSaved = false;');
  eq('refresh: before Complete there is no report to redo', [ctx.eflRefreshIssues(), detected, rendered.length], [false, 0, 0]);
  run('lastIssues = {overstriding: {detected: false}};');
  eq('refresh: after Complete the checks run again', ctx.eflRefreshIssues(), true);
  eq('refresh: lastIssues is the new result', run('lastIssues'), { overstriding: { detected: true } });
  eq('refresh: the report is drawn from it', rendered, [{ overstriding: { detected: true } }]);
  run('isViewingSaved = true;');
  eq('refresh: a saved session keeps its saved findings', [ctx.eflRefreshIssues(), detected], [false, 1]);
  run('isViewingSaved = false;');

  ctx.__eflSavedThisRun = 'doc123';
  el('save-status').textContent = 'Saved successfully!';
  ctx.eflAnalysisChanged();
  eq('saved flag: cleared', ctx.__eflSavedThisRun, false);
  eq('saved flag: "Saved successfully!" goes', el('save-status').textContent, '');

  // Where the page calls them.
  ['analyzeCard', 'eflReanalyzeOnce', 'swapLegs'].forEach(function (f) {
    ok('F02: ' + f + ' refreshes the report', body(f).indexOf('eflRefreshIssues()') !== -1);
  });
  ['analyzeCard', 'eflReanalyzeOnce', 'swapLegs', 'completeAnalysis', 'rescan', 'startAllVideos', 'labelCorrectFrame'].forEach(function (f) {
    ok('F12: ' + f + ' marks the analysis changed', body(f).indexOf('eflAnalysisChanged()') !== -1);
  });
  ok('F02: Swap L/R brings the Complete bar back', body('swapLegs').indexOf('checkAllAnalyzed()') !== -1);
  ok('F12: the scan start is outside autoScanAll (v1 and v2 scanners both get it)', body('autoScanAll').indexOf('eflAnalysisChanged') === -1);
  ok('F12: a sex change under a live analysis re-grades and unsaves', /setSex = function[\s\S]*?eflRefreshIssues\(\);\s*eflAnalysisChanged\(\);/.test(SRC));
}

hintChecks();
refreshChecks();

console.log('page-flows: ' + (checks - failures) + ' of ' + checks + ' checks passed');
if (failures) process.exit(1);
