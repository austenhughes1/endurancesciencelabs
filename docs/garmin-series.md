# Garmin series and the esMcp read path

Every run Garmin pushes, for every linked athlete, is kept as a compact
5-second series, with the Connect IQ data field's pod values when the run was
recorded with it. For the accounts listed in `GARMIN_SERIES_UIDS`, every other
activity (rides, swims, any sport) is kept the same way. Claude reads the
first listed account's series through `esMcp`, an MCP server added to
claude.ai as a custom connector; it serves no other account.

Until 2026-12-10 only the listed accounts got series. Other athletes' runs
from before then have a run doc and no series doc.

The FIT file is still parsed in memory and thrown away. Only the binned
series, laps and session values are stored, and for a file with pod data the
data field's own values at full resolution (`garminPodData`, below). GPS
positions are never stored.
There is no history: Garmin's Activity API only pushes, so the series start
when this is deployed.

Code: `functions/garmin-series.js` (building the doc),
`functions/garmin.js` (push intake, inbox worker, purge),
`functions/es-mcp.js` (the MCP server), and `functions/pod-metrics.js` +
`functions/pod-runs.js` (Training Analysis's Pod runs, below).

## Data: `users/{uid}/garminSeries/{activityId}`

```
activityId   "12345" (string)
sport        "running" | "cycling" | "swimming" | Garmin activityType lowercased
subType      Garmin activityType lowercased, e.g. "treadmill_running", "road_biking"
title, deviceName
startTs      ms; the first record's time (the bins are anchored to it)
durSec       session timer time
distM        session distance
step         seconds per bin: 5, or 10 / 30 when the doc would be too big
n            number of bins
series       { power, speed, hr, cadence, alt, gct, vo, stepLen, gctBalL }
             each an array of n integers or null; with the data field also
             podGctL, podGctR, podCad, podSrc, formScore, swingPct
laps         [{ startSec, durSec, distM, avgHr, avgSpeedCms, avgPower }]
             with the data field each lap also has lapPodGct, lapFormScore, lapType
session      { avgHr, maxHr, avgPower, normPower, avgSpeedCms, totalAscentM,
               totalDescentM, avgCadence, avgGct, avgVo, avgStepLen, avgVratio,
               avgGctBalL, aerobicTE, anaerobicTE, trainingLoad,
               intensityFactor, thresholdPower, tss }   null where the FIT lacks it
             with the data field also formDrift, repDrift, recoveryDrift, easyDrift
fromFile     true once the FIT has landed; false while only the summary has
seriesOmitted true when even 30 s bins were too big (series null, n 0)
hasPod       on every doc built from a file: true when the series has a pod GCT
             or pod cadence value (a pod run), else false. Absent on docs stored
             before 2026-12-10's Pod runs, and on summary-only docs
pod          pod runs only: { gctL, gctR, cad, sym, flight, score }, the run's
             averages for the Pod runs table (pod-metrics.js summary)
createdAt    server timestamp
```

Series units:

| field   | unit | from the FIT record |
|---|---|---|
| power   | W | `power` |
| speed   | cm/s | `enhanced_speed`, else `speed` |
| hr      | bpm | `heart_rate` |
| cadence | spm for running (per-leg `cadence` + `fractional_cadence`, doubled); rpm or strokes/min otherwise | `cadence`, `fractional_cadence` |
| alt     | dm | `enhanced_altitude`, else `altitude` |
| gct     | ms | `stance_time` |
| vo      | mm | `vertical_oscillation` |
| stepLen | mm | `step_length` |
| gctBalL | left balance % × 100 (51.12 % is 5112) | `stance_time_balance` |
| podGctL | ms | developer field `pod_gct_l` |
| podGctR | ms | developer field `pod_gct_r` |
| podCad  | spm, as written | developer field `pod_cad` |
| podSrc  | the data field's pod-source value, as written | developer field `pod_src` |
| formScore | Form Score × 100 (80.45 is 8045) | developer field `Form Score` |
| swingPct | % × 100 (12.5 % is 1250) | developer field `Flight Time` |

The last six exist only for activities recorded with the data field (see
below).

Binning: bin k covers `[startTs + k·step, startTs + (k+1)·step)`. Each value
is the rounded mean of the records in the bin that carry that field;
altitude and podSrc take the last value. A bin with no records at all (a
timer pause) is null in every field and is never zero-filled. Power, speed
and cadence of 0 are real values. A heart rate, running-dynamics, pod GCT or
pod cadence value of 0 counts as absent. podSrc, formScore and swingPct of 0
are real values. `n` is the number of whole bins from the first record to
the last, with the last record included.

Session values keep their natural units: vo and step length in mm, GCT
balance in %, running cadence in spm.

### The Connect IQ data field

The athlete's Connect IQ data field writes FIT developer fields.
fit-file-parser (3.0.2, `mode: "list"`) puts them on each record, lap and
session under their FIT field name exactly as written, spaces included
(`"Form Score"`). Other apps' developer fields are ignored.

| FIT developer field | on | stored as |
|---|---|---|
| `pod_gct_l`, `pod_gct_r`, `pod_cad`, `pod_src`, `Form Score`, `Flight Time` | record | series `podGctL`, `podGctR`, `podCad`, `podSrc`, `formScore`, `swingPct` (units above) |
| `Lap GCT`, `Lap Form Score`, `Lap Type` | lap | `lapPodGct` (ms; 0 is null), `lapFormScore`, `lapType` on each lap |
| `Form Drift`, `Rep Drift`, `Rec Drift` (`Recovery Drift` up to 4.6), `Easy Drift` (from 1.0) | session | `session.formDrift`, `repDrift`, `recoveryDrift`, `easyDrift` |

Lap and session values are stored as the data field wrote them. A float32
comes out of the parser with noise (243.4 reads as 243.39999389…), so it is
cut back to float32's 7 significant digits. An invalid float32 arrives as
NaN and is stored as null. `lapType` is the number or text the field wrote:
1 rep, 0 easy or recovery, and from TBR Form Score 1.0 also 2, the run had one
kind of running so far. 1.0 writes 255 (`Form Score`, `Lap Type`) and 65535
(`Lap GCT`) for no value; the parser drops both, so they are null here.
1.0's `Lap Types` (every lap's final kind, 14 bytes) is not read: the parser
returns only the first byte of a developer field array.

All or nothing: if the file carries any value from the data field (in a
record, a lap or the session), the doc gets all thirteen, null where there is
none. Otherwise none of the keys are added, and the doc is exactly what it
was before the data field was supported. A pod GCT or cadence of 0, an empty
`Lap Type` and NaN do not count as a value.

### Size

A 2-hour activity is about 100–150 KB, or about 170 KB with the data field's
six series. If a doc would exceed about 800 KB (Firestore's limit is 1 MiB),
it is binned at 10 s, then at 30 s. If even that is too big, only the session
and laps are kept, and a warning is logged with the uid. The estimate counts
every series the doc carries, so the data field brings each step sooner. For
a run with every field present, 1 Hz records:

| | 5 s up to | 10 s up to | any series up to |
|---|---|---|---|
| without the data field | about 15½ h | about 31 h | about 92 h |
| with it | about 9½ h | about 19 h | about 55 h |

Summary and file: the activity summary usually arrives before the file. On
its own, a summary writes identity, duration, distance and the session values
it carries (`fromFile: false`, no series). The file's values then replace the
summary's, but a value the file lacks keeps the summary's. Once the file has
landed, a later summary only fills fields that are still empty. An empty
title never replaces a stored one. This is the same rule as for run docs.

Deleting: a disconnect, a Garmin deregistration, or a link Garmin refuses at
renewal deletes the series docs, and the pod data docs, along with the Garmin
runs. Account deletion
removes them with `users/{uid}`. Clients have no access (`firestore.rules.txt`,
`garminSeries`); only Cloud Functions read and write them.

### Pod runs in Training Analysis

Training Analysis has a **Pod runs** section (`shared/run-dynamics.js`): a
table of an athlete's runs recorded with the data field and a foot pod, and
one run's charts against elapsed time (pod GCT left and right with Garmin's
GCT, pod cadence with Garmin's cadence, GCT balance with 50 marked and
Garmin's balance, flight time, Form Score), laps shaded by `lapType`, and a
lap table. A run recorded with the data field and a strap only (Form Score,
no pod values) is not a pod run.

Clients still can't read `garminSeries`: a doc is up to ~170 KB and the web
SDK can't read only some of its fields. Two callables in
`functions/pod-runs.js` serve the section, under the `garminActivities` rule
(the athlete, their coach of record `users/{uid}.coachUid`, or the admin):

| Callable | Input | Returns |
|---|---|---|
| `listPodRuns` | `uid?`, `from?`, `to?` (ms; default the last 90 days) | `{ rows, multi, athletes }`. With `uid`, that athlete's pod runs. Without, the caller's own, plus a coach's athletes' or, for the admin, every Garmin-linked athlete's; `multi` and `athletes` then drive the athlete column and filter. Rows only: it reads a projection with no series arrays. |
| `getPodRun` | `uid`, `activityId` | `pod-metrics.js` `detail`: the charted series, the summary (worked out from the series), the drifts and the laps, never the whole doc |

The admin acting as an athlete passes that athlete's `uid`; the callable sees
the admin's real sign-in and lets it through as admin. On their own
`/training-analysis/` page a coach or the admin calls without `uid`
(`podScope: 'athletes'`); the coaching tabs always pass the viewed athlete.

A doc stored before `hasPod` is still listed: `listPodRuns` reads the pod
series of every unmarked doc that carries the data field's session keys
and computes its summary. `scripts/backfill-pod-runs.js` (counts only, or
`--apply`) marks those docs once so lists stop reading their series. It also
rewrites a pod run's stored `pod` summary when its series gives a different
one now, as after a change to the maths below: the list shows the stored
summary, while `getPodRun` always works the summary out from the series.

The maths (`functions/pod-metrics.js`, pinned in `pod-metrics.test.js`):

- **GCT balance** = L ÷ (L + R) × 100 per bin; Garmin's is `gctBalL` / 100.
- **Flight %** of each step = 100 × (1 − gct × cadence ÷ 60000), with gct the
  mean of `podGctL` and `podGctR` (both needed) and `podCad`, only while
  running as the data field gates it (cadence ≥ 140 spm, speed ≥ 2.0 m/s
  where speed is known). **Flight per step**, ms = 60000 ÷ cadence − gct.
- The stored `swingPct` ("Flight Time") is not flight: the data field divides
  by 120000, so it is the swing share of one leg's stride (about 66–69 %). It
  converts exactly: flight % = 2 × `swingPct` / 100 − 100. It is used only in
  bins where pod GCT or pod cadence is missing, and the chart marks them.
- **Form Score** is shown as stored (`formScore` / 100) and never recomputed.
  The data field scores duty factor against a pace and grade model it fits to
  the runner's per-second values during the run (refit every 30 s, per-second
  running gates, a 180-second window, the best stretch of each kind of
  running as 100), with GCT in its own source's units. 5-second bins can't
  reproduce that, so a bin without a stored score stays empty.
- Averages are the mean of the bins that have each value. A lap's pod GCT,
  flight % and pod cadence are the means of the bins whose middle falls
  between its start and the next lap's (the data field's own `lapPodGct` only
  for a lap without a start). The lap table shows that cadence, not Garmin's
  lap cadence; like the run's pod cadence, it counts every bin with a value,
  walking included. Its stride length (distance per step, as the site uses
  the word) is worked out on the page (`RunData.strideM`): the lap's
  distance ÷ (its time × that cadence ÷ 60), so it agrees with the pace and
  cadence beside it.

#### Readings left out

A pod sometimes misreads a step and reports far too long a contact: a run on
2026-12-19 had 17 bins where one pod read 230–412 ms against about 168 ms
around them, at about 200 spm, with the other foot steady. The firmware takes
toe-off as the largest jolt in the plantar-flexion lobe, so a late jolt (a
loose pod is one guess) stretches the contact; its plausibility flag passes
anything up to 500 ms. `podOutliers` leaves out one foot's pod GCT in a
running bin when:

- it is a whole step or longer (≥ 60000 ÷ `podCad` ms), which leaves no
  flight in any step; or
- the bin's GCT balance is more than `OUT_BAL_PTS` (6) points from the median
  of the running bins within `OUT_WIN` (6) bins either side (at least 4 of
  them), and the foot farther, as a share, from its own neighbours' median is
  more than `OUT_FOOT_PCT` (20 %) from it. That foot is the one left out. A
  change of pace moves both feet together and leaves the balance where it
  was; a real 6-point shift moves each foot about 12 %, while every bad
  reading seen was 29 % or more off.

Checked on six of the owner's runs (the race above, two track sessions, a
cool-down, a fast 5 km and one with a few minutes of pod data): the race
loses its 17 bins (right foot 179.9 → 168.0 ms, balance 51.1 → 52.3 %), two
runs lose 3 and 4 single-foot bursts, three lose nothing; no ordinary bin
was caught. Walking and standing bins are left as recorded. A bin with a foot
left out has no balance, pod GCT or flight (not the field's Flight Time
either: it comes from the same reading); pod cadence is kept. The summary's
`dropped` ({ L, R }, bins) feeds a note under the run's tiles.

A 5-second bin hides a lone bad stride: one at the firmware's 120 ms toe-off
floor moves a bin about 6 %. The race above, read second by second from its
.fit file, had 58 right-pod seconds at 120–135 ms in bins the rule kept (the
left pod 2), spread over the whole run. `scripts/clean-pod-run.js` cleans one
stored run from its file: `podSecondOutliers` leaves out a foot's second
under 80 % or over 125 % of its median over 15 s either side, unless the
other foot moved with it (a change of pace), while running; the field's
Flight Time goes too in those seconds and in every second where a pod had
no plausible stride (it is worked out from the same values, and in a burst
read 8–27 % against about 41 %). The bins are rebuilt as the inbox worker
builds them, the summary is worked out again and the doc gets `podCleaned`
(when, the rule, seconds per foot); `garminPodData` keeps the raw values.
It refuses unless the file rebuilds the stored pod series exactly, so a doc
already cleaned or a different file is left alone; a new push of the same
activity from Garmin rebuilds the doc from the raw file. The series the
inbox worker stores is not cleaned this way. The owner runs it, counts
first, then `--apply`:

    cd functions && GOOGLE_CLOUD_PROJECT=es-form-labs node ../scripts/clean-pod-run.js <activityId> <file.fit> [--apply]

### Pod .fit files kept from imports

Every Training Analysis import also keeps the `.fit` file of each activity
recorded with foot pods, as it was uploaded. This covers a Garmin account
export, a COROS `.zip` or a single `.fit`, and any sport. The rule is the one
above: some record has a pod GCT or pod cadence above 0. A file recorded with
the data field and a strap only is not kept. Everything else in an import
stays in the browser, which stores run summaries only.

- **Browser** (`shared/run-dynamics-data.js`). While it parses, `fitReader`
  hands each pod file (`fitHasPod`) to `podKeeper`. That queue sends files to
  the `keepPodFit` callable two at a time, with at most four waiting, so a
  long export is never all in memory. It stops after an error every later
  file would get too: `failed-precondition`, `permission-denied`,
  `unauthenticated` or `not-found`. The status line counts the files kept,
  already kept and not kept. A file not kept is kept by importing again.
- **Server** (`functions/pod-fits.js`). `keepPodFit({ uid?, fit })` takes the
  file as base64, up to 10 MiB. Who may send for whom follows the
  `garminActivities` rule: the athlete, their coach of record or the admin.
  The server parses the file again and keeps it only if the rule holds, at
  `podFits/{uid}/{UTC start yyyymmddhhmmss}.fit` in the Firebase Storage
  bucket `es-form-labs.firebasestorage.app`. Custom metadata records `uid`,
  `startTs`, `keptBy` and `source: "import"`. It writes with
  `ifGenerationMatch: 0`, so a kept file is never overwritten, and a
  re-import answers `{ kept: true, already: true }`. If there is no bucket,
  it answers `failed-precondition` and the import still saves its runs.
- **Rules** (`storage.rules.txt`). No client may read or write the bucket;
  only the admin SDK touches it.
- **Deletion.** `adminDeleteUser` deletes an account's files (`deleteFor`)
  before anything in Firestore, and stops if it can't. Neither "Delete all
  run history" nor a Garmin disconnect removes them: the athlete uploaded
  them, they weren't received from Garmin. The confirm says so.
- **Setup, once.** Start Firebase Storage in the console in production mode.
  Its API answered 404 for both default bucket names on 2026-12-10, so it was
  never set up. Then deploy `keepPodFit` and `adminDeleteUser`.

Tests: `functions/pod-fits.test.js` runs the real parser on made-up files
built with `functions/fit-build.js`. It checks that the browser's
`fitHasPod` and the server's `podInfo` agree on each file.
`shared/run-dynamics-archive.test.js` covers the reader and the queue.

### Pod data at full resolution: `users/{uid}/garminPodData`

The series bins the data field's values to 5 s. For a file Garmin sends with
pod data, the inbox worker also keeps those values for every record the watch
wrote, usually every second. The file itself is still thrown away. Garmin's
own values (heart rate, speed, Garmin's GCT and the rest) stay at 5 s in the
series, and no GPS position is kept.

- **Which files.** The Pod runs rule: some record has a pod GCT or pod cadence
  above 0. Any activity whose file reaches the worker qualifies, whether or
  not it gets a series: every athlete's runs, and every sport for
  `GARMIN_SERIES_UIDS`.
- **Which values** (`POD_DATA_FIELDS` in `functions/garmin-series.js`). The
  record fields TBR Form Score and the TBRPod collection field write, by
  their FIT names: `pod_gct_l`, `pod_gct_r` (ms), `pod_cad` (spm),
  `pod_src`, `Form Score`, `Flight Time` (%) and `tbr_evt`. Another app's
  developer fields (Stryd and the like) are never kept.
- **As written.** Each value is a number or null. The parser drops an
  invalid integer code and reads an invalid float as null. A 0 stays 0, so a
  pod reporting no foot is not the same as a missing record. A float32 is cut
  to 7 significant digits. `Form Score` is the data field's number, not the
  series' x100.
- **Shape.** `{ activityId, startTs, part, n, t, values, createdAt }`, where:
  - `t` is each record's whole seconds since `startTs`. That is the series
    doc's `startTs` (its first record), so second `t` falls in series bin
    `floor(t / step)`. A pause shows as a jump in `t`.
  - `values` maps each FIT name to an array aligned with `t`. A field no
    record carries is left out (the TBRPod collection field writes only the
    two GCTs).
  - Only records carrying at least one of these fields are included.
- **Parts.** 7,200 records a doc (two hours at 1 Hz, about 460 KB).
  - The first part's id is the activity id and it holds `parts`. Later parts
    are `{activityId}_1`, `{activityId}_2` and so on.
  - The worker writes the later parts first and the first part last, so a
    reader that finds the first part finds them all.
  - A file sent again replaces what was stored, and the first part's write
    deletes any parts left over from a longer earlier file. `createdAt`
    keeps the first write's time.
- **Link check.** Each part is written in its own transaction under the same
  `holdsLinkIn` check as runs and series. A disconnect's purge either finds a
  part or stops it.
- **Deletion and access.** As for the series: the purge (disconnect,
  deregistration, a refused link, an account switch) deletes every part, and
  account deletion removes them with `users/{uid}`. No client access
  (`firestore.rules.txt`, `garminPodData`). Nothing reads them yet; the Pod
  runs charts use the 5 s series.

There is no history: only files pushed after this was deployed. Older pod
runs are kept as `.fit` files when the athlete imports them (above).

Tests: `functions/garmin-series.test.js` (the builder: rule, values, parts,
size) and `functions/garmin.test.js` (the worker on made-up files through the
real parser: the link check, parts, a re-sent file, a disconnect landing
between two parts, deletion).

## Configuration

Set both in `functions/.env`, next to `GARMIN_PUSH_KEY`. Neither value goes
into the repo.

- `GARMIN_SERIES_UIDS`: comma-separated ESL uids whose every sport gets a
  series (all-sport intake); runs get one for everyone, listed or not. The
  first one is the account `esMcp` serves.
- `ES_MCP_KEY`: at least 32 random URL-safe characters. Shorter, and `esMcp`
  answers 404 to everything. To make one:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`

The functions need redeploying after either changes. The Firestore rules need
deploying once, for the `garminSeries` block. Pod runs changed no rule; the
pod `.fit` files add `storage.rules.txt` (deny all), which is what production
mode sets.

Optional: Firestore indexes every distinct value in an array field by
default. A single-field index exemption on the `garminSeries` collection
group, field `series`, turns that off; nothing queries it. It is not needed
for the docs to store.

## The MCP server: `esMcp`

URL (the key is the last path segment; anything else gets a 404):

```
https://us-central1-es-form-labs.cloudfunctions.net/esMcp/<ES_MCP_KEY>
```

It is streamable HTTP and stateless: POST only, JSON responses, no sessions.
It serves only the first uid in `GARMIN_SERIES_UIDS`, and no tool argument
can choose another. Limits: 2 instances, 60 s, 256 MiB.

| Tool | Input | Returns |
|---|---|---|
| `list_activities` | `from`, `to` (YYYY-MM-DD, America/Denver, both included, ≤ 92 days), `sport?` | `{activityId, startTs, sport, subType, title, durSec, distM, avgHr, avgPower, normPower, avgSpeedCms, seriesAvailable}`, oldest first. Runs in `garminActivities` that no series doc covers (older runs, own uploads) are included with `seriesAvailable: false` and their `source`. |
| `get_activity` | `activityId` | the whole series doc |
| `get_series` | `activityId`, `fields?`, `step?` (5, 10, 30) | `{step, n, series}`, re-binned on the server (mean; altitude and podSrc last). A step finer than the stored one returns the stored step. Without `fields`, every field the activity stores. Asking for a data-field series on an activity recorded without the data field is refused, naming the fields. |
| `weekly_summary` | `from`, `to` (≤ 92 days) | per ISO week (Mon–Sun, America/Denver): `sessions`, `hoursBySport`, `runMiles`, `runMilesByPace` (min/mile bands <5:00, 5:00–5:30, 5:30–6:00, 6:00–6:30, 6:30–7:00, >7:00, from speed × step per bin), `runMilesNoSeries`, `longestRunMi`, `lever` {sessions, miles, milesByPace}, `bike` {sessions, hours, avgPowerW, powerHours, tss} |

In `weekly_summary`, Lever runs (titles matching `/lever/i`) are counted
under `lever` only, not in `runMiles`, the pace bands or the longest run.
`runMiles` is each run's session distance, so it can differ slightly from the
sum of the bands. `bike.avgPowerW` is weighted by ride time over the rides
that report power. It reads series docs only, so weeks before the deploy are
empty.

Use `get_series` with a few fields, or `step: 30`, for long activities. A
full `get_activity` on a long ride is a large tool result.

## Adding the connector in claude.ai

1. Settings → Connectors → Add custom connector.
2. Name it (e.g. "ESL Garmin"), paste the URL above with the key, and leave
   OAuth empty. Add it.
3. In a chat, turn the connector on and ask, for example, "list my activities
   from 2026-11-09 to 2026-11-15". The first call confirms the handshake.

The URL is the credential. Anyone holding it can read this account's
training data. To revoke access, change `ES_MCP_KEY` and redeploy, then update
the connector.
