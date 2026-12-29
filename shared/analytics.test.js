// ════════════════════════════════════════════════════════════════
// shared/analytics.test.js
//
// Pins for the site traffic counts in shared/site.js: what is sent, what
// never is, and who is not counted. Run with plain node:
//
//   node shared/analytics.test.js
//
// The whole of site.js runs against fakes; nothing reaches the network.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');
var SRC = fs.readFileSync(path.join(__dirname, 'site.js'), 'utf8');
var ADMIN = /var ADMIN_UID = '([^']+)'/.exec(SRC)[1];

var checks = 0, failures = 0;
function ok(name, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + name + (extra ? ': ' + extra : '')); }
}
function eq(name, got, want) {
  var g = JSON.stringify(got), w = JSON.stringify(want);
  ok(name, g === w, 'got ' + g + ', want ' + w);
}

// Load site.js on a fake page. p.auth(user) reports the sign-in state.
function page(href, o) {
  o = o || {};
  var loc = new URL(href), p = { sent: [], raw: [], timers: [], went: [], store: o.store || {}, on: {} };
  var authCb, snapCb;
  function storage(s) {
    return {
      getItem: function (k) { return k in s ? s[k] : null; },
      setItem: function (k, v) { s[k] = String(v); },
      removeItem: function (k) { delete s[k]; }
    };
  }
  var el = { style: {}, classList: { add: function () {}, remove: function () {}, toggle: function () {} }, setAttribute: function () {}, getAttribute: function () { return null; } };
  var ref = {
    collection: function () { return ref; }, doc: function () { return ref; },
    where: function () { return ref; }, onSnapshot: function () { return function () {}; },
    add: function () { return Promise.resolve({ onSnapshot: function (cb) { snapCb = cb; } }); }
  };
  var authApi = {
    onAuthStateChanged: function (cb) { authCb = cb; },
    signInWithPopup: function () { return Promise.resolve({ additionalUserInfo: { isNewUser: !!o.newUser } }); },
    createUserWithEmailAndPassword: function () { return o.createFails ? Promise.reject(new Error('in use')) : Promise.resolve({}); }
  };
  var firebase = { apps: [1], auth: function () { return authApi; }, firestore: function () { return ref; } };
  firebase.auth.GoogleAuthProvider = function () { this.setCustomParameters = function () {}; };
  var ctx = {
    firebase: firebase, console: { error: function () {}, warn: function () {}, log: function () {} },
    URL: URL, URLSearchParams: URLSearchParams, Promise: Promise,
    location: { hostname: loc.hostname, pathname: loc.pathname, search: loc.search, hash: loc.hash, origin: loc.origin, href: href, assign: function (u) { p.went.push([u, p.sent.length]); } },
    navigator: Object.assign({ language: 'en-US', userAgent: 'test' }, o.navigator),
    screen: { width: 1280, height: 800 },
    performance: { getEntriesByType: function () { return [{ type: o.nav || 'navigate' }]; } },
    localStorage: storage(p.store), sessionStorage: storage({}),
    document: {
      referrer: o.referrer || '', readyState: 'complete', documentElement: el, body: el,
      querySelector: function () { return null; }, querySelectorAll: function () { return []; },
      getElementById: function () { return null; }, createElement: function () { return el; }, addEventListener: function () {}
    },
    addEventListener: function (n, f) { p.on[n] = f; }, removeEventListener: function () {},
    setTimeout: function (fn, ms) { p.timers.push([fn, ms]); return p.timers.length; }, clearTimeout: function () {},
    fetch: function (url, opts) {
      if (o.fetchThrows) throw new Error('blocked');
      p.raw.push({ url: url, opts: opts });
      p.sent.push(JSON.parse(opts.body).payload);
      return o.fetchFails ? Promise.reject(new Error('blocked')) : Promise.resolve({});
    }
  };
  ctx.window = ctx;
  vm.runInNewContext(SRC, ctx);
  p.es = ctx.esLabs;
  p.auth = function (u) { authCb(u || null); return p; };
  p.stripe = function (d) { snapCb({ data: function () { return d; } }); };
  return p;
}
var tick = function () { return new Promise(function (r) { setImmediate(r); }); };
var SITE = 'https://endurancesciencelabs.com';
function names(p) { return p.sent.map(function (s) { return s.name ? s.name + (s.data ? ':' + Object.values(s.data).join() : '') : 'view'; }); }

(async function () {
  console.log('what is sent');
  var p = page(SITE + '/coaching/?tab=x#athlete=someone');
  eq('nothing before the sign-in state is known', p.sent, []);
  p.auth();
  eq('one page view: path, screen, language', p.sent, [{
    website: '54176111-fa29-4200-a326-31233f12c155', hostname: 'endurancesciencelabs.com',
    screen: '1280x800', language: 'en-US', url: '/coaching/', referrer: ''
  }]);
  ok('survives leaving the page, no cookies', p.raw[0].opts.keepalive === true && p.raw[0].opts.credentials === 'omit');
  ok('the browser adds no referrer of its own', p.raw[0].opts.referrerPolicy === 'no-referrer');
  p.auth({ uid: 'runner-1', email: 'runner@example.com' });
  eq('signing in is not a second view', p.sent.length, 1);

  p = page(SITE + '/esformlab/?setup=1&email=runner%40example.com').auth({ uid: 'runner-1', email: 'runner@example.com' });
  ok('an event-report link: no email, no uid', !/runner|example/.test(JSON.stringify(p.raw)), JSON.stringify(p.raw));
  eq('only the path', p.sent[0].url, '/esformlab/');
  p = page(SITE + '/?utm_source=instagram&fbclid=abc&utm_campaign=a%20b&utm_term=me%40example.com').auth();
  eq('campaign tags stay, the rest goes', p.sent[0].url, '/?utm_source=instagram&utm_campaign=a%20b');

  [['https://www.reddit.com/r/running/comments/1?x=1', 'https://www.reddit.com/'], [SITE + '/coaching/', ''],
    ['https://checkout.stripe.com/c/pay/1', ''], ['https://accounts.google.com/', ''], ['https://www.google.com/', 'https://www.google.com/'],
    ['android-app://com.reddit.frontpage/', '']].forEach(function (r) {
    eq('referrer ' + r[0], page(SITE + '/', { referrer: r[0] }).auth().sent[0].referrer, r[1]);
  });

  console.log('who is not counted');
  eq('localhost', page('http://127.0.0.1:8787/').auth().sent, []);
  ['/admin/users/', '/reference-data/', '/esmetaboliclab/tests/'].forEach(function (u) { eq(u, page(SITE + u).auth().sent, []); });
  eq('Global Privacy Control', page(SITE + '/', { navigator: { globalPrivacyControl: true } }).auth().sent, []);
  eq('Do Not Track', page(SITE + '/', { navigator: { doNotTrack: '1' } }).auth().sent, []);
  var store = {};
  eq('the admin', page(SITE + '/', { store: store }).auth({ uid: ADMIN }).sent, []);
  eq('the admin’s browser, signed out', page(SITE + '/', { store: store }).auth().sent, []);
  store = {};
  page(SITE + '/', { store: store }).auth({ uid: 'runner-1' });
  eq('nothing is stored for a visitor', store, {});

  console.log('purchases');
  [['/esformlab/?paid=1', 'formlab-pass'], ['/esformlab/?session=paid', 'form-session'], ['/?session=paid', 'form-session'],
    ['/coaching/?subscribed=1', 'coaching'], ['/coaching/?session=paid', 'form-session'], ['/esmetaboliclab/?paid=1', 'metlab'],
    ['/esmetaboliclab/in-person/?paid=1', 'metlab-inperson'], ['/shockwave/?paid=1', 'shockwave']].forEach(function (c) {
    eq(c[0], names(page(SITE + c[0]).auth()), ['view', 'purchase:' + c[1]]);
  });
  eq('a reload is not a second purchase', names(page(SITE + '/esmetaboliclab/?paid=1', { nav: 'reload' }).auth()), ['view']);
  eq('nor is Back', names(page(SITE + '/esmetaboliclab/?paid=1', { nav: 'back_forward' }).auth()), ['view']);

  console.log('checkouts and accounts');
  var starts = [['startPassCheckout', [], 'formlab-pass'], ['startFormSessionCheckout', [], 'form-session'],
    ['startMetlabCheckout', ['yearly'], 'metlab-yearly'], ['startShockwaveCheckout', ['standard'], 'shockwave']];
  for (var i = 0; i < starts.length; i++) {
    p = page(SITE + '/').auth({ uid: 'runner-1' });
    p.es[starts[i][0]].apply(null, starts[i][1]);
    await tick();
    p.stripe({});
    eq(starts[i][0] + ': not before Stripe answers', names(p), ['view']);
    p.stripe({ url: 'https://checkout.stripe.com/x' });
    eq(starts[i][0], names(p), ['view', 'checkout-opened:' + starts[i][2]]);
    eq(starts[i][0] + ': sent, then Stripe opens', p.went, [['https://checkout.stripe.com/x', 2]]);
  }
  p = page(SITE + '/', { newUser: true }).auth(); await p.es.signInGoogle();
  eq('a new Google account', names(p), ['view', 'account-created:google']);
  p = page(SITE + '/').auth(); await p.es.signInGoogle();
  eq('a returning Google account', names(p), ['view']);
  p = page(SITE + '/').auth(); await p.es.createAccount('a@example.com', 'x');
  eq('a new email account', names(p), ['view', 'account-created:email']);
  p = page(SITE + '/', { createFails: true }).auth(); await p.es.createAccount('a@example.com', 'x').catch(function () {});
  eq('a failed sign-up', names(p), ['view']);

  console.log('never in the way');
  p = page(SITE + '/', { fetchThrows: true }).auth(); p.es.track('x');
  ok('a fetch that throws reaches nobody', true);
  p = page(SITE + '/', { fetchFails: true }).auth(); await tick();
  ok('a blocked request is swallowed', true);
  p = page(SITE + '/');
  p.es.track('video-added');
  p.timers.filter(function (t) { return t[1] === 5000; }).forEach(function (t) { t[0](); });
  eq('sign-in never reports: counted after 5 s, in order', names(p), ['view', 'video-added']);
  p.auth();
  eq('and not again when it does', p.sent.length, 2);

  console.log('errors');
  var PAGE = SITE + '/esformlab/?setup=1&email=runner%40example.com';
  function err(name, stack) { return { name: name, message: 'runner@example.com broke Made Up-Runner.mov', stack: stack }; }
  function errors(p) { return p.sent.filter(function (s) { return s.name === 'page-error'; }).map(function (s) { return s.data; }); }
  var CHROME = 'TypeError: runner@example.com broke Made Up-Runner.mov\n    at scan (' + SITE + '/esformlab/v2/scan-v2.js?v=45ce73e4:283:14)\n    at ' + PAGE + ':1563:9';
  p = page(PAGE).auth();
  p.on.error({ error: err('TypeError', CHROME), filename: SITE + '/esformlab/v2/scan-v2.js?v=45ce73e4', lineno: 283 });
  eq('an uncaught error: its type and our own line', errors(p), [{ error: 'TypeError', at: '/esformlab/v2/scan-v2.js:283' }]);
  eq('sent from the page it happened on', p.sent[1].url, '/esformlab/');
  ok('no message, email, file name or query leaves', !/runner|example|Made|broke|setup|45ce/i.test(JSON.stringify(p.raw)), JSON.stringify(p.raw));
  p.on.error({ error: err('TypeError', CHROME) });
  eq('the same error again is not counted again', errors(p).length, 1);
  for (var n = 1; n <= 9; n++) p.on.error({ error: err('RangeError', 'x\n    at f (' + SITE + '/shared/site.js:' + n + ':1)') });
  eq('at most five a page load', errors(p).length, 5);

  function one(ev, type) { var q = page(PAGE).auth(); q.on[type || 'error'](ev); return errors(q); }
  eq('a rejected promise nobody caught', one({ reason: err('ReferenceError', CHROME) }, 'unhandledrejection'), [{ error: 'ReferenceError', at: '/esformlab/v2/scan-v2.js:283' }]);
  eq('Safari and Firefox stacks', one({ error: err('TypeError', 'scan@' + SITE + '/esformlab/frame-store.js?v=1:40:2\n@' + PAGE + ':9:1') }), [{ error: 'TypeError', at: '/esformlab/frame-store.js:40' }]);
  eq('an inline script: the page\u2019s path, never its query', one({ error: err('TypeError', 'x\n    at ' + PAGE + ':1563:9') }), [{ error: 'TypeError', at: '/esformlab/:1563' }]);
  eq('thrown in a library: the line of ours that called it', one({ error: err('Error', 'x\n    at q (https://cdn.jsdelivr.net/npm/tf.js:1:99)\n    at ' + SITE + '/esformlab/v2/pose-v2.js:830:3') }),
    [{ error: 'Error', at: '/esformlab/v2/pose-v2.js:830' }]);
  eq('no stack: the file and line the browser gives', one({ error: err('SyntaxError', ''), filename: SITE + '/shared/site.js?v=1', lineno: 7 }), [{ error: 'SyntaxError', at: '/shared/site.js:7' }]);
  eq('a made-up error name is not passed on', one({ error: err('runner@example.com', CHROME) })[0].error, 'Error');
  eq('one a page caught and hands over', (function () { var q = page(PAGE).auth(); q.es.trackError(err('TypeError', CHROME)); return errors(q); })(), [{ error: 'TypeError', at: '/esformlab/v2/scan-v2.js:283' }]);
  [['another site\u2019s script', { error: err('TypeError', 'x\n    at f (https://evil.example/a.js:1:2)'), filename: 'https://evil.example/a.js', lineno: 1 }],
    ['an extension, even with our code below it', { error: err('TypeError', 'x\n    at f (chrome-extension://abc/a.js:1:2)\n    at ' + SITE + '/shared/site.js:9:1') }],
    ['"Script error." (nothing to go on)', { error: null, filename: '', lineno: 0 }],
    ['a browser notice with no line (ResizeObserver)', { error: null, filename: PAGE, lineno: 0 }],
    ['a link in the message, no frame', { error: err('Error', 'could not load ' + SITE + '/runner/secret:1:2') }]].forEach(function (c) {
    eq('not counted: ' + c[0], one(c[1]), []);
  });
  [undefined, null, 'text', { eflCancelled: true }].forEach(function (r) { eq('not counted: a rejection with ' + JSON.stringify(r), one({ reason: r }, 'unhandledrejection'), []); });
  p = page(PAGE, { navigator: { doNotTrack: '1' } }).auth(); p.on.error({ error: err('TypeError', CHROME) });
  eq('Do Not Track covers errors too', p.sent, []);
  p = page(PAGE).auth({ uid: ADMIN }); p.on.error({ error: err('TypeError', CHROME) });
  eq('and so does the admin\u2019s browser', p.sent, []);
  p = page(PAGE); p.on.error({ error: err('TypeError', CHROME) });
  eq('an error before the sign-in state is known waits', p.sent, []);
  p.auth();
  eq('and is sent after the page view', names(p), ['view', 'page-error:TypeError,/esformlab/v2/scan-v2.js:283']);

  console.log('pages');
  var read = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); };
  var efl = read('esformlab/index.html');
  ['video-added', 'scan-finished', 'report-opened'].forEach(function (n) { eq('esFormLab sends ' + n + ' from one place', efl.split("esLabs.track('" + n + "'").length, 2); });
  ok('coaching counts its own checkout', read('coaching/index.html').indexOf("esLabs.track('checkout-opened'") !== -1);
  var priv = read('privacy/index.html');
  ok('the privacy page names Umami', priv.indexOf('Umami') !== -1);
  ok('the privacy page says what is sent when something breaks', /kind of error and the place in our own code/.test(priv) && /which clip it was \(side, front or back\), the step that failed, and whether you were on a phone or a computer/.test(priv));

  console.log('\n' + checks + ' checks, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });
