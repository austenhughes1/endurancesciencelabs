// ════════════════════════════════════════════════════════════════
// courses/course-formula.test.js
//
// The equation sheet's expressions (courses/lib/course-formula.js): reading,
// arithmetic, the TeX of the working, and the checks the validator runs on
// each equation (names, examples, rearrangements). Made-up equations only.
//   node courses/course-formula.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var F = require('./lib/course-formula.js');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  var g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.log('  FAIL ' + label + ': got ' + g + ', want ' + w); }
}
function near(label, got, want) {
  checks++;
  if (!(Math.abs(got - want) <= 1e-12 * Math.max(1, Math.abs(want)))) { failures++; console.log('  FAIL ' + label + ': got ' + got + ', want ' + want); }
}
function val(src, values) { var r = F.parse(src); return r.error ? 'error: ' + r.error : F.evaluate(r.ast, values || {}); }
function err(src) { var r = F.parse(src); return r.error ? [r.error, r.at] : 'no error'; }
function tex(src, opts) { var r = F.parse(src); return r.error ? 'error: ' + r.error : F.toTex(r.ast, opts); }

// ── reading and arithmetic ──
eq('precedence: * before +', val('1 + 2 * 3'), 7);
eq('parentheses', val('(1 + 2) * 3'), 9);
eq('^ is right-associative', val('2 ^ 3 ^ 2'), 512);
eq('a leading minus binds looser than ^', val('-2 ^ 2'), -4);
eq('a negative base needs parentheses', val('(-2) ^ 2'), 4);
eq('a minus in an exponent', val('2 ^ -1'), 0.5);
eq('/ is left-associative', val('10 / 4 / 5'), 0.5);
eq('- is left-associative', val('10 - 4 - 3'), 3);
eq('unary plus', val('+3'), 3);
eq('number forms', [val('1e3'), val('.5'), val('2.5e-1'), val('7.')], [1000, 0.5, 0.25, 7]);
eq('names take their values', val('m * g * h', { m: 70, g: 10, h: 0.5 }), 350);
near('pi', val('2 * pi'), 2 * Math.PI);
eq('functions', [val('sqrt(16)'), val('max(2, 3)'), val('min(2, 3)'), val('abs(-4)'), val('log10(1000)')], [4, 3, 2, 4, 3]);
near('ln and exp', val('ln(exp(2))'), 2);
near('atan2', val('atan2(1, 1)'), Math.PI / 4);
eq('comparisons are 1 or 0', [val('3 > 2'), val('3 < 2'), val('2 <= 2'), val('2 >= 3'), val('2 == 2'), val('2 != 2')], [1, 0, 1, 0, 1, 0]);
eq('&&, || and !', [val('1 < 2 && 2 < 3'), val('1 > 2 || 2 > 3'), val('!(1 > 2)')], [1, 0, 1]);
eq('a comparison with no number is false', [val('x > 0'), val('x != 1'), val('!(x > 0)')], [0, 0, 1]);
eq('a name with no value gives NaN', isNaN(val('x + 1')), true);
eq('names: first use first, once, not pi', F.names(F.parse('m * g * h + m / pi').ast), ['m', 'g', 'h']);

// ── what does not read ──
eq('empty', err('  '), ['empty', 0]);
eq('a dangling operator', err('2 +'), ['expected a number, a name or "(" but found the end', 3]);
eq('no implicit multiplication', err('2pi'), ['expected an operator but found "pi"', 1]);
eq('an unknown function', err('foo(2)'), ['unknown function "foo"', 0]);
eq('a function with the wrong count', err('sqrt(1, 2)'), ['sqrt takes 1 value, not 2', 0]);
eq('a function name alone', err('sqrt + 1'), ['"sqrt" is a function: write sqrt(...)', 0]);
eq('an unclosed parenthesis', err('(1 + 2'), ['expected ")" but found the end', 6]);
eq('a chained comparison', err('1 < x < 3'), ['join two comparisons with &&', 6]);
eq('an unknown character', err('2 $ 3'), ['unexpected "$"', 2]);
eq('two numbers in a row', err('1.2.3'), ['expected an operator but found ".3"', 3]);
eq('a cap on length', err(new Array(202).join('1+') + '1')[0], 'longer than 400 characters');
eq('not a string', err(12), ['empty', 0]);

// ── TeX: symbols ──
var SYM = { cadence: '\\text{cadence}', T_step: 'T_{step}', t_c: 't_c', t_f: 't_f', m: 'm', g: 'g', f: 'f', A: 'A', KE: 'KE', v: 'v', v1: 'v_1', v2: 'v_2', DF: 'DF', a: 'a', b: 'b', c: 'c', x: 'x', y: 'y' };
eq('a fraction', tex('60 / cadence', { tex: SYM }), '\\frac{60}{\\text{cadence}}');
eq('a product under a fraction', tex('t_c / (2 * T_step)', { tex: SYM }), '\\frac{t_c}{2\\,T_{step}}');
eq('the half-sine peak', tex('pi / 2 * m * g * (t_f / t_c + 1)', { tex: SYM }), '\\frac{\\pi}{2}\\,m\\,g\\,\\left(\\frac{t_f}{t_c} + 1\\right)');
eq('a number before pi', tex('2 * pi * f * A', { tex: SYM }), '2\\pi\\,f\\,A');
eq('a power of a product', tex('(2 * pi * f)^2 * A', { tex: SYM }), '\\left(2\\pi\\,f\\right)^{2}\\,A');
eq('a square root', tex('sqrt(2 * KE / m)', { tex: SYM }), '\\sqrt{\\frac{2\\,KE}{m}}');
eq('subscripts with powers', tex('v2^2 - v1^2', { tex: SYM }), 'v_2^{2} - v_1^{2}');
eq('minus groups on the right only', [tex('a - (b - c)', { tex: SYM }), tex('a - b - c', { tex: SYM }), tex('a + (b + c)', { tex: SYM })],
  ['a - \\left(b - c\\right)', 'a - b - c', 'a + b + c']);
eq('a leading minus', [tex('-(a + b)', { tex: SYM }), tex('-a * b', { tex: SYM }), tex('a * -b', { tex: SYM }), tex('a + -b', { tex: SYM })],
  ['-\\left(a + b\\right)', '-a\\,b', 'a\\,\\left(-b\\right)', 'a + \\left(-b\\right)']);
eq('a fraction raised to a power', tex('(a / b)^2', { tex: SYM }), '\\left(\\frac{a}{b}\\right)^{2}');
eq('a number after a symbol', tex('x * 2', { tex: SYM }), 'x \\times 2');
eq('a sum times a symbol', tex('(a + b) * c', { tex: SYM }), '\\left(a + b\\right)\\,c');
eq('comparisons', [tex('DF >= 0.5', { tex: SYM }), tex('x != 1 && y < 2', { tex: SYM })], ['DF \\ge 0.5', 'x \\ne 1 \\land y < 2']);
eq('functions', [tex('atan2(y, x)', { tex: SYM }), tex('abs(x)', { tex: SYM }), tex('sin(x)', { tex: SYM }), tex('log10(x)', { tex: SYM }), tex('asin(x)', { tex: SYM })],
  ['\\operatorname{atan2}\\left(y, x\\right)', '\\left|x\\right|', '\\sin\\left(x\\right)', '\\log_{10}\\left(x\\right)', '\\arcsin\\left(x\\right)']);
eq('a name with no symbol', tex('T_step * 2'), '\\mathrm{T\\_step} \\times 2');

// ── TeX: the numbers put in ──
eq('numbers in a fraction', tex('60 / cadence', { tex: SYM, values: { cadence: 180 } }), '\\frac{60}{180}');
eq('numbers in the half-sine peak', tex('pi / 2 * m * g * (t_f / t_c + 1)', { tex: SYM, values: { m: 70, g: 9.81, t_f: 0.0933, t_c: 0.24 } }),
  '\\frac{\\pi}{2} \\times 70 \\times 9.81 \\times \\left(\\frac{0.0933}{0.24} + 1\\right)');
eq('a negative number in a product', tex('m * x', { tex: SYM, values: { m: 70, x: -0.2 } }), '70 \\times \\left(-0.2\\right)');
eq('a negative number after a minus', tex('a - x', { tex: SYM, values: { a: 1, x: -2 } }), '1 - \\left(-2\\right)');
eq('a negative base', tex('x^2', { tex: SYM, values: { x: -2 } }), '\\left(-2\\right)^{2}');
eq('powers of numbers', tex('v2^2 - v1^2', { tex: SYM, values: { v2: 3.8, v1: 4 } }), '3.8^{2} - 4^{2}');
eq('a tiny number', [tex('x * 2', { tex: SYM, values: { x: 1.5e-7 } }), tex('x^2', { tex: SYM, values: { x: 1.5e-7 } })],
  ['1.5 \\times 10^{-7} \\times 2', '\\left(1.5 \\times 10^{-7}\\right)^{2}']);
eq('pi stays pi', tex('2 * pi * f', { tex: SYM, values: { f: 10 } }), '2\\pi \\times 10');
eq('a word in a product takes a times sign', [tex('0.4536 * weight', { tex: { weight: '\\text{weight}' } }), tex('2 * cadence * t_c', { tex: SYM })],
  ['0.4536 \\times \\text{weight}', '2 \\times \\text{cadence} \\times t_c']);
eq('a number the expression writes prints as written', [tex('1609.344 / x', { tex: SYM }), tex('1609.344 / x', { tex: SYM, values: { x: 402 } }), tex('0.4536 * x', { tex: SYM })],
  ['\\frac{1609.344}{x}', '\\frac{1609.344}{402}', '0.4536\\,x']);
eq('... except in powers of ten, or without its 0', [tex('1e-7 * x', { tex: SYM }), tex('.5 * x', { tex: SYM })], ['1 \\times 10^{-7}\\,x', '0.5\\,x']);
eq('only the named values go in', tex('m * g', { tex: SYM, values: { m: 70 } }), '70 \\times g');
eq('plain numbers', [F.plainNumber(1 / 3), F.plainNumber(180), F.plainNumber(-0), F.plainNumber(1497.85), F.plainNumber(1e-7), F.plainNumber(NaN)],
  ['0.333333', '180', '0', '1497.85', '1e-7', '']);
eq('TeX numbers', [F.texNumber(1e-7), F.texNumber(2.5e21), F.texNumber(-0.25)], ['1 \\times 10^{-7}', '2.5 \\times 10^{21}', '-0.25']);

// ── equations ──
function stepTime() {
  return {
    id: 'pretend-step', title: 'Pretend step time', lesson: 'l01', tex: 'T = 60 / c',
    vars: [{ id: 'cadence', tex: 'c', name: 'Cadence', unit: 'steps/min', example: 180 }, { id: 'T_step', tex: 'T', name: 'Step time', unit: 's' }],
    solve: [{ for: 'T_step', expr: '60 / cadence' }, { for: 'cadence', expr: '60 / T_step' }],
    also: [{ name: 'Stride time', unit: 's', expr: '2 * T_step' }],
    notes: [{ if: 'T_step > 1', text: 'Slow.' }]
  };
}
function pe() {
  return {
    id: 'pretend-pe', title: 'Pretend PE', lesson: 'l01', tex: 'PE = mgh',
    vars: [{ id: 'm', tex: 'm', name: 'Mass', example: 70 }, { id: 'h', tex: 'h', name: 'Height', example: 0.08 }, { id: 'PE', tex: 'PE', name: 'Energy' }],
    solve: [{ for: 'PE', expr: 'm * g * h' }, { for: 'h', expr: 'PE / (m * g)' }, { for: 'm', expr: 'PE / (g * h)' }]
  };
}
var G = [{ id: 'g', value: 9.81 }];
function problems(e, consts, run) { return F.checkEquation(e, consts || [], run).map(function (p) { return p.level + ' ' + p.path + ': ' + p.message; }); }
function edit(make, fn) { var e = make(); fn(e); return e; }

var compiled = F.compileEquation(stepTime());
eq('compile: forms, also and notes', [compiled.forms.map(function (f) { return f.for; }), compiled.also.length, compiled.notes.length], [['T_step', 'cadence'], 1, 1]);
near('compile: the forms compute', F.evaluate(compiled.forms[0].ast, { cadence: 180 }), 1 / 3);
eq('compile: an expression that does not read', F.compileEquation(edit(stepTime, function (e) { e.also[0].expr = '2 *'; })), null);
eq('compile: no forms', F.compileEquation({ solve: [] }), null);

eq('check: a good equation', problems(stepTime()), []);
eq('check: a good equation with a constant', problems(pe(), G), []);
eq('check: a wrong rearrangement is caught', problems(edit(stepTime, function (e) { e.solve[1].expr = 'T_step / 60'; })),
  ['error solve[1].expr: gives 0.00555556 for cadence from the other examples (with T_step = 0.333333 from solve[0]), not its example 180: check the rearrangement']);
eq('check: a rearrangement off by a constant', problems(edit(pe, function (e) { e.solve[1].expr = 'PE / m'; }), G),
  ['error solve[1].expr: gives 0.7848 for h from the other examples (with PE = 54.936 from solve[0]), not its example 0.08: check the rearrangement']);
eq('check: an unknown name', problems(edit(stepTime, function (e) { e.solve[0].expr = '60 / cadance'; })),
  ['error solve[0].expr: unknown name "cadance": not a variable of this equation or a constant of the module']);
eq('check: a constant the module lacks', problems(pe()).slice(0, 1),
  ['error solve[0].expr: unknown name "g": not a variable of this equation or a constant of the module']);
eq('check: a form that uses what it finds', problems(edit(stepTime, function (e) { e.solve[1].expr = '60 / T_step + cadence * 0'; })),
  ['error solve[1].expr: uses cadence, the variable it finds']);
eq('check: a form for a name that is not a variable', problems(edit(stepTime, function (e) { e.solve[1].for = 'cadense'; })),
  ['error solve[1].for: "cadense" is not one of vars[]']);
eq('check: a variable found twice', problems(edit(stepTime, function (e) { e.solve[1].for = 'T_step'; e.solve[1].expr = '60 / cadence'; })),
  ['error solve[1].for: T_step is found twice']);
eq('check: an expression that does not read names the character', problems(edit(stepTime, function (e) { e.solve[0].expr = '60 // cadence'; })),
  ['error solve[0].expr: expected a number, a name or "(" but found "/" (at character 5) in "60 // cadence"']);
eq('check: a missing example', problems(edit(stepTime, function (e) { delete e.vars[0].example; })),
  ['error vars[0].example: missing: the calculator starts from it']);
eq('check: an example that is not a number', problems(edit(stepTime, function (e) { e.vars[0].example = '180'; })),
  ['error vars[0].example: must be a number']);
eq('check: an example for what solve[0] finds', problems(edit(stepTime, function (e) { e.vars[1].example = 0.3; })),
  ['warning vars[1].example: not used: solve[0] finds T_step, so the calculator starts by computing it; remove it']);
eq('check: a variable nothing uses', problems(edit(stepTime, function (e) { e.vars.push({ id: 'spare', tex: 's', name: 'Spare', example: 1 }); })),
  ['warning vars[2]: spare is not used by any expression']);
eq('check: a variable used only by also counts', problems(edit(stepTime, function (e) {
  e.vars.push({ id: 'mass', tex: 'm', name: 'Mass', example: 70 }); e.also.push({ name: 'Per kg', expr: 'T_step / mass' });
})), []);
eq('check: bad variable ids', problems(edit(stepTime, function (e) { e.vars.push({ id: '2x', example: 1 }, { id: 'sqrt', example: 1 }, { id: 'pi', example: 1 }); })), [
  'error vars[2].id: must be a letter, then letters, digits or "_" (a name the expressions can use), not "2x"',
  'error vars[3].id: "sqrt" is a function or constant of the expressions; choose another id',
  'error vars[4].id: "pi" is a function or constant of the expressions; choose another id']);
eq('check: a variable named like a constant', problems(edit(pe, function (e) { e.vars[0].id = 'g'; }), G)[0],
  'error vars[0].id: "g" is also one of the module\'s constants');
eq('check: a start that gives no number', problems(edit(stepTime, function (e) { e.vars[0].example = 0; })),
  ['error solve[0].expr: gives no number from the examples']);
eq('check: an also row that gives no number', problems(edit(stepTime, function (e) { e.also[0].expr = 'sqrt(0 - T_step)'; })),
  ['error also[0].expr: gives no number from the examples']);
eq('check: a note that does not read', problems(edit(stepTime, function (e) { e.notes[0].if = 'T_step >'; })),
  ['error notes[0].if: expected a number, a name or "(" but found the end (at character 9) in "T_step >"']);
eq('check: a square-root rearrangement passes', problems({
  id: 'pretend-ke', title: 'KE', lesson: 'l01', tex: 'KE',
  vars: [{ id: 'm', tex: 'm', name: 'Mass', example: 70 }, { id: 'v1', tex: 'v_1', name: 'Speed before', example: 4 }, { id: 'v2', tex: 'v_2', name: 'Speed after', example: 3.8 }, { id: 'dKE', tex: '\\Delta KE', name: 'Change' }],
  solve: [{ for: 'dKE', expr: '0.5 * m * (v2^2 - v1^2)' }, { for: 'v2', expr: 'sqrt(v1^2 + 2 * dKE / m)' }, { for: 'v1', expr: 'sqrt(v2^2 - 2 * dKE / m)' }, { for: 'm', expr: '2 * dKE / (v2^2 - v1^2)' }]
}), []);
eq('name problems', [F.nameProblem('t_c'), F.nameProblem('_x') !== null, F.nameProblem('ln') !== null], [null, true, true]);

// ── a runner's numbers ──
eq('pace: minutes:seconds', [F.parsePace('6:42'), F.parsePace(' 06:07 '), F.parsePace('6:7'), F.parsePace('6:42.5'), F.parsePace('0:59')], [402, 367, 367, 402.5, 59]);
eq('pace: plain minutes', [F.parsePace('6'), F.parsePace('6.5'), F.parsePace('.5')], [360, 390, 30]);
eq('pace: what does not read', [F.parsePace('6:60'), F.parsePace('-6:42'), F.parsePace(''), F.parsePace('6:42 /mi'), F.parsePace('1:02:03'), F.parsePace(null)].map(isNaN),
  [true, true, true, true, true, true]);
eq('pace: as text', [F.paceText(402), F.paceText(402.25), F.paceText(367), F.paceText(59.96), F.paceText(5), F.paceText(3600), F.paceText(-1), F.paceText(NaN)],
  ['6:42', '6:42.3', '6:07', '1:00', '0:05', '60:00', '', '']);

var RUN = F.compileRun([
  { id: 'cadence_spm', tex: '\\text{cadence}', name: 'Cadence', unit: 'steps/min', example: 180 },
  { id: 'gct_ms', tex: '\\text{GCT}', name: 'Ground contact time', unit: 'ms', example: 240 },
  { id: 'weight_lb', tex: '\\text{weight}', name: 'Body weight', unit: 'lb', example: 154.3 }
], [
  { id: 'step_s', tex: 'T_{step}', unit: 's', expr: '60 / cadence_spm' },
  { id: 'contact_s', tex: 't_c', unit: 's', expr: 'gct_ms / 1000' },
  { id: 'mass_kg', tex: 'm', unit: 'kg', expr: '0.4536 * weight_lb' },
  { id: 'broken', tex: 'b', expr: '2 *' }
]);
eq('run: metrics and derived by id; one that does not read is left out', [Object.keys(RUN.metrics), Object.keys(RUN.derived)],
  [['cadence_spm', 'gct_ms', 'weight_lb'], ['step_s', 'contact_s', 'mass_kg']]);
function needs(src, vars) { return F.runNeeds(F.parse(src).ast, RUN, vars || {}); }
eq('run: what a from uses, first use first (constants are none of them)', needs('pi / 2 * m * g * (step_s / contact_s)', { m: 1, F: 1 }),
  { vars: ['m'], derived: ['step_s', 'contact_s'], metrics: ['cadence_spm', 'gct_ms'] });
eq('run: a metric used directly', needs('gct_ms / 1000'), { vars: [], derived: [], metrics: ['gct_ms'] });

function flight() {
  return {
    id: 'pretend-flight', title: 'Pretend flight time', lesson: 'l01', tex: 't_f = T - t_c',
    vars: [{ id: 'T_step', tex: 'T', name: 'Step time', unit: 's', example: 0.3333, from: { expr: 'step_s' } },
      { id: 't_c', tex: 't_c', name: 'Contact time', unit: 's', example: 0.24, from: { expr: 'contact_s' } },
      { id: 't_f', tex: 't_f', name: 'Flight time', unit: 's' }],
    solve: [{ for: 't_f', expr: 'T_step - t_c' }, { for: 't_c', expr: 'T_step - t_f' }, { for: 'T_step', expr: 't_f + t_c' }]
  };
}
eq('from: good conversions', problems(flight(), [], RUN), []);
eq('from: a box solve[0] finds starts from its computed value', problems(edit(stepTime, function (e) { e.vars[1].from = { expr: 'step_s' }; }), [], RUN), []);
eq('from: ... and is held to it', problems(edit(stepTime, function (e) { e.vars[1].from = { expr: '2 * step_s' }; }), [], RUN),
  ['error vars[1].from.expr: gives 0.666667 for T_step from the metrics\' examples, more than 2% from its starting value 0.333333: check the expression, or the examples']);
eq('from: without the module\'s metrics, the names are unknown', problems(flight()), [
  'error vars[0].from.expr: unknown name "step_s": not a variable of this equation, or a constant, metric or derived quantity of the module',
  'error vars[1].from.expr: unknown name "contact_s": not a variable of this equation, or a constant, metric or derived quantity of the module']);
eq('from: a wrong conversion is caught', problems(edit(flight, function (e) { e.vars[1].from.expr = 'gct_ms / 100'; }), [], RUN),
  ['error vars[1].from.expr: gives 2.4 for t_c from the metrics\' examples, more than 2% from its starting value 0.24: check the expression, or the examples']);
eq('from: within 2% passes (0.3333 against 60 / 180)', problems(edit(flight, function (e) { e.vars[0].example = 0.33; }), [], RUN), []);
eq('from: a metric asked for twice', problems(edit(flight, function (e) { e.vars[2].from = { expr: 'step_s - t_c' }; }), [], RUN),
  ['error vars[2].from.expr: asks for cadence_spm, as vars[0].from does: a calculator asks for each metric once, so use T_step here instead']);
eq('from: using another box, one step only', problems({
  id: 'pretend-chain', title: 'Chain', lesson: 'l01', tex: 'y',
  vars: [{ id: 'tc', tex: 't_c', name: 'Contact', example: 0.24, from: { expr: 'contact_s' } },
    { id: 'tf', tex: 't_f', name: 'Flight', example: 0.0933, from: { expr: 'step_s - tc' } },
    { id: 'm', tex: 'm', name: 'Mass', example: 70, from: { expr: 'mass_kg + 0 * tf' } },
    { id: 'y', tex: 'y', name: 'Sum' }],
  solve: [{ for: 'y', expr: 'tc + tf + m' }, { for: 'm', expr: 'y - tc - tf' }]
}, [], RUN), ['error vars[2].from.expr: uses tf, whose own from uses another variable: one step at most']);
eq('from: not the variable itself', problems(edit(flight, function (e) { e.vars[0].from.expr = 'step_s + 0 * T_step'; }), [], RUN),
  ['error vars[0].from.expr: uses T_step, the variable it stands in for']);
eq('from: a name nobody has', problems(edit(flight, function (e) { e.vars[0].from.expr = 'stepp_s'; }), [], RUN),
  ['error vars[0].from.expr: unknown name "stepp_s": not a variable of this equation, or a constant, metric or derived quantity of the module']);
eq('from: something to type', problems(edit(flight, function (e) { e.vars[0].from.expr = '0.24 + t_c'; }), [], RUN),
  ['error vars[0].from.expr: uses none of the module\'s metrics, so there is nothing to type in its place']);
eq('from: an expression that does not read', problems(edit(flight, function (e) { e.vars[0].from.expr = '60 /'; }), [], RUN),
  ['error vars[0].from.expr: expected a number, a name or "(" but found the end (at character 5) in "60 /"']);
eq('from: on the one variable found is a warning', problems(edit(flight, function (e) { e.vars[2].from = { expr: 'step_s - t_c' }; e.vars[0].from = undefined; e.solve = e.solve.slice(0, 1); }), [], RUN),
  ['warning vars[2].from: not used: t_f is the one variable the calculator finds, so it never has a box']);
eq('from: a from may use the module\'s constants', problems({
  id: 'pretend-work', title: 'Work', lesson: 'l01', tex: 'W = F d',
  vars: [{ id: 'F', tex: 'F', name: 'Force', example: 686.7, from: { expr: 'mass_kg * g' } }, { id: 'd', tex: 'd', name: 'Distance', example: 0.08 }, { id: 'W', tex: 'W', name: 'Work' }],
  solve: [{ for: 'W', expr: 'F * d' }, { for: 'F', expr: 'W / d' }]
}, G, RUN), []);
eq('from: body weight through a derived mass', problems(edit(pe, function (e) { e.vars[0].from = { expr: 'mass_kg' }; }), G, RUN), []);

console.log(checks + ' checks, ' + failures + ' failures');
process.exit(failures ? 1 : 0);
