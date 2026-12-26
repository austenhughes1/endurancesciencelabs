// ════════════════════════════════════════════════════════════════
// functions/esformlab-report-data.test.js
//
// The server PDFs (report-renderer.js, comparison-renderer.js) draw
// from functions/esformlab-report-data.js, a copy of the page's own
// tables and rules. This suite loads the page's files
// (esformlab/gait-data.js, gait-engine.js, report-render.js,
// saved-analyses.js) in a node vm and checks the copy says the same:
//   1. the tables: DEFAULTS, METRIC_BIO, PHASE_DEFS, SUMMARY_COL_ORDER,
//      METRIC_ROWS, PHASE_METRICS, MIN_N, REPORT_DATA, isRelevant;
//   2. the range helpers for every baseline (this sex's pooled data,
//      both sexes pooled, this sex per phase, defaults; reliable from
//      MIN_N sessions, old docs without `sessions`), including the
//      foot-strike leadFoot label against the page's overstriding grade;
//   3. which checks were measured, per side, and the side tag;
//   4. the issue clean-up and the Compare verdicts;
// then the server-only summaries ("Not measured", the headline, the
// reference-set lines that say what graded each check), the request's own
// text (side labels, the title, plain copies) and,
// when jspdf is installed in functions/, the PDFs themselves.
// Plain node, no npm install needed for 1-4:
//
//   node functions/esformlab-report-data.test.js
//
// Every measurement here is made up.
// ════════════════════════════════════════════════════════════════
"use strict";
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const S = require("./esformlab-report-data");

let failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log("  FAIL " + label + (extra !== undefined ? ": " + JSON.stringify(extra) : "")); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log("  FAIL " + label + ": got " + JSON.stringify(got) + ", want " + JSON.stringify(want)); }
}
// Many comparisons, one check: reports the first few mismatches.
function same(label, cases, a, b) {
  checks++;
  const bad = [];
  cases.forEach((c, i) => {
    const x = JSON.stringify(a(c, i)), y = JSON.stringify(b(c, i));
    if (x !== y) bad.push({ case: c, page: x, server: y });
  });
  if (bad.length) { failures++; console.log("  FAIL " + label + ": " + bad.length + " of " + cases.length + " differ, e.g. " + JSON.stringify(bad.slice(0, 2))); }
}

// ── the page's files in a vm ──
const ESF = path.join(__dirname, "..", "esformlab");
const page = { console, phases: {}, isViewingSaved: false, lastIssues: null,
  document: { getElementById: () => null, createElement: () => ({}) }, window: {} };
vm.createContext(page);
["gait-data.js", "gait-engine.js", "report-render.js", "saved-analyses.js"].forEach((f) => {
  vm.runInContext(fs.readFileSync(path.join(ESF, f), "utf8"), page, { filename: f });
});
const run = (code) => vm.runInContext(code, page);
const P = run("({MIN_N, DEFAULTS, METRIC_BIO, PHASE_DEFS, SUMMARY_COL_ORDER, METRIC_ROWS, PHASE_METRICS, REPORT_DATA, isRelevant})");
const json = (v) => JSON.parse(JSON.stringify(v));

// A seeded PRNG so failures reproduce.
let seed = 20261121;
function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }

// ── 1. tables ──
function tableChecks() {
  eq("MIN_N", S.MIN_N, P.MIN_N);
  eq("DEFAULTS", S.DEFAULTS, json(P.DEFAULTS));
  eq("METRIC_BIO", S.METRIC_BIO, json(P.METRIC_BIO));
  eq("PHASE_DEFS key/label/desc/videoKey", S.PHASE_DEFS,
    P.PHASE_DEFS.map((d) => ({ key: d.key, label: d.label, desc: d.desc, videoKey: d.videoKey })));
  eq("foot strike is first full contact", S.PHASE_DEFS[0].desc, "Left foot first fully contacts ground");
  eq("SUMMARY_COL_ORDER", S.SUMMARY_COL_ORDER, json(P.SUMMARY_COL_ORDER));
  eq("PHASE_METRICS", S.PHASE_METRICS, json(P.PHASE_METRICS));
  eq("REPORT_DATA", S.REPORT_DATA, json(P.REPORT_DATA));
  const vals = [-12.345, -0.5, -0.04, 0, 0.004, 0.25, 1.5, 7.25, 99.95, 172.6];
  eq("METRIC_ROWS keys and labels", S.METRIC_ROWS.map((r) => [r.key, r.label]), P.METRIC_ROWS.map((r) => [r.key, r.label]));
  same("METRIC_ROWS formats", S.METRIC_ROWS.map((r, i) => i), (i) => vals.map((v) => P.METRIC_ROWS[i].fmt(v)), (i) => vals.map((v) => S.METRIC_ROWS[i].fmt(v)));
  const pairs = [];
  S.PHASE_DEFS.concat([{ key: "arm_drive" }, { key: "pooled" }]).forEach((d) => S.METRIC_ROWS.forEach((r) => pairs.push([d.key, r.key])));
  same("isRelevant", pairs, (p) => P.isRelevant(p[0], p[1]), (p) => S.isRelevant(p[0], p[1]));
}

// ── 2. range helpers ──
function entry(mean, sd, n, extra) {
  return Object.assign({ n, reliable: n >= 5, mean, sd, median: mean, center: mean, spread: sd,
    green: [mean - sd, mean + sd], warn: [mean - 2 * sd, mean + 2 * sd] }, extra || {});
}
function sexDoc(o) {
  const d = {};
  ["l_foot", "r_foot", "l_toe", "r_toe", "mid"].forEach((pk, i) => {
    d[pk] = { trunk: entry(9 + i, 3, 8), nearElbow: entry(80 + i, 7, 8), leadKnee: entry(160, 4, 8), leadHip: entry(148, 4, 8),
      trailHip: entry(150, 5, 6), plantKnee: entry(140, 4, 8), plantHip: entry(168, 3, 8) };
  });
  d.arm_drive = { nearElbow: entry(78, 6, 9) };
  return Object.assign(d, o || {});
}
const BASELINES = [
  { name: "this sex pooled", sex: "male", ranges: { male: sexDoc({ pooled: { leadFoot: entry(0.1, 0.07, 24) }, l_foot: { leadFoot: entry(0.02, 0.05, 12) } }),
    female: null, combined: { pooled: { leadFoot: entry(0.2, 0.1, 38) } } }, scope: "male" },
  { name: "both sexes pooled (no sex chosen)", sex: null, ranges: { male: sexDoc(), female: null, combined: { pooled: { leadFoot: entry(0.12, 0.08, 38) } } }, scope: "combined" },
  { name: "both sexes pooled (this sex has none)", sex: "female", ranges: { male: null, female: sexDoc({ pooled: { leadFoot: entry(0.1, 0.07, 3) } }),
    combined: { pooled: { leadFoot: entry(0.15, 0.09, 30) } } }, scope: "combined" },
  { name: "this sex per phase", sex: "male", ranges: { male: sexDoc({ l_foot: { leadFoot: entry(0.04, 0.06, 12) }, r_foot: { leadFoot: entry(0.08, 0.1, 10) } }), female: null, combined: null }, scope: "male" },
  { name: "defaults", sex: null, ranges: { male: null, female: null, combined: null }, scope: "default" },
  { name: "defaults (sex chosen, no live data)", sex: "female", ranges: { male: null, female: null, combined: null }, scope: "default" },
  // Reliable from MIN_N sessions, not values: both feet of 3 sessions are 6 values.
  { name: "this sex pooled from 3 sessions -> both sexes", sex: "male", ranges: { male: sexDoc({ pooled: { leadFoot: entry(0.1, 0.07, 6, { sessions: 3 }) } }),
    female: null, combined: { pooled: { leadFoot: entry(0.2, 0.1, 30, { sessions: 15 }) }, arm_drive: { nearElbow: entry(82, 8, 15, { sessions: 15 }) } } }, scope: "combined" },
  { name: "old docs (no sessions): 8 pooled values -> defaults", sex: null, ranges: { male: null, female: null,
    combined: { pooled: { leadFoot: entry(0.12, 0.08, 8) }, arm_drive: { nearElbow: entry(82, 8, 12) } } }, scope: "default" },
  { name: "old docs (no sessions): 10 pooled values -> both sexes", sex: null, ranges: { male: null, female: null,
    combined: { pooled: { leadFoot: entry(0.12, 0.08, 10) }, arm_drive: { nearElbow: entry(82, 8, 4, { sessions: 4 }) } } }, scope: "combined" },
];
function setPageRanges(b) {
  run("liveRanges.male = " + JSON.stringify(b.ranges.male) + "; liveRanges.female = " + JSON.stringify(b.ranges.female) +
    "; liveRanges.combined = " + JSON.stringify(b.ranges.combined) + "; selectedSex = " + JSON.stringify(b.sex) + ";");
}
function rangeChecks() {
  const keys = [];
  S.PHASE_DEFS.concat([{ key: "arm_drive" }]).forEach((d) => S.METRIC_ROWS.forEach((r) => keys.push([d.key, r.key])));
  const sweep = [];
  for (let v = -0.35; v <= 0.75; v += 0.0137) sweep.push(+v.toFixed(4));
  BASELINES.forEach((b) => {
    setPageRanges(b);
    const H = S.makeHelpers(b.ranges, b.sex);
    eq(b.name + ": pooled baseline", H.getPooledStats("leadFoot"), json(run("getPooledStats('leadFoot')")));
    eq(b.name + ": pooled scope", H.getPooledStats("leadFoot").scope, b.scope);
    same(b.name + ": getRange", keys, (k) => run("getRange(" + JSON.stringify(k[0]) + "," + JSON.stringify(k[1]) + ")"), (k) => H.getRange(k[0], k[1]));
    same(b.name + ": getRangeStats", keys, (k) => run("getRangeStats(" + JSON.stringify(k[0]) + "," + JSON.stringify(k[1]) + ")"), (k) => H.getRangeStats(k[0], k[1]));
    same(b.name + ": getCombinedStats", keys, (k) => run("getCombinedStats(" + JSON.stringify(k[0]) + "," + JSON.stringify(k[1]) + ")"), (k) => H.getCombinedStats(k[0], k[1]));
    ["l_foot", "r_foot"].forEach((pk) => {
      same(b.name + ": " + pk + " leadFoot label", sweep, (v) => run("positionLabel(" + v + ",'leadFoot','" + pk + "')"), (v) => H.positionLabel(v, "leadFoot", pk));
    });
    // The page's overstriding grade for a lead foot v (both feet v) against the server's row label.
    same(b.name + ": label 'Above range' exactly when overstriding grades mild or notable", sweep, (v) => {
      page.phases = { l_foot: { metrics: { trunk: 10, leadFoot: v }, sideView: true }, r_foot: { metrics: { trunk: 10, leadFoot: v }, sideView: true } };
      const os = run("detectIssues()").overstriding;
      return os.detected && (os.sideSev.L === "mild" || os.sideSev.L === "notable");
    }, (v) => H.positionLabel(v, "leadFoot", "l_foot") === "Above range");
    same(b.name + ": other rows' labels", keys.filter((k) => k[1] !== "leadFoot"), (k) => [100, 150, 9.5, 0.1].map((v) => run("positionLabel(" + v + ",'" + k[1] + "','" + k[0] + "')")),
      (k) => [100, 150, 9.5, 0.1].map((v) => H.positionLabel(v, k[1], k[0])));
  });
  page.phases = {};
  setPageRanges(BASELINES[4]);
  // The default foot band: mild from +0.20 (owner decision 3).
  const D = S.makeHelpers({}, null);
  eq("defaults: 0.19 within range", D.positionLabel(0.19, "leadFoot", "l_foot"), "Within range");
  eq("defaults: 0.21 above range", D.positionLabel(0.21, "leadFoot", "r_foot"), "Above range");
  eq("defaults: hip bands stop at 180", [D.getRange("l_toe", "trailHip").green, D.getRange("l_toe", "trailHip").warn], [[140, 180], [110, 180]]);
}

// ── 3. measured rule, per side, side tag ──
const SIDE = ["l_foot", "r_foot", "l_toe", "r_toe", "mid"];
const FB = ["mid_front_l", "mid_front_r", "mid_back_l", "mid_back_r"];
function randNum() { return pick([3.5, 0, -2, 0.12, null, undefined, NaN, Infinity, "7", "<b>1</b>", {}, true]); }
function randSidePhase() {
  const r = rnd();
  if (r < 0.15) return undefined;
  if (r < 0.22) return { metrics: null };
  const m = {};
  ["trunk", "leadFoot", "lFoot", "rFoot", "nearElbow", "lElbow", "rElbow"].forEach((k) => { if (rnd() < 0.5) m[k] = randNum(); });
  const ph = { metrics: m };
  if (rnd() < 0.5) ph.sideView = pick([true, false, "false", 0]);
  if (rnd() < 0.1) ph.noPose = true;
  return ph;
}
function randFbPhase() {
  const r = rnd();
  if (r < 0.15) return undefined;
  if (r < 0.2) return {};
  const f = {};
  ["hipDropDeg", "lWristCross", "rWristCross", "lKneeValgusDeg", "rKneeValgusDeg"].forEach((k) => { if (rnd() < 0.6) f[k] = randNum(); });
  const ph = rnd() < 0.7 ? { frontBackMetrics: f } : { metrics: f };
  if (rnd() < 0.08) ph.noPose = true;
  if (rnd() < 0.3) ph.sideView = false;
  return ph;
}
function randPhases() {
  if (rnd() < 0.05) return pick([null, undefined, "x"]);
  const p = {};
  SIDE.forEach((k) => { const v = randSidePhase(); if (v !== undefined) p[k] = v; });
  FB.forEach((k) => { const v = randFbPhase(); if (v !== undefined) p[k] = v; });
  return p;
}
function randIssue() {
  if (rnd() < 0.05) return pick([null, undefined, "x", 3]);
  const iss = { detected: pick([true, false, false, "true", 1]) };
  if (rnd() < 0.8) iss.severity = pick(["mild", "notable", null, "severe", "__proto__"]);
  if (rnd() < 0.5) iss.measured = pick([true, false, "yes", null]);
  if (rnd() < 0.6) iss.sideSev = { L: pick(["mild", "notable", null, "x"]), R: pick(["mild", "notable", null, 1]) };
  if (rnd() < 0.4) iss.sideMeasured = { L: pick([true, false, "1"]), R: pick([true, false, null]) };
  if (rnd() < 0.3) iss.sideTagLabel = pick(["arm", "side", "<img src=x onerror=alert(1)>", {}]);
  if (rnd() < 0.3) iss.views = { L: pick(["front", "back", null, "side"]), R: pick(["front", "back", null]) };
  return iss;
}
function measuredChecks() {
  const keys = ["overstriding", "hipDrop", "armsCrossing", "torsoPosition", "armAngle", "kneeValgus"];
  const cases = [];
  for (let i = 0; i < 2500; i++) cases.push({ key: pick(keys), issue: randIssue(), phases: randPhases() });
  page.__cases = cases;
  same("issueMeasured", cases, (c, i) => run("eflIssueMeasured(__cases[" + i + "].key, __cases[" + i + "].issue, __cases[" + i + "].phases)"),
    (c) => S.issueMeasured(c.key, c.issue, c.phases));
  same("issueSideMeasured", cases, (c, i) => run("eflIssueSideMeasured(__cases[" + i + "].key, __cases[" + i + "].issue, __cases[" + i + "].phases)"),
    (c) => S.issueSideMeasured(c.key, c.issue, c.phases));
  same("inferMeasured", cases, (c, i) => run("eflInferMeasured(__cases[" + i + "].key, __cases[" + i + "].issue, __cases[" + i + "].phases)"),
    (c) => S.inferMeasured(c.key, c.issue, c.phases));
  same("sideTagText", cases, (c, i) => run("eflSideTagText(__cases[" + i + "].issue, eflIssueSideMeasured(__cases[" + i + "].key, __cases[" + i + "].issue, __cases[" + i + "].phases))"),
    (c) => S.sideTagText(c.issue, S.issueSideMeasured(c.key, c.issue, c.phases)));
  same("checkInputs", keys.concat(["x"]).flatMap((k) => [[k, true], [k, false]]),
    (c) => { run("eflNoFront = " + c[1] + ";"); return run("eflCheckInputs(" + JSON.stringify(c[0]) + ")"); }, (c) => S.checkInputs(c[0], c[1]));
  run("eflNoFront = false;");
  delete page.__cases;

  // The rule itself, on cases that matter.
  const fb = (o) => ({ frontBackMetrics: Object.assign({ hipDropDeg: null, lWristCross: null, rWristCross: null, lKneeValgusDeg: null, rKneeValgusDeg: null }, o) });
  eq("flag believed: measured false", S.issueMeasured("hipDrop", { detected: false, measured: false }, { mid_back_l: fb({ hipDropDeg: 4 }) }), false);
  eq("flag believed: measured true", S.issueMeasured("hipDrop", { detected: false, measured: true }, {}), true);
  eq("old result, detected: measured", S.issueMeasured("hipDrop", { detected: true, severity: "mild" }, {}), true);
  eq("old result, no phases map: as stored", S.issueMeasured("hipDrop", { detected: false }, null), true);
  eq("old result, front/back readings: hip drop measured", S.issueMeasured("hipDrop", { detected: false }, { mid_back_r: fb({ hipDropDeg: 3 }) }), true);
  eq("old result, no front/back: hip drop not measured", S.issueMeasured("hipDrop", { detected: false }, { l_foot: { metrics: { trunk: 9 } } }), false);
  eq("old result, front frames but no wrist: arms crossing not measured (F07)",
    S.issueMeasured("armsCrossing", { detected: false }, { mid_front_l: fb({ hipDropDeg: 4 }), mid_front_r: fb({ hipDropDeg: 3 }) }), false);
  eq("old result, one wrist seen: arms crossing measured on that arm",
    S.issueSideMeasured("armsCrossing", { detected: false }, { mid_front_r: fb({ lWristCross: 0.02 }) }), { L: true, R: false });
  eq("old result, not a side view: overstriding not measured",
    S.issueMeasured("overstriding", { detected: false }, { l_foot: { metrics: { leadFoot: 0.3 }, sideView: false }, r_foot: { metrics: { leadFoot: 0.1 }, sideView: false } }), false);
  eq("old result, live front phases send readings as metrics", S.issueMeasured("hipDrop", { detected: false }, { mid_front_l: { metrics: { hipDropDeg: 6 } } }), true);
  eq("knee valgus views decide", S.issueSideMeasured("kneeValgus", { detected: false, views: { L: "back", R: null } }, {}), { L: true, R: false });
  eq("side tag: other arm measured", S.sideTagText({ detected: true, severity: "mild", sideSev: { L: "mild", R: null }, sideTagLabel: "arm" }, { L: true, R: true }), "Left arm only");
  eq("side tag: other arm not measured", S.sideTagText({ detected: true, severity: "mild", sideSev: { L: "mild", R: null }, sideTagLabel: "arm" }, { L: true, R: false }), "Left arm · right not measured");
  eq("side tag: right side, left unmeasured", S.sideTagText({ detected: true, severity: "notable", sideSev: { L: null, R: "notable" } }, { L: false, R: true }), "Right side · left not measured");
  eq("side tag: both", S.sideTagText({ detected: true, severity: "mild", sideSev: { L: "mild", R: "notable" }, sideTagLabel: "arm" }, { L: true, R: true }), "Both arms");
  eq("side tag: stored noun is never echoed", S.sideTagText({ detected: true, severity: "mild", sideSev: { L: "mild", R: null }, sideTagLabel: "<img src=x>" }, { L: true, R: true }), "Left side only");
}

// ── 4. issue clean-up and Compare ──
const HOSTILE = [true, false, "true", 1, 0, null, undefined, "mild", "notable", "severe", "<img src=x onerror=alert(1)>",
  "<script>alert(1)</script>", {}, [], { L: "mild" }, NaN, Infinity, -1, "front", "arm", "side", "torsoLean", "torsoUpright", "__proto__"];
function hostileIssue() {
  const o = {};
  ["detected", "severity", "measured", "sideSev", "sideMeasured", "sideTagLabel", "cueKey", "views", "details"].forEach((k) => {
    if (rnd() < 0.7) o[k] = k === "sideSev" || k === "sideMeasured" || k === "views" ? (rnd() < 0.7 ? { L: pick(HOSTILE), R: pick(HOSTILE) } : pick(HOSTILE)) : pick(HOSTILE);
  });
  return o;
}
function hostileDoc() {
  const issues = {};
  ["overstriding", "hipDrop", "armsCrossing", "torsoPosition", "armAngle", "kneeValgus", "__proto__", "constructor", "x"].forEach((k) => {
    if (rnd() < 0.75) issues[k] = rnd() < 0.85 ? hostileIssue() : pick(HOSTILE);
  });
  return { name: pick(HOSTILE), noFront: pick([true, false, "true"]), issues: rnd() < 0.95 ? issues : pick(HOSTILE),
    phases: rnd() < 0.9 ? randPhases() : pick(HOSTILE) };
}
function cleanCompareChecks() {
  const issues = [];
  for (let i = 0; i < 1500; i++) issues.push({ key: pick(["overstriding", "torsoPosition", "armsCrossing", "kneeValgus"]), raw: rnd() < 0.9 ? hostileIssue() : pick(HOSTILE) });
  page.__iss = issues;
  same("cleanIssue", issues, (c, i) => run("eflCleanIssue(__iss[" + i + "].key, __iss[" + i + "].raw)"), (c) => S.cleanIssue(c.key, c.raw));
  delete page.__iss;
  const docs = [];
  for (let i = 0; i < 1200; i++) docs.push([hostileDoc(), hostileDoc()]);
  page.__docs = docs;
  same("cleanIssues", docs, (c, i) => run("eflCleanIssues(__docs[" + i + "][0].issues)"), (c) => S.cleanIssues(c[0].issues));
  same("cleanSavedPhases", docs, (c, i) => run("eflCleanSavedPhases(__docs[" + i + "][0].phases)"), (c) => S.cleanSavedPhases(c[0].phases));
  same("compareRows (raw docs)", docs, (c, i) => run("eflCompareIssueRows(__docs[" + i + "][0], __docs[" + i + "][1])"), (c) => S.compareRows(c[0], c[1]));
  same("compareRows (page-cleaned docs, as Compare shows them)", docs,
    (c, i) => run("eflCompareIssueRows(eflSanitizeSavedDoc(__docs[" + i + "][0]), eflSanitizeSavedDoc(__docs[" + i + "][1]))"), (c) => S.compareRows(c[0], c[1]));
  same("savedSideMetrics", docs.flatMap((d) => SIDE.map((pk) => [d[0], pk])), (c) => {
    page.__d = c[0]; return run("eflSavedSideMetrics(__d, " + JSON.stringify(c[1]) + ")");
  }, (c) => S.savedSideMetrics(c[0], c[1]));
  delete page.__docs; delete page.__d;

  eq("cleanIssue: detected needs a known severity", S.cleanIssue("hipDrop", { detected: true, severity: "severe" }).detected, false);
  eq("cleanIssue: detected must be true, not 'true'", S.cleanIssue("hipDrop", { detected: "true", severity: "mild" }).detected, false);
  eq("cleanIssue: measured false clears the finding", S.cleanIssue("hipDrop", { detected: true, severity: "mild", measured: false }), { detected: false, severity: null, details: "", measured: false });
  eq("cleanIssue: unknown noun dropped", "sideTagLabel" in S.cleanIssue("armsCrossing", { sideTagLabel: "<img>" }), false);
  eq("cleanIssue: prototype keys ignored", Object.keys(S.cleanIssues(JSON.parse('{"__proto__":{"detected":true},"constructor":{"detected":true}}'))), []);

  // Compare verdicts that matter.
  const A = { issues: { hipDrop: { detected: true, severity: "mild", sideSev: { L: "mild", R: null } } }, phases: { mid_back_l: { frontBackMetrics: { hipDropDeg: 9 } } } };
  const B = { issues: { hipDrop: { detected: false } }, phases: { l_foot: { metrics: { trunk: 9 } } } };
  const r = S.compareRows(A, B).find((x) => x.key === "hipDrop");
  eq("compare: Mild vs a session that could not measure it: Not measured, no Improved (F03)", [r.a.state, r.b.state, r.dir], ["mild", "unmeasured", null]);
  const B2 = { issues: { hipDrop: { detected: false, measured: true } }, phases: {} };
  eq("compare: Mild then measured clear: Improved", S.compareRows(A, B2).find((x) => x.key === "hipDrop").dir, "improved");
  eq("compare: missing issue: Not measured", S.compareRows(A, { issues: {}, phases: {} }).find((x) => x.key === "kneeValgus").b.state, "unmeasured");
  eq("compare: no phases map: as stored", S.compareRows({ issues: { armAngle: { detected: false } } }, { issues: { armAngle: { detected: true, severity: "notable" } } }).find((x) => x.key === "armAngle"),
    { key: "armAngle", title: "Arm angle", a: { state: "clear", cue: null }, b: { state: "notable", cue: null }, dir: "worsened" });
  eq("compare: torso flagged both times, other way: Changed",
    S.compareRows({ issues: { torsoPosition: { detected: true, severity: "mild", cueKey: "torsoLean" } } }, { issues: { torsoPosition: { detected: true, severity: "mild", cueKey: "torsoUpright" } } })
      .find((x) => x.key === "torsoPosition").dir, "changed");
  eq("compare: no front clip in either: no arms crossing row", S.compareRows({ noFront: true }, {}).map((x) => x.key).indexOf("armsCrossing"), -1);
  eq("compare: a frame that was not a side view shows no values", S.savedSideMetrics({ phases: { mid: { metrics: { trunk: 9 }, sideView: false } } }, "mid"), null);
}

// ── 5. the form report's summary ──
function summaryChecks() {
  const clear = (m) => ({ detected: false, severity: null, measured: m });
  const all = (m) => ({ overstriding: clear(m), hipDrop: clear(m), armsCrossing: clear(m), torsoPosition: clear(m), armAngle: clear(m), kneeValgus: clear(m) });
  let s = S.reportSummary(all(true), {}, false);
  eq("summary: all measured and clear: all-clear", [s.headline, s.detected, s.unmeasured, s.total, s.rows.length], ["all-clear", 0, 0, 6, 6]);
  const two = all(true); two.hipDrop.measured = false; two.kneeValgus.measured = false;
  s = S.reportSummary(two, {}, false);
  eq("summary: two unmeasured: incomplete, 2 of 6", [s.headline, s.unmeasured, s.total], ["incomplete", 2, 6]);
  eq("summary: unmeasured row", [s.rows[1].state, s.rows[1].summaryText], ["unmeasured", "This check couldn't run: the front and back mid-stance frames had no usable measurement."]);
  s = S.reportSummary(two, {}, true);
  eq("summary: no front clip: 5 checks, no arms crossing", [s.total, s.rows.map((r) => r.key).indexOf("armsCrossing")], [5, -1]);
  eq("summary: no front clip: back frames named", s.rows.find((r) => r.key === "kneeValgus").summaryText, "This check couldn't run: the back mid-stance frames had no usable measurement.");
  const found = all(true); found.overstriding = { detected: true, severity: "notable", sideSev: { L: "notable", R: null }, measured: true }; found.hipDrop.measured = false;
  s = S.reportSummary(found, { r_foot: { metrics: { leadFoot: 0.1 }, sideView: true } }, false);
  eq("summary: a finding: no headline", [s.headline, s.detected, s.unmeasured], [null, 1, 1]);
  eq("summary: finding row", [s.rows[0].state, s.rows[0].summaryText, s.rows[0].sideTag], ["notable", S.REPORT_DATA.overstriding.summary.notable, "Left side only"]);
  // An older result (no flags) with a payload that has no front/back frames.
  const old = { overstriding: { detected: false }, hipDrop: { detected: false }, armsCrossing: { detected: false }, torsoPosition: { detected: false }, armAngle: { detected: false }, kneeValgus: { detected: false } };
  const sidePh = { l_foot: { metrics: { trunk: 9, leadFoot: 0.1 } }, r_foot: { metrics: { trunk: 9, leadFoot: 0.1 } }, l_toe: { metrics: { trunk: 9, nearElbow: 80 } } };
  s = S.reportSummary(old, sidePh, false);
  eq("summary: old result without front/back frames: 3 of 6 not measured", [s.headline, s.unmeasured, s.rows.filter((r) => r.state === "unmeasured").map((r) => r.key)],
    ["incomplete", 3, ["hipDrop", "armsCrossing", "kneeValgus"]]);
  // Hostile payloads never throw and never count as findings.
  s = S.reportSummary({ hipDrop: { detected: "true", severity: "__proto__" }, torsoPosition: { detected: true, severity: "mild", cueKey: "__proto__" } }, { mid: { metrics: { trunk: 9 } } }, false);
  eq("summary: hostile: torso cue falls back to upright", s.rows.find((r) => r.key === "torsoPosition").dataKey, "torsoUpright");
  eq("summary: hostile: 'true' with an unknown severity is no finding", s.rows.find((r) => r.key === "hipDrop").state, "unmeasured");
  eq("summary: not an object", S.reportSummary("x", "y", false).rows.length, 0);
  referenceChecks();
}

// ── 5b. the reference-set lines say what graded each check ──
function referenceChecks() {
  const clear = (m) => ({ detected: false, severity: null, measured: m });
  const both = { overstriding: clear(true), armAngle: clear(true), torsoPosition: clear(true) };
  const comb = { pooled: { leadFoot: entry(0.12, 0.08, 14, { sessions: 7 }) }, arm_drive: { nearElbow: entry(82, 8, 7, { sessions: 7 }) } };
  let r = S.referenceText({ male: null, female: null, combined: comb }, null, { male: null, female: null }, both, {});
  eq("reference: no sex, both sexes' data live: cover names both checks", r.cover,
    "Reference set: general default ranges (no sex selected). Checks graded on another baseline: overstriding (elite runners, both sexes) and arm angle (elite runners, both sexes).");
  ok("reference: no sex: the curves note names the foot-strike exception", r.curves.indexOf("No sex was selected for this analysis, so the ranges on the following pages are general default bands, not elite reference data. The exception is the lead-foot curves at foot strike: they use elite runners of both sexes") === 0, r.curves);
  r = S.referenceText({}, null, null, both, {});
  eq("reference: no sex, nothing live", r.cover, "Reference set: general default ranges (no sex selected).");
  ok("reference: no sex, nothing live: no exception", r.curves.indexOf("exception") < 0, r.curves);
  // C-03's case: 3 female sessions (6 pooled values): the cover and the grade agree on defaults
  // for her own data, and say overstriding used both sexes'.
  const fem3 = { l_foot: { trunk: entry(9, 3, 3) }, pooled: { leadFoot: entry(0.1, 0.07, 6, { sessions: 3 }) } };
  r = S.referenceText({ male: null, female: fem3, combined: { pooled: comb.pooled } }, "female", { male: null, female: 3 }, both, {});
  eq("reference: 3 female sessions: defaults, overstriding on both sexes", r.cover,
    "Reference set: general default ranges (too few female reference sessions so far). Checks graded on another baseline: overstriding (elite runners, both sexes).");
  ok("reference: 3 female sessions: curves note", r.curves.indexOf("There are too few female reference sessions so far, so the ranges") === 0, r.curves);
  r = S.referenceText({ male: null, female: fem3, combined: null }, "female", { male: null, female: 3 }, both, {});
  eq("reference: 3 female sessions, no combined data: defaults only", r.cover, "Reference set: general default ranges (too few female reference sessions so far).");
  const fem12 = { pooled: { leadFoot: entry(0.1, 0.07, 24, { sessions: 12 }) } };
  r = S.referenceText({ male: null, female: fem12, combined: comb }, "female", { male: null, female: 12 }, both, {});
  eq("reference: 12 female sessions: arm angle on both sexes", r.cover,
    "Reference set: Female elite runners (12 sessions). Metrics with too few samples fall back to general default ranges. Checks graded on another baseline: arm angle (elite runners, both sexes).");
  ok("reference: 12 female sessions: no foot-strike exception", r.curves.indexOf("lead-foot") < 0, r.curves);
  r = S.referenceText({ male: null, female: { pooled: { leadFoot: entry(0.1, 0.07, 8, { sessions: 4 }) }, arm_drive: { nearElbow: entry(78, 6, 12) } }, combined: null }, "female", { male: null, female: 12 }, both, {});
  eq("reference: own data but too few pooled sessions: overstriding on the default", r.cover,
    "Reference set: Female elite runners (12 sessions). Metrics with too few samples fall back to general default ranges. Checks graded on another baseline: overstriding (general default range).");
  ok("reference: the foot-strike curves say so", r.curves.indexOf(" The lead-foot curves at foot strike use the general default band, the baseline overstriding is graded on.") > 0, r.curves);
  r = S.referenceText({ male: null, female: null, combined: comb }, "male", { male: null, female: null }, both, {});
  eq("reference: sample count unknown", r.cover.indexOf("Reference set: Male elite runners where enough samples exist."), 0);
  r = S.referenceText({ combined: comb }, null, null, { overstriding: clear(false), armAngle: clear(true) }, {});
  eq("reference: an unmeasured check is not named", r.cover, "Reference set: general default ranges (no sex selected). Checks graded on another baseline: arm angle (elite runners, both sexes).");
  eq("reference: hostile input never throws", typeof S.referenceText("x", "__proto__", "y", "z", "w").cover, "string");
}

// ── 5b. a PDF request's own text: side labels, the title, plain copies ──
function payloadTextChecks() {
  const m = { leadSide: "L", trailSide: "R", plantSide: "L", nearElbowSide: "R" };
  ["leadKnee", "leadHip", "leadFoot", "trailHip", "plantKnee", "plantHip", "nearElbow", "trunk"].forEach((k) => {
    page.__m = m;
    eq("side label as the page: " + k, S.metricSideLabel(k, m), run("metricSideLabel(" + JSON.stringify(k) + ", __m)"));
  });
  delete page.__m;
  const long = "L".repeat(100000);
  eq("side label: only L or R print", ["leadHip", "trailHip", "plantKnee", "nearElbow"].map((k) =>
    S.metricSideLabel(k, { leadSide: long, trailSide: "left", plantSide: "<b>", nearElbowSide: { a: 1 } })), ["", "", "", ""]);
  eq("side label: lowercase is not a label", S.metricSideLabel("leadKnee", { leadSide: "l" }), "");
  eq("side label: none, or no metrics", [S.metricSideLabel("leadKnee", {}), S.metricSideLabel("leadKnee", null)], ["", ""]);

  eq("title: trimmed", S.cleanTitle("  Track day  "), "Track day");
  eq("title: cut to 120 characters", S.cleanTitle(" " + "a".repeat(5000000)).length, 120);
  eq("title: 120 kept whole", S.cleanTitle("b".repeat(120)), "b".repeat(120));
  eq("title: no trailing space after the cut", S.cleanTitle("c".repeat(119) + "  d"), "c".repeat(119));
  eq("title: not a string", [S.cleanTitle(null), S.cleanTitle(42), S.cleanTitle({ a: 1 })], ["", "", ""]);

  const ok1 = { l_foot: { metrics: { trunk: 7.5, leadSide: "L" }, sideView: true }, mid_back_r: { frontBackMetrics: { hipDropDeg: 2.5, stanceSide: "right" } }, list: [1, { a: 2 }] };
  eq("plain copy: valid data unchanged", S.plainCopy(ok1), ok1);
  ok("plain copy: a new object", S.plainCopy(ok1) !== ok1 && S.plainCopy(ok1).l_foot !== ok1.l_foot);
  // JSON.parse keeps "__proto__" as an own key; the callable decoder makes it the prototype.
  const parsed = JSON.parse('{"l_foot":{"metrics":{"trunk":7.5},"constructor":{"x":1}},"__proto__":{"mid_front_r":{"metrics":{"hipDropDeg":9.9}}},"prototype":{"mid_back_l":{}}}');
  const pc = S.plainCopy(parsed);
  eq("plain copy: own __proto__, constructor and prototype keys dropped", [Object.keys(pc), Object.keys(pc.l_foot)], [["l_foot"], ["metrics"]]);
  eq("plain copy: no phase from a prototype", [pc.mid_front_r, Object.getPrototypeOf(pc) === Object.prototype], [undefined, true]);
  const decoded = Object.create({ mid_front_r: { metrics: { hipDropDeg: 9.9 } } });
  decoded.l_foot = Object.create({ metrics: { trunk: 1 } });
  decoded.l_foot.sideView = true;
  const dc = S.plainCopy(decoded);
  eq("plain copy: inherited keys dropped at every level", [Object.keys(dc), dc.mid_front_r, dc.l_foot], [["l_foot"], undefined, { sideView: true }]);
  eq("plain copy: plain values as they are", [S.plainCopy(null), S.plainCopy("x"), S.plainCopy(3)], [null, "x", 3]);
}

// ── 6. the PDFs (needs jspdf from npm install in functions/) ──
function pdfChecks() {
  let renderReport, renderComparisonReport;
  try {
    ({ renderReport } = require("./report-renderer"));
    ({ renderComparisonReport } = require("./comparison-renderer"));
  } catch (e) {
    console.log("the PDFs say what the page says -- SKIPPED: run npm install in functions/ to render them");
    return;
  }
  // The PDFs are compressed: the text is the file plus every stream that
  // inflates (the frames' JPEG streams do not, and are left out).
  const zlib = require("zlib");
  const text = (buf) => {
    const raw = buf.toString("latin1");
    const parts = [raw];
    const re = /\bstream\r?\n([^]*?)\r?\nendstream/g;
    let m;
    while ((m = re.exec(raw))) {
      try { parts.push(zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1")); } catch (e) { /* not deflated */ }
    }
    return parts.join("\n");
  };
  const clear = (m) => ({ detected: false, severity: null, measured: m });
  const base = { selectedSex: "female", liveRanges: {}, images: {} };
  let t = text(renderReport(Object.assign({}, base, { phases: {}, lastIssues: { overstriding: clear(true), hipDrop: clear(false), armsCrossing: clear(false),
    torsoPosition: clear(true), armAngle: clear(true), kneeValgus: clear(false) } })));
  ok("pdf: incomplete: no all-clear headline", t.indexOf("No major gait-pattern flags detected") < 0);
  ok("pdf: incomplete: says how many could not run", t.indexOf("(3 of 6 checks couldn't be run)") >= 0);
  ok("pdf: NOT MEASURED badge", t.indexOf("(NOT MEASURED)") >= 0);
  ok("pdf: unmeasured copy", t.indexOf("This check couldn't run: the front mid-stance frames had no usable measurement.") >= 0);
  t = text(renderReport(Object.assign({}, base, { phases: {}, lastIssues: { overstriding: clear(true), hipDrop: clear(true), armsCrossing: clear(true),
    torsoPosition: clear(true), armAngle: clear(true), kneeValgus: clear(true) } })));
  ok("pdf: every check measured and clear: all-clear headline", t.indexOf("(No major gait-pattern flags detected)") >= 0);
  ok("pdf: all-clear: no NOT MEASURED", t.indexOf("NOT MEASURED") < 0);
  const ph = { l_foot: { metrics: { trunk: 9, leadFoot: 0.33, leadKnee: 160 }, sideView: false }, r_foot: { metrics: { trunk: 9, leadFoot: 0.05, leadKnee: 161 }, sideView: true } };
  t = text(renderReport(Object.assign({}, base, { phases: ph, lastIssues: { overstriding: clear(true) } })));
  ok("pdf: not a side view: the column says so", t.indexOf("(not side view)") >= 0);
  ok("pdf: not a side view: no bell curves for that phase", t.indexOf("Left foot first fully contacts ground") < 0);
  ok("pdf: side view phase still has its bell curves", t.indexOf("(Right foot first fully contacts ground)") >= 0);
  ok("pdf: the not-side-view value is not printed", t.indexOf("+0.33") < 0);
  const arms = { detected: true, severity: "mild", sideSev: { L: "mild", R: null }, sideTagLabel: "arm", measured: true, sideMeasured: { L: true, R: false } };
  t = text(renderReport(Object.assign({}, base, { phases: {}, lastIssues: { armsCrossing: arms } })));
  ok("pdf: side tag never says only when the other arm was not measured", t.indexOf("Left arm only") < 0 && t.indexOf("Left arm \xb7 right not measured") >= 0);
  t = text(renderReport(Object.assign({}, base, { phases: "x", lastIssues: { hipDrop: { detected: "yes", severity: { a: 1 }, sideSev: "<img>" }, torsoPosition: { detected: true, severity: "mild", cueKey: "constructor" } } })));
  ok("pdf: hostile payload renders", t.length > 1000);
  // The cover and the curves note say what graded each check (no sex, both sexes' data live).
  const comb = { pooled: { leadFoot: entry(0.12, 0.08, 14, { sessions: 7 }) }, arm_drive: { nearElbow: entry(82, 8, 7, { sessions: 7 }) } };
  t = text(renderReport(Object.assign({}, base, { selectedSex: null, liveRanges: { combined: comb },
    phases: { l_foot: { metrics: { trunk: 9, leadFoot: 0.1 }, sideView: true } }, lastIssues: { overstriding: clear(true), armAngle: clear(true), torsoPosition: clear(true) } })));
  ok("pdf: cover names the checks graded on both sexes", t.indexOf("(Reference set: general default ranges \\(no sex selected\\). Checks graded on another baseline: overstriding") >= 0);
  ok("pdf: curves note names the foot-strike exception", t.indexOf("The exception is the lead-foot curves at foot strike") >= 0);
  ok("pdf: the lead-foot curve is Elite avg, the torso curve Default center", t.indexOf("(Elite avg)") >= 0 && t.indexOf("(Default center)") >= 0);
  // The header: the logo (white on the band, ink in the running heads) is embedded
  // once however many pages there are, two images and their alpha masks; every page
  // names the report kind.
  const count = (s, needle) => s.split(needle).length - 1;
  const pages = (t.match(/\/Type \/Page\b(?!s)/g) || []).length;
  ok("pdf header: two logos, each embedded once", count(t, "/Subtype /Image") === 4 && count(t, "/SMask ") === 2);
  ok("pdf header: report kind on every page", pages > 1 && count(t, "(RUNNING FORM REPORT)") === pages);
  // Size: the page content is deflated, and a full report with no frames
  // (every side phase, every metric) stays small. It was 475 KB uncompressed.
  const full = {};
  S.SUMMARY_COL_ORDER.forEach((pk) => {
    const m = { trunk: 8, leadFoot: 0.12 };
    S.METRIC_ROWS.forEach((r, i) => { if (!(r.key in m)) m[r.key] = 20 + i * 3.5; });
    full[pk] = { metrics: m, sideView: true };
  });
  const allClear = { overstriding: clear(true), hipDrop: clear(true), armsCrossing: clear(true), torsoPosition: clear(true), armAngle: clear(true), kneeValgus: clear(true) };
  const fullBuf = renderReport(Object.assign({}, base, { phases: full, lastIssues: allClear }));
  ok("pdf size: page text is deflated", fullBuf.toString("latin1").indexOf("(RUNNING FORM REPORT)") < 0 && text(fullBuf).indexOf("(RUNNING FORM REPORT)") >= 0);
  ok("pdf size: a full report without frames is under 250 KB", fullBuf.length < 250000, fullBuf.length);
  // The logos are decoded once per instance: later documents reuse the image,
  // and still embed both logos.
  const jsPDFAPI = require("jspdf").jsPDF.API;
  const processPNG = jsPDFAPI.processPNG;
  let pngCalls = 0;
  jsPDFAPI.processPNG = function () { pngCalls++; return processPNG.apply(this, arguments); };
  let again;
  try {
    again = text(renderReport(Object.assign({}, base, { phases: full, lastIssues: allClear })));
    text(renderComparisonReport({ dA: { phases: full }, dB: { phases: full }, liveRanges: {} }));
  } finally { jsPDFAPI.processPNG = processPNG; }
  eq("pdf logos: no PNG decoded again after the first document", pngCalls, 0);
  ok("pdf logos: a later document still embeds both", count(again, "/Subtype /Image") === 4 && count(again, "/SMask ") === 2);
  // Comparison: Mild vs a session that could not measure hip drop.
  const dA = { name: "Track", date: "2026-10-01", sex: "female", issues: { hipDrop: { detected: true, severity: "mild" } }, phases: { mid_back_l: { frontBackMetrics: { hipDropDeg: 9 } } } };
  const dB = { name: "Tread", date: "2026-11-01", sex: "female", issues: { hipDrop: { detected: false } }, phases: { mid: { metrics: { trunk: 9 }, sideView: false } } };
  t = text(renderComparisonReport({ dA, dB, liveRanges: {}, generatedISO: "2026-11-21" }));
  ok("comparison pdf: unmeasured session reads Not measured", t.indexOf("(Not measured)") >= 0);
  ok("comparison pdf: no Improved from an unmeasured check", t.indexOf("(Improved)") < 0);
  ok("comparison pdf header: logos embedded once, kind on every page", count(t, "/Subtype /Image") === 4
    && count(t, "(SESSION COMPARISON)") === (t.match(/\/Type \/Page\b(?!s)/g) || []).length);
  const hostile = { name: { a: 1 }, issues: "x", phases: { mid: { metrics: { trunk: "9", plantKnee: {} } } } };
  ok("comparison pdf: hostile docs render", text(renderComparisonReport({ dA: hostile, dB: hostile, liveRanges: {} })).length > 1000);

  // Text a request or a saved doc carries is printed short (made-up strings).
  const sidePh = { l_foot: { metrics: { trunk: 9, leadKnee: 160, leadHip: 150, leadFoot: 0.1, nearElbow: 80, leadSide: "Q".repeat(200000), nearElbowSide: "L" }, sideView: true } };
  const shortRun = renderReport(Object.assign({}, base, { phases: { l_foot: { metrics: Object.assign({}, sidePh.l_foot.metrics, { leadSide: "L" }), sideView: true } }, lastIssues: { overstriding: clear(true) } }));
  const longRun = renderReport(Object.assign({}, base, { phases: sidePh, lastIssues: { overstriding: clear(true) } }));
  t = text(longRun);
  ok("pdf: a side label that is not L or R is not printed", t.indexOf("QQQQ") < 0 && t.indexOf("\\(L\\)") >= 0);
  ok("pdf: a long side label adds nothing", longRun.length <= shortRun.length);
  const big = "Z".repeat(1000000);
  const dLong = Object.assign({}, dA, { name: "N".repeat(1000000), date: big, sex: big });
  const cmpShort = renderComparisonReport({ dA, dB, liveRanges: {}, generatedISO: "2026-11-21" });
  const cmpLong = renderComparisonReport({ dA: dLong, dB: dLong, liveRanges: {}, generatedISO: "2026-11-21" });
  t = text(cmpLong);
  ok("comparison pdf: an odd date prints its first 40 characters", t.indexOf("Z".repeat(40)) >= 0 && t.indexOf("Z".repeat(41)) < 0);
  ok("comparison pdf: sex only male or female", t.indexOf("Zzzz") < 0);
  ok("comparison pdf: long name, date and sex stay small", cmpLong.length < cmpShort.length + 20000, [cmpShort.length, cmpLong.length]);
}

try {
  tableChecks();
  rangeChecks();
  measuredChecks();
  cleanCompareChecks();
  summaryChecks();
  payloadTextChecks();
  pdfChecks();
} catch (e) {
  console.log("  FAIL threw: " + (e && e.stack || e));
  process.exit(1);
}
console.log("esformlab-report-data: " + (checks - failures) + " of " + checks + " checks passed");
if (failures) process.exit(1);
