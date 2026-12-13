// ════════════════════════════════════════════════════════════════
// courses/stride-model.test.js
//
// The stride-calculator widget's arithmetic (courses/lib/stride-model.js),
// pinned to the brief's two test vectors and its invalid cases.
//   node courses/stride-model.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var S = require('./lib/stride-model.js');

var failures = 0, checks = 0;
function close(label, got, want, tol) {
  checks++;
  if (!(typeof got === 'number' && Math.abs(got - want) <= tol)) { failures++; console.log('  FAIL ' + label + ': got ' + got + ', want ' + want + ' ± ' + tol); }
}
function eq(label, got, want) {
  checks++;
  if (got !== want) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}

// Mass, cadence, contact ms -> step, flight, duty, peak BW, peak N (tolerance 0.0005; 0.5 N)
[
  [70, 180, 240, 0.3333, 0.0933, 0.3600, 2.1817, 1498.1],
  [60, 170, 260, 0.3529, 0.0929, 0.3683, 2.1323, 1255.1]
].forEach(function (v) {
  var tag = v[0] + ' kg, ' + v[1] + ' spm, ' + v[2] + ' ms: ';
  var r = S.compute({ massKg: v[0], cadence: v[1], contactMs: v[2] });
  eq(tag + 'ok', r.ok, true);
  close(tag + 'step time', r.stepTime, v[3], 0.0005);
  close(tag + 'flight time', r.flightTime, v[4], 0.0005);
  close(tag + 'duty factor', r.dutyFactor, v[5], 0.0005);
  close(tag + 'peak BW', r.peakBW, v[6], 0.0005);
  close(tag + 'peak N', r.peakN, v[7], 0.5);
  close(tag + 'mean contact BW = step / contact', r.meanContactBW, (60 / v[1]) / (v[2] / 1000), 1e-12);
  close(tag + 'peak BW = pi/2 x mean contact BW', r.peakBW, Math.PI / 2 * r.meanContactBW, 1e-12);
  close(tag + 'contact time in seconds', r.contactTime, v[2] / 1000, 1e-12);
});

// Mass is optional: everything but newtons without it.
var noMass = S.compute({ cadence: 180, contactMs: 240 });
eq('no mass: ok', noMass.ok, true);
eq('no mass: peakN is null', noMass.peakN, null);
close('no mass: peak BW unchanged', noMass.peakBW, 2.1817, 0.0005);
eq('blank mass string is "not given"', S.compute({ cadence: 180, contactMs: 240, massKg: '' }).peakN, null);

// No flight phase.
var walk = S.compute({ cadence: 120, contactMs: 500 });   // step 0.5 s, contact 0.5 s
eq('contact = step: not ok', walk.ok, false);
eq('contact = step: no-flight', walk.reason, 'no-flight');
eq('contact = step: says the model does not apply', /half-sine model does not apply/.test(walk.message), true);
eq('contact > step: no-flight', S.compute({ cadence: 180, contactMs: 400 }).reason, 'no-flight');
eq('no-flight returns no force', S.compute({ cadence: 180, contactMs: 400 }).peakBW, undefined);

// Invalid inputs.
[
  [{ cadence: 0, contactMs: 240 }, 'cadence'],
  [{ cadence: -180, contactMs: 240 }, 'cadence'],
  [{ cadence: NaN, contactMs: 240 }, 'cadence'],
  [{ cadence: Infinity, contactMs: 240 }, 'cadence'],
  [{ cadence: '180', contactMs: 240 }, 'cadence'],
  [{ contactMs: 240 }, 'cadence'],
  [{ cadence: 180, contactMs: 0 }, 'contactMs'],
  [{ cadence: 180, contactMs: -5 }, 'contactMs'],
  [{ cadence: 180, contactMs: NaN }, 'contactMs'],
  [{ cadence: 180 }, 'contactMs'],
  [{ cadence: 180, contactMs: 240, massKg: 0 }, 'massKg'],
  [{ cadence: 180, contactMs: 240, massKg: -70 }, 'massKg'],
  [{ cadence: 180, contactMs: 240, massKg: Infinity }, 'massKg']
].forEach(function (c) {
  var r = S.compute(c[0]);
  eq('invalid ' + JSON.stringify(c[0]) + ': not ok', r.ok, false);
  eq('invalid ' + JSON.stringify(c[0]) + ': names ' + c[1], r.field, c[1]);
});
eq('no input at all is invalid', S.compute().reason, 'invalid');
eq('g is 9.81', S.G, 9.81);

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
