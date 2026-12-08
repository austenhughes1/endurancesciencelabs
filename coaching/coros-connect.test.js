// ════════════════════════════════════════════════════════════════
// coaching/coros-connect.test.js
//
// Pins for the COROS card and link flow on the coaching page. Run with plain
// node:
//
//   node coaching/coros-connect.test.js
//
// The functions are lifted out of the page's inline script and run against
// fakes, as coaching/garmin-connect.test.js does.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');
var src = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
function lift(name) {
  var at = src.indexOf('function ' + name + '(');
  if (at < 0) throw new Error(name + ' not found in coaching/index.html');
  if (src.slice(at - 6, at) === 'async ') at -= 6;
  var depth = 0;
  for (var i = src.indexOf('{', src.indexOf(')', at)); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(at, i + 1);
  }
}
var code = "var COROS_RETURN = null, userDoc = {}, currentUser = { uid: 'u-a' }, isCoach = false, corosDisconnecting = false, athleteCorosCardSig = null;\n" +
  "var ADMIN_UID = 'admin', COROS_PREVIEW_UIDS = ['u-preview'];\n" +
  ['corosPreviewUser', 'garminCardShown', 'corosCardHtml', 'corosOwnCardHtml', 'renderCorosKeep', 'corosKeepSlotHtml', 'corosLinkSig', 'syncAthleteCorosCard',
    'refreshCorosRuns', 'connectCoros', 'disconnectCoros', 'readCorosReturn', 'corosResultToast', 'handleCorosReturn'].map(lift).join('\n');

function page(o) {
  o = o || {};
  var rec = { toasts: [], calls: [], urls: [], rd: [], renders: 0 };
  var rd = { forget: function (u) { rec.rd.push('forget ' + u); }, reload: function (u) { rec.rd.push('reload ' + u); } };
  var ctx = {
    URLSearchParams: URLSearchParams, console: { warn: function () {} },
    location: { search: o.search || '', pathname: '/coaching/', hash: '' },
    history: { state: null, replaceState: function (s, t, u) { rec.urls.push(u); } },
    window: { location: {}, RunDynamics: rd }, RunDynamics: rd,
    document: { querySelectorAll: function () { return o.slots || []; }, getElementById: function () { return { style: {}, innerHTML: 'x' }; } },
    esLabs: { toast: function (m) { rec.toasts.push(m); }, isActingAs: function () { return !!o.acting; } },
    confirm: function () { return o.confirm !== false; },
    rerenderCorosViews: function () { rec.renders++; }, renderDashboard: function () { rec.renders++; },
    firebase: { functions: function () { return { httpsCallable: function (n) { return async function (d) {
      rec.calls.push(n);
      var out = (o.answers || {})[n];
      if (out instanceof Error) throw out;
      return { data: out || {} };
    }; } }; } },
  };
  vm.runInNewContext(code, ctx);
  return { ctx: ctx, rec: rec };
}
var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
async function finish(o) {
  var p = page(o);
  p.ctx.COROS_RETURN = { v: 'finish', reason: '', state: 's', key: 'k' };
  await p.ctx.handleCorosReturn();
  return p;
}

(async function () {
  console.log('who sees the card');
  var p = page();
  eq('admin, preview athlete, others', ['admin', 'u-preview', 'u-a', undefined].map(p.ctx.corosPreviewUser), [true, true, false, false]);
  eq('not launched yet', /const COROS_LIVE = false;/.test(src), true);

  console.log('what the card says');
  var has = function (acct, t) { return p.ctx.corosCardHtml(acct).indexOf(t) >= 0; };
  eq('not linked', [has({}, 'Connect COROS<'), has({}, 'Disconnect COROS')], [true, false]);
  eq('linked', [has({ corosConnected: true }, 'connectCoros()'), has({ corosConnected: true }, 'Disconnect COROS')], [false, true]);
  eq('ended by COROS', ['Reconnect COROS', 'Disconnect COROS'].map(function (t) { return has({ corosConnected: true, corosReconnect: true }, t); }), [true, true]);
  eq('says what the approval covers', has({}, 'covers all your COROS data'), true);
  var slot = { dataset: {}, hidden: true, innerHTML: '' };
  p = page({ slots: [slot] }); p.ctx.userDoc = { corosConnected: true }; p.ctx.renderCorosKeep();
  eq('a linked athlete can always disconnect', [slot.hidden, slot.innerHTML.indexOf('Disconnect COROS') > 0], [false, true]);

  console.log('coming back from COROS');
  p = page({ search: '?coros=finish&state=s&key=k&tab=x' });
  eq('answer read', p.ctx.readCorosReturn(), { v: 'finish', reason: '', state: 's', key: 'k' });
  eq('key leaves the address bar', p.rec.urls, ['/coaching/?tab=x']);
  eq('a Garmin return is left alone', page({ search: '?garmin=finish&state=s&key=k' }).ctx.readCorosReturn(), null);

  p = await finish({ answers: { finishCorosLink: { result: 'connected' }, syncCoros: { status: 'ok', added: 2 } } });
  eq('linked, then synced', [p.rec.calls, p.ctx.userDoc.corosConnected], [['finishCorosLink', 'syncCoros'], true]);
  eq('runs announced and reloaded', [p.rec.toasts[1], p.rec.rd], ['2 runs from COROS added to Training Analysis.', ['forget u-a', 'reload u-a']]);
  p = await finish({ answers: { finishCorosLink: { result: 'connected' }, syncCoros: new Error('x') } });
  eq('first sync fails: still linked', [p.ctx.userDoc.corosConnected, p.rec.toasts[1]], [true, 'COROS is linked. Your runs will appear in Training Analysis soon.']);
  p = await finish({ answers: { finishCorosLink: { result: 'error', reason: 'inuse' } } });
  eq('in use', [p.rec.calls, p.rec.toasts], [['finishCorosLink'], ['That COROS account is already linked to another Endurance Science Labs account.']]);
  p = await finish({ answers: { finishCorosLink: new Error('x') } });
  eq('call fails', p.rec.toasts, ['COROS couldn’t be linked. Try again.']);
  eq('never while acting as an athlete', (await finish({ acting: true })).rec.calls, []);
  p = page(); p.ctx.corosResultToast('error', 'constructor');
  eq('unknown reason', p.rec.toasts, ['COROS couldn’t be linked. Try again.']);

  console.log('connect and disconnect');
  p = page({ answers: { createCorosAuthUrl: { url: 'https://coros.test/a' } } }); await p.ctx.connectCoros();
  eq('goes to COROS', p.ctx.window.location.href, 'https://coros.test/a');
  p = page({ acting: true }); await p.ctx.connectCoros(); await p.ctx.disconnectCoros();
  eq('neither while acting as an athlete', p.rec.calls, []);
  p = page({ confirm: false }); await p.ctx.disconnectCoros();
  eq('cancelled', p.rec.calls, []);
  p = page({ answers: { disconnectCoros: { deleted: 1 } } }); await p.ctx.disconnectCoros({});
  eq('disconnected', [p.rec.toasts, p.ctx.userDoc.corosConnected, p.rec.rd.length], [['COROS disconnected. 1 run removed.'], false, 2]);
  var btn = {}; p = page({ answers: { disconnectCoros: new Error('x') } }); await p.ctx.disconnectCoros(btn);
  eq('failed: button back', [btn.disabled, p.rec.toasts], [false, ['Couldn’t disconnect COROS. Try again.']]);

  console.log('\n' + checks + ' checks, ' + failures + ' failed');
  if (failures) process.exit(1);
})().catch(function (e) { console.error(e); process.exit(1); });
