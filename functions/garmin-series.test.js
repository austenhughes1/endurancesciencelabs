// ════════════════════════════════════════════════════════════════
// functions/garmin-series.test.js
//
// The series builder in functions/garmin-series.js: binning, units, laps,
// session values, the size fallback, re-binning and the summary/file merge.
// Pure: no Firebase, no FIT parser (garmin.test.js runs real FIT files).
// Run with plain node:
//
//   node functions/garmin-series.test.js
//
// All values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var gs = require('./garmin-series');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; console.log('  FAIL ' + label + ': got ' + a + ', want ' + b); }
}
function section(name, fn) {
  console.log(name);
  try { fn(); } catch (e) { failures++; checks++; console.log('  FAIL threw: ' + (e && e.stack || e)); }
}

var T0 = 1800000000000;
// A record t seconds after T0, as fit-file-parser's "list" mode gives it.
function rec(t, f) { return Object.assign({ timestamp: new Date(T0 + t * 1000) }, f || {}); }
function item(extra) {
  return Object.assign({ userId: 'g-1', activityId: 4242, activityType: 'RUNNING', activityName: 'Made-up run', deviceName: 'Test Watch' }, extra || {});
}
function copy(o, extra) { return Object.assign({}, o, extra); }
var BASE_FIELDS = ['power', 'speed', 'hr', 'cadence', 'alt', 'gct', 'vo', 'stepLen', 'gctBalL'];

section('sportFor maps Garmin activity types', function () {
  eq('runs', ['RUNNING', 'TREADMILL_RUNNING', 'TRAIL_RUNNING', 'VIRTUAL_RUN', 'INDOOR_RUNNING'].map(gs.sportFor), ['running', 'running', 'running', 'running', 'running']);
  eq('rides', ['CYCLING', 'ROAD_BIKING', 'INDOOR_CYCLING', 'VIRTUAL_RIDE', 'MOUNTAIN_BIKING', 'GRAVEL_CYCLING'].map(gs.sportFor), ['cycling', 'cycling', 'cycling', 'cycling', 'cycling', 'cycling']);
  eq('swims', ['LAP_SWIMMING', 'OPEN_WATER_SWIMMING'].map(gs.sportFor), ['swimming', 'swimming']);
  eq('anything else, lowercased', [gs.sportFor('STRENGTH_TRAINING'), gs.sportFor('yoga')], ['strength_training', 'yoga']);
  eq('none', [gs.sportFor(''), gs.sportFor(undefined)], [null, null]);
});

section('keepsSeries: every run, and every activity of a listed uid', function () {
  var env = { GARMIN_SERIES_UIDS: 'u-s' };
  eq('a run, not listed', gs.keepsSeries('u-a', 'RUNNING', env), true);
  eq('a treadmill run, not listed', gs.keepsSeries('u-a', 'TREADMILL_RUNNING', env), true);
  eq('a ride, not listed', gs.keepsSeries('u-a', 'ROAD_BIKING', env), false);
  eq('no type, not listed', gs.keepsSeries('u-a', undefined, env), false);
  eq('a ride, listed', gs.keepsSeries('u-s', 'ROAD_BIKING', env), true);
  eq('a run, list unset', gs.keepsSeries('u-a', 'RUNNING', {}), true);
});

section('seriesUids reads the comma-separated allow-list', function () {
  eq('unset', gs.seriesUids({}), []);
  eq('spaces and empties dropped', gs.seriesUids({ GARMIN_SERIES_UIDS: ' u-1 , ,u-2,' }), ['u-1', 'u-2']);
});

section('bins are the mean of the records in each 5 s window; altitude is the last value', function () {
  var records = [
    rec(0, { heart_rate: 140, power: 300, speed: 3.0, altitude: 1600.4 }),
    rec(1, { heart_rate: 142, power: 310, speed: 3.2, altitude: 1600.8 }),
    rec(4, { heart_rate: 150, power: 0, speed: 3.4, altitude: 1601.2 }),
    rec(5, { heart_rate: 151, speed: 3.5 }),
    rec(9.9, { heart_rate: 153, speed: 3.7, altitude: 1603 }),
  ];
  var d = gs.buildSeriesDoc(item(), { records: records, sessions: [], laps: [] });
  eq('step and n', [d.step, d.n], [5, 2]);
  eq('hr mean, rounded', d.series.hr, [144, 152]);
  eq('power mean; 0 W is a value', d.series.power, [203, null]);
  eq('speed m/s -> cm/s', d.series.speed, [320, 360]);
  eq('alt m -> dm, last value in the bin', d.series.alt, [16012, 16030]);
  eq('the nine base fields only', Object.keys(d.series), BASE_FIELDS);
  eq('every field has n values', BASE_FIELDS.every(function (f) { return d.series[f].length === 2; }), true);
  eq('starts at the first record', d.startTs, T0);
});

section('a bin with no records is null in every field; nothing is zero-filled', function () {
  var records = [rec(0, { heart_rate: 140, speed: 3 }), rec(3, { heart_rate: 140, speed: 3 }), rec(17, { heart_rate: 150, speed: 0 })];
  var d = gs.buildSeriesDoc(item(), { records: records });
  eq('n covers the last record', d.n, 4);
  eq('paused bins null in every field', [1, 2].every(function (k) { return Object.keys(d.series).every(function (f) { return d.series[f][k] === null; }); }), true);
  eq('speed 0 after the pause is kept', d.series.speed, [300, null, null, 0]);
  eq('a field no record carries is null', d.series.gct, [null, null, null, null]);
});

section('n = whole bins from the first record to the last, the last record included', function () {
  eq('elapsed 10 s at 5 s -> 3 bins', gs.buildSeriesDoc(item(), { records: [rec(0, { heart_rate: 1 }), rec(10, { heart_rate: 2 })] }).n, 3);
  eq('elapsed 9 s -> 2 bins', gs.buildSeriesDoc(item(), { records: [rec(0, { heart_rate: 1 }), rec(9, { heart_rate: 2 })] }).n, 2);
  eq('one record -> 1 bin', gs.buildSeriesDoc(item(), { records: [rec(0, { heart_rate: 1 })] }).n, 1);
  var none = gs.buildSeriesDoc(item(), { records: [], sessions: [{ start_time: new Date(T0), total_timer_time: 60 }] });
  eq('no records -> n 0, empty arrays, start from the session', [none.n, none.series.hr, none.startTs], [0, [], T0]);
  var unsorted = gs.buildSeriesDoc(item(), { records: [rec(6, { heart_rate: 160 }), rec(0, { heart_rate: 120 }), rec(1, { heart_rate: 122 })] });
  eq('records out of order are sorted first', unsorted.series.hr, [121, 160]);
  eq('records without a timestamp are skipped', gs.buildSeriesDoc(item(), { records: [{ heart_rate: 99 }, rec(0, { heart_rate: 120 })] }).series.hr, [120]);
});

section('units: running dynamics and cadence', function () {
  var run = [
    rec(0, { cadence: 86, fractional_cadence: 0.5, stance_time: 245.0, vertical_oscillation: 85.0, step_length: 1200.0, stance_time_balance: 49.8 }),
    rec(1, { cadence: 88, fractional_cadence: 0, stance_time: 255.0, vertical_oscillation: 87.0, step_length: 1220.0, stance_time_balance: 50.2 }),
  ];
  var d = gs.buildSeriesDoc(item(), { records: run });
  eq('running cadence per leg + fraction, doubled', d.series.cadence, [175]);
  eq('gct ms', d.series.gct, [250]);
  eq('vo mm', d.series.vo, [86]);
  eq('step length mm', d.series.stepLen, [1210]);
  eq('gct balance percent x100', d.series.gctBalL, [5000]);
  var one = gs.buildSeriesDoc(item(), { records: [rec(0, { stance_time_balance: 51.12 })] });
  eq('51.12 % -> 5112', one.series.gctBalL, [5112]);
  var zeros = gs.buildSeriesDoc(item(), { records: [rec(0, { heart_rate: 0, stance_time: 0, vertical_oscillation: 0, step_length: 0, stance_time_balance: 0 })] });
  eq('0 = absent for hr and running dynamics', [zeros.series.hr, zeros.series.gct, zeros.series.vo, zeros.series.stepLen, zeros.series.gctBalL], [[null], [null], [null], [null], [null]]);

  var ride = gs.buildSeriesDoc(item({ activityType: 'ROAD_BIKING' }), { records: [rec(0, { cadence: 90, power: 250 }), rec(1, { cadence: 0, power: 0 })] });
  eq('cycling cadence rpm, not doubled; coasting 0 kept', [ride.sport, ride.series.cadence, ride.series.power], ['cycling', [45], [125]]);
  var enh = gs.buildSeriesDoc(item(), { records: [rec(0, { speed: 3.0, enhanced_speed: 3.123, altitude: 10, enhanced_altitude: 12.34 })] });
  eq('enhanced speed and altitude preferred', [enh.series.speed, enh.series.alt], [[312], [123]]);
  eq('negative altitude kept', gs.buildSeriesDoc(item(), { records: [rec(0, { altitude: -3.2 })] }).series.alt, [-32]);
});

section('identity, laps and session values', function () {
  var data = {
    records: [rec(0, { heart_rate: 140 }), rec(600, { heart_rate: 150 })],
    laps: [
      { start_time: new Date(T0), total_timer_time: 300.25, total_elapsed_time: 310, total_distance: 1000.04, avg_heart_rate: 141, avg_speed: 3.333, avg_power: 280 },
      { start_time: new Date(T0 + 300000), total_elapsed_time: 300, total_distance: 990, enhanced_avg_speed: 3.3 },
    ],
    sessions: [{
      sport: 'running', start_time: new Date(T0), total_timer_time: 600.5, total_distance: 1990.04,
      avg_heart_rate: 145, max_heart_rate: 160, avg_power: 290, normalized_power: 295, avg_speed: 3.3166,
      total_ascent: 12, total_descent: 11, avg_cadence: 86, avg_fractional_cadence: 0.5,
      avg_stance_time: 245.04, avg_vertical_oscillation: 85.04, avg_step_length: 1200.04, avg_vertical_ratio: 7.5,
      avg_stance_time_balance: 49.8, total_training_effect: 3.2, total_anaerobic_training_effect: 1.1,
      training_load_peak: 120.5 * 65536, intensity_factor: 0.85, threshold_power: 340, training_stress_score: 61.3,
    }],
  };
  var d = gs.buildSeriesDoc(item({ activityType: 'TREADMILL_RUNNING', deviceName: 'unknown' }), data);
  eq('identity', [d.activityId, d.sport, d.subType, d.title, d.deviceName], ['4242', 'running', 'treadmill_running', 'Made-up run', null]);
  eq('duration and distance from the session', [d.durSec, d.distM], [600.5, 1990]);
  eq('laps', d.laps, [
    { startSec: 0, durSec: 300.3, distM: 1000, avgHr: 141, avgSpeedCms: 333, avgPower: 280 },
    { startSec: 300, durSec: 300, distM: 990, avgHr: null, avgSpeedCms: 330, avgPower: null },
  ]);
  eq('session', d.session, {
    avgHr: 145, maxHr: 160, avgPower: 290, normPower: 295, avgSpeedCms: 332, totalAscentM: 12, totalDescentM: 11,
    avgCadence: 173, avgGct: 245, avgVo: 85, avgStepLen: 1200, avgVratio: 7.5, avgGctBalL: 49.8,
    aerobicTE: 3.2, anaerobicTE: 1.1, trainingLoad: 120.5, intensityFactor: 0.85, thresholdPower: 340, tss: 61.3,
  });
  eq('marked as from the file', d.fromFile, true);

  var bare = gs.buildSeriesDoc(item(), { records: [rec(0, { heart_rate: 140 })] });
  eq('no session: every session value null', Object.keys(bare.session).filter(function (k) { return bare.session[k] !== null; }), []);
  eq('no session: same keys as a full one', Object.keys(bare.session), Object.keys(d.session));
  eq('no session: no duration or distance', [bare.durSec, bare.distM, bare.laps], [null, null, []]);

  var multi = gs.buildSeriesDoc(item({ activityType: 'CYCLING' }), { records: [rec(0)], sessions: [{ sport: 'running', avg_heart_rate: 150 }, { sport: 'cycling', avg_heart_rate: 130, avg_cadence: 88 }] });
  eq("the session for the item's sport", [multi.session.avgHr, multi.session.avgCadence], [130, 88]);

  eq('no activity id -> null', gs.buildSeriesDoc(item({ activityId: undefined }), data), null);
  eq('no start anywhere -> null', gs.buildSeriesDoc(item({ startTimeInSeconds: undefined }), { records: [] }), null);
});

// Records every everyS seconds for hours, every field present.
function longActivity(hours, everyS) {
  var out = [];
  for (var t = 0; t <= hours * 3600; t += everyS) {
    out.push(rec(t, { heart_rate: 140 + (t % 7), power: 200 + (t % 50), speed: 3 + (t % 3) / 10, cadence: 85, altitude: 1600 + (t % 100) / 10,
      stance_time: 250, vertical_oscillation: 80, step_length: 1100, stance_time_balance: 50.1 }));
  }
  return out;
}

section('a doc that would be over ~800 KB is binned at 10 s, then 30 s, then keeps session and laps only', function () {
  var short = gs.buildSeriesDoc(item(), { records: longActivity(2, 5) });
  eq('2 h stays at 5 s', [short.step, short.n], [5, 1441]);
  eq('2 h well under the limit', gs.estimateBytes(short) < 150 * 1024, true);
  var sparse = gs.buildSeriesDoc(item(), { records: longActivity(50, 30) });
  eq('mostly empty bins are cheap: 50 h of 30 s records fits at 5 s', sparse.step, 5);

  var ultra = gs.buildSeriesDoc(item(), { records: longActivity(16, 5) });
  eq('16 h -> 10 s', [ultra.step, ultra.n], [10, 5761]);
  eq('and under the limit', gs.estimateBytes(ultra) <= gs.MAX_DOC_BYTES, true);

  var huge = gs.buildSeriesDoc(item(), { records: longActivity(50, 5) });
  eq('50 h -> 30 s', [huge.step, huge.n], [30, 6001]);

  var laps = [{ start_time: new Date(T0), total_timer_time: 3600 }];
  var tooBig = gs.buildSeriesDoc(item(), { records: longActivity(100, 30), laps: laps, sessions: [{ sport: 'running', avg_heart_rate: 140 }] });
  eq('100 h -> no series, flagged', [tooBig.series, tooBig.step, tooBig.n, tooBig.seriesOmitted], [null, null, 0, true]);
  eq('session and laps kept', [tooBig.session.avgHr, tooBig.laps.length], [140, 1]);

  var asked = gs.buildSeriesDoc(item(), { records: longActivity(1, 5) }, 10);
  eq('a coarser starting step is honoured', asked.step, 10);
});

section('rebin averages groups of bins; altitude takes the last value', function () {
  var s = { hr: [100, 110, null, 120, null, null, 130], alt: [10, 11, null, 13, null, null, 15], power: [null, null, null, null, null, null, null] };
  var r = gs.rebin(s, 5, 10, ['hr', 'alt', 'power']);
  eq('step and n', [r.step, r.n], [10, 4]);
  eq('means of non-null, rounded', r.series.hr, [105, 120, null, 130]);
  eq('alt last non-null', r.series.alt, [11, 13, null, 15]);
  eq('all-null stays null', r.series.power, [null, null, null, null]);
  eq('5 -> 30', gs.rebin({ hr: [1, 2, 3, 4, 5, 6, 7] }, 5, 30, ['hr']).series.hr, [4, 7]);
  eq('fields limit what is returned', Object.keys(gs.rebin(s, 5, 10, ['hr']).series), ['hr']);
  eq('unknown fields ignored', Object.keys(gs.rebin(s, 5, 10, ['hr', 'lat']).series), ['hr']);
  var same = gs.rebin(s, 10, 5, ['hr']);
  eq('a finer step returns the stored step', [same.step, same.series.hr], [10, s.hr]);
  eq('the stored arrays are not shared', same.series.hr !== s.hr, true);
  eq('the base fields by default', Object.keys(gs.rebin({}, 5, 10).series), BASE_FIELDS);
});

var SUMMARY = {
  userId: 'g-1', activityId: 4242, activityType: 'RUNNING', activityName: 'Made-up run', startTimeInSeconds: T0 / 1000,
  durationInSeconds: 2500, distanceInMeters: 8000, averageSpeedInMetersPerSecond: 3.2, averageHeartRateInBeatsPerMinute: 149,
  maxHeartRateInBeatsPerMinute: 170, averageRunCadenceInStepsPerMinute: 85, totalElevationGainInMeters: 40, totalElevationLossInMeters: 38,
  deviceName: 'Test Watch',
};
var FILE_DOC = gs.buildSeriesDoc(item(), {
  records: [rec(0, { heart_rate: 150 }), rec(5, { heart_rate: 152 })],
  sessions: [{ sport: 'running', start_time: new Date(T0), total_timer_time: 2400, total_distance: 8046.7, avg_heart_rate: 150, avg_stance_time: 245 }],
});

section('seriesFromSummary carries identity and the session values a summary has', function () {
  var s = gs.seriesFromSummary(SUMMARY);
  eq('identity and times', [s.activityId, s.sport, s.startTs, s.durSec, s.distM], ['4242', 'running', T0, 2500, 8000]);
  eq('session', s.session, { avgHr: 149, maxHr: 170, avgSpeedCms: 320, totalAscentM: 40, totalDescentM: 38, avgCadence: 170 });
  eq('no series', [s.series, s.step, s.n], [undefined, undefined, undefined]);
  eq('ride: no run cadence', gs.seriesFromSummary(copy(SUMMARY, { activityType: 'CYCLING' })).session.avgCadence, null);
  eq('no start -> null', gs.seriesFromSummary(copy(SUMMARY, { startTimeInSeconds: undefined })), null);
});

section('mergeSeries: a file replaces a summary; a summary only fills a file', function () {
  var sum = gs.seriesFromSummary(SUMMARY);
  var first = gs.mergeSeries(null, sum, false);
  eq('summary alone', [first.fromFile, first.durSec, first.session.avgHr], [false, 2500, 149]);

  var thenFile = gs.mergeSeries(first, FILE_DOC, true);
  eq("file's values win", [thenFile.durSec, thenFile.distM, thenFile.session.avgHr, thenFile.session.avgGct], [2400, 8046.7, 150, 245]);
  eq("summary's values the file lacks stay", [thenFile.session.maxHr, thenFile.session.totalAscentM], [170, 40]);
  eq('series from the file', [thenFile.step, thenFile.n, thenFile.series.hr], [5, 2, [150, 152]]);
  eq('marked', thenFile.fromFile, true);

  var fileFirst = gs.mergeSeries(null, FILE_DOC, true);
  var thenSummary = gs.mergeSeries(fileFirst, sum, false);
  eq('a later summary never overwrites the file', [thenSummary.durSec, thenSummary.distM, thenSummary.session.avgHr], [2400, 8046.7, 150]);
  eq('it fills what the file lacks', [thenSummary.session.maxHr, thenSummary.session.avgSpeedCms], [170, 320]);
  eq('series untouched', thenSummary.series, fileFirst.series);
  eq('still from the file', thenSummary.fromFile, true);

  var renamed = gs.mergeSeries(first, gs.seriesFromSummary(copy(SUMMARY, { activityName: 'Renamed', durationInSeconds: 2600 })), false);
  eq('a summary over a summary updates it', [renamed.title, renamed.durSec], ['Renamed', 2600]);
  var nameless = gs.mergeSeries(first, gs.buildSeriesDoc(item({ activityName: undefined }), { records: [rec(0)] }), true);
  eq('an empty title never replaces a stored one', nameless.title, 'Made-up run');
  eq('have is not changed', first.durSec, 2500);
});

// ── The Connect IQ data field (FIT developer fields) ─────────────
// fit-file-parser keys a developer field by its FIT field name, as written;
// an invalid float32 arrives as NaN, and a float32 as a double with noise.
var f32 = Math.fround;

section('the data field: six record values become six series fields', function () {
  var records = [
    rec(0, { heart_rate: 140, pod_gct_l: 240, pod_gct_r: 250, pod_cad: 176, pod_src: 1, 'Form Score': f32(80.3), 'Flight Time': f32(12.25) }),
    rec(1, { heart_rate: 142, pod_gct_l: 244, pod_gct_r: 0, pod_cad: 0, pod_src: 1, 'Form Score': f32(81.7), 'Flight Time': f32(12.75) }),
    rec(2, { heart_rate: 144, pod_gct_l: 0, pod_gct_r: 254, pod_cad: 178, pod_src: 3, 'Form Score': NaN, 'Flight Time': 0 }),
    rec(5, { heart_rate: 150, pod_src: 0 }),
    rec(10, { heart_rate: 150 }),
  ];
  var d = gs.buildSeriesDoc(item(), { records: records });
  eq('all fifteen fields, in order', Object.keys(d.series), gs.FIELDS);
  eq('FIELDS ends with the six', gs.FIELDS.slice(9), gs.DEV_FIELDS);
  eq('pod GCT ms, mean; 0 = no pod data', [d.series.podGctL, d.series.podGctR], [[242, null, null], [252, null, null]]);
  eq('pod cadence spm, mean; 0 = no pod data', d.series.podCad, [177, null, null]);
  eq('podSrc: the last value in the bin, not the mean; 0 is a value', d.series.podSrc, [3, 0, null]);
  eq('Form Score x100, mean of the valid ones (NaN = invalid float)', d.series.formScore, [8100, null, null]);
  eq('Flight Time percent x100, mean; 0 is a value', d.series.swingPct, [833, null, null]);
  eq('the base fields are unchanged', d.series.hr, [142, 150, 150]);
  eq('laps and session gain the data-field keys too', [d.session.formDrift, d.session.repDrift, d.session.recoveryDrift], [null, null, null]);
});

section('without the data field an activity stores exactly as before', function () {
  var data = {
    records: [rec(0, { heart_rate: 140, stance_time: 250 }), rec(6, { heart_rate: 150, stance_time: 255 })],
    laps: [{ start_time: new Date(T0), total_timer_time: 6, total_distance: 20, avg_heart_rate: 145 }],
    sessions: [{ sport: 'running', start_time: new Date(T0), total_timer_time: 6, avg_heart_rate: 145, avg_stance_time: 252 }],
  };
  var plain = gs.buildSeriesDoc(item(), data);
  eq('the nine series fields', Object.keys(plain.series), BASE_FIELDS);
  eq('laps: the six lap values', Object.keys(plain.laps[0]), ['startSec', 'durSec', 'distM', 'avgHr', 'avgSpeedCms', 'avgPower']);
  eq('session: no drift keys', ['formDrift', 'repDrift', 'recoveryDrift', 'easyDrift'].filter(function (k) { return k in plain.session; }), []);

  // Another app's developer fields, and the data field's names with nothing
  // in them, change nothing.
  function withExtra(recExtra, lapExtra, sesExtra) {
    return {
      records: data.records.map(function (r) { return copy(r, recExtra); }),
      laps: data.laps.map(function (l) { return copy(l, lapExtra); }),
      sessions: data.sessions.map(function (s) { return copy(s, sesExtra); }),
    };
  }
  var other = gs.buildSeriesDoc(item(), withExtra({ 'Other App Power': 310, other_field: 7 }, { 'Other Lap': 1 }, { 'Other Drift': 2 }));
  eq("another app's developer fields: the same doc", JSON.stringify(other), JSON.stringify(plain));
  var empty = gs.buildSeriesDoc(item(), withExtra({ pod_gct_l: 0, pod_gct_r: 0, pod_cad: 0, 'Form Score': NaN, 'Flight Time': NaN },
    { 'Lap GCT': 0, 'Lap Form Score': NaN, 'Lap Type': '  ' }, { 'Form Drift': NaN }));
  eq('the data field with no values in it: the same doc', JSON.stringify(empty), JSON.stringify(plain));
});

section("the data field's lap and session values", function () {
  var data = {
    records: [rec(0, { heart_rate: 140 }), rec(900, { heart_rate: 150 })],
    laps: [
      { start_time: new Date(T0), total_timer_time: 300, total_distance: 1000, 'Lap GCT': f32(243.4), 'Lap Form Score': f32(80.45), 'Lap Type': 1 },
      { start_time: new Date(T0 + 300000), total_timer_time: 300, total_distance: 900, 'Lap GCT': 0, 'Lap Type': ' rep ' },
      { start_time: new Date(T0 + 600000), total_timer_time: 300, total_distance: 1000 },
    ],
    sessions: [{ sport: 'running', start_time: new Date(T0), total_timer_time: 900, avg_heart_rate: 145,
      'Form Drift': f32(-1.3), 'Rep Drift': 2.25, 'Recovery Drift': 0 }],
  };
  var d = gs.buildSeriesDoc(item(), data);
  eq('every lap gets the three, as the field wrote them', d.laps.map(function (l) { return [l.lapPodGct, l.lapFormScore, l.lapType]; }),
    [[243.4, 80.45, 1], [null, null, 'rep'], [null, null, null]]);
  eq('lap keys in order', Object.keys(d.laps[0]), ['startSec', 'durSec', 'distM', 'avgHr', 'avgSpeedCms', 'avgPower', 'lapPodGct', 'lapFormScore', 'lapType']);
  eq('session drifts; 0 and negative are values', [d.session.formDrift, d.session.repDrift, d.session.recoveryDrift], [-1.3, 2.25, 0]);
  eq('the drifts follow the base session values', Object.keys(d.session).slice(-5), ['tss', 'formDrift', 'repDrift', 'recoveryDrift', 'easyDrift']);
  function allNull(a) { return a.every(function (v) { return v === null; }); }
  var lapOnly = gs.buildSeriesDoc(item(), { records: data.records, laps: data.laps.slice(0, 1) });
  eq('a lap value alone brings the six series fields, all null', [Object.keys(lapOnly.series), lapOnly.n, gs.DEV_FIELDS.every(function (f) { return allNull(lapOnly.series[f]); })],
    [gs.FIELDS, 181, true]);
  eq('and the session drifts, null', [lapOnly.session.formDrift, lapOnly.session.repDrift, lapOnly.session.recoveryDrift], [null, null, null]);
  var sessionOnly = gs.buildSeriesDoc(item(), { records: data.records, laps: data.laps.slice(2), sessions: data.sessions });
  eq('a session value alone: all fifteen series fields, and the lap keys, null', [Object.keys(sessionOnly.series), sessionOnly.laps[0].lapPodGct, sessionOnly.laps[0].lapType],
    [gs.FIELDS, null, null]);
});

section('rebin: podSrc takes the last value; the six come back when stored', function () {
  var s = { hr: [100, 110, 120, 130], podSrc: [1, 2, null, 3], formScore: [8000, 8100, null, 8300], podGctL: [null, null, null, null] };
  var r = gs.rebin(s, 5, 10);
  eq('by default: the base fields and the stored data-field ones', Object.keys(r.series), BASE_FIELDS.concat(['podGctL', 'podSrc', 'formScore']));
  eq('podSrc: last non-null', r.series.podSrc, [2, 3]);
  eq('formScore: mean', r.series.formScore, [8050, 8300]);
  eq('all-null stays null', r.series.podGctL, [null, null]);
  eq('asked for by name, in that order', gs.rebin(s, 5, 30, ['formScore', 'podSrc']).series, { formScore: [8133], podSrc: [3] });
});

// longActivity with the data field's six values on every record.
function longDevActivity(hours, everyS) {
  return longActivity(hours, everyS).map(function (r, i) {
    return copy(r, { pod_gct_l: 248, pod_gct_r: 252, pod_cad: 176, pod_src: 1, 'Form Score': 80 + (i % 20) / 10, 'Flight Time': 12.5 });
  });
}

section("the data field's six series count toward the size limit", function () {
  var plain = gs.buildSeriesDoc(item(), { records: longActivity(10, 5) });
  var dev = gs.buildSeriesDoc(item(), { records: longDevActivity(10, 5) });
  eq('10 h without the data field stays at 5 s', [plain.step, plain.n], [5, 7201]);
  eq('10 h with it is binned at 10 s', [dev.step, dev.n], [10, 3601]);
  eq('and is under the limit', gs.estimateBytes(dev) <= gs.MAX_DOC_BYTES, true);
  var six = {};
  gs.DEV_FIELDS.forEach(function (f) { six[f] = plain.series.hr.slice(); });
  eq('8 bytes a value for each of the six', gs.estimateBytes(copy(plain, { series: copy(plain.series, six) })) - gs.estimateBytes(plain), 6 * 7201 * 8);
  var long = gs.buildSeriesDoc(item(), { records: longActivity(60, 5) });
  var longDev = gs.buildSeriesDoc(item(), { records: longDevActivity(60, 5), sessions: [{ sport: 'running', 'Form Drift': 1.5 }] });
  eq('60 h without it keeps a 30 s series', long.step, 30);
  eq('60 h with it keeps session and laps only', [longDev.series, longDev.seriesOmitted, longDev.session.formDrift], [null, true, 1.5]);
});

section("mergeSeries keeps the data field's values either way round", function () {
  var file = gs.buildSeriesDoc(item(), { records: [rec(0, { heart_rate: 150, 'Form Score': 80 })],
    sessions: [{ sport: 'running', start_time: new Date(T0), total_timer_time: 2400, 'Form Drift': 1.25 }] });
  var later = gs.mergeSeries(file, gs.seriesFromSummary(SUMMARY), false);
  eq('a summary after the file keeps them', [later.series.formScore, later.session.formDrift, later.session.repDrift], [[8000], 1.25, null]);
  var after = gs.mergeSeries(gs.mergeSeries(null, gs.seriesFromSummary(SUMMARY), false), file, true);
  eq("a file over a summary brings them, and keeps the summary's heart rate", [after.series.formScore, after.session.formDrift, after.session.avgHr], [[8000], 1.25, 149]);
});

section('hasPod and the pod summary (Training Analysis Pod runs)', function () {
  var podRecs = [
    rec(0, { cadence: 88, speed: 3.3, pod_gct_l: 250, pod_gct_r: 240, pod_cad: 176, pod_src: 3, 'Form Score': 95, 'Flight Time': 67.2 }),
    rec(5, { cadence: 90, speed: 3.4, pod_gct_l: 240, pod_gct_r: 240, pod_cad: 180, pod_src: 3, 'Form Score': 92, 'Flight Time': 68 }),
  ];
  var pod = gs.buildSeriesDoc(item(), { records: podRecs });
  eq('a pod run is flagged', pod.hasPod, true);
  eq('with its averages', pod.pod, { gctL: 245, gctR: 240, cad: 178, sym: 50.51, flight: 28.1, score: 93.5, dropped: { L: 0, R: 0 } });   // flight: (28.13 + 28.0) / 2
  var strap = gs.buildSeriesDoc(item(), { records: [rec(0, { cadence: 88, stance_time: 250, 'Form Score': 90 })] });
  eq('the data field with a strap only: not a pod run, no summary', [strap.hasPod, 'pod' in strap, strap.series.formScore], [false, false, [9000]]);
  var plain = gs.buildSeriesDoc(item(), { records: [rec(0, { heart_rate: 140 })] });
  eq('no data field: hasPod false', [plain.hasPod, 'pod' in plain], [false, false]);
  var ride = gs.buildSeriesDoc(item({ activityType: 'CYCLING' }), { records: [rec(0, { power: 200 })] });
  eq('a ride: hasPod false', ride.hasPod, false);
  eq('a summary has neither', ['hasPod' in gs.seriesFromSummary(SUMMARY), 'pod' in gs.seriesFromSummary(SUMMARY)], [false, false]);
  var later = gs.mergeSeries(pod, gs.seriesFromSummary(SUMMARY), false);
  eq('a summary after the file keeps them', [later.hasPod, later.pod], [true, pod.pod]);
  var after = gs.mergeSeries(gs.mergeSeries(null, gs.seriesFromSummary(SUMMARY), false), pod, true);
  eq('a file over a summary brings them', [after.hasPod, after.pod.score], [true, 93.5]);
  var noPodAfter = gs.mergeSeries(gs.mergeSeries(null, gs.seriesFromSummary(SUMMARY), false), plain, true);
  eq('hasPod false is stored too', noPodAfter.hasPod, false);
  var long = [];
  for (var t = 0; t < 60 * 3600; t++) long.push(rec(t, { heart_rate: 150, cadence: 88, power: 300, speed: 3.3, altitude: 1600, stance_time: 250,
    vertical_oscillation: 90, step_length: 1100, stance_time_balance: 50.1, pod_gct_l: 240, pod_gct_r: 240, pod_cad: 176, pod_src: 3, 'Form Score': 90, 'Flight Time': 67 }));
  var omitted = gs.buildSeriesDoc(item(), { records: long });
  eq('series omitted: still flagged, averages from the coarsest bins', [omitted.seriesOmitted, omitted.hasPod, omitted.pod.gctL, omitted.pod.score], [true, true, 240, 90]);
});

// Firestore's stored size of a garminPodData doc, roughly: 8 bytes a number,
// 1 a null, plus the rest as JSON.
function podDocBytes(d) {
  var b = 0;
  [d.t].concat(Object.keys(d.values).map(function (f) { return d.values[f]; })).forEach(function (a) {
    a.forEach(function (v) { b += v == null ? 1 : 8; });
  });
  return b + JSON.stringify(Object.assign({}, d, { t: null, values: null })).length;
}
// A record carrying all seven of the data field's values, made up.
function podRec(t, extra) {
  return rec(t, Object.assign({ heart_rate: 150, stance_time: 250, position_lat: 480000000, position_long: -1250000000,
    pod_gct_l: 240 + t % 7, pod_gct_r: 244, pod_cad: 176, pod_src: 3, 'Form Score': 88, 'Flight Time': 12.300000190734863, tbr_evt: 0 }, extra || {}));
}

section('buildPodData: only a file with pod values keeps its pod data', function () {
  eq('no activity id', gs.buildPodData(item({ activityId: undefined }), { records: [podRec(0)] }), null);
  eq('no records', gs.buildPodData(item(), {}), null);
  eq('Garmin values only', gs.buildPodData(item(), { records: [rec(0, { heart_rate: 150, stance_time: 250 })] }), null);
  eq("the data field with a strap only: Form Score but no pod values",
    gs.buildPodData(item(), { records: [rec(0, { 'Form Score': 88, 'Flight Time': 12.5, pod_gct_l: 0, pod_gct_r: 0, pod_cad: 0 })] }), null);
  eq('one pod value above 0 is enough (pod cadence)', gs.buildPodData(item(), { records: [rec(0, { pod_gct_l: 0, pod_cad: 176 })] }).parts.length, 1);
  eq('pod GCT right alone', gs.buildPodData(item(), { records: [rec(0, { pod_gct_r: 250 })] }).parts.length, 1);
});

section("buildPodData: every record's data-field values, as written, against the series' start", function () {
  var records = [
    podRec(12, { tbr_evt: 4 }),
    rec(0, { heart_rate: 140 }),                        // before the data field wrote anything
    podRec(1, { pod_gct_r: 0 }),                        // the pod reported no right foot: 0 as written
    podRec(2, { pod_src: undefined, 'Flight Time': null }), // the parser drops an invalid code, reads an invalid float as null
    podRec(3, { 'Form Score': undefined }),
    podRec(11),                                         // after a 7 s pause
    rec(5, { Power: 310, 'Leg Spring Stiffness': 9.1 }), // another app's developer fields
    { timestamp: 'not a time', pod_gct_l: 999 },
  ];
  var d = gs.buildPodData(item(), { records: records });
  var series = gs.buildSeriesDoc(item(), { records: records });
  eq('the same start as the series doc', [d.activityId, d.startTs, series.startTs], ['4242', T0, T0]);
  eq('one part', d.parts.length, 1);
  var p = d.parts[0];
  eq('identity and count', [p.activityId, p.startTs, p.part, p.parts, p.n], ['4242', T0, 0, 1, 5]);
  eq('whole seconds since the start; records without a data-field value skipped, the pause kept', p.t, [1, 2, 3, 11, 12]);
  eq('the seven fields by FIT name', Object.keys(p.values), ['pod_gct_l', 'pod_gct_r', 'pod_cad', 'pod_src', 'Form Score', 'Flight Time', 'tbr_evt']);
  eq('pod GCT left', p.values.pod_gct_l, [241, 242, 243, 244, 245]);
  eq('pod GCT right: 0 stays 0', p.values.pod_gct_r, [0, 244, 244, 244, 244]);
  eq('pod source: absent is null', p.values.pod_src, [3, null, 3, 3, 3]);
  eq('Form Score as written, not x100', p.values['Form Score'], [88, 88, null, 88, 88]);
  eq('Flight Time: float32 noise gone, invalid null', p.values['Flight Time'], [12.3, null, 12.3, 12.3, 12.3]);
  eq('event codes', p.values.tbr_evt, [0, 0, 0, 0, 4]);
  eq('nothing from Garmin or another app, no GPS', /heart|stance|position|lat|long|Power|Spring/i.test(JSON.stringify(d)), false);
});

section('buildPodData: a field no record carries is left out (the TBRPod collection field)', function () {
  var d = gs.buildPodData(item(), { records: [rec(0, { pod_gct_l: 240, pod_gct_r: 250 }), rec(1, { pod_gct_l: 241, pod_gct_r: 0 })] });
  eq('left and right only', Object.keys(d.parts[0].values), ['pod_gct_l', 'pod_gct_r']);
  eq('values', [d.parts[0].values.pod_gct_l, d.parts[0].values.pod_gct_r, d.parts[0].t], [[240, 241], [250, 0], [0, 1]]);
});

section('buildPodData: a long activity is split into parts of 7200 records, each under 1 MiB', function () {
  eq('part ids', [gs.podDataId(4242, 0), gs.podDataId('4242', 1), gs.podDataId(4242, 2)], ['4242', '4242_1', '4242_2']);
  eq('7200 records a part', gs.POD_PART_RECORDS, 7200);
  var records = [];
  for (var t = 0; t < 7200; t++) records.push(podRec(t));
  eq('exactly one part of 7200', gs.buildPodData(item(), { records: records }).parts.map(function (p) { return p.n; }), [7200]);
  for (t = 7200; t < 2 * 7200 + 1; t++) records.push(podRec(t));
  var d = gs.buildPodData(item(), { records: records });
  eq('three parts', d.parts.map(function (p) { return [p.part, p.n]; }), [[0, 7200], [1, 7200], [2, 1]]);
  eq('the count on the first part only', d.parts.map(function (p) { return p.parts; }), [3, undefined, undefined]);
  eq('time runs on across parts', [d.parts[1].t[0], d.parts[2].t[0], d.parts[2].startTs], [7200, 14400, T0]);
  eq('values run on across parts', [d.parts[0].values.pod_gct_l.length, d.parts[2].values.pod_gct_l[0]], [7200, 240 + 14400 % 7]);
  var bytes = podDocBytes(d.parts[0]);
  eq('a full part is under 500 KB (Firestore allows 1 MiB)', [bytes < 500 * 1024, bytes > 400 * 1024], [true, true]);
});

console.log('\n' + checks + ' checks, ' + (checks - failures) + ' passed, ' + failures + ' failed');
if (failures) process.exit(1);
