// Pod-run maths (pure, no Firebase): what Training Analysis's "Pod runs"
// section shows from a garminSeries doc recorded with the TBR Form Score
// data field and a foot pod. garmin-series.js stores a run's summary with it
// at write time (hasPod, pod); pod-runs.js serves table rows and one run's
// charts from it. Units and fields: docs/garmin-series.md.
//
// Flight time is computed here from the pod's GCT and cadence. The field's
// own "Flight Time" (stored as swingPct) is not flight: it divides by 120000,
// so it is the swing share of one leg's stride (about 66-69 %). It converts
// exactly, and is used only in bins where pod GCT or pod cadence is missing.
//
// Form Score is never recomputed: the field's score is a live model fitted to
// per-second values (see docs/garmin-series.md), which 5-second bins can't
// reproduce. Bins without a stored score stay empty.
"use strict";

// The data field scores and writes Flight Time only while running: cadence
// of at least 140 spm and speed of at least 2.0 m/s (LapCore MIN_CADENCE,
// MIN_SPEED). The computed flight time uses the same gate.
const RUN_MIN_CAD = 140;
const RUN_MIN_SPEED_CMS = 200;
// lapType as the data field writes it.
const LAP_TYPES = { 0: "easy", 1: "rep", 2: "one" };

function n(v) { return typeof v === "number" && isFinite(v) ? v : null; }
function round(v, dp) {
  if (v == null || !isFinite(v)) return null;
  const f = Math.pow(10, dp || 0);
  return Math.round(v * f) / f;
}
function mean(a) {
  let s = 0, c = 0;
  for (const v of a) if (v != null) { s += v; c++; }
  return c ? s / c : null;
}

// Flight as a share of each step, %: the time neither foot is on the ground.
// gct in ms, cadence in steps per minute. About 30-35 % for a typical run.
function flightPct(gct, cad) {
  if (n(gct) == null || n(cad) == null || gct <= 0 || cad <= 0) return null;
  return 100 * (1 - gct * cad / 60000);
}
// Flight per step, ms: one step's time less its contact.
function flightMs(gct, cad) {
  if (n(gct) == null || n(cad) == null || gct <= 0 || cad <= 0) return null;
  return 60000 / cad - gct;
}
// The data field's "Flight Time" (stored × 100, so 6650 is 66.5 % swing of
// the stride) as flight % of a step: 2 × swing % − 100.
function flightFromSwing(swingX100) {
  if (n(swingX100) == null) return null;
  return 2 * swingX100 / 100 - 100;
}
// GCT balance, left share %: L / (L + R) × 100. 50 is even.
function symmetryPct(l, r) {
  if (n(l) == null || n(r) == null || l <= 0 || r <= 0) return null;
  return 100 * l / (l + r);
}
// The pod's GCT for a bin: the mean of both feet. One foot alone is not
// used: with uneven sides it is not the mean.
function podGct(l, r) {
  if (n(l) == null || n(r) == null || l <= 0 || r <= 0) return null;
  return (l + r) / 2;
}
function running(cad, speedCms) {
  return n(cad) != null && cad >= RUN_MIN_CAD && (n(speedCms) == null || speedCms >= RUN_MIN_SPEED_CMS);
}

function arr(series, f, len) {
  const a = series && Array.isArray(series[f]) ? series[f] : [];
  const out = new Array(len);
  for (let i = 0; i < len; i++) out[i] = n(a[i]);
  return out;
}

// Whether a stored series carries pod data: any pod GCT or pod cadence.
function hasPodValues(series) {
  return ["podGctL", "podGctR", "podCad"].some((f) =>
    series && Array.isArray(series[f]) && series[f].some((v) => n(v) != null));
}

// Pod GCT readings left out (docs/garmin-series.md, "Readings left out").
// While running, one foot's value in a bin is left out when it can't be right:
//  - that foot is on the ground for a whole step or longer (60000 / cadence
//    ms), which leaves no flight in any step;
//  - the bin's left share, L / (L + R), is more than OUT_BAL_PTS points from
//    the median of the running bins within OUT_WIN either side. A change of
//    pace moves both feet together; a bad reading moves one. The foot left
//    out is the one farther, as a share, from the median of its own
//    neighbours, and only when that is more than OUT_FOOT_PCT % (a real
//    shift of 6 points moves each foot about 12 %; the pods' bad readings
//    seen so far were 29 % to 142 % off). Needs OUT_MIN_NEAR such
//    neighbours, else no check.
// Pod cadence is kept: a pod that misreads toe-off still counts the steps.
// Bins that aren't running (walking, standing) are left as recorded.
const OUT_WIN = 6;
const OUT_BAL_PTS = 6;
const OUT_FOOT_PCT = 20;
const OUT_MIN_NEAR = 4;

function median(a) {
  const b = a.slice().sort((x, y) => x - y);
  const m = b.length >> 1;
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
}
// The median of a[k] over the running bins k within OUT_WIN of i, i itself
// not counted; null with fewer than OUT_MIN_NEAR values.
function nearMedian(a, i, run) {
  const w = [];
  for (let k = Math.max(0, i - OUT_WIN); k <= Math.min(a.length - 1, i + OUT_WIN); k++) {
    if (k !== i && run[k] && a[k] != null) w.push(a[k]);
  }
  return w.length >= OUT_MIN_NEAR ? median(w) : null;
}

// Per bin: "L", "R" or "LR" for the feet whose pod GCT is left out, else null.
function podOutliers(L, R, cad, speed) {
  const len = L.length, out = new Array(len).fill(null), run = [], bal = [];
  for (let i = 0; i < len; i++) {
    run.push(running(cad[i], speed[i]));
    bal.push(symmetryPct(L[i], R[i]));
  }
  for (let i = 0; i < len; i++) {
    if (!run[i]) continue;
    const stepMs = 60000 / cad[i];
    let dropL = L[i] != null && L[i] >= stepMs, dropR = R[i] != null && R[i] >= stepMs;
    if (!dropL && !dropR && bal[i] != null) {
      const m = nearMedian(bal, i, run);
      if (m != null && Math.abs(bal[i] - m) > OUT_BAL_PTS) {
        const mL = nearMedian(L, i, run), mR = nearMedian(R, i, run);
        const dL = mL ? Math.abs(L[i] / mL - 1) : 0, dR = mR ? Math.abs(R[i] / mR - 1) : 0;
        if (Math.max(dL, dR) * 100 > OUT_FOOT_PCT) { if (dR >= dL) dropR = true; else dropL = true; }
      }
    }
    out[i] = dropL && dropR ? "LR" : dropL ? "L" : dropR ? "R" : null;
  }
  return out;
}

// The same idea one second at a time, for a run's records (the data field
// writes each second's mean of the pod's strides): while running, one foot's
// value is left out when it is under SEC_LO or over SEC_HI times the median
// of its own values in the running seconds within SEC_WIN either side (at
// least SEC_MIN_NEAR of them), unless the other foot moved the same way,
// within SEC_TOGETHER, as at a change of pace. Catches what a 5-second bin
// hides, such as a lone stride at the firmware's 120 ms toe-off floor.
// Used by scripts/clean-pod-run.js; the series the inbox worker stores is
// not cleaned this way.
const SEC_WIN = 15;
const SEC_MIN_NEAR = 10;
const SEC_LO = 0.8;
const SEC_HI = 1.25;
const SEC_TOGETHER = 0.1;

// L, R: per record, ms (null or 0 for none); cad spm; speed cm/s. Per record:
// "L", "R" or "LR" for the feet left out, else null.
function podSecondOutliers(L, R, cad, speed) {
  const len = L.length, run = [], v = { L: [], R: [] };
  for (let i = 0; i < len; i++) {
    run.push(running(n(cad[i]), n(speed[i])));
    v.L.push(n(L[i]) > 0 ? L[i] : null);
    v.R.push(n(R[i]) > 0 ? R[i] : null);
  }
  const ratio = (f, i) => {
    if (!run[i] || v[f][i] == null) return null;
    const w = [];
    for (let k = Math.max(0, i - SEC_WIN); k <= Math.min(len - 1, i + SEC_WIN); k++) {
      if (k !== i && run[k] && v[f][k] != null) w.push(v[f][k]);
    }
    return w.length >= SEC_MIN_NEAR ? v[f][i] / median(w) : null;
  };
  const out = new Array(len).fill(null);
  for (let i = 0; i < len; i++) {
    const rL = ratio("L", i), rR = ratio("R", i);
    const off = (x) => x != null && (x < SEC_LO || x > SEC_HI);
    const together = rL != null && rR != null && Math.abs(rL / rR - 1) < SEC_TOGETHER;
    const dropL = off(rL) && !together, dropR = off(rR) && !together;
    out[i] = dropL && dropR ? "LR" : dropL ? "L" : dropR ? "R" : null;
  }
  return out;
}

// Per bin, from the stored series: the pod's GCT (mean of both feet), flight
// % and ms with where each flight value came from ("pod" or "field"), pod and
// Garmin GCT balance, and the stored Form Score. Unrounded. Pod GCT left out
// (podOutliers) is null in gctL / gctR and in everything made from it; such a
// bin has no flight either, as the field's Flight Time comes from the same
// reading. dropped counts the bins left out per foot.
function derive(series) {
  const s = series || {};
  let len = 0;
  for (const f of Object.keys(s)) if (Array.isArray(s[f])) len = Math.max(len, s[f].length);
  const rawL = arr(s, "podGctL", len), rawR = arr(s, "podGctR", len), cad = arr(s, "podCad", len);
  const speed = arr(s, "speed", len), swing = arr(s, "swingPct", len), bal = arr(s, "gctBalL", len);
  const score = arr(s, "formScore", len);
  const outs = podOutliers(rawL, rawR, cad, speed);
  const L = rawL.map((v, i) => (outs[i] && outs[i].includes("L") ? null : v));
  const R = rawR.map((v, i) => (outs[i] && outs[i].includes("R") ? null : v));
  const out = { len, gct: [], flight: [], flightMs: [], flightSrc: [], sym: [], symGarmin: [], score: [],
    dropped: { L: outs.filter((o) => o && o.includes("L")).length, R: outs.filter((o) => o && o.includes("R")).length } };
  for (let i = 0; i < len; i++) {
    const g = podGct(L[i], R[i]);
    let fl = null, ms = null, src = null;
    if (g != null && cad[i] != null) {
      // Pod values present: flight from them while running, none otherwise.
      if (running(cad[i], speed[i])) { fl = flightPct(g, cad[i]); ms = flightMs(g, cad[i]); src = "pod"; }
    } else if (swing[i] != null && !outs[i]) {
      fl = flightFromSwing(swing[i]); src = "field";
    }
    out.gct.push(g);
    out.flight.push(fl);
    out.flightMs.push(ms);
    out.flightSrc.push(src);
    out.sym.push(symmetryPct(L[i], R[i]));
    out.symGarmin.push(bal[i] == null ? null : bal[i] / 100);
    out.score.push(score[i] == null ? null : score[i] / 100);
  }
  out.gctL = L; out.gctR = R; out.cad = cad;
  return out;
}

// A run's averages for the table: the mean of the bins that have each value,
// and how many bins had a foot's pod GCT left out.
function summary(series) {
  const d = derive(series);
  return {
    gctL: round(mean(d.gctL), 1), gctR: round(mean(d.gctR), 1), cad: round(mean(d.cad), 1),
    sym: round(mean(d.sym), 2), flight: round(mean(d.flight), 1), score: round(mean(d.score), 1),
    dropped: d.dropped,
  };
}

// What a series doc stores for pod runs: hasPod always (false without pod
// values), pod (the summary) only when true.
function podFields(series) {
  const has = hasPodValues(series);
  return has ? { hasPod: true, pod: summary(series) } : { hasPod: false };
}

// "treadmill" or "outdoor" from the series doc's subType (Garmin's activity
// type, lowercased).
function runType(subType) {
  return /treadmill|indoor|virtual/.test(String(subType || "").toLowerCase()) ? "treadmill" : "outdoor";
}

function lapTypeName(t) {
  if (t == null || t === "") return null;
  const k = Number(t);
  return Object.prototype.hasOwnProperty.call(LAP_TYPES, k) ? LAP_TYPES[k] : null;
}

// The laps under the charts: each lap's window runs from its start to the
// next lap's (the last to the end of the series); its pod GCT, flight % and
// pod cadence are the means of the bins whose middle falls in it (as the
// run's summary takes them, readings left out not counted). A lap without a
// start keeps the pod GCT the data field wrote for it.
function lapRows(doc, d) {
  const step = n(doc.step) || 5;
  const end = (d.len || 0) * step;
  const laps = Array.isArray(doc.laps) ? doc.laps : [];
  return laps.map((l, i) => {
    const start = n(l.startSec);
    const next = laps.slice(i + 1).map((x) => n(x.startSec)).find((x) => x != null);
    const stop = next != null ? next : end;
    let gct = n(l.lapPodGct), fl = null, cad = null;
    if (start != null) {
      const gv = [], fv = [], cv = [];
      for (let k = 0; k < d.len; k++) {
        const mid = (k + 0.5) * step;
        if (mid >= start && mid < stop) { gv.push(d.gct[k]); fv.push(d.flight[k]); cv.push(d.cad[k]); }
      }
      gct = round(mean(gv), 1);
      fl = round(mean(fv), 1);
      cad = round(mean(cv), 1);
    }
    return {
      lap: i + 1, type: lapTypeName(l.lapType), startSec: start, endSec: start == null ? null : stop,
      durSec: n(l.durSec), distM: n(l.distM),
      podGct: gct, cad, formScore: n(l.lapFormScore), flight: fl,
    };
  });
}

function roundAll(a, dp) { return a.map((v) => round(v, dp)); }

// One run for the detail view: identity, the summary, the drifts, the chart
// series (bin k starts k × step seconds after the first record) and the laps.
// The summary is worked out from the series, not taken from the doc, so the
// tiles always follow the charts and the current rules.
function detail(doc) {
  const s = doc.series || {};
  const d = derive(s);
  const ses = doc.session || {};
  return {
    activityId: String(doc.activityId), startTs: n(doc.startTs), type: runType(doc.subType),
    title: doc.title || "", deviceName: doc.deviceName || null,
    distM: n(doc.distM), durSec: n(doc.durSec), step: n(doc.step) || 5, n: d.len,
    pod: summary(s),
    drifts: drifts(ses),
    series: {
      gctL: d.gctL, gctR: d.gctR, gctGarmin: arr(s, "gct", d.len),
      cad: d.cad, cadGarmin: arr(s, "cadence", d.len),
      sym: roundAll(d.sym, 2), symGarmin: roundAll(d.symGarmin, 2),
      flight: roundAll(d.flight, 1), flightMs: roundAll(d.flightMs, 0), flightSrc: d.flightSrc,
      score: roundAll(d.score, 2), speed: arr(s, "speed", d.len),
    },
    laps: lapRows(doc, d),
  };
}

function drifts(ses) {
  return { form: n(ses.formDrift), rep: n(ses.repDrift), recovery: n(ses.recoveryDrift), easy: n(ses.easyDrift) };
}

// One table row from a series doc (the list's projection) and its summary.
function row(uid, doc, pod) {
  const p = pod || {};
  return {
    uid, activityId: String(doc.activityId), startTs: n(doc.startTs), type: runType(doc.subType),
    deviceName: doc.deviceName || null, distM: n(doc.distM), durSec: n(doc.durSec),
    gctL: n(p.gctL), gctR: n(p.gctR), cad: n(p.cad), sym: n(p.sym), flight: n(p.flight), score: n(p.score),
    drifts: drifts(doc.session || {}),
  };
}

module.exports = {
  RUN_MIN_CAD, RUN_MIN_SPEED_CMS, OUT_WIN, OUT_BAL_PTS, OUT_FOOT_PCT, flightPct, flightMs, flightFromSwing, symmetryPct, podGct, running,
  hasPodValues, podOutliers, podSecondOutliers, derive, summary, podFields, runType, lapTypeName, lapRows, detail, row,
};
