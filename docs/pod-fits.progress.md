# Pod .fit files kept from imports: progress

Owner's ask (2026-12-10): when someone imports their history, keep the .fit
files that have pod data, and only those.

Branch: feat/pod-fits (from main at 38ae831).

## Pieces

- [x] Test-only FIT builder shared by the garmin and pod-fits suites (functions/fit-build.js)
- [x] Server: keepPodFit callable + deleteFor (functions/pod-fits.js), account deletion removes the
      files, storage.rules.txt (deny all), suite functions/pod-fits.test.js
- [x] Browser: the import sends pod files through a bounded queue (RunData.podKeeper), status line
      counts, copy in the import box, delete-all confirm and privacy page; archive suite
- [ ] Harness check of the import flow (made-up export .zip, canned keepPodFit)
- [ ] Docs: docs/garmin-series.md section, AGENTS.md layout, suites, baseline
- [ ] Owner: set up Firebase Storage, deploy, push (commands in the final report)

## Decisions

- Pod data = the Pod runs rule: some record has a pod GCT or pod cadence above 0. The browser picks
  files by it (fitHasPod) and the server checks it again (podInfo); pod-fits.test.js runs both on the
  same made-up files.
- Any import keeps them (Garmin export, COROS .zip, a single .fit), and any sport: the rule is the pod
  data, not the activity type. The import itself still stores runs only.
- Cloud Storage, not Firestore: a file is up to a few MB, over a Firestore doc's 1 MiB. Bucket:
  es-form-labs.firebasestorage.app (site.js storageBucket). Firebase Storage was never set up on the
  project (its API answers 404 for both default bucket names, 2026-12-10), so the owner starts it in
  the console, production mode (deny all).
- Object name podFits/{uid}/{UTC start yyyymmddhhmmss}.fit, written with ifGenerationMatch 0: a
  re-import never overwrites, and answers "already kept".
- Who may send: the garminActivities rule (athlete, coach of record, admin), as for the import.
- Until the bucket exists keepPodFit answers failed-precondition and the browser stops sending; the
  import still saves runs and says how many pod files were not kept.
- "Delete all run history" leaves kept files (the confirm says so); adminDeleteUser deletes them
  before anything in Firestore, and stops if it can't.
- Garmin's disconnect purge leaves them: they were uploaded by the athlete, not received from Garmin.
