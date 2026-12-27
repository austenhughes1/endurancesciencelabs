// ════════════════════════════════════════════════════════════════
// courses/force-hr.js
//
// The "force-hr-build" widget (docs/courses.md, "Force and heart rate"):
// Module 4 lesson 11's build, parts 2 and 3. A sheet of steady stretches with
// body weight over contact time and the Kram-Taylor power in every row, part
// 2's correlations across every pace and part 3's at one pace, a box that says
// what each cell holds, and the result in plain words. Part 3 asks the learner
// to write down what each result would mean before they're shown it.
//
// The frame (whose stretches, the sheet, saving) is courses/stretch-sheet.js;
// this file is the lesson's part. Saved as courseState.builds["module-04/l11"].
// The arithmetic is courses/lib/force-hr.js and courses/lib/sheet.js.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

var F = window.CourseForceHr, X = window.CourseStretchSheet;
var esc = X.esc, fmt = X.fmt, sig3 = X.sig3, plural = X.plural;
function r2(v) { return fmt(v, 2); }

// Results' labels sit below row 1, where the sheet doesn't look for a width.
var widths = {};
widths[F.TABS[2]] = { 0: 184 };

var spec = {
  key: 'fh', lib: F,
  title: 'Your stretches',
  sub: 'Each row is a steady stretch of running. The sheet works out body weight over contact time and the Kram-Taylor power in every row, and its Results tab does parts 2 and 3. Click any cell to see its formula in the bar above the grid.',
  need: 'a contact time and a heart rate',
  exampleAbout: function (ex) {
    return 'The made-up runner is just that: ' + (ex ? plural(ex.rows.length, 'stretch', 'stretches') : 'stretches') + ' we made up so you can see what each part shows. Each one has the minute into the run it started and the temperature, so part 2’s drift check works.';
  },
  mineAbout: function (cache) {
    return 'A row is the whole run’s average, not a steady stretch inside it, so its first minutes are in it too, and it has no minute into the run or temperature. You can type those in, or add stretches from your watch’s laps.' +
      (cache && cache.weightLb ? ' Your body weight comes from your profile.' : ' Type your body weight in Results B2.');
  },
  left: function (left) {
    var why = [];
    if (left.noHr) why.push(plural(left.noHr, 'run', 'runs') + ' with no heart rate');
    if (left.noContact) why.push(plural(left.noContact, 'run', 'runs') + ' with no contact time');
    return why;
  },
  fresh: function (kind, ex, mine, cache) {
    if (kind === 'example') return F.build({ rows: ex.rows, weightLb: ex.weightLb, restHr: ex.restHr, speed: F.commonSpeed(ex.rows) });
    return F.build({ rows: mine.rows, weightLb: cache && cache.weightLb, speed: F.commonSpeed(mine.rows) });
  },
  start: { r: 1, c: F.COL.x },
  widths: widths,
  noGraph: [F.TABS[2]],
  cells: function () {
    return X.cellsTable('What’s in the sheet’s three tabs:', [
      ['Stretches, A to G', 'The stretches: date, pace, speed, contact time and heart rate, and, where there are some, the minute into the run each stretch started and the temperature.'],
      ['Stretches, H2', '=IF(D2>0,Results!$B$3*9.81/(D2/1000),"")', 'Body weight in newtons over contact time in seconds: part 1’s X. Results B3 is your body mass. Empty when a row has no contact time.'],
      ['Stretches, I2', '=IF(H2="","",0.262*H2)', 'The Kram-Taylor power above the zero-speed intercept, with Roberts et al.’s 0.262 J/N.'],
      ['Stretches, J2', '=IF(AND(C2>0,D2>0,E2>0,ABS(C2/Results!$B$4-1)<=0.02),"yes","")', '“yes” when the stretch is within 2% of the chosen pace, Results B4.'],
      ['One pace, A to C', 'The same stretches at the chosen pace only. The rows of other paces are left blank.'],
      ['Results, B2 to B6', 'Yours to change: body weight in pounds, the chosen pace as a speed, your resting heart rate, and the minute that splits early stretches from later ones. B3 turns pounds into kilograms.'],
      ['Results, B9 to B16', 'Part 2: how many stretches, the three correlations (CORREL; X is body weight over contact time, column H), the slope you see, the slope heart rate would have if, above resting, it rose in proportion, and heart rate at the chosen pace in early and later stretches (AVERAGEIFS).'],
      ['Results, B19 to B25', 'Part 3: how many stretches at the chosen pace, their correlation, its 95% interval (FISHER and FISHERINV), the smallest correlation they can show (2/√n), how much heart rate varies, and the slope.']
    ], 'On Stretches, every row of H to J has the same formulas with its own row’s numbers. To add a stretch, type it in the first empty row, then select the row above it from H to J and press <strong>Fill down</strong> under the sheet. On a phone, tap H and press Fill down, then do the same for I and J. One pace needs its three columns filled down to the same row.');
  },
  act: {
    label: 'Use the pace most stretches share',
    run: function (sh) {
      var r = sh.result(), rows = [];
      (r && r.values && r.values[0] || []).forEach(function (line, i) { if (i && line && typeof line[2] === 'number' && line[2] > 0) rows.push([null, null, line[2]]); });
      var sp = F.commonSpeed(rows);
      if (sp === null) return 'There are no speeds in column C yet.';
      var n = sh.putCells(2, [{ r: 3, c: 1, raw: String(sp) }]);
      return n ? 'Results B4 is now ' + fmt(sp, 2) + ' m/s (' + F.paceText(sp) + ' a mile). Undo takes it back.' : 'Results B4 already has that pace: ' + fmt(sp, 2) + ' m/s.';
    }
  },
  partA: 'Part 2: what every pace together says',
  partB: { title: 'Part 3: one pace', before: 'Before you look: what would each result mean, and what’s the smallest correlation these stretches could show?',
    show: 'Show what my result means', hide: 'Hide what my result means' },
  results: function (v, info) {
    var lines = [];
    if (v.rHX !== null && v.rHv !== null && v.rXv !== null) {
      lines.push('Across all ' + plural(v.n, 'stretch', 'stretches') + ', heart rate goes with body weight over contact time at r = ' + r2(v.rHX) + '.');
      lines.push('<strong>Reason 1, speed.</strong> Speed goes with heart rate at r = ' + r2(v.rHv) + ' and with body weight over contact time at ' + r2(v.rXv) + '.' +
        (v.rHv >= v.rHX ? ' Speed on its own lines up with heart rate at least as well, so the tight line is mostly showing that running faster is harder.' : ''));
    } else lines.push('Part 2 needs at least two stretches with a speed, a contact time and a heart rate, at more than one pace.');
    if (v.early !== null && v.late !== null) {
      var d = v.late - v.early;
      lines.push('<strong>Reason 2, drift.</strong> At the chosen pace, heart rate averaged ' + fmt(v.early, 1) + ' bpm in stretches that started before minute ' + fmt(v.split, 0) + ' and ' + fmt(v.late, 1) + ' bpm in the later ones, ' + fmt(Math.abs(d), 1) + ' bpm ' + (d >= 0 ? 'higher' : 'lower') + ' later on.');
    } else lines.push('<strong>Reason 2, drift.</strong> This needs stretches at the chosen pace both before and after minute ' + (v.split === null ? '30' : fmt(v.split, 0)) + ', from Stretches column F.' + (info.source === 'mine' ? ' Whole-run averages don’t have a minute into the run, so type in a few stretches from your laps, or look at the made-up runner.' : ''));
    if (v.sd !== null) lines.push('<strong>Reason 3, heart rate isn’t metabolic rate.</strong> At the chosen pace, heart rate varies from stretch to stretch with an SD of ' + fmt(v.sd, 1) + ' bpm, with nothing about the pace changed.');
    if (v.slope !== null) lines.push('<strong>The slope.</strong> Heart rate rises ' + sig3(v.slope) + ' bpm per N/s of body weight over contact time.' +
      (v.propSlope !== null ? ' If, above a resting ' + fmt(v.rest, 0) + ' bpm, it rose in proportion, the slope would be about ' + sig3(v.propSlope) + '. It’s only a rough comparison: the equation’s baseline is the zero-speed intercept, not rest. And a close match wouldn’t make the theory right, for the three reasons above.' : ' Type your resting heart rate in Results B5 to compare it with a rise in proportion.'));

    var n = v.oneN;
    var least = n >= 4 ? 'There are ' + n + ' stretches at the chosen pace.' :
      'Part 3 needs at least four stretches at the chosen pace (Results B4)' + (n ? '; there ' + (n === 1 ? 'is 1' : 'are ' + n) + ' now.' : '.');
    var pace = v.speed ? fmt(v.speed, 2) + ' m/s (' + F.paceText(v.speed) + ' a mile)' : 'the chosen pace';
    var k = F.verdict(v), html;
    if (!k) html = '<p class="crs-fh-res">There’s no result yet: it needs at least four stretches at the chosen pace, with a contact time and a heart rate that both vary. Try the pace most stretches share.</p>';
    else {
      html = '<p class="crs-fh-res">At ' + esc(pace) + ', heart rate and contact time go together at r = ' + r2(v.r) + ' over ' + n + ' stretches, with a 95% interval from ' + r2(v.lo) + ' to ' + r2(v.hi) + '.</p>';
      html += '<p class="crs-fh-res">' + (k === 'none'
        ? 'The interval includes zero, so these stretches can’t tell a relation from none. Anything weaker than about ' + r2(v.least) + ' wouldn’t show with ' + n + ' of them. That matches what lesson 9 found between runners, and lesson 6’s point that cost can change a lot at one speed while contact time stays the same, but it doesn’t show there’s no relation.'
        : k === 'negative'
          ? 'The interval is all below zero: on the days your feet came off the ground sooner at this pace, your heart worked harder. That’s what the theory predicts at a fixed speed. Before you trust it, check that nothing else moved with contact time, such as shoes, the surface or the weather.'
          : 'The interval is all above zero: a longer contact went with a higher heart rate, the opposite of what the theory predicts. That points to fatigue or drift (lesson 6). If your contact time also lengthens as you tire, the two rise together. Check whether the longer contacts came late in runs.') + '</p>';
      html += '<p class="esl-small crs-sb-hint">Compare this with what you wrote above before you looked.</p>';
    }
    return { a: X.list(lines), least: least, b: html };
  }
};

window.CourseForceHrView = { mount: function (host, ctx) { X.mount(host, ctx, spec); } };
})();
