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
- [x] Harness check of the import flow (made-up export .zip, canned keepPodFit), 2026-12-10
      A made-up Garmin-export-shaped .zip (outer zip > UploadedFiles_0-_Part1.zip holding two pod runs,
      a run with the data field but pods at 0, a plain run and a monitoring file):
      - athlete, dark 1280: 4 new runs; exactly 2 keepPodFit calls, payload {uid, fit} only, and the
        decoded bytes' SHA-256 equal the two pod files'; "✓ 4 new runs · 2 pod .fit files kept"
      - status sequence: Reading… → Parsing 1/5…5/5 → Saving 4 runs… → Saving… · 1 kept → · 2 kept → ✓
      - keepPodFit failed-precondition, light 390: runs saved; "2 pod .fit files not kept — import
        again to keep them" in the error colour, wraps cleanly
      - answered already, light 1280: "2 pod .fit files already kept"
      - admin acting as the athlete, and admin on /coaching/ → Training Analysis tab: payload uid is the
        athlete's, the caller the admin
      - export help copy (light) reads as written; no page, console or step errors in any run
- [x] Docs: docs/garmin-series.md section, AGENTS.md layout, suites, baseline
- [x] Owner: set up Firebase Storage, deploy, push (2026-12-10). Checked from outside: main is
  d24079c; /training-analysis/ and /coaching/ serve run-dynamics-data.js?v=5 and run-dynamics.js?v=56;
  the privacy page has the new sentence; keepPodFit answers 401 signed out; an anonymous list of
  es-form-labs.firebasestorage.app is refused 403 (404 before the setup). Not checked: a real
  import keeping a file (it would write production data; the owner's to try).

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
