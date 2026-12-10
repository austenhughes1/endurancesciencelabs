// Training Analysis's "Pod runs": two callables over users/{uid}/garminSeries,
// which clients can't read (firestore.rules.txt). listPodRuns returns table
// rows only; getPodRun returns one run's chart series and laps, never the
// whole stored doc. The maths is in pod-metrics.js.
//
// Who may read whose: the same rule as garminActivities in the Firestore
// rules. The athlete themself, their coach of record (users/{uid}.coachUid)
// or the admin. A callable runs with the caller's real sign-in, so the admin
// acting as an athlete passes that athlete's uid and is let through as admin.
"use strict";
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const pm = require("./pod-metrics");

const db = admin.firestore();

// The same uid as ADMIN_UID in index.js and isAdmin() in firestore.rules.txt
// (pod-runs.test.js checks both).
const ADMIN_UID = "2z9Z3K5ZwShvadUuqZmwMv0s1Od2";
const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 90;
// A list reads these fields of each series doc: no series arrays.
const LIST_FIELDS = ["activityId", "startTs", "sport", "subType", "deviceName", "distM", "durSec",
  "fromFile", "hasPod", "pod", "session"];
// A doc stored before hasPod existed is checked with only the series its summary needs.
const LEGACY_FIELDS = ["series.podGctL", "series.podGctR", "series.podCad", "series.formScore",
  "series.swingPct", "series.speed"];
const ID = /^[A-Za-z0-9_-]{1,128}$/;

function users() { return db.collection("users"); }
function seriesCol(uid) { return users().doc(uid).collection("garminSeries"); }

// The garminActivities rule: the athlete, the admin, or their coach of record.
async function mayRead(callerUid, uid) {
  if (callerUid === uid || callerUid === ADMIN_UID) return true;
  const snap = await users().doc(uid).get();
  return snap.exists && (snap.data() || {}).coachUid === callerUid;
}

function callerOf(request) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to see pod runs.");
  return uid;
}

// from / to: ms, from included, to excluded. Default: the last 90 days.
function rangeOf(data) {
  const now = Date.now();
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  const to = num(data.to) != null ? data.to : now + DAY;
  const from = num(data.from) != null ? data.from : now - DEFAULT_DAYS * DAY;
  if (from > to) throw new HttpsError("invalid-argument", "The range ends before it starts.");
  return { from, to };
}

// A doc written before hasPod: it carries the data field's session keys and
// was built from a file. Whether it has pod values needs its series.
function unflagged(d) {
  return d.hasPod === undefined && !!d.fromFile && !!d.session &&
    Object.prototype.hasOwnProperty.call(d.session, "formDrift");
}

// One athlete's pod runs that started in [from, to), as table rows.
async function rowsFor(uid, from, to) {
  const snap = await seriesCol(uid).where("startTs", ">=", from).where("startTs", "<", to)
    .select(...LIST_FIELDS).get();
  const rows = [], legacy = [];
  for (const doc of snap.docs) {
    const d = doc.data();
    if (d.sport && d.sport !== "running") continue;
    if (d.hasPod === true) rows.push(pm.row(uid, d, d.pod));
    else if (unflagged(d)) legacy.push({ ref: doc.ref, d });
  }
  if (legacy.length) {
    const snaps = await db.getAll(...legacy.map((x) => x.ref), { fieldMask: LEGACY_FIELDS });
    snaps.forEach((s, i) => {
      const series = ((s.exists && s.data()) || {}).series;
      if (pm.hasPodValues(series)) rows.push(pm.row(uid, legacy[i].d, pm.summary(series)));
    });
  }
  return rows;
}

function nameOf(d) { return (d && (d.displayName || d.email)) || "Athlete"; }

// listPodRuns({ uid?, from?, to? }) -> { rows, multi, athletes }.
// With uid: that athlete's pod runs (refused unless the caller may read them).
// Without: the caller's own, and for a coach their athletes', for the admin
// every Garmin-linked athlete's. multi says whether more than one athlete can
// appear; athletes then lists [{ uid, name }] for the filter.
const listPodRuns = onCall({ cors: true }, async (request) => {
  const caller = callerOf(request);
  const data = request.data || {};
  const { from, to } = rangeOf(data);
  let uids = [caller], multi = false, names = {};
  if (data.uid != null) {
    if (typeof data.uid !== "string" || !ID.test(data.uid)) throw new HttpsError("invalid-argument", "uid must be an athlete's id.");
    if (!(await mayRead(caller, data.uid))) throw new HttpsError("permission-denied", "You can't see this athlete's pod runs.");
    uids = [data.uid];
  } else {
    const q = caller === ADMIN_UID ? users().where("garminConnected", "==", true) : users().where("coachUid", "==", caller);
    const [them, me] = await Promise.all([
      q.select("displayName", "email").get(),
      db.getAll(users().doc(caller), { fieldMask: ["displayName", "email"] }),
    ]);
    names[caller] = nameOf(me[0] && me[0].exists ? me[0].data() : null);
    for (const doc of them.docs) {
      if (doc.id === caller) continue;
      uids.push(doc.id);
      names[doc.id] = nameOf(doc.data());
    }
    multi = caller === ADMIN_UID || uids.length > 1;
  }
  const rows = [].concat(...(await Promise.all(uids.map((u) => rowsFor(u, from, to)))));
  rows.sort((a, b) => (b.startTs || 0) - (a.startTs || 0));
  const athletes = multi ? uids.map((u) => ({ uid: u, name: names[u] }))
    .sort((a, b) => (a.uid === caller ? -1 : b.uid === caller ? 1 : a.name.localeCompare(b.name))) : [];
  return { rows, multi, athletes, from, to };
});

// getPodRun({ uid, activityId }) -> one pod run for the detail view
// (pod-metrics.js detail), with uid.
const getPodRun = onCall({ cors: true }, async (request) => {
  const caller = callerOf(request);
  const data = request.data || {};
  const uid = data.uid, id = data.activityId == null ? null : String(data.activityId);
  if (typeof uid !== "string" || !ID.test(uid) || !id || !ID.test(id)) {
    throw new HttpsError("invalid-argument", "uid and activityId are needed.");
  }
  if (!(await mayRead(caller, uid))) throw new HttpsError("permission-denied", "You can't see this athlete's pod runs.");
  const snap = await seriesCol(uid).doc(id).get();
  const d = snap.exists ? snap.data() : null;
  const isPod = d && (d.hasPod === true || (d.hasPod === undefined && pm.hasPodValues(d.series)));
  if (!isPod) throw new HttpsError("not-found", "That run has no pod data stored.");
  return Object.assign(pm.detail(d), { uid });
});

// mayRead and ADMIN_UID are for pod-fits.js; index.js exports only the callables.
module.exports = { listPodRuns, getPodRun, mayRead, ADMIN_UID };
