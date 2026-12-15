// ════════════════════════════════════════════════════════════════
// courses/lib/course-formula.js
//
// The equation sheet's arithmetic (docs/courses.md, "Equation sheet"). A
// module's equations.json gives each equation's variables and, for each one
// the calculator can find, an expression in the others ("60 / cadence").
// This reads those expressions without eval:
//
//   parse(src)                -> { ast } | { error, at }
//   names(ast)                -> the variable and constant names it uses, in order
//   evaluate(ast, values)     -> a number; NaN for a name with no value
//   toTex(ast, opts)          -> KaTeX source: the symbols, or the numbers put in
//   compileEquation(eq)       -> { forms, also, notes } as trees, or null
//   compileRun(metrics, derived) -> the module's runner numbers as trees
//   runNeeds(ast, run, vars)  -> the variables, derived quantities and metrics a "from" uses
//   parsePace(text), paceText(seconds) -> a pace typed as minutes:seconds, and back
//   checkEquation(eq, consts, run) -> [{ path, message, level }] for the validator
//
// The language: numbers (12, 0.5, 1e-3), names, + - * / ^ (^ is
// right-associative and binds tighter than a leading minus: -x^2 is -(x^2)),
// parentheses, the functions in FUNCTIONS, pi, and, for notes, comparisons
// (< <= > >= == !=) with && || ! (true is 1, false 0; a comparison with no
// number on one side is false). No implicit multiplication: 2*pi, not 2pi.
// Pure. Browser: window.CourseFormula. Node: require('./course-formula.js').
// Tested by courses/course-formula.test.js.
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
var MAX_EXPR = 400;
var FUNCTIONS = {
  sqrt: { n: 1, f: Math.sqrt }, abs: { n: 1, f: Math.abs },
  sin: { n: 1, f: Math.sin }, cos: { n: 1, f: Math.cos }, tan: { n: 1, f: Math.tan },
  asin: { n: 1, f: Math.asin }, acos: { n: 1, f: Math.acos }, atan: { n: 1, f: Math.atan },
  atan2: { n: 2, f: Math.atan2 }, exp: { n: 1, f: Math.exp }, ln: { n: 1, f: Math.log },
  log10: { n: 1, f: Math.log10 }, min: { n: 2, f: Math.min }, max: { n: 2, f: Math.max }
};
var CONSTANTS = { pi: Math.PI };
var CMP = { '<': 1, '<=': 1, '>': 1, '>=': 1, '==': 1, '!=': 1 };
var OP_TEX = { '<': '<', '<=': '\\le', '>': '>', '>=': '\\ge', '==': '=', '!=': '\\ne', '&&': '\\land', '||': '\\lor' };

function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }

// ── reading ───────────────────────────────────────────────────────
function tokenize(s) {
  var out = [], i = 0, m;
  var NUM = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/, NAME = /^[A-Za-z][A-Za-z0-9_]*/;
  var OP = /^(?:<=|>=|==|!=|&&|\|\||[-+*/^()<>!,])/;
  while (i < s.length) {
    var rest = s.slice(i);
    if (/^\s/.test(rest)) { i++; continue; }
    if ((m = NUM.exec(rest))) out.push({ k: 'num', v: Number(m[0]), s: m[0], at: i });
    else if ((m = NAME.exec(rest))) out.push({ k: 'name', v: m[0], at: i });
    else if ((m = OP.exec(rest))) out.push({ k: 'op', v: m[0], at: i });
    else return { error: 'unexpected "' + rest.charAt(0) + '"', at: i };
    i += m[0].length;
  }
  out.push({ k: 'end', v: '', at: s.length });
  return { tokens: out };
}

// -> { ast } or { error, at } (at: the 0-based character where reading stopped)
function parse(src) {
  if (typeof src !== 'string' || !src.trim()) return { error: 'empty', at: 0 };
  if (src.length > MAX_EXPR) return { error: 'longer than ' + MAX_EXPR + ' characters', at: MAX_EXPR };
  var tk = tokenize(src);
  if (tk.error) return tk;
  var t = tk.tokens, i = 0;
  function isOp(v) { return t[i].k === 'op' && t[i].v === v; }
  function what(tok) { return tok.k === 'end' ? 'the end' : '"' + (tok.s || tok.v) + '"'; }
  function fail(msg, tok) { var e = new Error(msg); e.at = (tok || t[i]).at; e.formula = true; throw e; }
  function or() { var a = and(); while (isOp('||')) { i++; a = { t: 'bin', op: '||', a: a, b: and() }; } return a; }
  function and() { var a = cmp(); while (isOp('&&')) { i++; a = { t: 'bin', op: '&&', a: a, b: cmp() }; } return a; }
  function cmp() {
    var a = sum();
    if (t[i].k === 'op' && CMP[t[i].v]) {
      var op = t[i++].v;
      a = { t: 'bin', op: op, a: a, b: sum() };
      if (t[i].k === 'op' && CMP[t[i].v]) fail('join two comparisons with &&');
    }
    return a;
  }
  function sum() { var a = prod(); while (isOp('+') || isOp('-')) { var op = t[i++].v; a = { t: 'bin', op: op, a: a, b: prod() }; } return a; }
  function prod() { var a = unary(); while (isOp('*') || isOp('/')) { var op = t[i++].v; a = { t: 'bin', op: op, a: a, b: unary() }; } return a; }
  function unary() {
    if (isOp('-')) { i++; return { t: 'neg', a: unary() }; }
    if (isOp('+')) { i++; return unary(); }
    if (isOp('!')) { i++; return { t: 'not', a: unary() }; }
    return power();
  }
  function power() {
    var base = atom();
    if (isOp('^')) { i++; return { t: 'bin', op: '^', a: base, b: unary() }; }
    return base;
  }
  function atom() {
    var tok = t[i];
    if (tok.k === 'num') { i++; return { t: 'num', v: tok.v, s: tok.s }; }
    if (tok.k === 'name') {
      i++;
      if (isOp('(')) {
        if (!has(FUNCTIONS, tok.v)) fail('unknown function "' + tok.v + '"', tok);
        i++;
        var args = [];
        if (!isOp(')')) { args.push(or()); while (isOp(',')) { i++; args.push(or()); } }
        if (!isOp(')')) fail('expected ")" or "," but found ' + what(t[i]));
        i++;
        var n = FUNCTIONS[tok.v].n;
        if (args.length !== n) fail(tok.v + ' takes ' + n + ' value' + (n === 1 ? '' : 's') + ', not ' + args.length, tok);
        return { t: 'call', fn: tok.v, args: args };
      }
      if (has(FUNCTIONS, tok.v)) fail('"' + tok.v + '" is a function: write ' + tok.v + '(...)', tok);
      return { t: 'name', id: tok.v };
    }
    if (isOp('(')) {
      i++;
      var e = or();
      if (!isOp(')')) fail('expected ")" but found ' + what(t[i]));
      i++;
      return e;
    }
    return fail('expected a number, a name or "(" but found ' + what(tok));
  }
  try {
    var ast = or();
    if (t[i].k !== 'end') fail('expected an operator but found ' + what(t[i]));
    return { ast: ast };
  } catch (e) {
    if (!e.formula) throw e;
    return { error: e.message, at: e.at };
  }
}

// The variable and constant names an expression uses (not pi), first use first.
function names(ast) {
  var out = [], seen = {};
  (function walk(n) {
    if (!n) return;
    if (n.t === 'name') { if (!has(CONSTANTS, n.id) && !seen[n.id]) { seen[n.id] = true; out.push(n.id); } }
    else if (n.t === 'neg' || n.t === 'not') walk(n.a);
    else if (n.t === 'bin') { walk(n.a); walk(n.b); }
    else if (n.t === 'call') n.args.forEach(walk);
  })(ast);
  return out;
}

// ── arithmetic ────────────────────────────────────────────────────
function truthy(x) { return x !== 0 && x === x; }
function evaluate(n, values) {
  if (!n) return NaN;
  switch (n.t) {
    case 'num': return n.v;
    case 'name': {
      if (has(CONSTANTS, n.id)) return CONSTANTS[n.id];
      var v = has(values, n.id) ? values[n.id] : NaN;
      return typeof v === 'number' ? v : NaN;
    }
    case 'neg': return -evaluate(n.a, values);
    case 'not': return truthy(evaluate(n.a, values)) ? 0 : 1;
    case 'call': return FUNCTIONS[n.fn].f.apply(null, n.args.map(function (x) { return evaluate(x, values); }));
    case 'bin': {
      var a = evaluate(n.a, values), b = evaluate(n.b, values);
      if (CMP[n.op]) {
        if (a !== a || b !== b) return 0;
        return (n.op === '<' ? a < b : n.op === '<=' ? a <= b : n.op === '>' ? a > b : n.op === '>=' ? a >= b : n.op === '==' ? a === b : a !== b) ? 1 : 0;
      }
      switch (n.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case '^': return Math.pow(a, b);
        case '&&': return truthy(a) && truthy(b) ? 1 : 0;
        case '||': return truthy(a) || truthy(b) ? 1 : 0;
      }
    }
  }
  return NaN;
}

// ── printing ──────────────────────────────────────────────────────
// Up to 6 significant figures, no grouping: what a person typed stays as typed.
function plainNumber(x) {
  if (typeof x !== 'number' || !isFinite(x)) return '';
  if (x === 0) return '0';
  return String(Number(x.toPrecision(6)));
}
function texNumber(x) {
  var s = plainNumber(x), m = /^(-?[\d.]+)e([+-])(\d+)$/.exec(s);
  return m ? m[1] + ' \\times 10^{' + (m[2] === '-' ? '-' : '') + m[3] + '}' : s;
}

// opts: { tex: { name: TeX symbol }, values: { name: number } to put the
// numbers in (pi stays pi), number: x -> TeX (default texNumber) }. A number the
// expression writes prints as written (1609.344, not rounded to 1609.34).
// Parentheses come from how tightly each part binds, so "(a+b)*c" prints with
// them and "a*b+c" without; a / b prints as a fraction.
function toTex(ast, opts) {
  var o = opts || {}, sym = o.tex || {}, vals = o.values || null, num = o.number || texNumber;
  function put(n) { return vals !== null && n.t === 'name' && !has(CONSTANTS, n.id) && has(vals, n.id); }
  function numLevel(x) { return x < 0 ? 6 : /\\times/.test(num(x)) ? 5 : 9; }
  // 9 atom or fraction, 8 power, 6 leading minus, 5 product, 4 sum, 3 comparison, 2 and, 1 or
  function lv(n) {
    if (n.t === 'num') return numLevel(n.v);
    if (n.t === 'name') return put(n) ? numLevel(vals[n.id]) : 9;
    if (n.t === 'call') return 9;
    if (n.t === 'neg' || n.t === 'not') return 6;
    return { '/': 9, '^': 8, '*': 5, '+': 4, '-': 4, '&&': 2, '||': 1 }[n.op] || 3;
  }
  function paren(s) { return '\\left(' + s + '\\right)'; }
  function wrap(n, yes) { var s = p(n); return yes ? paren(s) : s; }
  function call(n) {
    var a = n.args.map(p);
    switch (n.fn) {
      case 'sqrt': return '\\sqrt{' + a[0] + '}';
      case 'abs': return '\\left|' + a[0] + '\\right|';
      case 'log10': return '\\log_{10}' + paren(a[0]);
      case 'asin': return '\\arcsin' + paren(a[0]);
      case 'acos': return '\\arccos' + paren(a[0]);
      case 'atan': return '\\arctan' + paren(a[0]);
      case 'atan2': return '\\operatorname{atan2}' + paren(a.join(', '));
      default: return '\\' + n.fn + paren(a.join(', '));
    }
  }
  function times(left, right) {
    var digitsLeft = /\d$/.test(left), digitsRight = /^[\d.]/.test(right);
    if (digitsLeft && /^\\pi/.test(right)) return '';
    if (/\\text\{[^{}]*\}$/.test(left) || /^\\text\{/.test(right)) return ' \\times ';   // words need the sign: 0.4536 × weight
    if (vals !== null || digitsRight) return ' \\times ';
    return '\\,';
  }
  function p(n) {
    switch (n.t) {
      case 'num': return !o.number && typeof n.s === 'string' && /^\d+(?:\.\d+)?$/.test(n.s) ? n.s : num(n.v);
      case 'name':
        if (has(CONSTANTS, n.id)) return '\\pi';
        if (put(n)) return num(vals[n.id]);
        return has(sym, n.id) ? sym[n.id] : '\\mathrm{' + n.id.replace(/_/g, '\\_') + '}';
      case 'neg': { var la = lv(n.a); return '-' + wrap(n.a, la < 5 || la === 6); }
      case 'not': return '\\lnot ' + wrap(n.a, lv(n.a) < 9);
      case 'call': return call(n);
      case 'bin': {
        var l = lv(n.a), r = lv(n.b);
        switch (n.op) {
          case '+': return wrap(n.a, l < 4) + ' + ' + wrap(n.b, r < 4 || r === 6);
          case '-': return wrap(n.a, l < 4) + ' - ' + wrap(n.b, r <= 4 || r === 6);
          case '*': { var L = wrap(n.a, l < 5), R = wrap(n.b, r < 5 || r === 6); return L + times(L, R) + R; }
          case '/': return '\\frac{' + p(n.a) + '}{' + p(n.b) + '}';
          case '^': return wrap(n.a, l < 9 || (n.a.t === 'bin' && n.a.op === '/')) + '^{' + p(n.b) + '}';
          default: {   // a comparison (3) groups a comparison; && (2) groups ||; || (1) groups nothing
            var own = lv(n);
            return wrap(n.a, l < own || (own === 3 && l === 3)) + ' ' + OP_TEX[n.op] + ' ' + wrap(n.b, r < own || (own === 3 && r === 3));
          }
        }
      }
    }
    return '';
  }
  return p(ast);
}

// ── a runner's numbers ────────────────────────────────────────────
// equations.json may list the module's metrics, the numbers a runner has from a
// watch or Training Analysis (cadence, ground contact time, pace...), and
// derived quantities worked out from them ("60 / cadence_spm"). A variable's
// "from" then lets its box give way to those metrics. A pace metric is typed as
// minutes:seconds and reaches the expressions in seconds.

// A typed pace in seconds: "6:42" (minutes:seconds) or "6.7" (minutes); NaN when it does not read.
function parsePace(text) {
  var s = String(text == null ? '' : text).trim(), m = /^(\d{1,3}):([0-5]?\d(?:\.\d+)?)$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(s) ? Number(s) * 60 : NaN;
}
// Seconds as minutes:seconds, to a tenth of a second: 402 -> "6:42", 402.25 -> "6:42.3".
function paceText(sec) {
  if (typeof sec !== 'number' || !isFinite(sec) || sec < 0) return '';
  var t = Math.round(sec * 10), m = Math.floor(t / 600), r = (t - m * 600) / 10;
  return m + ':' + (r < 10 ? '0' : '') + String(r);
}

// { metrics: { id: metric }, derived: { id: { def, ast } } }. A derived quantity
// whose expression does not read is left out (the validator reports it).
function compileRun(metrics, derived) {
  var out = { metrics: Object.create(null), derived: Object.create(null) };
  (Array.isArray(metrics) ? metrics : []).forEach(function (m) { if (m && typeof m.id === 'string') out.metrics[m.id] = m; });
  (Array.isArray(derived) ? derived : []).forEach(function (d) {
    var r = d && typeof d.id === 'string' ? parse(d.expr) : null;
    if (r && !r.error) out.derived[d.id] = { def: d, ast: r.ast };
  });
  return out;
}

// What a "from" expression uses, first use first: { vars (of the equation, given
// as vars: { id: anything }), derived, metrics (with those its derived quantities use) }.
function runNeeds(ast, run, vars) {
  var out = { vars: [], derived: [], metrics: [] };
  function add(list, id) { if (list.indexOf(id) === -1) list.push(id); }
  names(ast).forEach(function (n) {
    if (has(run.derived, n)) {
      add(out.derived, n);
      names(run.derived[n].ast).forEach(function (k) { if (has(run.metrics, k)) add(out.metrics, k); });
    } else if (has(run.metrics, n)) add(out.metrics, n);
    else if (has(vars, n)) add(out.vars, n);
  });
  return out;
}

// ── equations ─────────────────────────────────────────────────────
// An equation's expressions as trees: { forms: [{ for, ast }], also: [ast], notes: [ast] },
// or null when one does not read (the validator reports which).
function compileEquation(eq) {
  if (!eq || !Array.isArray(eq.solve) || !eq.solve.length) return null;
  var out = { forms: [], also: [], notes: [] };
  for (var i = 0; i < eq.solve.length; i++) {
    var s = eq.solve[i], r = parse(s && s.expr);
    if (r.error) return null;
    out.forms.push({ for: s.for, ast: r.ast });
  }
  var also = Array.isArray(eq.also) ? eq.also : [], notes = Array.isArray(eq.notes) ? eq.notes : [];
  for (var j = 0; j < also.length; j++) { var ra = parse(also[j] && also[j].expr); if (ra.error) return null; out.also.push(ra.ast); }
  for (var k = 0; k < notes.length; k++) { var rn = parse(notes[k] && notes[k].if); if (rn.error) return null; out.notes.push(rn.ast); }
  return out;
}

// Why a name cannot be a variable or constant id, or null.
function nameProblem(id) {
  if (typeof id !== 'string' || !NAME_RE.test(id)) return 'must be a letter, then letters, digits or "_" (a name the expressions can use), not "' + id + '"';
  if (has(FUNCTIONS, id) || has(CONSTANTS, id)) return '"' + id + '" is a function or constant of the expressions; choose another id';
  return null;
}

function close(a, b) { return isFinite(a) && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b)) + 1e-12; }

// The checks the validator cannot make by field type. eq has passed those
// (vars a list of { id }, solve a non-empty list of { for, expr }); constants:
// [{ id, value }] of the module. Each problem: { path (inside the equation),
// message, level: 'error' | 'warning' }.
//
// The calculator starts with every variable but solve[0]'s at its example and
// computes that one; every other form must then give back its variable's
// example from the rest, so a wrong rearrangement cannot reach the page.
//
// run: compileRun() of the module's metrics and derived quantities, for the
// variables' "from" (its expression may use those, the constants and the
// equation's other variables). A from may use a variable whose own from uses
// none; a calculator asks for each metric once; and at the metrics' examples
// a from must come within 2% of its variable's starting value, so swapping a
// box for the metrics keeps the answer (a wrong conversion is far further off).
function checkEquation(eq, constants, run) {
  var out = [];
  function err(path, message) { out.push({ path: path, message: message, level: 'error' }); }
  function warn(path, message) { out.push({ path: path, message: message, level: 'warning' }); }
  var consts = {}, vars = {}, varAt = {};
  (constants || []).forEach(function (c) { if (c && typeof c.id === 'string') consts[c.id] = c.value; });
  (eq.vars || []).forEach(function (v, i) {
    if (!v || typeof v.id !== 'string') return;
    var why = nameProblem(v.id);
    if (why) { err('vars[' + i + '].id', why); return; }
    if (has(consts, v.id)) { err('vars[' + i + '].id', '"' + v.id + '" is also one of the module\'s constants'); return; }
    vars[v.id] = v;
    varAt[v.id] = 'vars[' + i + ']';
  });
  function known(id) { return has(vars, id) || has(consts, id); }
  function compile(path, src, finds) {
    var r = parse(src);
    if (r.error) { err(path, r.error + (r.at || r.at === 0 ? ' (at character ' + (r.at + 1) + ')' : '') + ' in "' + src + '"'); return null; }
    var used = names(r.ast), unknown = used.filter(function (n) { return !known(n); });
    if (unknown.length) { err(path, 'unknown name' + (unknown.length > 1 ? 's ' : ' ') + unknown.map(function (n) { return '"' + n + '"'; }).join(', ') + ': not a variable of this equation or a constant of the module'); return null; }
    if (finds && used.indexOf(finds) !== -1) { err(path, 'uses ' + finds + ', the variable it finds'); return null; }
    return r.ast;
  }
  var forms = [], seenFor = {};
  (eq.solve || []).forEach(function (s, i) {
    var at = 'solve[' + i + ']';
    forms[i] = null;
    if (!s) return;
    if (!has(vars, s.for)) { err(at + '.for', '"' + s.for + '" is not one of vars[]'); return; }
    if (seenFor[s.for]) { err(at + '.for', s.for + ' is found twice'); return; }
    seenFor[s.for] = true;
    forms[i] = compile(at + '.expr', s.expr, s.for);
  });
  var also = (Array.isArray(eq.also) ? eq.also : []).map(function (a, i) { return a ? compile('also[' + i + '].expr', a.expr) : null; });
  var notes = (Array.isArray(eq.notes) ? eq.notes : []).map(function (n, i) { return n ? compile('notes[' + i + '].if', n.if) : null; });

  var R = run || { metrics: {}, derived: {} }, froms = {}, owner = {};
  Object.keys(vars).forEach(function (id) {
    var f = vars[id].from;
    if (!f || typeof f.expr !== 'string') return;
    var at = varAt[id] + '.from.expr', r = parse(f.expr);
    if (r.error) { err(at, r.error + (r.at || r.at === 0 ? ' (at character ' + (r.at + 1) + ')' : '') + ' in "' + f.expr + '"'); return; }
    var unknown = names(r.ast).filter(function (n) { return !known(n) && !has(R.metrics, n) && !has(R.derived, n); });
    if (unknown.length) { err(at, 'unknown name' + (unknown.length > 1 ? 's ' : ' ') + unknown.map(function (n) { return '"' + n + '"'; }).join(', ') + ': not a variable of this equation, or a constant, metric or derived quantity of the module'); return; }
    var need = runNeeds(r.ast, R, vars);
    if (need.vars.indexOf(id) !== -1) { err(at, 'uses ' + id + ', the variable it stands in for'); return; }
    if (!need.metrics.length) { err(at, 'uses none of the module\'s metrics, so there is nothing to type in its place'); return; }
    if ((eq.solve || []).length === 1 && eq.solve[0] && eq.solve[0].for === id) warn(varAt[id] + '.from', 'not used: ' + id + ' is the one variable the calculator finds, so it never has a box');
    froms[id] = { ast: r.ast, need: need };
  });
  Object.keys(froms).forEach(function (id) {
    var at = varAt[id] + '.from.expr';
    froms[id].need.vars.forEach(function (v) {
      if (froms[v] && froms[v].need.vars.length) err(at, 'uses ' + v + ', whose own from uses another variable: one step at most');
    });
    froms[id].need.metrics.forEach(function (m) {
      if (has(owner, m)) err(at, 'asks for ' + m + ', as ' + varAt[owner[m]] + '.from does: a calculator asks for each metric once, so use ' + owner[m] + ' here instead');
      else owner[m] = id;
    });
  });

  var used = {};
  (eq.solve || []).forEach(function (s) { if (s) used[s.for] = true; });
  forms.concat(also, notes).forEach(function (ast) { if (ast) names(ast).forEach(function (n) { used[n] = true; }); });
  Object.keys(froms).forEach(function (id) { froms[id].need.vars.forEach(function (n) { used[n] = true; }); });
  Object.keys(vars).forEach(function (id) { if (!used[id]) warn(varAt[id], id + ' is not used by any expression'); });

  var first = eq.solve && eq.solve[0] && has(vars, eq.solve[0].for) ? eq.solve[0].for : null;
  var values = {}, missing = false;
  Object.keys(consts).forEach(function (k) { values[k] = consts[k]; });
  Object.keys(vars).forEach(function (id) {
    var v = vars[id], at = varAt[id] + '.example';
    if (id === first) {
      if (v.example !== undefined) warn(at, 'not used: solve[0] finds ' + id + ', so the calculator starts by computing it; remove it');
      return;
    }
    if (typeof v.example !== 'number' || !isFinite(v.example)) {
      err(at, v.example === undefined ? 'missing: the calculator starts from it' : 'must be a number');
      missing = true;
      return;
    }
    values[id] = v.example;
  });
  if (missing || !first || !forms[0] || out.some(function (p) { return p.level === 'error'; })) return out;

  var start = evaluate(forms[0], values);
  if (!isFinite(start)) { err('solve[0].expr', 'gives no number from the examples'); return out; }
  values[first] = start;
  forms.forEach(function (ast, i) {
    if (!i || !ast) return;
    var target = eq.solve[i].for, inputs = {};
    Object.keys(values).forEach(function (k) { if (k !== target) inputs[k] = values[k]; });
    var got = evaluate(ast, inputs), want = values[target];
    if (!close(got, want)) {
      err('solve[' + i + '].expr', 'gives ' + (isFinite(got) ? plainNumber(got) : 'no number') + ' for ' + target + ' from the other examples (with ' + first + ' = ' +
        plainNumber(start) + ' from solve[0]), not its example ' + plainNumber(want) + ': check the rearrangement');
    }
  });
  also.forEach(function (ast, i) { if (ast && !isFinite(evaluate(ast, values))) err('also[' + i + '].expr', 'gives no number from the examples'); });

  if (out.some(function (p) { return p.level === 'error'; })) return out;
  var withRun = {};
  Object.keys(values).forEach(function (k) { withRun[k] = values[k]; });
  Object.keys(R.metrics).forEach(function (m) { withRun[m] = R.metrics[m].example; });
  Object.keys(R.derived).forEach(function (d) { withRun[d] = evaluate(R.derived[d].ast, withRun); });
  Object.keys(froms).forEach(function (id) {
    var at = varAt[id] + '.from.expr', got = evaluate(froms[id].ast, withRun), want = values[id];
    if (!isFinite(got)) err(at, 'gives no number from the metrics\' examples');
    else if (!(Math.abs(got - want) <= 0.02 * Math.abs(want))) {
      err(at, 'gives ' + plainNumber(got) + ' for ' + id + ' from the metrics\' examples, more than 2% from its starting value ' + plainNumber(want) + ': check the expression, or the examples');
    }
  });
  return out;
}

var api = { parse: parse, names: names, evaluate: evaluate, toTex: toTex, texNumber: texNumber, plainNumber: plainNumber,
  compileEquation: compileEquation, compileRun: compileRun, runNeeds: runNeeds, parsePace: parsePace, paceText: paceText,
  checkEquation: checkEquation, nameProblem: nameProblem, FUNCTIONS: Object.keys(FUNCTIONS), NAME_RE: NAME_RE };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.CourseFormula = api;
})(this);
