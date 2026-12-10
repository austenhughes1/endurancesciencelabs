# Pod data at full resolution from Garmin files: progress

Owner, 2026-12-10: "Can we just keep the full pod data, and then throw away
the fit file?" (asked about the files Garmin's API sends; imports keep their
pod .fit files, functions/pod-fits.js, and that stays).

Branch feat/garmin-pod-data, from feat/pod-fits (d24079c live + 0d9af9e docs).

## Decisions

- Kept: the data field's record values only, by FIT name: pod_gct_l,
  pod_gct_r, pod_cad, pod_src, Form Score, Flight Time, tbr_evt (what
  tbrGarminIQ and the TBRPod collection field write). Garmin's own values
  stay at 5 s in garminSeries; no GPS. Another app's developer fields (Stryd
  and the like) are never kept.
- Only for a file with pod values: some record has pod_gct_l, pod_gct_r or
  pod_cad > 0 (the Pod runs / pod-fits rule). Any activity the intake gets a
  file for (runs for everyone, every sport for GARMIN_SERIES_UIDS).
- As written: a number per record, or null (the parser drops an invalid
  integer code and reads an invalid float as null); 0 stays 0; float32 cut to
  7 significant digits (devNum).
- Firestore, not Cloud Storage: written inside the same holdsLinkIn
  transaction as runs and series, so a disconnect's purge either finds it or
  stops it. users/{uid}/garminPodData/{activityId}, more parts as
  {activityId}_{k} past 7200 records; part 0 written last and holds the count.
- Deleted with the Garmin link (disconnect, deregistration, refused link,
  account deletion), like the series. No client access.
- A re-sent file replaces it (latest file wins, like the series).

## Pieces

- [x] Builder in garmin-series.js + garmin-series.test.js (160 checks; 3 mutations caught)
- [x] Intake + purge in garmin.js + garmin.test.js (684 checks, 539 without the parser; 6 mutations caught)
- [x] Rules block, privacy copy, docs/garmin-series.md, AGENTS.md (npm test exit 0)
- [x] (2026-12-10: deployed, Successful update for all four; pushed 4a128bd) Owner: deploy the four functions that write or purge it (onGarminInbox,
      disconnectGarmin, refreshGarminTokens, finishGarminLink; adminDeleteUser
      needs nothing, recursiveDelete covers it), rules (optional: same effect
      as the catch-all), push

## After

Owner, 2026-12-10: imports keep their .fit files (podFits/ in Cloud Storage);
pod data from Garmin is in garminPodData. Two places is fine: whatever uses
pod data later reads both.
