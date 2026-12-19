// Cleans one pod run's stored series second by second, from its .fit file:
// the seconds pod-metrics.js podSecondOutliers leaves out (a foot out of line
// with its own neighbours while the other foot isn't) are taken out of the
// series' podGctL / podGctR. The data field's Flight Time (swingPct) is
// taken out of those seconds and of every second where a pod had no
// plausible stride: the field works it out from the same pod values, so in
// a burst of bad strides it is bad too (8-27 % against about 41 % on the run
// this was written for), and Pod runs falls back to it where a bin has no
// pod GCT. The 5-second bins are rebuilt as the inbox worker builds them
// (garmin-series.js) and the doc's pod summary is worked out again. The raw
// per-record values in garminPodData are not touched. The doc gets podCleaned:
// when, the rule, and how many seconds per foot.
//
// It refuses unless the file rebuilds exactly the pod series that is stored
// (so a doc already cleaned, or a different file, is left alone). A later
// push of the same activity from Garmin rebuilds the doc from the raw file.
// Run by the owner, against es-form-labs (docs/garmin-series.md):
//
//   cd functions && GOOGLE_CLOUD_PROJECT=es-form-labs node ../scripts/clean-pod-run.js <activityId> <file.fit>           # counts only
//   cd functions && GOOGLE_CLOUD_PROJECT=es-form-labs node ../scripts/clean-pod-run.js <activityId> <file.fit> --apply   # writes
//
// It needs Application Default Credentials for the project
// (gcloud auth application-default login). It prints counts and averages, no ids.
'use strict';
const path = require('path');
const F = path.join(__dirname, '..', 'functions');
const pm = require(path.join(F, 'pod-metrics'));
const gs = require(path.join(F, 'garmin-series'));

const RULE = 'per second while running: a foot under 80 % or over 125 % of its median over 15 s either side, unless the other foot moved with it';
const CLEANED = ['podGctL', 'podGctR', 'swingPct'];

// fit-file-parser's list output -> { raw, cleaned (both series docs), seconds: { L, R } }
function cleanFit(activityId, data) {
  const item = { activityId: String(activityId), activityType: 'RUNNING' };
  const raw = gs.buildSeriesDoc(item, data);
  const recs = data.records || [];
  const outs = pm.podSecondOutliers(
    recs.map((r) => r.pod_gct_l), recs.map((r) => r.pod_gct_r), recs.map((r) => r.pod_cad),
    recs.map((r) => { const v = r.enhanced_speed != null ? r.enhanced_speed : r.speed; return v == null ? null : v * 100; }));
  const seconds = { L: 0, R: 0 };
  const records = recs.map((r, i) => {
    const o = outs[i], empty = !(r.pod_gct_l > 0) || !(r.pod_gct_r > 0);
    if (!o && !empty) return r;
    const c = Object.assign({}, r);
    if (o && o.includes('L')) { c.pod_gct_l = 0; seconds.L++; }
    if (o && o.includes('R')) { c.pod_gct_r = 0; seconds.R++; }
    c['Flight Time'] = null;
    return c;
  });
  const cleaned = gs.buildSeriesDoc(item, Object.assign({}, data, { records }));
  return { raw, cleaned, seconds };
}

const same = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);

// The stored doc and the file -> the update, or { refuse: why }.
function patchFor(stored, c, now) {
  if (!stored || !stored.series) return { refuse: 'no stored series for this activity' };
  if (stored.podCleaned) return { refuse: 'already cleaned' };
  if (!c.raw || c.raw.step !== stored.step || c.raw.n !== stored.n ||
      !CLEANED.concat(['podCad']).every((f) => same(c.raw.series[f], stored.series[f]))) {
    return { refuse: 'the file does not rebuild the stored pod series' };
  }
  const series = Object.assign({}, stored.series);
  const patch = {};
  for (const f of CLEANED) { series[f] = c.cleaned.series[f]; patch['series.' + f] = c.cleaned.series[f]; }
  patch.pod = pm.summary(series);
  patch.podCleaned = { at: now, rule: RULE, seconds: c.seconds };
  return { patch };
}

async function main(activityId, file, apply) {
  const { parseFit } = require(path.join(F, 'fit-parse'));
  const data = await parseFit(require('fs').readFileSync(file));
  const c = cleanFit(activityId, data);
  const admin = require(path.join(F, 'node_modules', 'firebase-admin'));
  admin.initializeApp();
  const db = admin.firestore();
  const hits = (await db.collectionGroup('garminSeries').select('activityId').get()).docs.filter((d) => d.id === String(activityId));
  if (hits.length !== 1) throw new Error(hits.length ? 'more than one stored doc for this activity' : 'no stored doc for this activity');
  const ref = hits[0].ref, stored = (await ref.get()).data();
  const r = patchFor(stored, c, Date.now());
  if (r.refuse) throw new Error('Not cleaned: ' + r.refuse + '.');
  const was = stored.pod || pm.summary(stored.series), now = r.patch.pod;
  console.log('Seconds left out: left ' + c.seconds.L + ', right ' + c.seconds.R + '.');
  console.log('Pod GCT L / R ' + was.gctL + ' / ' + was.gctR + ' -> ' + now.gctL + ' / ' + now.gctR + ' ms; balance ' + was.sym + ' -> ' + now.sym +
    ' % left; flight ' + was.flight + ' -> ' + now.flight + ' %; 5-s bins still left out: ' + JSON.stringify(now.dropped) + '.');
  if (!apply) { console.log('Counts only: run again with --apply to write.'); return; }
  await ref.update(r.patch);
  console.log('Written.');
}

if (require.main === module) {
  const [id, file] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!id || !file) { console.error('usage: clean-pod-run.js <activityId> <file.fit> [--apply]'); process.exit(2); }
  main(id, file, process.argv.includes('--apply')).catch((e) => { console.error(e.message); process.exit(1); });
}
module.exports = { cleanFit, patchFor, RULE };
