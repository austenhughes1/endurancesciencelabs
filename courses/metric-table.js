// ════════════════════════════════════════════════════════════════
// courses/metric-table.js
//
// The "metric-table" widget (docs/courses.md, "Metric table"): the lesson's
// table of a wearable's running metrics, with its day-to-day and smallest-
// change columns worked out from the runner's own synced runs. It suggests a
// span of time with enough repeat runs; the runner can change the surface,
// pace, dates and runs, writes the other three columns, and the whole table is
// saved with their course progress.
//
// Runs are read, never written: users/{uid}/garminActivities (Garmin, COROS,
// Strava and imported runs) with Training Analysis's own Lever and exclusion
// marks (shared/run-dynamics-data.js), and pod values from the listPodRuns
// callable. The arithmetic is courses/lib/metric-table.js.
//
// A runner whose Garmin Connect is not linked is offered the link here
// (courses/garmin-link.js); the admin, shown the test account's runs, is not.
//
// ctx: { uid, testAccount, saved, save(data, statusEl, now), flush() } from app.js.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

var M = window.CourseMetricTable, DAY = 864e5, MONTHS_BACK = 365;
var SURFACES = { treadmill: 'Treadmill', outdoor: 'Outdoor', lever: 'Lever' };
var BANDS = [5, 10, 15, 20, 30];
var cache = null;          // { uid, at, runs, link, pods }: the last account's runs, for the next visit to the page
var seq = 0;

function esc(s) { return esLabs.escapeHtml(s == null ? '' : String(s)); }
function fmt(v, dp) { return v === null || v === undefined ? '' : Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }); }
function days(n) { return n + (n === 1 ? ' day' : ' days'); }
function dayText(k) { return RunData.fmtDay(new Date(k + 'T12:00:00').getTime()); }

// The last year's runs with their Lever and exclusion marks, then (on their own,
// since the callable can take seconds) the pod values: onPods() when they are in.
function loadRuns(uid, onPods) {
  if (cache && cache.uid === uid && Date.now() - cache.at < 10 * 60000) return Promise.resolve(cache);
  var since = Date.now() - MONTHS_BACK * DAY;
  RunData.open({ db: esLabs.db, uid: uid });
  var query = esLabs.db.collection('users').doc(uid).collection('garminActivities').where('ts', '>=', since).get();
  return Promise.all([query, RunData.loadProfile(), RunData.fetchStravaLever()]).then(function (r) {
    if (RunData.profileBlocked()) throw new Error('The runner’s profile did not load.');
    var runs = [];
    r[0].forEach(function (d) { runs.push(RunData.docToRun(d.data())); });
    runs.sort(function (a, b) { return a.ts - b.ts; });
    RunData.annotateLever(runs);
    RunData.annotateExcluded(runs);
    runs.forEach(function (x) { if (RunData.runFlag(x)) x._excl = true; });
    var p = RunData.S.profile;
    var link = { garmin: !!p.garminConnected, paused: !!p.garminPaused, coros: !!p.corosConnected };
    var c = cache = { uid: uid, at: Date.now(), runs: runs, link: link, pods: 'loading' };
    esLabs.firebase.functions().httpsCallable('listPodRuns', { timeout: 60000 })({ uid: uid, from: since, to: Date.now() + DAY }).then(function (p) {
      M.joinPods(runs, (p.data && p.data.rows) || []);
      c.pods = 'ready';
    }).catch(function (e) { console.warn('pod runs', e); c.pods = 'failed'; c.at = 0; }).then(onPods);
    return c;
  });
}

function mount(host, ctx) {
  var id = 'crs-mt-' + (++seq), saved = ctx.saved || null;
  var pool = [], data = null, sel = null, off = {}, count = 10, loadError = null, runsOpen = false;
  var cells = JSON.parse(JSON.stringify((saved && saved.cells) || {}));
  var whose = ctx.testAccount ? 'the test account’s' : 'your';

  host.innerHTML =
    '<section class="crs-widget crs-mt" aria-labelledby="' + id + '-t">' +
      '<h2 class="crs-widget-title" id="' + id + '-t">Your metric table</h2>' +
      '<p class="crs-widget-sub">The last two columns come from ' + whose + ' synced runs: repeat runs on separate days, at one pace, on one kind of surface. The other columns are yours to fill in from the papers.</p>' +
      '<p class="esl-small crs-mt-credit" data-mt="credit" hidden></p>' +
      '<div data-mt="controls"></div><div data-mt="table"></div><div data-mt="runs"></div><div data-mt="garmin"></div>' +
      '<div class="crs-actions"><button type="button" class="esl-btn" data-mt="save">Save table</button>' +
        '<span class="esl-small" data-mt="status" role="status">' + (saved ? 'Saved' : 'Not saved yet') + '</span></div>' +
    '</section>';
  function part(name) { return host.querySelector('[data-mt="' + name + '"]'); }
  function alive() { return document.body.contains(host) && !!part('table'); }

  function listed() { return sel ? M.matching(pool, sel) : []; }
  function chosen() { return listed().filter(function (r) { return !off[r.id]; }); }
  // Without the runs (they did not load), the table as it was saved.
  function rowsNow() { return loadError && saved && saved.rows ? saved.rows : M.rows(chosen()); }

  function suggestNow() {
    off = {};
    sel = null;
    // Ten seconds either way first; wider only when that finds no five days.
    BANDS.filter(function (b) { return b >= 10; }).some(function (b) { return (sel = M.suggest(pool, count, b, Date.now())); });
  }

  // ── controls ──
  function seg(name, items, on) {
    return '<div class="esl-seg" role="group" aria-labelledby="' + id + '-' + name + '">' + items.map(function (x) {
      return '<button type="button" data-' + name + '="' + x[0] + '" aria-pressed="' + (x[0] === on) + '">' + esc(x[1]) + '</button>';
    }).join('') + '</div>';
  }
  function field(name, label, control) {
    return '<div class="esl-field"><span class="esl-label" id="' + id + '-' + name + '">' + label + '</span>' + control + '</div>';
  }
  // ── Garmin Connect ──
  var IMPORT = '<a class="esl-link" href="/training-analysis/">Training Analysis</a>';
  // Not for the admin, whose press would link the admin's own account, nor for
  // a runner whose COROS watch already sends its runs.
  function offerGarmin() { return !!data && !ctx.testAccount && !data.link.garmin && !data.link.coros; }
  // In place of the controls, when no five repeat runs are there.
  function noTable() {
    var need = 'The last two columns need runs on at least ' + M.MIN_DAYS + ' separate days, each 10 minutes or longer, within 30 seconds a mile of one pace, on one kind of surface.';
    if (offerGarmin()) {
      return CourseGarminLink.card('Fill this in from your own runs', need + ' Link Garmin Connect and every run you record from now on comes here by itself. To use runs you already have from a Garmin or COROS watch, import your watch’s files in ' + IMPORT + '.');
    }
    var l = data.link, name = l.garmin ? 'Garmin Connect' : 'COROS';
    var now = ctx.testAccount && !l.garmin ? ' The test account is not linked to Garmin Connect. Link it from that account’s coaching page.'
      : l.garmin && l.paused ? ' <strong>Sharing is turned off in Garmin Connect</strong>, so new runs are paused until you turn it on there.'
        : ' ' + name + ' is linked, so your new runs come here after your watch syncs.';
    return '<div class="esl-callout" role="note"><p class="esl-callout-title">Not enough repeat runs yet</p>' + need + now + ' To use older runs, import your watch’s files in ' + IMPORT + '.</div>';
  }
  // Under the table, when imported or Strava runs already fill it.
  function drawGarmin() {
    part('garmin').innerHTML = sel && offerGarmin()
      ? CourseGarminLink.card('Keep this table up to date', 'Link Garmin Connect and every run you record from now on is here to use, with the form metrics your watch records.') : '';
  }
  function drawCredit() {
    var names = loadError ? (saved && saved.rows && saved.garmin) || [] : M.garminNames(listed()), el = part('credit');
    el.hidden = !names.length;
    el.textContent = names.length ? 'Insights derived in part from Garmin device-sourced data · ' + names.join(', ') : '';
  }

  function drawControls() {
    var el = part('controls');
    if (loadError) {
      el.innerHTML = '<div class="esl-callout esl-callout--bad" role="alert"><p class="esl-callout-title">Could not load the runs.</p>' + esc(loadError.message || '') +
        (saved && saved.rows ? ' The table below is the one you saved.' : '') + '</div>';
      return;
    }
    if (!sel) {
      el.innerHTML = noTable();
      return;
    }
    var have = Object.keys(SURFACES).filter(function (s) { return s === sel.surface || pool.some(function (r) { return M.surfaceOf(r) === s; }); });
    el.innerHTML = '<div class="crs-mt-controls">' +
      field('count', 'Days to use', seg('count', M.COUNTS.map(function (n) { return [n, n]; }), count)) +
      field('surface', 'Surface', seg('surface', have.map(function (s) { return [s, SURFACES[s]]; }), sel.surface)) +
      field('pace', 'Pace <span class="esl-unit">per mile</span>', '<div class="crs-mt-pace"><input class="esl-input" data-in="pace" aria-labelledby="' + id + '-pace" autocomplete="off" value="' + RunData.fmtPace(sel.paceSec) + '">' +
        '<select class="esl-select" data-in="band" aria-label="How far from that pace">' + BANDS.map(function (b) { return '<option value="' + b + '"' + (b === sel.band ? ' selected' : '') + '>± ' + b + ' s</option>'; }).join('') + '</select></div>') +
      field('dates', 'Dates', '<div class="crs-mt-dates"><input class="esl-input" type="date" data-in="from" aria-label="From" value="' + sel.from + '"><span aria-hidden="true">–</span><input class="esl-input" type="date" data-in="to" aria-label="To" value="' + sel.to + '"></div>') +
      '</div><p class="crs-mt-found" data-mt="found" role="status"></p>';
  }
  function drawFound() {
    var el = part('found');
    if (!el) return;
    var n = chosen().length, txt = sel.from && sel.to ? dayText(sel.from) + ' to ' + dayText(sel.to) : 'These dates';
    el.innerHTML = '<strong>' + esc(txt) + ': ' + days(n) + ' in use.</strong> ' +
      (n < M.MIN_DAYS ? 'The table needs at least ' + M.MIN_DAYS + '. Widen the dates or the pace.'
        : n < 10 ? 'Five is the least that works; ten gives a steadier number.' : '') +
      ' <button type="button" class="esl-btn esl-btn--ghost esl-btn--sm" data-mt-suggest>Suggest a span</button>';
  }

  // ── the table ──
  function cell(mid, k, prefill) { var c = cells[mid] || {}; return c[k] !== undefined ? c[k] : prefill || ''; }
  function drawTable() {
    var use = loadError ? [] : chosen(), rows = rowsNow(), mix = M.mixed(use);
    var devices = loadError && saved ? saved.devices || [] : mix.devices;
    var list = rows.slice();
    if (!rows.some(function (r) { return r.pod; })) {
      list.push({ id: 'pod', label: 'Pod metrics', pod: true, none: data && data.pods === 'loading' ? 'Looking for pod runs…' : data && data.pods === 'failed' ? 'Pod runs could not be read' : 'No pod data in these runs' });
    }
    var body = list.map(function (r) {
      var name = esc(r.label), kind = cell(r.id, 'kind');
      var noise, change;
      if (r.none) { noise = change = '<span class="esl-small">' + esc(r.none) + '</span>'; }
      else if (r.sd === null) {
        noise = change = '<span class="esl-small">' + (r.n ? r.n + ' of the ' + M.MIN_DAYS + ' days it needs' : 'Not recorded') + '</span>';
      } else {
        noise = '<strong>' + fmt(r.sd, r.dp) + '</strong> ' + esc(r.unit) + '<span class="esl-small crs-mt-sub">mean ' + fmt(r.mean, Math.max(0, r.dp - 1)) + ', ' + days(r.n) + '</span>';
        change = '<strong>' + fmt(r.mdc, r.dp) + '</strong> ' + esc(r.unit);
      }
      function area(k, label, prefill, hint) {
        return '<textarea class="esl-textarea" rows="2" maxlength="400" data-cell="' + r.id + '" data-k="' + k + '" aria-label="' + esc(label) + ': ' + name + '" placeholder="' + esc(hint) + '">' + esc(cell(r.id, k, prefill)) + '</textarea>';
      }
      return '<tr><th scope="row">' + name + '</th>' +
        '<td data-label="Measured or modeled"><select class="esl-select" data-cell="' + r.id + '" data-k="kind" aria-label="Measured or modeled: ' + name + '">' +
          [['', 'Choose'], ['measured', 'Measured'], ['modeled', 'Modeled']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === kind ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></td>' +
        '<td data-label="Sensor and where it is worn">' + area('sensor', 'Sensor and where it is worn', r.pod ? '' : devices.length === 1 ? devices[0] : '', 'Device, and where') + '</td>' +
        '<td data-label="Published error against a lab standard">' + area('error', 'Published error against a lab standard', '', 'unknown') + '</td>' +
        '<td data-label="Day-to-day variation (SD)">' + noise + '</td><td data-label="Smallest change worth acting on">' + change + '</td></tr>';
    }).join('');
    var warn = [];
    if (mix.devices.length > 1) warn.push('These runs come from more than one device (' + mix.devices.join(', ') + '), so part of the variation is the devices’ difference. Untick one device’s runs for a fair number.');
    if (mix.noBalance) warn.push(mix.noBalance + ' of these ' + use.length + ' runs have no contact-time balance, which usually means the strap or pod was not worn. The other metrics then come from a different sensor on those days.');
    part('table').innerHTML = warn.map(function (w) { return '<div class="esl-callout esl-callout--warn crs-mt-warn" role="note">' + esc(w) + '</div>'; }).join('') +
      '<div class="esl-table-wrap"><table class="esl-table crs-mt-table"><thead><tr><th scope="col">Metric</th><th scope="col">Measured or modeled</th><th scope="col">Sensor and where it is worn</th><th scope="col">Published error against a lab standard</th><th scope="col">Day-to-day variation (SD)</th><th scope="col">Smallest change worth acting on</th></tr></thead><tbody>' + body + '</tbody></table></div>' +
      '<p class="esl-small crs-mt-note">Smallest change = 1.96 × √2 × SD, for comparing one run with another. Each day counts as its whole-run average, not the same steady stretch the lesson asks for, so warm-ups, hills and stops are in the variation too.</p>';
  }

  // ── the runs behind it ──
  function drawRuns() {
    var list = listed(), el = part('runs');
    if (el.querySelector('details')) runsOpen = el.querySelector('details').open;
    if (!list.length) { el.innerHTML = ''; return; }
    var cols = M.METRICS.concat(list.some(function (r) { return r.pod; }) ? M.POD_METRICS : []).filter(function (m) { return list.some(function (r) { return m.get(r) !== null; }); });
    var climb = sel.surface === 'outdoor';
    el.innerHTML = '<details class="crs-mt-runs"' + (runsOpen ? ' open' : '') + '><summary>The runs behind it</summary>' +
      '<p class="esl-small">One run a day, the longest. Untick a run that was not a repeat of the others: a workout, a hilly route, different shoes.</p>' +
      '<div class="esl-table-wrap"><table class="esl-table"><thead><tr><th scope="col">Use</th><th scope="col">Date</th><th scope="col">Pace</th><th scope="col">Time</th>' + (climb ? '<th scope="col">Climb, ft</th>' : '') +
        cols.map(function (m) { return '<th scope="col">' + esc(m.label) + ', ' + esc(m.unit) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      list.map(function (r) {
        var date = RunData.fmtDay(r.ts);
        return '<tr><td><input type="checkbox" data-run="' + esc(r.id) + '" aria-label="Use the run on ' + esc(date) + '"' + (off[r.id] ? '' : ' checked') + '></td><td class="crs-mt-date">' + esc(date) + '</td><td class="num">' + RunData.fmtPace(r.paceSec) + '</td><td class="num">' + RunData.fmtDur(r.durSec) + '</td>' +
          (climb ? '<td class="num">' + (r.ascentM == null ? '–' : fmt(r.ascentM * 3.28084, 0)) + '</td>' : '') +
          cols.map(function (m) { var v = m.get(r); return '<td class="num">' + (v === null ? '–' : fmt(v, m.id === 'cadence' ? 0 : Math.max(m.dp, 1))) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div></details>';
  }

  // ── saving ──
  function snapshot() {
    var out = { widget: 'metric-table', cells: cells };
    if (loadError || !sel) return out;
    var use = chosen(), rows = M.rows(use);
    out.sel = Object.assign({}, sel);
    out.count = count;
    out.off = listed().filter(function (r) { return off[r.id]; }).map(function (r) { return r.id; });
    out.rows = rows;
    out.devices = M.mixed(use).devices;
    out.garmin = M.garminNames(use);
    out.runs = use.map(function (r) {
      var v = {};
      M.METRICS.concat(M.POD_METRICS).forEach(function (m) { var x = m.get(r); if (x !== null) v[m.id] = x; });
      return { id: r.id, ts: r.ts, paceSec: r.paceSec, durSec: r.durSec, values: v };
    });
    return out;
  }
  function changed() { ctx.save(snapshot, part('status'), false); }

  function redraw(controls) { if (controls) drawControls(); drawFound(); drawCredit(); drawTable(); drawRuns(); drawGarmin(); }
  // The dates follow the surface, pace and number of days, until the runner sets them.
  function respan() {
    off = {};
    var s = M.spanFor(pool, sel, count);
    if (s) { sel.from = s.from; sel.to = s.to; }
    redraw(true);
    changed();
  }

  host.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-garmin-connect')) { CourseGarminLink.connect(b, ctx.flush); return; }
    var again = null;
    if (b.hasAttribute('data-count')) { count = Number(b.getAttribute('data-count')); again = '[data-count="' + count + '"]'; respan(); }
    else if (b.hasAttribute('data-surface')) {
      var s = b.getAttribute('data-surface'), best = M.bestOn(pool, s, sel.band, count);
      if (best) { sel = best.sel; off = {}; redraw(true); changed(); }
      again = '[data-surface="' + s + '"]';
    } else if (b.hasAttribute('data-mt-suggest')) { suggestNow(); redraw(true); changed(); again = '[data-mt-suggest]'; }
    else if (b.getAttribute('data-mt') === 'save') ctx.save(snapshot, part('status'), true);
    if (again && host.querySelector(again)) host.querySelector(again).focus();
  });
  host.addEventListener('change', function (e) {
    var t = e.target, k = t.getAttribute('data-in');
    if (t.hasAttribute('data-run')) {
      if (t.checked) delete off[t.getAttribute('data-run')]; else off[t.getAttribute('data-run')] = true;
      drawFound(); drawTable(); changed();
    } else if (k === 'pace') {
      var p = CourseFormula.parsePace(t.value);
      if (!(p >= 180 && p <= 1200)) { t.setAttribute('aria-invalid', 'true'); esLabs.toast('Enter a pace as minutes:seconds, such as 8:30.', { err: true }); return; }
      sel.paceSec = Math.round(p); respan();
    } else if (k === 'band') { sel.band = Number(t.value); respan(); }
    else if (k === 'from' || k === 'to') {
      if (!t.value) { t.value = sel[k]; return; }
      sel[k] = t.value;
      if (sel.from > sel.to) sel[k === 'from' ? 'to' : 'from'] = t.value;
      redraw(true); changed();
    } else return;
    if (k && host.querySelector('[data-in="' + k + '"]')) host.querySelector('[data-in="' + k + '"]').focus();
  });
  host.addEventListener('input', function (e) {
    var c = e.target.getAttribute('data-cell');
    if (!c) return;
    (cells[c] = cells[c] || {})[e.target.getAttribute('data-k')] = e.target.value;
    changed();
  });

  CourseGarminLink.showResult();
  part('controls').innerHTML = '<div class="esl-loading" role="status"><span class="esl-spin" aria-hidden="true"></span>Reading ' + esc(whose) + ' runs…</div>';
  loadRuns(ctx.uid, function () {
    // Pods arrive after the table: redraw without taking the box being typed in.
    if (!alive() || !data) return;
    var a = document.activeElement, at = a && a.getAttribute && a.getAttribute('data-cell'), k = at && a.getAttribute('data-k'), pos = a && a.selectionStart;
    drawTable(); drawRuns();
    var back = at && host.querySelector('[data-cell="' + at + '"][data-k="' + k + '"]');
    if (back) { back.focus(); if (typeof pos === 'number' && back.setSelectionRange) back.setSelectionRange(pos, pos); }
  }).then(function (c) {
    if (!alive()) return;
    data = c;
    pool = M.usable(c.runs);
    if (saved && saved.sel) {
      sel = Object.assign({}, saved.sel);
      count = saved.count || count;
      (saved.off || []).forEach(function (x) { off[x] = true; });
    } else suggestNow();
    redraw(true);
  }).catch(function (e) {
    console.error('metric table', e);
    if (!alive()) return;
    loadError = e; sel = null;
    drawControls(); drawCredit(); drawTable();
  });
}

window.CourseMetricTableView = { mount: mount };
})();
