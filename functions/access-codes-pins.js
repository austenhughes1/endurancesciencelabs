// Pinned access-code fingerprints, for functions/access-codes.test.js and
// esformlab/access-codes.test.js. Tests only: nothing here is read by a
// deployed function. Every value is made up.
//
// A spent credit keeps only the SHA-256 of canonicalAnalysis (spend, in
// functions/access-codes.js), and the PDF gate renders for a caller without a
// pass only when the request hashes to exactly that value (creditUnlocks). So
// these hex values are a contract with every credit already spent. If one of
// them changes (canonicalAnalysis, stableJson, or what it reads from
// esformlab-report-data.js: PHASE_DEFS, METRIC_ROWS, isRelevant, cleanIssues
// and its 500-character cap, the front/back keys), every spent credit stops
// unlocking its PDF while the page still shows the report unlocked. Don't
// update a hex to make the tests pass: keep canonical v: 1 as it is, add the
// new form as v: 2 beside it, and migrate the stored credits (or check both
// versions in creditUnlocks) before the change ships.
'use strict';

// 600 characters: cleanIssue keeps the first 500.
var LONG = 'Lead foot 0.31 ahead of the hip · 9.5° '.repeat(16).slice(0, 600);

var CASES = [
  {
    name: 'side view only, with findings, no front clip',
    fingerprint: '5ed4e7d2d369742ef005f1de9d1a094652ebdd8061a176e8d8e7e9b5f1981158',
    payload: function () {
      return {
        athleteName: 'Runner P', sessionDate: '2026-01-02', selectedSex: 'female', noFront: true,
        phases: {
          l_foot: { metrics: { trunk: 7.25, lKnee: 150.5, leadKnee: 158.5, leadHip: 151.75, leadFoot: 0.31, nearElbow: 78.5, leadSide: 'L' }, sideView: true },
          mid: { metrics: { trunk: 6.5, plantKnee: 139.25, plantHip: 171.5, nearElbow: 80.125, plantSide: 'R' } },
          mid_front_l: { metrics: { hipDrop: 9.9 } },   // left out: no front clip
          mid_back_l: { metrics: { hipDrop: 4.5, hipDropAbs: 4.5, hipDropDeg: 5.75, avgConfidence: 0.72, stanceSide: 'left', hipDropRef: 'trunk' } },
        },
        lastIssues: {
          overstriding: { detected: true, severity: 'mild', details: LONG, measured: true,
            sideSev: { L: 'mild', R: null }, sideMeasured: { L: true, R: false }, sideTagLabel: 'side', extra: 'dropped' },
          hipDrop: { detected: true, severity: 'notable', details: 'L hip drop 4.5°', measured: true, views: { L: 'back', R: null } },
          torsoPosition: { detected: true, severity: 'mild', details: 'Leaning forward', cueKey: 'torsoLean', measured: true },
          armAngle: { detected: false, severity: null, details: '', measured: true },
        },
      };
    },
    // The same analysis as users/{uid}/analyses saves it (fingerprintSavedDoc).
    saved: function () {
      return {
        name: 'Runner P', date: '2026-01-02', sex: 'female', noFront: true,
        phases: {
          l_foot: { t: 1.5, detected: true, quality: 'strong', metrics: { trunk: 7.25, leadKnee: 158.5, leadHip: 151.75, leadFoot: 0.31, nearElbow: 78.5 }, sideView: true },
          mid: { t: 2.25, detected: true, quality: 'fair', metrics: { trunk: 6.5, plantKnee: 139.25, plantHip: 171.5, nearElbow: 80.125 } },
          mid_back_l: { t: 3, detected: true, quality: 'weak', frontBackMetrics: { hipDrop: 4.5, hipDropAbs: 4.5, hipDropDeg: 5.75, avgConfidence: 0.72, stanceSide: 'left', hipDropRef: 'trunk' } },
        },
        issues: CASES[0].payload().lastIssues,
      };
    },
  },
  {
    name: 'side, front and back, no findings',
    fingerprint: '61df8226bc7dc54f83e026651bed31d52469d01ac7a12d50b9f56e806c2570cf',
    payload: function () {
      var fbm = function (d) {
        return { hipDrop: 1.5 + d, hipDropAbs: 1.5 + d, hipDropDeg: 2.25, lWristCross: 0.03, rWristCross: -0.02,
          lKneeValgus: 0.08, rKneeValgus: 0.11, lKneeValgusDeg: 4.5, rKneeValgusDeg: 5.25, avgConfidence: 0.88,
          stanceSide: d ? 'right' : 'left', hipDropRef: 'tilt-corrected' };
      };
      return {
        selectedSex: 'male', noFront: false,
        phases: {
          r_foot: { metrics: { trunk: 4.5, leadKnee: 162.25, leadHip: 148.5, leadFoot: 0.125, nearElbow: 84.5 }, sideView: false },
          l_toe: { metrics: { trunk: 5.5, leadHip: 152.5, trailHip: 192.25, nearElbow: 82.5 }, sideView: true },
          mid_front_l: { metrics: fbm(0) },
          mid_front_r: { frontBackMetrics: fbm(1) },
          mid_back_r: { metrics: fbm(0) },
        },
        lastIssues: {
          overstriding: { detected: false, severity: null, details: '', measured: true },
          hipDrop: { detected: false, severity: null, details: '', measured: true, views: { L: 'front', R: 'front' } },
          armsCrossing: { detected: false, severity: null, details: '', measured: true },
          torsoPosition: { detected: false, severity: null, details: 'Neutral', measured: true },
          armAngle: { detected: false, severity: null, details: '', measured: true },
          kneeValgus: { detected: false, severity: null, details: '', measured: false },
        },
      };
    },
  },
  {
    name: 'an empty request',
    fingerprint: '0daeb42a873fa854d9d499f4cc50645ca9dbac35287fab43d3f2a1dc36d438fe',
    payload: function () { return {}; },
  },
];

module.exports = { CASES: CASES };
