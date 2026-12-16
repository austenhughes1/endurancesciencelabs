// ════════════════════════════════════════════════════════════════
// functions/gear-testers.test.js
//
// Gear tester signups (functions/gear-testers.js, gear-tester-watches.js,
// runner-account.js) over the in-memory Firestore in fake-firestore.js:
//   - the watch list: one choice for every build of the TBR Garmin app and
//     nothing else, each id once; Other never qualifies;
//   - the checks on what is sent;
//   - both emails: what each says, the coupon, the link to set up the
//     account, which an account that already has a sign-in doesn't get;
//   - submitGearTester: admin only; a new account with no password; an
//     existing account and its users doc left alone; the answers kept;
//     signing up again; a failed email still keeps the signup;
//   - adminListGearTesters: admin only, newest first;
//   - index.js exports both and deletes a signup with its account.
// Run with plain node:
//
//   node functions/gear-testers.test.js
//
// With TBR_MANIFEST=<the Garmin app's manifest.xml> it also compares the
// watch list with the app's real targets. All values are made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs');
var path = require('path');
var ff = require('./fake-firestore');

function HttpsError(code, message) { this.code = code; this.message = message; }
var accounts = {}, created = [], lookupFails = false;
function authErr(code) { var e = new Error(code); e.code = code; return e; }
var firestoreFn = function () { return ff.db; };
firestoreFn.FieldValue = ff.FieldValue;
var fakes = {
  'firebase-admin': {
    firestore: firestoreFn,
    auth: function () {
      return {
        getUserByEmail: async function (email) {
          if (lookupFails) throw authErr('auth/internal-error');
          if (accounts[email]) return accounts[email];
          throw authErr('auth/user-not-found');
        },
        createUser: async function (p) {
          created.push(p);
          return (accounts[p.email] = { uid: 'u' + created.length, email: p.email, providerData: [] });
        },
      };
    },
  },
  'firebase-functions/v2/https': { onCall: function (opts, fn) { return fn; }, HttpsError: HttpsError },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
var gt = require('./gear-testers');
var ra = require('./runner-account');
Module._load = realLoad;
var watches = require('./gear-tester-watches');

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function has(label, text, part) { ok(label + ' (has ' + JSON.stringify(part) + ')', text.indexOf(part) !== -1, text.slice(0, 900)); }
function lacks(label, text, part) { ok(label + ' (lacks ' + JSON.stringify(part) + ')', text.indexOf(part) === -1); }
async function rejects(label, fn, code) {
  try { await fn(); checks++; failures++; console.log('  FAIL ' + label + ': did not throw'); }
  catch (e) { eq(label, e && e.code, code); }
}

// The 51 watches the app builds for (manifest.xml, version 1.0.6).
var BUILDS = ('d2mach1 d2mach2 d2mach2pro descentg2 descentmk343mm descentmk351mm enduro3 epix2 epix2pro42mm epix2pro47mm epix2pro51mm ' +
  'fenix7 fenix7pro fenix7pronowifi fenix7s fenix7spro fenix7x fenix7xpro fenix7xpronowifi fenix843mm fenix847mm fenix8pro47mm ' +
  'fenix8solar47mm fenix8solar51mm fenix943mm fenix947mm fenix9pro43mm fenix9pro47mm fenix9pro51mm fenix9prosolar47mm ' +
  'fenix9prosolar51mm fenixe fr255 fr255m fr255s fr255sm fr265 fr265s fr57042mm fr57047mm fr955 fr965 fr970 instinct3amoled45mm ' +
  'instinct3amoled50mm instinctcrossoveramoled marq2 marq2aviator venu441mm venu445mm venux1').split(' ');
var options = [];
watches.families.forEach(function (f) { f.models.forEach(function (m) { options = options.concat(m.options); }); });
function uniq(a) { return a.filter(function (v, i) { return a.indexOf(v) === i; }).sort(); }

function watchChecks() {
  eq('51 builds', BUILDS.length, 51);
  eq('a choice for every build, and no other build', uniq(options.map(function (o) { return o.build; })), BUILDS.slice().sort());
  eq('each id once', uniq(options.map(function (o) { return o.id; })).length, options.length);
  eq('each name once', uniq(options.map(function (o) { return o.name; })).length, options.length);
  ok('every id is found and qualifies', options.every(function (o) { var w = watches.find(o.id); return w && w.qualifies && w.build === o.build && w.name === o.name; }));
  ok('a model with several options names each', watches.families.every(function (f) { return f.models.every(function (m) { return m.options.length === 1 || m.options.every(function (o) { return o.size; }); }); }));
  eq('a size is added to the model', watches.find('fenix-8-solar--47-mm').name, 'fēnix 8 Solar, 47 mm');
  eq('a size with its own name stands alone', watches.find('forerunner-265--forerunner-265s-42-mm').name, 'Forerunner 265S (42 mm)');
  eq('shared build', [watches.find('tactix-7').build, watches.find('enduro-2').build], ['fenix7x', 'fenix7x']);
  eq('Other never qualifies', watches.find('other'), { id: 'other', name: 'Other', build: null, qualifies: false });
  eq('not on the list', [watches.find('forerunner-165'), watches.find(''), watches.find(null), watches.find('constructor'), watches.find('__proto__')], [null, null, null, null, null]);
  if (process.env.TBR_MANIFEST) {
    var xml = fs.readFileSync(process.env.TBR_MANIFEST, 'utf8');
    eq('the same targets as the app’s manifest', (xml.match(/<iq:product id="[^"]+"/g) || []).map(function (s) { return s.split('"')[1]; }).sort(), BUILDS.slice().sort());
  } else console.log('manifest comparison SKIPPED (set TBR_MANIFEST)');
}

var GOOD = { email: ' Jamie@Example.test ', watch: 'forerunner-965', weekly: 35, unit: 'mi' };
function given(over) { return Object.assign({}, GOOD, over); }

async function main() {
  watchChecks();

  // ── checkInput ──
  var c = gt.checkInput(GOOD);
  eq('cleaned', [c.email, c.watch.id, c.weekly, c.unit], ['jamie@example.test', 'forerunner-965', 35, 'mi']);
  eq('km', gt.checkInput(given({ weekly: 60.26, unit: 'km' })).weekly, 60.3);
  eq('zero is an answer', gt.checkInput(given({ weekly: 0 })).weekly, 0);
  await rejects('no email', async function () { gt.checkInput(given({ email: 'jamie' })); }, 'invalid-argument');
  await rejects('header break', async function () { gt.checkInput(given({ email: 'a@b.test\r\nBcc: x@y.test' })); }, 'invalid-argument');
  await rejects('unknown watch', async function () { gt.checkInput(given({ watch: 'forerunner-165' })); }, 'invalid-argument');
  for (var bad of [undefined, null, '35', NaN, -1, 301, Infinity]) {
    await rejects('weekly ' + String(bad), async function () { gt.checkInput(given({ weekly: bad })); }, 'invalid-argument');
  }
  await rejects('nothing', async function () { gt.checkInput(undefined); }, 'invalid-argument');
  eq('miles', [gt.weeklyMiles(35, 'mi'), gt.weeklyMiles(60, 'km')], [35, 37.3]);

  // ── The emails ──
  var LINK = 'https://endurancesciencelabs.com/account/?setup=1&email=jamie%2Brun%40example.test';
  var t = gt.testerEmail({ email: 'jamie+run@example.test', watchName: 'Forerunner 965', pending: true });
  has('tester: the watch', t.text, 'Your watch (Forerunner 965) qualifies');
  has('tester: wanted', t.text, 'gear tester');
  has('tester: 10 runs', t.text, '10 runs with the pods over the next 2 to 3 weeks');
  has('tester: workouts', t.text, 'Preferably 2 or more of those runs as workouts');
  has('tester: free shockwave', t.text, 'A free shockwave therapy session');
  has('tester: form session', t.text, '$100 off an in-person Running Form Analysis Session: $50 instead of $150');
  has('tester: free esFormLab month', t.text, '1 month free of esFormLab');
  has('tester: free coaching month', t.text, 'first month free when you sign up for coaching');
  has('tester: how to use them', t.text, 'To use any of these, email us at austen@endurancesciencelabs.com before you book or pay');
  has('tester: the setup meeting', t.text, "We'll reach out to coordinate a meeting to set up your watch and pods.");
  has('tester: contact', t.text, 'reach out to us at austen@endurancesciencelabs.com.');
  has('tester: activate', t.text, 'Activate your account (' + LINK + ')');
  has('tester: activate (html)', t.html, 'href="' + LINK.replace('&', '&amp;') + '"');
  has('tester: the logo on top', t.html, '<img src="https://endurancesciencelabs.com/images/email-logo.png"');
  ok('the logo file is in the site', require('fs').existsSync(require('path').join(__dirname, '../images/email-logo.png')));
  lacks('tester: no coupon', t.text, gt.COUPON);
  var o = gt.couponEmail({ email: 'jamie+run@example.test', pending: true });
  eq('the code', gt.COUPON, 'COATHLETE20');
  has('other: doesn’t qualify', o.text, "your watch model doesn't qualify");
  has('other: the code', o.text, 'Enter the code COATHLETE20 at checkout for 20% off a Shockwave + EMTT session');
  has('other: where', o.text, 'https://endurancesciencelabs.com/shockwave/');
  has('other: the logo on top', o.html, 'images/email-logo.png');
  has('other: activate', o.text, 'Activate your account (' + LINK + ')');
  lacks('other: not asked to test', o.text, '10 runs');
  lacks('other: no tester perks', o.text, 'What you get as a tester');
  lacks('other: no setup meeting', o.text, 'coordinate a meeting');
  [gt.testerEmail, gt.couponEmail].forEach(function (f) {
    var m = f({ email: 'jamie@example.test', watchName: 'X', pending: false });
    lacks('already set up: no setup link', m.text, 'setup=1');
    has('already set up: sign in', m.text, 'You already have an Endurance Science Labs account');
    lacks('no em dash', m.text, '—');
  });

  // ── submitGearTester ──
  var ADMIN = { uid: gt.ADMIN_UID };
  var sent = [], sendFails = false;
  gt.setTransport(function () { return { sendMail: async function (m) { if (sendFails) throw new Error('550 refused'); sent.push(m); } }; });
  process.env.SMTP_USER = 'coach@example.test'; process.env.SMTP_PASS = 'app-pw';
  var quiet = { warn: console.warn, error: console.error };
  console.warn = console.error = function () {};
  function submit(data, auth) { return gt.submitGearTester({ auth: auth === undefined ? ADMIN : auth, data: data }); }
  function doc(p) { return ff.store.get(p); }

  await rejects('signed out', function () { return submit(GOOD, null); }, 'permission-denied');
  await rejects('not the admin', function () { return submit(GOOD, { uid: 'someone' }); }, 'permission-denied');
  await rejects('bad input', function () { return submit(given({ watch: '' })); }, 'invalid-argument');
  eq('nothing made for those', [created.length, ff.store.size, sent.length], [0, 0, 0]);

  var r = await submit(GOOD);
  eq('a tester', r, { email: 'jamie@example.test', qualifies: true, watchName: 'Forerunner 965', newAccount: true, pending: true, emailed: 'sent' });
  eq('account: only the email, unverified, no password', created, [{ email: 'jamie@example.test', emailVerified: false }]);
  var u = doc('users/u1');
  eq('users doc', [u.email, u.displayName, u.role, u.signupSource, 'features' in u], ['jamie@example.test', 'jamie', 'athlete', 'gear-tester', false]);
  var g = doc('gearTesters/u1');
  eq('answers', [g.email, g.watch, g.watchName, g.build, g.qualifies, g.weekly, g.unit, g.weeklyMiles, g.emailed],
    ['jamie@example.test', 'forerunner-965', 'Forerunner 965', 'fr965', true, 35, 'mi', 35, 'sent']);
  eq('emailed to them, from us', [sent[0].to, sent[0].from.address, sent[0].subject], ['jamie@example.test', 'coach@example.test', "You're in! Here's how to get your foot pods and Garmin app from Endurance Science Labs"]);

  var first = doc('gearTesters/u1').createdAt;
  r = await submit(given({ watch: 'other', weekly: 60, unit: 'km' }));
  eq('again, with Other: same account, the coupon', [r.newAccount, r.pending, r.qualifies, created.length, sent.length], [false, true, false, 1, 2]);
  has('the coupon email', sent[1].text, 'COATHLETE20');
  g = doc('gearTesters/u1');
  eq('answers replaced', [g.watch, g.build, g.qualifies, g.weeklyMiles], ['other', null, false, 37.3]);
  ok('first signup time kept', g.createdAt === first);

  accounts['pat@example.test'] = { uid: 'pat', email: 'pat@example.test', providerData: [{ providerId: 'google.com' }] };
  ff.store.set('users/pat', { email: 'pat@example.test', role: 'coach', features: { coaching: true } });
  r = await submit(given({ email: 'pat@example.test' }));
  eq('existing account', [r.newAccount, r.pending, created.length], [false, false, 1]);
  eq('their users doc untouched', doc('users/pat'), { email: 'pat@example.test', role: 'coach', features: { coaching: true } });
  lacks('no setup link for them', sent[2].text, 'setup=1');

  accounts['coach@example.test'] = { uid: gt.ADMIN_UID, providerData: [{}] };
  accounts['off@example.test'] = { uid: 'off', disabled: true, providerData: [] };
  await rejects('the admin’s own email', function () { return submit(given({ email: 'coach@example.test' })); }, 'invalid-argument');
  await rejects('a disabled account', function () { return submit(given({ email: 'off@example.test' })); }, 'failed-precondition');
  lookupFails = true;
  await rejects('lookup fails', function () { return submit(given({ email: 'x@example.test' })); }, 'internal');
  lookupFails = false;
  eq('no email for those', sent.length, 3);

  sendFails = true;
  r = await submit(given({ email: 'lee@example.test' }));
  eq('email refused: signup kept, marked', [r.emailed, doc('gearTesters/u2').emailed], ['failed', 'failed']);
  sendFails = false;
  delete process.env.SMTP_PASS;
  r = await submit(given({ email: 'lee@example.test' }));
  eq('no mailbox set', [r.emailed, doc('gearTesters/u2').emailed], ['not_configured', 'not_configured']);

  // ── adminListGearTesters ──
  await rejects('list: not the admin', function () { return gt.adminListGearTesters({ auth: { uid: 'someone' } }); }, 'permission-denied');
  ff.store.get('gearTesters/pat').createdAt = ff.Timestamp.fromMillis(1000);
  ff.store.get('gearTesters/u1').createdAt = ff.Timestamp.fromMillis(3000);
  ff.store.get('gearTesters/u2').createdAt = ff.Timestamp.fromMillis(2000);
  var l = (await gt.adminListGearTesters({ auth: ADMIN })).testers;
  eq('newest first', l.map(function (x) { return x.email; }), ['jamie@example.test', 'lee@example.test', 'pat@example.test']);
  eq('a row', l[1], { email: 'lee@example.test', watch: 'forerunner-965', watchName: 'Forerunner 965', build: 'fr965', qualifies: true, weekly: 35, unit: 'mi', weeklyMiles: 35, emailed: 'not_configured', createdAt: 2000 });
  Object.assign(console, quiet);

  // ── index.js and the rules ──
  var index = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
  eq('the same admin', [gt.ADMIN_UID, ra.ADMIN_UID], Array(2).fill((/const ADMIN_UID = "([^"]+)"/.exec(index) || [])[1]));
  ok('exported', /exports\.submitGearTester = /.test(index) && /exports\.adminListGearTesters = /.test(index) && /gearTesters\.setTransport\(smtpTransport\)/.test(index));
  ok('deleted with the account', index.indexOf('db.collection("gearTesters").doc(uid)') !== -1);
  var rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules.txt'), 'utf8');
  ok('the rules deny what they don’t name', /match \/\{document=\*\*\} \{\s*allow read, write: if false;/.test(rules) && rules.indexOf('gearTesters') === -1);

  console.log(checks + ' checks, ' + failures + ' failures');
  process.exit(failures ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(1); });
