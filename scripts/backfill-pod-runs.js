// Brings the Garmin series docs' pod fields up to date with pod-metrics.js:
// a doc stored before hasPod existed gets hasPod, and a pod run also its pod
// summary, the same values the inbox worker now writes when a file lands; a
// pod run whose stored summary differs from what its series gives now (the
// readings left out since 2026-12-19, for one) gets the new summary, which
// the Pod runs list shows. Run by the owner, against es-form-labs, after the
// functions are deployed (docs/garmin-series.md):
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

// Key order aside, the same value (Firestore hands maps back in its own order).
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}

// What a doc gets, or null when it needs nothing: an unmarked doc its pod
// fields; a pod run with an out-of-date summary the new one. A doc built
// from a summary only (no file, no series yet) and one marked not a pod run
// need nothing.
function patchFor(d) {
  if (!d || !d.fromFile) return null;
  if (d.hasPod === undefined) return pm.podFields(d.series);
  if (d.hasPod !== true || !d.series) return null;
  const pod = pm.summary(d.series);
  return canon(pod) === canon(d.pod) ? null : { pod };
}

async function main(apply) {
  const admin = require(path.join(__dirname, '..', 'functions', 'node_modules', 'firebase-admin'));
  admin.initializeApp();
  const db = admin.firestore();
  const counts = { docs: 0, marked: 0, pod: 0, updated: 0, already: 0 };
  let batch = db.batch(), pending = 0;
  const snap = await db.collectionGroup('garminSeries').get();
  for (const doc of snap.docs) {
    counts.docs++;
    const patch = patchFor(doc.data());
    if (!patch) { counts.already++; continue; }
    if (patch.hasPod === undefined) counts.updated++;
    else { counts.marked++; if (patch.hasPod) counts.pod++; }
    if (!apply) continue;
    batch.update(doc.ref, patch);
    if (++pending === 400) { await batch.commit(); batch = db.batch(); pending = 0; }
  }
  if (apply && pending) await batch.commit();
  console.log((apply ? 'Marked ' : 'Would mark ') + counts.marked + ' of ' + counts.docs + ' series docs (' + counts.pod +
    ' pod runs); ' + (apply ? 'updated ' : 'would update ') + counts.updated + ' pod run summaries; ' + counts.already + ' need nothing.');
}

if (require.main === module) {
  main(process.argv.includes('--apply')).catch((e) => { console.error(e.message); process.exit(1); });
}
module.exports = { patchFor };
