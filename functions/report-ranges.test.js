// ════════════════════════════════════════════════════════════════
// functions/report-ranges.test.js
//
// The live reference ranges behind esFormLab's PDFs (index.js
// fetchLiveRanges), over the in-memory Firestore in fake-firestore.js,
// through the two callables a pass holder uses: generateFormReport and
// generateComparisonReport (the renderers are stand-ins that keep what
// they were given).
//   - every computed_ranges document that loads reaches the renderer as
//     its `phases` map, with the male and female sampleCount for the cover;
//   - one document that fails to load, or is missing, leaves only its own
//     set on the defaults, as the page's loadLiveRanges does;
//   - the comparison PDF reads the ranges the same way (one reader).
// Run with plain node:
//
//   node functions/report-ranges.test.js
//
// All ids and values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs');
var path = require('path');
var ff = require('./fake-firestore');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; console.log('  FAIL ' + label + ': got ' + a + ', want ' + b); }
}
function ok(label, cond, info) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (info !== undefined ? ': ' + JSON.stringify(info) : '')); }
}

// ── Stand-ins for Firebase, the renderers and nodemailer ──────────
var firestoreFn = function () { return ff.db; };
firestoreFn.Timestamp = ff.Timestamp;
firestoreFn.FieldValue = ff.FieldValue;
var forms = [], comparisons = [];
var fakes = {
  'firebase-admin': { initializeApp: function () {}, firestore: firestoreFn, auth: function () { return {}; } },
  'firebase-functions/v2/https': {
    onRequest: function (o, fn) { return fn || o; }, onCall: function (o, fn) { return fn || o; },
    HttpsError: function (c, m) { var e = new Error(m); e.code = c; return e; },
  },
  'firebase-functions/v2/firestore': {
    onDocumentWritten: function (o, fn) { return fn; }, onDocumentCreated: function (o, fn) { return fn; },
  },
  // coros.js (required by index.js) schedules its poll with onSchedule.
  'firebase-functions/v2/scheduler': { onSchedule: function (o, fn) { return fn || o; } },
  './report-renderer': { renderReport: function (input) { forms.push(input); return Buffer.from('%PDF-form'); } },
  './comparison-renderer': { renderComparisonReport: function (input) { comparisons.push(input); return Buffer.from('%PDF-compare'); } },
  './garmin': {},
  './es-mcp': { esMcp: function () {} },
  nodemailer: { createTransport: function () { return { sendMail: async function () { return {}; } }; } },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};

// A read of one of these paths fails, as a backend outage would.
var failing = {};
var realGet = ff.DocRef.prototype.get;
ff.DocRef.prototype.get = function () {
  if (failing[this.path]) return ff.later(null).then(function () { throw new Error('UNAVAILABLE: made-up outage'); });
  return realGet.apply(this, arguments);
};

var warned = [];
var quietWarn = console.warn;
console.warn = function () { warned.push(Array.prototype.join.call(arguments, ' ')); };

// Made-up reference sets, one metric each so they are easy to tell apart.
var MALE = { l_foot: { leadKnee: { n: 9, reliable: true, mean: 161, sd: 4 } } };
var FEMALE = { l_foot: { leadKnee: { n: 7, reliable: true, mean: 158, sd: 5 } } };
var COMBINED = { l_foot: { leadKnee: { n: 16, reliable: true, mean: 159.5, sd: 4.5 } } };
var UID = 'u_made_up_pass_holder';

function seed() {
  ff.store.clear();
  ff.store.set('computed_ranges/male', { sex: 'male', sampleCount: 9, phases: MALE });
  ff.store.set('computed_ranges/female', { sex: 'female', sampleCount: 7, phases: FEMALE });
  ff.store.set('computed_ranges/combined', { sex: 'combined', sampleCount: 16, phases: COMBINED });
  // An admin grant (features.esFormLab), so the pass check passes.
  ff.store.set('users/' + UID, { email: 'runner@example.test', features: { esFormLab: true } });
  ff.store.set('users/' + UID + '/analyses/a1', { name: 'Made-up session 1', date: '2026-01-02', sex: 'female', phases: {} });
  ff.store.set('users/' + UID + '/analyses/a2', { name: 'Made-up session 2', date: '2026-02-03', sex: 'female', phases: {} });
  failing = {};
  warned = [];
}

var index;
async function call(name, data) {
  try { return { res: await index[name]({ auth: { uid: UID }, data: data }) }; }
  catch (e) { return { err: e }; }
}
async function both() {
  var f = await call('generateFormReport', { selectedSex: 'female', phases: {}, lastIssues: {}, sessionDate: '2026-01-02' });
  var c = await call('generateComparisonReport', { idA: 'a1', idB: 'a2', tzOffsetMin: 0 });
  ok('form PDF made', f.res && f.res.pdfBase64, f.err && f.err.message);
  ok('comparison PDF made', c.res && c.res.pdfBase64, c.err && c.err.message);
  return { form: forms[forms.length - 1] || {}, cmp: comparisons[comparisons.length - 1] || {} };
}

async function main() {
  index = require('./index');
  eq('both callables exported', [typeof index.generateFormReport, typeof index.generateComparisonReport], ['function', 'function']);

  console.log('every document loads');
  seed();
  var r = await both();
  var ALL = { male: MALE, female: FEMALE, combined: COMBINED };
  eq('form PDF: all three sets', r.form.liveRanges, ALL);
  eq('form PDF: cover sample counts', r.form.rangeMeta, { male: 9, female: 7 });
  eq('comparison PDF: all three sets', r.cmp.liveRanges, ALL);
  eq('nothing warned', warned, []);

  console.log('one document fails to load');
  seed();
  failing['computed_ranges/female'] = true;
  r = await both();
  eq('form PDF: the other two kept, female on the defaults', r.form.liveRanges, { male: MALE, female: null, combined: COMBINED });
  eq('form PDF: male sample count kept', r.form.rangeMeta, { male: 9, female: null });
  eq('comparison PDF: the other two kept, female on the defaults', r.cmp.liveRanges, { male: MALE, female: null, combined: COMBINED });
  eq('one warning per PDF, naming the document', warned.length, 2);
  ok('warning names computed_ranges/female', warned.every(function (w) { return w.indexOf('computed_ranges/female') !== -1; }), warned);

  console.log('one document is missing');
  seed();
  ff.store.delete('computed_ranges/combined');
  r = await both();
  eq('form PDF: combined on the defaults', r.form.liveRanges, { male: MALE, female: FEMALE, combined: null });
  eq('comparison PDF: combined on the defaults', r.cmp.liveRanges, { male: MALE, female: FEMALE, combined: null });
  eq('a missing document is not a warning', warned, []);

  console.log('every read fails');
  seed();
  failing['computed_ranges/male'] = failing['computed_ranges/female'] = failing['computed_ranges/combined'] = true;
  r = await both();
  var NONE = { male: null, female: null, combined: null };
  eq('form PDF: all on the defaults', [r.form.liveRanges, r.form.rangeMeta], [NONE, { male: null, female: null }]);
  eq('comparison PDF: all on the defaults', r.cmp.liveRanges, NONE);
  eq('three warnings per PDF', warned.length, 6);

  console.log('one reader of computed_ranges in index.js');
  var src = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  eq('computed_ranges read in one place', src.split('collection("computed_ranges")').length - 1, 1);
  var cmpFn = src.slice(src.indexOf('exports.generateComparisonReport'), src.indexOf('exports.listAllUsers'));
  ok('the comparison callable uses fetchLiveRanges', cmpFn.indexOf('await fetchLiveRanges()') !== -1);

  console.warn = quietWarn;
  console.log('\nreport-ranges: ' + checks + ' checks, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
}

main().catch(function (e) { console.warn = quietWarn; console.log('  FAIL crashed: ' + (e && e.stack || e)); process.exit(1); });
