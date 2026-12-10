// ════════════════════════════════════════════════════════════════
// shared/run-dynamics-archive.test.js
//
// Pins for reading .fit files out of an imported .zip: a COROS export (the
// .fit files in the .zip itself) and a Garmin account export (the .fit files
// in zips inside the .zip). Run with plain node:
//
//   node shared/run-dynamics-archive.test.js
//
// The import code lives in run-dynamics-data.js, which node can require.
// JSZip and the FIT parser are stand-ins: an archive is a map of path → file,
// and a file's "bytes" are the made-up runs it holds.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');

var lib = require('./run-dynamics-data.js');   // RunData: the FIT and .zip import lives in the data module

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + label + ': got ' + g + ', want ' + w); }
}

// The JSZip stand-in. zip(files) is an archive; a path ending in / is a folder.
// log records, in order, every archive opened and every file read.
function zip(files) { return { zipOf: files }; }
function fit() { return { runs: Array.prototype.slice.call(arguments) }; }
function harness() {
  var log = [];
  var JSZip = {
    loadAsync: function (buf) {
      if (!buf || !buf.zipOf) return Promise.reject(new Error('Corrupted zip: missing end of central directory'));
      log.push('open ' + Object.keys(buf.zipOf).join(','));
      var files = buf.zipOf;
      return Promise.resolve({
        forEach: function (cb) {
          Object.keys(files).forEach(function (p) {
            cb(p, { dir: /\/$/.test(p), async: function (type) { log.push('read ' + p + ' as ' + type); return Promise.resolve(files[p]); } });
          });
        },
      });
    },
  };
  function parseFit(buf) { log.push('parse'); return Promise.resolve(buf && buf.runs ? buf.runs : []); }
  var progress = [];
  function onProgress(done, total, part, parts) { progress.push([done, total, part, parts]); }
  return {
    log: log, progress: progress,
    run: function (archive) { return lib.fitArchiveRuns(JSZip, parseFit, archive, onProgress); },
  };
}

var sections = [];
function section(name, fn) { sections.push({ name: name, fn: fn }); }

section('a COROS .zip: the .fit files in the .zip itself', function () {
  var h = harness();
  return h.run(zip({ 'a.fit': fit('run1'), 'b.FIT': fit('run2', 'run3'), 'notes.txt': {} })).then(function (runs) {
    eq('every run from every .fit', runs, ['run1', 'run2', 'run3']);
    eq('progress counts the files, no parts', h.progress, [[1, 2, 0, 0], [2, 2, 0, 0]]);
    eq('the .txt is never read', h.log.filter(function (l) { return /notes/.test(l) && /^read/.test(l); }), []);
  });
});

section('a Garmin account export: the .fit files in the zips inside it', function () {
  var h = harness();
  var exp = zip({
    'DI_CONNECT/': {},
    'DI_CONNECT/DI-Connect-Fitness/summary.json': {},
    'DI_CONNECT/DI-Connect-Uploaded-Files/UploadedFiles_Part1.zip': zip({ 'x_1.fit': fit('runA'), 'x_2.fit': fit(), 'readme.json': {} }),
    'DI_CONNECT/DI-Connect-Uploaded-Files/UploadedFiles_Part2.zip': zip({ 'x_3.FIT': fit('runB') }),
  });
  return h.run(exp).then(function (runs) {
    eq('runs from both inner zips; a file without runs adds none', runs, ['runA', 'runB']);
    eq('progress counts within each part', h.progress, [[1, 2, 1, 2], [2, 2, 1, 2], [1, 1, 2, 2]]);
    eq('inner zips are read as bytes', h.log.filter(function (l) { return /Part\d\.zip as arraybuffer$/.test(l); }).length, 2);
  });
});

section('the inner zips are opened one after another, each finished before the next', function () {
  var h = harness();
  var exp = zip({ 'p1.zip': zip({ 'a.fit': fit('r1') }), 'p2.zip': zip({ 'b.fit': fit('r2') }) });
  return h.run(exp).then(function () {
    eq('order', h.log, [
      'open p1.zip,p2.zip',
      'read p1.zip as arraybuffer', 'open a.fit', 'read a.fit as arraybuffer', 'parse',
      'read p2.zip as arraybuffer', 'open b.fit', 'read b.fit as arraybuffer', 'parse',
    ]);
  });
});

section('the .zip\'s own .fit files are read before its inner zips', function () {
  var h = harness();
  return h.run(zip({ 'inner.zip': zip({ 'b.fit': fit('r2') }), 'a.fit': fit('r1') })).then(function (runs) {
    eq('own first', runs, ['r1', 'r2']);
    eq('progress: part 0 then part 1', h.progress, [[1, 1, 0, 1], [1, 1, 1, 1]]);
  });
});

section('a folder named like a .fit file is skipped', function () {
  var h = harness();
  return h.run(zip({ 'odd.fit/': {}, 'a.fit': fit('r1') })).then(function (runs) {
    eq('runs', runs, ['r1']);
    eq('one file counted', h.progress, [[1, 1, 0, 0]]);
  });
});

section('an inner zip with no .fit files is fine when another part has some', function () {
  var h = harness();
  return h.run(zip({ 'empty.zip': zip({ 'a.json': {} }), 'full.zip': zip({ 'a.fit': fit('r1') }) })).then(function (runs) {
    eq('runs', runs, ['r1']);
  });
});

section('no .fit files anywhere: the import says so', function () {
  var h = harness();
  return h.run(zip({ 'a.json': {}, 'inner.zip': zip({ 'b.gpx': {} }) })).then(function () {
    eq('rejected', 'resolved', 'rejected');
  }, function (e) {
    eq('message', e.message, 'No .fit files found inside the .zip.');
    eq('in words the athlete can act on', lib.corosErrMsg(e), 'No .fit files found inside the .zip. Use the .zip from Garmin’s Export Your Data email, or a COROS export saved as .FIT.');
  });
});

section('a broken inner zip stops the import with the could-not-open message', function () {
  var h = harness();
  return h.run(zip({ 'a.fit': fit('r1'), 'bad.zip': { notAZip: true } })).then(function () {
    eq('rejected', 'resolved', 'rejected');
  }, function (e) {
    eq('in words the athlete can act on', lib.corosErrMsg(e), 'That .zip couldn’t be opened — download it again from the Garmin or COROS email.');
  });
});

// Made-up FIT bytes for fitFileType: a 14-byte header, the given records, a 2-byte CRC (not checked).
function fitBytes(records) {
  var data = [].concat.apply([], records), n = data.length;
  var head = [14, 0x20, 0x2D, 0x08, n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >>> 24) & 0xFF, 0x2E, 0x46, 0x49, 0x54, 0, 0];
  return new Uint8Array(head.concat(data, [0, 0])).buffer;
}
// A definition record: local message, global number, fields [number, size, base type], developer
// fields [number, size, index] (sets the developer-data flag), big endian or not.
function def(local, global, fields, devFields, big) {
  var r = [0x40 | (devFields ? 0x20 : 0) | local, 0, big ? 1 : 0];
  r = r.concat(big ? [global >> 8, global & 0xFF] : [global & 0xFF, global >> 8], [fields.length]);
  fields.forEach(function (f) { r = r.concat(f); });
  if (devFields) { r.push(devFields.length); devFields.forEach(function (f) { r = r.concat(f); }); }
  return r;
}
function dat(local, bytes) { return [local].concat(bytes); }
var MANUFACTURER_THEN_TYPE = [[1, 2, 0x84], [0, 1, 0x00]];

section('fitFileType reads the file type from file_id without parsing the file', function () {
  eq('activity', lib.fitFileType(fitBytes([def(0, 0, MANUFACTURER_THEN_TYPE), dat(0, [0xFF, 0x00, 4])])), 4);
  eq('monitoring', lib.fitFileType(fitBytes([def(0, 0, MANUFACTURER_THEN_TYPE), dat(0, [0xFF, 0x00, 32])])), 32);
  eq('big endian', lib.fitFileType(fitBytes([def(0, 0, MANUFACTURER_THEN_TYPE, null, true), dat(0, [0x00, 0xFF, 4])])), 4);
  eq('after another message', lib.fitFileType(fitBytes([
    def(1, 49, [[0, 2, 0x84]]), dat(1, [1, 0]),
    def(0, 0, [[0, 1, 0x00]]), dat(0, [4]),
  ])), 4);
  eq('after a message with developer fields', lib.fitFileType(fitBytes([
    def(1, 49, [[0, 2, 0x84]], [[0, 3, 0]]), dat(1, [1, 0, 9, 9, 9]),
    def(0, 0, [[0, 1, 0x00]]), dat(0, [32]),
  ])), 32);
});

section('fitFileType gives null when it can\'t tell, so the file is parsed in full', function () {
  eq('not a FIT file', lib.fitFileType(new Uint8Array(20).buffer), null);
  eq('too short', lib.fitFileType(new Uint8Array(4).buffer), null);
  eq('no file_id, only a session', lib.fitFileType(fitBytes([def(0, 18, [[5, 1, 0x00]]), dat(0, [1])])), null);
  eq('file_id without a type field', lib.fitFileType(fitBytes([def(0, 0, [[1, 2, 0x84]]), dat(0, [1, 0])])), null);
  eq('cut off after the definition', lib.fitFileType(fitBytes([def(0, 0, MANUFACTURER_THEN_TYPE)])), null);
  eq('compressed-timestamp header', lib.fitFileType(fitBytes([[0x80, 0, 0]])), null);
});

section('runFromFitSession keeps runs only: a session without a sport is not one', function () {
  var base = { start_time: '2026-10-03T04:00:00Z', total_timer_time: 2400, total_distance: 8046.7, avg_speed: 3.353 };
  function s(extra) { return Object.assign({}, base, extra); }
  eq('running', lib.runFromFitSession(s({ sport: 'running' })).type, 'Running');
  eq('trail running', lib.runFromFitSession(s({ sport: 'trail_running' })).type, 'Trail_running');
  eq('treadmill', lib.runFromFitSession(s({ sport: 'running', sub_sport: 'treadmill' })).type, 'Treadmill Running');
  eq('cycling', lib.runFromFitSession(s({ sport: 'cycling' })), null);
  eq('swimming', lib.runFromFitSession(s({ sport: 'swimming' })), null);
  eq('no sport (a Garmin Connect-made activity, could be anything)', lib.runFromFitSession(s({})), null);
  eq('sport undefined', lib.runFromFitSession(s({ sport: undefined, sub_sport: 'generic' })), null);
  eq('no start time', lib.runFromFitSession({ sport: 'running' }), null);
});

section('runFromFitSession: the run id is the UTC start + the sport, so marks and exclusions keep their run', function () {
  var base = { start_time: '2026-10-03T04:00:05.250Z', total_timer_time: 2400, total_distance: 8046.7, avg_speed: 3.353, sport: 'running' };
  eq('UTC digits + sport', lib.runFromFitSession(base).id, '20261003040005_running');
  eq('a treadmill run keeps the sport-only suffix', lib.runFromFitSession(Object.assign({}, base, { sub_sport: 'treadmill' })).id, '20261003040005_running');
  eq('trail running', lib.runFromFitSession(Object.assign({}, base, { sport: 'trail_running' })).id, '20261003040005_trailrunning');
  eq('start is epoch ms', lib.runFromFitSession(base).ts, Date.UTC(2026, 9, 3, 4, 0, 5, 250));
});

section('corosErrMsg passes other messages through, and has a fallback', function () {
  eq('other', lib.corosErrMsg(new Error('Something else')), 'Something else');
  eq('empty', lib.corosErrMsg(null), 'Could not read this file.');
});

// ── Pod .fit files: which ones an import sends to be kept, and the queue that sends them ──

section('fitHasPod: a pod GCT or pod cadence above 0 on some record', function () {
  eq('pod GCT L', lib.fitHasPod({ records: [{ pod_gct_l: 240 }] }), true);
  eq('pod GCT R', lib.fitHasPod({ records: [{}, { pod_gct_r: 250 }] }), true);
  eq('pod cadence', lib.fitHasPod({ records: [{ pod_cad: 176 }] }), true);
  eq('zeros (the data field with no pods)', lib.fitHasPod({ records: [{ pod_gct_l: 0, pod_gct_r: 0, pod_cad: 0, 'Form Score': 80 }] }), false);
  eq('negative, NaN, text', lib.fitHasPod({ records: [{ pod_gct_l: -5, pod_gct_r: NaN, pod_cad: '176' }] }), false);
  eq('no records', lib.fitHasPod({ sessions: [{}] }), false);
  eq('nothing', lib.fitHasPod(null), false);
});

// A FitParser stand-in: parse(buf) answers with PARSED.get(buf), or an error when it has none.
var PARSED = new Map();
function FakeParser() {}
FakeParser.prototype.parse = function (buf, cb) { var d = PARSED.get(buf); setImmediate(function () { cb(d ? null : new Error('bad'), d); }); };
var RUN_SESSION = { sport: 'running', start_time: '2027-01-15T08:00:00Z', total_timer_time: 600, total_distance: 2000, avg_speed: 3.3 };
function fileWith(data) { var b = new Uint8Array(20).buffer; PARSED.set(b, data); return b; }

section('fitReader hands a pod file to onPod and waits for it; other files never', function () {
  var log = [], release = null;
  var podRun = fileWith({ sessions: [RUN_SESSION], records: [{ pod_cad: 176 }] });
  var podWalk = fileWith({ sessions: [{ sport: 'walking', start_time: '2027-01-16T08:00:00Z' }], records: [{ pod_gct_l: 300 }] });
  var plain = fileWith({ sessions: [RUN_SESSION], records: [{ cadence: 86 }] });
  var broken = new Uint8Array(20).buffer;
  var monitoring = fitBytes([def(0, 0, MANUFACTURER_THEN_TYPE), dat(0, [0xFF, 0x00, 32])]);
  PARSED.set(monitoring, { records: [{ pod_cad: 170 }] });   // never parsed: its type says it is no activity
  function onPod(buf) {
    log.push(buf === podRun ? 'pod run' : buf === podWalk ? 'pod walk' : 'other');
    return new Promise(function (r) { release = r; });
  }
  var read = lib.fitReader(FakeParser, onPod), settled = false;
  var p = read(podRun).then(function (runs) { settled = true; return runs; });
  return new Promise(function (r) { setTimeout(r, 5); }).then(function () {
    eq('handed over', log, ['pod run']);
    eq('the import waits until onPod resolves', settled, false);
    release();
    return p;
  }).then(function (runs) {
    eq('then its runs come back', runs.map(function (x) { return x.type; }), ['Running']);
    var q = read(podWalk);
    return tick().then(function () { release(); return q; });
  }).then(function (runs) {
    eq('a pod file of any sport is handed over, and has no runs', [log, runs], [['pod run', 'pod walk'], []]);
    return Promise.all([read(plain), read(broken), read(monitoring)]);
  }).then(function (r) {
    eq('no pod values, a file that fails to parse, a monitoring file: never handed over', log.length, 2);
    eq('their runs as before', r.map(function (x) { return x.length; }), [1, 0, 0]);
    return lib.fitReader(FakeParser)(fileWith({ sessions: [RUN_SESSION], records: [{ pod_cad: 176 }] }));
  }).then(function (runs) {
    eq('without onPod a pod file just gives its runs', runs.length, 1);
  });
});

// A send() stand-in: each call waits until the test answers it.
function sender() {
  var calls = [], inFlight = 0, most = 0;
  function send(buf) {
    inFlight++; most = Math.max(most, inFlight);
    return new Promise(function (ok, no) {
      var c = { buf: buf, answered: false };
      c.ok = function (d) { if (c.answered) return; c.answered = true; inFlight--; ok(d); };
      c.no = function (e) { if (c.answered) return; c.answered = true; inFlight--; no(e); };
      calls.push(c);
    });
  }
  return { send: send, calls: calls, most: function () { return most; } };
}
function tick() { return new Promise(function (r) { setTimeout(r, 1); }); }
function buf(n) { var b = new ArrayBuffer(n || 8); return b; }

section('podKeeper sends two at a time and holds at most four waiting', function () {
  var s = sender(), changes = 0;
  var k = lib.podKeeper(s.send, function () { changes++; });
  var added = [], bufs = [];
  for (var i = 0; i < 7; i++) bufs.push(buf());
  // add all seven the way an import does: the next only after the last add resolved
  var adding = bufs.reduce(function (chain, b, i) {
    return chain.then(function () { return k.add(b); }).then(function () { added.push(i); });
  }, Promise.resolve());
  return tick().then(function () {
    eq('two sent', s.calls.length, 2);
    eq('five added; the sixth fills the queue, so the import waits on it', added, [0, 1, 2, 3, 4]);
    eq('pending', k.pending(), 6);
    s.calls[0].ok({ kept: true, already: false });
    return tick();
  }).then(function () {
    eq('one answered: the import goes on', added, [0, 1, 2, 3, 4, 5]);
    eq('the next one sent', s.calls.length, 3);
    s.calls[1].ok({ kept: true, already: true });
    s.calls[2].ok({ kept: false });
    return adding.then(tick);
  }).then(function () {
    eq('all seven added', added.length, 7);
    var finished = false;
    k.done().then(function () { finished = true; });
    return tick().then(function () {
      eq('done waits for the rest', finished, false);
      s.calls.slice(3).forEach(function (c) { c.ok({ kept: true, already: false }); });   // the two in flight
      return tick();
    }).then(function () {
      s.calls.slice(3).forEach(function (c) { c.ok({ kept: true, already: false }); });   // the last two, sent since
      return k.done();
    });
  }).then(function (c) {
    eq('every file sent once, in order', s.calls.map(function (x) { return bufs.indexOf(x.buf); }), [0, 1, 2, 3, 4, 5, 6]);
    eq('never more than two at once', s.most(), 2);
    eq('counts: kept, already, and a file the server found no pod values in is not counted', c, { kept: 5, already: 1, failed: 0 });
    eq('onChange after each answer', changes, 7);
    eq('nothing pending', k.pending(), 0);
  });
});

section('podKeeper: failures are counted, and no bucket yet stops the sending', function () {
  var s = sender(), k = lib.podKeeper(s.send);
  var big = new ArrayBuffer(lib.POD_FIT_MAX_BYTES + 1);
  return k.add(big).then(function () {
    eq('too large: failed without sending', [k.counts.failed, s.calls.length], [1, 0]);
    return k.add(buf()).then(function () { return k.add(buf()); }).then(function () { return k.add(buf()); });
  }).then(tick).then(function () {
    s.calls[0].no({ code: 'functions/internal' });
    s.calls[1].no({ code: 'functions/failed-precondition' });
    return tick();
  }).then(function () {
    return k.add(buf());
  }).then(function () { return k.done(); }).then(function (c) {
    eq('after failed-precondition nothing more is sent', s.calls.length, 2);
    eq('everything not kept counted as failed', c, { kept: 0, already: 0, failed: 5 });
    return lib.podKeeper(s.send).done();
  }).then(function (c) {
    eq('an import with no pod files: done at once', c, { kept: 0, already: 0, failed: 0 });
    var k2 = lib.podKeeper(function () { throw new Error('offline'); });
    return k2.add(buf()).then(function () { return k2.done(); });
  }).then(function (c) {
    eq('a send that throws is a failure, not a crash', c.failed, 1);
    var codes = ['functions/permission-denied', 'functions/unauthenticated', 'functions/not-found', 'functions/internal', 'functions/deadline-exceeded'];
    return codes.reduce(function (chain, code) {
      return chain.then(function (out) {
        var n = 0, k3 = lib.podKeeper(function () { n++; return Promise.reject({ code: code }); });
        return k3.add(buf()).then(tick).then(function () { return k3.add(buf()); }).then(function () { return k3.done(); })
          .then(function () { return out.concat([code.slice(10) + ' ' + n]); });
      });
    }, Promise.resolve([]));
  }).then(function (sent) {
    eq('files sent after a first file fails: stop only where every later one would fail too', sent,
      ['permission-denied 1', 'unauthenticated 1', 'not-found 1', 'internal 2', 'deadline-exceeded 2']);
  });
});

section('fitB64 is plain base64 of the bytes, in slices', function () {
  var bytes = new Uint8Array(100000);
  for (var i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xFF;
  eq('100 kB', lib.fitB64(bytes.buffer), Buffer.from(bytes).toString('base64'));
  eq('empty', lib.fitB64(new ArrayBuffer(0)), '');
});

// A section whose promise never settles would let node exit 0 with nothing left to run: fail instead.
var finished = false;
process.on('exit', function () {
  if (!finished) { console.log('\nINCOMPLETE: a section never finished'); process.exitCode = 1; }
});
sections.reduce(function (chain, s) {
  return chain.then(function () { console.log(s.name); return s.fn(); });
}, Promise.resolve()).then(function () {
  finished = true;
  console.log('\n' + checks + ' checks, ' + (checks - failures) + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
}, function (e) {
  console.log('CRASH ' + (e && e.stack || e));
  process.exit(1);
});
