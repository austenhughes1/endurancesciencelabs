// ════════════════════════════════════════════════════════════════
// courses/stretch-sheet.js
//
// The frame of a build that works on steady stretches of running
// (docs/courses.md, "Stretch sheets"): whose stretches (the learner's synced
// runs, one row a run, or the made-up runner from the lesson's widgetData),
// a box that says what each cell holds, the sheet, the result in words, and a
// question to answer before the last result is shown. Saved with the
// learner's progress (courseState.builds[...]) as
// { source, before, shown, sheets: { mine, example } }.
//
// A lesson's own part is a spec: courses/force-hr.js (Module 4 lesson 11) and
// courses/stiffness.js (Module 3 lesson 11). Runs are only read:
// users/{uid}/garminActivities with Training Analysis's Lever and exclusion
// marks (shared/run-dynamics-data.js). For the admin, the test account's runs
// (app.js).
//
//   CourseStretchSheet.mount(host, ctx, spec)
//   ctx: { uid, testAccount, data, saved, save(make, statusEl, now), flush() } from app.js.
//   spec: {
//     key, lib (TABS, example(data), fromRuns(runs), read(values)),
//     title, sub, need (what a run needs, "a contact time and a heart rate"),
//     exampleAbout(ex), mineAbout(cache, whose), left(left) -> [reasons],
//     fresh(kind, ex, mine, cache) -> sheet, start: { r, c }, widths, noGraph,
//     cells() -> html, act: { label, run(sh) -> note },
//     partA: title, partB: { title, before, show, hide },
//     results(v, info) -> { a: html, least: text, b: html }
//   }
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

var MINUS = '−', DAY = 864e5, SHEET_MAX = 700000, seq = 0;
var cache = null;   // { uid, at, runs, weightLb, link }: the last account's runs, for the next visit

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
function unpack(sv, TABS) {
  if (!sv || !Array.isArray(sv.tabs) || sv.tabs.length !== TABS.length) return null;
  var tabs = sv.tabs.map(function (t, i) {
    var cells = [];
    try { cells = JSON.parse(typeof t.cells === 'string' ? t.cells : '[]'); } catch (e) { cells = []; }
    return { name: TABS[i], cells: Array.isArray(cells) ? cells : [] };
  });
  var graphs = {};
  TABS.forEach(function (n, i) { var g = Array.isArray(sv.graphs) ? sv.graphs[i] : null; if (g && typeof g === 'object') graphs[n] = g; });
  return { tabs: tabs, active: sv.active >= 0 && sv.active < TABS.length ? sv.active : 0, graphs: graphs };
}

function mount(host, ctx, spec) {
  var L = spec.lib, TABS = L.TABS;
  var id = 'crs-' + spec.key + '-' + (++seq), saved = ctx.saved || {};
  var ex = L.example(ctx.data);
  var whose = ctx.testAccount ? 'the test account’s runs' : 'your runs';
  var st = { source: saved.source === 'mine' || saved.source === 'example' ? saved.source : null, before: typeof saved.before === 'string' ? saved.before : '', shown: !!saved.shown };
  var sheets = { mine: unpack(saved.sheets && saved.sheets.mine, TABS), example: unpack(saved.sheets && saved.sheets.example, TABS) };
  // A sheet saved before a formula fix gets the fixed formulas it still holds unchanged.
  if (L.upgrade) ['mine', 'example'].forEach(function (k) { if (sheets[k]) L.upgrade(sheets[k].tabs); });
  var mine = null, loadError = null, sh = null, live = false, tooBig = false;

  host.innerHTML =
    '<section class="crs-widget crs-fh" aria-labelledby="' + id + '-t">' +
      '<h2 class="crs-widget-title" id="' + id + '-t">' + esc(spec.title) + '</h2>' +
      '<p class="crs-widget-sub">' + spec.sub + '</p>' +
      '<div class="esl-field crs-fh-src"><span class="esl-label" id="' + id + '-src">Whose stretches</span>' +
        '<div class="esl-seg" role="group" aria-labelledby="' + id + '-src">' +
          '<button type="button" data-src="mine" aria-pressed="false">' + (ctx.testAccount ? 'The test account’s runs' : 'Your runs') + '</button>' +
          (ex ? '<button type="button" data-src="example" aria-pressed="false">' + esc(ex.label) + '</button>' : '') +
        '</div></div>' +
      '<div data-part="about"></div>' +
      '<div data-part="cells"></div>' +
      '<div class="crs-actions crs-fh-acts" data-part="acts"></div>' +
      '<div data-part="sheet"></div>' +
      '<div class="crs-sb-sec"><h3 class="crs-sb-h">' + esc(spec.partA) + '</h3><div data-part="pa" aria-live="polite"></div></div>' +
      '<div class="crs-sb-sec"><h3 class="crs-sb-h">' + esc(spec.partB.title) + '</h3>' +
        '<label class="esl-label" for="' + id + '-before">' + esc(spec.partB.before) + '</label>' +
        '<textarea class="esl-textarea crs-fh-before" id="' + id + '-before" rows="4" maxlength="2000" data-part="before">' + esc(st.before) + '</textarea>' +
        '<p class="esl-small crs-sb-hint" data-part="least"></p>' +
        '<button type="button" class="esl-btn esl-btn--outline" data-act="show" aria-expanded="false" aria-controls="' + id + '-pb">' + esc(spec.partB.show) + '</button>' +
        '<div id="' + id + '-pb" data-part="pb" aria-live="polite" hidden></div>' +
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
      graphs: TABS.map(function (n) { return s.graphs[n] || null; }) };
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
    if (kind === 'example') return ex ? spec.fresh('example', ex, null, cache) : null;
    if (!mine || !mine.rows.length) return null;
    return spec.fresh('mine', ex, mine, cache);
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
    part('cells').innerHTML = spec.cells();
    sh = CourseSheetView.mount(part('sheet'), {
      id: id + '-sh-' + kind, label: kind === 'mine' ? 'The sheet of ' + whose : 'The made-up runner’s sheet',
      tabs: s.tabs, active: s.active || 0, graphs: s.graphs || {}, start: spec.start,
      widths: spec.widths, noGraph: spec.noGraph,
      onChange: function () { if (live) changed(); },
      onCompute: function () { if (live) drawResults(); }
    });
    drawResults();
  }

  // ── where the stretches come from ──
  function drawAbout() {
    var el = part('about');
    if (st.source === 'example') { el.innerHTML = '<p class="esl-small crs-sb-hint">' + spec.exampleAbout(ex) + '</p>'; return; }
    if (loadError) { el.innerHTML = '<div class="esl-callout esl-callout--bad" role="alert"><p class="esl-callout-title">Couldn’t read ' + esc(whose) + '.</p>' + esc(loadError.message || '') + (sheets.mine ? ' The sheet below is the one saved last.' : '') + '</div>'; return; }
    if (!mine) { el.innerHTML = '<div class="esl-loading" role="status"><span class="esl-spin" aria-hidden="true"></span>Reading ' + esc(whose) + '…</div>'; return; }
    var left = mine.left || {}, why = spec.left(left);
    if (left.short) why.push(plural(left.short, 'run', 'runs') + ' under 10 minutes');
    if (left.lever) why.push(plural(left.lever, 'Lever run', 'Lever runs') + ', since the support changes body weight');
    if (left.hilly) why.push(plural(left.hilly, 'hilly run', 'hilly runs'));
    if (left.excluded) why.push(plural(left.excluded, 'run', 'runs') + ' left out in Training Analysis');
    var names = CourseMetricTable.garminNames(mine.runs);
    var credit = names.length ? '<p class="esl-small crs-sb-credit">Insights derived in part from Garmin device-sourced data · ' + esc(names.join(', ')) + '</p>' : '';
    var rule = 'a steady run of 10 minutes or more from the last year, with ' + spec.need + ', on a treadmill or flat ground';
    if (!mine.rows.length) {
      var need = 'Nothing from ' + whose + ' can go in yet. A row needs ' + rule + (why.length ? ' (left out: ' + why.join(', ') + ')' : '') + '.';
      var offer = !ctx.testAccount && cache && !cache.link.garmin && !cache.link.coros;
      el.innerHTML = (offer ? CourseGarminLink.card('Fill this in from your own runs', need + ' Link Garmin Connect and every run you record from now on comes here by itself.')
        : '<div class="esl-callout" role="note"><p class="esl-callout-title">No runs to use yet</p>' + esc(need) + '</div>') +
        (ex ? '<p class="esl-small crs-sb-hint">The made-up runner’s sheet is there to work with meanwhile.</p>' : '');
      return;
    }
    el.innerHTML = credit + '<p class="esl-small crs-sb-hint"><strong>' + plural(mine.rows.length, 'run', 'runs') + ' from ' + esc(whose) + ', one row each.</strong> Each is ' + rule +
      (why.length ? '. Left out: ' + esc(why.join(', ')) : '') + '. ' + spec.mineAbout(cache, whose) + '</p>';
  }
  function drawActs() {
    var el = part('acts'), s = sheets[st.source];
    if (!s) { el.innerHTML = ''; return; }
    el.innerHTML = '<button type="button" class="esl-btn esl-btn--outline esl-btn--sm" data-act="common">' + esc(spec.act.label) + '</button>' +
      (st.source === 'mine' && mine && mine.rows.length ? '<button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-act="refill">Start again from ' + esc(whose) + '</button>' : '') +
      (st.source === 'example' ? '<button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-act="refill">Put the made-up runner’s sheet back</button>' : '') +
      '<span class="esl-small" data-part="actnote" role="status"></span>';
  }

  // ── the result in words ──
  function drawResults() {
    var pa = part('pa'), pb = part('pb'), least = part('least');
    if (!sh) { pa.innerHTML = '<p class="esl-small crs-sb-hint">Pick whose stretches to use, above.</p>'; pb.innerHTML = ''; least.textContent = ''; return; }
    var r = sh.result(), out = spec.results(L.read(r && r.values ? r.values : []), { source: st.source });
    pa.innerHTML = out.a;
    least.textContent = out.least;
    pb.innerHTML = out.b;
  }
  function showB(on) {
    st.shown = on;
    var b = q('[data-act="show"]');
    b.setAttribute('aria-expanded', on ? 'true' : 'false');
    b.textContent = on ? spec.partB.hide : spec.partB.show;
    part('pb').hidden = !on;
  }

  host.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b || !host.contains(b)) return;
    if (b.hasAttribute('data-garmin-connect')) { CourseGarminLink.connect(b, ctx.flush); return; }
    if (b.hasAttribute('data-src')) { show(b.getAttribute('data-src')); changed(); b.focus(); return; }
    var act = b.getAttribute('data-act');
    if (act === 'show') { showB(!st.shown); changed(); }
    else if (act === 'common' && sh) part('actnote').textContent = spec.act.run(sh);
    else if (act === 'refill') {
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
  showB(st.shown);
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
    mine = L.fromRuns(c.runs);
    if (!live) start();
    else if (st.source === 'mine') { drawAbout(); drawActs(); }
  }).catch(function (e) {
    console.error(spec.key + ' runs', e);
    if (!alive()) return;
    loadError = e;
    mine = { rows: [], runs: [], left: {} };
    if (!live) start(); else if (st.source === 'mine') drawAbout();
  });
}

// The box above a sheet: rows of [where, text] or [where, formula, text].
function cellsTable(head, rows, foot) {
  return '<div class="crs-sb-steps"><p class="crs-sb-steps-h">' + esc(head) + '</p>' +
    '<table class="esl-table crs-sb-table crs-sb-ftable"><tbody>' + rows.map(function (r) {
      return '<tr><th scope="row">' + esc(r[0]) + '</th><td>' + (r.length > 2 ? '<span class="esl-code">' + esc(r[1]) + '</span><br>' + esc(r[2]) : esc(r[1])) + '</td></tr>';
    }).join('') + '</tbody></table>' +
    '<p class="esl-small crs-sb-hint">' + foot + '</p></div>';
}
function list(lines) { return '<ul class="crs-sb-ul crs-fh-ul">' + lines.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'; }

window.CourseStretchSheet = { mount: mount, esc: esc, fmt: fmt, sig3: sig3, plural: plural, cellsTable: cellsTable, list: list };
})();
