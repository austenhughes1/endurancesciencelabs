// ════════════════════════════════════════════════════════════════
// esformlab/gait-metrics.test.js
//
// Checks of the measuring code under the report: the reference-range
// lookups in gait-data.js (getRange, getRangeStats, getCombinedStats,
// getPooledStats, positionLabel) and the per-frame maths in gait-engine.js
// (calcAngle, computeMetrics, computeFrontBackMetrics, eflClipRoll,
// addFunctionalMetrics, isSideView, drawPose), plus the copies of that maths
// kept in reference-data/index.html and that page's save vetting and
// wrong-view warning. Run with plain node:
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
  eq('defaults: getRange falls back', ctx.getRange('mid', 'trunk'), { green: [5, 20], warn: [-10, 30], source: 'default', n: 0 });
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

  // getCombinedStats: combined doc first, else the selected sex, else defaults; scope names which
  ranges({ combined: { arm_drive: { nearElbow: robust(85, 10) } }, male: { arm_drive: { nearElbow: robust(70, 5) } } });
  eq('getCombinedStats: combined doc', ctx.getCombinedStats('arm_drive', 'nearElbow'), { mean: 85, sd: 10, source: 'live', n: 12, scope: 'combined' });
  ranges({ combined: { arm_drive: { nearElbow: classical(84, 9) } } });
  eq('getCombinedStats: combined classical stats', ctx.getCombinedStats('arm_drive', 'nearElbow'), { mean: 84, sd: 9, source: 'live', n: 12, scope: 'combined' });
  ranges({ male: { arm_drive: { nearElbow: robust(70, 5) } } });
  eq('getCombinedStats: no combined doc -> selected sex', ctx.getCombinedStats('arm_drive', 'nearElbow'), { mean: 70, sd: 5, source: 'live', n: 12, scope: 'male' });
  ranges({});
  eq('getCombinedStats: nothing live -> defaults', ctx.getCombinedStats('arm_drive', 'nearElbow'), { mean: 80, sd: 20, source: 'default', n: 0, scope: 'default' });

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
  // A pooled entry is reliable from MIN_N sessions, not MIN_N values (both feet of a session
  // are two values). Older docs have no `sessions`: n values pooled from two phases are read
  // as the fewest sessions they could come from, ceil(n / 2).
  ranges({ female: { pooled: { leadFoot: Object.assign(robust(0.2, 0.06, 6), { sessions: 3 }) } } });
  eq('getPooledStats: 6 values from 3 sessions -> defaults', ctx.getPooledStats('leadFoot').source, 'default');
  ranges({ female: { pooled: { leadFoot: robust(0.2, 0.06, 6) } } });
  eq('getPooledStats: old doc, 6 pooled values (3 sessions at least) -> defaults', ctx.getPooledStats('leadFoot').source, 'default');
  ranges({ female: { pooled: { leadFoot: robust(0.2, 0.06, 9) } } });
  eq('getPooledStats: old doc, 9 pooled values (5 sessions at least) -> live', ctx.getPooledStats('leadFoot'), { mean: 0.2, sd: 0.06, source: 'live', scope: 'female', n: 9 });
  ranges({ female: { pooled: { leadFoot: Object.assign(robust(0.2, 0.06, 7), { sessions: 5 }) } } });
  eq('getPooledStats: 7 values from 5 sessions -> live', [ctx.getPooledStats('leadFoot').source, ctx.getPooledStats('leadFoot').n], ['live', 7]);
  sex(null);
  ranges({ combined: { pooled: { leadFoot: Object.assign(robust(0.2, 0.06, 8), { sessions: 4 }) } } });
  eq('getPooledStats: combined, 8 values from 4 sessions -> defaults', ctx.getPooledStats('leadFoot').scope, 'default');
  ranges({ combined: { arm_drive: { nearElbow: Object.assign(robust(85, 10, 5), { sessions: 5 }) } } });
  eq('getCombinedStats: 5 sessions -> combined', ctx.getCombinedStats('arm_drive', 'nearElbow').scope, 'combined');
  ranges({ combined: { arm_drive: { nearElbow: Object.assign(robust(85, 10, 6), { sessions: 4 }) } } });
  eq('getCombinedStats: 4 sessions -> defaults', ctx.getCombinedStats('arm_drive', 'nearElbow').scope, 'default');

  // The foot-strike leadFoot row (label, band, bell curve) uses the baseline overstriding is
  // graded on, so "Above range" there is exactly a mild-or-worse overstriding grade.
  function footRow(pk) { var r = ctx.getRange(pk, 'leadFoot'), st = ctx.getRangeStats(pk, 'leadFoot'); return { green: r.green, warn: r.warn, source: r.source, n: r.n, mean: st.mean, sd: st.sd, statSource: st.source }; }
  function bandNear(label, got, mean, sd) {
    near(label + ': green low', got.green[0], mean - sd, 1e-9); near(label + ': green high', got.green[1], mean + sd, 1e-9);
    near(label + ': warn low', got.warn[0], mean - 2 * sd, 1e-9); near(label + ': warn high', got.warn[1], mean + 2 * sd, 1e-9);
    near(label + ': bell mean', got.mean, mean, 1e-9); near(label + ': bell SD', got.sd, sd, 1e-9);
  }
  sex(null); ranges({ combined: { pooled: { leadFoot: robust(0.25, 0.08) } } });
  var fr = footRow('l_foot');
  bandNear('foot-strike row, no sex, combined pooled', fr, 0.25, 0.08);
  eq('foot-strike row, no sex, combined pooled: live, n', [fr.source, fr.statSource, fr.n], ['live', 'live', 12]);
  eq('foot-strike row, no sex: 0.32 (z 0.9, clear) within range', ctx.positionLabel(0.32, 'leadFoot', 'l_foot'), 'Within range');
  eq('foot-strike row, no sex: 0.34 (z 1.1, mild) above range', ctx.positionLabel(0.34, 'leadFoot', 'r_foot'), 'Above range');
  // the label and the overstriding grade agree, value by value, for each baseline
  function agree(label) {
    var bad = [];
    for (var v = -0.2; v <= 0.6; v += 0.013) {
      ctx.phases = { l_foot: { metrics: { leadFoot: v }, sideView: true }, r_foot: { metrics: { leadFoot: v }, sideView: true } };
      var graded = ctx.detectIssues().overstriding.detected;
      if ((ctx.positionLabel(v, 'leadFoot', 'l_foot') === 'Above range') !== graded) bad.push(+v.toFixed(3));
    }
    ctx.phases = {};
    eq(label, bad, []);
  }
  agree('foot-strike row and overstriding agree: no sex, combined pooled');
  sex('male'); ranges({ male: { l_foot: { leadFoot: robust(0.1, 0.05) }, pooled: { leadFoot: robust(0.22, 0.07) } } });
  bandNear('foot-strike row, male: the pooled baseline, not the l_foot entry', footRow('l_foot'), 0.22, 0.07);
  agree('foot-strike row and overstriding agree: male pooled beside a different l_foot entry');
  ranges({ male: { l_foot: { leadFoot: robust(0.2, 0.06, 8) } } });
  bandNear('foot-strike row, male, per-phase only: the same per-phase fallback as the grade', footRow('r_foot'), 0.2, 0.06);
  sex(null); ranges({});
  fr = footRow('l_foot');
  bandNear('foot-strike row, nothing live: default mean 0.05, SD 0.15', fr, 0.05, 0.15);
  eq('foot-strike row, nothing live: source default', [fr.source, fr.statSource, fr.n], ['default', 'default', 0]);
  eq('foot-strike row, nothing live: 0.25 is above range (mild starts at 0.20)', ctx.positionLabel(0.25, 'leadFoot', 'l_foot'), 'Above range');
  eq('foot-strike row, nothing live: 0.15 within range', ctx.positionLabel(0.15, 'leadFoot', 'l_foot'), 'Within range');
  agree('foot-strike row and overstriding agree: defaults');
  sex('male'); ranges({ male: { l_foot: { trunk: robust(9, 3) }, mid: { leadFoot: robust(0.4, 0.1) } }, combined: { pooled: { leadFoot: robust(0.25, 0.08) } } });
  eq('other rows keep their own ranges: trunk at l_foot', ctx.getRangeStats('l_foot', 'trunk'), { mean: 9, sd: 3, source: 'live', n: 12 });
  eq('other rows keep their own ranges: leadFoot outside foot strike', ctx.getRangeStats('mid', 'leadFoot'), { mean: 0.4, sd: 0.1, source: 'live', n: 12 });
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

// ── 4. computeFrontBackMetrics: hip drop, knee valgus (FPPA), wrist crossing ──
// A made-up front- or back-view runner in mid-stance. drop = pelvic obliquity in degrees
// (+ = left hip lower); lean = sideways trunk lean in degrees (+ = shoulders toward image
// +x); tilt = camera roll in degrees (the whole picture turned, + = clockwise on screen);
// kneeIn = stance knee's medial offset in px; lCross/rCross = wrist crossing as a fraction
// of shoulder width. In a back view the runner's left is on the image left.
function fbPose(o) {
  o = o || {};
  var view = o.view || 'back', sL = view === 'back' ? -1 : 1;
  var drop = (o.drop || 0) * D2R, lean = (o.lean || 0) * D2R, tilt = (o.tilt || 0) * D2R;
  var stance = o.stance || 'left', kneeIn = o.kneeIn || 0, T = 200;
  var pts = {};
  pts.lHi = [sL * 40 * Math.cos(drop), 40 * Math.sin(drop)];
  pts.rHi = [-sL * 40 * Math.cos(drop), -40 * Math.sin(drop)];
  var shM = [T * Math.sin(lean), -T * Math.cos(lean)], latV = [Math.cos(lean), Math.sin(lean)];
  pts.lSh = [shM[0] + sL * 60 * latV[0], shM[1] + sL * 60 * latV[1]];
  pts.rSh = [shM[0] - sL * 60 * latV[0], shM[1] - sL * 60 * latV[1]];
  pts.nose = [shM[0], shM[1] - 60];
  function leg(side, hip) {
    var st = side === stance, medial = side === 'l' ? -sL : sL;
    pts[side + 'Kn'] = [hip[0] + (st ? medial * kneeIn : 0), hip[1] + (st ? 200 : 170)];
    pts[side + 'An'] = [hip[0], hip[1] + (st ? 400 : 330)];
  }
  stance = stance === 'left' ? 'l' : 'r';
  leg('l', pts.lHi); leg('r', pts.rHi);
  // wrists: + crossing = toward the runner's other side; 0 = by the hip on their own side
  var lc = o.lCross || 0, rc = o.rCross || 0;
  pts.lWr = [shM[0] + (lc > 0 ? -sL * lc * 120 : sL * 50), shM[1] + 110];
  pts.rWr = [shM[0] + (rc > 0 ? sL * rc * 120 : -sL * 50), shM[1] + 110];
  pts.lEl = [pts.lSh[0] + sL * 10, pts.lSh[1] + 70]; pts.rEl = [pts.rSh[0] - sL * 10, pts.rSh[1] + 70];
  var c = Math.cos(tilt), s = Math.sin(tilt);
  function place(p, score) { return kp(500 + p[0] * c - p[1] * s, 500 + p[0] * s + p[1] * c, score); }
  var k = [];
  k[0] = place(pts.nose); k[1] = place(pts.nose); k[2] = place(pts.nose); k[3] = place(pts.nose); k[4] = place(pts.nose);
  k[5] = place(pts.lSh); k[6] = place(pts.rSh); k[7] = place(pts.lEl); k[8] = place(pts.rEl);
  k[9] = place(pts.lWr, o.wristScore); k[10] = place(pts.rWr, o.wristScore);
  k[11] = place(pts.lHi); k[12] = place(pts.rHi); k[13] = place(pts.lKn); k[14] = place(pts.rKn);
  k[15] = place(pts.lAn); k[16] = place(pts.rAn);
  return k;
}
// The clip roll as P3's hintsFor defines it, for one pose: atan2(shM.x - hiM.x, hiM.y - shM.y).
function bodyTilt(k) {
  var shM = { x: (k[5].x + k[6].x) / 2, y: (k[5].y + k[6].y) / 2 }, hiM = { x: (k[11].x + k[12].x) / 2, y: (k[11].y + k[12].y) / 2 };
  return Math.atan2(shM.x - hiM.x, hiM.y - shM.y) / D2R;
}
function frontBackChecks() {
  var fbm = ctx.computeFrontBackMetrics;
  // hip drop: trunk-relative (no roll) vs tilt-corrected (roll given)
  var cases = [
    // [label, pose, trunk-relative value, tilt-corrected value]
    ['back, drop 5 only', { drop: 5 }, 5, 5],
    ['back, lean 5 only', { lean: 5 }, 5, 0],
    ['back, drop 5 + lean 5 toward the raised hip', { drop: 5, lean: 5 }, 10, 5],
    ['back, drop 4 + lean 4 toward the dropped side', { drop: 4, lean: -4 }, 0, 4],
    ['front, drop 5 + lean 5 toward the dropped side', { view: 'front', drop: 5, lean: 5 }, 0, 5],
    ['front, drop 8 only', { view: 'front', drop: 8 }, 8, 8]
  ];
  cases.forEach(function (cs) {
    var k = fbPose(cs[1]);
    var t = fbm(k), r = fbm(k, { roll: 0 });
    near('hip drop, ' + cs[0] + ': trunk-relative', t.hipDropDeg, cs[2], 1e-6);
    eq('hip drop, ' + cs[0] + ': trunk reference named', t.hipDropRef, 'trunk');
    near('hip drop, ' + cs[0] + ': tilt-corrected', r.hipDropDeg, cs[3], 1e-6);
    eq('hip drop, ' + cs[0] + ': tilt-corrected reference named', r.hipDropRef, 'tilt-corrected');
  });
  // camera tilt only: both references cancel it, given the clip's roll
  [[{ drop: 5, tilt: 7 }, 5], [{ drop: 0, tilt: -9 }, 0], [{ view: 'front', drop: 6, tilt: 12 }, 6]].forEach(function (cs) {
    var k = fbPose(cs[0]), roll = bodyTilt(k);
    near('hip drop, tilt ' + cs[0].tilt + ': the roll is the tilt', roll, cs[0].tilt, 1e-6);
    near('hip drop, tilt ' + cs[0].tilt + ', no roll: trunk cancels tilt', fbm(k).hipDropDeg, cs[1], 1e-6);
    near('hip drop, tilt ' + cs[0].tilt + ', roll given: cancels tilt', fbm(k, { roll: roll }).hipDropDeg, cs[1], 1e-6);
  });
  // tilt and lean together: only the roll correction removes both
  var both = fbPose({ drop: 5, lean: 5, tilt: 8 });
  near('hip drop, tilt 8 + lean 5 + drop 5: tilt-corrected', fbm(both, { roll: 8 }).hipDropDeg, 5, 1e-6);
  near('hip drop, tilt 8 + lean 5 + drop 5: trunk-relative adds the lean', fbm(both).hipDropDeg, 10, 1e-6);
  // a non-finite roll is ignored
  eq('hip drop, roll NaN: trunk reference', fbm(fbPose({ drop: 5 }), { roll: NaN }).hipDropRef, 'trunk');
  eq('hip drop, roll null: trunk reference', fbm(fbPose({ drop: 5 }), { roll: null }).hipDropRef, 'trunk');
  // a frame whose own body tilt is more than 10 deg off the clip's roll (the camera rolled
  // at that moment) keeps the trunk reference; up to 10 deg counts as the runner's lean
  function refAndDeg(o, roll) { var r = fbm(fbPose(o), { roll: roll }); return [r.hipDropRef, +r.hipDropDeg.toFixed(6)]; }
  eq('hip drop, camera rolled 12 deg past the clip roll: trunk reference', refAndDeg({ drop: 5, tilt: 12 }, 0), ['trunk', 5]);
  eq('hip drop, camera rolled 10.1 deg: trunk reference', refAndDeg({ drop: 5, tilt: 10.1 }, 0), ['trunk', 5]);
  eq('hip drop, lean 9.9 deg: still tilt-corrected', refAndDeg({ drop: 5, lean: 9.9 }, 0), ['tilt-corrected', 5]);
  eq('hip drop, lean 8 toward the raised hip on a tilted camera: tilt-corrected', refAndDeg({ drop: 5, lean: 8, tilt: -6 }, -6), ['tilt-corrected', 5]);
  eq('hip drop, lean 5 + camera rolled 7 more: trunk reference adds the lean', refAndDeg({ drop: 5, lean: 5, tilt: 7 }, 0), ['trunk', 10]);
  eq('hip drop, frame tilt 179 vs roll -179: 2 deg apart across the wrap, tilt-corrected', refAndDeg({ drop: 5, tilt: 179 }, -179), ['tilt-corrected', 7]);

  // eflClipRoll: the clip's roll from its runner's poses
  function tilted(list) { return list.map(function (t) { return fbPose({ tilt: t }); }); }
  var ten = [0, 1, -1, 2, -2, 3, 1, 0, 2, 1];
  near('eflClipRoll: median body tilt', ctx.eflClipRoll(tilted(ten.map(function (t) { return t + 4; }))), 5, 1e-9);
  near('eflClipRoll: even count averages the middle two', ctx.eflClipRoll(tilted([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])), 5.5, 1e-9);
  eq('eflClipRoll: fewer than 10 poses -> null', ctx.eflClipRoll(tilted(ten.slice(0, 9))), null);
  var weak = tilted(ten); weak[0][5].score = 0.29;
  eq('eflClipRoll: a pose with a shoulder under 0.3 does not count', ctx.eflClipRoll(weak), null);
  eq('eflClipRoll: empty or missing list -> null', [ctx.eflClipRoll([]), ctx.eflClipRoll(null), ctx.eflClipRoll(undefined)], [null, null, null]);
  near('eflClipRoll: null entries skipped', ctx.eflClipRoll([null].concat(tilted(ten))), 1, 1e-9);
  var steady = []; for (var i = 0; i < 20; i++) steady.push(i % 2 ? 2 : -2);
  steady[0] = 25;
  near('eflClipRoll: one stray pose in 20 does not cancel the roll', ctx.eflClipRoll(tilted(steady)), 2, 1e-9);
  var moving = steady.slice(); moving[1] = 25; moving[2] = -25;
  eq('eflClipRoll: a tenth or more of the poses over 10 deg off -> camera rolls -> null', ctx.eflClipRoll(tilted(moving)), null);
  var swaying = []; for (i = 0; i < 30; i++) swaying.push(15 * Math.sin(i / 3));
  eq('eflClipRoll: a camera swaying +/-15 deg -> null', ctx.eflClipRoll(tilted(swaying)), null);
  near('eflBodyTilt: the tilt of the body axis', ctx.eflBodyTilt(fbPose({ tilt: -7 }), 0.3), -7, 1e-9);
  eq('eflBodyTilt: missing hip -> null', ctx.eflBodyTilt((function () { var k = fbPose({}); k[11].score = 0.2; return k; })(), 0.3), null);
  // legacy signed ratio follows the same reference: + = left hip lower
  ok('hip drop sign, left hip lower: positive', fbm(fbPose({ drop: 5 }), { roll: 0 }).hipDrop > 0);
  ok('hip drop sign, right hip lower: negative', fbm(fbPose({ drop: -5 }), { roll: 0 }).hipDrop < 0);
  ok('hip drop sign, front view, left hip lower: positive', fbm(fbPose({ view: 'front', drop: 5 })).hipDrop > 0);
  var leanOnly = fbm(fbPose({ drop: 2, lean: -6 }), { roll: 0 });
  ok('hip drop sign, lean the other way does not flip the tilt-corrected sign', leanOnly.hipDrop > 0, leanOnly.hipDrop);
  near('hip drop: hipDropAbs is |hipDrop|', leanOnly.hipDropAbs, Math.abs(leanOnly.hipDrop), 1e-12);
  // no hips: nothing measured, no reference
  var noHip = fbPose({ drop: 5 }); noHip[12].score = 0.1;
  var nh = fbm(noHip, { roll: 0 });
  eq('hip drop, a hip missing: not measured', [nh.hipDropDeg, nh.hipDrop, nh.hipDropRef], [null, null, null]);

  // knee valgus (FPPA): + = knee medial of the hip-ankle line, same sign front and back, tilt-proof
  var dev = 2 * Math.atan(20 / 200) / D2R;
  ['back', 'front'].forEach(function (view) {
    var v = fbm(fbPose({ view: view, stance: 'left', kneeIn: 20 }));
    eq('FPPA, ' + view + ', left stance found', v.stanceSide, 'left');
    near('FPPA, ' + view + ', knee 20 px medial: + valgus', v.lKneeValgusDeg, dev, 1e-6);
    eq('FPPA, ' + view + ', left stance: no right reading', v.rKneeValgusDeg, null);
    near('FPPA, ' + view + ', knee 20 px lateral: - (varus)', fbm(fbPose({ view: view, stance: 'left', kneeIn: -20 })).lKneeValgusDeg, -dev, 1e-6);
    var rv = fbm(fbPose({ view: view, stance: 'right', kneeIn: 20, tilt: 15 }));
    eq('FPPA, ' + view + ', right stance found (tilted 15)', rv.stanceSide, 'right');
    near('FPPA, ' + view + ', right knee medial, tilted 15: same value', rv.rKneeValgusDeg, dev, 1e-6);
    ok('FPPA, ' + view + ': legacy ratio positive when medial', rv.rKneeValgus > 0);
  });

  // wrist crossing: fraction of shoulder width past the midline, same front and back, tilt-proof
  ['back', 'front'].forEach(function (view) {
    var w = fbm(fbPose({ view: view, lCross: 0.2 }));
    near('wrists, ' + view + ', left crosses 0.2', w.lWristCross, 0.2, 1e-9);
    eq('wrists, ' + view + ', right on its own side: 0', w.rWristCross, 0);
    w = fbm(fbPose({ view: view, rCross: 0.12, tilt: -10 }));
    near('wrists, ' + view + ', right crosses 0.12 (tilted -10)', w.rWristCross, 0.12, 1e-9);
    eq('wrists, ' + view + ', left on its own side: 0', w.lWristCross, 0);
  });
  var lowWr = fbm(fbPose({ lCross: 0.3, wristScore: 0.1 }));
  eq('wrists, low-scored wrists: null, not 0', [lowWr.lWristCross, lowWr.rWristCross], [null, null]);
  near('avgConfidence: mean keypoint score', fbm(fbPose({})).avgConfidence, 0.9, 1e-9);

  // End to end, no front clip: a healthy 5 deg drop with 5 deg lean toward the raised hip.
  sex('male'); ranges({});
  run('eflNoFront = true;');
  function backPhases(hints) {
    return {
      mid_back_l: { frontBackMetrics: fbm(fbPose({ drop: 5, lean: 5, stance: 'left' }), hints) },
      mid_back_r: { frontBackMetrics: fbm(fbPose({ drop: -5, lean: -5, stance: 'right' }), hints) }
    };
  }
  ctx.phases = backPhases(undefined);
  var hd = ctx.detectIssues().hipDrop;
  eq('hip drop -> detectIssues, trunk reference: lean pushes 5 deg to a mild 10', [hd.severity, hd.sideSev], ['mild', { L: 'mild', R: 'mild' }]);
  ctx.phases = backPhases({ roll: 0 });
  hd = ctx.detectIssues().hipDrop;
  eq('hip drop -> detectIssues, tilt-corrected: clear', [hd.detected, hd.severity], [false, null]);
  run('eflNoFront = false;');
  ctx.phases = {}; sex(null);
}

// ── 5. addFunctionalMetrics: lead, trail, stance and near-arm values ──
function functionalChecks() {
  function fm(pk, k) { var m = ctx.computeMetrics(k); ctx.addFunctionalMetrics(m, pk, k); return m; }
  var k = sidePose({ dir: 1 });
  var m = fm('l_foot', k);
  eq('l_foot: left leg leads', [m.leadSide, m.trailSide], ['L', 'R']);
  eq('l_foot: lead values are the left leg\'s', [m.leadKnee, m.leadHip, m.leadFoot], [m.lKnee, m.lHip, m.lFoot]);
  eq('l_foot: no trail hip', 'trailHip' in m, false);
  m = fm('r_foot', k);
  eq('r_foot: right leg leads', [m.leadSide, m.trailSide], ['R', 'L']);
  eq('r_foot: lead values are the right leg\'s', [m.leadKnee, m.leadHip, m.leadFoot], [m.rKnee, m.rHip, m.rFoot]);
  m = fm('l_toe', k);
  eq('l_toe: left leg pushes off (trail), right swings (lead)', [m.leadSide, m.trailSide, m.leadHip, m.trailHip], ['R', 'L', m.rHip, m.lHip]);
  eq('l_toe: no lead foot or knee', ['leadFoot' in m, 'leadKnee' in m], [false, false]);
  m = fm('r_toe', k);
  eq('r_toe: right leg pushes off', [m.leadSide, m.trailSide, m.leadHip, m.trailHip], ['L', 'R', m.lHip, m.rHip]);
  m = fm('mid', k);
  eq('mid: the lower ankle is the stance leg (left here)', [m.plantSide, m.plantKnee, m.plantHip], ['L', m.lKnee, m.lHip]);
  var k2 = sidePose({ dir: 1 }); k2[16].y += 40;
  m = fm('mid', k2);
  eq('mid: right ankle lower -> right stance', [m.plantSide, m.plantKnee, m.plantHip], ['R', m.rKnee, m.rHip]);
  // near arm: the arm whose keypoints score higher
  var k3 = sidePose({ dir: 1 }); [6, 8, 10].forEach(function (i) { k3[i].score = 0.5; }); [5, 7, 9].forEach(function (i) { k3[i].score = 0.95; });
  m = fm('l_toe', k3);
  eq('near elbow: the better-seen left arm', [m.nearElbowSide, m.nearElbow], ['L', m.lElbow]);
  [5, 7, 9].forEach(function (i) { k3[i].score = 0.4; });
  m = fm('l_toe', k3);
  eq('near elbow: the better-seen right arm', [m.nearElbowSide, m.nearElbow], ['R', m.rElbow]);
  eq('metricSideLabel: lead hip', ctx.metricSideLabel('leadHip', fm('l_toe', k)), ' (R)');
  eq('metricSideLabel: trail hip', ctx.metricSideLabel('trailHip', fm('l_toe', k)), ' (L)');
  eq('metricSideLabel: stance knee', ctx.metricSideLabel('plantKnee', fm('mid', k)), ' (L)');
  eq('metricSideLabel: trunk has none', ctx.metricSideLabel('trunk', fm('mid', k)), '');
  var none = {}; ctx.addFunctionalMetrics(none, 'l_foot', null);
  eq('addFunctionalMetrics: no keypoints, no change', JSON.stringify(none), '{}');

  // trail hip at toe-off: thigh behind the trunk, so more extension = a smaller angle
  function toeOff(thighBehindDeg) {
    var kk = sidePose({ dir: 1, lean: 8 });
    var hip = { x: 500, y: 600 }, a = thighBehindDeg * D2R;
    kk[5] = kp((kk[5].x + kk[6].x) / 2, kk[5].y); // left shoulder on the trunk line
    kk[11] = kp(hip.x, hip.y); kk[12] = kp(hip.x, hip.y);
    kk[13] = kp(hip.x - 180 * Math.sin(a), hip.y + 180 * Math.cos(a));
    kk[15] = kp(hip.x - 360 * Math.sin(a), hip.y + 360 * Math.cos(a) - 30);
    return fm('l_toe', kk).trailHip;
  }
  near('trail hip, thigh 16 deg behind vertical, 8 deg lean: 172', toeOff(16), 172, 1e-6);
  near('trail hip, thigh 24 deg behind vertical: 164 (more extension, smaller)', toeOff(24), 164, 1e-6);
}

// ── 6. isSideView and drawPose's overlay choice ──
// A torso seen at some yaw: shoulders shW and hips hipW apart (px, along the image x
// axis before roll), torso T px, turned by roll degrees.
function torsoPose(shW, hipW, T, roll) {
  var r = (roll || 0) * D2R, c = Math.cos(r), s = Math.sin(r);
  function place(x, y) { return kp(400 + x * c - y * s, 400 + x * s + y * c); }
  var k = [];
  for (var i = 0; i < 17; i++) k[i] = place(0, -T - 40);
  k[5] = place(-shW / 2, -T); k[6] = place(shW / 2, -T);
  k[11] = place(-hipW / 2, 0); k[12] = place(hipW / 2, 0);
  k[13] = place(-hipW / 2, 180); k[14] = place(hipW / 2, 180); k[15] = place(-hipW / 2, 360); k[16] = place(hipW / 2, 360);
  return k;
}
function fakeCanvas() {
  var texts = [];
  var c = { texts: texts, fillText: function (t) { texts.push(String(t)); }, measureText: function (t) { return { width: String(t).length * 8 }; } };
  ['save', 'restore', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'arc', 'fill', 'closePath', 'setLineDash', 'roundRect', 'rect'].forEach(function (n) { c[n] = function () {}; });
  return c;
}
var OVERLAY_ONLY = 'Front/back view -- pose overlay only';
function sideViewChecks() {
  var side = sidePose({ dir: 1 }), back = fbPose({}), front = fbPose({ view: 'front' });
  eq('isSideView: side pose', ctx.isSideView(side), true);
  eq('isSideView: side pose facing left', ctx.isSideView(sidePose({ dir: -1 })), true);
  eq('isSideView: back pose', ctx.isSideView(back), false);
  eq('isSideView: front pose', ctx.isSideView(front), false);
  eq('isSideView: back pose, camera tilted 30', ctx.isSideView(fbPose({ tilt: 30 })), false);
  // the old test (hip x spread / torso height < 0.7) passed these frontal poses
  eq('isSideView: frontal, hips 0.5 torso apart (old test said side)', ctx.isSideView(torsoPose(140, 100, 200)), false);
  eq('isSideView: frontal, hips 0.35 torso apart (old test said side)', ctx.isSideView(torsoPose(130, 70, 200)), false);
  eq('isSideView: side with some torso rotation', ctx.isSideView(torsoPose(60, 20, 200)), true);
  eq('isSideView: side with a lot of shoulder rotation', ctx.isSideView(torsoPose(140, 20, 200)), true);
  eq('isSideView: three-quarter view (shoulders 0.45, hips 0.25 torso)', ctx.isSideView(torsoPose(90, 50, 200)), true);
  eq('isSideView: just under the threshold', ctx.isSideView(torsoPose(110, 79, 200)), true);
  eq('isSideView: just over the threshold', ctx.isSideView(torsoPose(110, 81, 200)), false);
  eq('isSideView: roll does not change the answer', [ctx.isSideView(torsoPose(110, 79, 200, 40)), ctx.isSideView(torsoPose(110, 81, 200, -40))], [true, false]);
  var noHip = fbPose({}); noHip[11].score = 0.1;
  eq('isSideView: a hip missing -> can\'t tell -> side', ctx.isSideView(noHip), true);
  var noSh = fbPose({}); noSh[6].score = 0.1;
  eq('isSideView: a shoulder missing -> can\'t tell -> side', ctx.isSideView(noSh), true);
  eq('isSideView: zero torso length -> side', ctx.isSideView(torsoPose(110, 80, 0)), true);
  eq('isSideView: empty pose -> side', ctx.isSideView([]), true);

  // drawPose: opts.view decides; without it, isSideView
  function draw(kps, opts) { var c = fakeCanvas(); ctx.drawPose(c, kps, 800, 600, opts); return c.texts; }
  var t = draw(side);
  ok('drawPose, side pose, no view: angle labels', t.some(function (x) { return /°$/.test(x); }) && t.indexOf(OVERLAY_ONLY) < 0, t);
  eq('drawPose, back pose, no view: overlay-only note', draw(back), [OVERLAY_ONLY]);
  eq('drawPose, side pose in a front/back clip: overlay-only note', [draw(side, { view: 'front' }), draw(side, { view: 'back' })], [[OVERLAY_ONLY], [OVERLAY_ONLY]]);
  t = draw(side, { view: 'side' });
  ok('drawPose, side pose in the side clip: angle labels', t.some(function (x) { return /°$/.test(x); }) && t.indexOf(OVERLAY_ONLY) < 0, t);
  // a side-clip frame the page calls "Side view required" (isSideView false) gets no angles
  eq('drawPose, frontal-looking pose in the side clip: no angles, not-a-side-view note', [ctx.isSideView(back), draw(back, { view: 'side' })],
    [false, ['Not a side view -- pose overlay only']]);
  eq('drawPose, an unknown view falls back to isSideView', draw(back, { view: 'diagonal' }), [OVERLAY_ONLY]);
  // admin/overlay/ options: angles:false draws no labels at all; note:false keeps angles but drops the caption
  eq('drawPose, angles:false on a side pose: no text', draw(side, { view: 'side', angles: false }), []);
  eq('drawPose, note:false on a front clip: no caption', draw(side, { view: 'front', note: false }), []);
  eq('drawPose, note:false on a frontal pose in the side clip: no caption', draw(back, { view: 'side', note: false }), []);
  ok('drawPose, note:false keeps side angles', draw(side, { view: 'side', note: false }).some(function (x) { return /°$/.test(x); }));
}

// ── 7. reference-data/index.html keeps copies of this maths: they must agree ──
var REF_HTML = fs.readFileSync(path.join(__dirname, '..', 'reference-data', 'index.html'), 'utf8');
// The source of a top-level `function name(...) {...}` (or `async function`) in the page, by brace matching.
function extractFn(src, name) {
  var start = src.indexOf('\nfunction ' + name + '(');
  if (start < 0) start = src.indexOf('\nasync function ' + name + '(');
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
['calcAngle', 'facingDir', 'computeMetrics', 'isSideView'].forEach(function (n) {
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
  var views = [sidePose({ dir: 1 }), fbPose({}), fbPose({ view: 'front', tilt: 20 }), torsoPose(110, 79, 200), torsoPose(110, 81, 200),
    torsoPose(140, 100, 200), torsoPose(90, 50, 200, -30), torsoPose(110, 80, 0), []];
  eq('reference-data isSideView matches on ' + views.length + ' poses', views.map(function (k) { return refCtx.isSideView(k); }),
    views.map(function (k) { return ctx.isSideView(k); }));
  // hip angles can't exceed 180, so neither may the reference tool's plausibility limits
  var plaus = REF_HTML.match(/const PLAUSIBILITY = \{([\s\S]*?)\n\};/);
  ok('reference-data: PLAUSIBILITY found', !!plaus);
  ['lHip', 'rHip', 'plantHip', 'leadHip', 'trailHip'].forEach(function (k) {
    var m = plaus && plaus[1].match(new RegExp('\\b' + k + ':\\s*\\{min:\\s*(\\d+),\\s*max:\\s*(\\d+)'));
    eq('reference-data: ' + k + ' plausible up to 180', m ? +m[2] : null, 180);
  });
  // foot strike is defined the same way in both tools: first FULL contact
  ['l_foot', 'r_foot'].forEach(function (key) {
    var line = REF_HTML.split('\n').filter(function (l) { return l.indexOf("{key:'" + key + "'") >= 0 && l.indexOf('guide:') >= 0; })[0] || '';
    var desc = (line.match(/desc:'([^']*)'/) || [])[1];
    var guideDesc = (line.match(/guide:\{title:'[^']*',\s*desc:'([^']*)'/) || [])[1];
    var def = run('PHASE_DEFS').find(function (d) { return d.key === key; });
    eq('reference-data ' + key + ' desc matches esFormLab', desc, def.desc);
    eq('reference-data ' + key + ' guide matches esFormLab', guideDesc, def.guide.desc);
    ok('reference-data ' + key + ': not "initial contact"', !/initial contact/i.test(line));
  });
  // the overstriding fallback in the thresholds table matches DEFAULTS.leadFoot
  var thr = REF_HTML.match(/leadFoot:\s*\{mean:\s*([\d.]+),\s*sd:\s*([\d.]+)\}/);
  sex(null); ranges({});
  var d = ctx.getPooledStats('leadFoot');
  eq('reference-data: THR_FALLBACK.leadFoot matches DEFAULTS', thr ? [+thr[1], +thr[2]] : null, [+d.mean.toFixed(4), +d.sd.toFixed(4)]);
  refRangeChecks();
}
// reference-data's computeRanges: an entry is reliable from MIN_N SESSIONS, and stores how
// many sessions it rests on; the pooled leadFoot (both feet of every session) counts each
// session once. Its thresholds table and esFormLab read those entries the same way.
function refRangeChecks() {
  var minN = REF_HTML.match(/\nconst MIN_N = (\d+);/), perS = REF_HTML.match(/\nconst POOLED_PER_SESSION = (\d+);/);
  eq('reference-data MIN_N matches esFormLab', minN ? +minN[1] : null, run('MIN_N'));
  eq('reference-data POOLED_PER_SESSION matches esFormLab', perS ? +perS[1] : null, run('EFL_POOLED_PER_SESSION'));
  var rc = { console: console, MIN_N: minN ? +minN[1] : 5, POOLED_PER_SESSION: perS ? +perS[1] : 2,
    PHASE_DEFS: ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid'].map(function (k) { return { key: k }; }),
    METRIC_ROWS: [{ key: 'trunk' }, { key: 'leadFoot' }, { key: 'nearElbow' }],
    THR_FALLBACK: { leadFoot: { mean: 0.05, sd: 0.15 } }, thresholdRanges: { male: null, female: null, combined: null } };
  vm.createContext(rc);
  ['computeRanges', 'refEntrySessions', 'thrLiveStats', 'thrPooledEntry', 'thrPooledStats'].forEach(function (n) {
    vm.runInContext(extractFn(REF_HTML, n), rc, { filename: 'reference-data#' + n });
  });
  // Made-up sessions: i-th runner's lead foot 0.10 + 0.02 i (left) and 0.12 + 0.02 i (right).
  function sess(count, o) {
    var out = [];
    for (var i = 0; i < count; i++) {
      var ph = { l_foot: { trunk: 8 + i, leadFoot: 0.1 + 0.02 * i }, l_toe: { nearElbow: 80 + i }, r_toe: { nearElbow: 84 + i } };
      if (!(o && o.leftOnly)) ph.r_foot = { trunk: 9 + i, leadFoot: 0.12 + 0.02 * i };
      out.push({ phases: ph });
    }
    return out;
  }
  function pick(e) { return e ? [e.n, e.sessions, e.reliable] : null; }
  var r3 = rc.computeRanges(sess(3));
  eq('computeRanges: 3 sessions, both feet: pooled 6 values, 3 sessions, not reliable', pick(r3.pooled.leadFoot), [6, 3, false]);
  eq('computeRanges: 3 sessions: per-phase entry', pick(r3.l_foot.leadFoot), [3, 3, false]);
  eq('computeRanges: 3 sessions: arm drive', pick(r3.arm_drive.nearElbow), [3, 3, false]);
  var r5 = rc.computeRanges(sess(5));
  eq('computeRanges: 5 sessions, both feet: pooled 10 values, 5 sessions, reliable', pick(r5.pooled.leadFoot), [10, 5, true]);
  eq('computeRanges: 5 sessions: per-phase entry', pick(r5.r_foot.trunk), [5, 5, true]);
  eq('computeRanges: 5 sessions: arm drive', pick(r5.arm_drive.nearElbow), [5, 5, true]);
  var r4 = rc.computeRanges(sess(4).concat(sess(1, { leftOnly: true })));
  eq('computeRanges: 4 with both feet + 1 left only: pooled 9 values, 5 sessions', pick(r4.pooled.leadFoot), [9, 5, true]);
  // esFormLab grades overstriding on these exactly when they rest on MIN_N sessions.
  sex('female'); ranges({ female: r3 });
  eq('esFormLab on computeRanges, 3 sessions: overstriding uses defaults', ctx.getPooledStats('leadFoot').source, 'default');
  ranges({ female: r5 });
  eq('esFormLab on computeRanges, 5 sessions: overstriding uses the pooled entry', [ctx.getPooledStats('leadFoot').source, ctx.getPooledStats('leadFoot').n], ['live', 10]);
  sex(null); ranges({ combined: r3 });
  eq('esFormLab on computeRanges, 3 sessions combined: defaults', ctx.getPooledStats('leadFoot').scope, 'default');
  // The thresholds table and esFormLab agree for new docs and old ones (no `sessions`).
  var strip = function (e) { var c = JSON.parse(JSON.stringify(e)); delete c.sessions; return c; };
  [['3 sessions', r3.pooled.leadFoot], ['5 sessions', r5.pooled.leadFoot], ['old doc, 6 values', strip(Object.assign({}, r5.pooled.leadFoot, { n: 6 }))],
    ['old doc, 10 values', strip(r5.pooled.leadFoot)]].forEach(function (c) {
    rc.thresholdRanges = { male: null, female: { pooled: { leadFoot: c[1] } }, combined: null };
    sex('female'); ranges({ female: { pooled: { leadFoot: c[1] } } });
    eq('reference-data thresholds and esFormLab agree, ' + c[0], rc.thrPooledStats('female', 'leadFoot').live, ctx.getPooledStats('leadFoot').source === 'live');
  });
  sex(null); ranges({});
}
// reference-data's save vetting: a phase whose frame failed isSideView has no functional
// metrics, so it blocks the save (an error, no "Save anyway") instead of saving without them.
async function refVetChecks() {
  var vctx = { console: console, METRIC_ROWS: [], PLAUSIBILITY: {}, selectedSex: null, isRelevant: function () { return true; },
    PHASE_DEFS: [{ key: 'l_foot', label: 'L foot strike' }, { key: 'r_foot', label: 'R foot strike' }, { key: 'mid', label: 'Mid-stance' }] };
  vm.createContext(vctx);
  vm.runInContext(extractFn(REF_HTML, 'vetSessionData'), vctx, { filename: 'reference-data#vetSessionData' });
  vctx.phases = { l_foot: { metrics: { trunk: 8 }, sideView: false }, r_foot: { metrics: { trunk: 8, leadFoot: 0.2 }, sideView: true }, mid: { metrics: { trunk: 8 } } };
  var v = await vctx.vetSessionData();
  eq('reference-data vetting: one error, for the phase that is not a side view', v.errors.length, 1);
  ok('reference-data vetting: the error names the phase and says why', /^"L foot strike": this frame doesn't look like a side view/.test(v.errors[0] || ''), v.errors);
  vctx.phases.l_foot.sideView = true;
  v = await vctx.vetSessionData();
  eq('reference-data vetting: every frame a side view -> no error', v.errors, []);
  // the scan judges the clip's view by the majority of its poses, not the first one
  ok('reference-data scan: no first-pose wrong-view warning', !/posesFound===1\s*&&\s*!isSideView/.test(REF_HTML));
  ok('reference-data scan: majority wrong-view warning', /samples\.filter\(s=>!isSideView\(s\.kps\)\)\.length\*2>samples\.length/.test(REF_HTML));
}

(async function () {
  try {
    rangeChecks();
    angleChecks();
    computeMetricsChecks();
    frontBackChecks();
    functionalChecks();
    sideViewChecks();
    refParityChecks();
    await refVetChecks();
  } catch (e) {
    console.log('  FAIL threw: ' + (e && e.stack || e));
    process.exit(1);
  }
  console.log('gait-metrics: ' + (checks - failures) + ' of ' + checks + ' checks passed');
  if (failures) process.exit(1);
})();
