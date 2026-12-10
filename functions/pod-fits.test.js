// ════════════════════════════════════════════════════════════════
// functions/pod-fits.test.js
//
// The pod .fit files kept from Training Analysis imports (functions/pod-fits.js)
// over an in-memory Firestore and Storage bucket: who may send a file for whom
// (the athlete, their coach of record, the admin; never another athlete or
// coach), which files are kept (pod values on some record; never a file
// without them, even one recorded with the data field), that a kept file is
// stored as sent and never overwritten, what happens with no bucket yet, that
// account deletion removes an account's files and no one else's, and that the
// browser picks files by the same rule. Nothing leaves this machine. Run with
// plain node:
//
//   node functions/pod-fits.test.js
//
// The FIT sections need the real parser (npm install in functions/); without
// it they print SKIPPED. All ids and values are made up. Never put real
// athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs');
var path = require('path');
var fb = require('./fit-build');

// ── In-memory Firestore: users/{uid} docs (coachUid) ──
var users = new Map();
function Snap(id, data) { this.id = id; this.exists = data !== undefined; this._d = data; }
Snap.prototype.data = function () { return this._d === undefined ? undefined : JSON.parse(JSON.stringify(this._d)); };
var db = {
  collection: function (n) {
    return { doc: function (id) {
      return { get: function () { return Promise.resolve(new Snap(id, n === 'users' ? users.get(id) : undefined)); },
        collection: function () { return {}; } };
    } };
  },
};

// ── In-memory bucket. mode: null, 'missing' (no bucket: 404) or 'broken' (any call fails 503) ──
var objects = new Map(), bucketNames = [], mode = null;
function gcsError(code) { var e = new Error('gcs ' + code); e.code = code; return e; }
var bucket = {
  file: function (name) {
    return {
      name: name,
      save: function (buf, opts) {
        if (mode === 'missing') return Promise.reject(gcsError(404));
        if (mode === 'broken') return Promise.reject(gcsError(503));
        if (opts && opts.preconditionOpts && opts.preconditionOpts.ifGenerationMatch === 0 && objects.has(name)) return Promise.reject(gcsError(412));
        objects.set(name, { bytes: Buffer.from(buf), opts: opts });
        return Promise.resolve();
      },
      delete: function () { objects.delete(name); return Promise.resolve(); },
    };
  },
  getFiles: function (q) {
    if (mode === 'missing') return Promise.reject(gcsError(404));
    if (mode === 'broken') return Promise.reject(gcsError(503));
    var names = Array.from(objects.keys()).filter(function (n) { return n.indexOf(q.prefix) === 0; });
    return Promise.resolve([names.map(function (n) { return bucket.file(n); })]);
  },
};

function HttpsError(code, message) { this.code = code; this.message = message; }
var fakes = {
  'firebase-admin': {
    firestore: function () { return db; },
    storage: function () { return { bucket: function (name) { bucketNames.push(name); return bucket; } }; },
  },
  'firebase-functions/v2/https': { onCall: function (opts, fn) { fn.opts = opts; return fn; }, HttpsError: HttpsError },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var pf = require('./pod-fits');
var pr = require('./pod-runs');
Module._load = realLoad;
var RunData = require('../shared/run-dynamics-data.js');   // the browser's pick of which files to send

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; console.log('  FAIL ' + label + ': got ' + a + ', want ' + b); }
}
var queue = [];
function section(name, fn) { queue.push({ name: name, fn: fn }); }
var hasFitParser = (function () {
  try { require.resolve('fit-file-parser', { paths: [__dirname] }); return true; } catch (e) { return false; }
})();
function fitSection(name, fn) {
  if (hasFitParser) section(name, fn);
  else section(name + ' -- SKIPPED: run npm install in functions/ to test the FIT parser', function () {});
}

var ADMIN = pr.ADMIN_UID;
function reset() {
  users.clear(); objects.clear(); bucketNames.length = 0; mode = null;
  users.set('u-a', { role: 'athlete', coachUid: 'c-1' });
  users.set('u-b', { role: 'athlete', coachUid: 'c-2' });
  users.set('c-1', { role: 'coach' });
  users.set('c-2', { role: 'coach' });
}
function call(caller, data) {
  return Promise.resolve().then(function () {
    return pf.keepPodFit({ auth: caller ? { uid: caller } : undefined, data: data });
  }).then(function (r) { return { ok: r }; }, function (e) { return { err: e.code, msg: e.message }; });
}
function code(r) { return r.err || 'ok'; }

// ── Made-up FIT files ──
var U8 = fb.U8, U16 = fb.U16, U32 = fb.U32, F32 = fb.F32, STR = fb.STR, ENUM = fb.ENUM;
var T0 = 1800000000 - fb.FIT_EPOCH_S;          // 2027-01-15T08:00:00Z in FIT time
var START = '20270115080000';
// The data field's developer fields, [field_definition_number, base type, field_name, units].
var DATA_FIELD = [[0, U16, 'pod_gct_l', 'ms'], [1, U16, 'pod_gct_r', 'ms'], [2, U16, 'pod_cad', 'spm'], [3, F32, 'Form Score', '']];
function describe() {
  return [{ global: 207, fields: [[3, U8, 0]] }].concat(DATA_FIELD.map(function (d) {
    return { global: 206, fields: [[0, U8, 0], [1, U8, d[0]], [2, U8, d[1]], [3, STR, d[2], 32], [8, STR, d[3], 16]] };
  }));
}
var SESSION = { global: 18, fields: [[2, U32, T0], [5, ENUM, 1], [8, U32, 10000], [9, U32, 3300]] };
// pod(t) -> [gctL, gctR, cad] on the record t seconds in; null = recorded without the data field.
function runFit(pod, startOffset) {
  var msgs = pod ? describe() : [];
  for (var t = 0; t < 10; t++) {
    var r = { global: 20, fields: [[253, U32, T0 + (startOffset || 0) + t], [4, U8, 86], [6, U16, 3300]] };
    if (pod) { var v = pod(t); r.dev = [[0, U16, v[0]], [1, U16, v[1]], [2, U16, v[2]], [3, F32, 80]]; }
    msgs.push(r);
  }
  var s = JSON.parse(JSON.stringify(SESSION));
  s.fields[0][2] = T0 + (startOffset || 0);
  msgs.push(s);
  return fb.fitFileOf(msgs);
}
var POD_FIT = runFit(function (t) { return [240 + t, 250 + t, 176]; });
// Recorded with the data field and a strap, no pods: every pod value 0.
var STRAP_FIT = runFit(function () { return [0, 0, 0]; });
var PLAIN_FIT = runFit(null);
// Pods on for only a few seconds: still a pod file.
var BRIEF_FIT = runFit(function (t) { return t === 7 ? [0, 0, 174] : [0, 0, 0]; }, 3600);
function b64(buf) { return Buffer.from(buf).toString('base64'); }

// ── The rule, on parsed output ──
section('podInfo: a pod GCT or pod cadence above 0 on some record makes a pod file', function () {
  var start = new Date(Date.UTC(2027, 0, 15, 8, 0, 0));
  eq('pod GCT L', pf.podInfo({ records: [{ pod_gct_l: 240 }], sessions: [{ start_time: start }] }), { startTs: start.getTime() });
  eq('pod GCT R alone', pf.podInfo({ records: [{ pod_gct_r: 250 }], sessions: [{ start_time: start }] }) != null, true);
  eq('pod cadence alone', pf.podInfo({ records: [{ pod_cad: 176 }], sessions: [{ start_time: start }] }) != null, true);
  eq('only zeros', pf.podInfo({ records: [{ pod_gct_l: 0, pod_gct_r: 0, pod_cad: 0 }], sessions: [{ start_time: start }] }), null);
  eq('a Form Score without pod values', pf.podInfo({ records: [{ 'Form Score': 80, pod_cad: 0 }] }), null);
  eq('negative or NaN', pf.podInfo({ records: [{ pod_gct_l: -1, pod_cad: NaN }] }), null);
  eq('no records', pf.podInfo({ sessions: [{ start_time: start }] }), null);
  eq('nothing', pf.podInfo(null), null);
  eq('no session: the first timed record', pf.podInfo({ records: [{ pod_cad: 170 }, { timestamp: start, pod_cad: 172 }] }), { startTs: start.getTime() });
  eq('no session, no record time: the file creation time',
    pf.podInfo({ records: [{ pod_cad: 170 }], file_id: { time_created: '2027-01-15T08:00:00.000Z' } }), { startTs: start.getTime() });
  eq('no time at all', pf.podInfo({ records: [{ pod_cad: 170 }] }), { startTs: null });
});

section('objectName: podFits/{uid}/{UTC start}.fit', function () {
  eq('the start to the second, in UTC', pf.objectName('u-a', Date.UTC(2027, 0, 15, 8, 5, 9, 500)), 'podFits/u-a/20270115080509.fit');
  eq('under PREFIX', pf.PREFIX, 'podFits');
});

section('decode: base64 of a FIT file, no larger than MAX_BYTES', function () {
  function err(v) { try { pf.decode(v); return 'ok'; } catch (e) { return e.code + ': ' + e.message; } }
  eq('a FIT file', pf.decode(b64(PLAIN_FIT)).equals(PLAIN_FIT), true);
  eq('nothing', err(undefined), 'invalid-argument: No file was sent.');
  eq('not a string', err({ bytes: 1 }), 'invalid-argument: No file was sent.');
  eq('not base64', err('<script>'), 'invalid-argument: The file was not sent as base64.');
  eq('not a FIT file', err(b64(Buffer.from('PK\u0003\u0004 a zip, not a fit file'))), "invalid-argument: That is not a .fit file.");
  eq('too short to be one', err(b64(Buffer.from('.FIT'))), "invalid-argument: That is not a .fit file.");
  eq('10 MiB', pf.MAX_BYTES, 10 * 1024 * 1024);
  eq('larger than that, before decoding', err('A'.repeat(Math.ceil(pf.MAX_BYTES / 3) * 4 + 4)), 'invalid-argument: The file is too large to keep.');
});

// ── Who may send whose ──
section('keepPodFit: the athlete, their coach of record and the admin; no one else', async function () {
  reset();
  var notFit = b64(Buffer.from('not a fit file at all'));
  eq('signed out', code(await call(null, { fit: notFit })), 'unauthenticated');
  eq('a bad uid', code(await call('u-a', { uid: '../u-b', fit: notFit })), 'invalid-argument');
  eq('a uid that is not a string', code(await call('u-a', { uid: 7, fit: notFit })), 'invalid-argument');
  eq('another athlete', code(await call('u-b', { uid: 'u-a', fit: notFit })), 'permission-denied');
  eq("another athlete's coach", code(await call('c-2', { uid: 'u-a', fit: notFit })), 'permission-denied');
  eq('an athlete with no user doc', code(await call('c-1', { uid: 'u-none', fit: notFit })), 'permission-denied');
  // Past the access check, the file itself is refused: these callers were let through.
  var through = (await call('u-a', { fit: notFit })).msg;
  eq('the athlete, no uid (their own)', through, 'That is not a .fit file.');
  eq('the athlete, their uid', (await call('u-a', { uid: 'u-a', fit: notFit })).msg, through);
  eq('their coach of record', (await call('c-1', { uid: 'u-a', fit: notFit })).msg, through);
  eq('the admin, acting as the athlete', (await call(ADMIN, { uid: 'u-a', fit: notFit })).msg, through);
  eq('nothing stored', objects.size, 0);
  eq('a callable with cors', pf.keepPodFit.opts.cors, true);
});

// ── Which files are kept, and how ──
fitSection('keepPodFit keeps a file with pod values, as sent, and never overwrites it', async function () {
  reset();
  var cl = console.log, said = [];
  console.log = function (m) { said.push(String(m)); };
  var r = await call('u-a', { fit: b64(POD_FIT) });
  eq('kept', r.ok, { kept: true, already: false, startTs: 1800000000000 });
  var o = objects.get('podFits/u-a/' + START + '.fit');
  eq('at podFits/{uid}/{start}.fit', Array.from(objects.keys()), ['podFits/u-a/' + START + '.fit']);
  eq('in the default bucket', bucketNames.every(function (n) { return n === pf.BUCKET; }) && bucketNames.length > 0, true);
  eq('byte for byte', o.bytes.equals(POD_FIT), true);
  eq('only if nothing is there yet', o.opts.preconditionOpts, { ifGenerationMatch: 0 });
  eq('with who and when as metadata', o.opts.metadata, { metadata: { uid: 'u-a', startTs: '1800000000000', keptBy: 'u-a', source: 'import' } });
  eq('as bytes', o.opts.contentType, 'application/octet-stream');

  var again = await call('u-a', { fit: b64(POD_FIT) });
  eq('the same file again: already kept', again.ok, { kept: true, already: true, startTs: 1800000000000 });
  eq('the stored copy unchanged', objects.get('podFits/u-a/' + START + '.fit').bytes.equals(POD_FIT), true);

  var coach = await call('c-1', { uid: 'u-a', fit: b64(BRIEF_FIT) });
  eq('a coach importing for their athlete: kept under the athlete', coach.ok && coach.ok.kept, true);
  eq('pods on for one second are enough', objects.has('podFits/u-a/20270115090000.fit'), true);
  eq('keptBy names the coach', objects.get('podFits/u-a/20270115090000.fit').opts.metadata.metadata.keptBy, 'c-1');
  console.log = cl;
  eq('the log names the object and its size, nothing from the file', said,
    ['keepPodFit: kept podFits/u-a/' + START + '.fit (' + POD_FIT.length + ' bytes)', 'keepPodFit: kept podFits/u-a/20270115090000.fit (' + BRIEF_FIT.length + ' bytes)']);
});

fitSection('keepPodFit keeps nothing from a file without pod values', async function () {
  reset();
  eq('the data field with a strap, pods all 0', (await call('u-a', { fit: b64(STRAP_FIT) })).ok, { kept: false });
  eq('no data field at all', (await call('u-a', { fit: b64(PLAIN_FIT) })).ok, { kept: false });
  eq('nothing stored', objects.size, 0);
});

fitSection('keepPodFit with no bucket yet, or a failing one', async function () {
  reset(); mode = 'missing';
  var logged = [], ce = console.error, cl = console.log;
  console.error = function (m) { logged.push(String(m)); }; console.log = function () {};
  var r = await call('u-a', { fit: b64(POD_FIT) });
  eq('no bucket: failed-precondition, which stops the browser sending more', [r.err, r.msg], ['failed-precondition', "Pod .fit files can't be kept yet."]);
  mode = 'broken';
  r = await call('u-a', { fit: b64(POD_FIT) });
  eq('any other failure: internal, retried by importing again', [r.err, r.msg], ['internal', "The file couldn't be kept. Import it again to retry."]);
  console.error = ce; console.log = cl;
  eq('the logs name no file contents', logged.every(function (m) { return !/pod_gct|240|Form Score/.test(m); }), true);
});

fitSection('the browser sends exactly the files the server keeps', async function () {
  var parseFit = require('./fit-parse').parseFit;
  var cases = [['pods', POD_FIT, true], ['pods for a second', BRIEF_FIT, true], ['strap, pods 0', STRAP_FIT, false], ['no data field', PLAIN_FIT, false]];
  for (var i = 0; i < cases.length; i++) {
    var data = await parseFit(cases[i][1]);
    eq(cases[i][0] + ': server', pf.podInfo(data) != null, cases[i][2]);
    eq(cases[i][0] + ': browser', RunData.fitHasPod(data), cases[i][2]);
  }
});

// ── Account deletion ──
section("deleteFor removes one account's files and no one else's", async function () {
  reset();
  objects.set('podFits/u-a/20270115080000.fit', { bytes: Buffer.from('a') });
  objects.set('podFits/u-a/20270116080000.fit', { bytes: Buffer.from('b') });
  objects.set('podFits/u-ab/20270115080000.fit', { bytes: Buffer.from('c') });
  objects.set('podFits/u-b/20270115080000.fit', { bytes: Buffer.from('d') });
  eq('two deleted', await pf.deleteFor('u-a'), 2);
  eq('u-ab and u-b kept', Array.from(objects.keys()).sort(), ['podFits/u-ab/20270115080000.fit', 'podFits/u-b/20270115080000.fit']);
  eq('none left: 0', await pf.deleteFor('u-a'), 0);
  mode = 'missing';
  eq('no bucket yet: 0', await pf.deleteFor('u-a'), 0);
  mode = 'broken';
  var threw = await pf.deleteFor('u-b').then(function () { return 'no'; }, function (e) { return e.code; });
  eq('any other failure throws', threw, 503);
  mode = null;
  threw = await pf.deleteFor('').then(function () { return 'no'; }, function () { return 'threw'; });
  eq('no uid throws, deleting nothing', [threw, objects.size], ['threw', 2]);
  threw = await pf.deleteFor('u-a/../u-b').then(function () { return 'no'; }, function () { return 'threw'; });
  eq('a path for a uid throws', [threw, objects.size], ['threw', 2]);
});

// ── Wiring ──
section('index.js, site.js and storage.rules.txt agree', function () {
  var idx = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  eq('index.js exports keepPodFit', /exports\.keepPodFit = podFits\.keepPodFit;/.test(idx), true);
  var fn = idx.slice(idx.indexOf('exports.adminDeleteUser'));
  var del = fn.indexOf('podFits.deleteFor(uid)');
  var wipe = fn.indexOf('db.recursiveDelete(db.collection("users").doc(uid))');
  eq('adminDeleteUser deletes the files before users/{uid}', del > 0 && wipe > del, true);
  var site = fs.readFileSync(path.join(__dirname, '..', 'shared', 'site.js'), 'utf8');
  eq("the bucket is site.js's storageBucket", /storageBucket: '([^']+)'/.exec(site)[1], pf.BUCKET);
  var rules = fs.readFileSync(path.join(__dirname, '..', 'storage.rules.txt'), 'utf8').replace(/\/\/.*$/gm, '');
  var allows = rules.match(/allow [^;]*;/g) || [];
  eq('storage rules: one allow, and it is false', allows, ['allow read, write: if false;']);
});

// A section whose promise never settles would let node exit 0 with nothing left to run: fail instead.
var finished = false;
process.on('exit', function () {
  if (!finished) { console.log('\nINCOMPLETE: a section never finished'); process.exitCode = 1; }
});
(async function () {
  for (var i = 0; i < queue.length; i++) {
    console.log(queue[i].name);
    await queue[i].fn();
  }
  finished = true;
  console.log('\n' + checks + ' checks, ' + (checks - failures) + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})();
