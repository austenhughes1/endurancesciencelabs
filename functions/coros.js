// COROS link for Training Analysis: OAuth (PKCE) against COROS's MCP server, a
// scheduled poll for new runs, disconnect and purge. Runs land in
// users/{uid}/garminActivities with source "coros". Design: docs/coros.md.
//
//   corosAuth/{state}          a Connect press waiting for its approval
//   corosUsers/{key}           COROS account (hashed id) -> { uid }
//   users/{uid}/private/coros  the link: tokens, key, linkId, and the sync's
//                              ledger (seen, spent). ending: true while it is
//                              being purged; the poll finishes a purge that failed.
"use strict";
const { onRequest, onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const admin = require("firebase-admin");
const crypto = require("crypto");
const { pkcePair, sameSecret, sameRunSpan } = require("./garmin-lib");
const { parseFit } = require("./fit-parse");
const lib = require("./coros-lib");

const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;
const { corosError } = lib;

const SITE_URL = "https://endurancesciencelabs.com/coaching/";
const REDIRECT_URI = "https://us-central1-es-form-labs.cloudfunctions.net/corosCallback";
// COROS's server for the United States and other regions. EU and China are
// separate servers with their own client registrations.
const COROS_URL = "https://mcpus.coros.com";
const MCP_URL = `${COROS_URL}/mcp`;
const SCOPE = "openid mcp.tools offline_access";

const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const AUTH_TTL_MS = 15 * MIN;
const API_TIMEOUT_MS = 15 * 1000;
const TOOL_TIMEOUT_MS = 60 * 1000;
const RENEW_BEFORE_MS = 7 * DAY;      // access tokens last 30 days
const LOOKBACK_MS = 27 * DAY;         // how far back each poll looks
const FIRST_LOOKBACK_MS = 7 * DAY;    // runs from before the link that come in with it
const LEASE_MS = 10 * MIN;            // one sync at a time per link
const SYNC_BUDGET_MS = 4 * MIN;       // a sync starts no new file after this
const FIT_BUDGET = 40;                // of COROS's 50 files per athlete per 24 h
const FILES_PER_SYNC = 10;
const MAX_TRIES = 8;                  // 30 min, 1 h, 2 h ... apart: about 5 days
const QUOTA_PAUSE_MS = 3 * HOUR;
const LIST_LIMIT = 100;
const REFUSED_PURGE_MS = 30 * DAY;

function privRef(uid) { return db.collection("users").doc(uid).collection("private").doc("coros"); }
function runsCol(uid) { return db.collection("users").doc(uid).collection("garminActivities"); }
function userKeyRef(key) { return db.collection("corosUsers").doc(key); }

// ── COROS: OAuth ─────────────────────────────────────────────────

function oauthPost(endpoint, params) {
  return fetch(`${COROS_URL}/oauth2/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
}

async function corosToken(params) {
  const r = await oauthPost("token", params);
  let body = null;
  try { body = await r.json(); } catch (e) { body = null; }
  if (r.ok && body && body.access_token) return body;
  const e = new Error(`coros token HTTP ${r.status}`);
  e.oauthError = String((body && body.error) || ""); // the error code only
  throw e;
}

// Ends a token pair at COROS, best effort. Returns whether COROS accepted it.
async function revokeTokens(uid, clientId, refreshToken, accessToken) {
  let ok = true;
  for (const [hint, token] of [["refresh_token", refreshToken], ["access_token", accessToken]]) {
    if (!token) continue;
    try {
      const r = await oauthPost("revoke", { client_id: clientId, token, token_type_hint: hint });
      if (!r.ok) { ok = false; console.warn(`coros revoke HTTP ${r.status} for uid ${uid}`); }
    } catch (e) {
      ok = false;
      console.warn(`coros revoke failed for uid ${uid}: ${e.name}`);
    }
  }
  return ok;
}

function tokenFields(tok) {
  return { accessToken: tok.access_token, refreshToken: tok.refresh_token, expiresAt: Date.now() + Number(tok.expires_in || 0) * 1000 };
}

// ── COROS: MCP tools ─────────────────────────────────────────────

// The only tools ESL calls. The athlete's approval covers all of COROS's
// tools (sleep, cycle data, writing workouts); nothing else may be used.
const TOOLS = new Set(["querySportRecords", "downloadActivityFitFiles"]);

async function mcpPost(conn, method, params) {
  const id = ++conn.seq;
  const headers = {
    Authorization: `Bearer ${conn.token}`, "Content-Type": "application/json",
    Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18",
  };
  if (conn.session) headers["Mcp-Session-Id"] = conn.session;
  let r, body;
  try {
    r = await fetch(MCP_URL, {
      method: "POST", headers, redirect: "error",
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(TOOL_TIMEOUT_MS),
    });
    body = await r.text();
  } catch (e) {
    throw corosError("busy", `COROS did not answer: ${e.name}`);
  }
  if (r.status === 401) throw corosError("auth", "COROS refused the access token");
  if (r.status === 429 || r.status >= 500) throw corosError("busy", `COROS HTTP ${r.status}`);
  const m = r.status === 200 ? lib.rpcReply(r.headers.get("content-type"), body, id) : null;
  if (!m) throw corosError("tool", `COROS HTTP ${r.status} without a readable reply`);
  if (m.error) throw corosError(lib.errorKind(String(m.error.message || "")), `COROS error: ${lib.maskText(m.error.message || "")}`);
  if (method === "initialize") conn.session = r.headers.get("mcp-session-id") || null;
  return m.result;
}

async function openMcp(token) {
  const conn = { token, seq: 0, session: null };
  await mcpPost(conn, "initialize", {
    protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "endurance-science-labs", version: "1.0.0" },
  });
  return conn;
}

async function callTool(conn, name, args) {
  if (!TOOLS.has(name)) throw new Error(`COROS tool not allowed: ${name}`);
  const result = await mcpPost(conn, "tools/call", { name, arguments: args });
  if (result && result.isError) {
    const text = lib.resultText(result);
    throw corosError(lib.errorKind(text), `${name}: ${lib.maskText(text)}`);
  }
  return result;
}

// ── Linking ──────────────────────────────────────────────────────

function authLive(a) { return !!(a && a.expireAt && a.expireAt.toMillis() > Date.now()); }

// Connect attempts nobody finished are swept on each new attempt.
async function sweepExpiredAuth() {
  try {
    const old = await db.collection("corosAuth").where("expireAt", "<", admin.firestore.Timestamp.now()).limit(200).get();
    if (old.empty) return;
    const batch = db.batch();
    old.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (e) {
    console.warn("corosAuth sweep failed:", e.message);
  }
}

exports.createCorosAuthUrl = onCall({ cors: true }, async (request) => {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to connect COROS.");
  const clientId = process.env.COROS_CLIENT_ID;
  if (!clientId) {
    console.error("createCorosAuthUrl: COROS_CLIENT_ID not configured");
    throw new HttpsError("unavailable", "COROS is unavailable right now. Try again later.");
  }
  await sweepExpiredAuth();
  const { verifier, challenge } = pkcePair();
  const state = crypto.randomBytes(24).toString("base64url");
  await db.collection("corosAuth").doc(state).set({
    uid, verifier, clientId, expireAt: admin.firestore.Timestamp.fromMillis(Date.now() + AUTH_TTL_MS),
  });
  const q = new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: REDIRECT_URI, scope: SCOPE, state,
    code_challenge: challenge, code_challenge_method: "S256", resource: MCP_URL,
  });
  return { url: `${COROS_URL}/oauth2/authorize?${q.toString()}` };
});

// COROS sends the browser here once the athlete has answered. As with Garmin,
// the code is parked unused and the browser goes back to the coaching page
// with a one-time key; that page finishes the link as the signed-in account.
// Redirects to /coaching/?coros=
//   finish&state=..&key=.. · denied · error&reason=params|state|exchange
exports.corosCallback = onRequest({ cors: false }, async (req, res) => {
  const back = (qs) => res.redirect(`${SITE_URL}?coros=${qs}`);
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (!/^[\w-]{1,100}$/.test(state)) return back("error&reason=params");
  try {
    const ref = db.collection("corosAuth").doc(state);
    const snap = await ref.get();
    if (!snap.exists || snap.get("code")) return back("error&reason=state");
    if (!authLive(snap.data())) { await ref.delete(); return back("error&reason=state"); }
    if (!req.query.code) {
      await ref.delete();
      return back(!req.query.error || req.query.error === "access_denied" ? "denied" : "error&reason=exchange");
    }
    const key = crypto.randomBytes(24).toString("base64url");
    await ref.update({ code: String(req.query.code), key });
    return back(`finish&state=${encodeURIComponent(state)}&key=${key}`);
  } catch (e) {
    console.error("corosCallback error:", e.message);
    return back("error&reason=exchange");
  }
});

// Second half of the link. Only the signed-in account that started it can
// finish it, and only with the key handed to the browser that approved it.
// Returns { result: "connected" | "scope" | "error", reason? }, reason being
// params|state|account|user|exchange|inuse|busy.
exports.finishCorosLink = onCall({ cors: true, timeoutSeconds: 120 }, async (request) => {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to finish linking COROS.");
  const data = request.data || {};
  const state = typeof data.state === "string" ? data.state : "", key = typeof data.key === "string" ? data.key : "";
  const err = (reason) => ({ result: "error", reason });
  if (!/^[\w-]{1,100}$/.test(state) || !key) return err("params");
  try {
    // One try per approval, whoever makes it: taken out in a transaction.
    const ref = db.collection("corosAuth").doc(state);
    const a = await db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      if (!snap.exists) return null;
      t.delete(ref);
      return snap.data();
    });
    if (!a || !a.code || !sameSecret(a.key, key) || !authLive(a)) return err("state");
    if (a.uid !== uid) {
      console.warn(`finishCorosLink: link was started by another account; refused for uid ${uid}`);
      return err("account");
    }
    if (!(await db.collection("users").doc(uid).get()).exists) return err("user");
    const tok = await corosToken({
      grant_type: "authorization_code", client_id: a.clientId, code: a.code,
      redirect_uri: REDIRECT_URI, code_verifier: a.verifier, resource: MCP_URL,
    });
    let out;
    try {
      out = await storeLink(uid, a.clientId, tok);
    } catch (e) {
      console.error("finishCorosLink error:", e.message);
      out = err("exchange");
    }
    // Each approval has its own tokens, so ending these never touches another link.
    if (out.result !== "connected") await revokeTokens(uid, a.clientId, tok.refresh_token, tok.access_token);
    return out;
  } catch (e) {
    console.error("finishCorosLink error:", e.message);
    return err("exchange");
  }
});

async function storeLink(uid, clientId, tok) {
  if (tok.scope && !String(tok.scope).split(/[\s,]+/).includes("mcp.tools")) return { result: "scope" };
  const key = lib.accountKey(tok, clientId);
  if (!key || !tok.refresh_token) {
    console.error(`finishCorosLink: COROS's token reply lacks ${key ? "a refresh token" : "a user id"}`);
    return { result: "error", reason: "exchange" };
  }
  // Checked before anything of the old link is touched, and again below.
  const mapped = await userKeyRef(key).get();
  if (mapped.exists && mapped.get("uid") !== uid && (await privRef(mapped.get("uid")).get()).get("key") === key) return { result: "error", reason: "inuse" };
  // Switching COROS accounts: the old link and its runs go first.
  const prev = await privRef(uid).get();
  if (prev.exists && (prev.get("ending") || prev.get("key") !== key)) await purgeCoros(uid, prev.get("linkId"));

  const now = Date.now();
  const out = await db.runTransaction(async (t) => {
    const cur = await t.get(privRef(uid));
    const map = await t.get(userKeyRef(key));
    const user = await t.get(db.collection("users").doc(uid));
    const other = map.exists && map.get("uid") !== uid ? await t.get(privRef(map.get("uid"))) : null;
    if (!user.exists) return { reason: "user" };
    // A mapping whose account no longer holds the link is stale and taken over.
    if (other && other.get("key") === key) return { reason: "inuse" };
    if (cur.exists && (cur.get("ending") || cur.get("key") !== key)) return { reason: "busy" };
    // The same account again (a reconnect) keeps its ledger.
    const old = cur.exists ? cur.data() : null;
    t.set(privRef(uid), Object.assign(tokenFields(tok), {
      key, clientId, linkId: crypto.randomBytes(12).toString("hex"),
      linkedAt: old ? old.linkedAt : now, seen: (old && old.seen) || {}, spent: (old && old.spent) || [],
    }));
    t.set(userKeyRef(key), { uid, linkedAt: FieldValue.serverTimestamp() });
    t.update(db.collection("users").doc(uid), {
      corosConnected: true, corosReconnect: FieldValue.delete(),
      corosConnectedAt: FieldValue.serverTimestamp(), corosDisconnectedAt: FieldValue.delete(),
    });
    return { old };
  });
  if (out.reason) return { result: "error", reason: out.reason };
  if (out.old) await revokeTokens(uid, out.old.clientId, out.old.refreshToken, out.old.accessToken);
  return { result: "connected" };
}

// ── Ending a link ────────────────────────────────────────────────

// The user-doc lists that name runs by id, without the entries on COROS runs.
function withoutCorosRunNotes(user) {
  const out = {};
  for (const k of ["runLeverMarks", "runExcluded"]) {
    if (!Array.isArray(user[k])) continue;
    const kept = user[k].filter((m) => !(m && String(m.id).startsWith("coros_")));
    if (kept.length !== user[k].length) out[k] = kept;
  }
  return out;
}

// Ends uid's link and deletes what came through it: the tokens (revoked at
// COROS), every source:"coros" run, the Lever marks and exclusions on those
// runs, the flags and the mapping. The athlete's own uploads stay. The link is
// marked ending first: a run is stored only while it is not (storeRun), so
// none lands after the sweep, and a purge that fails part-way is finished by
// the poll. With linkId, only that link ends. Returns the runs deleted.
async function purgeCoros(uid, linkId) {
  const p = await db.runTransaction(async (t) => {
    const snap = await t.get(privRef(uid));
    if (!snap.exists || (linkId && snap.get("linkId") !== linkId)) return null;
    t.update(privRef(uid), { ending: true });
    return snap.data();
  });
  if (!p) return 0;
  await revokeTokens(uid, p.clientId, p.refreshToken, p.accessToken);
  const runs = await runsCol(uid).where("source", "==", "coros").get();
  for (let i = 0; i < runs.docs.length; i += 450) {
    const batch = db.batch();
    runs.docs.slice(i, i + 450).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  const userRef = db.collection("users").doc(uid);
  await db.runTransaction(async (t) => {
    const cur = await t.get(privRef(uid));
    const user = await t.get(userRef);
    const map = await t.get(userKeyRef(p.key));
    if (!cur.exists || cur.get("linkId") !== p.linkId) return; // another purge finished first
    t.delete(privRef(uid));
    if (map.exists && map.get("uid") === uid) t.delete(userKeyRef(p.key));
    if (user.exists) {
      t.update(userRef, Object.assign(withoutCorosRunNotes(user.data()), {
        corosConnected: false, corosReconnect: FieldValue.delete(),
        corosConnectedAt: FieldValue.delete(), corosDisconnectedAt: FieldValue.serverTimestamp(),
      }));
    }
  });
  return runs.docs.length;
}

exports.disconnectCoros = onCall({ cors: true, timeoutSeconds: 120 }, async (request) => {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to manage COROS.");
  const deleted = await purgeCoros(uid);
  console.log(`disconnectCoros: purged ${deleted} runs for uid ${uid}`);
  return { deleted };
});

// Account deletion (adminDeleteUser in index.js) calls this before it deletes
// users/{uid}. Returns a warning for the admin, or null. Not a Cloud Function.
exports.endCorosLinkForDeletion = async function endCorosLinkForDeletion(uid) {
  const p = await db.runTransaction(async (t) => {
    const snap = await t.get(privRef(uid));
    if (!snap.exists) return null;
    t.delete(privRef(uid));
    return snap.data();
  });
  const told = p ? await revokeTokens(uid, p.clientId, p.refreshToken, p.accessToken) : true;
  const maps = await db.collection("corosUsers").where("uid", "==", uid).get();
  for (const d of maps.docs) await d.ref.delete();
  return told ? null : "COROS could not be told the link ended; it was dropped on our side.";
};

// ── Sync ─────────────────────────────────────────────────────────

// Writes to the link doc only while it is still the same, live link.
async function updateLink(uid, linkId, patch, userPatch) {
  return db.runTransaction(async (t) => {
    const cur = await t.get(privRef(uid));
    if (!cur.exists || cur.get("ending") || cur.get("linkId") !== linkId) return false;
    t.update(privRef(uid), patch);
    if (userPatch) t.update(db.collection("users").doc(uid), userPatch);
    return true;
  });
}

// Takes the link for one sync, so two never renew the same token or spend the
// same allowance. null when there is no live link or a sync holds it.
async function takeLease(uid) {
  return db.runTransaction(async (t) => {
    const snap = await t.get(privRef(uid));
    const p = snap.exists ? snap.data() : null;
    if (!p || p.ending || p.refusedAt || p.leaseUntil > Date.now()) return null;
    t.update(privRef(uid), { leaseUntil: Date.now() + LEASE_MS });
    return p;
  });
}

// Renews p's tokens and stores them at once: COROS replaces the refresh token
// each time. COROS refusing the refresh token means the athlete removed the
// access, or it lapsed: the card asks them to reconnect, and the runs are
// deleted if they don't within 30 days (corosPoll).
async function renewTokens(uid, p) {
  let tok;
  try {
    tok = await corosToken({ grant_type: "refresh_token", client_id: p.clientId, refresh_token: p.refreshToken });
  } catch (e) {
    if (e.oauthError !== "invalid_grant") throw corosError("busy", `token renewal failed: ${e.message}`);
    await updateLink(uid, p.linkId, { refusedAt: Date.now() }, { corosReconnect: true });
    throw corosError("refused", "COROS ended the link");
  }
  const fields = tokenFields(Object.assign({ refresh_token: p.refreshToken }, tok));
  if (!(await updateLink(uid, p.linkId, fields))) {
    // Disconnected or re-linked meanwhile: these tokens belong to no link.
    await revokeTokens(uid, p.clientId, fields.refreshToken, fields.accessToken);
    throw corosError("ended", "the link ended during the sync");
  }
  Object.assign(p, fields);
}

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, "");

async function listRuns(conn, p, now) {
  const from = Math.max(now - LOOKBACK_MS, p.linkedAt - FIRST_LOOKBACK_MS);
  // To tomorrow: an athlete east of UTC can already be in the next day.
  const entries = lib.parseRecords(lib.resultText(await callTool(conn, "querySportRecords", {
    startDate: ymd(from), endDate: ymd(now + DAY), sportTypeCodes: lib.RUN_CODES, limit: LIST_LIMIT,
  })));
  if (entries.length >= LIST_LIMIT) console.warn(`coros sync: the activity list is at its limit of ${LIST_LIMIT}`);
  return entries.filter((e) => lib.RUN_CODES.includes(e.sportType));
}

// The stored runs whose time overlaps this one, sorted into those COROS
// replaces (Strava's) and whether another watch copy already holds the run:
// the athlete's own upload, or one their Garmin link sent.
function overlapping(docs, ts, durSec) {
  const out = { strava: [], held: false };
  for (const d of docs) {
    const x = d.data();
    if (x.source === "coros" || !sameRunSpan(ts, durSec, Number(x.ts), x.durSec)) continue;
    if (x.source === "strava") out.strava.push(d.ref);
    else out.held = true;
  }
  return out;
}
function runsNear(uid, ts) { return runsCol(uid).where("ts", ">=", ts - DAY).where("ts", "<=", ts + DAY); }

// "stored", "held" (another watch copy has the run) or "ended" (the link has).
async function storeRun(uid, linkId, doc) {
  return db.runTransaction(async (t) => {
    const link = await t.get(privRef(uid));
    if (!link.exists || link.get("ending") || link.get("linkId") !== linkId) return "ended";
    const near = overlapping((await t.get(runsNear(uid, doc.ts))).docs, doc.ts, doc.durSec);
    if (near.held) return "held";
    near.strava.forEach((r) => t.delete(r));
    t.set(runsCol(uid).doc(doc.id), Object.assign({}, doc, { syncedAt: FieldValue.serverTimestamp() }));
    return "stored";
  });
}

// One link's new runs, newest first. Each FIT is parsed in memory and dropped;
// only session values are stored. Returns { status, added }, status being
// ok | skipped (no live link, or a sync is running) | refused | failed.
async function syncLink(uid) {
  const p = await takeLease(uid);
  if (!p) return { status: "skipped", added: 0 };
  const started = Date.now();
  // seen: labelId -> { at } once settled, { tries, next, at } while failing.
  const seen = Object.assign({}, p.seen);
  let spent = (p.spent || []).filter((t) => t > started - DAY), quotaUntil = p.quotaUntil || 0;
  let added = 0, status = "ok";
  const ledger = () => ({ seen, spent, quotaUntil });
  try {
    if (p.expiresAt - RENEW_BEFORE_MS < started) await renewTokens(uid, p);
    let conn;
    try {
      conn = await openMcp(p.accessToken);
    } catch (e) {
      if (e.kind !== "auth") throw e;
      await renewTokens(uid, p); // refused before its time: one renewal, one more try
      conn = await openMcp(p.accessToken);
    }
    const runs = await listRuns(conn, p, started);
    for (const id of Object.keys(seen)) if (seen[id].at < started - 2 * LOOKBACK_MS) delete seen[id];
    const due = runs.filter((e) => !e.inProgress && (!seen[e.labelId] || seen[e.labelId].next <= started))
      .sort((a, b) => (b.startMs || 0) - (a.startMs || 0));
    let files = 0, failedInRow = 0;
    for (const e of due) {
      if (e.startMs && e.endMs) {
        const near = overlapping((await runsNear(uid, e.startMs).get()).docs, e.startMs, (e.endMs - e.startMs) / 1000);
        if (near.held) { seen[e.labelId] = { at: started }; continue; } // costs no file
      }
      if (quotaUntil > Date.now() || spent.length >= FIT_BUDGET || files >= FILES_PER_SYNC || Date.now() - started > SYNC_BUDGET_MS) break;
      files++;
      spent = spent.concat(Date.now()); // counted even if it fails: COROS may count it
      // Saved before the request, so a crash never forgets what was spent.
      if (!(await updateLink(uid, p.linkId, ledger()))) throw corosError("ended", "the link ended during the sync");
      try {
        const buf = lib.fitBytes(await callTool(conn, "downloadActivityFitFiles", { labelId: e.labelId, sportType: e.sportType }));
        const sessions = (await parseFit(buf)).sessions || [];
        const doc = lib.runDoc(e, sessions.find((s) => /run/i.test(String(s.sport || ""))) || sessions[0]);
        if (!doc) throw corosError("format", "the FIT file holds no readable session");
        const r = await storeRun(uid, p.linkId, doc);
        if (r === "ended") throw corosError("ended", "the link ended during the sync");
        if (r === "stored") added++;
        seen[e.labelId] = { at: started };
        failedInRow = 0;
      } catch (x) {
        if (x.kind === "ended" || x.kind === "auth") throw x;
        console.warn(`coros file for uid ${uid}: ${x.kind || "error"}: ${x.message}`);
        if (x.kind === "progress") { seen[e.labelId] = { tries: 0, next: started + HOUR, at: started }; continue; }
        if (x.kind === "quota") { quotaUntil = Date.now() + QUOTA_PAUSE_MS; break; }
        const tries = ((seen[e.labelId] && seen[e.labelId].tries) || 0) + 1;
        seen[e.labelId] = tries >= MAX_TRIES ? { at: started } : { tries, next: started + 30 * MIN * 2 ** (tries - 1) - MIN, at: started };
        status = "failed";
        if (++failedInRow >= 2) break; // COROS is likely down: leave the rest for later
      }
    }
  } catch (e) {
    status = e.kind === "refused" ? "refused" : "failed";
    console.warn(`coros sync for uid ${uid}: ${e.kind || "error"}: ${e.message}`);
  }
  await updateLink(uid, p.linkId, Object.assign(ledger(), { leaseUntil: 0, lastSyncAt: Date.now() }));
  if (added) console.log(`coros sync: ${added} runs for uid ${uid}`);
  return { status, added };
}

// The coaching page calls this right after a link is made, so the athlete sees
// their recent runs at once. Own account only, and at most once a minute.
exports.syncCoros = onCall({ cors: true, timeoutSeconds: 360, memory: "512MiB" }, async (request) => {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to sync COROS.");
  const p = await privRef(uid).get();
  if (p.exists && p.get("lastSyncAt") > Date.now() - MIN) return { status: "skipped", added: 0 };
  return syncLink(uid);
});

// Every link, one after another. Also finishes a purge that failed part-way,
// and deletes the runs of a link COROS ended 30 days ago.
exports.corosPoll = onSchedule({ schedule: "every 30 minutes", timeoutSeconds: 1500, memory: "512MiB", maxInstances: 1 }, async () => {
  const links = await db.collection("corosUsers").get();
  for (const link of links.docs) {
    const uid = link.get("uid");
    try {
      const p = await privRef(uid).get();
      if (!p.exists || p.get("key") !== link.id) continue;
      if (p.get("ending") || p.get("refusedAt") < Date.now() - REFUSED_PURGE_MS) {
        const n = await purgeCoros(uid, p.get("linkId"));
        console.log(`corosPoll: ended link of uid ${uid}; purged ${n} runs`);
      } else {
        await syncLink(uid);
      }
    } catch (e) {
      console.error(`corosPoll: uid ${uid} failed: ${e.message}`);
    }
  }
});
