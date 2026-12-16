// ════════════════════════════════════════════════════════════════
// courses/garmin-link.test.js
//
//   node courses/garmin-link.test.js
//
// The lesson's Connect Garmin Connect card and press, run against fakes of the
// browser globals. The other half of the trip (the coaching page finishing the
// link and coming back) is in coaching/garmin-connect.test.js.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');
var src = fs.readFileSync(path.join(__dirname, 'garmin-link.js'), 'utf8');
var coaching = fs.readFileSync(path.join(__dirname, '../coaching/index.html'), 'utf8');

var checks = 0, failures = 0;
function eq(label, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + label + ': got ' + g + ', want ' + w); }
}

function page(o) {
  o = o || {};
  var rec = { order: [], toasts: [], store: o.store || {} };
  var ctx = {
    Promise: Promise, JSON: JSON, Date: Date, String: String, console: { warn: function () {} },
    location: { pathname: '/courses/', hash: '#/made-up/module-01/l01' },
    document: { querySelectorAll: function () { return []; } },
    sessionStorage: {
      getItem: function (k) { return k in rec.store ? rec.store[k] : null; },
      setItem: function (k, v) { if (o.noStorage) throw new Error('blocked'); rec.store[k] = v; },
      removeItem: function (k) { delete rec.store[k]; }
    },
    esLabs: {
      toast: function (msg, t) { rec.toasts.push({ msg: msg, err: !!(t && t.err) }); },
      firebase: { functions: function () { return { httpsCallable: function (name) { return function () {
        rec.order.push(name);
        return o.fail ? Promise.reject(new Error('down')) : Promise.resolve({ data: { url: 'https://garmin.example/approve' } });
      }; } }; } }
    }
  };
  ctx.window = { location: { href: '' }, addEventListener: function () {} };
  vm.runInNewContext(src, ctx);
  return { link: ctx.window.CourseGarminLink, win: ctx.window, rec: rec };
}

(async function () {
  var html = page().link.card('Title', 'Lead');
  eq('Garmin\'s tile, at its own size', html.indexOf('src="/images/garmin/garmin-connect-tile.png" alt="Garmin Connect" width="88" height="88"') > 0, true);
  eq('the app\'s full name on the button', html.indexOf('data-garmin-connect>Connect Garmin Connect</button>') > 0, true);
  function note(s) { var m = /Only you and your coach see your Garmin data\.[\s\S]*?Privacy Policy<\/a>\./.exec(s); return m && m[0]; }
  eq('what a runner agrees to is worded as on the coaching page', !!note(html) && note(html) === note(coaching), true);

  var p = page(), btn = {};
  await p.link.connect(btn, function () { return Promise.resolve().then(function () { p.rec.order.push('saved'); }); });
  eq('unsaved work is saved before leaving', p.rec.order, ['saved', 'createGarminAuthUrl']);
  eq('off to Garmin', p.win.location.href, 'https://garmin.example/approve');
  eq('button held', btn.disabled, true);
  var b = JSON.parse(p.rec.store.eslGarminBack);
  eq('the lesson to come back to', [b.to, Date.now() - b.at < 5000], ['/courses/#/made-up/module-01/l01', true]);

  p = page({ noStorage: true });
  await p.link.connect({}, function () {});
  eq('no storage: connects all the same', p.win.location.href, 'https://garmin.example/approve');

  p = page({ fail: true }); btn = {};
  await p.link.connect(btn, function () {});
  eq('cannot start: says so, stays, button back', [p.win.location.href, btn.disabled, p.rec.toasts.length, p.rec.toasts[0].err, p.rec.store], ['', false, 1, true, {}]);

  p = page({ store: { eslGarminResult: JSON.stringify({ msg: 'Linked.', err: false }) } });
  p.link.showResult(); p.link.showResult();
  eq('the result is said once', p.rec.toasts, [{ msg: 'Linked.', err: false }]);
  p = page({ store: { eslGarminResult: '{' } });
  p.link.showResult();
  eq('junk says nothing', p.rec.toasts, []);

  console.log(checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
})();
