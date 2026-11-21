// ════════════════════════════════════════════════════════════════
// esformlab/detect-issues.test.js
//
// Checks of detectIssues() in gait-engine.js (every rule: overstriding and
// its baseline, hip drop, arms crossing, torso, arm angle and knee valgus;
// which frames count; the measured flag), the optional-front-clip phase
// helpers in gait-data.js, and the on-screen report in report-render.js,
// with and without a front clip. The maths that produces the metrics is
// checked in gait-metrics.test.js. Run with plain node:
//
//   node esformlab/detect-issues.test.js
//
// The three files are classic browser scripts sharing globals, so they run
// in one node vm with a fake document. Every measurement here is made up.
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
function has(label, text, part) { ok(label, String(text).indexOf(part) >= 0, { missing: part, in: String(text).slice(0, 300) }); }
function lacks(label, text, part) {
  var hit = part instanceof RegExp ? part.test(text) : String(text).indexOf(part) >= 0;
  ok(label, !hit, { found: String(part) });
}

// ── the page: a fake document and the globals the scripts read at call time ──
var els = {};
function fakeEl(id) {
  return {
    id: id, innerHTML: '', textContent: '', hidden: false, className: '', attrs: {},
    setAttribute: function (k, v) { this.attrs[k] = String(v); },
    querySelector: function () { return fakeEl(id + '-child'); }
  };
}
var document = {
  getElementById: function (id) { return els[id] || (els[id] = fakeEl(id)); },
  createElement: function (tag) { return fakeEl(tag); }
};
var ctx = { console: console, document: document, phases: {}, isViewingSaved: false, lastIssues: null };
vm.createContext(ctx);
['gait-data.js', 'gait-engine.js', 'report-render.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});
function run(code) { return vm.runInContext(code, ctx); }
function noFront(v) { run('eflNoFront = ' + (v ? 'true' : 'false') + ';'); }
function sex(s) { run('selectedSex = ' + JSON.stringify(s) + ';'); }
function html(id) { return els[id] ? els[id].innerHTML : ''; }
function fresh() { els = {}; }

var DEFS_BEFORE = JSON.stringify(run('PHASE_DEFS'));
var GROUPS_BEFORE = JSON.stringify(run('PHASE_GROUPS'));
var ALL_KEYS = ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid', 'mid_front_l', 'mid_front_r', 'mid_back_l', 'mid_back_r'];
var NO_FRONT_KEYS = ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid', 'mid_back_l', 'mid_back_r'];

// ── made-up phases ──
function fb(o) {
  return Object.assign({ hipDropDeg: null, lKneeValgusDeg: null, rKneeValgusDeg: null, lWristCross: null, rWristCross: null,
    stanceSide: null, avgConfidence: 0.8 }, o);
}
function sidePhase(m) { return { metrics: Object.assign({ trunk: 12.5 }, m), sideView: true }; }
// Side phases that grade clear against the default ranges (z = 0 everywhere).
function cleanSide() {
  return { l_foot: sidePhase({ leadFoot: 0.05 }), r_foot: sidePhase({ leadFoot: 0.05 }),
    l_toe: sidePhase({ nearElbow: 80 }), r_toe: sidePhase({ nearElbow: 80 }), mid: sidePhase({}) };
}
function back(l, r) {
  var p = {};
  if (l) p.mid_back_l = { frontBackMetrics: fb(Object.assign({ stanceSide: 'left' }, l)) };
  if (r) p.mid_back_r = { frontBackMetrics: fb(Object.assign({ stanceSide: 'right' }, r)) };
  return p;
}
function front(l, r) {
  var p = {};
  if (l) p.mid_front_l = { frontBackMetrics: fb(Object.assign({ stanceSide: 'left' }, l)) };
  if (r) p.mid_front_r = { frontBackMetrics: fb(Object.assign({ stanceSide: 'right' }, r)) };
  return p;
}
function setPhases() { ctx.phases = Object.assign.apply(null, [{}].concat([].slice.call(arguments))); }
function issues() { return ctx.detectIssues(); }

// ── 1. phase helpers ──
function helperChecks() {
  noFront(false);
  eq('helpers, front clip: all 9 phases', run('eflActivePhaseDefs().map(function(d){return d.key;})'), ALL_KEYS);
  ok('helpers, front clip: the phase list is PHASE_DEFS itself', run('eflActivePhaseDefs() === PHASE_DEFS'));
  eq('helpers, front clip: numbers', ALL_KEYS.map(ctx.eflPhaseNum), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  eq('helpers, front clip: L back is 8', ctx.eflPhaseNum('mid_back_l'), 8);
  ok('helpers, front clip: the groups are PHASE_GROUPS itself', run('eflActivePhaseGroups() === PHASE_GROUPS'));
  var backL = run('PHASE_DEFS.find(function(d){return d.key==="mid_back_l";})');
  var c = ctx.eflPhaseCopy(backL);
  eq('helpers, front clip: L back card copy unchanged', c.detectsIssue, 'Hip drop (L), confirms the front view');
  ok('helpers, front clip: L back guide unchanged', c.guide === backL.guide);

  noFront(true);
  eq('helpers, no front clip: 7 phases', run('eflActivePhaseDefs().map(function(d){return d.key;})'), NO_FRONT_KEYS);
  ok('helpers, no front clip: no front-view phase', run('eflActivePhaseDefs().every(function(d){return d.videoKey !== "front";})'));
  eq('helpers, no front clip: side phases keep 1-5', ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'].map(ctx.eflPhaseNum), [1, 2, 3, 4, 5]);
  eq('helpers, no front clip: L back is 6', ctx.eflPhaseNum('mid_back_l'), 6);
  eq('helpers, no front clip: R back is 7', ctx.eflPhaseNum('mid_back_r'), 7);
  eq('helpers, no front clip: L front has no number', ctx.eflPhaseNum('mid_front_l'), 0);
  eq('helpers, no front clip: R front has no number', ctx.eflPhaseNum('mid_front_r'), 0);
  var groups = run('eflActivePhaseGroups()');
  eq('helpers, no front clip: group labels', groups.map(function (g) { return g.label; }), ['Stride & propulsion', 'Posture & trunk', 'Hip & lateral mechanics']);
  eq('helpers, no front clip: hip group is the back phases', groups[2].keys, ['mid_back_l', 'mid_back_r']);
  ok('helpers, no front clip: no front key in any group', groups.every(function (g) { return g.keys.every(function (k) { return !/^mid_front_/.test(k); }); }));
  ok('helpers, no front clip: no empty group', groups.every(function (g) { return g.keys.length > 0; }));
  run('PHASE_GROUPS.push({label: "Front only", keys: ["mid_front_l", "mid_front_r"]});');
  eq('helpers, no front clip: a group of only front phases is dropped', run('eflActivePhaseGroups().length'), 3);
  run('PHASE_GROUPS.pop();');
  c = ctx.eflPhaseCopy(backL);
  eq('helpers, no front clip: L back card names what it measures', c.detectsIssue, 'Hip drop (L), knee valgus (L)');
  has('helpers, no front clip: L back guide says it measures knee valgus', c.guide.desc, 'Measures left-stance hip drop and knee valgus');
  lacks('helpers, no front clip: L back guide does not mention the front view', c.guide.desc, 'front view');
  eq('helpers, no front clip: L back guide title and checks kept', [c.guide.title, c.guide.checks], [backL.guide.title, backL.guide.checks]);
  var backR = run('PHASE_DEFS.find(function(d){return d.key==="mid_back_r";})');
  eq('helpers, no front clip: R back card names what it measures', ctx.eflPhaseCopy(backR).detectsIssue, 'Hip drop (R), knee valgus (R)');
  var lFoot = run('PHASE_DEFS[0]');
  c = ctx.eflPhaseCopy(lFoot);
  ok('helpers, no front clip: a side phase keeps its copy', c.detectsIssue === lFoot.detectsIssue && c.guide === lFoot.guide);

  eq('helpers: PHASE_DEFS unchanged', JSON.stringify(run('PHASE_DEFS')), DEFS_BEFORE);
  eq('helpers: PHASE_GROUPS unchanged', JSON.stringify(run('PHASE_GROUPS')), GROUPS_BEFORE);
  noFront(false);
}

// ── 2. knee valgus: per leg, front reading when it exists, else back ──
function kneeValgusChecks() {
  sex('male');
  noFront(false);
  setPhases(front({ lKneeValgusDeg: 12 }), back({ lKneeValgusDeg: 2 }, null));
  var kv = issues().kneeValgus;
  eq('valgus, front 12 + back 2: graded from the front', [kv.detected, kv.severity, kv.sideSev], [true, 'notable', { L: 'notable', R: null }]);
  eq('valgus, front 12 + back 2: details name the front view', kv.details, 'L-stance: 12.0° notable (front view) · R-stance: no data');

  setPhases(front({ lKneeValgusDeg: null, hipDropDeg: 3 }), back({ lKneeValgusDeg: 12 }, null));
  kv = issues().kneeValgus;
  eq('valgus, front none + back 12: graded from the back', [kv.detected, kv.severity, kv.sideSev], [true, 'notable', { L: 'notable', R: null }]);
  eq('valgus, front none + back 12: details name the back view', kv.details, 'L-stance: 12.0° notable (back view) · R-stance: no data');

  setPhases(front({ lKneeValgusDeg: NaN }), back({ lKneeValgusDeg: 8 }, null));
  kv = issues().kneeValgus;
  eq('valgus, front NaN + back 8: graded from the back', [kv.severity, kv.sideSev], ['mild', { L: 'mild', R: null }]);
  has('valgus, front NaN + back 8: back view', kv.details, '8.0° mild (back view)');

  setPhases(front({ lKneeValgusDeg: 0 }), back({ lKneeValgusDeg: 12 }, null));
  eq('valgus, front 0 + back 12: a front 0 is a reading, so clear', issues().kneeValgus.detected, false);

  setPhases(front({ lKneeValgusDeg: 12 }, { rKneeValgusDeg: null }), back(null, { rKneeValgusDeg: 8 }));
  kv = issues().kneeValgus;
  eq('valgus, L front + R back: each leg its own view', kv.sideSev, { L: 'notable', R: 'mild' });
  eq('valgus, L front + R back: details', kv.details,
    'L-stance: 12.0° notable (front view) · R-stance: 8.0° mild (back view) · asymmetry 4.0°');

  setPhases(front({ lKneeValgusDeg: 3 }, { rKneeValgusDeg: 2 }), back({ lKneeValgusDeg: 12 }, { rKneeValgusDeg: 12 }));
  eq('valgus, both fronts clear: back readings ignored', issues().kneeValgus.detected, false);

  noFront(true);
  setPhases(cleanSide(), back({ lKneeValgusDeg: 8 }, { rKneeValgusDeg: 7 }));
  kv = issues().kneeValgus;
  eq('valgus, no front clip: graded from the back', [kv.detected, kv.severity, kv.sideSev], [true, 'mild', { L: 'mild', R: 'mild' }]);
  eq('valgus, no front clip: details', kv.details, 'L-stance: 8.0° mild (back view) · R-stance: 7.0° mild (back view)');
  lacks('valgus, no front clip: never says front view', kv.details, 'front view');

  setPhases(cleanSide(), back({ lKneeValgusDeg: 10.5 }, null));
  eq('valgus, no front clip, male 10.5: notable', issues().kneeValgus.severity, 'notable');
  sex('female');
  eq('valgus, no front clip, female 10.5: mild', issues().kneeValgus.severity, 'mild');
  sex('male');

  setPhases(cleanSide(), back({ lKneeValgusDeg: 3 }, { rKneeValgusDeg: 2 }));
  kv = issues().kneeValgus;
  eq('valgus, no front clip, low back readings: clear', [kv.detected, kv.details], [false, 'No significant knee valgus detected']);

  setPhases(cleanSide(), back({ lKneeValgusDeg: 4 }, { rKneeValgusDeg: 8 }));
  eq('valgus, no front clip: asymmetry upgrades the higher leg', issues().kneeValgus.sideSev, { L: null, R: 'notable' });
  noFront(false);
}

// ── 3. arms crossing: gone with no front clip, "not measured" when the front failed ──
function armsCrossingChecks() {
  sex('male');
  noFront(true);
  setPhases(cleanSide(), back({ hipDropDeg: 4, lKneeValgusDeg: 3 }, { hipDropDeg: 5, rKneeValgusDeg: 2 }));
  var iss = issues();
  eq('arms, no front clip: no armsCrossing key', 'armsCrossing' in iss, false);
  eq('arms, no front clip: the five other checks', Object.keys(iss).sort(), ['armAngle', 'hipDrop', 'kneeValgus', 'overstriding', 'torsoPosition']);
  setPhases(cleanSide(), front({ rWristCross: 0.2 }), back({ hipDropDeg: 4 }, null));
  eq('arms, no front clip: left out even if front frames were set', 'armsCrossing' in issues(), false);

  noFront(false);
  setPhases(cleanSide(), back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  iss = issues();
  ok('arms, front clip not decoded: armsCrossing present', 'armsCrossing' in iss);
  eq('arms, front clip not decoded: not detected', [iss.armsCrossing.detected, iss.armsCrossing.severity], [false, null]);

  setPhases(cleanSide(), front({ lWristCross: 0, rWristCross: 0.2 }, { lWristCross: 0.1, rWristCross: 0.05 }), back({}, {}));
  var ac = issues().armsCrossing;
  eq('arms, three clips, crossing 0.2: notable', [ac.detected, ac.severity, ac.sideSev, ac.sideTagLabel], [true, 'notable', { L: 'mild', R: 'notable' }, 'arm']);
  eq('arms, three clips: details', ac.details, 'L arm: 10.0% mild · R arm: 20.0% notable');

  setPhases(cleanSide(), front({ lWristCross: 0.02 }, { rWristCross: 0.01 }));
  eq('arms, three clips, small crossing: clear', issues().armsCrossing.detected, false);
}

// ── 4. hip drop from the back view alone ──
function hipDropChecks() {
  sex('male');
  noFront(true);
  setPhases(cleanSide(), back({ hipDropDeg: 13 }, { hipDropDeg: 5 }));
  var hd = issues().hipDrop;
  eq('hip drop, no front clip: graded from the back', [hd.detected, hd.severity, hd.sideSev], [true, 'notable', { L: 'notable', R: null }]);
  eq('hip drop, no front clip: details', hd.details, 'L-stance: 13.0° notable · R-stance: 5.0° clear · asymmetry 8.0°');

  setPhases(cleanSide(), back({ hipDropDeg: 10, avgConfidence: 0.1 }, { hipDropDeg: 9.5, avgConfidence: 0.1 }));
  eq('hip drop, no front clip, low back confidence: still the back value', issues().hipDrop.sideSev, { L: 'mild', R: 'mild' });

  setPhases(cleanSide(), back({ hipDropDeg: 12.5 }, null));
  eq('hip drop, no front clip, male 12.5: notable', issues().hipDrop.severity, 'notable');
  sex('female');
  eq('hip drop, no front clip, female 12.5: mild', issues().hipDrop.severity, 'mild');
  sex('male');

  setPhases(cleanSide(), back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  eq('hip drop, no front clip, low values: clear', issues().hipDrop.detected, false);

  noFront(false);
  setPhases(front({ hipDropDeg: 7 }), back({ hipDropDeg: 13 }, null));
  hd = issues().hipDrop;
  eq('hip drop, three clips: front and back blended 2:1', [hd.severity, hd.details], ['mild', 'L-stance: 9.0° mild · R-stance: no data']);
  setPhases(front({ hipDropDeg: 7 }), back({ hipDropDeg: 13, avgConfidence: 0.3 }, null));
  eq('hip drop, three clips, low back confidence: front alone', issues().hipDrop.detected, false);
}

// ── 5. overstriding: the baseline it is graded against ──
function ranges(o) {
  run('liveRanges.male = null; liveRanges.female = null; liveRanges.combined = null;');
  Object.keys(o || {}).forEach(function (k) { run('liveRanges.' + k + ' = ' + JSON.stringify(o[k]) + ';'); });
}
function pooledLeadFoot(center, spread) { return { pooled: { leadFoot: { reliable: true, n: 14, center: center, spread: spread } } }; }
function strides(l, r) {
  var p = cleanSide();
  p.l_foot = sidePhase({ leadFoot: l }); p.r_foot = sidePhase({ leadFoot: r });
  return p;
}
function overstridingChecks() {
  noFront(false);
  sex(null); ranges({});
  // No sex and no reference data: the default band, mean 0.05 and SD 0.15.
  setPhases(strides(0.15, 0.18));
  eq('overstriding, defaults: 0.15 and 0.18 are clear', issues().overstriding.detected, false);
  setPhases(strides(0.25, 0.1));
  var os = issues().overstriding;
  eq('overstriding, defaults: 0.25 is mild', [os.detected, os.severity, os.sideSev], [true, 'mild', { L: 'mild', R: null }]);
  eq('overstriding, defaults: details name the default baseline', os.details,
    'L: 0.25 (z=+1.3) mild \u00b7 R: 0.10 (z=+0.3) clear \u00b7 default baseline 0.05 \u00b1 0.15');
  lacks('overstriding, defaults: never called elite', os.details, 'elite');
  setPhases(strides(0.1, 0.4));
  os = issues().overstriding;
  eq('overstriding, defaults: 0.40 is notable', [os.severity, os.sideSev], ['notable', { L: null, R: 'notable' }]);
  setPhases(strides(-0.3, -0.2));
  eq('overstriding, defaults: a foot behind the hip is not overstriding', issues().overstriding.detected, false);

  // No sex, but a reliable sex-combined baseline: that is used.
  ranges({ combined: pooledLeadFoot(0.25, 0.08) });
  setPhases(strides(0.3, 0.28));
  eq('overstriding, no sex + combined baseline: 0.30 is clear', issues().overstriding.detected, false);
  setPhases(strides(0.36, 0.2));
  os = issues().overstriding;
  eq('overstriding, no sex + combined baseline: 0.36 is mild', os.severity, 'mild');
  has('overstriding, combined baseline: named', os.details, 'elite pooled, both sexes 0.25 \u00b1 0.08');

  // A selected sex with its own pooled entry wins over the combined one.
  sex('male');
  ranges({ male: pooledLeadFoot(0.2, 0.05), combined: pooledLeadFoot(0.25, 0.08) });
  setPhases(strides(0.36, 0.2));
  os = issues().overstriding;
  eq('overstriding, male pooled: 0.36 is notable', os.severity, 'notable');
  has('overstriding, male pooled: named elite pooled', os.details, '\u00b7 elite pooled 0.20 \u00b1 0.05');
  // A selected sex without a reliable entry falls back to the combined one.
  ranges({ male: { pooled: { leadFoot: { reliable: false, n: 14, center: 0.1, spread: 0.05 } } }, combined: pooledLeadFoot(0.25, 0.08) });
  setPhases(strides(0.3, 0.28));
  eq('overstriding, male unreliable -> combined: 0.30 is clear', issues().overstriding.detected, false);
  ranges({});
}

// ── 6. torso and arm angle findings ──
function torsoArmChecks() {
  noFront(false);
  sex(null); ranges({});
  // trunk default band: mean 12.5, SD 5 per phase; |avg z| > 1 mild, > 2 notable
  function trunks(v, extra) {
    var p = cleanSide();
    ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'].forEach(function (pk) { p[pk].metrics.trunk = v; });
    return Object.assign(p, extra || {});
  }
  setPhases(trunks(2));
  var tp = issues().torsoPosition;
  eq('torso, avg 2.0: notable too upright', [tp.detected, tp.severity, tp.cueKey, tp.measured], [true, 'notable', 'torsoUpright', true]);
  eq('torso, avg 2.0, no reference data: details name the default baseline', tp.details, 'Trunk lean: avg 2.0° vs default baseline 12.5° (z=-2.10 across 5 phases)');
  // with live trunk ranges the baseline is named elite; a mix of live and default says so
  function trunkRange(c) { return { reliable: true, n: 12, center: c, spread: 4, green: [c - 4, c + 4], warn: [c - 8, c + 8] }; }
  var allLive = {}; ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'].forEach(function (pk) { allLive[pk] = { trunk: trunkRange(12) }; });
  sex('male'); ranges({ male: allLive });
  eq('torso, avg 2.0, live ranges for every phase: elite', issues().torsoPosition.details, 'Trunk lean: avg 2.0° vs elite 12.0° (z=-2.50 across 5 phases)');
  ranges({ male: { mid: { trunk: trunkRange(12) } } });
  has('torso, live range for one phase only: elite + default baseline', issues().torsoPosition.details, 'vs elite + default baseline ');
  sex(null); ranges({});
  setPhases(trunks(6));
  eq('torso, avg 6.0: mild too upright', [issues().torsoPosition.severity, issues().torsoPosition.cueKey], ['mild', 'torsoUpright']);
  setPhases(trunks(19));
  eq('torso, avg 19.0: mild excessive lean', [issues().torsoPosition.severity, issues().torsoPosition.cueKey], ['mild', 'torsoLean']);
  setPhases(trunks(24));
  eq('torso, avg 24.0: notable excessive lean', [issues().torsoPosition.severity, issues().torsoPosition.cueKey], ['notable', 'torsoLean']);
  setPhases(trunks(15));
  eq('torso, avg 15.0: clear', [issues().torsoPosition.detected, issues().torsoPosition.measured], [false, true]);
  var p = trunks(12.5); p.mid.metrics.trunk = null; p.l_toe.metrics.trunk = 'x';
  setPhases(p);
  eq('torso, a null or non-number trunk is skipped: still clear', issues().torsoPosition.detected, false);
  p = trunks(2); p.l_toe.metrics.trunk = null; p.r_toe.metrics.trunk = null; p.mid.metrics.trunk = null;
  setPhases(p);
  has('torso, two phases with a reading: counted as two', issues().torsoPosition.details, 'across 2 phases');

  // arm angle: combined default 80 +/- 20; mild above 120, notable above 160
  function elbows(l, r) { var q = cleanSide(); q.l_toe = sidePhase(l); q.r_toe = sidePhase(r); return q; }
  setPhases(elbows({ nearElbow: 125 }, { nearElbow: 135 }));
  var aa = issues().armAngle;
  eq('arm angle, mean 130: mild', [aa.detected, aa.severity, aa.measured], [true, 'mild', true]);
  eq('arm angle, mean 130, no reference data: details name the default baseline', aa.details, 'Elbow: 130° (mean L+R toe-off; default baseline 80 ± 20)');
  function armRange(c, sd) { return { arm_drive: { nearElbow: { reliable: true, n: 12, center: c, spread: sd } } }; }
  ranges({ combined: armRange(85, 10) });
  eq('arm angle, combined reference data: elite, pooled sexes', issues().armAngle.details, 'Elbow: 130° (mean L+R toe-off; elite 85 ± 10, pooled sexes)');
  sex('female'); ranges({ female: armRange(70, 5) });
  eq('arm angle, only the selected sex has data: elite, not pooled', issues().armAngle.details, 'Elbow: 130° (mean L+R toe-off; elite 70 ± 5)');
  sex(null); ranges({});
  setPhases(elbows({ nearElbow: 165 }, { nearElbow: 175 }));
  eq('arm angle, mean 170: notable', issues().armAngle.severity, 'notable');
  setPhases(elbows({ lElbow: 150, rElbow: 110 }, {}));
  eq('arm angle, no near elbow: mean of the raw elbows (130) from one toe-off', issues().armAngle.severity, 'mild');
  setPhases(elbows({ nearElbow: 90 }, { nearElbow: 100 }));
  eq('arm angle, mean 95: clear and measured', [issues().armAngle.detected, issues().armAngle.measured], [false, true]);
  setPhases(elbows({}, {}));
  eq('arm angle, no elbow reading: not measured', [issues().armAngle.detected, issues().armAngle.severity, issues().armAngle.measured], [false, null, false]);
}

// ── 7. frames the page calls unusable never drive a finding ──
function unusableChecks() {
  noFront(false);
  sex(null); ranges({});
  // Side phases marked "Needs side view" (sideView false): their raw values would flag
  // overstriding, torso and arm angle; they must be ignored.
  function bad(m) { return { metrics: Object.assign({ trunk: -1 }, m), sideView: false }; }
  setPhases({ l_foot: bad({ lFoot: 0.82, rFoot: 0.6 }), r_foot: bad({ lFoot: 0.5, rFoot: 0.7 }),
    l_toe: bad({ lElbow: 175, rElbow: 170 }), r_toe: bad({ lElbow: 172, rElbow: 168 }), mid: bad({}) },
    front({ lWristCross: 0 }, { rWristCross: 0 }));
  var iss = issues();
  eq('unusable side frames: overstriding not measured', [iss.overstriding.detected, iss.overstriding.measured], [false, false]);
  eq('unusable side frames: torso not measured', [iss.torsoPosition.detected, iss.torsoPosition.measured], [false, false]);
  eq('unusable side frames: arm angle not measured', [iss.armAngle.detected, iss.armAngle.measured], [false, false]);
  ok('unusable side frames: every side phase counted unusable', ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'].every(function (k) {
    return !ctx.eflPhaseUsable(run('PHASE_DEFS').find(function (d) { return d.key === k; }));
  }));
  // one usable foot strike: graded from that side only
  var p = cleanSide(); p.l_foot = bad({ leadFoot: 0.9 }); p.r_foot = sidePhase({ leadFoot: 0.4 });
  setPhases(p);
  var os = issues().overstriding;
  eq('one foot strike unusable: the other is still graded', [os.severity, os.sideSev], ['notable', { L: null, R: 'notable' }]);
  has('one foot strike unusable: details say no data for it', os.details, 'L: no data');
  // noPose phases give nothing, side or front/back
  p = cleanSide(); p.l_foot = { metrics: { leadFoot: 0.9, trunk: 12.5 }, sideView: true, noPose: true };
  setPhases(p);
  eq('noPose foot strike: ignored', issues().overstriding.detected, false);
  eq('noPose foot strike: the other side still measured', issues().overstriding.measured, true);
  noFront(true);
  setPhases(cleanSide(), back({ hipDropDeg: 14, lKneeValgusDeg: 12 }, { hipDropDeg: 3, rKneeValgusDeg: 2 }));
  ctx.phases.mid_back_l.noPose = true;
  iss = issues();
  eq('noPose back frame: its hip drop is ignored', [iss.hipDrop.detected, iss.hipDrop.measured], [false, true]);
  eq('noPose back frame: its valgus is ignored', [iss.kneeValgus.detected, iss.kneeValgus.views], [false, { L: null, R: 'back' }]);
  noFront(false);
  // sideView undefined (older saved sessions) still counts
  setPhases({ l_foot: { metrics: { leadFoot: 0.45, trunk: 12.5 } }, r_foot: { metrics: { leadFoot: 0.05, trunk: 12.5 } } });
  eq('sideView not recorded: still graded', issues().overstriding.severity, 'notable');
}

// ── 8. measured: every check says whether it had an input ──
var CHECKS = ['overstriding', 'hipDrop', 'armsCrossing', 'torsoPosition', 'armAngle', 'kneeValgus'];
function measuredChecks() {
  sex('male'); ranges({});
  noFront(false);
  // everything measured, all clear
  setPhases(cleanSide(), front({ hipDropDeg: 4, lKneeValgusDeg: 3, lWristCross: 0, rWristCross: 0.02 }, { hipDropDeg: 5, rKneeValgusDeg: 2, lWristCross: 0.01, rWristCross: 0 }),
    back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  var iss = issues();
  eq('measured, full clean run: all six measured', CHECKS.map(function (k) { return iss[k].measured; }), [true, true, true, true, true, true]);
  eq('measured, full clean run: nothing detected', CHECKS.map(function (k) { return iss[k].detected; }), [false, false, false, false, false, false]);
  eq('measured, full clean run: both arms measured', iss.armsCrossing.sideMeasured, { L: true, R: true });

  // nothing at all
  setPhases({});
  iss = issues();
  CHECKS.forEach(function (k) {
    eq('measured, no phases: ' + k + ' not measured, not detected', [iss[k].measured, iss[k].detected, iss[k].severity], [false, false, null]);
  });

  // a detected issue is always measured
  setPhases(cleanSide(), front({ hipDropDeg: 13, lKneeValgusDeg: 12, lWristCross: 0.3 }, null), back(null, null));
  iss = issues();
  ['hipDrop', 'armsCrossing', 'kneeValgus'].forEach(function (k) {
    eq('measured, ' + k + ' detected: measured', [iss[k].detected, iss[k].measured], [true, true]);
  });

  // F07: front frames exist but no wrist was seen on either: not measured, never "clear"
  setPhases(cleanSide(), front({ hipDropDeg: 4, lWristCross: null, rWristCross: null }, { hipDropDeg: 5, lWristCross: null, rWristCross: null }), back({}, {}));
  var ac = issues().armsCrossing;
  eq('arms, no wrist on either front frame: not measured', [ac.detected, ac.severity, ac.measured, ac.sideMeasured], [false, null, false, { L: false, R: false }]);
  // one arm unseen, the other crossing: graded on the seen arm only
  setPhases(cleanSide(), front({ lWristCross: null, rWristCross: 0.2 }, { lWristCross: null, rWristCross: 0.03 }));
  ac = issues().armsCrossing;
  eq('arms, left wrist unseen, right crossing 0.2: notable on the right', [ac.detected, ac.severity, ac.sideSev], [true, 'notable', { L: null, R: 'notable' }]);
  eq('arms, left wrist unseen: sideMeasured', ac.sideMeasured, { L: false, R: true });
  eq('arms, left wrist unseen: details', ac.details, 'L arm: not measured · R arm: 20.0% notable');
  // one arm unseen, the other clear: measured, clear
  setPhases(cleanSide(), front({ lWristCross: 0.01, rWristCross: null }, null));
  ac = issues().armsCrossing;
  eq('arms, right unseen, left clear: measured clear', [ac.detected, ac.measured, ac.sideMeasured], [false, true, { L: true, R: false }]);
  // a wrist seen on one front frame only still counts for that arm
  setPhases(cleanSide(), front({ lWristCross: null }, { lWristCross: 0.08 }));
  ac = issues().armsCrossing;
  eq('arms, left wrist seen on the R front frame only: mild', [ac.severity, ac.sideSev, ac.sideMeasured], ['mild', { L: 'mild', R: null }, { L: true, R: false }]);
  // front not decoded: arms crossing not measured
  setPhases(cleanSide(), { mid_front_l: {}, mid_front_r: {} }, back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  eq('arms, front not decoded: not measured', [issues().armsCrossing.measured, issues().armsCrossing.sideMeasured], [false, { L: false, R: false }]);
  // NaN readings are not measurements
  setPhases(cleanSide(), back({ hipDropDeg: NaN, lKneeValgusDeg: NaN }, { hipDropDeg: NaN }));
  iss = issues();
  eq('measured, NaN back readings: hip drop and valgus not measured', [iss.hipDrop.measured, iss.kneeValgus.measured], [false, false]);
  // no front clip: no arms crossing key, the rest still say measured
  noFront(true);
  setPhases(cleanSide(), back({ hipDropDeg: 4, lKneeValgusDeg: 3 }, { hipDropDeg: 5, rKneeValgusDeg: 2 }));
  iss = issues();
  eq('measured, no front clip: no armsCrossing', 'armsCrossing' in iss, false);
  eq('measured, no front clip: five measured', Object.keys(iss).sort().map(function (k) { return iss[k].measured; }), [true, true, true, true, true]);
  noFront(false);
  sex('male');
}

// ── 9. the on-screen report ──
function headers(h) {
  var out = [], re = /<th(?: [^>]*)?>([^<]*)<\/th>/g, m;
  while ((m = re.exec(h))) out.push(m[1]);
  return out;
}
function cardTitles(h) {
  var out = [], re = /<h3 class="issue-card-title">([^<]*)<\/h3>/g, m;
  while ((m = re.exec(h))) out.push(m[1]);
  return out;
}
function rowCount(h) { return (h.split('<tbody>')[1] || '').split('<tr>').length - 1; }
function tdCounts(h) {
  return (h.split('<tbody>')[1] || '').split('<tr>').slice(1).map(function (r) { return r.split('<td').length - 1; });
}
var FIVE_TITLES = ['Overstriding', 'Hip drop', 'Torso position (too upright)', 'Arm angle too open', 'Knee valgus'];
var SIX_TITLES = ['Overstriding', 'Hip drop', 'Arms crossing midline', 'Torso position (too upright)', 'Arm angle too open', 'Knee valgus'];
var CROSS_WORDS = /arms? cross|crossover|wrist cross/i;

function reportChecks() {
  sex('male');

  // coverage helpers
  noFront(true);
  setPhases(cleanSide(), back({ lKneeValgusDeg: 3 }, { rKneeValgusDeg: null }));
  var kvBack = issues().kneeValgus;
  eq('report: the result names the view that graded each leg', kvBack.views, { L: 'back', R: null });
  ok('report: knee valgus measured from back readings alone', ctx.eflCheckMeasured('kneeValgus', kvBack));
  setPhases(cleanSide(), back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  var kvNone = issues().kneeValgus;
  eq('report: no reading on either leg names no view', kvNone.views, { L: null, R: null });
  ok('report: knee valgus not measured when the back has no reading', !ctx.eflCheckMeasured('kneeValgus', kvNone));
  ok('report: hip drop measured from the back alone', ctx.eflCheckMeasured('hipDrop'));

  // an older saved result (no views): graded from the front frames only, so back readings don't count
  noFront(false);
  var legacyKv = { detected: false, severity: null, details: 'No significant knee valgus detected' };
  setPhases(cleanSide(), { mid_front_l: {}, mid_front_r: {} }, back({ lKneeValgusDeg: 14 }, { rKneeValgusDeg: 13 }));
  ok('report, older saved result: back readings alone are not measured', !ctx.eflCheckMeasured('kneeValgus', legacyKv));
  setPhases(cleanSide(), front({ lKneeValgusDeg: 3 }, { rKneeValgusDeg: 2 }), back({ lKneeValgusDeg: 14 }, { rKneeValgusDeg: 13 }));
  ok('report, older saved result: front readings are measured', ctx.eflCheckMeasured('kneeValgus', legacyKv));
  fresh();
  setPhases(cleanSide(), front({ lKneeValgusDeg: 3 }, { rKneeValgusDeg: 2 }), back({ lKneeValgusDeg: 14 }, { rKneeValgusDeg: 13 }));
  ctx.renderFrontBackTable({ kneeValgus: legacyKv });
  lacks('fb table, older saved result: no back-fallback clause', html('fb-summary'), 'or the back view for a leg');
  fresh();
  ctx.renderFrontBackTable({ kneeValgus: issues().kneeValgus });
  has('fb table, new result: back-fallback clause', html('fb-summary'), 'or the back view for a leg');
  noFront(true);
  eq('report, no front clip: knee valgus reads the back frames', ctx.eflCheckInputs('kneeValgus'), 'the back mid-stance frames');
  eq('report, no front clip: hip drop reads the back frames', ctx.eflCheckInputs('hipDrop'), 'the back mid-stance frames');
  eq('report, no front clip: overstriding copy unchanged', ctx.eflCheckInputs('overstriding'), 'the L and R foot-strike frames');
  noFront(false);
  eq('report, three clips: knee valgus reads front and back', ctx.eflCheckInputs('kneeValgus'), 'the front and back mid-stance frames');
  eq('report, three clips: arms crossing reads the front', ctx.eflCheckInputs('armsCrossing'), 'the front mid-stance frames');

  // front/back table, no front clip
  fresh();
  noFront(true);
  setPhases(cleanSide(), back({ hipDropDeg: 4.2, lKneeValgusDeg: 8 }, { hipDropDeg: 5, rKneeValgusDeg: 2.5 }));
  ctx.renderFrontBackTable();
  var t = html('fb-summary');
  eq('fb table, no front clip: two back columns', headers(t), ['Metric', '6. L mid-stance (back)', '7. R mid-stance (back)']);
  has('fb table, no front clip: back view title', t, '<h3 class="report-subhead fb-title">Back view measurements</h3>');
  lacks('fb table, no front clip: no wrist crossing rows', t, /wrist crossing/i);
  eq('fb table, no front clip: three rows of three cells', tdCounts(t), [3, 3, 3]);
  has('fb table, no front clip: the L back FPPA shown', t, '8.0&deg;');
  eq('fb table, no front clip: shown', els['fb-summary'].hidden, false);

  // front/back table, three clips
  fresh();
  noFront(false);
  setPhases(cleanSide(), front({ hipDropDeg: 4, lKneeValgusDeg: 3, lWristCross: 0.2 }, { hipDropDeg: 5, rKneeValgusDeg: 2, rWristCross: 0 }),
    back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  ctx.renderFrontBackTable();
  t = html('fb-summary');
  eq('fb table, three clips: four columns', headers(t),
    ['Metric', '6. L mid-stance (front)', '7. R mid-stance (front)', '8. L mid-stance (back)', '9. R mid-stance (back)']);
  has('fb table, three clips: title', t, '<h3 class="report-subhead fb-title">Front/back view measurements</h3>');
  has('fb table, three clips: L wrist row', t, 'L wrist crossing (% of shoulder width)');
  has('fb table, three clips: R wrist row', t, 'R wrist crossing (% of shoulder width)');
  eq('fb table, three clips: five rows of five cells', tdCounts(t), [5, 5, 5, 5, 5]);
  has('fb table, three clips: front wrist value', t, '20.0%');
  has('fb table, three clips: back wrist cells say front view only', t, 'title="Front view only"');

  // front clip uploaded but not decoded: front phases exist with nothing measured
  fresh();
  setPhases(cleanSide(), { mid_front_l: {}, mid_front_r: {} }, back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  ctx.renderFrontBackTable();
  eq('fb table, front not decoded: still four columns', headers(html('fb-summary')).length, 5);

  fresh();
  setPhases(cleanSide());
  ctx.renderFrontBackTable();
  eq('fb table, no front/back readings: hidden', [html('fb-summary'), els['fb-summary'].hidden], ['', true]);

  // full report, no front clip, all clear
  fresh();
  noFront(true);
  setPhases(cleanSide(), back({ hipDropDeg: 4, lKneeValgusDeg: 3 }, { hipDropDeg: 5, rKneeValgusDeg: 2 }));
  var iss = issues();
  ok('report, no front clip: every check clear', Object.keys(iss).every(function (k) { return !iss[k].detected; }));
  ctx.renderReport(iss);
  var g = html('report-issues-grid');
  eq('report, no front clip: five cards', cardTitles(g), FIVE_TITLES);
  lacks('report, no front clip: no arms crossing card', g, 'Arms crossing');
  has('report, no front clip: all-clear copy', g, 'No major gait-pattern flags detected');
  has('report, no front clip: all-clear list without arm crossover', g,
    'signs of overstriding, hip drop, overly upright torso position, overly open arm angle, or knee valgus');
  lacks('report, no front clip: no crossing words anywhere',
    g + html('report-details') + html('fb-summary') + html('anomaly-banner'), CROSS_WORDS);
  lacks('report, no front clip: nothing "Not measured"', g, 'Not measured');
  eq('report, no front clip: back table drawn too', headers(html('fb-summary')).length, 3);

  // no front clip, knee valgus unmeasured
  fresh();
  setPhases(cleanSide(), back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  ctx.renderReport(issues());
  g = html('report-issues-grid');
  has('report, no front clip, one check unmeasured: of 5 checks', g, '1 of 5 checks couldn&rsquo;t be run');
  has('report, no front clip, one check unmeasured: back frames named', g,
    'This check couldn&rsquo;t run &mdash; the back mid-stance frames had no usable measurement.');
  eq('report, no front clip, one check unmeasured: one Not measured badge', g.split('>Not measured<').length - 1, 1);

  // no front clip, a detected issue
  fresh();
  setPhases(cleanSide(), back({ hipDropDeg: 4, lKneeValgusDeg: 12 }, { hipDropDeg: 5, rKneeValgusDeg: 3 }));
  ctx.renderReport(issues());
  g = html('report-issues-grid');
  eq('report, no front clip, valgus found: still five cards', cardTitles(g).length, 5);
  has('report, no front clip, valgus found: left side tag', g, 'Left side only');
  lacks('report, no front clip, valgus found: no crossing words', g + html('report-details'), CROSS_WORDS);

  // three clips, all clear: as before
  fresh();
  noFront(false);
  setPhases(cleanSide(), front({ hipDropDeg: 4, lKneeValgusDeg: 3, lWristCross: 0, rWristCross: 0.02 }, { hipDropDeg: 5, rKneeValgusDeg: 2, lWristCross: 0.01, rWristCross: 0 }),
    back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  ctx.renderReport(issues());
  g = html('report-issues-grid');
  eq('report, three clips: six cards', cardTitles(g), SIX_TITLES);
  has('report, three clips: all-clear copy mentions arm crossover', g,
    'signs of overstriding, hip drop, excessive arm crossover, overly upright torso position, overly open arm angle, or knee valgus');
  has('report, three clips: arms crossing clear', g, 'No significant arm crossing detected');

  // three clips, front not decoded: arms crossing "Not measured"
  fresh();
  setPhases(cleanSide(), { mid_front_l: {}, mid_front_r: {} }, back({ hipDropDeg: 4, lKneeValgusDeg: 3 }, { hipDropDeg: 5, rKneeValgusDeg: 2 }));
  ctx.renderReport(issues());
  g = html('report-issues-grid');
  eq('report, front not decoded: six cards', cardTitles(g), SIX_TITLES);
  has('report, front not decoded: of 6 checks', g, '1 of 6 checks couldn&rsquo;t be run');
  has('report, front not decoded: arms crossing not measured', g,
    'This check couldn&rsquo;t run &mdash; the front mid-stance frames had no usable measurement.');
  has('report, front not decoded: banner counts 9 phases', html('anomaly-banner'), '<em>2</em> of 9 phases have no usable frame');
}

// ── 10. the banner's phase count ──
function bannerChecks() {
  sex('male');
  noFront(true);
  fresh();
  setPhases(cleanSide(), back({ hipDropDeg: 4, lKneeValgusDeg: 3 }, { hipDropDeg: 5, rKneeValgusDeg: 2 }));
  eq('banner, no front clip, 7 usable: none unusable', ctx.eflUnusablePhaseCount(), 0);
  ctx.renderAnomalyBanner(issues());
  var b = html('anomaly-banner');
  lacks('banner, no front clip, 7 usable: not incomplete', b, 'incomplete');
  has('banner, no front clip, 7 usable: clean run', b, 'Clean run');
  eq('banner, no front clip, 7 usable: tone', els['anomaly-banner'].className, 'anomaly-banner clear');
  eq('banner: marked populated', els['anomaly-banner'].attrs['data-populated'], '1');

  fresh();
  var p = cleanSide();
  p.l_toe = { metrics: null, sideView: true };
  setPhases(p, back({ hipDropDeg: 4, lKneeValgusDeg: 3 }, null), { mid_back_r: { noPose: true } });
  eq('banner, no front clip, 2 unusable: count', ctx.eflUnusablePhaseCount(), 2);
  ctx.renderAnomalyBanner(issues());
  has('banner, no front clip, 2 unusable: of 7', html('anomaly-banner'), 'Your scan is incomplete &mdash; <em>2</em> of 7 phases have no usable frame');

  fresh();
  setPhases(cleanSide(), back({ hipDropDeg: 4, lKneeValgusDeg: 12 }, null), { mid_back_r: { noPose: true } });
  ctx.renderAnomalyBanner(issues());
  b = html('anomaly-banner');
  has('banner, no front clip, issue + 1 unusable: headline', b, '<em>1</em> issue detected in your form');
  has('banner, no front clip, issue + 1 unusable: note of 7', b, 'Note: 1 of 7 phases have no usable frame');

  noFront(false);
  fresh();
  setPhases(cleanSide(), front({ hipDropDeg: 4 }, { hipDropDeg: 5 }), back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  eq('banner, three clips, 9 usable: none unusable', ctx.eflUnusablePhaseCount(), 0);
  setPhases(cleanSide(), front({ hipDropDeg: 4 }, null), back({ hipDropDeg: 4 }, { hipDropDeg: 5 }));
  eq('banner, three clips, no R front: one unusable', ctx.eflUnusablePhaseCount(), 1);
  ctx.renderAnomalyBanner(issues());
  has('banner, three clips, 1 unusable: of 9', html('anomaly-banner'), '<em>1</em> of 9 phases have no usable frame');
}

try {
  helperChecks();
  kneeValgusChecks();
  armsCrossingChecks();
  hipDropChecks();
  overstridingChecks();
  torsoArmChecks();
  unusableChecks();
  measuredChecks();
  reportChecks();
  bannerChecks();
  eq('end: PHASE_DEFS unchanged', JSON.stringify(run('PHASE_DEFS')), DEFS_BEFORE);
} catch (e) {
  console.log('  FAIL threw: ' + (e && e.stack || e));
  process.exit(1);
}
console.log('detect-issues: ' + (checks - failures) + ' of ' + checks + ' checks passed');
if (failures) process.exit(1);
