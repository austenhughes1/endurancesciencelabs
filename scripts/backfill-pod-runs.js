// Marks the Garmin series docs stored before hasPod existed (pod-metrics.js):
// each gets hasPod, and a pod run also its pod summary, the same values the
// inbox worker now writes when a file lands. Run by the owner, against
// es-form-labs, after the functions are deployed (docs/garmin-series.md):
//
//   cd functions && GOOGLE_CLOUD_PROJECT=es-form-labs node ../scripts/backfill-pod-runs.js           # counts only
//   cd functions && GOOGLE_CLOUD_PROJECT=es-form-labs node ../scripts/backfill-pod-runs.js --apply   # writes
//
// It needs Application Default Credentials for the project
// (gcloud auth application-default login). It prints counts only: no ids,
// no values. Listing works without it: listPodRuns checks unmarked docs
// itself, at the cost of reading their pod series on every list.
'use strict';
const path = require('path');
const pm = require(path.join(__dirname, '..', 'functions', 'pod-metrics'));

// What an unmarked doc gets, or null when it needs nothing: a doc already
// marked, or one built from a summary only (no file, no series yet).
function patchFor(d) {
  if (!d || d.hasPod !== undefined || !d.fromFile) return null;
  return pm.podFields(d.series);
}

async function main(apply) {
  const admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'));
  admin.initializeApp();
  const db = admin.firestore();
  const counts = { docs: 0, marked: 0, pod: 0, already: 0 };
  let batch = db.batch(), pending = 0;
  const snap = await db.collectionGroup('garminSeries').get();
  for (const doc of snap.docs) {
    counts.docs++;
    const patch = patchFor(doc.data());
    if (!patch) { counts.already++; continue; }
    counts.marked++;
    if (patch.hasPod) counts.pod++;
    if (!apply) continue;
    batch.update(doc.ref, patch);
    if (++pending === 400) { await batch.commit(); batch = db.batch(); pending = 0; }
  }
  if (apply && pending) await batch.commit();
  console.log((apply ? 'Marked ' : 'Would mark ') + counts.marked + ' of ' + counts.docs + ' series docs (' + counts.pod +
    ' pod runs); ' + counts.already + ' need nothing.');
}

if (require.main === module) {
  main(process.argv.includes('--apply')).catch((e) => { console.error(e.message); process.exit(1); });
}
module.exports = { patchFor };
