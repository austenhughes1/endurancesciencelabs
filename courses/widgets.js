// ════════════════════════════════════════════════════════════════
// courses/widgets.js
//
// Lesson widgets (docs/courses.md, "Widgets"). A lesson or a module's build
// may name a widget id; CourseWidgets.render(id, host, ctx) draws a known one and
// a neutral "not available yet" note for any other, so content naming a
// future widget never breaks the page. Browser only; the arithmetic lives in
// courses/lib/ (stride-model.js, stride-build.js, metric-table.js, force-curve.js, force-hr.js, stiffness.js, spring-mass.js), which has its own suites.
// ctx (from app.js) is what a widget that reads runs or saves needs.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

function esc(s) { return window.esLabs ? esLabs.escapeHtml(String(s)) : String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
var seq = 0;

function fmt(v, dp) {
  return Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
function readNum(el) {
  var s = String(el.value || '').trim().replace(/,/g, '');
  if (!s) return null;
  var v = Number(s);
  return isFinite(v) ? v : NaN;
}

// ── stride-calculator ─────────────────────────────────────────────
function strideCalculator(host) {
  var id = 'crs-stride-' + (++seq);
  host.innerHTML =
    '<div class="crs-widget" role="group" aria-labelledby="' + id + '-t">' +
      '<h3 class="crs-widget-title" id="' + id + '-t">Stride calculator</h3>' +
      '<p class="crs-widget-sub">From cadence and ground contact time. A model estimate of the active peak (half-sine), not a measurement.</p>' +
      '<div class="crs-widget-form">' +
        '<div class="esl-field"><label class="esl-label" for="' + id + '-c">Cadence <span class="esl-unit">steps/min</span></label>' +
          '<input class="esl-input" id="' + id + '-c" inputmode="decimal" autocomplete="off" placeholder="180"></div>' +
        '<div class="esl-field"><label class="esl-label" for="' + id + '-g">Contact time <span class="esl-unit">ms</span></label>' +
          '<input class="esl-input" id="' + id + '-g" inputmode="decimal" autocomplete="off" placeholder="240"></div>' +
        '<div class="esl-field"><label class="esl-label" for="' + id + '-m">Body mass <span class="esl-unit">kg, optional</span></label>' +
          '<input class="esl-input" id="' + id + '-m" inputmode="decimal" autocomplete="off" placeholder="70"></div>' +
      '</div>' +
      '<div class="crs-widget-out" id="' + id + '-o" aria-live="polite"></div>' +
    '</div>';
  var c = document.getElementById(id + '-c'), g = document.getElementById(id + '-g'), m = document.getElementById(id + '-m');
  var out = document.getElementById(id + '-o');
  function update() {
    var cadence = readNum(c), contact = readNum(g), mass = readNum(m);
    if (cadence === null || contact === null) { out.innerHTML = '<p class="esl-small">Enter a cadence and a contact time.</p>'; return; }
    var r = CourseStride.compute({ cadence: cadence, contactMs: contact, massKg: mass === null ? null : mass });
    if (!r.ok) {
      out.innerHTML = '<div class="esl-callout ' + (r.reason === 'no-flight' ? 'esl-callout--warn' : 'esl-callout--bad') + '" role="status">' + esc(r.message) +
        (r.reason === 'no-flight' ? ' Contact time (' + fmt(r.contactTime, 3) + ' s) is as long as or longer than step time (' + fmt(r.stepTime, 3) + ' s).' : '') + '</div>';
      return;
    }
    var rows = [
      ['Step time', fmt(r.stepTime, 3), 's'],
      ['Flight time', fmt(r.flightTime, 3), 's'],
      ['Duty factor', fmt(r.dutyFactor, 3), ''],
      ['Peak vertical force', fmt(r.peakBW, 2), 'body weights'],
      ['Peak vertical force', r.peakN === null ? '—' : fmt(r.peakN, 0), r.peakN === null ? 'add body mass for newtons' : 'N'],
      ['Mean force over contact', fmt(r.meanContactBW, 2), 'body weights']
    ];
    out.innerHTML = '<table class="esl-table crs-widget-table"><tbody>' + rows.map(function (row) {
      return '<tr><th scope="row">' + esc(row[0]) + '</th><td class="num">' + esc(row[1]) + '</td><td class="esl-small">' + esc(row[2]) + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  [c, g, m].forEach(function (el) { el.addEventListener('input', update); });
  update();
}

var WIDGETS = {
  'stride-calculator': strideCalculator,
  'metric-table': function (host, ctx) { CourseMetricTableView.mount(host, ctx); },
  'force-curve-check': function (host, ctx) { CourseForceCurveView.mount(host, ctx); },
  'stride-build': function (host, ctx) { CourseStrideBuildView.mount(host, ctx); },
  'force-hr-build': function (host, ctx) { CourseForceHrView.mount(host, ctx); },
  'stiffness-build': function (host, ctx) { CourseStiffnessView.mount(host, ctx); },
  'spring-mass-build': function (host, ctx) { CourseSpringMassView.mount(host, ctx); }
};

function render(widgetId, host, ctx) {
  if (!widgetId || !host) return false;
  var fn = WIDGETS[widgetId];
  if (!fn) {
    host.innerHTML = '<div class="crs-widget crs-widget--missing" role="note"><p class="esl-small">This lesson names an interactive tool (<span class="esl-code">' +
      esc(widgetId) + '</span>) that is not available yet.</p></div>';
    return false;
  }
  fn(host, ctx || {});
  return true;
}

window.CourseWidgets = { render: render, known: function (id) { return !!WIDGETS[id]; } };
})();
