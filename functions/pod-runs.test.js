// ════════════════════════════════════════════════════════════════
// functions/pod-runs.test.js
//
// The Pod runs callables in functions/pod-runs.js over an in-memory
// Firestore: who may read whose pod runs (the athlete, their coach of record,
// the admin, the admin acting as an athlete; never another athlete or
// coach), which runs are listed (flagged pod runs, and pod runs stored
// before the flag; never a run without pod values), what a list reads, and
// one run's detail. Nothing leaves this machine. Run with plain node:
//
//   node functions/pod-runs.test.js
//
// All ids and values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs');
var path = require('path');

// ── In-memory Firestore: doc get, where, select and getAll field masks (real projections) ──
var store = new Map();
var reads = [];
function field(d, f) { return f.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, d); }
function project(d, fields) {
  if (!fields || d === undefined) return d;
  var out = {};
  fields.forEach(function (f) {
    var v = field(d, f);
    if (v === undefined) return;
    var parts = f.split('.'), o = out;
    parts.slice(0, -1).forEach(function (k) { o = o[k] = o[k] || {}; });
    o[parts[parts.length - 1]] = v;
  });
  return out;
}
function clone(d) { return d === undefined ? undefined : JSON.parse(JSON.stringify(d)); }
function Snap(ref, data) { this.ref = ref; this.id = ref.id; this.exists = data !== undefined; this._d = data; }
Snap.prototype.data = function () { return clone(this._d); };
function DocRef(p) { this.path = p; this.id = p.slice(p.lastIndexOf('/') + 1); }
DocRef.prototype.collection = function (n) { return new Query(this.path + '/' + n, [], null); };
DocRef.prototype.get = function () { reads.push('get ' + this.path); return Promise.resolve(new Snap(this, clone(store.get(this.path)))); };
function Query(coll, filters, fields) { this.coll = coll; this.filters = filters; this.fields = fields; }
Query.prototype.doc = function (id) { return new DocRef(this.coll + '/' + id); };
Query.prototype.where = function (f, op, v) { return new Query(this.coll, this.filters.concat([[f, op, v]]), this.fields); };
Query.prototype.select = function () { return new Query(this.coll, this.filters, Array.prototype.slice.call(arguments)); };
Query.prototype.get = function () {
  var self = this, docs = [];
  reads.push('query ' + this.coll + (this.fields ? ' select ' + this.fields.join(',') : ''));
  store.forEach(function (d, p) {
    if (p.slice(0, p.lastIndexOf('/')) !== self.coll) return;
    var ok = self.filters.every(function (w) {
      var x = field(d, w[0]);
      if (x == null) return false;
      return w[1] === '>=' ? x >= w[2] : w[1] === '<' ? x < w[2] : w[1] === '==' ? x === w[2] : false;
    });
    if (ok) docs.push(new Snap(new DocRef(p), clone(project(d, self.fields))));
  });
  return Promise.resolve({ docs: docs, size: docs.length, empty: !docs.length });
};
var db = {
  collection: function (n) { return new Query(n, [], null); },
  getAll: function () {
    var args = Array.prototype.slice.call(arguments), last = args[args.length - 1];
    var mask = last && !(last instanceof DocRef) ? args.pop().fieldMask : null;
    reads.push('getAll ' + args.map(function (r) { return r.path; }).join(',') + (mask ? ' mask ' + mask.join(',') : ''));
    return Promise.resolve(args.map(function (r) { return new Snap(r, clone(project(store.get(r.path), mask))); }));
  },
};

function HttpsError(code, message) { this.code = code; this.message = message; }
var fakes = {
  'firebase-admin': { firestore: function () { return db; } },
  'firebase-functions/v2/https': { onCall: function (opts, fn) { fn.opts = opts; return fn; }, HttpsError: HttpsError },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var pr = require('./pod-runs');
var pm = require('./pod-metrics');
Module._load = realLoad;

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; console.log('  FAIL ' + label + ': got ' + a + ', want ' + b); }
}
var queue = [];
function section(name, fn) { queue.push([name, fn]); }

// ── A made-up world ──
var ADMIN = '2z9Z3K5ZwShvadUuqZmwMv0s1Od2';
var DAY = 86400000, NOW = Date.now();
function user(uid, d) { store.set('users/' + uid, d); }
function series(uid, id, d) { store.set('users/' + uid + '/garminSeries/' + id, d); }
var POD_SERIES = {
  podGctL: [250, 240], podGctR: [240, 240], podCad: [176, 180], podSrc: [3, 3], speed: [330, 340],
  swingPct: [6720, 6800], formScore: [9500, 9200], gct: [262, 255], cadence: [176, 180], gctBalL: [5100, 5000],
  hr: [150, 152], power: [300, 310],
};
var SESSION = { avgHr: 151, formDrift: -1.5, repDrift: null, recoveryDrift: null, easyDrift: 0.8 };
function run(ts, extra) {
  return Object.assign({ activityId: 'x', startTs: ts, sport: 'running', subType: 'running', title: 'Made-up run',
    deviceName: 'Forerunner 000', distM: 8000, durSec: 2400, step: 5, n: 2, fromFile: true, series: POD_SERIES,
    laps: [{ startSec: 0, durSec: 10, distM: 30, lapPodGct: 245, lapFormScore: 93, lapType: 2 }], session: SESSION }, extra || {});
}
function reset() {
  store.clear();
  user(ADMIN, { displayName: 'Made-up Admin', role: 'coach', garminConnected: true });
  user('coach-1', { displayName: 'Coach One', role: 'coach' });
  user('coach-2', { displayName: 'Coach Two', role: 'coach' });
  user('ath-a', { displayName: 'Athlete A', coachUid: 'coach-1', garminConnected: true });
  user('ath-b', { displayName: 'Athlete B', coachUid: 'coach-1', garminConnected: true });
  user('ath-c', { email: 'c@example.com', coachUid: 'coach-2', garminConnected: true });
  user('ath-d', { displayName: 'Athlete D', coachUid: 'coach-1' });   // no Garmin link
  // ath-a: a flagged pod run, a pod run from before the flag, a strap-only data-field run, a run without the
  // data field, a summary-only doc, a ride, and an old pod run outside the default range
  series('ath-a', '101', run(NOW - 1 * DAY, { activityId: '101', hasPod: true, pod: pm.summary(POD_SERIES) }));
  series('ath-a', '102', run(NOW - 3 * DAY, { activityId: '102', subType: 'treadmill_running' }));
  series('ath-a', '103', run(NOW - 4 * DAY, { activityId: '103', series: { formScore: [9000], podGctL: [null], podGctR: [null], podCad: [null], hr: [140] } }));
  series('ath-a', '104', run(NOW - 5 * DAY, { activityId: '104', hasPod: false, series: { hr: [140] }, session: { avgHr: 140 } }));
  series('ath-a', '105', { activityId: '105', startTs: NOW - 2 * DAY, sport: 'running', fromFile: false, session: { avgHr: 140 } });
  series('ath-a', '106', run(NOW - 2 * DAY, { activityId: '106', sport: 'cycling', subType: 'cycling', hasPod: true, pod: {} }));
  series('ath-a', '107', run(NOW - 200 * DAY, { activityId: '107', hasPod: true, pod: pm.summary(POD_SERIES) }));
  series('ath-b', '201', run(NOW - 2 * DAY, { activityId: '201', hasPod: true, pod: pm.summary(POD_SERIES) }));
  series('ath-c', '301', run(NOW - 6 * DAY, { activityId: '301', hasPod: true, pod: pm.summary(POD_SERIES) }));
  series('coach-1', '401', run(NOW - 7 * DAY, { activityId: '401', hasPod: true, pod: pm.summary(POD_SERIES) }));
  reads = [];
}
function as(uid) { return uid ? { auth: { uid: uid } } : {}; }
function call(fn, uid, data) {
  return Promise.resolve().then(function () { return fn(Object.assign(as(uid), { data: data || {} })); })
    .then(function (v) { return { ok: v }; }, function (e) { return { err: e && e.code, msg: e && e.message }; });
}
function ids(r) { return r.ok ? r.ok.rows.map(function (x) { return x.uid + '/' + x.activityId; }) : r; }

section('the admin uid is the one in index.js and firestore.rules.txt', async function () {
  var idx = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  var rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules.txt'), 'utf8');
  eq('index.js', /const ADMIN_UID = "([^"]+)"/.exec(idx)[1], ADMIN);
  eq('rules isAdmin()', /function isAdmin\(\)[^}]*?"([^"]+)"/.exec(rules)[1], ADMIN);
  eq('the rules still keep garminSeries closed to clients', /match \/garminSeries\/\{activityId\} \{\s*allow read, write: if false;/.test(rules), true);
});

section('an athlete sees their own pod runs, newest first', async function () {
  reset();
  var r = await call(pr.listPodRuns, 'ath-a', {});
  eq('rows', ids(r), ['ath-a/101', 'ath-a/102']);
  eq('not multi, no athlete list', [r.ok.multi, r.ok.athletes], [false, []]);
  var a = r.ok.rows[0], b = r.ok.rows[1];
  eq('a flagged run uses its stored summary', [a.gctL, a.score, a.type, a.drifts.form], [pm.summary(POD_SERIES).gctL, 93.5, 'outdoor', -1.5]);
  eq('a run from before the flag gets the same summary from its series', [b.gctL, b.gctR, b.cad, b.sym, b.flight, b.score, b.type],
    [245, 240, 178, 50.51, pm.summary(POD_SERIES).flight, 93.5, 'treadmill']);
  eq('with its own uid, the same', ids(await call(pr.listPodRuns, 'ath-a', { uid: 'ath-a' })), ['ath-a/101', 'ath-a/102']);
});

section('a run without pod values is never listed', async function () {
  reset();
  var all = ids(await call(pr.listPodRuns, 'ath-a', { from: 0, to: NOW + DAY }));
  ['103', '104', '105', '106'].forEach(function (id) { eq('run ' + id + ' not listed', all.indexOf('ath-a/' + id), -1); });
  eq('the old pod run is listed when the range holds it', all, ['ath-a/101', 'ath-a/102', 'ath-a/107']);
});

section('what a list reads: no series arrays, except the pod series of unflagged runs', async function () {
  reset();
  await call(pr.listPodRuns, 'ath-a', {});
  var q = reads.filter(function (x) { return /^query users\/ath-a\/garminSeries/.test(x); });
  eq('one projected query', q.length === 1 && !/series/.test(q[0].replace('garminSeries', '')), true);
  var g = reads.filter(function (x) { return /^getAll .*garminSeries/.test(x); });
  eq('unflagged data-field runs only, pod fields only', g, ['getAll users/ath-a/garminSeries/102,users/ath-a/garminSeries/103 mask series.podGctL,series.podGctR,series.podCad,series.formScore,series.swingPct,series.speed']);
});

section('the date range', async function () {
  reset();
  eq('from / to', ids(await call(pr.listPodRuns, 'ath-a', { from: NOW - 2 * DAY, to: NOW })), ['ath-a/101']);
  eq('to is excluded', ids(await call(pr.listPodRuns, 'ath-a', { from: 0, to: NOW - 3 * DAY })), ['ath-a/107']);
  eq('backwards is refused', (await call(pr.listPodRuns, 'ath-a', { from: NOW, to: NOW - DAY })).err, 'invalid-argument');
});

section("another athlete's pod runs are refused", async function () {
  reset();
  eq('list', (await call(pr.listPodRuns, 'ath-b', { uid: 'ath-a' })).err, 'permission-denied');
  eq('detail', (await call(pr.getPodRun, 'ath-b', { uid: 'ath-a', activityId: '101' })).err, 'permission-denied');
  eq('detail of a run that does not exist: refused the same way', (await call(pr.getPodRun, 'ath-b', { uid: 'ath-a', activityId: '999' })).err, 'permission-denied');
  eq('signed out', (await call(pr.listPodRuns, null, {})).err, 'unauthenticated');
  eq('signed out, detail', (await call(pr.getPodRun, null, { uid: 'ath-a', activityId: '101' })).err, 'unauthenticated');
  eq('a malformed uid', (await call(pr.listPodRuns, 'ath-a', { uid: 'ath-a/garminSeries' })).err, 'invalid-argument');
  eq('a malformed id', (await call(pr.getPodRun, 'ath-a', { uid: 'ath-a', activityId: '../x' })).err, 'invalid-argument');
});

section('a coach sees their athletes, and only theirs', async function () {
  reset();
  eq('one athlete', ids(await call(pr.listPodRuns, 'coach-1', { uid: 'ath-a' })), ['ath-a/101', 'ath-a/102']);
  eq("another coach's athlete is refused", (await call(pr.listPodRuns, 'coach-2', { uid: 'ath-a' })).err, 'permission-denied');
  eq("another coach's athlete, detail", (await call(pr.getPodRun, 'coach-2', { uid: 'ath-a', activityId: '101' })).err, 'permission-denied');
  var all = await call(pr.listPodRuns, 'coach-1', {});
  eq('all of them, with their own', ids(all), ['ath-a/101', 'ath-b/201', 'ath-a/102', 'coach-1/401']);
  eq('multi', all.ok.multi, true);
  eq('athletes for the filter: the coach first, then by name', all.ok.athletes,
    [{ uid: 'coach-1', name: 'Coach One' }, { uid: 'ath-a', name: 'Athlete A' }, { uid: 'ath-b', name: 'Athlete B' }, { uid: 'ath-d', name: 'Athlete D' }]);
  eq("never another coach's athlete", ids(all).some(function (x) { return /^ath-c/.test(x); }), false);
  var c2 = await call(pr.listPodRuns, 'coach-2', {});
  eq('coach two', [ids(c2), c2.ok.athletes[1]], [['ath-c/301'], { uid: 'ath-c', name: 'c@example.com' }]);
});

section('an athlete with no athletes of their own is not multi', async function () {
  reset();
  var r = await call(pr.listPodRuns, 'ath-c', {});
  eq('own only', [ids(r), r.ok.multi], [['ath-c/301'], false]);
});

section('the admin sees everyone, and acting as an athlete sees what they see', async function () {
  reset();
  var all = await call(pr.listPodRuns, ADMIN, {});
  eq('every Garmin-linked athlete', ids(all), ['ath-a/101', 'ath-b/201', 'ath-a/102', 'ath-c/301']);
  eq('multi, admin first', [all.ok.multi, all.ok.athletes.map(function (a) { return a.uid; })], [true, [ADMIN, 'ath-a', 'ath-b', 'ath-c']]);
  eq('any one athlete', ids(await call(pr.listPodRuns, ADMIN, { uid: 'ath-c' })), ['ath-c/301']);
  // Acting as: the page passes the athlete's uid, the callable sees the admin's real sign-in.
  var asA = await call(pr.listPodRuns, ADMIN, { uid: 'ath-a' }), own = await call(pr.listPodRuns, 'ath-a', { uid: 'ath-a' });
  eq('acting as ath-a: the same rows ath-a gets', asA.ok.rows, own.ok.rows);
  eq('and not multi', asA.ok.multi, false);
  var d = await call(pr.getPodRun, ADMIN, { uid: 'ath-a', activityId: '101' });
  eq('detail as the admin', [d.ok && d.ok.activityId, d.ok && d.ok.uid], ['101', 'ath-a']);
});

section('getPodRun: one run for the charts', async function () {
  reset();
  var r = await call(pr.getPodRun, 'ath-a', { uid: 'ath-a', activityId: '101' });
  eq('the detail of the stored doc', r.ok, Object.assign(pm.detail(store.get('users/ath-a/garminSeries/101')), { uid: 'ath-a' }));
  eq('no raw series beyond the charted ones', Object.keys(r.ok.series).indexOf('power'), -1);
  eq('the coach', (await call(pr.getPodRun, 'coach-1', { uid: 'ath-a', activityId: '102' })).ok.activityId, '102');
  eq('a pod run from before the flag', (await call(pr.getPodRun, 'ath-a', { uid: 'ath-a', activityId: '102' })).ok.type, 'treadmill');
  eq('a numeric id is read as text', (await call(pr.getPodRun, 'ath-a', { uid: 'ath-a', activityId: 101 })).ok.activityId, '101');
  eq('a strap-only data-field run', (await call(pr.getPodRun, 'ath-a', { uid: 'ath-a', activityId: '103' })).err, 'not-found');
  eq('a run without the data field', (await call(pr.getPodRun, 'ath-a', { uid: 'ath-a', activityId: '104' })).err, 'not-found');
  eq('no such run', (await call(pr.getPodRun, 'ath-a', { uid: 'ath-a', activityId: '999' })).err, 'not-found');
  eq('missing arguments', (await call(pr.getPodRun, 'ath-a', { uid: 'ath-a' })).err, 'invalid-argument');
});

section('the backfill marks docs stored before the flag and brings old summaries up to date', async function () {
  var patchFor = require('../scripts/backfill-pod-runs').patchFor;
  eq('a pod run', patchFor(run(1, {})), { hasPod: true, pod: pm.summary(POD_SERIES) });
  eq('a run without pod values', patchFor(run(1, { series: { hr: [140] } })), { hasPod: false });
  var now = pm.summary(POD_SERIES), shuffled = {};
  Object.keys(now).reverse().forEach(function (k) { shuffled[k] = now[k]; });
  eq('marked, summary current (in any key order)', [patchFor(run(1, { hasPod: true, pod: now })), patchFor(run(1, { hasPod: true, pod: shuffled }))], [null, null]);
  eq('marked, summary from before readings were left out', patchFor(run(1, { hasPod: true, pod: { gctL: 1, gctR: 1, cad: 1, sym: 1, flight: 1, score: 1 } })), { pod: now });
  eq('marked not a pod run', patchFor(run(1, { hasPod: false })), null);
  eq('a summary only', patchFor({ fromFile: false }), null);
  eq('a file doc with its series omitted', patchFor(run(1, { series: null })), { hasPod: false });
});

section('clean-pod-run: one run cleaned second by second, only when the file matches what is stored', async function () {
  var cp = require('../scripts/clean-pod-run');
  // Made-up: 60 one-second records at 190 spm and 4.5 m/s; second 22 has a right
  // stride at the toe-off floor.
  var t0 = Date.UTC(2026, 0, 5, 15, 0, 0), records = [];
  for (var i = 0; i < 60; i++) {
    records.push({ timestamp: new Date(t0 + i * 1000).toISOString(), cadence: 95, enhanced_speed: 4.5,
      pod_gct_l: 185 + i % 3, pod_gct_r: i === 22 ? 120 : i >= 40 && i < 45 ? 0 : 170 + i % 2, pod_cad: 190, pod_src: 3, 'Flight Time': 67 });
  }
  var data = { records: records, laps: [], sessions: [{ sport: 'running', total_timer_time: 60, total_distance: 270 }] };
  var c = cp.cleanFit('9100', data);
  eq('seconds left out', c.seconds, { L: 0, R: 1 });
  eq('the raw rebuild keeps the low second', c.raw.series.podGctR[4], Math.round((170 + 171 + 120 + 171 + 170) / 5));
  eq('the cleaned bin is the mean of the other four', c.cleaned.series.podGctR[4], Math.round((170 + 171 + 171 + 170) / 4));
  eq('the left foot is untouched', c.cleaned.series.podGctL, c.raw.series.podGctL);
  eq('a bin with no right reading keeps no field Flight Time either (Pod runs would fall back to it)', [c.raw.series.swingPct[8], c.cleaned.series.podGctR[8], c.cleaned.series.swingPct[8]], [6700, null, null]);
  eq('elsewhere the field\'s Flight Time stays', c.cleaned.series.swingPct[7], 6700);
  var stored = { step: c.raw.step, n: c.raw.n, series: c.raw.series, hasPod: true, pod: pm.summary(c.raw.series) };
  var r = cp.patchFor(stored, c, 1234);
  eq('what it writes', Object.keys(r.patch), ['series.podGctL', 'series.podGctR', 'series.swingPct', 'pod', 'podCleaned']);
  eq('the new summary is the cleaned series\'', r.patch.pod, pm.summary(Object.assign({}, c.raw.series, { podGctL: c.cleaned.series.podGctL, podGctR: c.cleaned.series.podGctR, swingPct: c.cleaned.series.swingPct })));
  eq('podCleaned', [r.patch.podCleaned.at, r.patch.podCleaned.seconds, r.patch.podCleaned.rule], [1234, { L: 0, R: 1 }, cp.RULE]);
  eq('refuses a doc already cleaned', cp.patchFor(Object.assign({}, stored, { podCleaned: { at: 1 } }), c, 1).refuse, 'already cleaned');
  var other = JSON.parse(JSON.stringify(stored)); other.series.podGctR[0] = 999;
  eq('refuses when the file does not rebuild the stored series', cp.patchFor(other, c, 1).refuse, 'the file does not rebuild the stored pod series');
  eq('refuses a doc without a series', cp.patchFor({ step: 5, n: 0, series: null }, c, 1).refuse, 'no stored series for this activity');
});

section('both are callable with CORS', async function () {
  eq('options', [pr.listPodRuns.opts, pr.getPodRun.opts], [{ cors: true }, { cors: true }]);
});

(async function () {
  for (var i = 0; i < queue.length; i++) {
    console.log(queue[i][0]);
    try { await queue[i][1](); } catch (e) { failures++; checks++; console.log('  FAIL threw: ' + (e && e.stack || e)); }
  }
  console.log('\n' + checks + ' checks, ' + (checks - failures) + ' passed, ' + failures + ' failed');
  if (failures) process.exit(1);
})();
