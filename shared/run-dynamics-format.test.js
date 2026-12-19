// ════════════════════════════════════════════════════════════════
// shared/run-dynamics-format.test.js
//
// Pins for the Run Dynamics pace and duration formatters. Run with plain node:
//
//   node shared/run-dynamics-format.test.js
//
// fmtPace, fmtDur and fmtTenths live in run-dynamics-data.js, which node can require.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');

var lib = require('./run-dynamics-data.js');   // RunData: the formatters live in the data module

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  if (got !== want) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function section(name, fn) { console.log(name); fn(); }

section('fmtPace rounds to whole seconds before splitting', function () {
  eq('479.6', lib.fmtPace(479.6), '8:00');
  eq('479.4', lib.fmtPace(479.4), '7:59');
  eq('59.7', lib.fmtPace(59.7), '1:00');
  eq('419.5 rounds up', lib.fmtPace(419.5), '7:00');
  eq('null', lib.fmtPace(null), '–');
  eq('undefined', lib.fmtPace(undefined), '–');
  eq('425 pads seconds', lib.fmtPace(425), '7:05');
  eq('540', lib.fmtPace(540), '9:00');
  eq('0', lib.fmtPace(0), '0:00');
});

section('fmtDur rounds to whole minutes before splitting', function () {
  eq('3599', lib.fmtDur(3599), '1h 0m');
  eq('7170', lib.fmtDur(7170), '2h 0m');
  eq('3569', lib.fmtDur(3569), '59m');
  eq('3600', lib.fmtDur(3600), '1h 0m');
  eq('3660', lib.fmtDur(3660), '1h 1m');
  eq('5400', lib.fmtDur(5400), '1h 30m');
  eq('90', lib.fmtDur(90), '2m');
  eq('0', lib.fmtDur(0), '0m');
});

section('fmtTenths: total time to the tenth, rounded before splitting', function () {
  eq('2525.3', lib.fmtTenths(2525.3), '42:05.3');
  eq('2525.34', lib.fmtTenths(2525.34), '42:05.3');
  eq('2525.36', lib.fmtTenths(2525.36), '42:05.4');
  eq('59.96 carries to the minute', lib.fmtTenths(59.96), '1:00.0');
  eq('3599.96 carries to the hour', lib.fmtTenths(3599.96), '1:00:00.0');
  eq('3920', lib.fmtTenths(3920), '1:05:20.0');
  eq('pads seconds', lib.fmtTenths(605.5), '10:05.5');
  eq('0', lib.fmtTenths(0), '0:00.0');
  eq('null', lib.fmtTenths(null), '–');
  eq('NaN', lib.fmtTenths(NaN), '–');
});

console.log(checks + ' checks, ' + failures + ' failed');
process.exit(failures ? 1 : 0);
