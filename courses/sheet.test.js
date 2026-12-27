// ════════════════════════════════════════════════════════════════
// courses/sheet.test.js
//
// The lesson spreadsheet's arithmetic (courses/lib/sheet.js): what a typed
// cell is, Excel's order of operations, references across tabs and whole
// columns, loops, the functions, moving formulas when they're filled, pasting,
// how numbers show, and lesson 10's sums built in the sheet the way a learner
// would, checked against courses/lib/force-curve.js. Every curve is made up;
// the step-rate table is the published one the lesson prints.
//   node courses/sheet.test.js
// ════════════════════════════════════════════════════════════════
'use strict';
var S = require('./lib/sheet.js');
var F = require('./lib/force-curve.js');

var failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); }
}
function close(label, got, want, tol) {
  checks++;
  if (!(typeof got === 'number' && Math.abs(got - want) <= tol)) { failures++; console.log('  FAIL ' + label + ': got ' + JSON.stringify(got) + ', want ' + want + ' ± ' + tol); }
}
function ok(label, cond) { checks++; if (!cond) { failures++; console.log('  FAIL ' + label); } }

// One tab from rows of typed cells; v(...) gives a cell's value.
function book(rows, more) { return { tabs: [{ name: 'Curve', cells: rows }].concat(more || []) }; }
function val(b, a, tab) { var p = S.parseAddr(a), r = S.compute(b); var row = r.values[tab || 0][p.r]; return row ? row[p.c] : undefined; }
function f1(formula, rows) { return val(book([[formula]].concat(rows || [])), 'A1'); }
function code(v) { return v && v.error; }

// ── addresses ─────────────────────────────────────────────────────
eq('column names', [0, 1, 25, 26, 27].map(S.colName), ['A', 'B', 'Z', 'AA', 'AB']);
eq('column numbers', ['A', 'z', 'AA'].map(S.colIndex), [0, 25, 26]);
eq('an address', S.addr(9, 2), 'C10');
eq('reading an address', S.parseAddr('$b$12'), { r: 11, c: 1 });
eq('past column Z is no address', S.parseAddr('AA1'), null);
eq('row 0 is no address', S.parseAddr('A0'), null);

// ── what a typed cell is ──────────────────────────────────────────
eq('numbers as typed', ['12', '-0.5', '.5', '1e-3', '1,234.5', '5%', '+3', '−2'].map(S.numText), [12, -0.5, 0.5, 0.001, 1234.5, 0.05, 3, -2]);
eq('not numbers', ['1,2', 'abc', '1.2.3', '', '12 kg'].map(S.numText), [null, null, null, null, null]);
eq('kinds', ['', '  ', '3', 'Time (ms)', '=A1', '=', "'42"].map(function (x) { var c = S.classify(x); return c.kind + ':' + (c.value === undefined ? c.src : c.value); }),
  ['blank:null', 'blank:null', 'number:3', 'text:Time (ms)', 'formula:A1', 'text:=', 'text:42']);

// ── order of operations, as in Excel ──────────────────────────────
eq('times before plus', f1('=2+3*4'), 14);
eq('brackets first', f1('=(2+3)*4'), 20);
eq('a leading minus before a power: -2^2 is 4', f1('=-2^2'), 4);
eq('but 0-2^2 is -4', f1('=0-2^2'), -4);
eq('powers go left to right: 2^3^2 is 64', f1('=2^3^2'), 64);
eq('a power of a negative', f1('=2^-1'), 0.5);
eq('percent', f1('=10%*50'), 5);
eq('comparisons give TRUE or FALSE', [f1('=1<2'), f1('=2<>2'), f1('="a"="A"'), f1('=3>=3')], [true, false, true, true]);
eq('text joined with &', f1('="t="&1.5'), 't=1.5');
eq('TRUE in arithmetic is 1', f1('=TRUE+1'), 2);
eq('spaces are fine', f1('= 1 +  2 '), 3);

// ── formulas that can't be read ───────────────────────────────────
eq('a bracket left open', S.parse('SUM(A1').error, 'a "(" needs its ")"');
eq('a stray close bracket', S.parse('1+2)').error, 'there’s a ")" with no "(" before it');
eq('a symbol it can’t read', S.parse('1+#2').error, 'there’s a "#" it can’t read');
eq('wrong number of inputs', S.parse('SLOPE(A1:A3)').error, 'SLOPE takes 2 inputs');
eq('ROUND takes one or two', S.parse('ROUND(1,2,3)').error, 'ROUND takes 1 or 2 inputs');
eq('a formula that stops', S.parse('1+').error, 'it stops before the formula is finished');
eq('quotes left open', S.parse('"abc').error, 'text in quotes needs its closing "');
eq('the cell shows #ERROR!', code(f1('=1+')), '#ERROR!');
eq('two values with no operator between', S.parse('2 3').error, 'it can’t read "3" there');

// ── references ────────────────────────────────────────────────────
var b1 = book([['1', '2', '=A1+B1'], ['', 'text', '=A2*2'], ['=B2*2', '=1/A2', '=C1*10']]);
eq('a sum of two cells', val(b1, 'C1'), 3);
eq('an empty cell counts as 0', val(b1, 'C2'), 0);
eq('arithmetic with text', code(val(b1, 'A3')), '#VALUE!');
eq('dividing by an empty cell', code(val(b1, 'B3')), '#DIV/0!');
eq('a formula reading a formula', val(b1, 'C3'), 30);
eq('lower-case references work', f1('=b2*2', [['', '4']]), 8);
eq('a cell that points at an empty one shows 0', f1('=Z9'), 0);
var cross = book([['5', '=\'Step rate\'!A1*2', '=Other!A1']], [{ name: 'Step rate', cells: [['=Curve!A1+1']] }, { name: 'Other', cells: [['7']] }]);
eq('a quoted tab name', val(cross, 'B1'), 12);
eq('a plain tab name', val(cross, 'C1'), 7);
eq('from the other tab back', val(cross, 'A1', 1), 6);
eq('tab names ignore case', f1('=curve!B1', [['', '9']]), 0);
eq('a tab that isn’t there', code(f1('=Nope!A1')), '#REF!');
eq('a whole column', f1('=SUM(B:B)', [['', '1'], ['', '2'], ['', 'x'], ['', '4']]), 7);
eq('past column Z', code(f1('=AA1')), '#REF!');

// ── loops and order ───────────────────────────────────────────────
var loop = S.compute(book([['=A1+1', '=C1', '=B1', '=B1+1', '5']]));
eq('a formula that needs itself', code(loop.values[0][0][0]), '#CIRC!');
eq('two formulas that need each other', [code(loop.values[0][0][1]), code(loop.values[0][0][2])], ['#CIRC!', '#CIRC!']);
eq('one that uses a loop', code(loop.values[0][0][3]), '#CIRC!');
eq('the cell beside a loop is fine', loop.values[0][0][4], 5);
eq('loops counted', loop.loops, 4);
eq('a cell above can read cells below', val(book([['=A2+A3'], ['=A3*2'], ['3']]), 'A1'), 9);
var chain = [['0']];
for (var i = 1; i < 1000; i++) chain.push(['=A' + i + '+1']);
var up = [];
for (i = 0; i < 1000; i++) up.push(i === 999 ? ['0'] : ['=A' + (i + 2) + '+1']);
var long = S.compute(book(up));
eq('a running total 1,000 rows long, worked out upward', long.values[0][0][0], 999);
eq('and downward', S.compute(book(chain)).values[0][999][0], 999);

// ── functions ─────────────────────────────────────────────────────
var nums = [['1'], ['2'], ['abc'], [''], ['4']];
eq('SUM passes over text in a range', f1('=SUM(A2:A6)', nums), 7);
eq('SUM of a cell holding text', f1('=SUM(A4)', nums), 0);
eq('SUM of typed text', code(f1('=SUM("abc")')), '#VALUE!');
eq('SUM of several', f1('=SUM(A2:A3,10,A6)', nums), 17);
eq('AVERAGE', f1('=AVERAGE(A2:A6)', nums), 7 / 3);
eq('AVERAGE of nothing', code(f1('=AVERAGE(A4:A5)', nums)), '#DIV/0!');
eq('MIN and MAX', [f1('=MIN(A2:A6)', nums), f1('=MAX(A2:A6)', nums)], [1, 4]);
eq('MIN of nothing is 0', f1('=MIN(A5:A5)', nums), 0);
eq('COUNT', f1('=COUNT(A2:A6)', nums), 3);
var signs = [['-1', '10'], ['2', '20'], ['-3', '30'], ['0', '40']];
eq('SUMIF below zero', f1('=SUMIF(A2:A5,"<0")', signs), -4);
eq('SUMIF with a range to add', f1('=SUMIF(A2:A5,">0",B2:B5)', signs), 20);
eq('SUMIF equal to a number', f1('=SUMIF(A2:A5,0,B2:B5)', signs), 40);
eq('COUNTIF', f1('=COUNTIF(A2:A5,">=0")', signs), 2);
eq('SUMPRODUCT', f1('=SUMPRODUCT(A2:A5,B2:B5)', signs), -10 + 40 - 90);
eq('SUMPRODUCT of different sizes', code(f1('=SUMPRODUCT(A2:A5,B2:B4)', signs)), '#VALUE!');
eq('IF', [f1('=IF(1>0,"yes","no")'), f1('=IF(0,1)')], ['yes', false]);
eq('IF works out only the side it takes', f1('=IF(TRUE,1,1/0)'), 1);
eq('IF with an empty input is 0', f1('=IF(TRUE,,1)'), 0);
eq('AND, OR, NOT', [f1('=AND(1,TRUE)'), f1('=OR(0,FALSE)'), f1('=NOT(0)')], [true, false, true]);
eq('ROUND rounds half away from zero', [f1('=ROUND(2.5)'), f1('=ROUND(-2.5,0)'), f1('=ROUND(1.005,2)'), f1('=ROUND(1234,-2)')], [3, -3, 1.01, 1200]);
eq('ABS, SQRT, INT, SIGN', [f1('=ABS(-3)'), f1('=SQRT(16)'), f1('=INT(-1.5)'), f1('=SIGN(-0.2)')], [3, 4, -2, -1]);
eq('MOD takes the divisor’s sign', f1('=MOD(-3,2)'), 1);
eq('POWER, EXP, LN, LOG10', [f1('=POWER(2,10)'), f1('=LN(EXP(2))'), f1('=LOG10(1000)')], [1024, 2, 3]);
close('PI', f1('=PI()'), Math.PI, 1e-15);
eq('the square root of a negative', code(f1('=SQRT(-1)')), '#NUM!');
// Trigonometry, in radians as in Excel.
close('SIN of 30° in radians', f1('=SIN(RADIANS(30))'), 0.5, 1e-15);
close('COS of π/3', f1('=COS(PI()/3)'), 0.5, 1e-15);
close('TAN of 45°', f1('=TAN(RADIANS(45))'), 1, 1e-15);
close('ASIN, ACOS and ATAN in degrees', f1('=DEGREES(ASIN(0.5))+DEGREES(ACOS(0.5))+DEGREES(ATAN(1))'), 30 + 60 + 45, 1e-12);
eq('ASIN outside −1 to 1', code(f1('=ASIN(1.5)')), '#NUM!');
eq('the log of zero', code(f1('=LN(0)')), '#NUM!');
eq('0^0', code(f1('=0^0')), '#NUM!');
eq('a function the sheet doesn’t know', code(f1('=TRAPZ(A2:A3)')), '#NAME?');
eq('a name that isn’t a function', code(f1('=mass*2')), '#NAME?');
var idx = [['10', 'a'], ['20', 'b'], ['30', 'c']];
eq('INDEX down a column', f1('=INDEX(A2:A4,2)', idx), 20);
eq('INDEX along a row', f1('=INDEX(A2:B2,2)', idx), 'a');
eq('INDEX with a row and a column', f1('=INDEX(A2:B4,3,2)', idx), 'c');
eq('INDEX outside its range', code(f1('=INDEX(A2:A4,4)', idx)), '#REF!');
eq('MATCH exactly', f1('=MATCH(30,A2:A4,0)', idx), 3);
eq('MATCH the largest not over it', f1('=MATCH(25,A2:A4)', idx), 2);
eq('MATCH text, case ignored', f1('=MATCH("B",B2:B4,0)', idx), 2);
eq('MATCH that finds nothing', code(f1('=MATCH(99,A2:A4,0)', idx)), '#N/A');
eq('where the lowest point is: INDEX and MATCH', f1('=INDEX(A2:A4,MATCH(MIN(B2:B4),B2:B4,0))', [['0', '3'], ['4', '-2'], ['8', '1']]), 4);

// SLOPE and INTERCEPT on the lesson's Lieberman table, against the tool's own line.
var lieb = [['75.7', '0.022'], ['80.8', '0.021'], ['84.5', '0.019'], ['89.2', '0.018'], ['92.7', '0.017']];
var line = F.fitLine(lieb.map(function (r) { return { x: Number(r[0]), y: Number(r[1]) }; }));
close('SLOPE matches the tool’s line', f1('=SLOPE(B2:B6,A2:A6)', lieb), line.slope, 1e-15);
close('INTERCEPT matches the tool’s line', f1('=INTERCEPT(B2:B6,A2:A6)', lieb), line.intercept, 1e-13);
close('FORECAST at 84.5', f1('=FORECAST(84.5,B2:B6,A2:A6)', lieb), line.intercept + line.slope * 84.5, 1e-15);
close('FORECAST.LINEAR is the same', f1('=FORECAST.LINEAR(84.5,B2:B6,A2:A6)', lieb), line.intercept + line.slope * 84.5, 1e-15);
var rateRows = lieb.map(function (r) { return [Number(r[0]), Number(r[1])]; });
var cut = F.cutRate(rateRows, 84.5, 10);
close('the 10% rate worked out in cells', f1('=(0.9*FORECAST(84.5,B2:B6,A2:A6)-INTERCEPT(B2:B6,A2:A6))/SLOPE(B2:B6,A2:A6)', lieb), cut.rate, 1e-9);
eq('SLOPE of ranges of different sizes', code(f1('=SLOPE(B2:B6,A2:A5)', lieb)), '#N/A');
eq('SLOPE of one point', code(f1('=SLOPE(B2:B2,A2:A2)', lieb)), '#DIV/0!');

// ── errors carry where they came from ─────────────────────────────
var chainErr = S.compute(book([['=1/0', '=A1+1', '=B1*2']], [{ name: 'Step rate', cells: [['=Curve!C1']] }]));
var tabNames = ['Curve', 'Step rate'];
eq('an error passed along a chain names the cell it began in', chainErr.values[0][0][2].from, { t: 0, r: 0, c: 0 });
eq('explained, from a cell', S.explain(chainErr.values[0][0][2], 0, tabNames), 'It comes from A1: it divides by zero, or by an empty cell.');
eq('explained on another tab, the tab is named', S.explain(chainErr.values[1][0][0], 1, tabNames), 'It comes from Curve!A1: it divides by zero, or by an empty cell.');
eq('explained, a cell of its own', S.explain(S.compute(book([['=1/0']])).values[0][0][0]), 'It divides by zero, or by an empty cell.');
eq('explained, text in a sum', S.explain(f1('=A2+1', [['kg']])), 'It does arithmetic with text ("kg").');
ok('explained, a function it doesn’t know, lists the ones it does', /knows ABS, ACOS, AND, ASIN, ATAN, AVERAGE/.test(S.explain(f1('=TRAPZ(1)'))));
ok('explained, a loop', /its own answer/.test(S.explain(loop.values[0][0][0])));
eq('explained, unreadable', S.explain(f1('=SUM(1')), 'It can’t read the formula: a "(" needs its ")".');
eq('explained, a range where one number goes', S.explain(f1('=A2:A3*2')), 'It uses a range where one number goes. Pick one cell, or put the range inside a function like SUM.');
eq('explained, a tab that isn’t there', S.explain(f1('=Nope!A1')), 'There’s no tab called "Nope".');

// ── moving formulas ───────────────────────────────────────────────
eq('relative references move', S.shift('A1+B2', 2, 1), 'B3+C4');
eq('$ keeps a column or a row', S.shift('$A$1+A$1+$A1', 3, 2), '$A$1+C$1+$A4');
eq('ranges move', S.shift('SUM(B2:B4)', 1, 0), 'SUM(B3:B5)');
eq('whole columns move across only', S.shift('SUM(B:B)', 5, 1), 'SUM(C:C)');
eq('a tab name stays', S.shift("'Step rate'!A1*Curve!$B$2", 1, 0), "'Step rate'!A2*Curve!$B$2");
eq('text in quotes doesn’t move', S.shift('"A1"&A1', 1, 0), '"A1"&A2');
eq('off the top of the sheet', S.shift('A1-1', -1, 0), '#REF!-1');
eq('and #REF! is an error', code(f1('=#REF!-1')), '#REF!');
eq('capital letters', S.normalize('sum(b2:c3)+$a1*"x1"+pi()'), 'SUM(B2:C3)+$A1*"x1"+PI()');
eq('brackets closed', S.complete('SUM(A1,MAX(B1'), 'SUM(A1,MAX(B1))');
eq('a bracket in quotes isn’t closed', S.complete('"("&A1'), '"("&A1');
var abs = 'B2*2', at = 1;
var cycle = [];
for (var k = 0; k < 4; k++) { var tg = S.toggleAbs(abs, at); abs = tg.src; at = tg.caret; cycle.push(abs); }
eq('F4 goes round the four kinds', cycle, ['$B$2*2', 'B$2*2', '$B2*2', 'B2*2']);
eq('F4 on a range', S.toggleAbs('SUM(A1:B2)', 6).src, 'SUM($A$1:$B$2)');
eq('F4 away from a reference', S.toggleAbs('1+2', 1), null);

// ── filling ───────────────────────────────────────────────────────
var grid = [['Time', 'Force', 'Total'], ['0', '0.1', '0'], ['4', '0.5', '=C2+(B2+B3)/2*(A3-A2)'], ['8', '1.2', ''], ['12', '1.4', '']];
eq('a formula filled down moves row by row', S.fill(grid, { r1: 2, c1: 2, r2: 2, c2: 2 }, { r1: 2, c1: 2, r2: 4, c2: 2 }),
  [{ r: 3, c: 2, raw: '=C3+(B3+B4)/2*(A4-A3)' }, { r: 4, c: 2, raw: '=C4+(B4+B5)/2*(A5-A4)' }]);
eq('two numbers make a series', S.fill(grid, { r1: 1, c1: 0, r2: 2, c2: 0 }, { r1: 1, c1: 0, r2: 4, c2: 0 }).map(function (x) { return x.raw; }), ['8', '12']);
eq('one number is copied', S.fill(grid, { r1: 1, c1: 0, r2: 1, c2: 0 }, { r1: 1, c1: 0, r2: 3, c2: 0 }).map(function (x) { return x.raw; }), ['0', '0']);
eq('text is copied', S.fill(grid, { r1: 0, c1: 1, r2: 0, c2: 1 }, { r1: 0, c1: 1, r2: 1, c2: 1 }).map(function (x) { return x.raw; }), ['Force']);
eq('a series of decimals stays tidy', S.fill([['0.1'], ['0.2']], { r1: 0, c1: 0, r2: 1, c2: 0 }, { r1: 0, c1: 0, r2: 3, c2: 0 }).map(function (x) { return x.raw; }), ['0.3', '0.4']);
eq('filled right, a formula moves column by column', S.fill([['1', '=A1*2']], { r1: 0, c1: 1, r2: 0, c2: 1 }, { r1: 0, c1: 1, r2: 0, c2: 3 }).map(function (x) { return x.raw; }), ['=B1*2', '=C1*2']);
eq('Ctrl+D on one cell copies the cell above', S.copyDown(grid, { r1: 3, c1: 2, r2: 3, c2: 2 }), [{ r: 3, c: 2, raw: '=C3+(B3+B4)/2*(A4-A3)' }]);
eq('Ctrl+D on a block copies its top row down', S.copyDown(grid, { r1: 2, c1: 2, r2: 4, c2: 2 }).length, 2);
eq('Ctrl+D in row 1 does nothing', S.copyDown(grid, { r1: 0, c1: 0, r2: 0, c2: 0 }), []);
eq('a double-click fills as far as the column beside it', S.fillExtent(grid, { r1: 2, c1: 2, r2: 2, c2: 2 }), 4);
eq('it looks right when the left is empty', S.fillExtent([['', '=C1', '1'], ['', '', '2'], ['', '', '3']], { r1: 0, c1: 1, r2: 0, c2: 1 }), 2);
eq('nothing beside it', S.fillExtent([['=1']], { r1: 0, c1: 0, r2: 0, c2: 0 }), -1);

// ── pasting ───────────────────────────────────────────────────────
eq('from Excel or Sheets', S.parsePaste('Time\tForce\r\n0\t0.1\r\n4\t0.5\r\n'), [['Time', 'Force'], ['0', '0.1'], ['4', '0.5']]);
eq('a spreadsheet copy with decimal commas', S.parsePaste('Time\tForce\n0\t0,1\n4,5\t0,55'), [['Time', 'Force'], ['0', '0.1'], ['4.5', '0.55']]);
eq('but not when the copy has decimal points too', S.parsePaste('1,250\t0.5'), [['1,250', '0.5']]);
eq('semicolons with decimal commas', S.parsePaste('0;0,1\n4,5;0,55'), [['0', '0.1'], ['4.5', '0.55']]);
eq('a CSV with quotes', S.parsePaste('x,y\n"1,5",2\n"say ""hi""",3'), [['x', 'y'], ['1,5', '2'], ['say "hi"', '3']]);
eq('a digitizer’s spaces between numbers', S.parsePaste(' 0  0.1\n4 0.5'), [['0', '0.1'], ['4', '0.5']]);
eq('lines of text stay whole', S.parsePaste('Time since landing\nForce'), [['Time since landing'], ['Force']]);
eq('nothing', S.parsePaste(''), []);
eq('no more than 26 columns', S.parsePaste(new Array(31).join('1\t') + '1')[0].length, 26);

// ── how cells show ────────────────────────────────────────────────
eq('as many decimals as fit', [1 / 3, -1 / 3, 686.7000000000001, 0.1 + 0.2, 1234.56789012, 12, -0].map(function (x) { return S.general(x); }), ['0.333333333', '-0.33333333', '686.7', '0.3', '1234.56789', '12', '0']);
eq('very small and very big', [0.0000123456, 123456789012, -2.5e-7].map(function (x) { return S.general(x); }), ['1.23456E-05', '1.23457E+11', '-2.5E-07']);
eq('a small number that still fits', S.general(0.000123), '0.000123');
eq('what a cell shows', [null, true, 'x', { error: '#N/A' }, 2.5].map(function (x) { return S.display(x); }), ['', 'TRUE', 'x', '#N/A', '2.5']);

// ── reading the points out ────────────────────────────────────────
var pts = S.compute(book([['Time', 'Force'], ['0', '0.1'], ['4', 'oops'], ['8', '=1/0'], ['', ''], ['12', '1.4'], ['16', '']]));
var pr = S.pairs(pts, 0, 0, 1);
eq('rows with two numbers', pr.rows, [[0, 0.1], [12, 1.4]]);
eq('which rows they were', pr.rowIndex, [1, 5]);
eq('the rows left out: a header, text, an error and a half-empty row', pr.skipped, [0, 2, 3, 6]);
eq('used size', S.used([['1', ''], ['', '', '3'], ['', '']]), { rows: 2, cols: 3 });
eq('trimmed for saving', S.trim([['1', '', ''], ['', '', '3'], ['', ''], []]), [['1'], ['', '', '3']]);
eq('values as CSV', S.toCsv(S.compute(book([['a,b', '=1/4'], ['', '=1/0']])), 0), '"a,b",0.25\n,#DIV/0!\n');

// ── a formula typed into an answer box ────────────────────────────
var res = S.compute(book([['2', '=A1*3']], [{ name: 'Step rate', cells: [['7']] }]));
eq('a cell', S.evalIn(res, 0, '=B1'), 6);
eq('read on the tab it’s for', S.evalIn(res, 1, 'A1*2'), 14);
eq('an empty cell is empty, not 0', S.evalIn(res, 0, '=C9'), null);
eq('one that can’t be read', code(S.evalIn(res, 0, '=B1+')), '#ERROR!');
eq('an open bracket is closed for you', S.evalIn(res, 0, '=SUM(A1,B1'), 8);

// ── lesson 10 in the sheet, as a learner would build it ──────────
// A made-up vertical curve every 4 ms in body weights, 70 kg. Column C is
// acceleration, D the running total (speed change), E speed from the simple
// start in K2, F height. Each column is one formula, filled down.
var tms = [], bw = [];
for (var t = 0; t <= 200; t += 4) { tms.push(t); bw.push(2.4 * Math.sin(Math.PI * t / 200) + 0.2 * Math.sin(3 * Math.PI * t / 200)); }
var n = tms.length, last = n + 1;
var cells = [['Time (ms)', 'Force (BW)', 'Acceleration', 'Speed change', 'Speed', 'Height', '', '', '', 'Mass', '=-D' + last + '/2']];
tms.forEach(function (x, k) { cells.push([String(x), String(bw[k])]); });
cells[1][2] = '=(B2-1)*9.81';
cells[1][3] = '0';
cells[2][3] = '=D2+(C2+C3)/2*(A3-A2)/1000';
cells[1][4] = '=$K$1+D2';
cells[1][5] = '0';
cells[2][5] = '=F2+(E2+E3)/2*(A3-A2)/1000';
function apply(ch) { ch.forEach(function (x) { cells[x.r] = cells[x.r] || []; cells[x.r][x.c] = x.raw; }); }
var reach = S.fillExtent(cells, { r1: 1, c1: 2, r2: 1, c2: 2 });
eq('the corner reaches the last point', reach, n);
apply(S.fill(cells, { r1: 1, c1: 2, r2: 1, c2: 2 }, { r1: 1, c1: 2, r2: reach, c2: 2 }));
apply(S.fill(cells, { r1: 2, c1: 3, r2: 2, c2: 3 }, { r1: 2, c1: 3, r2: n, c2: 3 }));
apply(S.fill(cells, { r1: 1, c1: 4, r2: 1, c2: 4 }, { r1: 1, c1: 4, r2: n, c2: 4 }));
apply(S.fill(cells, { r1: 2, c1: 5, r2: 2, c2: 5 }, { r1: 2, c1: 5, r2: n, c2: 5 }));
cells.push(['Sink (cm)', '=-MIN(F2:F' + last + ')*100']);
var lb = { tabs: [{ name: 'Curve', cells: cells }] }, lr = S.compute(lb);
var vert = F.vertical(F.points(S.pairs(lr, 0, 0, 1).rows, 1, { time: 'ms', force: 'bw', mass: 70 }), { mass: 70, start: 'simple' });
close('the sheet’s change in vertical speed is the tool’s', lr.values[0][n][3], vert.change, 1e-12);
close('the sheet’s starting speed is the tool’s', lr.values[0][0][10], vert.paths.simple.v0, 1e-12);
close('the sheet’s sink is the tool’s', lr.values[0][n + 1][1], vert.paths.simple.sink * 100, 1e-10);
eq('no loops in it', lr.loops, 0);
ok('the summary row isn’t read as a point', S.pairs(lr, 0, 0, 1).skipped.indexOf(n + 1) >= 0);

// ── topping up a saved tab from the starting sheet (made-up values) ──
var start = [['Time (ms)', 'Force (N)', '', 'Result', 'What it is'], ['0', '0', '', '', 'Total'], ['5', '40'], ['10', '0']];
function after(cells, list) { var out = cells.map(function (r) { return r.slice(); }); list.forEach(function (x) { while (out.length <= x.r) out.push([]); while (out[x.r].length <= x.c) out[x.r].push(''); out[x.r][x.c] = x.raw; }); return out; }
// A sheet saved before the starting sheet had numbers: only its old headings and a formula.
var old = [['Time', 'Vertical force'], ['', '', '', '=SUM(B2:B4)']];
var up = S.topUp(old, start, {});
eq('top up: a tab with no numbers gets the whole starting sheet, its text headings replaced', after(old, up), [['Time (ms)', 'Force (N)', '', 'Result', 'What it is'], ['0', '0', '', '=SUM(B2:B4)', 'Total'], ['5', '40'], ['10', '0']]);
ok('top up: the learner’s formula is kept', after(old, up)[1][3] === '=SUM(B2:B4)');
// A sheet with the learner's own curve in it.
var mine = [['t', 'Force (N)', '', '', ''], ['0', '0'], ['5', '30']];
eq('top up: a tab with numbers gets nothing unless the starting sheet is newer', S.topUp(mine, start, {}), []);
eq('top up: a newer one, headings and labels go into empty cells only; numbers never', after(mine, S.topUp(mine, start, { newer: true })), [['t', 'Force (N)', '', 'Result', 'What it is'], ['0', '0', '', '', 'Total'], ['5', '30']]);
eq('top up: an earlier starting heading is replaced, a learner’s own isn’t', after([['Old time', 'My force'], ['1', '2']], S.topUp([['Old time', 'My force'], ['1', '2']], start, { newer: true, before: { A1: ['Old time'], B1: ['Force'] } }))[0].slice(0, 2), ['Time (ms)', 'My force']);
eq('top up: a tab that already matches needs nothing', S.topUp(start, start, { newer: true }), []);
eq('top up: nothing to start from, nothing to do', [S.topUp([['a']], [], { newer: true }), S.topUp(null, null)], [[], []]);
ok('top up: a number over text in a tab with numbers is never written', S.topUp([['x', 'y'], ['3', 'note']], [['x', 'y'], ['3', '4']], { newer: true }).length === 0);
// A starting sheet with its formulas in it (made-up values).
var full = [['Time (ms)', 'Force (N)', 'Twice (N)'], ['0', '10', '=B2*2'], ['5', '20', '=B3*2']];
var kept = [['Time (ms)', 'Force (N)', 'Twice (N)'], ['0', '10', '=B2+B2'], ['5', '20', '']];
eq('top up: a newer one fills a save’s empty cells with its formulas while the sample’s there', S.topUp(kept, full, { newer: true }), [{ r: 2, c: 2, raw: '=B3*2' }]);
eq('top up: a learner’s own formula stays', after(kept, S.topUp(kept, full, { newer: true }))[1][2], '=B2+B2');
eq('top up: the same starting sheet as last time fills no formulas, so a cleared cell stays cleared', S.topUp(kept, full, {}), []);
eq('top up: a curve of the learner’s own over the sample gets no formulas', S.topUp([['Time (ms)', 'Force (N)', 'Twice (N)'], ['0', '12', ''], ['5', '20', '']], full, { newer: true }), []);
ok('top up: a sample number typed another way still counts as the sample', S.topUp([['Time (ms)', 'Force (N)', 'Twice (N)'], ['0.0', '10.00', ''], ['5', '20', '=B3*2']], full, { newer: true }).length === 1);
ok('top up: a save with no numbers gets the formulas with everything else', after([['Time']], S.topUp([['Time']], full, {}))[2][2] === '=B3*2');
// A running total starts from a 0 in a formula column (made-up values).
var total = [['t', 'F (N)', 'Sum (N·s)'], ['0', '10', '0'], ['5', '20', '=C2+B3*5'], ['10', '30', '=C3+B4*5']];
var typed = [['t', 'F (N)', 'Sum (N·s)'], ['0', '10'], ['5', '20', '=C2+B3*5'], ['10', '30']];
eq('top up: the starting 0 in a formula column goes in with the formulas', after(typed, S.topUp(typed, total, { newer: true })).map(function (r) { return r[2]; }), ['Sum (N·s)', '0', '=C2+B3*5', '=C3+B4*5']);
eq('top up: a sample cell left empty is still the sample', S.topUp([['t', 'F (N)', 'Sum (N·s)'], ['0', ''], ['5', '20']], total, { newer: true }).map(function (x) { return S.addr(x.r, x.c); }), ['C2', 'C3', 'C4']);
eq('top up: the sample’s own empty data cells stay empty', S.topUp([['t', 'F (N)', 'Sum (N·s)'], ['0', ''], ['5', '20']], total, { newer: true }).filter(function (x) { return x.c < 2; }), []);
ok('signature: the same sheet, the same signature; another, another', S.signature(start) === S.signature(JSON.parse(JSON.stringify(start))) && S.signature(start) !== S.signature(old));
ok('signature: short text', /^[0-9a-z]+\.[0-9a-z]+$/.test(S.signature(start)));

// ── correlation, spread and conditions (Module 4 lesson 11's sheet) ──
// Made-up pairs. r for x 1..5 against y 2,4,5,4,5 is 0.6/sqrt(0.775) = 0.7745967.
var cr = [['x', 'y', 'tag', 'm'], ['1', '2', 'yes', '10'], ['2', '4', '', '30'], ['3', '5', 'yes', '12'], ['4', '4', 'yes', '40'], ['5', '5', '', '20']];
close('CORREL of five pairs', f1('=CORREL(A3:A7,B3:B7)', cr), 0.7745966692414834, 1e-12);
close('CORREL is the same either way round', f1('=CORREL(B3:B7,A3:A7)', cr), 0.7745966692414834, 1e-12);
var crb = { tabs: [{ name: 'T', cells: cr.concat([['', '', '', '', '=CORREL(A:A,B:B)']]) }] };
close('CORREL over whole columns skips the headings and blanks', val(crb, 'E7'), 0.7745966692414834, 1e-12);
// A pair counts only when both are numbers: "" from IF leaves the pair out, as in Excel.
var crf = { tabs: [{ name: 'T', cells: [['x', 'y', 'tag', 'xs', 'ys', 'r'],
  ['1', '2', 'yes', '=IF(C2="yes",A2,"")', '=IF(C2="yes",B2,"")', '=CORREL(D2:D6,E2:E6)'],
  ['2', '4', '', '=IF(C3="yes",A3,"")', '=IF(C3="yes",B3,"")'],
  ['3', '5', 'yes', '=IF(C4="yes",A4,"")', '=IF(C4="yes",B4,"")'],
  ['4', '4', 'yes', '=IF(C5="yes",A5,"")', '=IF(C5="yes",B5,"")'],
  ['5', '3', '', '=IF(C6="yes",A6,"")', '=IF(C6="yes",B6,"")']] }] };
// Kept pairs (1,2), (3,5), (4,4): sxy 33/9, sxx and syy 42/9, so r = 33/42.
close('CORREL leaves out the pairs IF blanked', val(crf, 'F2'), 33 / 42, 1e-12);
eq('CORREL of one pair', code(f1('=CORREL(A3:A3,B3:B3)', cr)), '#DIV/0!');
eq('CORREL when one side never varies', code(f1('=CORREL(A3:A7,D3:D3)', cr)), '#N/A');
eq('CORREL of a flat column', code(val({ tabs: [{ name: 'T', cells: [['1', '5', '=CORREL(A1:A3,B1:B3)'], ['2', '5'], ['3', '5']] }] }, 'C1')), '#DIV/0!');
ok('CORREL explains a flat column', /have to vary/.test(S.explain(val({ tabs: [{ name: 'T', cells: [['1', '5', '=CORREL(A1:A3,B1:B3)'], ['2', '5'], ['3', '5']] }] }, 'C1'), 0, ['T'])));
eq('CORREL of ranges of different sizes', code(f1('=CORREL(A3:A7,B3:B6)', cr)), '#N/A');
// Sample SD of 2, 4, 4, 4, 5, 5, 7, 9: sqrt(32/7) = 2.1380899.
close('STDEV is the sample SD (n − 1)', f1('=STDEV(2,4,4,4,5,5,7,9)'), Math.sqrt(32 / 7), 1e-12);
close('STDEV.S is the same', f1('=STDEV.S(A3:A7)', cr), Math.sqrt(2.5), 1e-12);
close('STDEV skips the "" an IF leaves', val(crf, 'D2') === 1 ? val({ tabs: [{ name: 'T', cells: crf.tabs[0].cells.concat([['', '', '', '=STDEV(E2:E6)']]) }] }, 'D7') : NaN, Math.sqrt((Math.pow(2 - 11 / 3, 2) + Math.pow(5 - 11 / 3, 2) + Math.pow(4 - 11 / 3, 2)) / 2), 1e-12);
eq('STDEV of one number', code(f1('=STDEV(4)')), '#DIV/0!');
// AVERAGEIFS and COUNTIFS: m where tag is yes (10, 12, 40) and where x < 4 too (10, 12).
close('AVERAGEIFS with one condition', f1('=AVERAGEIFS(D3:D7,C3:C7,"yes")', cr), 62 / 3, 1e-12);
close('AVERAGEIFS with two, one built with &', val({ tabs: [{ name: 'T', cells: cr.concat([['4', '', '', '', '=AVERAGEIFS(D2:D6,C2:C6,"yes",A2:A6,"<"&A7)']]) }] }, 'E7'), 11, 1e-12);
eq('COUNTIFS with two conditions', f1('=COUNTIFS(C3:C7,"yes",A3:A7,">=3")', cr), 2);
eq('COUNTIFS with "" counts the blanks', f1('=COUNTIFS(C3:C7,"")', cr), 2);
eq('AVERAGEIFS when nothing matches', code(f1('=AVERAGEIFS(D3:D7,C3:C7,"no")', cr)), '#DIV/0!');
eq('AVERAGEIFS with ranges of different sizes', code(f1('=AVERAGEIFS(D3:D7,C3:C6,"yes")', cr)), '#VALUE!');
eq('AVERAGEIFS needs a condition', S.parse('AVERAGEIFS(D3:D7,C3:C7)').error, 'AVERAGEIFS takes 3 to 255 inputs');
eq('AVERAGEIFS with a range and no condition after it', code(f1('=AVERAGEIFS(D3:D7,C3:C7,"yes",A3:A7)', cr)), '#VALUE!');
ok('a missing condition is explained', /its own condition/.test(S.explain(f1('=AVERAGEIFS(D3:D7,C3:C7,"yes",A3:A7)', cr), 0, ['Curve'])));
// FISHER and FISHERINV: atanh and tanh; a 95% interval for r = 0.5 from 20 pairs.
close('FISHER', f1('=FISHER(0.5)'), 0.5493061443340548, 1e-12);
close('FISHERINV undoes FISHER', f1('=FISHERINV(FISHER(-0.3))'), -0.3, 1e-12);
close('a 95% interval, lower end', f1('=FISHERINV(FISHER(0.5)-1.96/SQRT(20-3))'), Math.tanh(Math.atanh(0.5) - 1.96 / Math.sqrt(17)), 1e-12);
eq('FISHER of 1', code(f1('=FISHER(1)')), '#NUM!');
ok('FISHER of 1 is explained', /between −1 and 1/.test(S.explain(f1('=FISHER(1)'), 0, ['Curve'])));
close('FISHERINV of a huge number is 1', f1('=FISHERINV(1000)'), 1, 0);
ok('the new functions are listed', ['AVERAGEIFS', 'CORREL', 'COUNTIFS', 'FISHER', 'FISHERINV', 'STDEV', 'STDEV.S'].every(function (f) { return S.FUNCTIONS.indexOf(f) >= 0; }));

console.log((failures ? 'FAILED ' + failures + ' of ' : 'sheet: all ') + checks + ' checks' + (failures ? '' : ' passed'));
process.exit(failures ? 1 : 0);
