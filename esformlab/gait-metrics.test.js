// ════════════════════════════════════════════════════════════════
// esformlab/gait-metrics.test.js
//
// Checks of the measuring code under the report: the reference-range
// lookups in gait-data.js (getRange, getRangeStats, getCombinedStats,
// getPooledStats, positionLabel) and the per-frame maths in gait-engine.js
// (calcAngle, computeMetrics, computeFrontBackMetrics, addFunctionalMetrics,
// isSideView, drawPose), plus the copies of that maths kept in
// reference-data/index.html. Run with plain node:
//
//   node esformlab/gait-metrics.test.js
//
// The files are classic browser scripts sharing globals, so they run in one
// node vm. Every pose and range below is made up.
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
function near(label, got, want, tol) {
  checks++;
  if (typeof got !== 'number' || !isFinite(got) || Math.abs(got - want) > (tol || 1e-6)) {
    failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + want + ' +/- ' + (tol || 1e-6));
  }
}

var document = { getElementById: function () { return null; }, createElement: function () { return {}; } };
var ctx = { console: console, document: document, phases: {}, lastIssues: null };
vm.createContext(ctx);
['gait-data.js', 'gait-engine.js'].forEach(function (f) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f });
});
function run(code) { return vm.runInContext(code, ctx); }
function sex(s) { run('selectedSex = ' + JSON.stringify(s) + ';'); }
function ranges(o) {
  run('liveRanges.male = null; liveRanges.female = null; liveRanges.combined = null;');
  Object.keys(o || {}).forEach(function (k) { run('liveRanges.' + k + ' = ' + JSON.stringify(o[k]) + ';'); });
}
// A reliable range entry with robust stats, and one with classical stats only.
function robust(center, spread, n) { return { reliable: true, n: n || 12, center: center, spread: spread, green: [center - spread, center + spread], warn: [center - 2 * spread, center + 2 * spread] }; }
function classical(mean, sd, n) { return { reliable: true, n: n || 12, mean: mean, sd: sd, green: [mean - sd, mean + sd], warn: [mean - 2 * sd, mean + 2 * sd] }; }

// ── 1. reference-range lookups ──
function rangeChecks() {
  // defaults
  sex(null); ranges({});
  var d = ctx.getRangeStats('l_foot', 'leadFoot');
  near('defaults: leadFoot mean 0.05', d.mean, 0.05, 1e-9);
  near('defaults: leadFoot SD 0.15', d.sd, 0.15, 1e-9);
  eq('defaults: source', d.source, 'default');
  eq('defaults: lFoot and rFoot bands match leadFoot', [run('DEFAULTS.lFoot'), run('DEFAULTS.rFoot')], [run('DEFAULTS.leadFoot'), run('DEFAULTS.leadFoot')]);
  eq('defaults: getRange falls back', ctx.getRange('l_foot', 'leadFoot'), { green: [-0.175, 0.275], warn: [-0.4, 0.5], source: 'default', n: 0 });
  eq('defaults: unknown metric gives a zero band', ctx.getRange('mid', 'nope').green, [0, 0]);

  // getRangeStats: selected sex only, robust before classical, unreliable / small n ignored
  sex('male');
  ranges({ male: { mid: { trunk: robust(9, 3) }, l_toe: { trunk: classical(11, 4) }, r_toe: { trunk: Object.assign(robust(20, 9), { reliable: false }) },
    l_foot: { trunk: robust(30, 2, 4) } }, female: { mid: { trunk: robust(7, 2) } } });
  eq('getRangeStats: robust centre/spread', ctx.getRangeStats('mid', 'trunk'), { mean: 9, sd: 3, source: 'live', n: 12 });
  eq('getRangeStats: classical mean/SD when no robust stats', ctx.getRangeStats('l_toe', 'trunk'), { mean: 11, sd: 4, source: 'live', n: 12 });
  eq('getRangeStats: unreliable entry ignored', ctx.getRangeStats('r_toe', 'trunk').source, 'default');
  eq('getRangeStats: n below MIN_N ignored', ctx.getRangeStats('l_foot', 'trunk').source, 'default');
  sex('female');
  eq('getRangeStats: reads the selected sex', ctx.getRangeStats('mid', 'trunk').mean, 7);
  sex(null);
  eq('getRangeStats: no sex selected reads defaults', ctx.getRangeStats('mid', 'trunk'), { mean: 12.5, sd: 5, source: 'default', n: 0 });
  sex('male');
  eq('getRange: live band', ctx.getRange('mid', 'trunk'), { green: [6, 12], warn: [3, 15], source: 'live', n: 12 });
  eq('positionLabel: within the live band', ctx.positionLabel(10, 'trunk', 'mid'), 'Within range');
  eq('positionLabel: below', ctx.positionLabel(5, 'trunk', 'mid'), 'Below range');
  eq('positionLabel: above', ctx.positionLabel(13, 'trunk', 'mid'), 'Above range');
  eq('positionLabel: no value', ctx.positionLabel(null, 'trunk', 'mid'), '');

  // getCombinedStats: combined doc first, else the selected sex, else defaults
  ranges({ combined: { arm_drive: { nearElbow: robust(85, 10) } }, male: { arm_drive: { nearElbow: robust(70, 5) } } });
  eq('getCombinedStats: combined doc', ctx.getCombinedStats('arm_drive', 'nearElbow'), { mean: 85, sd: 10, source: 'live', n: 12 });
  ranges({ male: { arm_drive: { nearElbow: robust(70, 5) } } });
  eq('getCombinedStats: no combined doc -> selected sex', ctx.getCombinedStats('arm_drive', 'nearElbow').mean, 70);
  ranges({});
  eq('getCombinedStats: nothing live -> defaults', ctx.getCombinedStats('arm_drive', 'nearElbow'), { mean: 80, sd: 20, source: 'default', n: 0 });

  // getPooledStats: sex pooled -> combined pooled -> per-phase (live only) -> defaults
  sex('male');
  ranges({ male: { pooled: { leadFoot: robust(0.22, 0.07) } }, combined: { pooled: { leadFoot: robust(0.25, 0.08) } } });
  eq('getPooledStats: the selected sex first', ctx.getPooledStats('leadFoot'), { mean: 0.22, sd: 0.07, source: 'live', scope: 'male', n: 12 });
  ranges({ male: { pooled: { leadFoot: Object.assign(robust(0.22, 0.07), { reliable: false }) } }, combined: { pooled: { leadFoot: robust(0.25, 0.08) } } });
  eq('getPooledStats: unreliable sex entry -> combined', ctx.getPooledStats('leadFoot'), { mean: 0.25, sd: 0.08, source: 'live', scope: 'combined', n: 12 });
  sex(null);
  eq('getPooledStats: no sex selected -> combined', ctx.getPooledStats('leadFoot').scope, 'combined');
  ranges({ combined: { pooled: { leadFoot: classical(0.24, 0.09, 20) } } });
  eq('getPooledStats: combined classical stats', ctx.getPooledStats('leadFoot'), { mean: 0.24, sd: 0.09, source: 'live', scope: 'combined', n: 20 });
  sex('female');
  ranges({ female: { l_foot: { leadFoot: robust(0.2, 0.06, 8) }, r_foot: { leadFoot: robust(0.3, 0.1, 10) } } });
  var pp = ctx.getPooledStats('leadFoot');
  near('getPooledStats: per-phase fallback averages the means', pp.mean, 0.25, 1e-9);
  near('getPooledStats: per-phase fallback averages the SDs', pp.sd, 0.08, 1e-9);
  eq('getPooledStats: per-phase fallback scope and n', [pp.source, pp.scope, pp.n], ['live', 'female', 18]);
  ranges({ female: { l_foot: { leadFoot: robust(0.2, 0.06, 8) } } });
  pp = ctx.getPooledStats('leadFoot');
  eq('getPooledStats: one live phase is never averaged with a default', [pp.mean, pp.sd, pp.n], [0.2, 0.06, 8]);
  ranges({ female: { pooled: { leadFoot: robust(0.2, 0.06, 3) } } });
  pp = ctx.getPooledStats('leadFoot');
  eq('getPooledStats: small pooled n -> defaults', [pp.source, pp.scope], ['default', 'default']);
  near('getPooledStats: default mean', pp.mean, 0.05, 1e-9);
  near('getPooledStats: default SD', pp.sd, 0.15, 1e-9);
  eq('getPooledStats: other metric falls back to its default', ctx.getPooledStats('trunk'), { mean: 12.5, sd: 5, source: 'default', scope: 'default', n: 0 });
  sex(null); ranges({});
}

// ── 2. calcAngle and the hip-angle bands ──
function kp(x, y, s) { return { x: x, y: y, score: s === undefined ? 0.9 : s }; }
function angleChecks() {
  near('calcAngle: right angle', ctx.calcAngle(kp(0, -1), kp(0, 0), kp(1, 0)), 90, 1e-9);
  near('calcAngle: straight line is 180', ctx.calcAngle(kp(0, -1), kp(0, 0), kp(0, 1)), 180, 1e-9);
  eq('calcAngle: a missing point gives null', ctx.calcAngle(null, kp(0, 0), kp(1, 0)), null);
  eq('calcAngle: coincident points give null', ctx.calcAngle(kp(0, 0), kp(0, 0), kp(1, 0)), null);
  // The hip angle is unsigned: a thigh 15 deg in front of the trunk line and one 15 deg behind it read the same.
  var sh = kp(0, -100), hip = kp(0, 0);
  var front = kp(100 * Math.sin(15 * Math.PI / 180), 100 * Math.cos(15 * Math.PI / 180));
  var behind = kp(-100 * Math.sin(15 * Math.PI / 180), 100 * Math.cos(15 * Math.PI / 180));
  near('hip angle: 15 deg flexed reads 165', ctx.calcAngle(sh, hip, front), 165, 1e-9);
  near('hip angle: 15 deg extended also reads 165', ctx.calcAngle(sh, hip, behind), 165, 1e-9);
  ['lHip', 'rHip', 'plantHip', 'leadHip', 'trailHip'].forEach(function (k) {
    eq('hip default band ' + k + ' stops at 180', run('DEFAULTS.' + k), { green: [140, 180], warn: [110, 180] });
    ok('hip description ' + k + ' explains the trunk-thigh angle', /angle between the trunk and the/.test(run('METRIC_BIO.' + k)), run('METRIC_BIO.' + k));
  });
  ok('trail hip description: smaller = more extension', /smaller angle means more hip extension/.test(run('METRIC_BIO.trailHip')));
}

// ── 3. computeMetrics: side view, facing and signs ──
var D2R = Math.PI / 180;
// A made-up side-view runner. dir 1 = moving toward image +x. lean = forward trunk lean
// in degrees; lFoot/rFoot = ankle offset ahead of the hip midpoint in torso heights.
// nose/eyes/ears = keypoint scores (default confident).
function sidePose(o) {
  o = o || {};
  var dir = o.dir === undefined ? 1 : o.dir, lean = o.lean === undefined ? 10 : o.lean, T = 200;
  var hip = { x: 500, y: 600 };
  var sh = { x: hip.x + dir * T * Math.sin(lean * D2R), y: hip.y - T * Math.cos(lean * D2R) };
  var th = T * Math.cos(lean * D2R);
  var head = { x: sh.x + dir * 10, y: sh.y - 60 };
  var lOff = o.lFoot === undefined ? 0.3 : o.lFoot, rOff = o.rFoot === undefined ? -0.4 : o.rFoot;
  var lAnX = hip.x + dir * lOff * th, rAnX = hip.x + dir * rOff * th;
  var k = [];
  k[0] = kp(head.x + dir * 25, head.y, o.nose);
  k[1] = kp(head.x + dir * 15, head.y - 8, o.eyes); k[2] = kp(head.x + dir * 13, head.y - 8, o.eyes);
  k[3] = kp(head.x - dir * 10, head.y - 4, o.ears); k[4] = kp(head.x - dir * 12, head.y - 4, o.ears);
  k[5] = kp(sh.x - 3, sh.y); k[6] = kp(sh.x + 3, sh.y);
  k[7] = kp(sh.x - dir * 20, sh.y + 90); k[8] = kp(sh.x + dir * 30, sh.y + 80);
  k[9] = kp(sh.x + dir * 20, sh.y + 130); k[10] = kp(sh.x + dir * 60, sh.y + 70);
  k[11] = kp(hip.x - 2, hip.y); k[12] = kp(hip.x + 2, hip.y);
  k[13] = kp((hip.x + lAnX) / 2 + dir * 20, hip.y + 200); k[14] = kp((hip.x + rAnX) / 2 + dir * 20, hip.y + 200);
  k[15] = kp(lAnX, hip.y + 420); k[16] = kp(rAnX, hip.y + 400);
  if (o.lAnkleScore !== undefined) k[15].score = o.lAnkleScore;
  return k;
}
function signs(m) { return [+m.trunk.toFixed(3), +m.lFoot.toFixed(3), +m.rFoot.toFixed(3)]; }
function computeMetricsChecks() {
  var R = [10, 0.3, -0.4];
  eq('computeMetrics, facing right: + lean, + foot ahead', signs(ctx.computeMetrics(sidePose({ dir: 1 }))), R);
  eq('computeMetrics, facing left: same signs', signs(ctx.computeMetrics(sidePose({ dir: -1 }))), R);
  eq('computeMetrics, backward lean reads negative', +ctx.computeMetrics(sidePose({ dir: 1, lean: -4 })).trunk.toFixed(3), -4);
  eq('computeMetrics, facing left, backward lean reads negative', +ctx.computeMetrics(sidePose({ dir: -1, lean: -4 })).trunk.toFixed(3), -4);
  // nose missed: the eyes and ears decide
  eq('computeMetrics, facing right, nose missed: eyes/ears decide', signs(ctx.computeMetrics(sidePose({ dir: 1, nose: 0.1 }))), R);
  eq('computeMetrics, facing left, nose missed: eyes/ears decide', signs(ctx.computeMetrics(sidePose({ dir: -1, nose: 0.1 }))), R);
  var oneEar = sidePose({ dir: 1, nose: 0.1 }); oneEar[2].score = 0.1; oneEar[3].score = 0.1;
  eq('computeMetrics, one eye and the other ear only: no pair, so the default', ctx.computeMetrics(oneEar).trunk < 0, true);
  var onePair = sidePose({ dir: 1, nose: 0.1 }); onePair[2].score = 0.1; onePair[4].score = 0.1;
  eq('computeMetrics, one eye/ear pair is enough', signs(ctx.computeMetrics(onePair)), R);
  // no head keypoints: the clip's facing hint, else the old default (facing left)
  var noHead = { dir: 1, nose: 0.1, eyes: 0.1, ears: 0.1 };
  eq('computeMetrics, facing right, no head, hint 1', signs(ctx.computeMetrics(sidePose(noHead), { facing: 1 })), R);
  eq('computeMetrics, facing right, no head, no hint: old default flips the signs', signs(ctx.computeMetrics(sidePose(noHead))), [-10, -0.3, 0.4]);
  eq('computeMetrics, facing right, no head, a bad hint is ignored', signs(ctx.computeMetrics(sidePose(noHead), { facing: 0 })), [-10, -0.3, 0.4]);
  eq('computeMetrics, facing left, no head, hint -1', signs(ctx.computeMetrics(sidePose({ dir: -1, nose: 0.1, eyes: 0.1, ears: 0.1 }), { facing: -1 })), R);
  eq('computeMetrics, a confident nose beats the hint', signs(ctx.computeMetrics(sidePose({ dir: 1 }), { facing: -1 })), R);
  eq('computeMetrics, confident eyes/ears beat the hint', signs(ctx.computeMetrics(sidePose({ dir: 1, nose: 0.1 }), { facing: -1 })), R);
  // angles and missing keypoints
  var k = sidePose({ dir: 1 });
  var m = ctx.computeMetrics(k);
  near('computeMetrics: lKnee is the hip-knee-ankle angle', m.lKnee, ctx.calcAngle(k[11], k[13], k[15]), 1e-9);
  near('computeMetrics: rHip is the shoulder-hip-knee angle', m.rHip, ctx.calcAngle(k[6], k[12], k[14]), 1e-9);
  near('computeMetrics: lElbow is the shoulder-elbow-wrist angle', m.lElbow, ctx.calcAngle(k[5], k[7], k[9]), 1e-9);
  var noAnkle = ctx.computeMetrics(sidePose({ dir: 1, lAnkleScore: 0.1 }));
  eq('computeMetrics: a low-scored ankle gives no lFoot or lKnee', ['lFoot' in noAnkle, 'lKnee' in noAnkle, 'rFoot' in noAnkle], [false, false, true]);
  var noSh = sidePose({ dir: 1 }); noSh[6].score = 0.1;
  m = ctx.computeMetrics(noSh);
  eq('computeMetrics: no shoulder pair, no trunk or foot offsets', ['trunk' in m, 'lFoot' in m, 'lKnee' in m], [false, false, true]);
  eq('computeMetrics: empty pose gives {}', JSON.stringify(ctx.computeMetrics([])), '{}');

  // End to end: a right-facing runner whose nose is missed on the foot-strike frames
  // (cap brim) keeps the right torso grade when the clip's facing is known.
  function phasesFrom(hints) {
    var p = {};
    ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'].forEach(function (pk) {
      var kps = sidePose({ dir: 1, lean: 12.5, lFoot: 0.05, rFoot: 0.05, nose: /_foot$/.test(pk) ? 0.1 : 0.9, eyes: 0.1, ears: 0.1 });
      var mm = ctx.computeMetrics(kps, hints);
      ctx.addFunctionalMetrics(mm, pk, kps);
      p[pk] = { metrics: mm, sideView: true };
    });
    return p;
  }
  sex(null); ranges({});
  ctx.phases = phasesFrom({ facing: 1 });
  var iss = ctx.detectIssues();
  eq('computeMetrics -> detectIssues, nose missed, hint: torso clear', iss.torsoPosition.detected, false);
  ctx.phases = phasesFrom(undefined);
  iss = ctx.detectIssues();
  eq('computeMetrics -> detectIssues, nose missed, no hint: the old flip (too upright)', [iss.torsoPosition.detected, iss.torsoPosition.cueKey], [true, 'torsoUpright']);
  ctx.phases = {};
}

// ── 9. reference-data/index.html keeps copies of this maths: they must agree ──
var REF_HTML = fs.readFileSync(path.join(__dirname, '..', 'reference-data', 'index.html'), 'utf8');
// The source of a top-level `function name(...) {...}` in the page, by brace matching.
function extractFn(src, name) {
  var start = src.indexOf('\nfunction ' + name + '(');
  if (start < 0) throw new Error('reference-data has no function ' + name);
  var i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start + 1, i + 1);
  }
  throw new Error('unbalanced function ' + name);
}
var refCtx = { console: console, MIN_CONF: 0.25 };
vm.createContext(refCtx);
['calcAngle', 'facingDir', 'computeMetrics'].forEach(function (n) {
  vm.runInContext(extractFn(REF_HTML, n), refCtx, { filename: 'reference-data#' + n });
});
function refParityChecks() {
  var poses = {
    'facing right': sidePose({ dir: 1 }),
    'facing left': sidePose({ dir: -1, lean: 6, lFoot: -0.1, rFoot: 0.5 }),
    'facing right, nose missed': sidePose({ dir: 1, nose: 0.1 }),
    'facing left, nose missed': sidePose({ dir: -1, nose: 0.1 }),
    'facing right, no head': sidePose({ dir: 1, nose: 0.1, eyes: 0.1, ears: 0.1 })
  };
  Object.keys(poses).forEach(function (k) {
    eq('reference-data computeMetrics matches, ' + k, JSON.stringify(refCtx.computeMetrics(poses[k])), JSON.stringify(ctx.computeMetrics(poses[k])));
  });
}

try {
  rangeChecks();
  angleChecks();
  computeMetricsChecks();
  refParityChecks();
} catch (e) {
  console.log('  FAIL threw: ' + (e && e.stack || e));
  process.exit(1);
}
console.log('gait-metrics: ' + (checks - failures) + ' of ' + checks + ' checks passed');
if (failures) process.exit(1);
