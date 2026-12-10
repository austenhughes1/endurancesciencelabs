// Garmin Connect link for Running Dynamics: OAuth (PKCE), push intake, the
// inbox worker, disconnect, token upkeep and purge. Garmin runs land in
// users/{uid}/garminActivities with source "garmin"; every run also lands in
// users/{uid}/garminSeries, and for the accounts in GARMIN_SERIES_UIDS so does
// every other activity (garmin-series.js). A file with pod data also lands
// the data field's values for every record in users/{uid}/garminPodData.
"use strict";
const { onRequest, onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const admin = require("firebase-admin");
const crypto = require("crypto");
const lib = require("./garmin-lib");
const series = require("./garmin-series");
// Files are parsed in memory. Nothing parsed is stored as it is: the run doc
// takes session values, and the series doc 5-second
// bins of the record values, never GPS positions.
const { parseFit } = require("./fit-parse");

const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

const SITE_URL = "https://endurancesciencelabs.com/coaching/";
const GARMIN_REDIRECT_URI = "https://us-central1-es-form-labs.cloudfunctions.net/garminCallback";
const GARMIN_AUTH_URL = "https://connect.garmin.com/oauth2Confirm";
const GARMIN_TOKEN_URL = "https://diauth.garmin.com/di-oauth2-service/oauth/token";
const GARMIN_USER_URL = "https://apis.garmin.com/partner-gateway/rest/user";
const AUTH_TTL_MS = 15 * 60 * 1000;
const TOKEN_MARGIN_MS = 10 * 60 * 1000;
const REFRESH_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
// Each call to Garmin's token and user endpoints gives up after this long, so
// a request Garmin never answers can't hold up a disconnect or the daily job.
const GARMIN_API_TIMEOUT_MS = 15 * 1000;

function creds() {
  const clientId = process.env.GARMIN_CLIENT_ID, clientSecret = process.env.GARMIN_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function privRef(uid) { return db.collection("users").doc(uid).collection("private").doc("garmin"); }

// Token endpoint call; stores nothing. Throws on failure.
async function garminToken(params) {
  const c = creds();
  if (!c) throw new Error("garmin credentials not configured");
  const body = new URLSearchParams(Object.assign({ client_id: c.clientId, client_secret: c.clientSecret }, params));
  const r = await fetch(GARMIN_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(GARMIN_API_TIMEOUT_MS),
  });
  if (!r.ok) {
    const e = new Error(`garmin token HTTP ${r.status}`);
    // The OAuth error code (e.g. invalid_grant) only, never the rest of the body.
    e.oauthError = "";
    try { e.oauthError = String(((await r.json()) || {}).error || ""); } catch (x) { /* not JSON */ }
    throw e;
  }
  return r.json();
}

function tokenFields(tok) {
  const now = Date.now();
  return {
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    expiresAt: now + Number(tok.expires_in || 0) * 1000,
    refreshExpiresAt: now + Number(tok.refresh_token_expires_in || 0) * 1000,
    updatedAt: FieldValue.serverTimestamp(),
  };
}

async function userApi(method, pathName, accessToken) {
  return fetch(`${GARMIN_USER_URL}/${pathName}`, {
    method, headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(GARMIN_API_TIMEOUT_MS),
  });
}

// A usable access token from an ending link's token fields, refreshing when it
// is near expiry. The new tokens are not stored: the link is ending. null when
// the refresh token has lapsed or the refresh fails.
async function accessTokenFrom(uid, p) {
  if (p.accessToken && p.expiresAt - TOKEN_MARGIN_MS > Date.now()) return p.accessToken;
  if (!p.refreshToken || !(p.refreshExpiresAt > Date.now())) return null;
  try {
    const tok = await garminToken({ grant_type: "refresh_token", refresh_token: p.refreshToken });
    return tok.access_token;
  } catch (e) {
    console.warn(`garmin refresh failed for uid ${uid}: ${e.message}`);
    return null;
  }
}

// Tells Garmin that a link has ended on our side. Logs the uid and the HTTP
// status or error only. Returns whether Garmin accepted it.
async function sendDeregistration(uid, accessToken) {
  try {
    const r = await userApi("DELETE", "registration", accessToken);
    if (!r.ok) console.warn(`garmin deregister HTTP ${r.status} for uid ${uid}`);
    return r.ok;
  } catch (e) {
    console.warn(`garmin deregister error for uid ${uid}: ${e.message}`);
    return false;
  }
}

function authLive(a) { return !!(a && a.expireAt && a.expireAt.toMillis() > Date.now()); }

const sameSecret = lib.sameSecret;

// Connect attempts nobody finished (tab closed, Connect clicked twice) are
// swept on each new attempt. expireAt is a Timestamp so a TTL policy on
// garminAuth can do the same job.
async function sweepExpiredAuth() {
  try {
    const old = await db.collection("garminAuth").where("expireAt", "<", admin.firestore.Timestamp.now()).limit(200).get();
    if (old.empty) return;
    const batch = db.batch();
    old.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (e) {
    console.warn("garminAuth sweep failed:", e.message);
  }
}

exports.createGarminAuthUrl = onCall({ cors: true }, async (request) => {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to connect Garmin Connect.");
  const c = creds();
  if (!c) {
    console.error("createGarminAuthUrl: Garmin credentials not configured");
    throw new HttpsError("unavailable", "Garmin Connect is unavailable right now. Try again later.");
  }
  await sweepExpiredAuth();
  const { verifier, challenge } = lib.pkcePair();
  const state = crypto.randomBytes(24).toString("base64url");
  await db.collection("garminAuth").doc(state).set({
    uid, verifier, expireAt: admin.firestore.Timestamp.fromMillis(Date.now() + AUTH_TTL_MS),
  });
  const q = new URLSearchParams({
    response_type: "code", client_id: c.clientId, code_challenge: challenge,
    code_challenge_method: "S256", redirect_uri: GARMIN_REDIRECT_URI, state,
  });
  return { url: `${GARMIN_AUTH_URL}?${q.toString()}` };
});

// Garmin sends the browser here once the athlete has answered. The code is
// parked on the state doc, unused, and the browser goes back to the coaching
// page with a one-time key; that page finishes the link with finishGarminLink
// as the signed-in account. Every outcome redirects to /coaching/?garmin=...:
//   finish&state=..&key=.. · denied · error&reason=params|state|exchange
exports.garminCallback = onRequest({ cors: false }, async (req, res) => {
  const back = (qs) => res.redirect(`${SITE_URL}?garmin=${qs}`);
  const state = req.query.state ? String(req.query.state) : "";
  if (!state) return back("error&reason=params");
  try {
    const authRef = db.collection("garminAuth").doc(state);
    const authSnap = await authRef.get();
    if (!authSnap.exists || authSnap.get("code")) return back("error&reason=state");
    if (!authLive(authSnap.data())) { await authRef.delete(); return back("error&reason=state"); }
    if (!req.query.code) { await authRef.delete(); return back("denied"); }
    const key = crypto.randomBytes(24).toString("base64url");
    await authRef.update({ code: String(req.query.code), key });
    return back(`finish&state=${encodeURIComponent(state)}&key=${key}`);
  } catch (e) {
    console.error("garminCallback error:", e.message);
    return back("error&reason=exchange");
  }
});

// Second half of the link, called by the coaching page the callback returns
// to. Only the signed-in account that started the link can finish it, and only
// with the key handed to the browser that approved it, so approving a Connect
// link someone else started never sends your Garmin data to their account.
// Returns { result: "connected" | "scope" | "error", reason? }, reason being
// params|state|account|user|config|exchange|inuse|busy (busy: another tab
// linked this account to a different Garmin account first, or ended the link
// this one was renewing).
exports.finishGarminLink = onCall({ cors: true, timeoutSeconds: 120 }, async (request) => {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to finish linking Garmin Connect.");
  const data = request.data || {};
  const state = typeof data.state === "string" ? data.state : "";
  const key = typeof data.key === "string" ? data.key : "";
  if (!state || !key) return { result: "error", reason: "params" };
  try {
    const authRef = db.collection("garminAuth").doc(state);
    const authSnap = await authRef.get();
    if (!authSnap.exists) return { result: "error", reason: "state" };
    // One try per approval, whoever makes it.
    await authRef.delete();
    const a = authSnap.data();
    if (!a.code || !sameSecret(a.key, key) || !authLive(a)) return { result: "error", reason: "state" };
    if (a.uid !== uid) {
      console.warn(`finishGarminLink: link was started by another account; refused for uid ${uid}`);
      return { result: "error", reason: "account" };
    }
    return await linkGarmin(uid, a.code, a.verifier);
  } catch (e) {
    console.error("finishGarminLink error:", e.message);
    return { result: "error", reason: "exchange" };
  }
});

// True when uid's stored link is to this Garmin account.
async function holdsGarminLink(uid, garminUserId) {
  const p = await privRef(uid).get();
  return p.exists && String(p.get("garminUserId") || "") === String(garminUserId);
}

// A link that fails after Garmin approved it (the code is exchanged) has stored
// nothing (linkApproved stores a link whole, in one transaction), so it is
// undone with Garmin, unless the approval may belong to a link that stays: one
// this account holds to the same Garmin account (a re-link, or one another tab
// made meanwhile), or another account's live link to it. Without the Garmin
// user id, any link this account holds may be that one. Nothing is sent when
// the checks themselves fail.
async function undoUnstoredLink(uid, garminUserId, accessToken) {
  try {
    const prev = await privRef(uid).get();
    if (garminUserId ? String(prev.get("garminUserId") || "") === garminUserId : prev.exists) return;
    if (garminUserId) {
      const other = await uidForGarminUser(garminUserId);
      if (other && other !== uid && await holdsGarminLink(other, garminUserId)) return;
    }
  } catch (e) {
    console.warn(`finishGarminLink: uid ${uid} link failed and could not be checked; Garmin not told: ${e.message}`);
    return;
  }
  console.warn(`finishGarminLink: uid ${uid} link failed before it was stored; undone with Garmin`);
  await sendDeregistration(uid, accessToken);
}

// Exchanges the code and links the Garmin account to uid.
async function linkGarmin(uid, code, verifier) {
  if (!creds()) return { result: "error", reason: "config" };
  const userRef = db.collection("users").doc(uid);
  const userDoc = await userRef.get();
  if (!userDoc.exists) return { result: "error", reason: "user" };

  const tok = await garminToken({
    grant_type: "authorization_code", code: String(code),
    code_verifier: verifier, redirect_uri: GARMIN_REDIRECT_URI,
  });
  const ids = { garminUserId: "" };
  try {
    return await linkApproved(uid, userRef, tok, ids);
  } catch (e) {
    await undoUnstoredLink(uid, ids.garminUserId, tok.access_token);
    throw e;
  }
}

// The rest of the link, once Garmin has approved it and issued tok. Sets
// ids.garminUserId as soon as it is known.
async function linkApproved(uid, userRef, tok, ids) {
  const err = (reason) => ({ result: "error", reason });
  const idRes = await userApi("GET", "id", tok.access_token);
  if (!idRes.ok) throw new Error(`garmin user id HTTP ${idRes.status}`);
  const garminUserId = String((await idRes.json()).userId || "");
  if (!garminUserId) throw new Error("garmin user id missing");
  ids.garminUserId = garminUserId;

  // One Garmin account links to one ESL account. Refuse without deregistering:
  // the registration is shared with the other account's live link. A mapping
  // whose account no longer holds the link (e.g. a deleted account) is stale
  // and is taken over below.
  const linkSnap = await db.collection("garminUsers").doc(garminUserId).get();
  const mappedUid = linkSnap.exists ? linkSnap.get("uid") : null;
  if (mappedUid && mappedUid !== uid && await holdsGarminLink(mappedUid, garminUserId)) {
    console.warn(`finishGarminLink: Garmin user already linked elsewhere; refused for uid ${uid}`);
    return err("inuse");
  }

  const prev = await privRef(uid).get();
  const prevGarminUserId = prev.exists ? String(prev.get("garminUserId") || "") : "";
  const relink = prevGarminUserId === garminUserId;

  const permRes = await userApi("GET", "permissions", tok.access_token);
  if (!permRes.ok) {
    // Garmin didn't say what was granted, so this is an error, not "scope". A
    // new link is undone, unless another tab has linked this Garmin account
    // since: the registration is that link's too, so Garmin is not told. A
    // link this account already held carries on with the fresh tokens, unless
    // another tab has switched or ended it since this one checked: then that
    // tab's outcome stays and this link is undone.
    if (!relink) {
      if (await holdsGarminLink(uid, garminUserId)) {
        console.warn(`finishGarminLink: uid ${uid} linked this Garmin account in another tab meanwhile; that link kept`);
      } else {
        await userApi("DELETE", "registration", tok.access_token).catch(() => {});
      }
      return err("exchange");
    }
    const kept = await db.runTransaction(async (t) => {
      const cur = await t.get(privRef(uid));
      if (!cur.exists || String(cur.get("garminUserId") || "") !== garminUserId) return false;
      t.set(privRef(uid), tokenFields(tok), { merge: true });
      return true;
    });
    if (kept) return err("exchange");
    console.warn(`finishGarminLink: uid ${uid} switched or ended its Garmin link meanwhile; this link undone`);
    await sendDeregistration(uid, tok.access_token);
    return err("busy");
  }
  if (!lib.hasActivityExport(await permRes.json())) {
    // Activity sharing is the whole point; without it, undo the link. If this
    // account already held it, that link has ended too, so purge it now. A link
    // to another account made meanwhile stays.
    await userApi("DELETE", "registration", tok.access_token).catch(() => {});
    if (relink) {
      const n = await purgeGarminData(uid, garminUserId);
      if (n != null) console.log(`finishGarminLink: uid ${uid} re-linked without activity sharing; purged ${n} runs`);
    }
    return { result: "scope" };
  }

  // Switching Garmin accounts: drop the old link and its runs first. A mapping
  // to another account, left by a switch whose purge failed part-way after the
  // old tokens were gone, is an old link too.
  const switching = !relink && (prevGarminUserId !== "" ||
    (await garminUsersMappedTo(uid)).some((id) => id !== garminUserId));
  if (switching) {
    const n = await purgeGarminData(uid);
    console.log(`finishGarminLink: uid ${uid} switched Garmin accounts; purged ${n} runs`);
  }

  // The tokens, the mapping and the link flags are stored in one transaction,
  // so a link is stored whole or not at all: one that fails here has nothing
  // stored and is undone with Garmin by linkGarmin. A purge still running for
  // the old account reads the token doc before it touches the flags.
  // sharingChangedAt: what was granted was checked just now, so sharing
  // changes made earlier are older. If another tab has linked a different
  // Garmin account since this one checked, that link stays and this one is
  // undone with Garmin.
  const stored = await db.runTransaction(async (t) => {
    const cur = await t.get(privRef(uid));
    const held = cur.exists ? String(cur.get("garminUserId") || "") : "";
    if (held && held !== garminUserId) return false;
    t.set(privRef(uid), Object.assign(tokenFields(tok), { garminUserId, sharingChangedAt: Date.now() }));
    t.set(db.collection("garminUsers").doc(garminUserId), { uid, linkedAt: FieldValue.serverTimestamp() });
    t.update(userRef, {
      garminConnected: true, garminSharing: true,
      garminConnectedAt: FieldValue.serverTimestamp(),
      garminDisconnectedAt: FieldValue.delete(),
    });
    return true;
  });
  if (!stored) {
    console.warn(`finishGarminLink: uid ${uid} linked another Garmin account meanwhile; this link undone`);
    await sendDeregistration(uid, tok.access_token);
    return err("busy");
  }
  return { result: "connected" };
}

// Ends the athlete's link on our side and tells Garmin. The token doc is taken
// out first, in one transaction, so a daily renewal finishing meanwhile finds
// the link gone and tells Garmin itself with the tokens it was given (see
// refreshGarminTokens), and a token doc written while Garmin is being told
// belongs to a new link. Best effort: a lapsed token still lets us purge locally.
async function deregisterGarmin(uid) {
  const p = await db.runTransaction(async (t) => {
    const snap = await t.get(privRef(uid));
    if (!snap.exists) return null;
    t.delete(privRef(uid));
    return snap.data();
  });
  if (!p) return false;
  const token = await accessTokenFrom(uid, p);
  if (!token) return false;
  return sendDeregistration(uid, token);
}

// Frees garminUsers/{garminUserId} when it still points at uid, unless uid's
// token doc holds that Garmin account: a link to it made meanwhile keeps its
// mapping. Both are read in one transaction, so a link finishing at the same
// moment is either seen here or writes its mapping afterwards.
async function dropGarminUserMapping(uid, garminUserId) {
  if (!garminUserId) return;
  const ref = db.collection("garminUsers").doc(String(garminUserId));
  await db.runTransaction(async (t) => {
    const link = await t.get(ref);
    const priv = await t.get(privRef(uid));
    if (!link.exists || link.get("uid") !== uid) return;
    if (priv.exists && String(priv.get("garminUserId") || "") === String(garminUserId)) return;
    t.delete(ref);
  });
}

// The user-doc lists that keep a run's id, start and distance (Lever marks,
// exclusions), with the entries made on Garmin runs taken out. Only the lists
// that change are returned.
function withoutGarminRunNotes(user) {
  const out = {};
  for (const k of ["runLeverMarks", "runExcluded"]) {
    const list = user[k];
    if (!Array.isArray(list)) continue;
    const kept = list.filter((m) => !(m && String(m.id).startsWith("garmin_")));
    if (kept.length !== list.length) out[k] = kept;
  }
  return out;
}

// Queued runs and files for a Garmin account that the worker never finished.
// Deregistrations and permission changes carry no activity data.
async function dropQueuedGarminData(garminUserId) {
  const queued = await db.collection("garminInbox").where("item.userId", "==", String(garminUserId)).get();
  const data = queued.docs.filter((d) => d.get("kind") === "activities" || d.get("kind") === "activityFiles");
  for (let i = 0; i < data.length; i += 450) {
    const batch = db.batch();
    data.slice(i, i + 450).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

async function deleteDocs(snap) {
  let n = 0;
  for (let i = 0; i < snap.docs.length; i += 450) {
    const batch = db.batch();
    snap.docs.slice(i, i + 450).forEach((d) => { batch.delete(d.ref); n++; });
    await batch.commit();
  }
  return n;
}

// Every Garmin account whose mapping still points at uid.
async function garminUsersMappedTo(uid) {
  const snap = await db.collection("garminUsers").where("uid", "==", uid).get();
  return snap.docs.map((d) => d.id);
}

// Deletes everything Garmin sent for one athlete: tokens, every source:"garmin"
// run, every series and pod data doc, the Lever marks and exclusions made on those runs, the link flags,
// queued items and the user mapping. Their own uploads stay. The tokens go
// first: the worker writes a run only while they still name this Garmin
// account, checked inside its transaction, so no run lands after the sweep
// below. The mappings go last, so a deregistration that fails part-way still
// finds the account when it is retried.
// With garminUserId (a deregistration from Garmin, or a link we have just
// undone with Garmin), only a link to that account ends: if uid holds a link to
// another account by the time the tokens are checked, that link stays, only
// the old mapping is freed, and null is returned. Without it, uid's link ends
// here and deregisterGarmin tells Garmin; every mapping still pointing at uid
// is freed, which also finds one that an earlier purge, failing after the
// tokens were gone, left behind. Either way, a link made after the tokens were
// taken keeps its tokens, flags, mapping and queued items.
// With opts.ifEnded as well (the daily job finishing a purge that failed
// part-way), nothing that is still linked ends: the purge goes on only while
// uid holds no tokens and the mapping to that account still points at uid,
// both read in one transaction, so a link made since the job looked stays.
async function purgeGarminData(uid, garminUserId, opts) {
  const only = garminUserId != null ? String(garminUserId) : null;
  if (!only) {
    await deregisterGarmin(uid);
  } else {
    const ifEnded = !!(opts && opts.ifEnded);
    const mapping = db.collection("garminUsers").doc(only);
    const ended = await db.runTransaction(async (t) => {
      const priv = await t.get(privRef(uid));
      const held = String((priv.exists && priv.get("garminUserId")) || "");
      if (held && held !== only) return false;
      if (ifEnded && (held || (await t.get(mapping)).get("uid") !== uid)) return false;
      t.delete(privRef(uid));
      return true;
    });
    if (!ended) {
      await dropGarminUserMapping(uid, only);
      return null;
    }
  }
  const deleted = await deleteDocs(await runsCol(uid).where("source", "==", "garmin").get());
  // References only: a series or pod data doc can be hundreds of KB.
  await deleteDocs(await seriesCol(uid).select().get());
  await deleteDocs(await podDataCol(uid).select().get());
  // A link made while this ran (an account switch) has set its own flags.
  const userRef = db.collection("users").doc(uid);
  await db.runTransaction(async (t) => {
    const priv = await t.get(privRef(uid));
    const user = await t.get(userRef);
    if (!user.exists) return;
    const patch = withoutGarminRunNotes(user.data());
    if (!priv.exists) {
      Object.assign(patch, {
        garminConnected: false,
        garminSharing: FieldValue.delete(),
        garminConnectedAt: FieldValue.delete(),
        garminDisconnectedAt: FieldValue.serverTimestamp(),
      });
    }
    if (Object.keys(patch).length) t.update(userRef, patch);
  });
  // A link made while this ran keeps its queued items; dropGarminUserMapping
  // checks the token doc again for the mapping itself.
  const cur = await privRef(uid).get();
  const held = cur.exists ? String(cur.get("garminUserId") || "") : "";
  for (const gid of only ? [only] : await garminUsersMappedTo(uid)) {
    if (gid === held) continue;
    await dropQueuedGarminData(gid);
    await dropGarminUserMapping(uid, gid);
  }
  return deleted;
}

// Account deletion (adminDeleteUser in index.js) calls this before it deletes
// users/{uid}: telling Garmin needs the stored token, and the user mapping
// lives outside users/{uid}, so it is dropped here to stop runs arriving for
// the deleted account and to let the Garmin account link to a new one. Every
// mapping still pointing at uid is freed, which also finds one that an earlier
// switch or disconnect, failing after the tokens were gone, left behind.
// Returns a warning for the admin, or null. Not a Cloud Function: deploy skips
// exports without a trigger.
exports.endGarminLinkForDeletion = async function endGarminLinkForDeletion(uid) {
  const linked = (await privRef(uid).get()).exists;
  const told = linked ? await deregisterGarmin(uid) : true;
  for (const gid of await garminUsersMappedTo(uid)) {
    await dropQueuedGarminData(gid);
    await dropGarminUserMapping(uid, gid);
  }
  return told ? null : "Garmin could not be told the link ended (no usable token, or Garmin refused); it was dropped on our side.";
};

// The fields the worker reads from each kind of item. Nothing else is stored.
const INBOX_FIELDS = {
  activities: [
    "userId", "summaryId", "activityId", "activityName", "activityType", "startTimeInSeconds",
    "durationInSeconds", "distanceInMeters", "averageSpeedInMetersPerSecond",
    "averageHeartRateInBeatsPerMinute", "maxHeartRateInBeatsPerMinute",
    "averageRunCadenceInStepsPerMinute", "steps", "totalElevationGainInMeters",
    "totalElevationLossInMeters", "deviceName",
  ],
  activityFiles: [
    "userId", "summaryId", "activityId", "activityName", "activityType", "startTimeInSeconds",
    "deviceName", "fileType", "callbackURL",
  ],
  deregistrations: ["userId"],
  userPermissionsChange: ["userId", "permissions", "changeTimeInSeconds"],
};
const HANDLED = new Set(Object.keys(INBOX_FIELDS));
// Queued items carry expireAt, a Timestamp, so a TTL policy on garminInbox can
// remove any the worker never finished.
const INBOX_TTL_MS = 24 * 60 * 60 * 1000;

function inboxItem(kind, item) {
  const out = {};
  for (const k of INBOX_FIELDS[kind]) if (item[k] !== undefined) out[k] = item[k];
  out.userId = String(item.userId);
  return out;
}

// Garmin's push target. Only filters and queues; the worker below does
// everything else, so the reply is immediate. Non-run activities are dropped
// here, except for the accounts in GARMIN_SERIES_UIDS (see garmin-series.js).
// The push URL ends in the key (.../garminPush/<key>): Garmin's endpoint form
// drops query strings. The last path segment is used, so it works whether or
// not the function name is still on the path.

// The Garmin user ids linked to the accounts in GARMIN_SERIES_UIDS: one
// garminUsers query per listed uid.
async function seriesGarminUserIds() {
  const uids = series.seriesUids();
  const snaps = await Promise.all(uids.map((u) => db.collection("garminUsers").where("uid", "==", u).get()));
  return new Set([].concat(...snaps.map((q) => q.docs.map((d) => d.id))));
}

exports.garminPush = onRequest({ cors: false }, async (req, res) => {
  const key = process.env.GARMIN_PUSH_KEY;
  if (req.method !== "POST" || !key || !sameSecret(lib.lastPathSegment(req.path), key)) { res.status(404).send("Not found"); return; }
  try {
    const body = req.body || {};
    const items = [];
    // Read once per push, and only when the push carries a non-run activity.
    let seriesIds = null;
    for (const kind of Object.keys(body)) {
      if (!HANDLED.has(kind) || !Array.isArray(body[kind])) continue;
      for (const item of body[kind]) {
        if (!item || !item.userId) continue;
        if ((kind === "activities" || kind === "activityFiles") && !lib.runTypeFor(item.activityType)) {
          if (!seriesIds) seriesIds = await seriesGarminUserIds();
          if (!seriesIds.has(String(item.userId))) continue;
        }
        items.push({ kind, item: inboxItem(kind, item) });
      }
    }
    for (let i = 0; i < items.length; i += 450) {
      const batch = db.batch();
      for (const it of items.slice(i, i + 450)) {
        batch.set(db.collection("garminInbox").doc(), Object.assign(it, {
          receivedAt: FieldValue.serverTimestamp(),
          expireAt: admin.firestore.Timestamp.fromMillis(Date.now() + INBOX_TTL_MS),
        }));
      }
      await batch.commit();
    }
  } catch (e) {
    // Not stored: an error status lets Garmin send it again. Items stored by
    // an earlier batch come again too; the worker handles each one once more.
    console.error("garminPush error:", e.message);
    res.status(503).send("Try again");
    return;
  }
  res.status(200).send("OK");
});

async function uidForGarminUser(garminUserId) {
  const snap = await db.collection("garminUsers").doc(String(garminUserId)).get();
  return snap.exists ? snap.get("uid") : null;
}

function runsCol(uid) { return db.collection("users").doc(uid).collection("garminActivities"); }
function seriesCol(uid) { return db.collection("users").doc(uid).collection("garminSeries"); }
function podDataCol(uid) { return db.collection("users").doc(uid).collection("garminPodData"); }

// Inside transaction t: whether uid still holds the link to this Garmin
// account. A purge ends the link before it collects what Garmin sent, so a
// write that checks this either is found by the purge or does not happen.
async function holdsLinkIn(t, uid, garminUserId) {
  const mapped = await t.get(db.collection("garminUsers").doc(String(garminUserId)));
  const priv = await t.get(privRef(uid));
  return mapped.get("uid") === uid && String(priv.get("garminUserId") || "") === String(garminUserId);
}

// What a summary or a file adds to a run already stored: defined values only,
// and never an empty title over a stored one, so neither erases the other's
// fields. The file's values are the exact ones, so once it has landed
// (fromFile) a summary only fills fields still empty.
function runUpdate(have, doc, fromFile) {
  const add = lib.definedOnly(doc);
  if (!add.title && have.title) { delete add.title; delete add.leverTitle; }
  if (fromFile) return Object.assign(add, { fromFile: true });
  if (!have.fromFile) return add;
  const fill = {};
  for (const k of Object.keys(add)) if (have[k] == null || have[k] === "") fill[k] = add[k];
  if ("title" in fill) fill.leverTitle = add.leverTitle;
  return fill;
}

// Write one Garmin run, but only while uid still holds the link to this Garmin
// account. The link is read inside the transaction, so a purge (which ends the
// link before it collects runs) either finds this run or stops it. An
// overlapping Strava run is replaced. A new run is skipped if the athlete's own
// watch upload, or a run their COROS link sent, already covers it; an existing one is updated by runUpdate. One
// transaction, so a summary and a file for the same run handled at the same
// moment can't both write it as new.
async function upsertGarminRun(uid, garminUserId, doc, fromFile) {
  const ref = runsCol(uid).doc(doc.id);
  const day = 24 * 60 * 60 * 1000;
  const near = runsCol(uid).where("ts", ">=", doc.ts - day).where("ts", "<=", doc.ts + day);
  await db.runTransaction(async (t) => {
    if (!(await holdsLinkIn(t, uid, garminUserId))) return;
    const snap = await t.get(ref);
    const found = await t.get(near);
    const strava = [];
    let ownUpload = false;
    for (const d of found.docs) {
      const x = d.data();
      if (!lib.sameRunSpan(doc.ts, doc.durSec, Number(x.ts), x.durSec)) continue;
      if (x.source === "strava") strava.push(d.ref);
      else if (x.source !== "garmin") ownUpload = true;
    }
    if (!snap.exists && ownUpload) return;
    strava.forEach((r) => t.delete(r));
    if (snap.exists) t.set(ref, runUpdate(snap.data(), doc, fromFile), { merge: true });
    else t.set(ref, Object.assign({}, doc, fromFile ? { fromFile: true } : {}, { syncedAt: FieldValue.serverTimestamp() }));
  });
}

// Write one series doc (garmin-series.js), under the same link check as a
// run. A summary never overwrites what a file has stored (mergeSeries).
async function upsertGarminSeries(uid, garminUserId, add, fromFile) {
  const ref = seriesCol(uid).doc(add.activityId);
  await db.runTransaction(async (t) => {
    if (!(await holdsLinkIn(t, uid, garminUserId))) return;
    const snap = await t.get(ref);
    const merged = series.mergeSeries(snap.exists ? snap.data() : null, add, fromFile);
    if (!snap.exists) merged.createdAt = FieldValue.serverTimestamp();
    t.set(ref, merged, { merge: true });
  });
}

// Write a file's pod data (garmin-series.js buildPodData), each part in its
// own transaction under the same link check as a run, so a purge either finds
// a part or stops it. The later parts go first and the first part last: it
// holds the count, so a reader that finds it finds every part. A re-sent file
// replaces what was stored; parts past its count, left by an earlier and
// longer file, are deleted with the first part.
async function upsertGarminPodData(uid, garminUserId, pod) {
  const ref = (k) => podDataCol(uid).doc(series.podDataId(pod.activityId, k));
  for (let k = pod.parts.length - 1; k >= 1; k--) {
    const held = await db.runTransaction(async (t) => {
      if (!(await holdsLinkIn(t, uid, garminUserId))) return false;
      t.set(ref(k), pod.parts[k]);
      return true;
    });
    if (!held) return;
  }
  await db.runTransaction(async (t) => {
    if (!(await holdsLinkIn(t, uid, garminUserId))) return;
    const snap = await t.get(ref(0));
    const had = snap.exists ? Number(snap.get("parts")) || 1 : 0;
    for (let k = pod.parts.length; k < had; k++) t.delete(ref(k));
    t.set(ref(0), Object.assign({}, pod.parts[0], {
      createdAt: (snap.exists && snap.get("createdAt")) || FieldValue.serverTimestamp(),
    }));
  });
}

const DOWNLOAD_TIMEOUT_MS = 60 * 1000;

// A failure worth another try: onGarminInbox hands it back to the trigger.
function retryLater(message) {
  const e = new Error(message);
  e.retry = true;
  return e;
}

// An access token for uid's link to garminUserId that is good for the next
// few minutes, for the file download. The stored one is used while it is;
// otherwise it is renewed, and the new tokens are stored only while the link
// still holds the same Garmin account and the same refresh token (the guard
// refreshGarminTokens uses). If another renewal got there first, its stored
// token is used. null when the link has ended or Garmin refuses the renewal;
// a renewal that fails otherwise is retried later.
async function linkAccessToken(uid, garminUserId) {
  const read = async () => {
    const snap = await privRef(uid).get();
    return snap.exists && String(snap.get("garminUserId") || "") === String(garminUserId) ? snap.data() : null;
  };
  const fresh = (p) => !!(p && p.accessToken && p.expiresAt - TOKEN_MARGIN_MS > Date.now());
  const p = await read();
  if (!p) return null;
  if (fresh(p)) return p.accessToken;
  if (!p.refreshToken || !(p.refreshExpiresAt > Date.now())) {
    console.warn(`garmin file: no usable token for uid ${uid}`);
    return null;
  }
  let tok;
  try {
    tok = await garminToken({ grant_type: "refresh_token", refresh_token: p.refreshToken });
  } catch (e) {
    // Two files at once can both renew; the one that loses may find the
    // winner's token already stored.
    const now = await read();
    if (fresh(now)) return now.accessToken;
    console.warn(`garmin file: token renewal failed for uid ${uid}: ${e.message}`);
    if (e.oauthError === "invalid_grant") return null;
    throw retryLater("garmin token renewal failed");
  }
  const outcome = await db.runTransaction(async (t) => {
    const cur = await t.get(privRef(uid));
    if (!cur.exists || String(cur.get("garminUserId") || "") !== String(garminUserId)) return { ended: true };
    if (cur.get("refreshToken") !== p.refreshToken) return { token: fresh(cur.data()) ? cur.get("accessToken") : null };
    t.set(privRef(uid), tokenFields(tok), { merge: true });
    return { token: tok.access_token };
  });
  // As in refreshGarminTokens: the link ended during the renewal, and its
  // disconnect may not have been able to tell Garmin, so the new token does.
  if (outcome.ended) { await sendDeregistration(uid, tok.access_token); return null; }
  return outcome.token;
}

// The start of an error reply, for the log: URLs, query tokens and long
// opaque strings are masked, since Garmin may echo the request.
async function errorSnippet(r) {
  let text = "";
  try { text = typeof r.text === "function" ? String(await r.text()) : ""; } catch (e) { return ""; }
  return text
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/(token|access_token|signature)=[^&\s"']+/gi, "$1=<masked>")
    .replace(/[A-Za-z0-9_\-.]{24,}/g, "<masked>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

// One activity file's bytes, or null when it can't be had. The request
// carries the link's access token (the OAuth 2.0 API refuses the bare URL).
// A busy (429), failing (5xx) or unreachable file server is retried later.
// Logs carry the HTTP status, a masked snippet of the reply, or the error's
// name only, never the URL: it holds a token.
async function downloadGarminFile(uid, url, accessToken) {
  let usable = false;
  try { usable = new URL(url).protocol === "https:"; } catch (e) { usable = false; }
  if (!usable) { console.warn(`garmin file URL rejected for uid ${uid}`); return null; }
  let r, buf = null;
  try {
    r = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (r.ok) buf = Buffer.from(await r.arrayBuffer());
  } catch (e) {
    console.warn(`garmin file download failed for uid ${uid}: ${e.name}`);
    throw retryLater("garmin file download failed");
  }
  if (r.ok) return buf;
  const why = await errorSnippet(r);
  console.warn(`garmin file HTTP ${r.status} for uid ${uid}${why ? `: ${why}` : ""}`);
  if (r.status === 429 || r.status >= 500) throw retryLater(`garmin file HTTP ${r.status}`);
  return null;
}

// Applies a sharing change pushed for garminUserId to uid's link. Items are
// handled in no particular order, and a push we failed to queue comes again
// after later ones, so the change is applied only when it was made no earlier
// than the last one applied (or the link's own check of what was granted). at
// is in milliseconds (see sharingChangeTime).
// Returns "other" when uid's link is to another Garmin account: the mapping
// is left over. A link that has ended, or is ending, is left to its purge.
async function applyGarminSharing(uid, garminUserId, sharing, at) {
  const ref = privRef(uid), userRef = db.collection("users").doc(uid);
  return db.runTransaction(async (t) => {
    const priv = await t.get(ref);
    if (!priv.exists) return "ended";
    if (String(priv.get("garminUserId") || "") !== String(garminUserId)) return "other";
    if (Number(priv.get("sharingChangedAt")) > at) return "older";
    t.update(ref, { sharingChangedAt: at });
    t.update(userRef, { garminSharing: sharing });
    return "applied";
  });
}

// When a sharing change was made, in milliseconds: the change time Garmin sends
// with it, or, without one, when it reached us.
function sharingChangeTime(item, receivedAt) {
  const sec = Number(item.changeTimeInSeconds);
  if (Number.isFinite(sec) && sec > 0) return sec * 1000;
  return receivedAt && receivedAt.toMillis ? receivedAt.toMillis() : 0;
}

async function handleGarminItem(kind, item, receivedAt) {
  const uid = await uidForGarminUser(item.userId);
  if (!uid) return;
  if (kind === "deregistrations") {
    // A mapping left over for an account that now holds a different Garmin
    // link is only freed; that other link and its runs stay.
    const n = await purgeGarminData(uid, item.userId);
    if (n != null) console.log(`garmin deregistration: purged ${n} runs for uid ${uid}`);
    return;
  }
  if (kind === "userPermissionsChange") {
    const at = sharingChangeTime(item, receivedAt);
    const r = await applyGarminSharing(uid, item.userId, lib.hasActivityExport(item), at);
    if (r === "other") await dropGarminUserMapping(uid, item.userId);
    return;
  }
  const user = await db.collection("users").doc(uid).get();
  if (user.get("garminSharing") === false) return;
  const keepSeries = series.keepsSeries(uid, item.activityType);
  if (kind === "activities") {
    const doc = lib.runDocFromSummary(item);
    if (doc) await upsertGarminRun(uid, item.userId, doc, false);
    const add = keepSeries ? series.seriesFromSummary(item) : null;
    if (add) await upsertGarminSeries(uid, item.userId, add, false);
    return;
  }
  if (kind === "activityFiles") {
    if (String(item.fileType || "").toUpperCase() !== "FIT" || !item.callbackURL) return;
    const token = await linkAccessToken(uid, item.userId);
    if (!token) return;
    const buf = await downloadGarminFile(uid, item.callbackURL, token);
    if (!buf) return;
    const data = await parseFit(buf);
    const sessions = data.sessions || [];
    const s = sessions.find((x) => /run/i.test(String(x.sport || ""))) || sessions[0];
    const doc = lib.runDocFromFile(item, s);
    if (doc) await upsertGarminRun(uid, item.userId, doc, true);
    const add = keepSeries ? series.buildSeriesDoc(item, data) : null;
    if (add) {
      if (add.seriesOmitted) console.warn(`garmin series for uid ${uid}: too large at every step; stored session and laps only`);
      await upsertGarminSeries(uid, item.userId, add, true);
    }
    // A file with pod data also keeps the data field's values for every
    // record; the file itself is still thrown away.
    const pod = series.buildPodData(item, data);
    if (pod) await upsertGarminPodData(uid, item.userId, pod);
  }
}

// One item per instance and at most five instances, so at most five items, and
// five file downloads, run at once. A deregistration that fails, or a download
// marked retryLater, keeps its item and throws, so the trigger retries it with
// backoff; any other failure is logged and the item dropped.
exports.onGarminInbox = onDocumentCreated(
  { document: "garminInbox/{id}", timeoutSeconds: 120, memory: "512MiB", maxInstances: 5, concurrency: 1, retry: true },
  async (event) => {
    const snap = event.data;
    if (!snap) return;
    // A retried event still carries the item; skip it once it is handled or purged.
    if (!(await snap.ref.get()).exists) return;
    const { kind, item, receivedAt } = snap.data();
    try {
      await handleGarminItem(kind, item, receivedAt);
    } catch (e) {
      if (kind === "deregistrations" || e.retry) {
        console.error(`onGarminInbox ${kind} failed, will retry:`, e.message);
        throw e;
      }
      console.error(`onGarminInbox ${kind} error:`, e.message);
    }
    await snap.ref.delete();
  }
);

exports.disconnectGarmin = onCall({ cors: true, timeoutSeconds: 120 }, async (request) => {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to manage Garmin Connect.");
  const deleted = await purgeGarminData(uid);
  console.log(`disconnectGarmin: purged ${deleted} runs for uid ${uid}`);
  return { deleted };
});

// Daily: renews every link whose refresh token lapses within 30 days, so a
// later disconnect can still tell Garmin the link ended. The new tokens are
// stored only while the link still holds the token that was renewed: a
// disconnect or a re-link made meanwhile keeps the last word, so a purge's
// deleted tokens never come back. If the link this renewal was for has ended
// meanwhile (no token doc, or one for another Garmin account), its disconnect
// may have been unable to tell Garmin, since its own renewal of the same token
// can fail, so the new token tells Garmin here.
// A mapping whose account holds no tokens for that Garmin account is what a
// purge that failed part-way after the tokens were gone leaves behind (a
// disconnect, or a link Garmin refused); nothing else comes back to it, so the
// purge is finished here.
exports.refreshGarminTokens = onSchedule({ schedule: "every day 04:00", timeZone: "America/Denver", timeoutSeconds: 540 }, async () => {
  const links = await db.collection("garminUsers").get();
  let renewed = 0;
  for (const link of links.docs) {
    const uid = link.get("uid");
    const priv = await privRef(uid).get();
    if (!priv.exists || String(priv.get("garminUserId") || "") !== link.id) {
      await finishEndedPurge(uid, link.id);
      continue;
    }
    const p = priv.data();
    if (!p.refreshToken || p.refreshExpiresAt - Date.now() > REFRESH_WINDOW_MS) continue;
    try {
      const tok = await garminToken({ grant_type: "refresh_token", refresh_token: p.refreshToken });
      const outcome = await db.runTransaction(async (t) => {
        const cur = await t.get(privRef(uid));
        if (!cur.exists || String(cur.get("garminUserId") || "") !== String(p.garminUserId || "")) return "ended";
        if (cur.get("refreshToken") !== p.refreshToken) return "newer";
        t.set(privRef(uid), tokenFields(tok), { merge: true });
        return "stored";
      });
      if (outcome === "stored") renewed++;
      if (outcome === "ended") await sendDeregistration(uid, tok.access_token);
    } catch (e) {
      console.warn(`refreshGarminTokens: uid ${uid} failed: ${e.message}`);
      if (e.oauthError === "invalid_grant") await endRefusedLink(uid, p);
    }
  }
  console.log(`refreshGarminTokens: renewed ${renewed} of ${links.size}`);
});

// Garmin refusing a link's own stored refresh token as invalid means the link
// has ended on Garmin's side (removed in Garmin Connect without its
// deregistration reaching us) or has lapsed. It is ended here as a
// deregistration would end it, unless the link has been renewed, re-made or
// ended since it was read.
async function endRefusedLink(uid, p) {
  try {
    const cur = await privRef(uid).get();
    if (!p.garminUserId || !cur.exists || cur.get("refreshToken") !== p.refreshToken ||
        String(cur.get("garminUserId") || "") !== String(p.garminUserId || "")) return;
    const n = await purgeGarminData(uid, String(p.garminUserId));
    if (n != null) console.log(`refreshGarminTokens: Garmin refused the link of uid ${uid}; purged ${n} runs`);
  } catch (e) {
    console.warn(`refreshGarminTokens: ending the refused link of uid ${uid} failed: ${e.message}`);
  }
}

// Finishes the purge of a link that has ended but whose mapping is still
// stored (see refreshGarminTokens), as a retried deregistration would. A link
// to that Garmin account made since stays; a failure is tried again the next day.
async function finishEndedPurge(uid, garminUserId) {
  try {
    const n = await purgeGarminData(uid, garminUserId, { ifEnded: true });
    if (n != null) console.log(`refreshGarminTokens: finished the purge of an ended link of uid ${uid}; purged ${n} runs`);
  } catch (e) {
    console.warn(`refreshGarminTokens: finishing the purge of an ended link of uid ${uid} failed: ${e.message}`);
  }
}
