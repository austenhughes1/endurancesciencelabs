// ════════════════════════════════════════════════════════════════
// functions/pdf-gate.test.js
//
// The real PDF gate in index.js, loaded with stand-ins for Firebase (the
// in-memory Firestore in fake-firestore.js), the renderers and nodemailer:
//   - generateFormReport, generateComparisonReport and verifyActivePass
//     itself (index.js hands it to access-codes.js, whose redeem answers
//     has-access when it says yes) for each kind of caller: signed out, no
//     pass, a pass payment inside and outside 90 days, another product, an
//     admin grant, a Premium subscription, the admin; each pass and Premium
//     price in index.js on its own;
//   - the page's copies of the price lists and the 90-day pass in
//     shared/site.js match index.js's;
//   - a spent access-code credit unlocks the report for its own analysis
//     only, never the comparison;
//   - Compare reads the caller's own analyses; only the admin may name
//     another owner;
//   - parseReportInput's caps on images and the session name;
//   - one made-up JPEG frame goes through to the real renderer and lands in
//     the PDF (needs jspdf from npm install in functions/).
// Run with plain node:
//
//   node functions/pdf-gate.test.js
//
// All ids and values are made up. Never put real athlete data here (AGENTS.md).
// ════════════════════════════════════════════════════════════════
'use strict';
var Module = require('module');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var ff = require('./fake-firestore');

var failures = 0, checks = 0;
function ok(label, cond, extra) {
  checks++;
  if (!cond) { failures++; console.log('  FAIL ' + label + (extra !== undefined ? ': ' + JSON.stringify(extra) : '')); }
}
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}

// The gate's own constants, read from index.js so this file holds no uid or price.
var src = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
function constString(name) { var m = src.match(new RegExp('const ' + name + ' = "([^"]+)"')); return m ? m[1] : null; }
// Runs the declarations from one marker to the end of the statement at the
// other (comments and plain assignments only) and returns the named values.
function constants(text, from, to, names) {
  var a = text.indexOf(from), b = a === -1 ? -1 : text.indexOf(to, a);
  if (b === -1) return {};
  var ctx = {};
  vm.runInNewContext(text.slice(a, text.indexOf(';\n', b) + 1).replace(/^const /gm, 'var '), ctx);
  var out = {};
  names.forEach(function (n) { out[n] = ctx[n]; });
  return out;
}
var NAMES = ['ESFORMLAB_PASS_PRICE_IDS', 'COACHING_PREMIUM_PRICE_IDS', 'PASS_DURATION_SEC'];
var server = constants(src, 'const PASS_DURATION_SEC', 'const ESFORMLAB_PASS_PRICE_IDS', NAMES);
var ADMIN = constString('ADMIN_UID');
var PASS_PRICES = server.ESFORMLAB_PASS_PRICE_IDS || [];
var PREMIUM_PRICES = server.COACHING_PREMIUM_PRICE_IDS || [];
ok('index.js: admin uid and price ids found', !!ADMIN && PASS_PRICES.length > 0 && PREMIUM_PRICES.length > 0);

// The page's copies (shared/site.js) unlock the same prices for the same 90 days.
var site = constants(fs.readFileSync(path.join(__dirname, '..', 'shared', 'site.js'), 'utf8'),
  'var STRIPE_PASS_PRICE_ID', 'var PASS_DURATION_SEC', NAMES);
NAMES.forEach(function (n) {
  var norm = function (v) { return Array.isArray(v) ? v.slice().sort() : v; };
  ok('shared/site.js ' + n + ' is index.js\'s', server[n] !== undefined && JSON.stringify(norm(site[n])) === JSON.stringify(norm(server[n])));
});
eq('the pass lasts 90 days', server.PASS_DURATION_SEC, 90 * 24 * 3600);

// The real renderers when jspdf is installed; loaded before the stand-ins.
var real = null;
try {
  real = { report: require('./report-renderer').renderReport, comparison: require('./comparison-renderer').renderComparisonReport };
} catch (e) { real = null; }

var renders = [];        // [kind, input] per renderer call
var passThrough = false; // true: the stand-in hands the input on to the real renderer
var firestoreFn = function () { return ff.db; };
firestoreFn.Timestamp = ff.Timestamp;
firestoreFn.FieldValue = ff.FieldValue;
var fakes = {
  'firebase-admin': {
    initializeApp: function () {}, firestore: firestoreFn,
    auth: function () { return {}; }, storage: function () { return {}; },
  },
  'firebase-functions/v2/https': {
    onRequest: function (o, fn) { return fn || o; }, onCall: function (o, fn) { return fn || o; },
    HttpsError: function (c, m) { var e = new Error(m); e.code = c; return e; },
  },
  'firebase-functions/v2/firestore': {
    onDocumentWritten: function (o, fn) { return fn; }, onDocumentCreated: function (o, fn) { return fn; },
  },
  'firebase-functions/v2/scheduler': { onSchedule: function (o, fn) { return fn || o; } },
  './report-renderer': { renderReport: function (input) {
    renders.push(['form', input]);
    return passThrough && real ? real.report(input) : Buffer.from('%PDF-made-up');
  } },
  './comparison-renderer': { renderComparisonReport: function (input) {
    renders.push(['comparison', input]);
    return Buffer.from('%PDF-made-up');
  } },
  './garmin': {},
  './es-mcp': { esMcp: function () {} },
  nodemailer: { createTransport: function () { return { sendMail: async function () { throw new Error('no mail here'); } }; } },
};
var realLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(fakes, request)) return fakes[request];
  return realLoad.apply(this, arguments);
};
// The stand-ins stay in place to the end, so nothing here can reach Firebase.
var index = require('./index');
var ac = require('./access-codes');

var logged = [];
console.warn = console.error = function () { logged.push(Array.prototype.join.call(arguments, ' ')); };

var DAY = 24 * 3600;
function nowSec() { return Math.floor(Date.now() / 1000); }
function put(p, d) { ff.store.set(p, d); }
async function call(name, uid, data) {
  try { return { res: await index[name]({ auth: uid ? { uid: uid } : null, data: data }) }; }
  catch (e) { return { err: e }; }
}
function code(r) { return r.err ? r.err.code : 'allowed'; }

// A made-up analysis as the page's PDF request sends it.
function payload(over) {
  return Object.assign({
    selectedSex: 'female', noFront: true,
    phases: { l_foot: { metrics: { trunk: 7.5, leadKnee: 160.5, leadFoot: 0.21 }, sideView: true } },
    lastIssues: { overstriding: { detected: false, severity: null, measured: true }, torsoPosition: { detected: false, severity: null, measured: true } },
    images: {}, sessionName: 'Made-up session', sessionDate: '2026-12-01', tzOffsetMin: 0,
  }, over || {});
}
function putAnalyses(uid, name) {
  put('users/' + uid + '/analyses/a1', { name: name + ' A', date: '2026-11-01', sex: 'female', issues: {}, phases: {} });
  put('users/' + uid + '/analyses/a2', { name: name + ' B', date: '2026-12-01', sex: 'female', issues: {}, phases: {} });
}

// One caller through the three doors: the report PDF, the comparison PDF and
// verifyActivePass (via redeemAccessCode: has-access when it says yes, else
// the made-up code is wrong). report / comparison: true = allowed.
async function gate(label, uid, report, comparison) {
  if (uid) putAnalyses(uid, 'Own');
  var before = renders.length;
  var f = await call('generateFormReport', uid, payload());
  var c = await call('generateComparisonReport', uid, { idA: 'a1', idB: 'a2' });
  var refusal = uid ? 'permission-denied' : 'unauthenticated';
  eq(label + ': report', code(f), report ? 'allowed' : refusal);
  eq(label + ': comparison', code(c), comparison ? 'allowed' : refusal);
  if (report) ok(label + ': report is the PDF', f.res && f.res.pdfBase64 === Buffer.from('%PDF-made-up').toString('base64'));
  eq(label + ': renderer calls', renders.length - before, (report ? 1 : 0) + (comparison ? 1 : 0));
  if (uid) {
    var r = await call('redeemAccessCode', uid, { code: 'NO-SUCH-CODE' });
    eq(label + ': verifyActivePass', r.res && r.res.status, comparison ? 'has-access' : 'wrong');
  }
}

async function main() {
  var now = nowSec();
  console.log('who gets a PDF');
  eq('exported', [typeof index.generateFormReport, typeof index.generateComparisonReport, typeof index.redeemAccessCode], ['function', 'function', 'function']);
  await gate('signed out', null, false, false);
  await gate('no pass', 'u_free', false, false);
  put('users/u_plain', { name: 'Made-up Runner' });
  await gate('users doc, no grant', 'u_plain', false, false);

  // 1. Paid pass: succeeded, a pass price, under 90 days old. Every pass
  //    price in index.js, in each shape a payment doc carries it.
  for (var pi = 0; pi < PASS_PRICES.length; pi++) {
    var pp = PASS_PRICES[pi], pn = 'pass price ' + (pi + 1) + ' of ' + PASS_PRICES.length;
    put('customers/u_paid' + pi + '/payments/p1', { status: 'succeeded', items: [{ price: { id: pp } }], created: now - 10 * DAY });
    await gate(pn + ' paid 10 days ago', 'u_paid' + pi, true, true);
    put('customers/u_paidb' + pi + '/payments/p1', { status: 'succeeded', prices: [{ id: pp }], created: { seconds: now - 89 * DAY } });
    await gate(pn + ' paid 89 days ago (prices[], timestamp)', 'u_paidb' + pi, true, true);
    put('customers/u_paidc' + pi + '/payments/p1', { status: 'succeeded', items: [{ price: pp }], created: now - DAY });
    await gate(pn + ' paid yesterday (items[].price as text)', 'u_paidc' + pi, true, true);
    put('customers/u_old' + pi + '/payments/p1', { status: 'succeeded', items: [{ price: { id: pp } }], created: now - 90 * DAY - 1 });
    await gate(pn + ' paid 90 days + 1 s ago', 'u_old' + pi, false, false);
  }
  var PASS_PRICE = PASS_PRICES[0];
  put('customers/u_proc/payments/p1', { status: 'processing', items: [{ price: { id: PASS_PRICE } }], created: now - DAY });
  await gate('pass payment still processing', 'u_proc', false, false);
  put('customers/u_other/payments/p1', { status: 'succeeded', items: [{ price: { id: 'price_madeUpOtherProduct' } }], created: now - DAY });
  await gate('another product paid', 'u_other', false, false);
  put('customers/u_nodate/payments/p1', { status: 'succeeded', items: [{ price: PASS_PRICE }] });
  await gate('pass payment with no date', 'u_nodate', false, false);

  // 2. Admin grant.
  put('users/u_feat', { features: { esFormLab: true } });
  await gate('admin grant: features.esFormLab', 'u_feat', true, true);
  put('users/u_until', { formAnalyzerPassUntil: { seconds: now + 5 * DAY } });
  await gate('admin grant: formAnalyzerPassUntil ahead', 'u_until', true, true);
  put('users/u_lapsed', { formAnalyzerPassUntil: now - 1 });
  await gate('admin grant: formAnalyzerPassUntil passed', 'u_lapsed', false, false);
  put('users/u_flag', { features: { esFormLab: 'true' } });
  await gate('admin grant: a string is not true', 'u_flag', false, false);

  // 3. Premium (Full Access) coaching subscription: monthly or the 4-month
  //    block, every Premium price in index.js.
  for (var qi = 0; qi < PREMIUM_PRICES.length; qi++) {
    var qp = PREMIUM_PRICES[qi], qn = 'Premium price ' + (qi + 1) + ' of ' + PREMIUM_PRICES.length;
    put('customers/u_prem' + qi + '/subscriptions/s1', { status: 'active', items: [{ price: { id: qp } }] });
    await gate(qn + ' active', 'u_prem' + qi, true, true);
    put('customers/u_trial' + qi + '/subscriptions/s1', { status: 'trialing', prices: [{ id: qp }] });
    await gate(qn + ' trialing', 'u_trial' + qi, true, true);
  }
  var PREMIUM_PRICE = PREMIUM_PRICES[0];
  put('customers/u_due/subscriptions/s1', { status: 'past_due', items: [{ price: { id: PREMIUM_PRICE } }] });
  await gate('Premium past due', 'u_due', false, false);
  put('customers/u_std/subscriptions/s1', { status: 'active', items: [{ price: { id: 'price_madeUpStandardTier' } }] });
  await gate('another subscription', 'u_std', false, false);

  await gate('the admin', ADMIN, true, true);
  eq('no read failed (a refusal above is the gate, not a broken stand-in)', logged, []);

  // A spent access-code credit: the report of its own analysis, nothing else.
  console.log('credits');
  var fp = ac.fingerprintPayload(payload());
  var changed = payload({ phases: { l_foot: { metrics: { trunk: 7.5, leadKnee: 161.5, leadFoot: 0.21 }, sideView: true } } });
  ok('a changed number changes the fingerprint', ac.fingerprintPayload(changed) !== fp);
  put('accessCredits/MADEUP1__u_credit', { uid: 'u_credit', code: 'MADEUP1', spentAt: ff.Timestamp.now(), fingerprint: fp });
  await gate('spent credit, its analysis', 'u_credit', true, false);
  var r = await call('generateComparisonReport', 'u_credit', Object.assign(payload(), { idA: 'a1', idB: 'a2' }));
  eq('spent credit: no comparison, even sent with its analysis', code(r), 'permission-denied');
  r = await call('generateFormReport', 'u_credit', changed);
  eq('spent credit, numbers changed: refused', code(r), 'permission-denied');
  put('accessCredits/MADEUP2__u_unspent', { uid: 'u_unspent', code: 'MADEUP2', fingerprint: fp });
  r = await call('generateFormReport', 'u_unspent', payload());
  eq('credit not spent: refused', code(r), 'permission-denied');
  r = await call('generateFormReport', 'u_free', payload());
  eq("someone else's credit: refused", code(r), 'permission-denied');

  // Compare: the caller's own analyses; only the admin names another owner.
  console.log('Compare');
  putAnalyses('u_victim', 'Other');
  var before = renders.length;
  r = await call('generateComparisonReport', 'u_feat', { idA: 'a1', idB: 'a2', ownerUid: 'u_victim' });
  eq('ownerUid from a pass holder: own analyses', [code(r), renders[before] && renders[before][1].dA.name], ['allowed', 'Own A']);
  put('users/u_grant2', { features: { esFormLab: true } });
  r = await call('generateComparisonReport', 'u_grant2', { idA: 'a1', idB: 'a2', ownerUid: 'u_victim' });
  eq('ownerUid from a pass holder with no analyses: not found', code(r), 'not-found');
  before = renders.length;
  r = await call('generateComparisonReport', ADMIN, { idA: 'a1', idB: 'a2', ownerUid: 'u_victim' });
  eq('ownerUid from the admin: that owner', [code(r), renders[before] && renders[before][1].dA.name, renders[before] && renders[before][1].dB.name], ['allowed', 'Other A', 'Other B']);
  eq('the same analysis twice: refused', code(await call('generateComparisonReport', 'u_feat', { idA: 'a1', idB: 'a1' })), 'invalid-argument');
  eq('one id missing: refused', code(await call('generateComparisonReport', 'u_feat', { idA: 'a1' })), 'invalid-argument');

  // parseReportInput: what reaches the renderer.
  console.log('payload caps');
  async function sent(over) {
    var n = renders.length;
    var res = await call('generateFormReport', 'u_feat', payload(over));
    return { res: res, input: renders.length > n ? renders[renders.length - 1][1] : null };
  }
  var tiny = 'data:image/jpeg;base64,AAAA'; // labelled JPEG, but not JPEG bytes
  // A made-up 16x9 solid gray JPEG.
  var JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAJABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwAoooqyD//Z';
  // Every phase key the PDF draws reaches the renderer; any other key is left out
  // (functions/report-images.js, through parseReportInput).
  var PHASE_KEYS = ['l_foot', 'r_foot', 'l_toe', 'r_toe', 'mid', 'mid_front_l', 'mid_front_r', 'mid_back_l', 'mid_back_r'];
  var many = { k01: JPEG, k02: JPEG };
  PHASE_KEYS.forEach(function (k) { many[k] = JPEG; });
  var s = await sent({ images: many });
  eq('every phase key reaches the renderer, other keys do not', s.input && Object.keys(s.input.images).sort(), PHASE_KEYS.slice().sort());
  // Padding a JPEG with whole base64 groups keeps it a JPEG; 399,999 characters is
  // the longest whole-base64 data URL under the 400,000 cap.
  var atCap = JPEG + 'A'.repeat(399999 - JPEG.length);
  s = await sent({ images: { l_foot: atCap, r_foot: atCap + 'AAAA' } });
  eq('a JPEG of 399,999 characters is kept, one of 400,003 is dropped', s.input && Object.keys(s.input.images), ['l_foot']);
  s = await sent({ images: { l_foot: JPEG, r_foot: JPEG.replace('image/jpeg', 'image/png'), l_toe: 'javascript:alert(1)', r_toe: 42, mid: tiny } });
  eq('only JPEG data URLs whose bytes are a JPEG', s.input && Object.keys(s.input.images), ['l_foot']);
  var dropped = [];
  for (var j = 0; j < 12; j++) dropped.push(JPEG);
  s = await sent({ images: Object.assign({}, dropped, { l_foot: JPEG }) });
  eq('frames under keys the PDF does not draw are dropped', s.input && Object.keys(s.input.images), ['l_foot']);
  var name120 = 'Long ' + 'n'.repeat(115);
  s = await sent({ sessionName: '  ' + name120 + '  ' });
  eq('a session name of 120 characters is kept, trimmed', s.input && s.input.sessionName, name120);
  ok('... and names the file', s.res.res && s.res.res.filename.indexOf('esformlab-report-long-nnn') === 0, s.res.res && s.res.res.filename);
  s = await sent({ sessionName: name120 + 'n' });
  eq('121 characters: cut to 120 (cleanTitle)', s.input && s.input.sessionName, name120);
  ok('... and the file is still named by it', s.res.res && s.res.res.filename.indexOf('esformlab-report-long-nnn') === 0 && /-2026-12-01\.pdf$/.test(s.res.res.filename), s.res.res && s.res.res.filename);
  s = await sent({ sessionName: { toString: null } });
  eq('a session name that is not text: dropped', s.input && s.input.sessionName, '');
  before = renders.length;
  r = await call('generateFormReport', 'u_feat', payload({ lastIssues: null }));
  eq('no analysis: refused, nothing rendered', [code(r), renders.length - before], ['invalid-argument', 0]);

  // A captured frame through the real renderer.
  console.log('a frame in the PDF');
  if (!real) {
    console.log('the captured frame in the PDF -- SKIPPED: run npm install in functions/ to render it');
  } else {
    var count = function (t, needle) { return t.split(needle).length - 1; };
    passThrough = true;
    var none = await call('generateFormReport', 'u_feat', payload());
    var one = await call('generateFormReport', 'u_feat', payload({ images: { l_foot: JPEG } }));
    var bad = await call('generateFormReport', 'u_feat', payload({ images: { l_foot: JPEG, r_foot: tiny } }));
    passThrough = false;
    // The PDFs are compressed: the text is the file plus every stream that
    // inflates (the frame's JPEG stream does not, and is left out).
    var zlib = require('zlib');
    var pdfText = function (res) {
      if (!res) return '';
      var raw = Buffer.from(res.pdfBase64, 'base64').toString('latin1'), parts = [raw], re = /\bstream\r?\n([^]*?)\r?\nendstream/g, m;
      while ((m = re.exec(raw))) {
        try { parts.push(zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1')); } catch (e) { /* not deflated */ }
      }
      return parts.join('\n');
    };
    var t0 = pdfText(none.res), t1 = pdfText(one.res), t2 = pdfText(bad.res);
    ok('no frame: no Captured frames page', t0.indexOf('%PDF') === 0 && t0.indexOf('(Captured frames)') === -1, none.err && none.err.code);
    ok('one frame: a Captured frames page', t1.indexOf('(Captured frames)') !== -1, one.err && one.err.code);
    eq('one frame: one image more than the logos', count(t1, '/Subtype /Image') - count(t0, '/Subtype /Image'), 1);
    ok('one frame: the 16x9 JPEG itself', /\/Width 16\s*\/Height 9[\s\S]{0,200}\/DCTDecode/.test(t1) || /\/DCTDecode[\s\S]{0,200}\/Width 16\s*\/Height 9/.test(t1));
    ok('an unreadable frame beside it: still a PDF, with the good frame', t2.indexOf('(Captured frames)') !== -1 && /\/Width 16\s*\/Height 9/.test(t2), bad.err && bad.err.code);
  }

  console.log('\npdf-gate: ' + (checks - failures) + ' of ' + checks + ' checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch(function (e) { console.log('  FAIL threw: ' + (e && e.stack || e)); process.exit(1); });
