// ════════════════════════════════════════════════════════════════
// courses/lib/sheet.js
//
// The arithmetic behind a lesson's spreadsheet (docs/courses.md, "Sheet"):
// a workbook of named tabs, each a grid of what was typed, and the values its
// formulas give. Formulas read like Excel's: =B2*9.81, =(C2+C3)/2*(A3-A2),
// =SUM(D2:D48), $ to keep a column or row fixed when a formula is filled,
// 'Step rate'!B2 or Curve!B2 for a cell on another tab, B:B for a whole column.
//
//   colName(c), colIndex(letters), addr(r, c), parseAddr(text)   0-based r, c
//   numText(text)               -> the number typed, or null ("1,234", "5%", "-.5")
//   classify(raw)               -> { kind: 'blank'|'number'|'text'|'formula', value, src }
//   parse(src)                  -> { ast } | { error, at }   (src: without the "=")
//   compute(book)               -> { values[tab][r][c], names, ctx }
//   evalIn(result, tab, src)    -> the value of a formula typed outside the grid
//   shift(src, dr, dc)          -> the formula moved dr rows and dc columns
//   normalize(src), complete(src), toggleAbs(src, caret)  tidying while typing
//   fill(cells, from, to), copyDown(cells, sel), fillExtent(cells, sel)
//                               -> [{ r, c, raw }]: what a fill writes
//   parsePaste(text)            -> rows of cells from Excel, Sheets, a CSV or a digitizer
//   display(value), general(x)  -> the text a cell shows
//   explain(value, tab, names)  -> why a cell shows an error, in plain words
//   pairs(result, tab, cx, cy)  -> { rows: [[x, y]], rowIndex, skipped } where both are numbers
//   toCsv(result, tab), used(cells), trim(cells)
//
// A book is { tabs: [{ name, cells: [[raw, ...], ...] }] }, raw being what was
// typed. Values: a number, a string, a boolean, null for an empty cell, or an
// error { error: '#DIV/0!', why, from: { t, r, c } }, from being the cell
// where the error began when it was passed on. Formulas are worked out in the order
// their inputs allow (no recursion, so a 1,000-row running total is fine);
// a formula that needs itself, directly or through others, is #CIRC!.
//
// Pure. Browser: window.CourseSheet. Node: require('./sheet.js').
// Tested by courses/sheet.test.js.
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var MAX_COLS = 26, MAX_ROWS = 1000, MAX_CELL = 2000;

function err(code, why, from) {
  var e = { error: code };
  if (why) e.why = why;
  if (from) e.from = from;
  return e;
}
function isErr(v) { return v !== null && typeof v === 'object' && typeof v.error === 'string'; }
function isRange(v) { return v !== null && typeof v === 'object' && v.range === true; }

// ── addresses ─────────────────────────────────────────────────────
function colName(c) {
  var s = '';
  for (var n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}
function colIndex(letters) {
  var n = 0, s = String(letters).toUpperCase();
  for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
  return n - 1;
}
function addr(r, c) { return colName(c) + (r + 1); }
function parseAddr(text) {
  var m = /^\s*\$?([A-Za-z]{1,3})\$?(\d{1,7})\s*$/.exec(text || '');
  if (!m) return null;
  var r = Number(m[2]) - 1, c = colIndex(m[1]);
  return r >= 0 && r < MAX_ROWS && c >= 0 && c < MAX_COLS ? { r: r, c: c } : null;
}

// ── what a cell holds ─────────────────────────────────────────────
function numText(text) {
  var s = String(text == null ? '' : text).trim().replace(/^[−–]/, '-');
  var pct = /%$/.test(s);
  if (pct) s = s.slice(0, -1).trim();
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return null;
  var v = Number(s);
  if (!isFinite(v)) return null;
  return pct ? v / 100 : v;
}
function classify(raw) {
  var s = raw == null ? '' : String(raw);
  if (!s.trim()) return { kind: 'blank', value: null };
  if (s.charAt(0) === '=' && s.length > 1) return { kind: 'formula', src: s.slice(1) };
  if (s.charAt(0) === "'") return { kind: 'text', value: s.slice(1) };
  var n = numText(s);
  if (n !== null) return { kind: 'number', value: n };
  return { kind: 'text', value: s };
}

// ── reading a formula ─────────────────────────────────────────────
var CELL = '(\\$?)([A-Za-z]{1,3})(\\$?)(\\d{1,7})';
var END = '(?![A-Za-z0-9_.(!])';
var RE_RANGE = new RegExp('^' + CELL + ':' + CELL + END);
var RE_CELL = new RegExp('^' + CELL + END);
var RE_COLS = new RegExp('^(\\$?)([A-Za-z]{1,3}):(\\$?)([A-Za-z]{1,3})' + END);
var RE_SHEET = /^(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_]*))!/;
var RE_NUM = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/;
var RE_NAME = /^[A-Za-z_][A-Za-z0-9_.]*/;
var RE_ERRLIT = /^#(?:DIV\/0!|VALUE!|REF!|NAME\?|N\/A|NUM!|CIRC!|ERROR!)/i;
var RE_OP = /^(?:<=|>=|<>|[-+*/^&%=<>(),;:])/;
var CMP = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1 };

function cellTok(m, o) { return { ac: !!m[o], c: colIndex(m[o + 1]), ar: !!m[o + 2], r: Number(m[o + 3]) - 1 }; }

function tokenize(s) {
  var out = [], i = 0, m;
  while (i < s.length) {
    var ch = s.charAt(i);
    if (/\s/.test(ch)) { i++; continue; }
    var rest = s.slice(i), at = i, sheet = null, pre = '', tok = null;
    if ((m = RE_SHEET.exec(rest)) && (RE_RANGE.test(rest.slice(m[0].length)) || RE_CELL.test(rest.slice(m[0].length)) || RE_COLS.test(rest.slice(m[0].length)))) {
      sheet = m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2];
      pre = m[0];
      rest = rest.slice(pre.length);
    }
    if ((m = RE_RANGE.exec(rest))) tok = { k: 'range', a: cellTok(m, 1), b: cellTok(m, 5) };
    else if ((m = RE_COLS.exec(rest))) tok = { k: 'cols', a1: !!m[1], c1: colIndex(m[2]), a2: !!m[3], c2: colIndex(m[4]) };
    else if ((m = RE_CELL.exec(rest))) tok = { k: 'cell', ref: cellTok(m, 1) };
    if (tok) {
      tok.sheet = sheet; tok.pre = pre; tok.at = at; tok.len = pre.length + m[0].length;
    } else if ((m = RE_NUM.exec(rest))) {
      tok = { k: 'num', v: Number(m[0]), at: at, len: m[0].length };
    } else if (ch === '"') {
      var j = i + 1, val = '';
      for (;;) {
        if (j >= s.length) return { error: 'text in quotes needs its closing "', at: i };
        if (s.charAt(j) === '"') { if (s.charAt(j + 1) === '"') { val += '"'; j += 2; continue; } break; }
        val += s.charAt(j++);
      }
      tok = { k: 'str', v: val, at: at, len: j + 1 - i };
    } else if ((m = RE_ERRLIT.exec(rest))) {
      tok = { k: 'errlit', v: m[0].toUpperCase(), at: at, len: m[0].length };
    } else if ((m = RE_NAME.exec(rest))) {
      tok = { k: 'name', v: m[0], at: at, len: m[0].length };
    } else if ((m = RE_OP.exec(rest))) {
      tok = { k: 'op', v: m[0], at: at, len: m[0].length };
    } else {
      return { error: 'there’s a "' + ch + '" it can’t read', at: i };
    }
    out.push(tok);
    i = at + tok.len;
  }
  out.push({ k: 'end', v: '', at: s.length, len: 0 });
  return { tokens: out };
}

function arity(name, def) {
  if (def.min === def.max) return name + ' takes ' + (def.min === 0 ? 'no inputs' : def.min === 1 ? '1 input' : def.min + ' inputs');
  if (def.max === Infinity) return name + ' takes at least ' + def.min + (def.min === 1 ? ' input' : ' inputs');
  return name + ' takes ' + def.min + (def.max === def.min + 1 ? ' or ' : ' to ') + def.max + ' inputs';
}

// src without the leading "=" -> { ast } or { error, at }
var CACHE = new Map();
function parse(src) {
  if (typeof src !== 'string' || !src.trim()) return { error: 'there’s nothing after the "="', at: 0 };
  if (src.length > MAX_CELL) return { error: 'it’s longer than ' + MAX_CELL + ' characters', at: MAX_CELL };
  if (CACHE.has(src)) return CACHE.get(src);
  var res = parseNow(src);
  if (CACHE.size > 5000) CACHE.clear();
  CACHE.set(src, res);
  return res;
}
function parseNow(src) {
  var tk = tokenize(src);
  if (tk.error) return tk;
  var t = tk.tokens, i = 0;
  function isOp(v) { return t[i].k === 'op' && t[i].v === v; }
  function what(tok) { return tok.k === 'end' ? 'the end' : '"' + src.substr(tok.at, tok.len) + '"'; }
  function fail(msg, tok) { var e = new Error(msg); e.at = (tok || t[i]).at; e.sheetParse = true; throw e; }
  function compare() {
    var a = concat();
    while (t[i].k === 'op' && CMP[t[i].v]) { var op = t[i++].v; a = { t: 'bin', op: op, a: a, b: concat() }; }
    return a;
  }
  function concat() { var a = add(); while (isOp('&')) { i++; a = { t: 'bin', op: '&', a: a, b: add() }; } return a; }
  function add() { var a = mul(); while (isOp('+') || isOp('-')) { var op = t[i++].v; a = { t: 'bin', op: op, a: a, b: mul() }; } return a; }
  function mul() { var a = pow(); while (isOp('*') || isOp('/')) { var op = t[i++].v; a = { t: 'bin', op: op, a: a, b: pow() }; } return a; }
  // Excel's order: a leading minus binds tightest (-2^2 is 4), then %, then ^ (left to right).
  function pow() { var a = pct(); while (isOp('^')) { i++; a = { t: 'bin', op: '^', a: a, b: pct() }; } return a; }
  function pct() { var a = unary(); while (isOp('%')) { i++; a = { t: 'pct', a: a }; } return a; }
  function unary() {
    if (isOp('-')) { i++; return { t: 'neg', a: unary() }; }
    if (isOp('+')) { i++; return unary(); }
    return atom();
  }
  function atom() {
    var tok = t[i];
    switch (tok.k) {
    case 'num': i++; return { t: 'num', v: tok.v };
    case 'str': i++; return { t: 'str', v: tok.v };
    case 'errlit': i++; return { t: 'err', v: tok.v };
    case 'cell': i++; return { t: 'ref', sheet: tok.sheet, r: tok.ref.r, c: tok.ref.c };
    case 'range': i++; return { t: 'range', sheet: tok.sheet,
      r1: Math.min(tok.a.r, tok.b.r), r2: Math.max(tok.a.r, tok.b.r), c1: Math.min(tok.a.c, tok.b.c), c2: Math.max(tok.a.c, tok.b.c) };
    case 'cols': i++; return { t: 'range', sheet: tok.sheet, r1: 0, r2: -1, c1: Math.min(tok.c1, tok.c2), c2: Math.max(tok.c1, tok.c2) };
    case 'name':
      i++;
      var up = tok.v.toUpperCase();
      if (isOp('(')) {
        i++;
        var args = [];
        if (isOp(')')) i++;
        else {
          for (;;) {
            if (isOp(',') || isOp(';') || isOp(')')) args.push({ t: 'blank' });
            else args.push(compare());
            if (isOp(',') || isOp(';')) { i++; continue; }
            if (isOp(')')) { i++; break; }
            fail(t[i].k === 'end' ? 'a "(" needs its ")"' : 'it can’t read ' + what(t[i]) + ' there: put a comma between inputs');
          }
        }
        var def = FN[up];
        if (def && (args.length < def.min || args.length > def.max)) fail(arity(up, def), tok);
        return { t: 'call', fn: up, args: args };
      }
      if (up === 'TRUE' || up === 'FALSE') return { t: 'bool', v: up === 'TRUE' };
      return { t: 'name', v: tok.v };
    case 'op':
      if (tok.v === '(') {
        i++;
        var e = compare();
        if (!isOp(')')) fail(t[i].k === 'end' ? 'a "(" needs its ")"' : 'it can’t read ' + what(t[i]) + ' there');
        i++;
        return e;
      }
    }
    fail(tok.k === 'end' ? 'it stops before the formula is finished' : 'it can’t read ' + what(tok) + ' there');
  }
  try {
    var ast = compare();
    if (t[i].k !== 'end') fail(isOp(')') ? 'there’s a ")" with no "(" before it' : 'it can’t read ' + what(t[i]) + ' there');
    return { ast: ast };
  } catch (e) {
    if (e.sheetParse) return { error: e.message, at: e.at };
    throw e;
  }
}

// Every cell and range a formula reads.
function visit(n, onRef, onRange) {
  if (!n) return;
  if (n.t === 'ref') onRef(n);
  else if (n.t === 'range') onRange(n);
  else if (n.t === 'call') n.args.forEach(function (a) { visit(a, onRef, onRange); });
  else { visit(n.a, onRef, onRange); visit(n.b, onRef, onRange); }
}

// ── values ────────────────────────────────────────────────────────
function rank(v) { return typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2; }
// Excel's order: numbers, then text (case ignored), then TRUE and FALSE. An
// empty cell is 0, "" or FALSE, whichever it's compared with.
function cmpValues(a, b) {
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  var ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 1) { var x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
  var p = Number(a), q = Number(b);
  return p < q ? -1 : p > q ? 1 : 0;
}
function toText(v) {
  if (v === null) return '';
  if (typeof v === 'number') return String(Number(v.toPrecision(15)));
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}
function cellAt(X, tab, r, c) {
  var row = X.values[tab] && X.values[tab][r];
  var v = row ? row[c] : undefined;
  return v === undefined ? null : v;
}
function scalar(X, v) {
  if (!isRange(v)) return v;
  if (v.r1 === v.r2 && v.c1 === v.c2) return cellAt(X, v.tab, v.r1, v.c1);
  return err('#VALUE!', 'range');
}
function num(v) {
  if (v === null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') { var n = numText(v); return n === null ? err('#VALUE!', 'text:' + v) : n; }
  if (isRange(v)) return err('#VALUE!', 'range');
  return v;
}
function truth(v) {
  if (v === null) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    if (/^true$/i.test(v)) return true;
    if (/^false$/i.test(v)) return false;
    return err('#VALUE!', 'text:' + v);
  }
  return v;
}
function finish(v, X, keepBlank) {
  if (isRange(v)) v = scalar(X, v);
  if (v === null) return keepBlank ? null : 0;
  if (typeof v === 'number' && !isFinite(v)) return err('#NUM!');
  return v;
}
function tabOf(X, sheet, here) {
  if (sheet === null || sheet === undefined) return here;
  var k = X.names[String(sheet).toLowerCase()];
  return k === undefined ? -1 : k;
}
function quoteTab(name) { return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : "'" + String(name).replace(/'/g, "''") + "'"; }

function evalNode(n, X, here) {
  switch (n.t) {
  case 'num': case 'str': case 'bool': return n.v;
  case 'blank': return null;
  case 'err': return err(n.v);
  case 'name': return err('#NAME?', 'name:' + n.v);
  case 'ref': {
    var tk = tabOf(X, n.sheet, here);
    if (tk < 0) return err('#REF!', 'tab:' + n.sheet);
    if (n.r < 0 || n.c < 0 || n.r >= MAX_ROWS || n.c >= MAX_COLS) return err('#REF!', 'far');
    var v = cellAt(X, tk, n.r, n.c);
    return isErr(v) ? err(v.error, v.why, v.from || { t: tk, r: n.r, c: n.c }) : v;
  }
  case 'range': {
    var tr = tabOf(X, n.sheet, here);
    if (tr < 0) return err('#REF!', 'tab:' + n.sheet);
    var r2 = n.r2 < 0 ? (X.values[tr] || []).length - 1 : n.r2;
    if (r2 >= MAX_ROWS || n.c2 >= MAX_COLS) return err('#REF!', 'far');
    return { range: true, tab: tr, r1: n.r1, r2: r2, c1: n.c1, c2: n.c2 };
  }
  case 'neg': { var a = num(scalar(X, evalNode(n.a, X, here))); return isErr(a) ? a : -a; }
  case 'pct': { var p = num(scalar(X, evalNode(n.a, X, here))); return isErr(p) ? p : p / 100; }
  case 'bin': return binary(n.op, scalar(X, evalNode(n.a, X, here)), scalar(X, evalNode(n.b, X, here)));
  case 'call': return call(n, X, here);
  }
  return err('#ERROR!');
}
function binary(op, a, b) {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  if (op === '&') return toText(a) + toText(b);
  if (CMP[op]) {
    var k = cmpValues(a, b);
    return op === '=' ? k === 0 : op === '<>' ? k !== 0 : op === '<' ? k < 0 : op === '>' ? k > 0 : op === '<=' ? k <= 0 : k >= 0;
  }
  var x = num(a); if (isErr(x)) return x;
  var y = num(b); if (isErr(y)) return y;
  switch (op) {
  case '+': return x + y;
  case '-': return x - y;
  case '*': return x * y;
  case '/': return y === 0 ? err('#DIV/0!') : x / y;
  case '^': { if (x === 0 && y === 0) return err('#NUM!'); var p = Math.pow(x, y); return isFinite(p) ? p : err('#NUM!'); }
  }
  return err('#ERROR!');
}

// ── functions ─────────────────────────────────────────────────────
function each(X, rg, fn) {
  for (var r = rg.r1; r <= rg.r2; r++) {
    var row = X.values[rg.tab] && X.values[rg.tab][r];
    for (var c = rg.c1; c <= rg.c2; c++) {
      var v = row ? row[c] : undefined;
      if (fn(v === undefined ? null : v, r - rg.r1, c - rg.c1) === false) return;
    }
  }
}
// The numbers in a list of inputs, as SUM reads them: in a range, numbers
// only; typed in, a number, TRUE or FALSE, or text that reads as a number.
function numbers(X, args) {
  var out = [], bad = null;
  for (var i = 0; i < args.length && !bad; i++) {
    var a = args[i];
    if (isRange(a)) each(X, a, function (v) { if (isErr(v)) { bad = v; return false; } if (typeof v === 'number') out.push(v); });
    else if (isErr(a)) bad = a;
    else if (a !== null) { var n = num(a); if (isErr(n)) bad = n; else out.push(n); }
  }
  return bad || out;
}
function list(X, a) {
  if (isRange(a)) { var v = []; each(X, a, function (x) { v.push(x); }); return { v: v, h: a.r2 - a.r1 + 1, w: a.c2 - a.c1 + 1 }; }
  return { v: [a], h: 1, w: 1 };
}
function xy(X, ys, xs) {
  if (isErr(ys)) return ys;
  if (isErr(xs)) return xs;
  var a = list(X, ys), b = list(X, xs);
  if (a.v.length !== b.v.length) return err('#N/A', 'size');
  var px = [], py = [];
  for (var i = 0; i < a.v.length; i++) {
    var y = a.v[i], x = b.v[i];
    if (isErr(y)) return y;
    if (isErr(x)) return x;
    if (typeof y === 'number' && typeof x === 'number') { px.push(x); py.push(y); }
  }
  var n = px.length;
  if (n < 2) return err('#DIV/0!', 'fit');
  var mx = 0, my = 0;
  for (var k = 0; k < n; k++) { mx += px[k]; my += py[k]; }
  mx /= n; my /= n;
  var sxx = 0, sxy = 0;
  for (k = 0; k < n; k++) { sxx += (px[k] - mx) * (px[k] - mx); sxy += (px[k] - mx) * (py[k] - my); }
  if (sxx === 0) return err('#DIV/0!', 'fit');
  var slope = sxy / sxx;
  return { slope: slope, intercept: my - slope * mx };
}
function criterion(c) {
  if (typeof c === 'number') return function (v) { return typeof v === 'number' && v === c; };
  if (typeof c === 'boolean') return function (v) { return v === c; };
  var m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(c === null ? '' : String(c)), op = m[1] || '=', rhs = m[2];
  var n = numText(rhs);
  if (n !== null) {
    return function (v) {
      if (typeof v !== 'number') return op === '<>';
      return op === '=' ? v === n : op === '<>' ? v !== n : op === '<' ? v < n : op === '>' ? v > n : op === '<=' ? v <= n : v >= n;
    };
  }
  var low = rhs.toLowerCase();
  function empty(v) { return v === null || v === ''; }
  if (op === '=') return function (v) { return rhs === '' ? empty(v) : typeof v === 'string' && v.toLowerCase() === low; };
  if (op === '<>') return function (v) { return rhs === '' ? !empty(v) : !(typeof v === 'string' && v.toLowerCase() === low); };
  return function (v) {
    if (typeof v !== 'string') return false;
    var x = v.toLowerCase();
    return op === '<' ? x < low : op === '>' ? x > low : op === '<=' ? x <= low : x >= low;
  };
}
function one(f) {
  return { min: 1, max: 1, f: function (a, X) { var x = num(scalar(X, a[0])); return isErr(x) ? x : f(x); } };
}
function roundHalfAway(x, d) {
  var p = Math.pow(10, d), y = Math.abs(x) * p;
  var r = Math.round(Number(y.toPrecision(15)));
  return (x < 0 ? -r : r) / p;
}
var FN = {
  SUM: { min: 1, max: Infinity, agg: true, f: function (a, X) { var n = numbers(X, a); if (isErr(n)) return n; return n.reduce(function (s, x) { return s + x; }, 0); } },
  AVERAGE: { min: 1, max: Infinity, agg: true, f: function (a, X) { var n = numbers(X, a); if (isErr(n)) return n; return n.length ? n.reduce(function (s, x) { return s + x; }, 0) / n.length : err('#DIV/0!', 'none'); } },
  MIN: { min: 1, max: Infinity, agg: true, f: function (a, X) { var n = numbers(X, a); if (isErr(n)) return n; return n.length ? Math.min.apply(null, n) : 0; } },
  MAX: { min: 1, max: Infinity, agg: true, f: function (a, X) { var n = numbers(X, a); if (isErr(n)) return n; return n.length ? Math.max.apply(null, n) : 0; } },
  COUNT: { min: 1, max: Infinity, agg: true, f: function (a, X) {
    var k = 0;
    a.forEach(function (x) {
      if (isRange(x)) each(X, x, function (v) { if (typeof v === 'number') k++; });
      else if (typeof x === 'number' || typeof x === 'boolean' || (typeof x === 'string' && numText(x) !== null)) k++;
    });
    return k;
  } },
  SUMIF: { min: 2, max: 3, f: function (a, X) {
    if (!isRange(a[0])) return err('#VALUE!', 'needrange:SUMIF');
    var c = scalar(X, a[1]); if (isErr(c)) return c;
    var test = criterion(c), sr = a.length > 2 && a[2] !== null ? a[2] : a[0], total = 0, bad = null;
    if (isErr(sr)) return sr;
    if (!isRange(sr)) return err('#VALUE!', 'needrange:SUMIF');
    each(X, a[0], function (v, i, j) {
      if (!test(v)) return;
      var s = cellAt(X, sr.tab, sr.r1 + i, sr.c1 + j);
      if (isErr(s)) { bad = s; return false; }
      if (typeof s === 'number') total += s;
    });
    return bad || total;
  } },
  COUNTIF: { min: 2, max: 2, f: function (a, X) {
    if (!isRange(a[0])) return err('#VALUE!', 'needrange:COUNTIF');
    var c = scalar(X, a[1]); if (isErr(c)) return c;
    var test = criterion(c), k = 0;
    each(X, a[0], function (v) { if (test(v)) k++; });
    return k;
  } },
  SUMPRODUCT: { min: 1, max: Infinity, f: function (a, X) {
    var ls = [];
    for (var i = 0; i < a.length; i++) { if (isErr(a[i])) return a[i]; ls.push(list(X, a[i])); }
    for (i = 1; i < ls.length; i++) if (ls[i].h !== ls[0].h || ls[i].w !== ls[0].w) return err('#VALUE!', 'size');
    var total = 0;
    for (var k = 0; k < ls[0].v.length; k++) {
      var p = 1;
      for (i = 0; i < ls.length; i++) { var v = ls[i].v[k]; if (isErr(v)) return v; p *= typeof v === 'number' ? v : 0; }
      total += p;
    }
    return total;
  } },
  SLOPE: { min: 2, max: 2, f: function (a, X) { var l = xy(X, a[0], a[1]); return isErr(l) ? l : l.slope; } },
  INTERCEPT: { min: 2, max: 2, f: function (a, X) { var l = xy(X, a[0], a[1]); return isErr(l) ? l : l.intercept; } },
  FORECAST: { min: 3, max: 3, f: function (a, X) {
    var x = num(scalar(X, a[0])); if (isErr(x)) return x;
    var l = xy(X, a[1], a[2]); return isErr(l) ? l : l.intercept + l.slope * x;
  } },
  INDEX: { min: 2, max: 3, f: function (a, X) {
    var rg = a[0];
    if (isErr(rg)) return rg;
    if (!isRange(rg)) return err('#VALUE!', 'needrange:INDEX');
    var h = rg.r2 - rg.r1 + 1, w = rg.c2 - rg.c1 + 1;
    var ri = num(scalar(X, a[1])); if (isErr(ri)) return ri;
    var ci = a.length > 2 && a[2] !== null ? num(scalar(X, a[2])) : null;
    if (isErr(ci)) return ci;
    ri = Math.trunc(ri);
    if (ci === null) { if (h === 1 && w > 1) { ci = ri; ri = 1; } else ci = 1; } else ci = Math.trunc(ci);
    if (ri < 1 || ci < 1 || ri > h || ci > w) return err('#REF!', 'index');
    var v = cellAt(X, rg.tab, rg.r1 + ri - 1, rg.c1 + ci - 1);
    return isErr(v) ? err(v.error, v.why, v.from || { t: rg.tab, r: rg.r1 + ri - 1, c: rg.c1 + ci - 1 }) : v;
  } },
  MATCH: { min: 2, max: 3, f: function (a, X) {
    var x = scalar(X, a[0]); if (isErr(x)) return x;
    var type = a.length > 2 && a[2] !== null ? num(scalar(X, a[2])) : 1; if (isErr(type)) return type;
    if (isErr(a[1])) return a[1];
    var l = list(X, a[1]);
    if (l.h > 1 && l.w > 1) return err('#N/A', 'match2d');
    var found = -1;
    for (var i = 0; i < l.v.length; i++) {
      var v = l.v[i];
      if (v === null || isErr(v) || rank(v) !== rank(x)) continue;
      var k = cmpValues(v, x);
      if (type === 0) { if (k === 0) { found = i; break; } }
      else if (type > 0) { if (k <= 0) found = i; else break; }
      else { if (k >= 0) found = i; else break; }
    }
    return found < 0 ? err('#N/A', 'match') : found + 1;
  } },
  IF: { min: 2, max: 3 },
  AND: { min: 1, max: Infinity, agg: true, f: function (a, X) { return logic(X, a, true); } },
  OR: { min: 1, max: Infinity, agg: true, f: function (a, X) { return logic(X, a, false); } },
  NOT: { min: 1, max: 1, f: function (a, X) { var t = truth(scalar(X, a[0])); return isErr(t) ? t : !t; } },
  ABS: one(Math.abs),
  SQRT: one(function (x) { return x < 0 ? err('#NUM!', 'sqrt') : Math.sqrt(x); }),
  EXP: one(Math.exp),
  LN: one(function (x) { return x <= 0 ? err('#NUM!', 'log') : Math.log(x); }),
  LOG10: one(function (x) { return x <= 0 ? err('#NUM!', 'log') : Math.log10(x); }),
  INT: one(Math.floor),
  SIGN: one(function (x) { return x > 0 ? 1 : x < 0 ? -1 : 0; }),
  ROUND: { min: 1, max: 2, f: function (a, X) {
    var x = num(scalar(X, a[0])); if (isErr(x)) return x;
    var d = a.length > 1 && a[1] !== null ? num(scalar(X, a[1])) : 0; if (isErr(d)) return d;
    return roundHalfAway(x, Math.trunc(d));
  } },
  MOD: { min: 2, max: 2, f: function (a, X) {
    var x = num(scalar(X, a[0])); if (isErr(x)) return x;
    var y = num(scalar(X, a[1])); if (isErr(y)) return y;
    return y === 0 ? err('#DIV/0!') : x - y * Math.floor(x / y);
  } },
  POWER: { min: 2, max: 2, f: function (a, X) { return binary('^', scalar(X, a[0]), scalar(X, a[1])); } },
  PI: { min: 0, max: 0, f: function () { return Math.PI; } },
  // Angles in radians, as in Excel; RADIANS and DEGREES convert.
  SIN: one(Math.sin),
  COS: one(Math.cos),
  TAN: one(Math.tan),
  ASIN: one(function (x) { return x < -1 || x > 1 ? err('#NUM!', 'trig') : Math.asin(x); }),
  ACOS: one(function (x) { return x < -1 || x > 1 ? err('#NUM!', 'trig') : Math.acos(x); }),
  ATAN: one(Math.atan),
  RADIANS: one(function (x) { return x * Math.PI / 180; }),
  DEGREES: one(function (x) { return x * 180 / Math.PI; })
};
FN['FORECAST.LINEAR'] = FN.FORECAST;
// The numbers of two ranges in pairs, as CORREL reads them: a pair counts only
// when both cells hold numbers, so text, blanks and "" from an IF leave it out.
function numPairs(X, a, b) {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  var p = list(X, a), q = list(X, b);
  if (p.v.length !== q.v.length) return err('#N/A', 'size');
  var xs = [], ys = [];
  for (var i = 0; i < p.v.length; i++) {
    var x = p.v[i], y = q.v[i];
    if (isErr(x)) return x;
    if (isErr(y)) return y;
    if (typeof x === 'number' && typeof y === 'number') { xs.push(x); ys.push(y); }
  }
  return { x: xs, y: ys };
}
// Whether every criteria pair of AVERAGEIFS or COUNTIFS holds at one place in
// the ranges, given as [range, criterion, range, criterion, ...] from args[k].
function conditions(X, a, k, shape) {
  var out = [];
  for (; k < a.length; k += 2) {
    var rg = a[k];
    if (isErr(rg)) return rg;
    if (!isRange(rg)) return err('#VALUE!', 'needrange:' + shape.fn);
    if (rg.r2 - rg.r1 !== shape.h - 1 || rg.c2 - rg.c1 !== shape.w - 1) return err('#VALUE!', 'size');
    var c = scalar(X, a[k + 1]); if (isErr(c)) return c;
    out.push({ rg: rg, test: criterion(c) });
  }
  return out;
}
function allHold(X, ts, i, j) {
  for (var t = 0; t < ts.length; t++) {
    var v = cellAt(X, ts[t].rg.tab, ts[t].rg.r1 + i, ts[t].rg.c1 + j);
    if (isErr(v) || !ts[t].test(v)) return false;
  }
  return true;
}
// A range's size (B:B already reads to the last row in use).
function shapeOf(X, rg) { return { h: rg.r2 - rg.r1 + 1, w: rg.c2 - rg.c1 + 1 }; }
FN.CORREL = { min: 2, max: 2, f: function (a, X) {
  var p = numPairs(X, a[0], a[1]);
  if (isErr(p)) return p;
  var n = p.x.length;
  if (n < 2) return err('#DIV/0!', 'corr');
  var mx = 0, my = 0, k;
  for (k = 0; k < n; k++) { mx += p.x[k]; my += p.y[k]; }
  mx /= n; my /= n;
  var sxx = 0, syy = 0, sxy = 0;
  for (k = 0; k < n; k++) { var dx = p.x[k] - mx, dy = p.y[k] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  if (sxx === 0 || syy === 0) return err('#DIV/0!', 'corr');
  return Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
} };
FN.STDEV = { min: 1, max: Infinity, agg: true, f: function (a, X) {
  var n = numbers(X, a); if (isErr(n)) return n;
  if (n.length < 2) return err('#DIV/0!', 'sd');
  var m = n.reduce(function (s, x) { return s + x; }, 0) / n.length;
  return Math.sqrt(n.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / (n.length - 1));
} };
FN['STDEV.S'] = FN.STDEV;
FN.AVERAGEIFS = { min: 3, max: 255, f: function (a, X) {
  var ar = a[0];
  if (isErr(ar)) return ar;
  if (!isRange(ar)) return err('#VALUE!', 'needrange:AVERAGEIFS');
  if ((a.length - 1) % 2) return err('#VALUE!', 'pairs');
  var sh = shapeOf(X, ar); sh.fn = 'AVERAGEIFS';
  var ts = conditions(X, a, 1, sh); if (isErr(ts)) return ts;
  var total = 0, k = 0, bad = null;
  each(X, ar, function (v, i, j) {
    if (!allHold(X, ts, i, j)) return;
    if (isErr(v)) { bad = v; return false; }
    if (typeof v === 'number') { total += v; k++; }
  });
  return bad || (k ? total / k : err('#DIV/0!', 'none'));
} };
FN.COUNTIFS = { min: 2, max: 254, f: function (a, X) {
  if (a.length % 2) return err('#VALUE!', 'pairs');
  var first = a[0];
  if (isErr(first)) return first;
  if (!isRange(first)) return err('#VALUE!', 'needrange:COUNTIFS');
  var sh = shapeOf(X, first); sh.fn = 'COUNTIFS';
  var ts = conditions(X, a, 0, sh); if (isErr(ts)) return ts;
  var k = 0;
  each(X, first, function (v, i, j) { if (allHold(X, ts, i, j)) k++; });
  return k;
} };
FN.FISHER = one(function (x) { return x <= -1 || x >= 1 ? err('#NUM!', 'fisher') : 0.5 * Math.log((1 + x) / (1 - x)); });
FN.FISHERINV = one(function (y) { var e = Math.exp(2 * y); return isFinite(e) ? (e - 1) / (e + 1) : 1; });
function logic(X, a, all) {
  var seen = 0, out = all, bad = null;
  a.forEach(function (x) {
    if (bad) return;
    if (isRange(x)) {
      each(X, x, function (v) {
        if (isErr(v)) { bad = v; return false; }
        if (typeof v === 'number' || typeof v === 'boolean') { seen++; out = all ? out && truth(v) : out || truth(v); }
      });
    } else if (x !== null) {
      var t = truth(x);
      if (isErr(t)) bad = t; else { seen++; out = all ? out && t : out || t; }
    }
  });
  return bad || (seen ? out : err('#VALUE!', 'nologic'));
}
function call(n, X, here) {
  var def = FN[n.fn];
  if (!def) return err('#NAME?', 'fn:' + n.fn);
  if (n.fn === 'IF') {
    var c = truth(scalar(X, evalNode(n.args[0], X, here)));
    if (isErr(c)) return c;
    if (c) return evalNode(n.args[1], X, here);
    return n.args.length > 2 ? evalNode(n.args[2], X, here) : false;
  }
  // SUM(B2) reads B2 the way SUM(B2:B2) would: text in it is passed over.
  var args = n.args.map(function (a) {
    return def.agg && a.t === 'ref' ? evalNode({ t: 'range', sheet: a.sheet, r1: a.r, r2: a.r, c1: a.c, c2: a.c }, X, here) : evalNode(a, X, here);
  });
  return def.f(args, X);
}
var FUNCTIONS = Object.keys(FN).sort();

// ── the whole book ────────────────────────────────────────────────
function key(t, r, c) { return t * 100000 + r * 100 + c; }
function compute(book) {
  var tabs = (book && book.tabs) || [];
  var X = { values: [], names: {}, tabNames: [] };
  tabs.forEach(function (tb, k) { X.names[String(tb.name).toLowerCase()] = k; X.tabNames.push(String(tb.name)); });
  var forms = [], at = {};
  tabs.forEach(function (tb, k) {
    var cells = tb.cells || [], vals = [], nr = Math.min(cells.length, MAX_ROWS);
    for (var r = 0; r < nr; r++) {
      var row = cells[r] || [], vr = [], nc = Math.min(row.length, MAX_COLS);
      for (var c = 0; c < nc; c++) {
        var cl = classify(row[c]);
        if (cl.kind === 'formula') {
          at[key(k, r, c)] = forms.length;
          forms.push({ t: k, r: r, c: c, p: parse(cl.src), n: 0, out: [] });
          vr.push(undefined);
        } else vr.push(cl.value);
      }
      vals.push(vr);
    }
    X.values.push(vals);
  });
  // What each formula waits for: the formulas among the cells it reads.
  forms.forEach(function (f, idx) {
    if (!f.p.ast) return;
    var seen = {};
    function need(tk, r, c) {
      var j = at[key(tk, r, c)];
      if (j !== undefined && !seen[j]) { seen[j] = 1; f.n++; forms[j].out.push(idx); }
    }
    visit(f.p.ast, function (n) {
      var tk = tabOf(X, n.sheet, f.t);
      if (tk >= 0 && n.r < MAX_ROWS && n.c < MAX_COLS) need(tk, n.r, n.c);
    }, function (n) {
      var tk = tabOf(X, n.sheet, f.t);
      if (tk < 0) return;
      var vals = X.values[tk], last = Math.min(n.r2 < 0 ? vals.length - 1 : n.r2, vals.length - 1);
      for (var r = n.r1; r <= last; r++) {
        var w = Math.min(n.c2, vals[r].length - 1);
        for (var c = n.c1; c <= w; c++) if (vals[r][c] === undefined) need(tk, r, c);
      }
    });
  });
  var queue = [];
  forms.forEach(function (f, idx) { if (f.n === 0) queue.push(idx); });
  for (var q = 0; q < queue.length; q++) {
    var f = forms[queue[q]];
    X.values[f.t][f.r][f.c] = f.p.ast ? finish(evalNode(f.p.ast, X, f.t), X) : err('#ERROR!', 'parse:' + f.p.error);
    f.out.forEach(function (j) { if (--forms[j].n === 0) queue.push(j); });
  }
  var loops = 0;
  forms.forEach(function (f) {
    if (X.values[f.t][f.r][f.c] === undefined) { X.values[f.t][f.r][f.c] = err('#CIRC!'); loops++; }
  });
  return { values: X.values, names: X.names, loops: loops, ctx: X };
}
// A formula typed outside the grid, read as if it were in tab `tab`. An
// empty cell gives null here, not 0, so "that cell is empty" can be said.
function evalIn(result, tab, src) {
  var s = String(src == null ? '' : src).replace(/^\s*=/, '');
  var p = parse(complete(s));
  if (p.error) return err('#ERROR!', 'parse:' + p.error);
  return finish(evalNode(p.ast, result.ctx, tab), result.ctx, true);
}

// ── rewriting formulas ────────────────────────────────────────────
function rewrite(src, fn) {
  var tk = tokenize(src);
  if (tk.error) return src;
  var out = '', last = 0;
  tk.tokens.forEach(function (t) {
    if (t.k === 'end') return;
    var rep = fn(t);
    if (rep !== null && rep !== undefined) { out += src.slice(last, t.at) + rep; last = t.at + t.len; }
  });
  return out + src.slice(last);
}
function refText(ac, c, ar, r) { return (ac ? '$' : '') + colName(c) + (ar ? '$' : '') + (r + 1); }
function inside(r, c) { return r >= 0 && c >= 0 && r < MAX_ROWS && c < MAX_COLS; }
// The formula as it reads dr rows down and dc columns right: references
// move unless they have a $. One that would leave the sheet becomes #REF!.
function shift(src, dr, dc) {
  return rewrite(src, function (t) {
    function mv(x) { return { ac: x.ac, ar: x.ar, r: x.ar ? x.r : x.r + dr, c: x.ac ? x.c : x.c + dc }; }
    if (t.k === 'cell') {
      var a = mv(t.ref);
      return inside(a.r, a.c) ? t.pre + refText(a.ac, a.c, a.ar, a.r) : '#REF!';
    }
    if (t.k === 'range') {
      var p = mv(t.a), q = mv(t.b);
      return inside(p.r, p.c) && inside(q.r, q.c) ? t.pre + refText(p.ac, p.c, p.ar, p.r) + ':' + refText(q.ac, q.c, q.ar, q.r) : '#REF!';
    }
    if (t.k === 'cols') {
      var c1 = t.a1 ? t.c1 : t.c1 + dc, c2 = t.a2 ? t.c2 : t.c2 + dc;
      return c1 >= 0 && c2 >= 0 && c1 < MAX_COLS && c2 < MAX_COLS ? t.pre + (t.a1 ? '$' : '') + colName(c1) + ':' + (t.a2 ? '$' : '') + colName(c2) : '#REF!';
    }
    return null;
  });
}
// Capital letters for references and functions, as Excel shows them.
function normalize(src) {
  return rewrite(src, function (t) {
    if (t.k === 'cell') return t.pre + refText(t.ref.ac, t.ref.c, t.ref.ar, t.ref.r);
    if (t.k === 'range') return t.pre + refText(t.a.ac, t.a.c, t.a.ar, t.a.r) + ':' + refText(t.b.ac, t.b.c, t.b.ar, t.b.r);
    if (t.k === 'cols') return t.pre + (t.a1 ? '$' : '') + colName(t.c1) + ':' + (t.a2 ? '$' : '') + colName(t.c2);
    if (t.k === 'name') return t.v.toUpperCase();
    return null;
  });
}
// The ")"s a formula left open, closed.
function complete(src) {
  var depth = 0, q = false;
  for (var i = 0; i < src.length; i++) {
    var ch = src.charAt(i);
    if (ch === '"') q = !q;
    else if (!q && ch === '(') depth++;
    else if (!q && ch === ')') depth--;
  }
  return depth > 0 && !q ? src + new Array(depth + 1).join(')') : src;
}
// F4: the reference at the caret goes A1 -> $A$1 -> A$1 -> $A1 -> A1.
function toggleAbs(src, caret) {
  var tk = tokenize(src);
  if (tk.error) return null;
  var t = tk.tokens.filter(function (x) { return (x.k === 'cell' || x.k === 'range') && caret >= x.at && caret <= x.at + x.len; })[0];
  if (!t) return null;
  function next(x) {
    var s = (x.ac ? 1 : 0) + (x.ar ? 2 : 0), n = { 0: 3, 3: 2, 2: 1, 1: 0 }[s];
    return { ac: !!(n & 1), ar: !!(n & 2), r: x.r, c: x.c };
  }
  var text;
  if (t.k === 'cell') { var a = next(t.ref); text = t.pre + refText(a.ac, a.c, a.ar, a.r); }
  else { var p = next(t.a), q = next(t.b); text = t.pre + refText(p.ac, p.c, p.ar, p.r) + ':' + refText(q.ac, q.c, q.ar, q.r); }
  return { src: src.slice(0, t.at) + text + src.slice(t.at + t.len), caret: t.at + text.length };
}

// ── filling ───────────────────────────────────────────────────────
function get(cells, r, c) { var row = cells[r]; var v = row ? row[c] : undefined; return v == null ? '' : String(v); }
// Two or more numbers in a row make a series that carries on along the
// straight line through them, as dragging the corner does in Excel.
function seriesOf(src) {
  if (src.length < 2) return null;
  var ys = [];
  for (var i = 0; i < src.length; i++) { var cl = classify(src[i]); if (cl.kind !== 'number') return null; ys.push(cl.value); }
  var n = ys.length, mx = (n - 1) / 2, my = ys.reduce(function (s, y) { return s + y; }, 0) / n, sxx = 0, sxy = 0;
  ys.forEach(function (y, k) { sxx += (k - mx) * (k - mx); sxy += (k - mx) * (y - my); });
  var slope = sxy / sxx;
  return function (k) { return String(Number((my + slope * (k - mx)).toPrecision(12))); };
}
// from, to: { r1, c1, r2, c2 }. to grows from down (same columns) or right
// (same rows). The cells of `from` repeat into the new ones, formulas moved.
function fill(cells, from, to) {
  var out = [], down = to.r2 > from.r2, k, r, c;
  if (down) {
    var h = from.r2 - from.r1 + 1;
    for (c = from.c1; c <= from.c2; c++) {
      var col = [];
      for (k = 0; k < h; k++) col.push(get(cells, from.r1 + k, c));
      var sd = seriesOf(col);
      for (r = from.r2 + 1; r <= to.r2 && r < MAX_ROWS; r++) out.push({ r: r, c: c, raw: put(col, sd, r - from.r1, r - from.r1 - (r - from.r1) % h, 0) });
    }
  } else if (to.c2 > from.c2) {
    var w = from.c2 - from.c1 + 1;
    for (r = from.r1; r <= from.r2; r++) {
      var row = [];
      for (k = 0; k < w; k++) row.push(get(cells, r, from.c1 + k));
      var sr = seriesOf(row);
      for (c = from.c2 + 1; c <= to.c2 && c < MAX_COLS; c++) out.push({ r: r, c: c, raw: put(row, sr, c - from.c1, c - from.c1 - (c - from.c1) % w, 1) });
    }
  }
  return out;
}
// The k-th cell from the start of the fill: from the series, or the source
// cell it repeats, its formula moved `by` rows (or columns, across).
function put(src, series, k, by, across) {
  if (series) return series(k);
  var raw = src[k % src.length], cl = classify(raw);
  if (cl.kind !== 'formula') return raw;
  return '=' + (across ? shift(cl.src, 0, by) : shift(cl.src, by, 0));
}
// Ctrl+D: the top row of the selection copied down through it, or, for a
// single row, the row above copied into it.
function copyDown(cells, sel) {
  if (sel.r2 > sel.r1) return fill(cells, { r1: sel.r1, c1: sel.c1, r2: sel.r1, c2: sel.c2 }, sel);
  if (sel.r1 === 0) return [];
  return fill(cells, { r1: sel.r1 - 1, c1: sel.c1, r2: sel.r1 - 1, c2: sel.c2 }, sel);
}
// How far a double-click on the corner fills: down as far as the column
// beside it (left, else right) has something in every row.
function fillExtent(cells, sel) {
  function filled(r, c) { return c >= 0 && c < MAX_COLS && get(cells, r, c).trim() !== ''; }
  var side = filled(sel.r2 + 1, sel.c1 - 1) ? sel.c1 - 1 : filled(sel.r2 + 1, sel.c2 + 1) ? sel.c2 + 1 : -1;
  if (side < 0) return -1;
  var r = sel.r2 + 1;
  while (r + 1 < MAX_ROWS && filled(r + 1, side)) r++;
  return r;
}

// ── pasting, showing, saving ──────────────────────────────────────
function csvSplit(line, sep) {
  var out = [], cur = '', q = false;
  for (var i = 0; i < line.length; i++) {
    var ch = line.charAt(i);
    if (q) {
      if (ch === '"') { if (line.charAt(i + 1) === '"') { cur += '"'; i++; } else q = false; }
      else cur += ch;
    } else if (ch === '"' && cur === '') q = true;
    else if (ch === sep) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
// Text from the clipboard -> rows of cells. Tabs (Excel, Sheets, the
// digitizers' tables), else semicolons with decimal commas, else commas,
// else spaces between numbers, else one cell a line.
function parsePaste(text) {
  var s = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (!s) return [];
  var lines = s.split('\n').slice(0, MAX_ROWS), rows;
  if (s.indexOf('\t') >= 0) {
    rows = lines.map(function (l) { return csvSplit(l, '\t'); });
    // A copy from a spreadsheet set up with decimal commas: 0,55 is 0.55,
    // unless something else in the copy uses a decimal point.
    var cellsIn = [].concat.apply([], rows);
    if (cellsIn.some(function (x) { return /^\s*[+-]?\d*,\d+\s*$/.test(x); }) && !cellsIn.some(function (x) { return /^\s*[+-]?\d*\.\d+\s*$/.test(x); })) {
      rows = rows.map(function (r) { return r.map(function (x) { return /^\s*[+-]?\d*,\d+\s*$/.test(x) ? x.trim().replace(',', '.') : x; }); });
    }
  }
  else if (lines.some(function (l) { return l.indexOf(';') >= 0; })) {
    rows = lines.map(function (l) { return csvSplit(l, ';').map(function (x) { return x.trim().replace(/^([+-]?\d*),(\d+)$/, '$1.$2'); }); });
  } else if (lines.some(function (l) { return l.indexOf(',') >= 0; })) rows = lines.map(function (l) { return csvSplit(l, ',').map(function (x) { return x.trim(); }); });
  else if (lines.every(function (l) { return !l.trim() || l.trim().split(/\s+/).every(function (x) { return numText(x) !== null; }); })) {
    rows = lines.map(function (l) { return l.trim() ? l.trim().split(/\s+/) : ['']; });
  } else rows = lines.map(function (l) { return [l]; });
  return rows.map(function (r) { return r.slice(0, MAX_COLS); });
}
function expo(x, width) {
  for (var d = 5; d >= 0; d--) {
    var p = x.toExponential(d).split('e'), m = p[0].indexOf('.') >= 0 ? p[0].replace(/0+$/, '').replace(/\.$/, '') : p[0];
    var e = Number(p[1]), s = m + 'E' + (e < 0 ? '-' : '+') + (Math.abs(e) < 10 ? '0' : '') + Math.abs(e);
    if (s.length <= width || d === 0) return s;
  }
}
// Excel's "General": as many decimals as fit in the cell (11 characters).
function general(x, width) {
  if (!(width >= 6)) width = 11;
  if (x === 0) return '0';
  var a = Math.abs(x);
  if (a < 1e-4 || a >= 1e11) return expo(x, width);
  var intDigits = a >= 1 ? Math.floor(Math.log10(a)) + 1 : 1;
  var dp = Math.max(0, Math.min(10, width - intDigits - (x < 0 ? 1 : 0) - 1));
  var s = x.toFixed(dp);
  if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0' || s === '0') return expo(x, width);
  return s.length > width ? expo(x, width) : s;
}
function display(v) {
  if (v === null || v === undefined) return '';
  if (isErr(v)) return v.error;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return general(v);
  return String(v);
}
// v: a cell's error; here: the tab it's on; names: the tabs' names, so an
// error from another tab can say which.
function explain(v, here, names) {
  if (!isErr(v)) return '';
  var why = v.why || '', s, from = '';
  if (v.from) from = 'It comes from ' + (v.from.t !== here && names && names[v.from.t] !== undefined ? quoteTab(names[v.from.t]) + '!' : '') + addr(v.from.r, v.from.c) + ': ';
  switch (v.error) {
  case '#DIV/0!': s = why === 'fit' ? 'a straight line needs at least two points with different x values.' : why === 'none' ? 'there are no numbers to average.' : why === 'corr' ? 'a correlation needs at least two rows with a number in both ranges, and the numbers in each have to vary.' : why === 'sd' ? 'a standard deviation needs at least two numbers.' : 'it divides by zero, or by an empty cell.'; break;
  case '#VALUE!':
    s = why.indexOf('text:') === 0 ? 'it does arithmetic with text ("' + why.slice(5) + '").'
      : why === 'range' ? 'it uses a range where one number goes. Pick one cell, or put the range inside a function like SUM.'
      : why.indexOf('needrange:') === 0 ? why.slice(10) + ' needs a range of cells, like B2:B40, for its first input.'
      : why === 'size' ? 'its ranges aren’t the same size.'
      : why === 'pairs' ? 'each range needs its own condition after it, like B2:B40,">5".'
      : why === 'nologic' ? 'there’s nothing to test.' : 'one of its inputs is the wrong kind.';
    break;
  case '#REF!': s = why.indexOf('tab:') === 0 ? 'there’s no tab called "' + why.slice(4) + '".' : why === 'index' ? 'INDEX asks for a row or column outside its range.' : 'it points to a cell that isn’t there: above row 1, left of A, or past column ' + colName(MAX_COLS - 1) + ' or row ' + MAX_ROWS.toLocaleString('en-US') + '.'; break;
  case '#NAME?':
    s = why.indexOf('fn:') === 0 ? 'the sheet doesn’t know a function called ' + why.slice(3) + '. It knows ' + FUNCTIONS.join(', ') + '.'
      : '"' + why.slice(5) + '" isn’t a cell or a function. Text in a formula goes in quotes: "like this".';
    break;
  case '#N/A': s = why === 'size' ? 'its two ranges hold different numbers of cells.' : why === 'match2d' ? 'MATCH looks along one row or one column.' : 'MATCH didn’t find it.'; break;
  case '#NUM!': s = why === 'sqrt' ? 'it takes the square root of a negative number.' : why === 'log' ? 'it takes the log of zero or a negative number.' : why === 'fisher' ? 'FISHER needs a correlation between −1 and 1, not 1 or −1 itself.' : why === 'trig' ? 'ASIN and ACOS need a number from −1 to 1.' : 'the answer isn’t a number the sheet can show.'; break;
  case '#CIRC!': s = 'it needs its own answer to work out its answer, directly or through other cells.'; break;
  case '#ERROR!': s = 'it can’t read the formula: ' + why.replace(/^parse:/, '') + '.'; break;
  default: s = 'the formula gives an error.';
  }
  return (from || '') + (from ? s : s.charAt(0).toUpperCase() + s.slice(1));
}
// Rows where column cx and column cy both hold numbers, in row order. A row
// with something else in either is counted as skipped.
function pairs(result, tab, cx, cy) {
  var vals = (result.values && result.values[tab]) || [], rows = [], rowIndex = [], skipped = [];
  for (var r = 0; r < vals.length; r++) {
    var row = vals[r] || [], x = row[cx], y = row[cy];
    if (typeof x === 'number' && typeof y === 'number') { rows.push([x, y]); rowIndex.push(r); }
    else if (!((x === null || x === undefined || x === '') && (y === null || y === undefined || y === ''))) skipped.push(r);
  }
  return { rows: rows, rowIndex: rowIndex, skipped: skipped };
}
function used(cells) {
  var rows = 0, cols = 0;
  (cells || []).forEach(function (row, r) {
    (row || []).forEach(function (v, c) { if (v != null && String(v) !== '') { if (r + 1 > rows) rows = r + 1; if (c + 1 > cols) cols = c + 1; } });
  });
  return { rows: rows, cols: cols };
}
// ── a saved tab and the lesson's starting sheet ───────────────────
// The changes ({ r, c, raw }) that give a saved tab what the lesson's
// starting sheet has. A tab with no numbers in the columns where the
// starting sheet has its numbers (rows after the first) has nothing to work
// on yet, so every starting cell goes in where the tab's cell is empty or
// only text. Otherwise, with opts.newer (the starting sheet has changed
// since the tab was last topped up), its headings and labels (its text
// cells) go in where the tab's cell is empty, or still holds a text the
// starting sheet had there before (opts.before, by address, like
// { C1: ['Old heading'] }). And while the tab's data is still the sample
// (in the columns where the starting sheet has numbers and no formulas,
// every cell is the same number or empty), the starting sheet's
// calculation goes into the tab's empty cells: its formulas, and the
// numbers in its formula columns (a running total's starting 0). A
// learner's numbers and formulas are never written over, and a curve of
// their own over the sample gets no formulas made for the sample.
function topUp(cells, exCells, opts) {
  opts = opts || {};
  cells = cells || []; exCells = exCells || [];
  var before = opts.before || {}, dataCols = {}, formCols = {}, list = [], sample = true;
  exCells.forEach(function (row, r) {
    if (r) (row || []).forEach(function (v, c) {
      var k = classify(v).kind;
      if (k === 'number') dataCols[c] = true;
      if (k === 'formula') formCols[c] = true;
    });
  });
  exCells.forEach(function (row, r) {
    if (r) (row || []).forEach(function (v, c) {
      var want = classify(v), have = classify(get(cells, r, c));
      if (want.kind === 'number' && !formCols[c] && have.kind !== 'blank' && (have.kind !== 'number' || have.value !== want.value)) sample = false;
    });
  });
  var hasData = cells.some(function (row, r) { return r > 0 && (row || []).some(function (v, c) { return dataCols[c] && classify(v).kind === 'number'; }); });
  exCells.forEach(function (row, r) {
    (row || []).forEach(function (v, c) {
      var want = classify(v), have = classify(get(cells, r, c)), raw = String(v);
      if (want.kind === 'blank' || get(cells, r, c) === raw) return;
      var was = (before[addr(r, c)] || []).indexOf(get(cells, r, c)) >= 0;
      var calc = want.kind === 'formula' || (want.kind === 'number' && r > 0 && formCols[c]);
      if (!hasData ? have.kind === 'blank' || have.kind === 'text'
          : opts.newer && ((want.kind === 'text' && (have.kind === 'blank' || (have.kind === 'text' && was))) ||
            (calc && have.kind === 'blank' && sample))) list.push({ r: r, c: c, raw: raw });
    });
  });
  return list;
}
// A short fingerprint of a starting sheet, so a save can say which one it
// was last topped up from.
function signature(x) {
  var s = JSON.stringify(x === undefined ? null : x), h = 5381;
  for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + '.' + s.length.toString(36);
}
// A copy with nothing after the last cell typed in, for saving.
function trim(cells) {
  var u = used(cells), out = [];
  for (var r = 0; r < u.rows; r++) {
    var row = (cells[r] || []).slice(0, u.cols).map(function (v) { return v == null ? '' : String(v); });
    while (row.length && row[row.length - 1] === '') row.pop();
    out.push(row);
  }
  return out;
}
function toCsv(result, tab) {
  var vals = (result.values && result.values[tab]) || [], w = 0, h = 0;
  vals.forEach(function (row, r) { row.forEach(function (v, c) { if (v !== null && v !== undefined && v !== '') { w = Math.max(w, c + 1); h = r + 1; } }); });
  var lines = [];
  for (var r = 0; r < h; r++) {
    var cellsOut = [];
    for (var c = 0; c < w; c++) {
      var v = vals[r] ? vals[r][c] : null, s;
      if (v === null || v === undefined) s = '';
      else if (isErr(v)) s = v.error;
      else if (typeof v === 'number') s = String(v);
      else if (typeof v === 'boolean') s = v ? 'TRUE' : 'FALSE';
      else s = String(v);
      cellsOut.push(/[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
    }
    lines.push(cellsOut.join(','));
  }
  return lines.join('\n') + (lines.length ? '\n' : '');
}

var api = {
  MAX_COLS: MAX_COLS, MAX_ROWS: MAX_ROWS, MAX_CELL: MAX_CELL, FUNCTIONS: FUNCTIONS,
  colName: colName, colIndex: colIndex, addr: addr, parseAddr: parseAddr, quoteTab: quoteTab,
  numText: numText, classify: classify, parse: parse, compute: compute, evalIn: evalIn,
  shift: shift, normalize: normalize, complete: complete, toggleAbs: toggleAbs,
  fill: fill, copyDown: copyDown, fillExtent: fillExtent,
  parsePaste: parsePaste, display: display, general: general, explain: explain,
  pairs: pairs, used: used, trim: trim, toCsv: toCsv, isErr: isErr,
  topUp: topUp, signature: signature
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseSheet = api;
})(typeof window !== 'undefined' ? window : this);
