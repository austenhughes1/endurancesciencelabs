// ════════════════════════════════════════════════════════════════
// courses/lib/stride-model.js
//
// The "stride-calculator" widget's arithmetic (docs/courses.md): step time,
// flight time, duty factor and the half-sine estimate of peak vertical force
// from cadence and ground contact time. Pure; no DOM. Browser: window.CourseStride.
// Node: require('./stride-model.js'). Tested by courses/stride-model.test.js.
//
//   stepTime      = 60 / cadence                        s
//   flightTime    = stepTime - contactTime              s
//   dutyFactor    = contactTime / (2 * stepTime)
//   peakBW        = (pi / 2) * stepTime / contactTime   body weights (half-sine model)
//   peakN         = peakBW * mass * 9.81                N, only when mass is given
//   meanContactBW = stepTime / contactTime              mean force over contact, body weights
//
// The result is a model estimate of the active peak, not a measurement.
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var G = 9.81;

function positive(v) { return typeof v === 'number' && isFinite(v) && v > 0; }

// compute({ cadence: steps/min, contactMs: ms, massKg?: kg })
//   -> { ok: true, stepTime, flightTime, dutyFactor, peakBW, peakN (null without mass), meanContactBW, contactTime }
//   -> { ok: false, reason: 'invalid', field, message }
//   -> { ok: false, reason: 'no-flight', message, stepTime, contactTime }
function compute(input) {
  input = input || {};
  var cadence = input.cadence, contactMs = input.contactMs, mass = input.massKg;
  if (!positive(cadence)) return { ok: false, reason: 'invalid', field: 'cadence', message: 'Cadence must be a number above zero.' };
  if (!positive(contactMs)) return { ok: false, reason: 'invalid', field: 'contactMs', message: 'Contact time must be a number above zero.' };
  var hasMass = !(mass === null || mass === undefined || mass === '');
  if (hasMass && !positive(mass)) return { ok: false, reason: 'invalid', field: 'massKg', message: 'Body mass must be a number above zero, or left blank.' };

  var stepTime = 60 / cadence;
  var contactTime = contactMs / 1000;
  if (contactTime >= stepTime) {
    return { ok: false, reason: 'no-flight', stepTime: stepTime, contactTime: contactTime,
      message: 'No flight phase: the half-sine model does not apply.' };
  }
  var peakBW = (Math.PI / 2) * stepTime / contactTime;
  return {
    ok: true,
    stepTime: stepTime,
    contactTime: contactTime,
    flightTime: stepTime - contactTime,
    dutyFactor: contactTime / (2 * stepTime),
    peakBW: peakBW,
    peakN: hasMass ? peakBW * mass * G : null,
    meanContactBW: stepTime / contactTime
  };
}

var api = { compute: compute, G: G };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseStride = api;
})(this);
