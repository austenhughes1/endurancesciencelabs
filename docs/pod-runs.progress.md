# Pod runs in Training Analysis: progress

Branch `feat/pod-runs`. One line per finished piece, each committed. A session
that is cut off resumes from the first unchecked item.

- [x] 1. `functions/pod-metrics.js` (pure maths: flight %, flight ms, swing → flight, symmetry,
      run summary, chart series, lap rows) + `functions/pod-metrics.test.js`
- [x] 2. Write-time flag: `hasPod` and the `pod` summary in `buildSeriesDoc`, kept by `mergeSeries`;
      garmin-series tests
- [x] 3. Callables `listPodRuns` / `getPodRun` (`functions/pod-runs.js`), exported from index.js;
      `functions/pod-runs.test.js`; backfill script for the owner (`scripts/backfill-pod-runs.js`)
- [x] 4. The Pod runs section in `shared/run-dynamics.js` (table, filters, detail view, charts, lap table);
      `?v=` bumped on both pages; coach/admin scope from /training-analysis/
- [x] 5. Harness check: athlete, coach, admin, act-as; light + dark; desktop + phone
- [ ] 6. Docs: AGENTS.md (layout, suites, baseline), docs/garmin-series.md

## Decisions

- Form Score is never recomputed. The data field's score is a live, self-referenced model (duty factor
  against a pace + grade regression refit every 30 s from per-second sums, per-second running gates, a
  180-scored-second window, best-stretch references per lap kind, GCT in SrcLogic's baseline units).
  5-second bins can't reproduce it; bins without a stored score stay empty.
- "Pod run" = a run whose series has a pod GCT or pod cadence value. A data-field run recorded with a strap
  only (Form Score, no pod values) is not listed.
- Flight % per bin: 100 × (1 − gct × cadence / 60000), gct = mean(podGctL, podGctR) (both sides needed),
  cadence = podCad; only while running as the data field gates it (cadence ≥ 140 spm, speed ≥ 2.0 m/s
  where speed is known). Elsewhere, the field's own value converted: 2 × swingPct / 100 − 100.
- Rules stay closed: clients read pod runs only through the callables.

## Harness check (2026-12-10)

Made-up pod runs built with functions/pod-metrics.js, served as canned listPodRuns / getPodRun answers
(`--callables`). Checked with no page errors: athlete (table, detail, hover) dark + light at 1280 and 390;
coach and admin on /training-analysis/ (athlete column + filter, filter to one athlete); admin acting as an
athlete (call carries the athlete's uid, no athlete column); coaching tab Training Analysis (viewed
athlete's uid, "This athlete's" copy); empty state; no Garmin link (section hidden, no call); sorting,
custom range, chart keyboard readout across all five charts, Back returns focus to the run's row.
