// ════════════════════════════════════════════════════════════════
// shared/pass-prices.test.js
//
// The page and the server decide "has a pass" from their own copies of the
// same prices. shared/site.js sells the esFormLab pass and unlocks the report
// on screen; functions/index.js (verifyActivePass) gates the PDFs;
// coaching/index.html shows the coaching tier. This suite pins that:
//   - the pass price IDs, the Full Access (Premium) and Standard coaching
//     price IDs, the in-person lactate test price and the 90-day pass length
//     are the same in every copy, and the price checkout sells is one the
//     server counts as a pass;
//   - the price-ID readers (site.js collectPriceIds, index.js extractPriceIds,
//     coaching/index.html extractSubPriceIds) read the same doc shapes and
//     never throw on a null line item.
// The declarations are cut out of each file and evaluated in a vm, so the
// values are the files' own. Run with plain node:
//
//   node shared/pass-prices.test.js
//
// Nothing reaches the network. The payment docs below are made up.
// ════════════════════════════════════════════════════════════════
'use strict';
var fs = require('fs'), vm = require('vm'), path = require('path');
var ROOT = path.join(__dirname, '..');
function read(f) { return fs.readFileSync(path.join(ROOT, f), 'utf8'); }
var SITE = read('shared/site.js');
var SERVER = read('functions/index.js');
var COACH = read('coaching/index.html');

var checks = 0, failures = 0;
function eq(name, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + name + ': got ' + g + ', want ' + w); }
}
function ok(name, cond) { checks++; if (!cond) { failures++; console.log('  FAIL ' + name); } }

// One file's declarations, evaluated in order in a fresh context.
// decl(kw, name): from "kw name =" to the first ";" after it (the literals
// here hold no ";"). fn(name): from "function name(" to the first line that
// is only "}". get(name) reads a binding back out.
function loader(src, label) {
  var ctx = vm.createContext({});
  function cut(start, end, what) {
    var a = src.indexOf(start);
    if (a === -1) throw new Error(label + ': no ' + what);
    var b = src.indexOf(end, a);
    if (b === -1) throw new Error(label + ': ' + what + ' has no end');
    return src.slice(a, b + end.length);
  }
  return {
    decl: function (kw, name) { vm.runInContext(cut(kw + ' ' + name + ' ', ';', name), ctx); },
    fn: function (name) { vm.runInContext(cut('function ' + name + '(', '\n}\n', name), ctx); },
    get: function (name) { return vm.runInContext(name, ctx); }
  };
}

var site = loader(SITE, 'shared/site.js');
['STRIPE_PASS_PRICE_ID', 'ESFORMLAB_PASS_PRICE_IDS',
 'COACHING_PREMIUM_PRICE_ID', 'COACHING_STANDARD_PRICE_ID',
 'COACHING_PREMIUM_BLOCK_PRICE_ID', 'COACHING_STANDARD_BLOCK_PRICE_ID',
 'COACHING_PREMIUM_PRICE_IDS', 'COACHING_STANDARD_PRICE_IDS',
 'PASS_DURATION_SEC', 'METLAB_INPERSON_PRICE_ID'].forEach(function (n) { site.decl('var', n); });
site.fn('collectPriceIds');

var server = loader(SERVER, 'functions/index.js');
['PASS_DURATION_SEC', 'COACHING_PREMIUM_PRICE_IDS', 'ESFORMLAB_PASS_PRICE_IDS',
 'METLAB_INPERSON_PRICE_ID', 'COACHING_PRICE_IDS'].forEach(function (n) { server.decl('const', n); });
server.fn('extractPriceIds');

var coach = loader(COACH, 'coaching/index.html');
['COACHING_STANDARD_PRICE_ID', 'COACHING_PREMIUM_PRICE_ID',
 'COACHING_STANDARD_BLOCK_PRICE_ID', 'COACHING_PREMIUM_BLOCK_PRICE_ID',
 'COACHING_PREMIUM_PRICE_IDS', 'COACHING_STANDARD_PRICE_IDS'].forEach(function (n) { coach.decl('const', n); });
coach.fn('extractSubPriceIds');

function sorted(a) { return Array.prototype.slice.call(a).sort(); }
function isPriceList(a) {
  return Array.isArray(a) && a.length > 0 && a.every(function (id) { return /^price_\w+$/.test(id); })
    && a.filter(function (id, i) { return a.indexOf(id) === i; }).length === a.length;
}

console.log('the 90-day pass');
var DAYS_90 = 90 * 24 * 60 * 60;
eq('site.js PASS_DURATION_SEC is 90 days', site.get('PASS_DURATION_SEC'), DAYS_90);
eq('index.js PASS_DURATION_SEC is 90 days', server.get('PASS_DURATION_SEC'), DAYS_90);
ok('site.js pass list is price ids', isPriceList(site.get('ESFORMLAB_PASS_PRICE_IDS')));
ok('index.js pass list is price ids', isPriceList(server.get('ESFORMLAB_PASS_PRICE_IDS')));
eq('pass price ids: site.js = index.js', sorted(site.get('ESFORMLAB_PASS_PRICE_IDS')), sorted(server.get('ESFORMLAB_PASS_PRICE_IDS')));
ok('the price checkout sells is a pass to the server',
  server.get('ESFORMLAB_PASS_PRICE_IDS').indexOf(site.get('STRIPE_PASS_PRICE_ID')) !== -1);
ok('startPassCheckout sells STRIPE_PASS_PRICE_ID', SITE.indexOf("startCheckout('formlab-pass', STRIPE_PASS_PRICE_ID,") !== -1);

console.log('Full Access and Standard coaching');
var premium = site.get('COACHING_PREMIUM_PRICE_IDS'), standard = site.get('COACHING_STANDARD_PRICE_IDS');
ok('site.js Full Access list is price ids', isPriceList(premium));
ok('site.js Standard list is price ids', isPriceList(standard));
eq('Full Access ids: site.js = index.js', sorted(premium), sorted(server.get('COACHING_PREMIUM_PRICE_IDS')));
eq('Full Access ids: site.js = coaching/index.html', sorted(premium), sorted(coach.get('COACHING_PREMIUM_PRICE_IDS')));
eq('Standard ids: site.js = coaching/index.html', sorted(standard), sorted(coach.get('COACHING_STANDARD_PRICE_IDS')));
['COACHING_PREMIUM_PRICE_ID', 'COACHING_STANDARD_PRICE_ID', 'COACHING_PREMIUM_BLOCK_PRICE_ID', 'COACHING_STANDARD_BLOCK_PRICE_ID'].forEach(function (n) {
  eq(n + ': site.js = coaching/index.html', site.get(n), coach.get(n));
});
ok('no price is both Full Access and Standard', premium.every(function (id) { return standard.indexOf(id) === -1; }));
ok('the pass is not a coaching price', site.get('ESFORMLAB_PASS_PRICE_IDS').every(function (id) {
  return premium.indexOf(id) === -1 && standard.indexOf(id) === -1;
}));
var plans = server.get('COACHING_PRICE_IDS');
function tier(t) { return Object.keys(plans).filter(function (id) { return plans[id].tier === t; }).sort(); }
eq('index.js COACHING_PRICE_IDS: Full Access = the Full Access ids', tier('Full Access'), sorted(premium));
eq('index.js COACHING_PRICE_IDS: Standard = the Standard ids', tier('Standard'), sorted(standard));
eq('index.js COACHING_PRICE_IDS has no other tier', Object.keys(plans).length, premium.length + standard.length);

console.log('in-person lactate test');
eq('METLAB_INPERSON_PRICE_ID: site.js = index.js', site.get('METLAB_INPERSON_PRICE_ID'), server.get('METLAB_INPERSON_PRICE_ID'));

console.log('the price-id readers agree');
var readers = {
  'site.js collectPriceIds': site.get('collectPriceIds'),
  'index.js extractPriceIds': server.get('extractPriceIds'),
  'coaching extractSubPriceIds': coach.get('extractSubPriceIds')
};
var docs = [
  ['line item with a price object', { items: [{ price: { id: 'price_A' } }] }, ['price_A']],
  ['line item with a price id', { items: [{ price: 'price_A' }] }, ['price_A']],
  ['prices[] references', { prices: [{ id: 'price_A' }, { id: 'price_B' }] }, ['price_A', 'price_B']],
  ['both, line items first', { items: [{ price: { id: 'price_A' } }], prices: [{ id: 'price_B' }] }, ['price_A', 'price_B']],
  ['a null line item is skipped', { items: [null, { price: { id: 'price_A' } }] }, ['price_A']],
  ['line items with no price', { items: [{}, { price: null }, { price: { id: 7 } }] }, []],
  ['a null price reference', { prices: [null, { id: 'price_B' }] }, ['price_B']],
  ['prices[] as bare strings: not read', { prices: ['price_A'] }, []],
  ['a price on the doc itself: not read', { price: 'price_A' }, []],
  ['items not a list', { items: 'price_A', prices: { id: 'price_B' } }, []],
  ['an empty doc', {}, []]
];
docs.forEach(function (d) {
  Object.keys(readers).forEach(function (r) {
    var got;
    try { got = readers[r](d[1]); } catch (e) { got = 'threw ' + e.name; }
    eq(r + ': ' + d[0], got, d[2]);
  });
});

console.log('the pass checks use them');
var watchers = SITE.slice(SITE.indexOf('function attachPassWatchers'), SITE.indexOf('function detachPassWatchers'));
eq('payments and subscriptions both read collectPriceIds', (watchers.match(/= collectPriceIds\((p|sub)\);/g) || []).length, 2);
ok('site.js has no second payment reader', SITE.indexOf('paymentPriceIds') === -1);
var verify = SERVER.slice(SERVER.indexOf('async function verifyActivePass'), SERVER.indexOf('accessCodes.setFullAccessCheck'));
ok('verifyActivePass counts a pass by ESFORMLAB_PASS_PRICE_IDS', verify.indexOf('extractPriceIds(p).some((id) => ESFORMLAB_PASS_PRICE_IDS.includes(id))') !== -1);
ok('... within PASS_DURATION_SEC', verify.indexOf('< PASS_DURATION_SEC') !== -1);
ok('... and Full Access by COACHING_PREMIUM_PRICE_IDS', verify.indexOf('extractPriceIds(sub).some((id) => COACHING_PREMIUM_PRICE_IDS.includes(id))') !== -1);

console.log('pass-prices: ' + (checks - failures) + '/' + checks + ' checks passed');
if (failures) process.exit(1);
