// ════════════════════════════════════════════════════════════════
// courses/spring-mass.js
//
// The "spring-mass-build" widget (docs/courses.md, "Spring-mass runner"):
// Module 3 lesson 11's parts A and B in the page.
//
//   One contact, a row a millisecond: the lesson's spreadsheet, filled in
//   (Contact and Results tabs), with buttons that search for the stiffness or
//   the landing speed that makes take-off mirror landing, part B's third way
//   (stiffness following step rate), and "Keep these as the start" for part
//   B's comparison. Checkpoint 1 and part B.
//
//   Many steps: the same runner worked out accurately, apex to apex, for
//   checkpoint 2 (steps before falling) and the map of where steady running
//   exists, with Seyfarth et al.'s rule drawn over it.
//
// Saved as courseState.builds["module-03/l11/{block}"]:
// { sheet: { tabs: [{ name, cells: JSON string }], active, graphs }, many: { inputs }, mapSpeed }.
// The Contact tab's 300 rows are saved only once they differ from the starting
// sheet's; until then it's saved as { name, cells: '', fresh: true }.
// The arithmetic is courses/lib/spring-mass.js and courses/lib/sheet.js.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

var M = window.CourseSpringMass, X = window.CourseStretchSheet;
var esc = X.esc, fmt = X.fmt, SHEET_MAX = 700000, seq = 0;
var MANY = { m: 80, L0: 1, apex: 1, vx: 5, k: 20, alpha: 67 };   // Seyfarth et al.'s runner (lesson 8), k in kN/m
var SPEEDS = [5, 4, 3.5, 3];
var SWEEP = [65, 66, 66.5, 67, 67.5, 68, 68.5, 69, 70];

function unpack(sv) {
  if (!sv || !Array.isArray(sv.tabs) || sv.tabs.length !== M.SHEET_TABS.length) return null;
  var tabs = sv.tabs.map(function (t, i) {
    var cells = [];
    if (t && t.fresh === true && i === 0) return { name: M.SHEET_TABS[0], cells: M.contactSheet().tabs[0].cells };
    try { cells = JSON.parse(typeof t.cells === 'string' ? t.cells : '[]'); } catch (e) { cells = []; }
    return { name: M.SHEET_TABS[i], cells: Array.isArray(cells) ? cells : [] };
  });
  var graphs = {};
  M.SHEET_TABS.forEach(function (n, i) { var g = Array.isArray(sv.graphs) ? sv.graphs[i] : null; if (g && typeof g === 'object') graphs[n] = g; });
  return { tabs: tabs, active: sv.active === 1 ? 1 : 0, graphs: graphs };
}
var fresh = null;
function freshContact() { return fresh || (fresh = JSON.stringify(window.CourseSheet.trim(M.contactSheet().tabs[0].cells))); }
function num(v, d) { var n = Number(v); return v !== '' && v !== null && v !== undefined && isFinite(n) ? n : d; }
function r4(v) { return String(Math.round(v * 1e4) / 1e4); }

function mount(host, ctx) {
  var id = 'crs-smr-' + (++seq), saved = ctx.saved || {};
  var start = unpack(saved.sheet) || Object.assign({ active: 0 }, M.contactSheet());
  var many = Object.assign({}, MANY, saved.many && typeof saved.many === 'object' ? saved.many : {});
  var mapSpeed = SPEEDS.indexOf(saved.mapSpeed) >= 0 ? saved.mapSpeed : 5;
  var sh = null, live = false, tooBig = false, mapJob = 0;

  function field(k, label, unit) {
    return '<div class="esl-field"><label class="esl-label" for="' + id + '-' + k + '">' + esc(label) + (unit ? ' <span class="esl-unit">' + esc(unit) + '</span>' : '') + '</label>' +
      '<input class="esl-input esl-input--sm" id="' + id + '-' + k + '" data-many="' + k + '" inputmode="decimal" autocomplete="off" value="' + esc(String(many[k])) + '"></div>';
  }
  host.innerHTML =
    '<section class="crs-widget crs-fh crs-smr" aria-labelledby="' + id + '-t">' +
      '<h2 class="crs-widget-title" id="' + id + '-t">The spring-mass runner</h2>' +
      '<p class="crs-widget-sub">Two ways to run the model in the page. The sheet works through one contact a millisecond at a time, the spreadsheet way part A describes, for checkpoint 1 and part B. Below it, the same equations worked out accurately and step after step, for checkpoint 2 and the map.</p>' +
      '<div class="crs-sb-sec"><h3 class="crs-sb-h">One contact, a row a millisecond</h3>' +
        '<div data-part="cells"></div>' +
        '<div class="crs-actions crs-fh-acts">' +
          '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="mirrorK">Find the K_LEG that mirrors landing</button>' +
          '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="mirrorV">Find the speed down that mirrors landing</button>' +
          '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="follow">Mirror with stiffness following step rate</button>' +
          '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="keep">Keep these as the start</button>' +
          '<button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-act="reset">Put the starting sheet back</button>' +
          '<span class="esl-small" data-part="note" role="status"></span></div>' +
        '<div data-part="one" aria-live="polite"></div>' +
        '<div data-part="sheet"></div></div>' +
      '<div class="crs-sb-sec"><h3 class="crs-sb-h">Many steps: checkpoint 2 and the map</h3>' +
        '<p class="esl-small crs-sb-hint">The same equations, stepped through time with an adaptive Runge-Kutta solver to a relative tolerance of 10<sup>−10</sup>, with take-off and a fall each found to within a nanosecond. A step counts each time the runner reaches the next top, and it stops at 24. A fall is a top lower than the landing height, a take-off that isn’t moving forward and up, or the body reaching the ground.</p>' +
        '<div class="crs-smr-in">' + field('m', 'Body mass', 'kg') + field('L0', 'Leg length', 'm') + field('apex', 'First top', 'm') + field('vx', 'Forward speed', 'm/s') +
          field('k', 'Leg stiffness', 'kN/m') + field('alpha', 'Landing angle', '° from ground') + '</div>' +
        '<div class="crs-actions crs-fh-acts"><button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="run">Run it</button>' +
          '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="sweep">Try 65 to 70°</button>' +
          '<button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-act="seyfarth">Seyfarth et al.’s runner</button></div>' +
        '<div data-part="run" aria-live="polite"></div>' +
        '<h4 class="crs-sh-h">The map</h4>' +
        '<p class="esl-small crs-sb-hint">Every landing angle from 62 to 74° in steps of 1°, and every stiffness from 8 to 45 kN/m in steps of 1: 494 pairs, with the mass, leg and first top above. A filled square lasts 24 steps. The line is Seyfarth et al.’s rule, k = 1600/(1 − sin α₀) N/m.</p>' +
        '<div class="esl-field crs-fh-src"><span class="esl-label" id="' + id + '-sp">Forward speed</span><div class="esl-seg" role="group" aria-labelledby="' + id + '-sp">' +
          SPEEDS.map(function (v) { return '<button type="button" data-speed="' + v + '" aria-pressed="' + (v === mapSpeed) + '">' + v + ' m/s</button>'; }).join('') + '</div></div>' +
        '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="map">Draw the map</button>' +
        '<div data-part="map" aria-live="polite"></div></div>' +
      '<div class="crs-actions crs-sb-foot"><span class="esl-small crs-sb-bad" data-part="big" hidden>The sheet is too big to save, so the version saved last is kept.</span>' +
        '<span class="esl-small" data-part="status" role="status">' + (ctx.saved ? 'Saved' : 'Not saved yet') + '</span></div>' +
    '</section>';

  function q(sel) { return host.querySelector(sel); }
  function part(n) { return q('[data-part="' + n + '"]'); }

  // ── saving ──
  function snapshot() {
    var s = sh ? sh.state() : start, size = 0;
    var out = { sheet: { tabs: s.tabs.map(function (t, i) {
      var c = JSON.stringify(t.cells);
      if (i === 0 && c === freshContact()) return { name: t.name, cells: '', fresh: true };
      size += c.length;
      return { name: t.name, cells: c };
    }), active: s.active || 0,
      graphs: M.SHEET_TABS.map(function (n) { return (s.graphs || {})[n] || null; }) }, many: many, mapSpeed: mapSpeed };
    tooBig = size > SHEET_MAX;
    if (tooBig) delete out.sheet;
    setTimeout(function () { var el = part('big'); if (el) el.hidden = !tooBig; }, 0);
    return out;
  }
  function changed() { if (live) ctx.save(snapshot, part('status'), false); }

  // ── the sheet ──
  var widths = {};
  widths[M.SHEET_TABS[1]] = { 0: 184 };
  function mountSheet(s) {
    part('cells').innerHTML = cells();
    sh = CourseSheetView.mount(part('sheet'), {
      id: id + '-sh', label: 'One contact, a row a millisecond', tabs: s.tabs, active: s.active || 0, graphs: s.graphs || {},
      start: { r: 1, c: 9 }, widths: widths, noGraph: [M.SHEET_TABS[1]],
      onChange: changed, onCompute: drawOne
    });
    drawOne();
  }
  function cells() {
    return X.cellsTable('What’s in the sheet’s two tabs:', [
      ['Contact, row 2', 'Landing. The foot is at zero and the body behind it: x = −L₀ cos α₀ and y = L₀ sin α₀, moving forward and down at the landing speeds (Results B7 to B9).'],
      ['Contact, D3 and E3', '=D2+H2*Results!$B$10', 'New speed = old speed + acceleration × the time step (E3 is the same for the vertical speed).'],
      ['Contact, B3 and C3', '=B2+D3*Results!$B$10', 'New position = old position + the new speed × the time step.'],
      ['Contact, F to I', 'Leg length L = √(x² + y²); spring force F = k(L₀ − L) while the leg is shorter than L₀; accelerations F/m × x/L and F/m × y/L − g.'],
      ['Contact, J to L', 'The forces in body weights, up and forward-and-back, and 1 while the foot is down. The foot leaves at the first row where the leg is back to full length.'],
      ['Results, B2 to B10', 'Yours to change: body mass, leg length, g, the scaled stiffness K_LEG (B6 turns it into N/m), the landing angle from the ground, the landing speeds and the time step. They start as checkpoint 1’s runner.'],
      ['Results, B13 to B23', 'What one contact gives: contact time, the peaks, the sink, the speed up at take-off and how it compares with landing (B19, zero for a mirror), the speed lost by mid-contact, the braking impulse, the flight time and the step rate.'],
      ['Results, B26 to B38', 'Part B: the start you keep, and how far each number has moved from it, in percent.']
    ], 'Every row of Contact from row 3 down has the same formulas with its own row’s numbers, 300 rows in all (0.3 s). Click any cell to see its formula in the bar above the grid.');
  }
  function vals() { var r = sh && sh.result(); return M.readContact(r && r.values ? r.values : []); }
  function settings(v) {
    if ([v.m, v.L0, v.g, v.K, v.alpha, v.vx, v.vy, v.dt].some(function (x) { return x === null; })) return null;
    return { m: v.m, L0: v.L0, g: v.g, K: v.K, alpha: v.alpha, vx: v.vx, vy: v.vy, dt: v.dt };
  }
  function drawOne() {
    var v = vals(), el = part('one'), lines = [];
    if (v.tc === null || v.vyTo === null) { el.innerHTML = '<p class="esl-small crs-sb-hint">The foot is still down at the sheet’s last row, so there’s no take-off yet. A stiffer leg or a steeper landing shortens the contact.</p>'; return; }
    lines.push('<strong>One contact.</strong> ' + fmt(v.tc, 3) + ' s on the ground, a peak of ' + fmt(v.peak, 2) + ' BW up and ' + fmt(-v.brake, 3) + ' and ' + fmt(v.push, 3) + ' BW back and forward, and the body sinks ' + fmt(v.sink, 1) + ' cm.');
    var gp = v.gap;
    lines.push('<strong>The mirror.</strong> It leaves the ground rising at ' + fmt(v.vyTo, 3) + ' m/s against ' + fmt(v.vy, 3) + ' m/s coming down: ' +
      (Math.abs(gp) < 5e-4 ? 'a mirror image, to the sheet’s precision.' : gp < 0 ? 'more slowly, so the spring is too soft for this landing.' : 'faster, so the spring is too stiff for this landing.'));
    lines.push('<strong>The step.</strong> It loses ' + fmt(v.lost, 3) + ' m/s by mid-contact, a braking impulse of ' + fmt(v.impulse, 1) + ' N·s, and with ' + fmt(v.flight, 3) + ' s in the air takes ' + fmt(v.rate, 1) + ' steps a minute.');
    if (v.dStep !== null) lines.push('<strong>Against the start.</strong> Braking per step ' + sign(v.dStep) + ', per km ' + sign(v.dKm) + '; contact time ' + sign(v.dTc) + ', flight time ' + sign(v.dFlight) + ', step rate ' + sign(v.dRate) + ', leg stiffness ' + sign(v.dK) +
      (v.dAlpha !== null && Math.abs(v.dAlpha) >= 0.005 ? '; the leg lands ' + fmt(Math.abs(v.dAlpha), 2) + '° ' + (v.dAlpha >= 0 ? 'closer to upright' : 'further from upright') : '') + '.' +
      (Math.abs(v.dStep + 10) < 0.25 ? ' That’s 10% less braking per step.' : ''));
    el.innerHTML = X.list(lines);
  }
  function sign(v) {
  if (v === null) return '–';
  var r = Math.round(v * 10) / 10;
  return (r > 0 ? '+' : '') + fmt(r === 0 ? 0 : r, 1) + '%';
}

  function act(kind) {
    var note = part('note'), v = vals(), o = settings(v);
    if (kind === 'reset') {
      if (!window.confirm('Put the starting sheet back? Anything you’ve changed in it goes.')) return;
      mountSheet(Object.assign({ active: 0 }, M.contactSheet()));
      note.textContent = 'The starting sheet is back.';
      changed();
      return;
    }
    if (!o) { note.textContent = 'Results B2 to B10 need a number each first.'; return; }
    if (kind === 'keep') {
      if (v.tc === null || v.vyTo === null) { note.textContent = 'There’s no take-off to keep yet.'; return; }
      var n = sh.putCells(1, [[25, v.alpha], [26, v.tc], [27, v.flight], [28, v.rate], [29, v.K], [30, v.impulse]].map(function (x) { return { r: x[0], c: 1, raw: r4(x[1]) }; }));
      note.textContent = n ? 'Kept as the start in Results B26 to B31. Undo takes it back.' : 'That’s already the start.';
      return;
    }
    if (kind === 'mirrorK' || kind === 'mirrorV') {
      var what = kind === 'mirrorK' ? 'K' : 'vy', got = M.sheetMirror(o, what);
      if (got === null) { note.textContent = 'There’s no ' + (what === 'K' ? 'stiffness' : 'landing speed') + ' near this one that makes a mirror. Try a landing angle closer to the start.'; return; }
      sh.putCells(1, [{ r: what === 'K' ? 4 : 8, c: 1, raw: r4(got) }]);
      note.textContent = (what === 'K' ? 'Results B5, K_LEG, is now ' : 'Results B9, the speed down at landing, is now ') + r4(got) + '. Undo takes it back.';
      return;
    }
    if (kind === 'follow') {
      if (v.sK === null || v.sRate === null) { note.textContent = 'Press Keep these as the start first: this way needs the start’s K_LEG and step rate.'; return; }
      var r = M.sheetFollow(o, v.sK, v.sRate);
      if (!r) { note.textContent = 'There’s no pair near this one that mirrors with stiffness following step rate. Try a landing angle closer to the start.'; return; }
      sh.putCells(1, [{ r: 4, c: 1, raw: r4(r.K) }, { r: 8, c: 1, raw: r4(r.vy) }]);
      note.textContent = 'K_LEG is now ' + r4(r.K) + ' and the speed down ' + r4(r.vy) + ' m/s: the leg stiffens 1% for each 1% rise in step rate from the start. Undo takes it back.';
    }
  }

  // ── many steps ──
  function readMany() {
    var bad = [];
    Object.keys(MANY).forEach(function (k) {
      var n = num(q('[data-many="' + k + '"]').value, null);
      if (n === null || n <= 0 || (k === 'alpha' && n >= 90)) bad.push(k); else many[k] = n;
    });
    return bad;
  }
  var WHY = { max: 'it was still running after 24 steps', low: 'the next top was lower than the landing height', ground: 'the body reached the ground', backward: 'it left the ground moving backward', down: 'it left the ground moving down', stuck: 'the foot never left the ground' };
  function runMany() {
    var el = part('run');
    if (readMany().length) { el.innerHTML = '<p class="esl-small crs-sb-bad">Each box needs a number above zero, and the landing angle under 90°.</p>'; return; }
    var r = M.steps({ m: many.m, L0: many.L0, k: many.k * 1000, alpha: many.alpha, apex: many.apex, vx: many.vx, max: 24 });
    el.innerHTML = '<p class="crs-fh-res"><strong>' + r.steps + ' step' + (r.steps === 1 ? '' : 's') + '</strong> at ' + fmt(many.alpha, 1) + '° and ' + fmt(many.k, 1) + ' kN/m: ' + WHY[r.why] + '.</p>' + apexChart(r.apexes, many.L0 * Math.sin(many.alpha * Math.PI / 180));
    changed();
  }
  function apexChart(ys, ytd) {
    var w = 320, h = 120, pad = 30, n = Math.max(2, ys.length), lo = Math.min(ytd, Math.min.apply(null, ys)), hi = Math.max.apply(null, ys);
    if (hi - lo < 1e-3) { hi += 0.01; lo -= 0.01; }
    function X(i) { return pad + (w - pad - 8) * i / (n - 1); }
    function Y(v) { return 8 + (h - 30) * (1 - (v - lo) / (hi - lo)); }
    var pts = ys.map(function (v, i) { return X(i).toFixed(1) + ',' + Y(v).toFixed(1); }).join(' ');
    return '<figure class="crs-smr-fig"><svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" style="max-width:' + w * 1.5 + 'px" role="img" aria-label="The height of each top, from ' + fmt(ys[0], 3) + ' m to ' + fmt(ys[ys.length - 1], 3) + ' m over ' + (ys.length - 1) + ' steps; the landing height is ' + fmt(ytd, 3) + ' m.">' +
      '<line x1="' + pad + '" x2="' + (w - 8) + '" y1="' + Y(ytd).toFixed(1) + '" y2="' + Y(ytd).toFixed(1) + '" class="crs-smr-td"/>' +
      '<polyline points="' + pts + '" class="crs-smr-line"/>' +
      ys.map(function (v, i) { return '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="2.5" class="crs-smr-dot"/>'; }).join('') +
      '<text x="2" y="' + (Y(hi) + 4).toFixed(1) + '" class="crs-smr-ax">' + fmt(hi, 2) + '</text><text x="2" y="' + (Y(lo) + 4).toFixed(1) + '" class="crs-smr-ax">' + fmt(lo, 2) + '</text>' +
      '<text x="' + (w - 8) + '" y="' + (h - 4) + '" text-anchor="end" class="crs-smr-ax">step ' + (ys.length - 1) + '</text></svg>' +
      '<figcaption class="esl-small">The height of each top (m). The dashed line is the landing height: a top below it can’t land.</figcaption></figure>';
  }
  function sweep() {
    var el = part('run');
    if (readMany().length) { el.innerHTML = '<p class="esl-small crs-sb-bad">Each box needs a number above zero.</p>'; return; }
    el.innerHTML = '<div class="crs-smr-scroll"><table class="esl-table crs-sb-table"><thead><tr><th scope="col">Landing angle</th>' + SWEEP.map(function (a) { return '<th scope="col">' + a + '°</th>'; }).join('') + '</tr></thead><tbody><tr><th scope="row">Steps before falling</th>' +
      SWEEP.map(function (a) { return '<td>' + M.steps({ m: many.m, L0: many.L0, k: many.k * 1000, alpha: a, apex: many.apex, vx: many.vx, max: 24 }).steps + '</td>'; }).join('') + '</tr></tbody></table></div>' +
      '<p class="esl-small crs-sb-hint">At ' + fmt(many.k, 1) + ' kN/m, ' + fmt(many.vx, 1) + ' m/s and a first top of ' + fmt(many.apex, 2) + ' m.</p>';
  }
  function drawMap() {
    var el = part('map'), job = ++mapJob;
    if (readMany().length) { el.innerHTML = '<p class="esl-small crs-sb-bad">Each box above needs a number above zero.</p>'; return; }
    var A = [], K = [], rows = [], a, k;
    for (a = 62; a <= 74; a++) A.push(a);
    for (k = 8; k <= 45; k++) K.push(k);
    el.innerHTML = '<div class="esl-loading" role="status"><span class="esl-spin" aria-hidden="true"></span>Working out 494 runners at ' + mapSpeed + ' m/s…</div>';
    var i = 0;
    (function next() {
      if (job !== mapJob || !document.body.contains(host)) return;
      rows.push(K.map(function (kk) { return M.steps({ m: many.m, L0: many.L0, k: kk * 1000, alpha: A[i], apex: many.apex, vx: mapSpeed, max: 24 }).steps; }));
      if (++i < A.length) { setTimeout(next, 0); return; }
      el.innerHTML = mapSvg(A, K, rows);
    })();
  }
  function mapSvg(A, K, rows) {
    var cw = 22, ch = 7, left = 40, top = 8, w = left + A.length * cw + 8, h = top + K.length * ch + 30, lasting = 0, sq = '';
    rows.forEach(function (r, i) {
      r.forEach(function (n, j) {
        if (n >= 24) lasting++;
        var y = top + (K.length - 1 - j) * ch;
        sq += '<rect x="' + (left + i * cw + 1) + '" y="' + (y + 0.5) + '" width="' + (cw - 2) + '" height="' + (ch - 1) + '" class="' + (n >= 24 ? 'crs-smr-on' : n >= 12 ? 'crs-smr-mid' : n > 0 ? 'crs-smr-low' : 'crs-smr-off') + '"><title>' + A[i] + '°, ' + K[j] + ' kN/m: ' + n + ' steps</title></rect>';
      });
    });
    var line = [];
    for (var a = A[0]; a <= A[A.length - 1] + 1e-9; a += 0.25) {
      var kk = M.rule(a) / 1000;
      if (kk < K[0] || kk > K[K.length - 1]) continue;
      line.push((left + (a - A[0]) * cw + cw / 2).toFixed(1) + ',' + (top + (K[K.length - 1] - kk) * ch + ch / 2).toFixed(1));
    }
    var ax = '';
    A.forEach(function (a, i) { if (a % 2 === 0) ax += '<text x="' + (left + i * cw + cw / 2) + '" y="' + (h - 16) + '" text-anchor="middle" class="crs-smr-ax">' + a + '°</text>'; });
    [10, 20, 30, 40].forEach(function (k) { ax += '<text x="' + (left - 4) + '" y="' + (top + (K[K.length - 1] - k) * ch + ch / 2 + 3) + '" text-anchor="end" class="crs-smr-ax">' + k + '</text>'; });
    // In words, for anyone not reading the picture: the stiffnesses that last, angle by angle.
    var words = rows.map(function (r, i) {
      var on = K.filter(function (k, j) { return r[j] >= 24; });
      return on.length ? A[i] + '°: ' + (on.length === 1 ? on[0] : on[0] + ' to ' + on[on.length - 1]) + ' kN/m' : null;
    }).filter(Boolean);
    return '<p class="crs-fh-res"><strong>' + lasting + ' of ' + (A.length * K.length) + ' pairs</strong> last 24 steps at ' + mapSpeed + ' m/s.</p>' +
      '<figure class="crs-smr-fig"><svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" style="max-width:' + w * 1.6 + 'px" role="img" aria-label="Map of ' + A.length * K.length + ' landing angle and stiffness pairs at ' + mapSpeed + ' m/s; ' + lasting + ' last 24 steps.">' + sq +
      (line.length > 1 ? '<polyline points="' + line.join(' ') + '" class="crs-smr-rule"/>' : '') + ax +
      '<text x="' + (left + A.length * cw / 2) + '" y="' + (h - 2) + '" text-anchor="middle" class="crs-smr-ax">landing angle from the ground</text></svg>' +
      '<figcaption class="esl-small">Stiffness in kN/m up the side. A solid square lasts 24 steps, a half-filled one 12 to 23, a faint one 1 to 11, and an outlined one falls before its first step. The line is Seyfarth et al.’s rule.</figcaption></figure>' +
      '<p class="esl-small crs-sb-hint">' + (words.length ? 'Lasting 24 steps: ' + esc(words.join('; ')) + '.' : 'No pair lasts 24 steps at this speed.') + '</p>';
  }

  host.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b || !host.contains(b)) return;
    var a = b.getAttribute('data-act');
    if (b.hasAttribute('data-speed')) {
      mapSpeed = Number(b.getAttribute('data-speed'));
      host.querySelectorAll('[data-speed]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      changed();
      return;
    }
    if (a === 'run') runMany();
    else if (a === 'sweep') sweep();
    else if (a === 'map') drawMap();
    else if (a === 'seyfarth') {
      many = Object.assign({}, MANY);
      Object.keys(MANY).forEach(function (k) { q('[data-many="' + k + '"]').value = String(MANY[k]); });
      part('run').innerHTML = '';
      changed();
    } else if (a) act(a);
  });
  host.addEventListener('change', function (e) { if (e.target.hasAttribute('data-many')) { readMany(); changed(); } });

  mountSheet(start);
  live = true;
}

window.CourseSpringMassView = { mount: mount };
})();
