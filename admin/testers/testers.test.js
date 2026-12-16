// ════════════════════════════════════════════════════════════════
// admin/testers/testers.test.js
//
// The helpers of the gear tester page (admin/testers/app.js): the watch
// menu and size buttons cover the whole list; the form's checks let through
// only what the server takes; the thank-you texts; the admin's table, with
// everything escaped; the page has the ids and scripts the code uses.
// Run with plain node:
//
//   node admin/testers/testers.test.js
//
// Every email here is made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), path = require('path');
var Module = require('module');
var app = require('./app');
var watches = require('../../functions/gear-tester-watches');

function HttpsError(code, message) { this.code = code; this.message = message; }
var fakes = {
  'firebase-admin': { firestore: function () { return {}; } },
  'firebase-functions/v2/https': { onCall: function (o, fn) { return fn; }, HttpsError: HttpsError },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var server = require('../../functions/gear-testers');
Module._load = realLoad;

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) { ok(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want }); }

// ── The watch menu ──
var menu = app.gtWatchOptionsHtml(watches), models = [];
watches.families.forEach(function (f) { models = models.concat(f.models); });
ok('every model is in the menu', models.every(function (m) { return menu.indexOf('<option value="' + m.id + '">' + m.name + '</option>') !== -1; }));
eq('models, the prompt and Other', (menu.match(/<option /g) || []).length, models.length + 2);
ok('Other is last', /<option value="other">Other<\/option><\/optgroup>$/.test(menu));
eq('one build: no sizes to ask', app.gtSizesHtml(app.gtModel(watches, 'forerunner-965')), '');
eq('Other: no sizes', app.gtSizesHtml(app.gtModel(watches, 'other')), '');
eq('sizes', (app.gtSizesHtml(app.gtModel(watches, 'forerunner-255')).match(/type="radio"/g) || []).length, 4);

// ── The form ──
var V = { email: ' Jamie@Example.test', email2: 'jamie@example.test ', model: 'forerunner-965', size: '', weekly: '35', unit: 'mi' };
function chk(over) { return app.gtCheck(watches, Object.assign({}, V, over)); }
eq('good', chk(), { data: { email: 'jamie@example.test', watch: 'forerunner-965', weekly: 35, unit: 'mi' } });
eq('decimal comma', chk({ weekly: '42,5', unit: 'km' }).data.weekly, 42.5);
eq('Other', chk({ model: 'other' }).data.watch, 'other');
eq('no email', chk({ email: '' }).field, 'gt-email');
eq('bad email', chk({ email: 'jamie' }).field, 'gt-email');
eq('emails differ', chk({ email2: 'jamy@example.test' }).field, 'gt-email2');
eq('no watch', chk({ model: '' }).field, 'gt-watch');
eq('no size', chk({ model: 'venu-4' }).field, 'gt-sizes');
eq('a size of another model', chk({ model: 'venu-4', size: 'fenix-9--43-mm' }).field, 'gt-sizes');
eq('the size', chk({ model: 'venu-4', size: 'venu-4--41-mm' }).data.watch, 'venu-4--41-mm');
['', 'lots', '-5', '30-40', '301', '1e2'].forEach(function (w) { eq('weekly ' + JSON.stringify(w), chk({ weekly: w }).field, 'gt-weekly'); });
eq('same limits as the server', app.GT_MAX_WEEKLY, server.MAX_WEEKLY);
var refused = [];
models.forEach(function (m) {
  m.options.forEach(function (o) {
    var c = chk({ model: m.id, size: m.options.length > 1 ? o.id : '' });
    try { if (server.checkInput(c.data).watch.build !== o.build) refused.push(o.id); } catch (e) { refused.push(o.id); }
  });
});
eq('the server takes every watch on the menu', refused, []);

// ── After sending ──
var yes = app.gtDoneText({ email: 'jamie@example.test', qualifies: true, emailed: 'sent' });
var no = app.gtDoneText({ email: 'jamie@example.test', qualifies: false, emailed: 'sent' });
ok('qualifies', yes.ok && /qualifies/.test(yes.title) && /jamie@example\.test/.test(yes.body[0]));
ok('doesn’t', no.ok && /doesn’t qualify/.test(no.body[0]) && /coupon/.test(no.body[0]));
ok('email not sent', !app.gtDoneText({ email: 'a@b.test', qualifies: true, emailed: 'failed' }).ok);
eq('the server’s own message', app.gtError({ code: 'functions/failed-precondition', message: 'Disabled.' }), 'Disabled.');
ok('anything else is general', /try again/.test(app.gtError({ code: 'functions/internal', message: 'INTERNAL' })));

// ── The table ──
var rows = app.gtRowsHtml([
  { email: '<b>x</b>@example.test', watchName: 'Forerunner 965', build: 'fr965', qualifies: true, weekly: 35, unit: 'mi', weeklyMiles: 35, emailed: 'sent', createdAt: 1 },
  { email: 'y@example.test', watchName: 'Other', build: null, qualifies: false, weekly: 60, unit: 'km', weeklyMiles: 37.3, emailed: 'failed', createdAt: null },
]);
ok('escaped', rows.indexOf('<b>x') === -1 && rows.indexOf('&lt;b&gt;x') !== -1);
ok('the build to sideload', rows.indexOf('>fr965<') !== -1);
ok('km with miles', rows.indexOf('60 km (37.3 mi)') !== -1);
ok('a failed email shows', rows.indexOf('>Failed<') !== -1);
ok('empty', /No signups yet/.test(app.gtRowsHtml([])));
ok('count', /^1 signup, 1 with/.test(app.gtCountText([{ qualifies: true }])));

// ── The page ──
var html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
var js = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');
var made = ['gt-next'];
var missing = (js.match(/gtEl\('([^']+)'\)/g) || []).map(function (m) { return m.slice(6, -2); })
  .filter(function (id) { return made.indexOf(id) === -1 && html.indexOf('id="' + id + '"') === -1; });
eq('the page has the ids the script uses', missing, []);
ok('the watch list loads before the script', html.indexOf('/functions/gear-tester-watches.js') !== -1 && html.indexOf('/functions/gear-tester-watches.js') < html.indexOf('./app.js'));
ok('admin only, not indexed', /requireAdmin: true/.test(js) && /noindex/.test(html));
ok('linked from the account page', fs.readFileSync(path.join(__dirname, '../../account/index.html'), 'utf8').indexOf('href="/admin/testers/"') !== -1);

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
