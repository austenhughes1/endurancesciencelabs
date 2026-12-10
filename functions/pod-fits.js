// The .fit files with pod data, kept from Training Analysis imports. The
// browser reads an import itself (a Garmin account export, a COROS .zip, a
// single .fit) and stores only run summaries; the .fit file of an activity
// recorded with foot pods is also sent here, as it is, and kept in Cloud
// Storage at podFits/{uid}/{start}.fit, where {start} is the activity's start
// in UTC as yyyymmddhhmmss.
//
// "Pod data" is the rule Pod runs uses (pod-metrics.js hasPodValues): some
// record has a pod GCT or pod cadence above 0, from the TBR Form Score data
// field's developer fields. The browser checks it to choose what to send; this
// reads the file again and keeps it only when it holds. A file already kept is
// never overwritten, so importing the same export again sends but stores nothing.
//
// Who may send a file for whom: the same rule as garminActivities in the
// Firestore rules (pod-runs.js mayRead), the people who may import the runs.
// The bucket is closed to every client (storage.rules.txt); only the admin SDK
// reads or writes it. adminDeleteUser deletes an account's files (deleteFor).
"use strict";
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const { parseFit } = require("./fit-parse");
const { mayRead } = require("./pod-runs");

// The Firebase Storage default bucket, as storageBucket in shared/site.js
// (pod-fits.test.js checks).
const BUCKET = "es-form-labs.firebasestorage.app";
const PREFIX = "podFits";
// A run of 10 hours with the data field writes about 3 MB.
const MAX_BYTES = 10 * 1024 * 1024;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;

function bucket() { return admin.storage().bucket(BUCKET); }

function pos(v) { return typeof v === "number" && isFinite(v) && v > 0; }
function msOf(t) {
  if (t instanceof Date) return t.getTime();
  if (typeof t === "number") return t;
  if (typeof t === "string" && t) return new Date(t).getTime();
  return NaN;
}

// fit-file-parser's output for a file -> { startTs } when a record carries a
// pod value, else null. The start is the first session's, else the first
// record's, else the file's creation time.
function podInfo(data) {
  const d = data || {};
  const records = d.records || [];
  if (!records.some((r) => r && (pos(r.pod_gct_l) || pos(r.pod_gct_r) || pos(r.pod_cad)))) return null;
  const s = (d.sessions || [])[0];
  const first = records.find((r) => r && isFinite(msOf(r.timestamp)));
  const startTs = [s && s.start_time, first && first.timestamp, d.file_id && d.file_id.time_created]
    .map(msOf).find((ms) => isFinite(ms));
  return { startTs: startTs == null ? null : startTs };
}

// podFits/{uid}/{UTC start as yyyymmddhhmmss}.fit
function objectName(uid, startTs) {
  return `${PREFIX}/${uid}/${new Date(startTs).toISOString().replace(/\D/g, "").slice(0, 14)}.fit`;
}

// The base64 the browser sent -> the file's bytes, or an invalid-argument error.
function decode(b64) {
  if (typeof b64 !== "string" || !b64) throw new HttpsError("invalid-argument", "No file was sent.");
  if (b64.length > Math.ceil(MAX_BYTES / 3) * 4) throw new HttpsError("invalid-argument", "The file is too large to keep.");
  if (!B64.test(b64)) throw new HttpsError("invalid-argument", "The file was not sent as base64.");
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 14 || buf.toString("latin1", 8, 12) !== ".FIT") throw new HttpsError("invalid-argument", "That is not a .fit file.");
  return buf;
}

// { uid?: whose import (default: the caller), fit: the file as base64 } ->
// { kept: false } for a file without pod values, else { kept: true, already, startTs }.
const keepPodFit = onCall({ cors: true, memory: "512MiB", timeoutSeconds: 60 }, async (request) => {
  const caller = request.auth && request.auth.uid;
  if (!caller) throw new HttpsError("unauthenticated", "Sign in to import runs.");
  const data = request.data || {};
  const uid = data.uid == null ? caller : data.uid;
  if (typeof uid !== "string" || !ID.test(uid)) throw new HttpsError("invalid-argument", "A user id is required.");
  if (!(await mayRead(caller, uid))) throw new HttpsError("permission-denied", "You can't import runs for this athlete.");
  const buf = decode(data.fit);
  const info = podInfo(await parseFit(buf));
  if (!info) return { kept: false };
  if (info.startTs == null) throw new HttpsError("invalid-argument", "The file has no start time.");
  const name = objectName(uid, info.startTs);
  try {
    await bucket().file(name).save(buf, {
      resumable: false,
      contentType: "application/octet-stream",
      metadata: { metadata: { uid, startTs: String(info.startTs), keptBy: caller, source: "import" } },
      preconditionOpts: { ifGenerationMatch: 0 },   // never overwrite a kept file
    });
  } catch (e) {
    const code = Number(e && e.code);
    if (code === 412) return { kept: true, already: true, startTs: info.startTs };
    if (code === 404) {
      console.error(`keepPodFit: bucket ${BUCKET} not found; set up Firebase Storage`);
      throw new HttpsError("failed-precondition", "Pod .fit files can't be kept yet.");
    }
    console.error(`keepPodFit: storage error ${code || "unknown"} for uid ${uid}`);
    throw new HttpsError("internal", "The file couldn't be kept. Import it again to retry.");
  }
  console.log(`keepPodFit: kept ${name} (${buf.length} bytes)`);
  return { kept: true, already: false, startTs: info.startTs };
});

// Deletes every pod .fit file kept for uid; resolves to how many. No bucket
// (Storage not set up yet) is 0 files. Any other failure throws.
async function deleteFor(uid) {
  if (typeof uid !== "string" || !ID.test(uid)) throw new Error("deleteFor: a user id is required");
  let files;
  try {
    [files] = await bucket().getFiles({ prefix: `${PREFIX}/${uid}/` });
  } catch (e) {
    if (Number(e && e.code) === 404) return 0;
    throw e;
  }
  await Promise.all(files.map((f) => f.delete({ ignoreNotFound: true })));
  return files.length;
}

module.exports = { keepPodFit, deleteFor, podInfo, objectName, decode, BUCKET, PREFIX, MAX_BYTES };
