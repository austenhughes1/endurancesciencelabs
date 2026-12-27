// ════════════════════════════════════════════════════════════════
// courses/force-hr.js
//
// The "force-hr-build" widget (docs/courses.md, "Force and heart rate"):
// Module 4 lesson 11's build, parts 2 and 3. A sheet of steady stretches with
// body weight over contact time and the Kram-Taylor power in every row, part
// 2's correlations across every pace and part 3's at one pace, a box that says
// what each cell holds, and the result in plain words. Part 3 asks the learner
// to write down what each result would mean before they're shown it.
//
// Two sheets, and the learner picks: their own synced runs (one row a run, its
// whole-run averages, like the metric table's), or the made-up runner from the
// lesson's widgetData. Runs are only read: users/{uid}/garminActivities with
// Training Analysis's Lever and exclusion marks (shared/run-dynamics-data.js).
// For the admin, the test account's runs (app.js). Both sheets are saved with
// the learner's progress (courseState.builds["module-04/l11"]).
// The arithmetic is courses/lib/force-hr.js and courses/lib/sheet.js.
//
// ctx: { uid, testAccount, data, saved, save(make, statusEl, now), flush() } from app.js.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

var F = window.CourseForceHr, S = window.CourseSheet;
var MINUS = '−', DAY = 864e5, SHEET_MAX = 700000, seq = 0;
var cache = null;   // { uid, at, runs, link }: the last account's runs, for the next visit

function esc(s) { return esLabs.escapeHtml(s == null ? '' : String(s)); }
function fmt(v, dp) {
  var r = Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  if (/^-[0.,]+$/.test(r)) r = r.slice(1);
  return r.charAt(0) === '-' ? MINUS + r.slice(1) : r;
}
function sig3(v) { var a = Math.abs(v); return fmt(v, a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : Math.min(6, 2 - Math.floor(Math.log10(a || 1)))); }
function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

function loadRuns(uid) {
  if (cache && cache.uid === uid && Date.now() - cache.at < 10 * 60000) return Promise.resolve(cache);
  var since = Date.now() - 365 * DAY;
  RunData.open({ db: esLabs.db, uid: uid });
  var query = esLabs.db.collection('users').doc(uid).collection('garminActivities').where('ts', '>=', since).get();
  return Promise.all([query, RunData.loadProfile(), RunData.fetchStravaLever()]).then(function (r) {
    if (RunData.profileBlocked()) throw new Error('The runner’s profile didn’t load.');
    var runs = [];
    r[0].forEach(function (d) { runs.push(RunData.docToRun(d.data())); });
    runs.sort(function (a, b) { return a.ts - b.ts; });
    RunData.annotateLever(runs);
    RunData.annotateExcluded(runs);
    runs.forEach(function (x) { if (RunData.runFlag(x)) x._excl = true; });
    var p = RunData.S.profile || {};
    cache = { uid: uid, at: Date.now(), runs: runs, weightLb: Number(p.weightLb) > 0 ? Number(p.weightLb) : null,
      link: { garmin: !!p.garminConnected, coros: !!p.corosConnected } };
    return cache;
  });
}

// A saved sheet back as { tabs, active, graphs }, or null.
function unpack(sv) {
  if (!sv || !Array.isArray(sv.tabs) || sv.tabs.length !== F.TABS.length) return null;
  var tabs = sv.tabs.map(function (t, i) {
    var cells = [];
    try { cells = JSON.parse(typeof t.cells === 'string' ? t.cells : '[]'); } catch (e) { cells = []; }
    return { name: F.TABS[i], cells: Array.isArray(cells) ? cells : [] };
  });
  var graphs = {};
  F.TABS.forEach(function (n, i) { var g = Array.isArray(sv.graphs) ? sv.graphs[i] : null; if (g && typeof g === 'object') graphs[n] = g; });
  return { tabs: tabs, active: sv.active >= 0 && sv.active < F.TABS.length ? sv.active : 0, graphs: graphs };
}

function mount(host, ctx) {
  var id = 'crs-fh-' + (++seq), saved = ctx.saved || {};
  var ex = F.example(ctx.data);
  var whose = ctx.testAccount ? 'the test account’s runs' : 'your runs';
  var st = { source: saved.source === 'mine' || saved.source === 'example' ? saved.source : null, before: typeof saved.before === 'string' ? saved.before : '', shown: !!saved.shown };
  var sheets = { mine: unpack(saved.sheets && saved.sheets.mine), example: unpack(saved.sheets && saved.sheets.example) };
  var mine = null, loadError = null, sh = null, live = false, tooBig = false;

  host.innerHTML =
    '<section class="crs-widget crs-fh" aria-labelledby="' + id + '-t">' +
      '<h2 class="crs-widget-title" id="' + id + '-t">Your stretches</h2>' +
      '<p class="crs-widget-sub">Each row is a steady stretch of running. The sheet works out body weight over contact time and the Kram-Taylor power in every row, and its Results tab does parts 2 and 3. Click any cell to see its formula in the bar above the grid.</p>' +
      '<div class="esl-field crs-fh-src"><span class="esl-label" id="' + id + '-src">Whose stretches</span>' +
        '<div class="esl-seg" role="group" aria-labelledby="' + id + '-src">' +
          '<button type="button" data-src="mine" aria-pressed="false">' + (ctx.testAccount ? 'The test account’s runs' : 'Your runs') + '</button>' +
          (ex ? '<button type="button" data-src="example" aria-pressed="false">' + esc(ex.label) + '</button>' : '') +
        '</div></div>' +
      '<div data-part="about"></div>' +
      '<div data-part="cells"></div>' +
      '<div class="crs-actions crs-fh-acts" data-part="acts"></div>' +
      '<div data-part="sheet"></div>' +
      '<div class="crs-sb-sec"><h3 class="crs-sb-h">Part 2: what every pace together says</h3><div data-part="p2" aria-live="polite"></div></div>' +
      '<div class="crs-sb-sec"><h3 class="crs-sb-h">Part 3: one pace</h3>' +
        '<label class="esl-label" for="' + id + '-before">Before you look: what would each result mean, and what’s the smallest correlation these stretches could show?</label>' +
        '<textarea class="esl-textarea crs-fh-before" id="' + id + '-before" rows="4" maxlength="2000" data-part="before">' + esc(st.before) + '</textarea>' +
        '<p class="esl-small crs-sb-hint" data-part="least"></p>' +
        '<button type="button" class="esl-btn esl-btn--outline" data-act="show" aria-expanded="false" aria-controls="' + id + '-p3">Show what my result means</button>' +
        '<div id="' + id + '-p3" data-part="p3" aria-live="polite" hidden></div>' +
      '</div>' +
      '<div class="crs-actions crs-sb-foot"><span class="esl-small crs-sb-bad" data-part="big" hidden>The sheet is too big to save, so the version saved last is kept. Clear some rows and it’ll save again.</span>' +
        '<span class="esl-small" data-part="status" role="status">' + (ctx.saved ? 'Saved' : 'Not saved yet') + '</span></div>' +
    '</section>';

  function q(sel) { return host.querySelector(sel); }
  function part(name) { return q('[data-part="' + name + '"]'); }
  function alive() { return document.body.contains(host) && !!part('sheet'); }

  // ── what's saved ──
  function pack(s) {
    return { tabs: s.tabs.map(function (t) { return { name: t.name, cells: JSON.stringify(t.cells) }; }), active: s.active,
      graphs: F.TABS.map(function (n) { return s.graphs[n] || null; }) };
  }
  function snapshot() {
    if (sh && st.source) sheets[st.source] = sh.state();
    var out = { source: st.source, before: st.before, shown: st.shown, sheets: {} }, size = 0;
    ['mine', 'example'].forEach(function (k) { if (sheets[k]) { out.sheets[k] = pack(sheets[k]); out.sheets[k].tabs.forEach(function (t) { size += t.cells.length; }); } });
    tooBig = size > SHEET_MAX;
    if (tooBig) delete out.sheets;
    setTimeout(function () { var el = part('big'); if (el) el.hidden = !tooBig; }, 0);
    return out;
  }
  function changed() { ctx.save(snapshot, part('status'), false); }

  // ── the two sheets ──
  function fresh(kind) {
    if (kind === 'example') return ex ? F.build({ rows: ex.rows, weightLb: ex.weightLb, restHr: ex.restHr, speed: F.commonSpeed(ex.rows) }) : null;
    if (!mine || !mine.rows.length) return null;
    return F.build({ rows: mine.rows, weightLb: cache && cache.weightLb, speed: F.commonSpeed(mine.rows) });
  }
  function show(kind) {
    if (sh && st.source) sheets[st.source] = sh.state();
    st.source = kind;
    if (!sheets[kind]) { var f = fresh(kind); sheets[kind] = f ? Object.assign({ active: 0 }, f) : null; }
    Array.prototype.forEach.call(host.querySelectorAll('[data-src]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-src') === kind)); });
    drawAbout();
    drawActs();
    var s = sheets[kind];
    sh = null;
    if (!s) { part('sheet').innerHTML = ''; part('cells').innerHTML = ''; drawResults(); return; }
    part('cells').innerHTML = cellsBox();
    sh = CourseSheetView.mount(part('sheet'), {
      id: id + '-sh-' + kind, label: kind === 'mine' ? 'The sheet of ' + whose : 'The made-up runner’s sheet',
      tabs: s.tabs, active: s.active || 0, graphs: s.graphs || {}, start: { r: 1, c: F.COL.x },
      widths: resultWidths(), noGraph: [F.TABS[2]],
      onChange: function () { if (live) changed(); },
      onCompute: function () { if (live) drawResults(); }
    });
    drawResults();
  }

  // Results' labels sit below row 1, where the sheet doesn't look for a width.
  function resultWidths() { var w = {}; w[F.TABS[2]] = { 0: 184 }; return w; }

  // ── what the sheet holds, beside it ──
  function cellsBox() {
    var rows = [
      ['Stretches, A to G', 'The stretches: date, pace, speed, contact time and heart rate, and, where there are some, the minute into the run each stretch started and the temperature.'],
      ['Stretches, H2', '=IF(D2>0,Results!$B$3*9.81/(D2/1000),"")', 'Body weight in newtons over contact time in seconds: part 1’s X. Results B3 is your body mass. Empty when a row has no contact time.'],
      ['Stretches, I2', '=IF(H2="","",0.262*H2)', 'The Kram-Taylor power above the zero-speed intercept, with Roberts et al.’s 0.262 J/N.'],
      ['Stretches, J2', '=IF(AND(C2>0,D2>0,E2>0,ABS(C2/Results!$B$4-1)<=0.02),"yes","")', '“yes” when the stretch is within 2% of the chosen pace, Results B4.'],
      ['One pace, A to C', 'The same stretches at the chosen pace only. The rows of other paces are left blank.'],
      ['Results, B2 to B6', 'Yours to change: body weight in pounds, the chosen pace as a speed, your resting heart rate, and the minute that splits early stretches from later ones. B3 turns pounds into kilograms.'],
      ['Results, B9 to B16', 'Part 2: how many stretches, the three correlations (CORREL; X is body weight over contact time, column H), the slope you see, the slope heart rate would have if, above resting, it rose in proportion, and heart rate at the chosen pace in early and later stretches (AVERAGEIFS).'],
      ['Results, B19 to B25', 'Part 3: how many stretches at the chosen pace, their correlation, its 95% interval (FISHER and FISHERINV), the smallest correlation they can show (2/√n), how much heart rate varies, and the slope.']
    ];
    return '<div class="crs-sb-steps"><p class="crs-sb-steps-h">What’s in the sheet’s three tabs:</p>' +
      '<table class="esl-table crs-sb-table crs-sb-ftable"><tbody>' + rows.map(function (r) {
        return '<tr><th scope="row">' + esc(r[0]) + '</th><td>' + (r.length > 2 ? '<span class="esl-code">' + esc(r[1]) + '</span><br>' + esc(r[2]) : esc(r[1])) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="esl-small crs-sb-hint">On Stretches, every row of H to J has the same formulas with its own row’s numbers. To add a stretch, type it in the first empty row, then select the row above it from H to J and press <strong>Fill down</strong> under the sheet. On a phone, tap H and press Fill down, then do the same for I and J. One pace needs its three columns filled down to the same row.</p></div>';
  }

  // ── where the stretches come from ──
  function drawAbout() {
    var el = part('about');
    if (st.source === 'example') {
      el.innerHTML = '<p class="esl-small crs-sb-hint">The made-up runner is just that: ' + (ex ? plural(ex.rows.length, 'stretch', 'stretches') : 'stretches') + ' we made up so you can see what each part shows. Each one has the minute into the run it started and the temperature, so part 2’s drift check works.</p>';
      return;
    }
    if (loadError) { el.innerHTML = '<div class="esl-callout esl-callout--bad" role="alert"><p class="esl-callout-title">Couldn’t read ' + esc(whose) + '.</p>' + esc(loadError.message || '') + (sheets.mine ? ' The sheet below is the one saved last.' : '') + '</div>'; return; }
    if (!mine) { el.innerHTML = '<div class="esl-loading" role="status"><span class="esl-spin" aria-hidden="true"></span>Reading ' + esc(whose) + '…</div>'; return; }
    var left = mine.left, why = [];
    if (left.noHr) why.push(plural(left.noHr, 'run', 'runs') + ' with no heart rate');
    if (left.noContact) why.push(plural(left.noContact, 'run', 'runs') + ' with no contact time');
    if (left.short) why.push(plural(left.short, 'run', 'runs') + ' under 10 minutes');
    if (left.lever) why.push(plural(left.lever, 'Lever run', 'Lever runs') + ', since the support changes body weight');
    if (left.hilly) why.push(plural(left.hilly, 'hilly run', 'hilly runs'));
    if (left.excluded) why.push(plural(left.excluded, 'run', 'runs') + ' left out in Training Analysis');
    var names = CourseMetricTable.garminNames(mine.runs);
    var credit = names.length ? '<p class="esl-small crs-sb-credit">Insights derived in part from Garmin device-sourced data · ' + esc(names.join(', ')) + '</p>' : '';
    if (!mine.rows.length) {
      var need = 'Nothing from ' + whose + ' can go in yet. A row needs a steady run of 10 minutes or more from the last year, with a contact time and a heart rate, on a treadmill or flat ground' + (why.length ? ' (left out: ' + why.join(', ') + ')' : '') + '.';
      var offer = !ctx.testAccount && cache && !cache.link.garmin && !cache.link.coros;
      el.innerHTML = (offer ? CourseGarminLink.card('Fill this in from your own runs', need + ' Link Garmin Connect and every run you record from now on comes here by itself.')
        : '<div class="esl-callout" role="note"><p class="esl-callout-title">No runs to use yet</p>' + esc(need) + '</div>') +
        (ex ? '<p class="esl-small crs-sb-hint">The made-up runner’s sheet is there to work with meanwhile.</p>' : '');
      return;
    }
    el.innerHTML = credit + '<p class="esl-small crs-sb-hint"><strong>' + plural(mine.rows.length, 'run', 'runs') + ' from ' + esc(whose) + ', one row each.</strong> Each is a steady run of 10 minutes or more from the last year, with a contact time and a heart rate, on a treadmill or flat ground' +
      (why.length ? '. Left out: ' + esc(why.join(', ')) : '') + '. A row is the whole run’s average, not a steady stretch inside it, so its first minutes are in it too, and it has no minute into the run or temperature. You can type those in, or add stretches from your watch’s laps.' +
      (cache && cache.weightLb ? ' Your body weight comes from your profile.' : ' Type your body weight in Results B2.') + '</p>';
  }
  function drawActs() {
    var el = part('acts'), s = sheets[st.source];
    if (!s) { el.innerHTML = ''; return; }
    el.innerHTML = '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="pace">Use the pace most stretches share</button>' +
      (st.source === 'mine' && mine && mine.rows.length ? '<button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-act="refill">Start again from ' + esc(whose) + '</button>' : '') +
      (st.source === 'example' ? '<button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-act="refill">Put the made-up runner’s sheet back</button>' : '') +
      '<span class="esl-small" data-part="actnote" role="status"></span>';
  }

  // ── the result in words ──
  function vals() { var r = sh && sh.result(); return F.read(r && r.values ? r.values : []); }
  function r2(v) { return fmt(v, 2); }
  function drawResults() {
    var p2 = part('p2'), p3 = part('p3'), least = part('least');
    if (!sh) { p2.innerHTML = '<p class="esl-small crs-sb-hint">Pick whose stretches to use, above.</p>'; p3.innerHTML = ''; least.textContent = ''; return; }
    var v = vals(), a = v, lines = [];
    // Part 3's numbers, by the names this function used before the Results tab.
    var o = { n: v.oneN, least: v.least, sd: v.sd, speed: v.speed, r: v.r, lo: v.lo, hi: v.hi };
    if (a.rHX !== null && a.rHv !== null && a.rXv !== null) {
      lines.push('Across all ' + plural(a.n, 'stretch', 'stretches') + ', heart rate goes with body weight over contact time at r = ' + r2(a.rHX) + '.');
      lines.push('<strong>Reason 1, speed.</strong> Speed goes with heart rate at r = ' + r2(a.rHv) + ' and with body weight over contact time at ' + r2(a.rXv) + '.' +
        (a.rHv >= a.rHX ? ' Speed on its own lines up with heart rate at least as well, so the tight line is mostly showing that running faster is harder.' : ''));
    } else lines.push('Part 2 needs at least two stretches with a speed, a contact time and a heart rate, at more than one pace.');
    if (a.early !== null && a.late !== null) {
      var d = a.late - a.early;
      lines.push('<strong>Reason 2, drift.</strong> At the chosen pace, heart rate averaged ' + fmt(a.early, 1) + ' bpm in stretches that started before minute ' + fmt(a.split, 0) + ' and ' + fmt(a.late, 1) + ' bpm in the later ones, ' + fmt(Math.abs(d), 1) + ' bpm ' + (d >= 0 ? 'higher' : 'lower') + ' later on.');
    } else lines.push('<strong>Reason 2, drift.</strong> This needs stretches at the chosen pace both before and after minute ' + (a.split === null ? '30' : fmt(a.split, 0)) + ', from Stretches column F.' + (st.source === 'mine' ? ' Whole-run averages don’t have a minute into the run, so type in a few stretches from your laps, or look at the made-up runner.' : ''));
    if (o.sd !== null) lines.push('<strong>Reason 3, heart rate isn’t metabolic rate.</strong> At the chosen pace, heart rate varies from stretch to stretch with an SD of ' + fmt(o.sd, 1) + ' bpm, with nothing about the pace changed.');
    if (a.slope !== null) lines.push('<strong>The slope.</strong> Heart rate rises ' + sig3(a.slope) + ' bpm per N/s of body weight over contact time.' +
      (a.propSlope !== null ? ' If, above a resting ' + fmt(a.rest, 0) + ' bpm, it rose in proportion, the slope would be about ' + sig3(a.propSlope) + '. It’s only a rough comparison: the equation’s baseline is the zero-speed intercept, not rest. And a close match wouldn’t make the theory right, for the three reasons above.' : ' Type your resting heart rate in Results B5 to compare it with a rise in proportion.'));
    p2.innerHTML = '<ul class="crs-sb-ul crs-fh-ul">' + lines.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>';

    least.textContent = o.n >= 4 ? 'There are ' + o.n + ' stretches at the chosen pace.' :
      'Part 3 needs at least four stretches at the chosen pace (Results B4)' + (o.n ? '; there ' + (o.n === 1 ? 'is 1' : 'are ' + o.n) + ' now.' : '.');
    var pace = o.speed ? fmt(o.speed, 2) + ' m/s (' + F.paceText(o.speed) + ' a mile)' : 'the chosen pace';
    var k = F.verdict(v), html;
    if (!k) html = '<p class="crs-fh-res">There’s no result yet: it needs at least four stretches at the chosen pace, with a contact time and a heart rate that both vary. Try the pace most stretches share.</p>';
    else {
      html = '<p class="crs-fh-res">At ' + esc(pace) + ', heart rate and contact time go together at r = ' + r2(o.r) + ' over ' + o.n + ' stretches, with a 95% interval from ' + r2(o.lo) + ' to ' + r2(o.hi) + '.</p>';
      html += '<p class="crs-fh-res">' + (k === 'none'
        ? 'The interval includes zero, so these stretches can’t tell a relation from none. Anything weaker than about ' + r2(o.least) + ' wouldn’t show with ' + o.n + ' of them. That matches what lesson 9 found between runners, and lesson 6’s point that cost can change a lot at one speed while contact time stays the same, but it doesn’t show there’s no relation.'
        : k === 'negative'
          ? 'The interval is all below zero: on the days your feet came off the ground sooner at this pace, your heart worked harder. That’s what the theory predicts at a fixed speed. Before you trust it, check that nothing else moved with contact time, such as shoes, the surface or the weather.'
          : 'The interval is all above zero: a longer contact went with a higher heart rate, the opposite of what the theory predicts. That points to fatigue or drift (lesson 6). If your contact time also lengthens as you tire, the two rise together. Check whether the longer contacts came late in runs.') + '</p>';
      html += '<p class="esl-small crs-sb-hint">Compare this with what you wrote above before you looked.</p>';
    }
    p3.innerHTML = html;
  }
  function showP3(on) {
    st.shown = on;
    var b = q('[data-act="show"]');
    b.setAttribute('aria-expanded', on ? 'true' : 'false');
    b.textContent = on ? 'Hide what my result means' : 'Show what my result means';
    part('p3').hidden = !on;
  }

  host.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b || !host.contains(b)) return;
    if (b.hasAttribute('data-garmin-connect')) { CourseGarminLink.connect(b, ctx.flush); return; }
    if (b.hasAttribute('data-src')) { show(b.getAttribute('data-src')); changed(); b.focus(); return; }
    var act = b.getAttribute('data-act');
    if (act === 'show') { showP3(!st.shown); changed(); }
    else if (act === 'pace' && sh) {
      var r = sh.result(), rows = [];
      (r && r.values && r.values[0] || []).forEach(function (line, i) { if (i && line && typeof line[2] === 'number' && line[2] > 0) rows.push([null, null, line[2]]); });
      var sp = F.commonSpeed(rows), note = part('actnote');
      if (sp === null) { note.textContent = 'There are no speeds in column C yet.'; return; }
      var n = sh.putCells(2, [{ r: 3, c: 1, raw: String(sp) }]);
      note.textContent = n ? 'Results B4 is now ' + fmt(sp, 2) + ' m/s (' + F.paceText(sp) + ' a mile). Undo takes it back.' : 'Results B4 already has that pace: ' + fmt(sp, 2) + ' m/s.';
    } else if (act === 'refill') {
      var again = fresh(st.source);
      if (!again) return;
      if (!window.confirm(st.source === 'mine' ? 'Start again from ' + whose + '? Anything you’ve changed in this sheet goes.' : 'Put the made-up runner’s sheet back? Anything you’ve changed in it goes.')) return;
      sheets[st.source] = Object.assign({ active: 0 }, again);
      var keep = st.source;
      st.source = null;
      show(keep);
      changed();
    }
  });
  part('before').addEventListener('input', function (e) { st.before = e.target.value; changed(); });

  CourseGarminLink.showResult();
  showP3(st.shown);
  // Which sheet to open: the one saved last; else the runner's own when their
  // runs give at least five stretches, else the made-up runner's.
  function start() {
    var kind = st.source || (mine && mine.rows.length >= 5 ? 'mine' : ex ? 'example' : 'mine');
    show(kind);
    live = true;
  }
  if (st.source === 'example') start();
  else drawAbout();
  loadRuns(ctx.uid).then(function (c) {
    if (!alive()) return;
    mine = F.fromRuns(c.runs);
    if (!live) start();
    else if (st.source === 'mine') { drawAbout(); drawActs(); }
  }).catch(function (e) {
    console.error('force-hr runs', e);
    if (!alive()) return;
    loadError = e;
    mine = { rows: [], runs: [], left: {} };
    if (!live) start(); else if (st.source === 'mine') drawAbout();
  });
}

window.CourseForceHrView = { mount: mount };
})();
