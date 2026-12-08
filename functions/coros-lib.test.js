// ════════════════════════════════════════════════════════════════
// functions/coros-lib.test.js
//
// Pins for reading COROS's MCP answers. Run with plain node:
//
//   node functions/coros-lib.test.js
//
// All values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var lib = require('./coros-lib');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; console.log('  FAIL ' + label + ': got ' + a + ', want ' + b); }
}
function section(name, fn) { console.log(name); fn(); }
function kindOf(fn) { try { fn(); return 'no error'; } catch (e) { return e.kind || e.message; } }
function jwt(claims) { return 'h.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.s'; }

var LIST = [
  'Sport Records — 2026-11-01 to 2026-11-28 (2 records)', '',
  '1. Outdoor Run — 2026-11-27', '   Location: Lever tempo', '   Time Window: startTimestamp=1800000000 | endTimestamp=1800002400',
  '   Duration: 40:00 | Distance: 8.05 km', ' | Avg HR: 150 bpm | Calories: 500 kcal', '   LabelId: 700000000000000101 | SportType: 100', '',
  '2. Indoor Run — 2026-11-26', '   Location: Indoor Run', '   Time Window: startTimestamp=1799900000 | endTimestamp=1799901800',
  '   LabelId: 700000000000000102 | SportType: 101',
].join('\n');

section('parseRecords reads every activity', function () {
  var r = lib.parseRecords(LIST);
  eq('two', r.length, 2);
  eq('18-digit id kept as text', r[0].labelId, '700000000000000101');
  eq('fields', [r[0].sportType, r[0].title, r[0].startMs, r[0].endMs, r[0].inProgress], [100, 'Lever tempo', 1800000000000, 1800002400000, false]);
  eq('a name that only repeats the sport is no title', r[1].title, '');
  eq('none', lib.parseRecords('No sport records found from 2026-11-01 to 2026-11-28.'), []);
  eq('in progress', lib.parseRecords(LIST.replace('   Duration: 40:00', '   Status: in progress'))[0].inProgress, true);
  eq('a run named "in progress" is not', lib.parseRecords(LIST.replace('Lever tempo', 'Work in progress'))[0].inProgress, false);
});

section('a list that cannot be read in full is an error, without its text', function () {
  eq('a record without an id', kindOf(function () { lib.parseRecords(LIST.replace('LabelId: 700000000000000102', 'Id: 1')); }), 'format');
  eq('fewer than declared', kindOf(function () { lib.parseRecords(LIST.replace('(2 records)', '(3 records)')); }), 'format');
  eq('something else', kindOf(function () { lib.parseRecords('Hello'); }), 'format');
  eq('empty', kindOf(function () { lib.parseRecords(''); }), 'format');
  eq('COROS error text sent as success', kindOf(function () { lib.parseRecords('Tool call anomalies detected'); }), 'busy');
  try { lib.parseRecords(LIST.replace('(2 records)', '(3 records)')); } catch (e) { eq('no run name in the message', /Lever|7000/.test(e.message), false); }
});

section('accountKey: one key per COROS account', function () {
  var k = lib.accountKey({ id_token: jwt({ sub: 'user-1' }), access_token: jwt({ sub: 'x' }) }, 'client');
  eq('a hash, not the id', /^[0-9a-f]{64}$/.test(k), true);
  eq('same account, same key', lib.accountKey({ access_token: jwt({ sub: 'user-1' }) }, 'client'), k);
  eq('another account', lib.accountKey({ id_token: jwt({ sub: 'user-2' }) }, 'client') === k, false);
  eq('the client is not a user', lib.accountKey({ access_token: jwt({ sub: 'client' }) }, 'client'), '');
  eq('a number too big to be exact is refused', lib.accountKey({ access_token: 'h.' + Buffer.from('{"sub":700000000000000101}').toString('base64url') + '.s' }, 'c'), '');
  eq('opaque token', lib.accountKey({ access_token: 'abc' }, 'client'), '');
});

section('replies', function () {
  eq('JSON', lib.rpcReply('application/json', '{"id":2,"result":1}', 2).result, 1);
  eq('event stream, right id', lib.rpcReply('text/event-stream;charset=UTF-8', 'data: {"id":1}\n\nevent: message\ndata:{"id":2,"result":5}\n\n', 2).result, 5);
  eq('garbage', lib.rpcReply('application/json', '<html>', 2), null);
  eq('prose wrapped in a JSON string', lib.resultText({ content: [{ type: 'text', text: JSON.stringify('a\nb') }] }), 'a\nb');
  eq('masked log text', lib.maskText('limit 50 for https://x.test/a?b=1 id 700000000000000101'), 'limit # for <url> id #');
});

section('fitBytes takes one embedded FIT file', function () {
  var fit = Buffer.concat([Buffer.alloc(8), Buffer.from('.FIT'), Buffer.alloc(4)]);
  var res = function (b) { return { type: 'resource', resource: { blob: b.toString('base64') } }; };
  eq('bytes', lib.fitBytes({ content: [res(fit)] }).length, 16);
  eq('not a FIT', kindOf(function () { lib.fitBytes({ content: [res(Buffer.alloc(20))] }); }), 'format');
  var text = function (t) { return function () { lib.fitBytes({ content: [{ type: 'text', text: t }] }); }; };
  eq('still running', kindOf(text('This activity is still in progress; the FIT file is available after it ends.')), 'progress');
  eq('allowance used up', kindOf(text('Daily limit of 50 files exceeded')), 'quota');
  eq('other text', kindOf(text('Tool call anomalies detected')), 'tool');
});

section('runDoc has the run-doc shape', function () {
  var e = { labelId: '700000000000000101', sportType: 100, title: 'Lever tempo', startMs: 1 };
  var s = { start_time: new Date(1800000000000), total_distance: 1609.34, total_timer_time: 480, avg_speed: 3.35, avg_heart_rate: 150,
    avg_cadence: 86, avg_vertical_oscillation: 85, avg_step_length: 1200, avg_stance_time: 245, avg_stance_time_balance: 0, total_ascent: 40, position_lat: 1 };
  var d = lib.runDoc(e, s);
  eq('identity', [d.id, d.source, d.type, d.leverTitle, d.ts], ['coros_700000000000000101', 'coros', 'Running', true, 1800000000000]);
  eq('values', [d.distMi, d.durSec, d.avgHr, d.cadence, d.stride, d.vo, d.gct, d.ascentM], [1, 480, 150, 172, 1.2, 8.5, 245, 40]);
  eq('0 balance = no pod', d.gctBalL, null);
  eq('no position', JSON.stringify(d).indexOf('position'), -1);
  eq('no undefined values (Firestore refuses them)', Object.keys(d).filter(function (k) { return d[k] === undefined; }), []);
  eq('treadmill', lib.runDoc(Object.assign({}, e, { sportType: 101 }), s).type, 'Treadmill Running');
  eq('not a run', lib.runDoc(Object.assign({}, e, { sportType: 200 }), s), null);
  eq('no session', lib.runDoc(e, undefined), null);
});

console.log('\n' + checks + ' checks, ' + failures + ' failed');
if (failures) process.exit(1);
