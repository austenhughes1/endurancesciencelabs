// ════════════════════════════════════════════════════════════════
// courses/lib/spring-mass.js
//
// The planar spring-mass runner of Module 3 (docs/courses.md, "Spring-mass
// runner"): a point mass on a massless leg spring, F = k (L0 − L) along the
// leg while the foot is down, gravity alone in flight.
//
//   contact(o)   one stance, worked out accurately (an adaptive Runge-Kutta,
//                Dormand-Prince 5(4), with take-off and a fall found to within
//                a nanosecond): contact time, take-off speeds, peak forces, the
//                sink, the speed lost by mid-contact and the braking impulse.
//   mirror(o, what, lo, hi)  the stiffness ('k') or landing speed down ('vy')
//                that makes take-off a mirror image of landing.
//   steps(o)     apex to apex: how many steps the runner takes before falling,
//                up to o.max (Seyfarth et al.'s test, lesson 8).
//   map(o)       steps() for every landing angle and stiffness in a grid.
//
// Units: kg, m, s, N/m, degrees for the landing angle (measured from the
// ground). Speeds at landing: vx forward, vy downward (both positive).
// Pure, no DOM. Browser: window.CourseSpringMass. Node: require('./spring-mass.js').
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var G = 9.81, RAD = Math.PI / 180;

// ── Dormand-Prince 5(4) ──
var C2 = 1 / 5, C3 = 3 / 10, C4 = 4 / 5, C5 = 8 / 9;
var A21 = 1 / 5;
var A31 = 3 / 40, A32 = 9 / 40;
var A41 = 44 / 45, A42 = -56 / 15, A43 = 32 / 9;
var A51 = 19372 / 6561, A52 = -25360 / 2187, A53 = 64448 / 6561, A54 = -212 / 729;
var A61 = 9017 / 3168, A62 = -355 / 33, A63 = 46732 / 5247, A64 = 49 / 176, A65 = -5103 / 18656;
var B1 = 35 / 384, B3 = 500 / 1113, B4 = 125 / 192, B5 = -2187 / 6784, B6 = 11 / 84;
var E1 = 71 / 57600, E3 = -71 / 16695, E4 = 71 / 1920, E5 = -17253 / 339200, E6 = 22 / 525, E7 = -1 / 40;

function deriv(s, p, out) {
  var x = s[0], y = s[1], L = Math.sqrt(x * x + y * y), f = p.k * (p.L0 - L) / p.m;
  out[0] = s[2]; out[1] = s[3]; out[2] = f * x / L; out[3] = f * y / L - p.g;
  return out;
}
function add(s, h, terms, out) {
  for (var i = 0; i < 4; i++) {
    var v = s[i];
    for (var j = 0; j < terms.length; j += 2) v += h * terms[j] * terms[j + 1][i];
    out[i] = v;
  }
  return out;
}
// One step of size h from s: { y5, err } (err is the scaled error norm).
function dpStep(s, h, p, k1, rtol, atol) {
  var t = [0, 0, 0, 0];
  var k2 = deriv(add(s, h, [A21, k1], t), p, [0, 0, 0, 0]);
  var k3 = deriv(add(s, h, [A31, k1, A32, k2], t), p, [0, 0, 0, 0]);
  var k4 = deriv(add(s, h, [A41, k1, A42, k2, A43, k3], t), p, [0, 0, 0, 0]);
  var k5 = deriv(add(s, h, [A51, k1, A52, k2, A53, k3, A54, k4], t), p, [0, 0, 0, 0]);
  var k6 = deriv(add(s, h, [A61, k1, A62, k2, A63, k3, A64, k4, A65, k5], t), p, [0, 0, 0, 0]);
  var y5 = add(s, h, [B1, k1, B3, k3, B4, k4, B5, k5, B6, k6], [0, 0, 0, 0]);
  var k7 = deriv(y5, p, [0, 0, 0, 0]);
  var e = 0;
  for (var i = 0; i < 4; i++) {
    var ei = h * (E1 * k1[i] + E3 * k3[i] + E4 * k4[i] + E5 * k5[i] + E6 * k6[i] + E7 * k7[i]);
    var sc = atol + rtol * Math.max(Math.abs(s[i]), Math.abs(y5[i]));
    e += (ei / sc) * (ei / sc);
  }
  return { y: y5, k7: k7, err: Math.sqrt(e / 4) };
}
function legLength(s) { return Math.sqrt(s[0] * s[0] + s[1] * s[1]); }

// One stance from touchdown. o: { m, L0, k, alpha, vx, vy, g, rtol, track }.
// Returns { end: 'takeoff' | 'ground' | 'stuck', tc, x, y, vx, vy (at the end,
// vy up positive), peakFv, peakFh, minFh (N), sink (m), vxMin, impulse (N·s,
// braking), samples: [[t, Fv, Fh], ...] when o.track }.
function contact(o) {
  var p = { m: o.m, L0: o.L0, k: o.k, g: o.g || G };
  var a = o.alpha * RAD, rtol = o.rtol || 1e-10, atol = rtol * 1e-2;
  var s = [-p.L0 * Math.cos(a), p.L0 * Math.sin(a), o.vx, -Math.abs(o.vy)];
  var t = 0, h = 1e-4, hmax = o.track ? 5e-4 : 0.05, k1 = deriv(s, p, [0, 0, 0, 0]);
  var y0 = s[1], ymin = s[1], vxMin = s[2], peakFv = 0, peakFh = 0, minFh = 0, samples = o.track ? [] : null;
  function forces(st) {
    var L = legLength(st), F = p.k * (p.L0 - L);
    return [F * st[1] / L, F * st[0] / L];
  }
  function note(tt, st) {
    var f = forces(st);
    if (f[0] > peakFv) peakFv = f[0];
    if (f[1] > peakFh) peakFh = f[1];
    if (f[1] < minFh) minFh = f[1];
    if (st[1] < ymin) ymin = st[1];
    if (st[2] < vxMin) vxMin = st[2];
    if (samples) samples.push([tt, f[0], f[1]]);
  }
  note(0, s);
  // Take-off: the leg back to full length while lengthening; a fall: height 0.
  function lengthening(st) { return st[0] * st[2] + st[1] * st[3] > 0; }
  for (var guard = 0; guard < 200000; guard++) {
    if (t > 5) return finish('stuck', t, s);
    var r = dpStep(s, h, p, k1, rtol, atol);
    if (r.err > 1) { h = h * Math.max(0.2, 0.9 * Math.pow(r.err, -0.2)); continue; }
    var nxt = r.y, Ln = legLength(nxt);
    var off = Ln >= p.L0 && lengthening(nxt) && t + h > 1e-6, down = nxt[1] <= 0;
    if (off || down) {
      // Find the moment by bisection on the step size, from the step's start.
      var lo = 0, hi = h, fn = off ? function (st) { return legLength(st) - p.L0; } : function (st) { return st[1]; };
      for (var it = 0; it < 60 && hi - lo > 1e-12; it++) {
        var mid = (lo + hi) / 2, sm = dpStep(s, mid, p, k1, rtol, atol).y;
        var past = off ? fn(sm) >= 0 && lengthening(sm) : fn(sm) <= 0;
        if (past) hi = mid; else lo = mid;
      }
      var se = dpStep(s, hi, p, k1, rtol, atol).y;
      note(t + hi, se);
      return finish(off ? 'takeoff' : 'ground', t + hi, se);
    }
    t += h; s = nxt; k1 = r.k7;
    note(t, s);
    h = Math.min(hmax, h * Math.min(5, 0.9 * Math.pow(Math.max(r.err, 1e-10), -0.2)));
  }
  return finish('stuck', t, s);
  function finish(end, tt, st) {
    return { end: end, tc: tt, x: st[0], y: st[1], vx: st[2], vy: st[3], peakFv: peakFv, peakFh: peakFh, minFh: minFh,
      sink: y0 - ymin, vxMin: vxMin, impulse: p.m * (o.vx - vxMin), samples: samples };
  }
}

// A root of f between lo and hi, where f changes sign, by the Illinois
// method (false position that halves a stale end's value): a few times
// faster than bisection, and as safe. f may give NaN where there's no answer;
// that side counts as "past". Null when f doesn't change sign.
function root(f, lo, hi, tol) {
  var flo = f(lo), fhi = f(hi), side = 0;
  if (!isFinite(flo) || !isFinite(fhi) || !(flo * fhi < 0)) return null;
  for (var i = 0; i < 100; i++) {
    var x = (lo * fhi - hi * flo) / (fhi - flo);
    if (!(x > Math.min(lo, hi) && x < Math.max(lo, hi))) x = (lo + hi) / 2;
    var fx = f(x);
    if (!isFinite(fx)) { hi = x; fhi = -flo; continue; }
    if ((fx < 0) === (flo < 0)) { lo = x; flo = fx; if (side === -1) fhi /= 2; side = -1; }
    else { hi = x; fhi = fx; if (side === 1) flo /= 2; side = 1; }
    if (Math.abs(hi - lo) <= tol * Math.max(1, Math.abs(x)) || fx === 0) return x;
  }
  return (lo + hi) / 2;
}

// Take-off's vertical speed less landing's: below zero, the runner leaves
// slower than it came down (the spring is too soft, or the landing too fast).
function gap(o) { var c = contact(o); return c.end === 'takeoff' ? c.vy - Math.abs(o.vy) : NaN; }

// The value of o[what] ('k' or 'vy') between lo and hi that makes take-off a
// mirror of landing, by bisection; null when the gap doesn't change sign.
function mirror(o, what, lo, hi) {
  return root(function (v) { var q = Object.assign({}, o); q[what] = v; return gap(q); }, lo, hi, 1e-11);
}

// Apex to apex. o: { m, L0, k, alpha, apex (first apex height), vx, g, max }.
// Returns { steps, why, apexes } where why says how it ended: 'max', 'low'
// (an apex below the landing height), 'ground', 'backward' (forward speed at
// take-off not above zero), 'down' (vertical speed at take-off not above zero).
function steps(o) {
  var g = o.g || G, max = o.max || 24, a = o.alpha * RAD, ytd = o.L0 * Math.sin(a), y = o.apex, vx = o.vx, n = 0, apexes = [y];
  while (n < max) {
    if (y < ytd) return { steps: n, why: 'low', apexes: apexes };
    var c = contact({ m: o.m, L0: o.L0, k: o.k, alpha: o.alpha, vx: vx, vy: Math.sqrt(2 * g * (y - ytd)), g: g, rtol: o.rtol });
    if (c.end !== 'takeoff') return { steps: n, why: c.end === 'ground' ? 'ground' : 'stuck', apexes: apexes };
    if (!(c.vx > 0)) return { steps: n, why: 'backward', apexes: apexes };
    if (!(c.vy > 0)) return { steps: n, why: 'down', apexes: apexes };
    vx = c.vx;
    y = c.y + c.vy * c.vy / (2 * g);
    n++;
    apexes.push(y);
  }
  return { steps: n, why: 'max', apexes: apexes };
}

// Every landing angle and stiffness in a grid: { angles, ks, steps: [[...]] by
// angle then k, lasting (how many reach max) }.
function map(o) {
  var angles = [], ks = [], out = [], lasting = 0;
  for (var a = o.a1; a <= o.a2 + 1e-9; a += o.da) angles.push(Math.round(a * 1000) / 1000);
  for (var k = o.k1; k <= o.k2 + 1e-9; k += o.dk) ks.push(Math.round(k * 1000) / 1000);
  angles.forEach(function (al) {
    out.push(ks.map(function (kk) {
      var n = steps({ m: o.m, L0: o.L0, k: kk * 1000, alpha: al, apex: o.apex, vx: o.vx, g: o.g, max: o.max, rtol: o.rtol }).steps;
      if (n >= (o.max || 24)) lasting++;
      return n;
    }));
  });
  return { angles: angles, ks: ks, steps: out, lasting: lasting };
}

// The runner's step from landing speeds and a leg that mirrors: { c (the
// contact), rate (steps a minute), flight (s), impulse (N·s) }.
function step(o) {
  var g = o.g || G, c = contact(o);
  if (c.end !== 'takeoff') return null;
  var flight = 2 * c.vy / g;
  return { c: c, flight: flight, rate: 60 / (c.tc + flight), impulse: c.impulse };
}

// Part B: what it takes to brake `cut` (0.1) less per step, landing at the
// same forward speed, with the leg brought closer to upright. mode:
//   'flight'  the downward speed at landing stays (so the flight time does),
//             and the stiffness is searched for the mirror;
//   'k'       the stiffness stays, and the downward speed is searched;
//   'neither' the stiffness rises 1% for each 1% rise in step rate.
// o: the starting runner, with its k mirroring already. Returns { alpha, k,
// vy, base, now } (base and now are step()s) or null.
function brakeLess(o, mode, cut) {
  var base = step(o);
  if (!base) return null;
  var target = base.impulse * (1 - cut);
  function at(alpha) {
    var q = Object.assign({}, o, { alpha: alpha });
    if (mode === 'flight') q.k = mirror(q, 'k', o.k * 0.5, o.k * 3);
    else if (mode === 'k') q.vy = mirror(q, 'vy', Math.abs(o.vy) * 0.2, Math.abs(o.vy) * 3);
    else {
      // vy so that the stiffness that mirrors at that vy matches the step rate.
      var resid = function (vy) {
        var r = Object.assign({}, q, { vy: vy }), kk = mirror(r, 'k', o.k * 0.5, o.k * 3);
        if (kk === null) return NaN;
        r.k = kk;
        var st = step(r);
        return st ? kk / o.k - st.rate / base.rate : NaN;
      };
      q.vy = root(resid, Math.abs(o.vy) * 0.3, Math.abs(o.vy) * 1.5, 1e-10);
      if (q.vy === null) return null;
      q.k = mirror(q, 'k', o.k * 0.5, o.k * 3);
    }
    if (q.k === null || q.vy === null) return null;
    var st = step(q);
    return st ? { q: q, st: st } : null;
  }
  // The angle, between the start and 10° closer to upright. No mirror that
  // far from the start counts as too far.
  var best = null;
  var a = root(function (al) { var r = at(al); if (!r) return NaN; best = r; return r.st.impulse - target; }, o.alpha, o.alpha + 10, 1e-9);
  if (a === null) {
    // 10° may be past every mirror: step back until there's one, then search.
    for (var hi = o.alpha + 5; hi > o.alpha + 0.05 && a === null; hi -= 0.5) {
      a = root(function (al) { var r = at(al); if (!r) return NaN; best = r; return r.st.impulse - target; }, o.alpha, hi, 1e-9);
    }
  }
  if (a === null) return null;
  best = at(a);
  if (!best || Math.abs(best.st.impulse / target - 1) > 1e-5) return null;
  return { alpha: best.q.alpha, k: best.q.k, vy: best.q.vy, base: base, now: best.st };
}

// ── The lesson's spreadsheet: one contact, a row a millisecond ──
// Two tabs. Contact: a row for each time step, the body's position and speed
// moved on from the row above (new speed = old speed + acceleration × step,
// then new position = old position + new speed × step), and the leg length,
// spring force, accelerations and forces worked out from them. Results: the
// settings, what one contact gives, and part B's comparison with a start.
var SHEET_TABS = ['Contact', 'Results'];
var SHEET_ROWS = 300;            // 0.3 s at 1 ms: room for a softer leg
var CHEAD = ['Time (s)', 'Forward position x (m)', 'Height y (m)', 'Forward speed (m/s)', 'Vertical speed (m/s)', 'Leg length L (m)',
  'Spring force F (N)', 'Forward acceleration (m/s²)', 'Vertical acceleration (m/s²)', 'Vertical force (BW)', 'Forward force (BW)', 'Foot down'];
// The Results tab: [name, row, label, value].
function sheetResults(o) {
  o = o || {};
  function v(x, d) { return x === undefined || x === null ? d : String(x); }
  return [
    [null, 1, 'What', 'Value'],
    ['m', 2, 'Body mass (kg)', v(o.m, '72')],
    ['L0', 3, 'Leg length (m)', v(o.L0, '1')],
    ['g', 4, 'g (m/s²)', v(o.g, '9.81')],
    ['K', 5, 'Scaled stiffness, K_LEG', v(o.K, '15.49')],
    ['k', 6, 'Leg stiffness (N/m)', '=B5*B2*B4/B3'],
    ['alpha', 7, 'Landing angle (° from ground)', v(o.alpha, '=90-DEGREES(0.5)')],
    ['vx', 8, 'Forward speed at landing (m/s)', v(o.vx, '=1.6*SQRT(B4*B3)')],
    ['vy', 9, 'Speed down at landing (m/s)', v(o.vy, '=0.245*SQRT(B4*B3)')],
    ['dt', 10, 'Time step (s)', v(o.dt, '0.001')],
    [null, 12, 'One contact', ''],
    ['tc', 13, 'Contact time (s)', '=COUNTIF(Contact!L:L,1)*B10'],
    ['peak', 14, 'Peak vertical force (BW)', '=MAX(Contact!J:J)'],
    ['sink', 15, 'Body sinks (cm)', '=100*(Contact!C2-MIN(Contact!C:C))'],
    ['brake', 16, 'Peak braking force (BW)', '=MIN(Contact!K:K)'],
    ['push', 17, 'Peak push-off force (BW)', '=MAX(Contact!K:K)'],
    ['vyTo', 18, 'Speed up at take-off (m/s)', '=INDEX(Contact!E:E,MATCH(0,Contact!L:L,0))'],
    ['gap', 19, 'Take-off less landing (m/s)', '=B18-B9'],
    ['lost', 20, 'Speed lost by mid-contact (m/s)', '=B8-MIN(Contact!D:D)'],
    ['impulse', 21, 'Braking impulse (N·s)', '=B2*B20'],
    ['flight', 22, 'Flight time (s)', '=2*B18/B4'],
    ['rate', 23, 'Step rate (steps/min)', '=60/(B13+B22)'],
    [null, 25, 'Part B: against the start', ''],
    ['sAlpha', 26, 'Start: landing angle (°)', v(o.sAlpha, '')],
    ['sTc', 27, 'Start: contact time (s)', v(o.sTc, '')],
    ['sFlight', 28, 'Start: flight time (s)', v(o.sFlight, '')],
    ['sRate', 29, 'Start: step rate', v(o.sRate, '')],
    ['sK', 30, 'Start: K_LEG', v(o.sK, '')],
    ['sImpulse', 31, 'Start: braking impulse', v(o.sImpulse, '')],
    ['dAlpha', 32, 'Closer to upright by (°)', '=IF(B26="","",B7-B26)'],
    ['dTc', 33, 'Contact time (%)', '=IF(B27>0,100*(B13/B27-1),"")'],
    ['dFlight', 34, 'Flight time (%)', '=IF(B28>0,100*(B22/B28-1),"")'],
    ['dRate', 35, 'Step rate (%)', '=IF(B29>0,100*(B23/B29-1),"")'],
    ['dK', 36, 'Leg stiffness (%)', '=IF(B30>0,100*(B5/B30-1),"")'],
    ['dStep', 37, 'Braking per step (%)', '=IF(B31>0,100*(B21/B31-1),"")'],
    ['dKm', 38, 'Braking per km (%)', '=IF(AND(B31>0,B29>0),100*(B21*B23/(B31*B29)-1),"")']
  ];
}
var SAT = {};
sheetResults().forEach(function (x) { if (x[0]) SAT[x[0]] = 'B' + x[1]; });

// The sheet: { tabs, graphs }. o: the Results tab's values (strings or
// numbers); anything not given takes the lesson's checkpoint 1 runner.
function contactSheet(o) {
  var R = 'Results!$B$', a = [CHEAD.slice()], dt = R + '10';
  for (var i = 2; i <= SHEET_ROWS + 1; i++) {
    var row;
    if (i === 2) row = ['0', '=-' + R + '3*COS(RADIANS(' + R + '7))', '=' + R + '3*SIN(RADIANS(' + R + '7))', '=' + R + '8', '=-' + R + '9'];
    else {
      var p = i - 1;
      row = ['=A' + p + '+' + dt, '=B' + p + '+D' + i + '*' + dt, '=C' + p + '+E' + i + '*' + dt, '=D' + p + '+H' + p + '*' + dt, '=E' + p + '+I' + p + '*' + dt];
    }
    row.push('=SQRT(B' + i + '^2+C' + i + '^2)',
      '=IF(F' + i + '<' + R + '3,' + R + '6*(' + R + '3-F' + i + '),0)',
      '=G' + i + '/' + R + '2*B' + i + '/F' + i,
      '=G' + i + '/' + R + '2*C' + i + '/F' + i + '-' + R + '4',
      '=G' + i + '*C' + i + '/F' + i + '/(' + R + '2*' + R + '4)',
      '=G' + i + '*B' + i + '/F' + i + '/(' + R + '2*' + R + '4)',
      i === 2 ? '1' : '=IF(AND(L' + (i - 1) + '=1,F' + i + '<' + R + '3),1,0)');
    a.push(row);
  }
  var c = [];
  sheetResults(o).forEach(function (x) { while (c.length < x[1]) c.push([]); c[x[1] - 1] = x[3] === '' ? [x[2]] : [x[2], x[3]]; });
  return { tabs: [{ name: SHEET_TABS[0], cells: a }, { name: SHEET_TABS[1], cells: c }],
    graphs: { Contact: { x: 0, ys: [9, 10], dots: false, fit: false } } };
}

// The same sums as the sheet, in the same order, so a search can run without
// the grid: o { m, L0, g, K, alpha, vx, vy, dt, rows }. Returns what the
// Results tab's "One contact" rows show, or null when it doesn't take off.
function euler(o) {
  var m = o.m, L0 = o.L0, g = o.g, dt = o.dt, k = o.K * m * g / L0, n = o.rows || SHEET_ROWS;
  var x = -L0 * Math.cos(o.alpha * Math.PI / 180), y = L0 * Math.sin(o.alpha * Math.PI / 180), vx = o.vx, vy = -o.vy;
  var y0 = y, ymin = y, vxmin = vx, peak = 0, brake = 0, push = 0, down = 1, count = 1, vyTo = null;
  function forces() {
    var L = Math.sqrt(Math.pow(x, 2) + Math.pow(y, 2)), F = L < L0 ? k * (L0 - L) : 0;
    return { L: L, F: F, ax: F / m * x / L, ay: F / m * y / L - g, fv: F * y / L / (m * g), fh: F * x / L / (m * g) };
  }
  var f = forces();
  function note() {
    if (f.fv > peak) peak = f.fv;
    if (f.fh < brake) brake = f.fh;
    if (f.fh > push) push = f.fh;
    if (y < ymin) ymin = y;
    if (vx < vxmin) vxmin = vx;
  }
  note();
  for (var i = 3; i <= n + 1; i++) {
    vx = vx + f.ax * dt; vy = vy + f.ay * dt;
    x = x + vx * dt; y = y + vy * dt;
    f = forces();
    var d = down === 1 && f.L < L0 ? 1 : 0;
    if (d === 0 && down === 1 && vyTo === null) vyTo = vy;
    down = d;
    if (d) count++;
    note();
  }
  if (vyTo === null) return null;
  var flight = 2 * vyTo / g, tc = count * dt;
  return { tc: tc, peak: peak, sink: 100 * (y0 - ymin), brake: brake, push: push, vyTo: vyTo, gap: vyTo - o.vy,
    lost: o.vx - vxmin, impulse: m * (o.vx - vxmin), flight: flight, rate: 60 / (tc + flight) };
}

// The Results tab's values from a computed sheet, by name (numbers or null).
function readContact(values) {
  var t = values && values[1], out = {};
  sheetResults().forEach(function (x) {
    if (!x[0]) return;
    var row = t && t[x[1] - 1], v = row ? row[1] : null;
    out[x[0]] = typeof v === 'number' && isFinite(v) ? v : null;
  });
  return out;
}

// The searches behind the sheet's buttons, on euler(): the K_LEG or the speed
// down at landing that makes take-off mirror landing, and part B's third way,
// where K_LEG rises 1% for each 1% rise in step rate from the start (sK, sRate).
// Each returns the new value(s) or null.
function sheetMirror(o, what) {
  if (what === 'K') return root(function (K) { var r = euler(Object.assign({}, o, { K: K })); return r ? r.gap : NaN; }, o.K * 0.4, o.K * 3, 1e-10);
  return root(function (vy) { var r = euler(Object.assign({}, o, { vy: vy })); return r ? r.gap : NaN; }, o.vy * 0.2, o.vy * 3, 1e-10);
}
function sheetFollow(o, sK, sRate) {
  var K = null;
  var vy = root(function (v) {
    var q = Object.assign({}, o, { vy: v }), k = sheetMirror(q, 'K');
    if (k === null) return NaN;
    var r = euler(Object.assign(q, { K: k }));
    K = k;
    return r ? k / sK - r.rate / sRate : NaN;
  }, o.vy * 0.3, o.vy * 1.5, 1e-10);
  if (vy === null) return null;
  K = sheetMirror(Object.assign({}, o, { vy: vy }), 'K');
  return K === null ? null : { vy: vy, K: K };
}

// Seyfarth et al.'s rule for the band (lesson 8): k in N/m from the angle.
function rule(alpha) { return 1600 / (1 - Math.sin(alpha * RAD)); }

var api = { G: G, contact: contact, gap: gap, mirror: mirror, step: step, brakeLess: brakeLess, steps: steps, map: map, rule: rule,
  root: root, SHEET_TABS: SHEET_TABS, SHEET_ROWS: SHEET_ROWS, CHEAD: CHEAD, sheetResults: sheetResults, SAT: SAT, contactSheet: contactSheet,
  euler: euler, readContact: readContact, sheetMirror: sheetMirror, sheetFollow: sheetFollow };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseSpringMass = api;
})(this);
