// ════════════════════════════════════════════════════════════════
// courses/lib/metric-table.js
//
// The "metric-table" widget's arithmetic (docs/courses.md, "Metric table"):
// which of a runner's stored runs are repeats of one another, a span of time
// that holds enough of them, and each metric's day-to-day SD and smallest
// change worth acting on (MDC95 = 1.96 x sqrt(2) x SD, for one run against
// another). Pure: no page, no Firestore. Suite: courses/metric-table.test.js.
//
// A run here is a garminActivities doc as Training Analysis loads it
// (shared/run-dynamics-data.js), with r.lever and r._excl already set, and
// r.pod added by joinPods.
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var MIN_DAYS = 5;                 // the lesson's least: five separate days
var COUNTS = [5, 10, 20];         // what the widget offers
var MIN_SEC = 600;                // a shorter run is mostly warm-up
var TREADMILL_WITHIN = 120;       // days: how far back treadmill runs are still preferred
var DAY = 864e5;
var MDC = 1.96 * Math.SQRT2;

function pos(v) { return typeof v === 'number' && isFinite(v) && v > 0 ? v : null; }
function field(k) { return function (r) { return pos(r[k]); }; }
function pod(k) { return function (r) { return r.pod ? pos(r.pod[k]) : null; }; }

// The lesson's rows, in its order. dp: decimals of the SD and the change; the
// mean shows one fewer.
var METRICS = [
  { id: 'cadence',  label: 'Cadence',              unit: 'steps/min', dp: 1, get: field('cadence') },
  { id: 'gct',      label: 'Contact time',         unit: 'ms',        dp: 1, get: field('gct') },
  { id: 'vo',       label: 'Vertical oscillation', unit: 'cm',        dp: 2, get: field('vo') },
  { id: 'vratio',   label: 'Vertical ratio',       unit: '%',         dp: 2, get: field('vratio') },
  { id: 'stride',   label: 'Step length',          unit: 'm',         dp: 3, get: field('stride') },
  { id: 'gctBalL',  label: 'Contact-time balance', unit: '% left',    dp: 2, get: field('gctBalL') }
];
var POD_METRICS = [
  { id: 'podGctL',   label: 'Pod contact time, left',  unit: 'ms',          dp: 1, pod: true, get: pod('gctL') },
  { id: 'podGctR',   label: 'Pod contact time, right', unit: 'ms',          dp: 1, pod: true, get: pod('gctR') },
  { id: 'podCad',    label: 'Pod cadence',             unit: 'steps/min',   dp: 1, pod: true, get: pod('cad') },
  { id: 'podSym',    label: 'Pod contact balance',     unit: '% left',      dp: 2, pod: true, get: pod('sym') },
  { id: 'podFlight', label: 'Flight time',             unit: '% of a step', dp: 2, pod: true, get: pod('flight') },
  { id: 'podScore',  label: 'Form Score',              unit: 'points',      dp: 1, pod: true, get: pod('score') }
];

function ymd(ts) {
  var d = new Date(ts);
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}

// Body-weight support changes every metric here, so Lever runs are their own group.
function surfaceOf(r) {
  return r.lever ? 'lever' : /treadmill|virtual|indoor/i.test(r.type || '') ? 'treadmill' : 'outdoor';
}

// The runs that can be a repeat: long enough, with a pace and a cadence, and
// not excluded in Training Analysis. When at least five days have contact
// time, runs without it (Strava copies, a watch that has none) are left out,
// so the rows of the table come from the same runs.
function usable(runs) {
  var ok = (runs || []).filter(function (r) {
    return r && !r._excl && pos(r.ts) && pos(r.paceSec) && pos(r.durSec) >= MIN_SEC && pos(r.cadence);
  });
  var form = ok.filter(function (r) { return pos(r.gct); });
  return oneADay(form).length >= MIN_DAYS ? form : ok;
}

// One run per local day, the longest, newest first: two runs on one day are
// not two days of noise.
function oneADay(runs) {
  var by = {};
  runs.forEach(function (r) {
    var k = ymd(r.ts);
    if (!by[k] || r.durSec > by[k].durSec || (r.durSec === by[k].durSec && r.ts < by[k].ts)) by[k] = r;
  });
  return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return b.ts - a.ts; });
}

// sel: { surface, paceSec, band (s per mile either way), from?, to? (YYYY-MM-DD, both included) }
function matching(runs, sel) {
  return oneADay(runs.filter(function (r) {
    var d = ymd(r.ts);
    return surfaceOf(r) === sel.surface && Math.abs(Math.round(r.paceSec) - sel.paceSec) <= sel.band &&
      (!sel.from || d >= sel.from) && (!sel.to || d <= sel.to);
  }));
}

// The shortest span, ending with the newest match, that holds `count`
// matching days (or as many as there are): { from, to, days }, or null.
function spanFor(runs, sel, count) {
  var m = matching(runs, { surface: sel.surface, paceSec: sel.paceSec, band: sel.band }).slice(0, count);
  return m.length ? { from: ymd(m[m.length - 1].ts), to: ymd(m[0].ts), days: m.length } : null;
}

// The best pace on one surface: the one with the most matching days (up to
// count), then the most recent span, then the pace its runs sit closest to.
function bestOn(runs, surface, band, count) {
  var best = null, seen = {};
  runs.forEach(function (c) {
    var pace = Math.round(c.paceSec);
    if (surfaceOf(c) !== surface || seen[pace]) return;
    seen[pace] = true;
    var m = matching(runs, { surface: surface, paceSec: pace, band: band }).slice(0, count);
    var off = m.reduce(function (a, r) { return a + Math.abs(r.paceSec - pace); }, 0) / m.length;
    var x = { days: m.length, oldest: m[m.length - 1].ts, off: off,
      sel: { surface: surface, paceSec: pace, band: band, from: ymd(m[m.length - 1].ts), to: ymd(m[0].ts) } };
    if (!best || x.days > best.days || (x.days === best.days && (x.oldest > best.oldest || (x.oldest === best.oldest && x.off < best.off)))) best = x;
  });
  return best;
}

// A selection with `count` repeat runs on separate days, or the most there
// are; null when no surface has five. A treadmill holds the speed, so it wins
// when it has as many days within the last TREADMILL_WITHIN. Lever runs are
// never suggested.
function suggest(runs, count, band, now) {
  var t = bestOn(runs, 'treadmill', band, count), o = bestOn(runs, 'outdoor', band, count);
  if (t && t.days < MIN_DAYS) t = null;
  if (o && o.days < MIN_DAYS) o = null;
  if (!t || !o) return t || o ? (t || o).sel : null;
  if (t.days !== o.days) return (t.days > o.days ? t : o).sel;
  return (t.oldest >= now - TREADMILL_WITHIN * DAY || t.oldest >= o.oldest ? t : o).sel;
}

// Sample SD (n - 1) and the change it makes detectable; both null under five days.
function stats(values) {
  var v = values.filter(function (x) { return x !== null; }), n = v.length;
  if (!n) return { n: 0, mean: null, sd: null, mdc: null };
  var mean = v.reduce(function (a, x) { return a + x; }, 0) / n;
  if (n < MIN_DAYS) return { n: n, mean: mean, sd: null, mdc: null };
  var sd = Math.sqrt(v.reduce(function (a, x) { return a + (x - mean) * (x - mean); }, 0) / (n - 1));
  return { n: n, mean: mean, sd: sd, mdc: MDC * sd };
}

// The table's rows for the chosen runs: the watch's six always, the pods' when
// any chosen run has pod values.
function rows(runs) {
  var list = METRICS.concat(runs.some(function (r) { return r.pod; }) ? POD_METRICS : []);
  return list.map(function (m) {
    var s = stats(runs.map(m.get));
    return { id: m.id, label: m.label, unit: m.unit, dp: m.dp, pod: !!m.pod, n: s.n, mean: s.mean, sd: s.sd, mdc: s.mdc };
  });
}

// listPodRuns rows onto their runs: by Garmin activity id, else by a start
// within a minute (the same run imported from a file).
function joinPods(runs, podRows) {
  var byId = {};
  (podRows || []).forEach(function (p) { byId[String(p.activityId)] = p; });
  runs.forEach(function (r) {
    r.pod = (r.garminActivityId != null && byId[String(r.garminActivityId)]) ||
      (podRows || []).filter(function (p) { return pos(p.startTs) && Math.abs(p.startTs - r.ts) <= 60000; })[0] || null;
  });
  return runs;
}

// What would make the chosen runs something other than repeats of one
// another: more than one recorder, or a strap worn on only some of them.
function mixed(runs) {
  var dev = {}, bal = 0;
  runs.forEach(function (r) {
    if (r.deviceName) dev[r.deviceName] = true;
    else if (r.source === 'coros') dev.COROS = true;
    if (pos(r.gctBalL)) bal++;
  });
  return { devices: Object.keys(dev).sort(), noBalance: bal && bal < runs.length ? runs.length - bal : 0 };
}

// The Garmin devices behind these runs, for the credit line their numbers
// carry: "Garmin <model>", or plain "Garmin" when the model is unknown.
function garminNames(runs) {
  var out = [];
  runs.forEach(function (r) {
    if (r.source !== 'garmin') return;
    var d = String(r.deviceName || '').trim().replace(/^garmin(\s+|$)/i, '');
    var n = d && d.toLowerCase() !== 'unknown' ? 'Garmin ' + d : 'Garmin';
    if (out.indexOf(n) < 0) out.push(n);
  });
  return out.sort();
}

var api = { MIN_DAYS: MIN_DAYS, COUNTS: COUNTS, MIN_SEC: MIN_SEC, METRICS: METRICS, POD_METRICS: POD_METRICS,
  ymd: ymd, surfaceOf: surfaceOf, usable: usable, oneADay: oneADay, matching: matching, spanFor: spanFor,
  bestOn: bestOn, suggest: suggest, stats: stats, rows: rows, joinPods: joinPods, mixed: mixed, garminNames: garminNames };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseMetricTable = api;
})(this);
