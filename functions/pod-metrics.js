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

// Per bin, from the stored series: the pod's GCT (mean of both feet), flight
// % and ms with where each flight value came from ("pod" or "field"), pod and
// Garmin GCT balance, and the stored Form Score. Unrounded.
function derive(series) {
  const s = series || {};
  let len = 0;
  for (const f of Object.keys(s)) if (Array.isArray(s[f])) len = Math.max(len, s[f].length);
  const L = arr(s, "podGctL", len), R = arr(s, "podGctR", len), cad = arr(s, "podCad", len);
  const speed = arr(s, "speed", len), swing = arr(s, "swingPct", len), bal = arr(s, "gctBalL", len);
  const score = arr(s, "formScore", len);
  const out = { len, gct: [], flight: [], flightMs: [], flightSrc: [], sym: [], symGarmin: [], score: [] };
  for (let i = 0; i < len; i++) {
    const g = podGct(L[i], R[i]);
    let fl = null, ms = null, src = null;
    if (g != null && cad[i] != null) {
      // Pod values present: flight from them while running, none otherwise.
      if (running(cad[i], speed[i])) { fl = flightPct(g, cad[i]); ms = flightMs(g, cad[i]); src = "pod"; }
    } else if (swing[i] != null) {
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

// A run's averages for the table: the mean of the bins that have each value.
function summary(series) {
  const d = derive(series);
  return {
    gctL: round(mean(d.gctL), 1), gctR: round(mean(d.gctR), 1), cad: round(mean(d.cad), 1),
    sym: round(mean(d.sym), 2), flight: round(mean(d.flight), 1), score: round(mean(d.score), 1),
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
// next lap's (the last to the end of the series); its flight % and pod
// cadence are the means of the bins whose middle falls in it (the cadence
// as the run's summary takes it, every bin with a value).
function lapRows(doc, d) {
  const step = n(doc.step) || 5;
  const end = (d.len || 0) * step;
  const laps = Array.isArray(doc.laps) ? doc.laps : [];
  return laps.map((l, i) => {
    const start = n(l.startSec);
    const next = laps.slice(i + 1).map((x) => n(x.startSec)).find((x) => x != null);
    const stop = next != null ? next : end;
    let fl = null, cad = null;
    if (start != null) {
      const fv = [], cv = [];
      for (let k = 0; k < d.len; k++) {
        const mid = (k + 0.5) * step;
        if (mid >= start && mid < stop) { fv.push(d.flight[k]); cv.push(d.cad[k]); }
      }
      fl = round(mean(fv), 1);
      cad = round(mean(cv), 1);
    }
    return {
      lap: i + 1, type: lapTypeName(l.lapType), startSec: start, endSec: start == null ? null : stop,
      durSec: n(l.durSec), distM: n(l.distM),
      podGct: n(l.lapPodGct), cad, formScore: n(l.lapFormScore), flight: fl,
    };
  });
}

function roundAll(a, dp) { return a.map((v) => round(v, dp)); }

// One run for the detail view: identity, the summary, the drifts, the chart
// series (bin k starts k × step seconds after the first record) and the laps.
function detail(doc) {
  const s = doc.series || {};
  const d = derive(s);
  const ses = doc.session || {};
  return {
    activityId: String(doc.activityId), startTs: n(doc.startTs), type: runType(doc.subType),
    title: doc.title || "", deviceName: doc.deviceName || null,
    distM: n(doc.distM), durSec: n(doc.durSec), step: n(doc.step) || 5, n: d.len,
    pod: doc.pod || summary(s),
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
  RUN_MIN_CAD, RUN_MIN_SPEED_CMS, flightPct, flightMs, flightFromSwing, symmetryPct, podGct, running,
  hasPodValues, derive, summary, podFields, runType, lapTypeName, lapRows, detail, row,
};
