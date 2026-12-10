// Compact activity series (pure, no Firebase): every linked athlete's runs,
// and every sport for the accounts in GARMIN_SERIES_UIDS. The inbox worker builds one from each pushed FIT file it parses
// in memory and stores it at users/{uid}/garminSeries/{activityId}; the FIT
// itself is never kept, and neither are GPS positions. esMcp serves these
// docs to Claude. A file with pod data also keeps the data field's values
// at full resolution (buildPodData, users/{uid}/garminPodData). Shape and
// units: docs/garmin-series.md.
"use strict";
const lib = require("./garmin-lib");
const pm = require("./pod-metrics");

// The series fields that come from the athlete's Connect IQ data field (FIT
// developer fields). An activity recorded without it stores none of them.
const DEV_FIELDS = ["podGctL", "podGctR", "podCad", "podSrc", "formScore", "swingPct"];
// Series fields, in the order they are stored.
const FIELDS = ["power", "speed", "hr", "cadence", "alt", "gct", "vo", "stepLen", "gctBalL"].concat(DEV_FIELDS);
const BASE_FIELDS = FIELDS.filter((f) => !DEV_FIELDS.includes(f));
// Fields binned to the last value in the bin, not the mean.
const LAST = ["alt", "podSrc"];
// Bin widths a series is stored or served at, in seconds.
const STEPS = [5, 10, 30];
// Firestore's limit is 1 MiB a doc; a series above this is binned coarser.
const MAX_DOC_BYTES = 800 * 1024;

// The uids whose every sport gets a series (all-sport intake), from the
// comma-separated GARMIN_SERIES_UIDS. Empty when it is unset. Runs get one
// for every linked athlete, listed or not.
function seriesUids(env) {
  return String((env || process.env).GARMIN_SERIES_UIDS || "")
    .split(",").map((s) => s.trim()).filter(Boolean);
}

// Whether an activity of this Garmin type, for this uid, gets a series doc:
// any run, or any activity of a listed uid.
function keepsSeries(uid, activityType, env) {
  return !!lib.runTypeFor(activityType) || seriesUids(env).includes(uid);
}

// Garmin activityType -> "running" | "cycling" | "swimming" | the type
// lowercased (e.g. "strength_training"). null when Garmin sent none.
function sportFor(activityType) {
  const t = String(activityType || "").trim().toUpperCase();
  if (!t) return null;
  if (lib.runTypeFor(t) || /RUN/.test(t)) return "running";
  if (/CYCL|BIK|RIDE|BMX/.test(t)) return "cycling";
  if (/SWIM/.test(t)) return "swimming";
  return t.toLowerCase();
}

function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
// Running-form values and heart rate can't be 0, so 0 = absent.
function pos(v) { return typeof v === "number" && isFinite(v) && v > 0 ? v : null; }
function nonNeg(v) { return typeof v === "number" && isFinite(v) && v >= 0 ? v : null; }
function round(v, dp) {
  if (v == null) return null;
  const f = Math.pow(10, dp || 0);
  return Math.round(v * f) / f;
}
function msOf(t) {
  if (t instanceof Date) return t.getTime();
  if (typeof t === "number") return t;
  if (typeof t === "string" && t) return new Date(t).getTime();
  return NaN;
}

// A developer-field number as the data field wrote it. fit-file-parser
// decodes a float32 into a double (243.4 reads as 243.39999389...), so a
// fraction is cut back to float32's 7 significant digits. An invalid float32
// arrives as NaN and is null here.
function devNum(v) {
  if (num(v) == null) return null;
  return Number.isInteger(v) ? v : Number(v.toPrecision(7));
}
function scaled(v, by) { return num(v) == null ? null : v * by; }
function anyValue(o) { return Object.keys(o).some((k) => o[k] != null); }

// One FIT record -> the stored units, or null per field when it is absent.
// fit-file-parser runs with speedUnit "m/s" and lengthUnit "m", and keys a
// developer field by its FIT field name, as written ("Form Score").
function recordValues(r, running) {
  const cad = nonNeg(r.cadence);
  const spd = nonNeg(r.enhanced_speed != null ? r.enhanced_speed : r.speed);
  const alt = num(r.enhanced_altitude != null ? r.enhanced_altitude : r.altitude);
  const bal = pos(r.stance_time_balance);
  return {
    power: nonNeg(r.power),
    speed: spd == null ? null : spd * 100,
    hr: pos(r.heart_rate),
    // Running cadence is per leg in the FIT, as in dynamicsFromFitSession.
    cadence: cad == null ? null : (cad + (num(r.fractional_cadence) || 0)) * (running ? 2 : 1),
    alt: alt == null ? null : alt * 10,
    gct: pos(r.stance_time),
    vo: pos(r.vertical_oscillation),
    stepLen: pos(r.step_length),
    gctBalL: bal == null ? null : bal * 100,
    // The data field's values. A pod GCT or cadence of 0 means no pod data.
    podGctL: pos(r.pod_gct_l),
    podGctR: pos(r.pod_gct_r),
    podCad: pos(r.pod_cad),
    podSrc: num(r.pod_src),
    formScore: scaled(r["Form Score"], 100),
    swingPct: scaled(r["Flight Time"], 100),
  };
}

// The data field's lap and session values, in the units it wrote them.
function lapDevFields(l) {
  const type = l["Lap Type"];
  return {
    lapPodGct: pos(devNum(l["Lap GCT"])),
    lapFormScore: devNum(l["Lap Form Score"]),
    lapType: typeof type === "string" ? type.trim() || null : devNum(type),
  };
}
// TBR Form Score 1.0 renamed "Recovery Drift" to "Rec Drift" and added "Easy
// Drift"; files from 4.6 and older carry the old name.
function sessionDevFields(s) {
  const rec = devNum(s["Rec Drift"]);
  return {
    formDrift: devNum(s["Form Drift"]), repDrift: devNum(s["Rep Drift"]),
    recoveryDrift: rec != null ? rec : devNum(s["Recovery Drift"]), easyDrift: devNum(s["Easy Drift"]),
  };
}

// records (sorted, each with a finite .ms and its recordValues as .v) ->
// { n, series } of the given fields at step seconds, bin k covering
// [t0 + k*step, t0 + (k+1)*step). Each value is the rounded mean of the
// records in the bin that carry it (altitude and podSrc: the last one); a
// bin with no records (a timer pause) is null in every field.
function binRecords(records, step, t0, fields) {
  if (!records.length) {
    const empty = {};
    fields.forEach((f) => { empty[f] = []; });
    return { n: 0, series: empty };
  }
  const w = step * 1000;
  // floor + 1, not ceil: the last record always has a bin, also when the
  // elapsed time is an exact multiple of the step.
  const n = Math.floor((records[records.length - 1].ms - t0) / w) + 1;
  const sum = {}, cnt = {}, series = {};
  fields.forEach((f) => { sum[f] = new Float64Array(n); cnt[f] = new Uint32Array(n); });
  const seen = new Uint8Array(n);
  for (const r of records) {
    const k = Math.min(n - 1, Math.max(0, Math.floor((r.ms - t0) / w)));
    seen[k] = 1;
    for (const f of fields) {
      const x = r.v[f];
      if (x == null) continue;
      if (LAST.includes(f)) { sum[f][k] = x; cnt[f][k] = 1; } else { sum[f][k] += x; cnt[f][k]++; }
    }
  }
  for (const f of fields) {
    const out = new Array(n);
    for (let k = 0; k < n; k++) out[k] = seen[k] && cnt[f][k] ? Math.round(sum[f][k] / cnt[f][k]) : null;
    series[f] = out;
  }
  return { n, series };
}

// A stored series re-binned from fromStep to a coarser toStep (a multiple of
// it): mean of the non-null values in each group (alt and podSrc: the last),
// null when none. fields limits what is returned (default: the base fields,
// and the data field's when the series has them). A toStep that is not a
// coarser multiple returns the series as stored.
function rebin(series, fromStep, toStep, fields) {
  const src = series || {};
  const want = fields && fields.length ? fields.filter((f) => FIELDS.includes(f))
    : FIELDS.filter((f) => !DEV_FIELDS.includes(f) || Array.isArray(src[f]));
  const factor = toStep / fromStep;
  const coarser = toStep > fromStep && Number.isInteger(factor);
  const out = {};
  let n = 0;
  for (const f of want) {
    const a = Array.isArray(src[f]) ? src[f] : [];
    n = Math.max(n, coarser ? Math.ceil(a.length / factor) : a.length);
    if (!coarser) { out[f] = a.slice(); continue; }
    const b = new Array(Math.ceil(a.length / factor));
    for (let k = 0; k < b.length; k++) {
      let s = 0, c = 0, last = null;
      for (let i = k * factor; i < Math.min(a.length, (k + 1) * factor); i++) {
        if (a[i] == null) continue;
        s += a[i]; c++; last = a[i];
      }
      b[k] = c ? (LAST.includes(f) ? last : Math.round(s / c)) : null;
    }
    out[f] = b;
  }
  return { step: coarser ? toStep : fromStep, n, series: out };
}

function avgSpeedCms(x) {
  const v = nonNeg(x.enhanced_avg_speed != null ? x.enhanced_avg_speed : x.avg_speed);
  return v == null ? null : Math.round(v * 100);
}

// fit-file-parser's profile gives training_load_peak a scale of 1; the FIT
// SDK profile's is 65536, so the raw value is scaled here.
const TRAINING_LOAD_SCALE = 65536;

// FIT session -> the session block. Running cadence, vertical ratio and the
// other running dynamics use dynamicsFromFitSession's rules; vo and step
// length stay in mm, GCT balance in percent. null for anything the FIT lacks.
function sessionFields(s, running) {
  s = s || {};
  const dyn = lib.dynamicsFromFitSession(s);
  const load = num(s.training_load_peak);
  return {
    avgHr: pos(s.avg_heart_rate), maxHr: pos(s.max_heart_rate),
    avgPower: nonNeg(s.avg_power), normPower: pos(s.normalized_power),
    avgSpeedCms: avgSpeedCms(s),
    totalAscentM: num(s.total_ascent), totalDescentM: num(s.total_descent),
    avgCadence: running ? dyn.cadence : round(nonNeg(s.avg_cadence), 1),
    avgGct: round(pos(s.avg_stance_time), 1), avgVo: round(pos(s.avg_vertical_oscillation), 1),
    avgStepLen: round(pos(s.avg_step_length), 1), avgVratio: round(dyn.vratio, 2),
    avgGctBalL: round(pos(s.avg_stance_time_balance), 2),
    aerobicTE: num(s.total_training_effect), anaerobicTE: num(s.total_anaerobic_training_effect),
    trainingLoad: load == null ? null : round(load / TRAINING_LOAD_SCALE, 1),
    intensityFactor: num(s.intensity_factor), thresholdPower: pos(s.threshold_power),
    tss: num(s.training_stress_score),
  };
}

function lapFields(l, t0) {
  const start = msOf(l.start_time);
  return {
    startSec: isFinite(start) && isFinite(t0) ? round((start - t0) / 1000, 1) : null,
    durSec: round(pos(l.total_timer_time != null ? l.total_timer_time : l.total_elapsed_time), 1),
    distM: round(nonNeg(l.total_distance), 1),
    avgHr: pos(l.avg_heart_rate),
    avgSpeedCms: avgSpeedCms(l),
    avgPower: nonNeg(l.avg_power),
  };
}

// Firestore's stored size, roughly: 8 bytes a number, 1 a null, plus the rest
// of the doc as JSON. Counts every series field the doc carries, the data
// field's included.
function estimateBytes(doc) {
  let b = 0;
  const s = doc.series || {};
  for (const f of FIELDS) for (const v of s[f] || []) b += v == null ? 1 : 8;
  const rest = Object.assign({}, doc, { series: null });
  return b + JSON.stringify(rest).length;
}

function itemFields(item) {
  const title = String(item.activityName || "");
  return {
    activityId: String(item.activityId),
    sport: sportFor(item.activityType),
    subType: item.activityType ? String(item.activityType).toLowerCase() : null,
    title,
    deviceName: lib.cleanDevice(item.deviceName),
  };
}

// The series doc for an activity file: item is the queued activityFiles item,
// fitData fit-file-parser's "list" output ({ records, laps, sessions }). The
// series is binned at step seconds, then at each coarser step in STEPS while
// the doc would be over MAX_DOC_BYTES; if even the coarsest is, the doc keeps
// session and laps only, with series null and seriesOmitted true (the caller
// logs it). null without an activity id or a start time.
//
// When the file carries a value from the Connect IQ data field anywhere, the
// series has all of DEV_FIELDS, every lap the three lap values and the session
// the four drifts, null where absent. Otherwise none of them are added.
// Every file doc has hasPod: true when the series has a pod GCT or pod
// cadence value, and then also pod, the run's averages for Training
// Analysis's Pod runs table (pod-metrics.js). A summary never carries either.
function buildSeriesDoc(item, fitData, step) {
  step = step || STEPS[0];
  if (!item || item.activityId == null) return null;
  const data = fitData || {};
  const base = itemFields(item);
  const running = base.sport === "running";
  const records = (data.records || [])
    .map((rec) => ({ rec, ms: msOf(rec && rec.timestamp) }))
    .filter((r) => r.rec && isFinite(r.ms))
    .sort((a, b) => a.ms - b.ms)
    .map((r) => ({ ms: r.ms, v: recordValues(r.rec, running) }));
  const sessions = data.sessions || [];
  const s = sessions.find((x) => String(x.sport || "").toLowerCase() === base.sport) || sessions[0] || null;
  const t0 = records.length ? records[0].ms
    : s && s.start_time ? msOf(s.start_time) : Number(item.startTimeInSeconds) * 1000;
  if (!isFinite(t0)) return null;

  const lapDev = (data.laps || []).map(lapDevFields);
  const sessionDev = sessionDevFields(s || {});
  const dev = anyValue(sessionDev) || lapDev.some(anyValue) ||
    records.some((r) => DEV_FIELDS.some((f) => r.v[f] != null));
  const fields = dev ? FIELDS : BASE_FIELDS;
  const doc = Object.assign(base, {
    startTs: t0,
    durSec: s ? round(pos(s.total_timer_time != null ? s.total_timer_time : s.total_elapsed_time), 1) : null,
    distM: s ? round(nonNeg(s.total_distance), 1) : null,
    step: null, n: 0, series: null,
    laps: (data.laps || []).map((l, i) => Object.assign(lapFields(l, t0), dev ? lapDev[i] : {})),
    session: Object.assign(sessionFields(s, running), dev ? sessionDev : {}),
    fromFile: true,
  });
  // hasPod (every file doc) and, for a pod run, its averages (pod-metrics.js),
  // from the series as stored; with the series omitted, from the coarsest one.
  let b = null;
  for (const st of STEPS.filter((x) => x >= step)) {
    b = binRecords(records, st, t0, fields);
    const candidate = Object.assign({}, doc, { step: st, n: b.n, series: b.series }, pm.podFields(b.series));
    if (estimateBytes(candidate) <= MAX_DOC_BYTES) return candidate;
  }
  return Object.assign(doc, { seriesOmitted: true }, pm.podFields(b ? b.series : null));
}

// The data field's record values that an activity with pod data keeps at full
// resolution (users/{uid}/garminPodData), by FIT field name, as TBR Form Score
// and the TBRPod collection field write them. Garmin's own values stay in the
// series at 5 s; another app's developer fields are never kept.
const POD_DATA_FIELDS = ["pod_gct_l", "pod_gct_r", "pod_cad", "pod_src", "Form Score", "Flight Time", "tbr_evt"];
// Records per garminPodData doc: 2 h at 1 Hz, under 500 KB of Firestore's 1 MiB.
const POD_PART_RECORDS = 7200;

// The garminPodData doc id of part k of an activity: the activity id for the
// first part, so most runs are one doc found by its id.
function podDataId(activityId, k) {
  return k ? `${activityId}_${k}` : String(activityId);
}

// An activity file's pod data: every record that carries one of
// POD_DATA_FIELDS, each value as the data field wrote it (a number, or null
// where the record lacks it; the parser drops an invalid integer code and
// reads an invalid float as null; 0 stays 0), with t its whole seconds since
// startTs, the series' start (its first record). null without an activity id
// or when no record has a pod GCT or pod cadence above 0 (the Pod runs and
// pod-fits.js rule). parts: the docs to store, POD_PART_RECORDS records each;
// the first holds the count. A field no record carries is left out.
function buildPodData(item, fitData) {
  if (!item || item.activityId == null) return null;
  const all = ((fitData || {}).records || [])
    .map((rec) => ({ rec, ms: msOf(rec && rec.timestamp) }))
    .filter((r) => r.rec && isFinite(r.ms))
    .sort((a, b) => a.ms - b.ms);
  if (!all.some((r) => pos(r.rec.pod_gct_l) || pos(r.rec.pod_gct_r) || pos(r.rec.pod_cad))) return null;
  const t0 = all[0].ms;
  const rows = all.filter((r) => POD_DATA_FIELDS.some((f) => devNum(r.rec[f]) != null));
  const fields = POD_DATA_FIELDS.filter((f) => rows.some((r) => devNum(r.rec[f]) != null));
  const activityId = String(item.activityId);
  const count = Math.ceil(rows.length / POD_PART_RECORDS);
  const parts = [];
  for (let k = 0; k < count; k++) {
    const slice = rows.slice(k * POD_PART_RECORDS, (k + 1) * POD_PART_RECORDS);
    const values = {};
    for (const f of fields) values[f] = slice.map((r) => devNum(r.rec[f]));
    parts.push(Object.assign({ activityId, startTs: t0, part: k, n: slice.length },
      k ? {} : { parts: count }, { t: slice.map((r) => Math.round((r.ms - t0) / 1000)), values }));
  }
  return { activityId, startTs: t0, parts };
}

// What an activity summary (no file yet) gives the series doc: identity,
// duration and distance, and the session values a summary carries.
function seriesFromSummary(item) {
  if (!item || item.activityId == null) return null;
  const start = Number(item.startTimeInSeconds);
  if (!isFinite(start)) return null;
  const base = itemFields(item);
  const spd = nonNeg(item.averageSpeedInMetersPerSecond);
  return Object.assign(base, {
    startTs: start * 1000,
    durSec: pos(item.durationInSeconds),
    distM: nonNeg(item.distanceInMeters),
    session: {
      avgHr: pos(item.averageHeartRateInBeatsPerMinute), maxHr: pos(item.maxHeartRateInBeatsPerMinute),
      avgSpeedCms: spd == null ? null : Math.round(spd * 100),
      totalAscentM: num(item.totalElevationGainInMeters), totalDescentM: num(item.totalElevationLossInMeters),
      avgCadence: base.sport === "running" ? lib.summaryCadence(item.averageRunCadenceInStepsPerMinute) : null,
    },
  });
}

function empty(v) { return v == null || v === ""; }

// The stored series doc once add is applied to have (the stored doc, or null).
// A file's values replace a summary's, but a value the file lacks keeps the
// summary's; once a file has landed (have.fromFile) a summary only fills what
// is still empty. An empty title never replaces a stored one. Same rule as
// runUpdate in garmin.js.
function mergeSeries(have, add, fromFile) {
  const out = Object.assign({}, have || {});
  const fillOnly = !fromFile && !!(have && have.fromFile);
  for (const k of Object.keys(add)) {
    if (k === "session") continue;
    const v = add[k];
    if (empty(v)) continue;
    if (fillOnly && !empty(out[k])) continue;
    out[k] = v;
  }
  const hs = (have && have.session) || {}, as = add.session || {};
  const session = {};
  for (const k of new Set(Object.keys(hs).concat(Object.keys(as)))) {
    const hv = hs[k] === undefined ? null : hs[k], av = as[k] === undefined ? null : as[k];
    session[k] = av == null || (fillOnly && hv != null) ? hv : av;
  }
  out.session = session;
  out.fromFile = !!(fromFile || (have && have.fromFile));
  return out;
}

module.exports = {
  FIELDS, DEV_FIELDS, STEPS, MAX_DOC_BYTES, seriesUids, keepsSeries, sportFor, buildSeriesDoc, rebin,
  seriesFromSummary, mergeSeries, estimateBytes,
  POD_DATA_FIELDS, POD_PART_RECORDS, podDataId, buildPodData,
};
