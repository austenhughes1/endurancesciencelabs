// ════════════════════════════════════════════════════════════════
// courses/stiffness.js
//
// The "stiffness-build" widget (docs/courses.md, "Stiffness from your watch"):
// Module 3 lesson 11's build, part C. A sheet of steady stretches with Morin
// et al.'s sine-wave method (lesson 6) in every row, easy stretches against
// workout ones (step 4), flight time against bounce at one cadence (step 5),
// leg stiffness with its range (step 6), and the difference against the spread
// of the easy runs (step 7), which the learner is shown only after writing
// down what they'll count as real.
//
// The frame (whose stretches, the sheet, saving) is courses/stretch-sheet.js;
// this file is the lesson's part. Saved as courseState.builds["module-03/l11"].
// The arithmetic is courses/lib/stiffness.js and courses/lib/sheet.js.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

var K = window.CourseStiffness, X = window.CourseStretchSheet, FH = window.CourseForceHr;
var esc = X.esc, fmt = X.fmt, plural = X.plural;
function pct(a, b) { var p = (b / a - 1) * 100; return (p >= 0 ? '+' : '') + fmt(p, 0) + '%'; }
function speed(v) { return fmt(v, 2) + ' m/s (' + FH.paceText(v) + ' a mile)'; }

var widths = {};
widths[K.TABS[2]] = { 0: 184 };

var spec = {
  key: 'st', lib: K,
  title: 'Your stiffness',
  sub: 'Each row is a steady stretch of running. The sheet works through Morin et al.’s sine-wave method from lesson 6 in every row: flight time, peak force, how far you sink, how much your leg shortens, and both stiffnesses. Its Results tab does steps 4 to 7. Click any cell to see its formula in the bar above the grid.',
  need: 'a cadence and a contact time',
  exampleAbout: function (ex) {
    return 'The made-up runner is just that: ' + (ex ? plural(ex.rows.length, 'stretch', 'stretches') : 'stretches') + ' we made up so you can see what each step shows. There are six easy runs, six repetitions from one workout, and a few other steady stretches. The runner weighs 70 kg and has a 0.93 m leg, like lesson 6’s runner.';
  },
  mineAbout: function (cache) {
    return 'A row is the whole run’s average, not a steady stretch inside it, so a workout’s row mixes its repetitions with its recoveries. For a workout, type in your repetitions from your watch’s laps instead. Mark your easy runs <strong>easy</strong> and the repetitions <strong>workout</strong> in column B.' +
      (cache && cache.weightLb ? ' Your body weight comes from your profile.' : ' Type your body weight in Results B2.') +
      ' Type your leg length in Results B4, measured standing, from the ground to the bony point at the side of your hip.';
  },
  left: function (left) {
    var why = [];
    if (left.noContact) why.push(plural(left.noContact, 'run', 'runs') + ' with no contact time');
    if (left.noCadence) why.push(plural(left.noCadence, 'run', 'runs') + ' with no cadence');
    return why;
  },
  fresh: function (kind, ex, mine, cache) {
    var rows = kind === 'example' ? ex.rows : mine.rows;
    return K.build({ rows: rows, weightLb: kind === 'example' ? ex.weightLb : cache && cache.weightLb, legM: kind === 'example' ? ex.legM : null,
      cadence: K.commonCadence(rows) });
  },
  start: { r: 1, c: K.COL.flight },
  widths: widths,
  noGraph: [K.TABS[2]],
  cells: function () {
    return X.cellsTable('What’s in the sheet’s three tabs:', [
      ['Stretches, A to G', 'The stretches: date, kind (easy or workout, which you type), pace, speed, cadence, contact time and vertical oscillation.'],
      ['Stretches, H2', '=IF(AND(E2>0,F2>0),60000/E2-F2,"")', 'Flight time (step 2): one step takes 60,000 ms over the cadence, less the contact time. When it isn’t above zero there’s no flight, the method doesn’t apply, and the rest of the row stays empty.'],
      ['Stretches, I2', '=IF(H2="","",IF(H2>0,PI()/2*(H2/F2+1),""))', 'Peak force in body weights: π/2 × (flight ÷ contact + 1).'],
      ['Stretches, J2', '=IF(I2="","",100*9.81*(F2/1000)^2*(I2/PI()^2-1/8))', 'How far the body sinks, in cm: g × contact² × (peak ÷ π² − 1/8), with the peak in body weights.'],
      ['Stretches, K2', '=IF(OR(J2="",D2<=0,Results!$B$4<=0),"",100*(Results!$B$4-SQRT(Results!$B$4^2-(D2*F2/2000)^2))+J2)', 'How much the leg shortens, in cm: the sink plus L − √(L² − (speed × contact ÷ 2)²), with your leg length L in Results B4.'],
      ['Stretches, L2 and M2', '=IF(J2="","",I2*Results!$B$3*9.81/(J2/100)/1000)', 'Vertical stiffness in kN/m: peak force in newtons over the sink. M2 is leg stiffness, the same force over how much the leg shortens (K2).'],
      ['Stretches, N2 and O2', 'Leg stiffness again with contact time shorter and longer by Results B5 (7%), about the gap between two devices (step 6). The step’s time stays the same, so flight takes up the difference. Click N2 to see its formula.'],
      ['Stretches, P2 and Q2', '“yes” in P when the stretch is within 2% of the chosen cadence, Results B6, and has a vertical oscillation. Q copies the leg stiffness of easy stretches only, for their spread.'],
      ['One cadence, A to C', 'The stretches at the chosen cadence: date, flight time and vertical oscillation. The rows of other cadences are left blank.'],
      ['Results, B2 to B6', 'Yours to change: body weight in pounds, leg length in meters, the contact time error each way, and the chosen cadence. B3 turns pounds into kilograms.'],
      ['Results, B9 to B20', 'Step 4: easy stretches against workout ones (AVERAGEIFS over the rows marked in column B), and how each stiffness goes with speed over every stretch (CORREL). Until you’ve marked some rows, or typed your leg length in B4, the cells that need them say so.'],
      ['Results, B23 to B25', 'Step 5: how many stretches are at the chosen cadence, and how flight time and bounce go together there.'],
      ['Results, B28 to B31', 'Steps 6 and 7: easy leg stiffness with contact time shorter and longer, the spread of the easy stretches’ leg stiffness (STDEV), and the workout’s leg stiffness less the easy one.']
    ], 'On Stretches, every row of H to Q has the same formulas with its own row’s numbers. To add a stretch, type it in the first empty row, then select the row above it from H to Q and press <strong>Fill down</strong> under the sheet. On a phone, tap H and press Fill down, then do the same for each column up to Q. One cadence needs its three columns filled down to the same row.');
  },
  act: {
    label: 'Use the cadence most stretches share',
    run: function (sh) {
      var r = sh.result(), rows = [];
      (r && r.values && r.values[0] || []).forEach(function (line, i) { if (i && line && typeof line[4] === 'number' && line[4] > 0) rows.push([null, null, null, line[4]]); });
      var c = K.commonCadence(rows);
      if (c === null) return 'There are no cadences in column E yet.';
      var n = sh.putCells(2, [{ r: 5, c: 1, raw: String(c) }]);
      return n ? 'Results B6 is now ' + c + ' steps a minute. Undo takes it back.' : 'Results B6 already has that cadence: ' + c + ' steps a minute.';
    }
  },
  partA: 'Steps 4 to 6: what your stretches show',
  partB: { title: 'Step 7: is the difference real?', before: 'Before you look: which comparison are you making, and what size of difference will you count as real?',
    show: 'Show what my comparison means', hide: 'Hide what my comparison means' },
  results: function (v) {
    var lines = [];
    if (v.nEasy > 0 && v.nWork > 0 && v.kvEasy !== null && v.kvWork !== null) {
      lines.push('<strong>Step 4, easy against workout.</strong> From your ' + plural(v.nEasy, 'easy stretch', 'easy stretches') + ' at ' + esc(speed(v.vEasy)) + ' to your ' + plural(v.nWork, 'workout stretch', 'workout stretches') + ' at ' + esc(speed(v.vWork)) +
        ', vertical stiffness went from ' + fmt(v.kvEasy, 1) + ' to ' + fmt(v.kvWork, 1) + ' kN/m (' + pct(v.kvEasy, v.kvWork) + ')' +
        (v.klEasy !== null && v.klWork !== null ? ' and leg stiffness from ' + fmt(v.klEasy, 1) + ' to ' + fmt(v.klWork, 1) + ' kN/m (' + pct(v.klEasy, v.klWork) + ').' : '. Type your leg length in Results B4 for leg stiffness.') +
        ' Lesson 4 says vertical stiffness should rise with speed while leg stiffness stays about flat. Your cadence went from ' + fmt(v.cEasy, 0) + ' to ' + fmt(v.cWork, 0) + ' steps a minute: if your leg stiffness moved, ask about that first (lesson 5), and then whether your watch misread your contact time (lesson 6).');
    } else lines.push('<strong>Step 4</strong> needs stretches marked easy and workout in Stretches column B, each with a cadence and a contact time.');
    if (v.rVert !== null && v.rLeg !== null) lines.push('Across every stretch, vertical stiffness goes with speed at r = ' + fmt(v.rVert, 2) + ' and leg stiffness at r = ' + fmt(v.rLeg, 2) + '.');
    if (v.oneN >= 3 && v.rBounce !== null && v.bounce !== null) {
      lines.push('<strong>Step 5, flight and bounce.</strong> At ' + fmt(v.cadence, 0) + ' steps a minute (within 2%), over ' + v.oneN + ' stretches, flight time and vertical oscillation go together at r = ' + fmt(v.rBounce, 2) +
        ': about ' + fmt(Math.abs(v.bounce), 2) + ' cm ' + (v.bounce >= 0 ? 'more' : 'less') + ' bounce for each 10 ms more flight.');
    } else lines.push('<strong>Step 5</strong> needs at least three stretches with a vertical oscillation at the chosen cadence, Results B6. Try the cadence most stretches share.');
    if (v.klEasy !== null && v.klShort !== null && v.klLong !== null) {
      lines.push('<strong>Step 6, the range.</strong> Your easy leg stiffness is ' + fmt(v.klEasy, 1) + ' kN/m. With contact time ' + fmt(v.err * 100, 0) + '% shorter it would be ' + fmt(v.klShort, 1) + ', and ' + fmt(v.err * 100, 0) + '% longer, ' + fmt(v.klLong, 1) +
        ' (' + pct(v.klEasy, v.klLong) + ' to ' + pct(v.klEasy, v.klShort) + '). So quote it as ' + fmt(v.klEasy, 1) + ' kN/m, somewhere from ' + fmt(v.klLong, 1) + ' to ' + fmt(v.klShort, 1) + '.' +
        (v.vEasy !== null && v.vEasy < 3.33 ? ' Your easy stretches are slower than anything the method was tested at (3.33 m/s, about 8:03 a mile), so read it with extra care.' : ''));
    } else lines.push('<strong>Step 6</strong> needs easy stretches with a leg stiffness, so your leg length in Results B4 too.');

    var least = v.nEasy >= 3 && v.nWork >= 1 ? 'There are ' + plural(v.nEasy, 'easy stretch', 'easy stretches') + ' and ' + plural(v.nWork, 'workout stretch', 'workout stretches') + '.' :
      'Step 7 needs at least three easy stretches and one workout stretch with a leg stiffness. There ' + (v.nEasy === 1 ? 'is 1 easy' : 'are ' + (v.nEasy || 0) + ' easy') + ' and ' + (v.nWork || 0) + ' workout now.';
    var k = K.verdict(v), html;
    if (!k) html = '<p class="crs-fh-res">There’s nothing to compare yet: it needs at least three easy stretches and one workout stretch, each with a leg stiffness.</p>';
    else {
      html = '<p class="crs-fh-res">Your workout’s leg stiffness is ' + fmt(Math.abs(v.diff), 2) + ' kN/m ' + (v.diff >= 0 ? 'higher' : 'lower') + ' than your easy runs’ (' + fmt(v.klWork, 2) + ' against ' + fmt(v.klEasy, 2) + '). From one easy stretch to the next, leg stiffness spreads with an SD of ' + fmt(v.sd, 2) + ' kN/m.</p>';
      html += '<p class="crs-fh-res">' + (k === 'within'
        ? 'The difference is smaller than that spread, so by step 7’s rule you haven’t found one. That’s what lesson 4 expects: leg stiffness stays about flat as speed rises.'
        : 'The difference is bigger than that spread, so it may be real. Before you believe it, check what else changed: your cadence (lesson 5), and whether your watch reads contact time differently at speed (lesson 6).') +
        ' The ' + fmt(v.err * 100, 0) + '% range from step 6 isn’t the yardstick here: a watch that always reads short reads short in both, so most of that error cancels.</p>';
      html += '<p class="esl-small crs-sb-hint">Compare this with what you wrote above before you looked.</p>';
    }
    return { a: X.list(lines), least: least, b: html };
  }
};

window.CourseStiffnessView = { mount: function (host, ctx) { X.mount(host, ctx, spec); } };
})();
