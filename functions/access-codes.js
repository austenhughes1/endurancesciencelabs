// esFormLab access codes: a code the admin makes gives a signed-in user one
// free full report, for one analysis of their choice (docs/esformlab.md 12.5).
//
// Firestore, written only here (admin SDK; firestore.rules.txt):
//   accessCodes/{CODE}            the code: note, redeemBy, maxRedemptions,
//                                 active, and the counts redemptions / spent.
//                                 No client access.
//   accessCredits/{CODE}__{uid}   one account's redemption of one code: the
//                                 doc id makes it once per account per code.
//                                 redeemedAt, expiresAt (30 days on), and once
//                                 spent: spentAt, analysisId(s), fingerprint.
//                                 The owner may read their own.
//   accessCodeAttempts/{uid}      the times of recent failed tries (throttle).
//                                 No client access.
//
// The unlock never trusts users/{uid}/analyses, which the user can write: a
// credit is spent on a saved analysis, and what it unlocks is the fingerprint
// of that analysis's content taken on the server at that moment.
// generateFormReport renders from its request payload, so it takes the same
// fingerprint of the payload and renders only when a spent credit of the
// caller holds it (creditUnlocks). The fingerprint is the same for the live
// analysis and the saved one reopened (see canonicalAnalysis).
//
// Holders of a pass, an admin grant or Full Access never use a redemption or
// a credit: both callables answer "has-access" first. A callable runs with the
// caller's real sign-in, so the admin acting as an athlete is the admin here
// (who has access) and nothing is redeemed or spent for the athlete.
"use strict";
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const crypto = require("crypto");
const rd = require("./esformlab-report-data");

const db = admin.firestore();

// The same uid as ADMIN_UID in index.js (access-codes.test.js checks it).
const ADMIN_UID = "2z9Z3K5ZwShvadUuqZmwMv0s1Od2";
const DAY_MS = 24 * 60 * 60 * 1000;
const CREDIT_DAYS = 30;               // an unused credit lapses this long after redemption
const FAIL_LIMIT = 6;                 // failed tries per account ...
const FAIL_WINDOW_MS = 30 * 60 * 1000; // ... in this window, then wait
const MAX_REDEMPTIONS = 100000;
const MAX_REDEEM_BY_MS = 2 * 366 * DAY_MS;
// Generated codes: no 0/O, 1/I/L, so a code read out on air is typed right.
const GEN_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const GEN_LENGTH = 8;
// A code the admin types is at least as long as a generated one. Free accounts
// are easy to make and the throttle is per account (FAIL_LIMIT), so a short
// code can be swept: 3 characters of [A-Z0-9-] are 37^3 = 50,653 codes, which
// 176 fresh accounts can try in a day; 8 are 37^8 (3.5 trillion). A shorter
// code made before this still redeems (normalizeCode reads 3 to 32); the admin
// turns those off. A word or a name can be guessed at any length.
const NEW_CODE_MIN = GEN_LENGTH;
const ANALYSIS_ID = /^[A-Za-z0-9_-]{1,128}$/;

// Hook for the pass / grant / Full Access check (verifyActivePass in index.js),
// set by index.js; tests set their own.
let hasFullAccess = async () => false;
function setFullAccessCheck(fn) { hasFullAccess = fn; }

function codes() { return db.collection("accessCodes"); }
function credits() { return db.collection("accessCredits"); }
function attempts() { return db.collection("accessCodeAttempts"); }
function creditId(code, uid) { return code + "__" + uid; }
function ts(ms) { return admin.firestore.Timestamp.fromMillis(ms); }
function toMs(v) {
  if (v == null) return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.seconds === "number") return v.seconds * 1000;
  return null;
}

// What people type, as stored: case-insensitive (upper case), spaces dropped.
// Letters, digits and hyphens, 3 to 32 of them; anything else is null.
function normalizeCode(raw) {
  if (typeof raw !== "string") return null;
  const c = raw.replace(/\s+/g, "").toUpperCase();
  return /^[A-Z0-9-]{3,32}$/.test(c) ? c : null;
}

function generateCode() {
  const bytes = crypto.randomBytes(GEN_LENGTH);
  let out = "";
  for (let i = 0; i < GEN_LENGTH; i++) out += GEN_ALPHABET[bytes[i] % GEN_ALPHABET.length];
  return out;
}

// ── The analysis fingerprint ─────────────────────────────────────
// What the report shows, in one shape whether it comes from a saved doc
// (users/{uid}/analyses: side phases keep only their relevant metrics,
// front/back phases keep frontBackMetrics) or from a PDF request (the live
// page sends every metric, and front/back readings as metrics; a reopened
// session sends what the saved doc holds). Side phases: the relevant
// METRIC_ROWS values that are finite numbers, and whether the frame is a side
// view (missing counts as true, as the page reopens it). Front/back phases:
// the finite readings, the stance side and the hip-drop reference. A phase
// without readings (not detected, no pose) is left out, and so are front
// phases when the session has no front clip. Issues as cleanIssues gives
// them. Names, dates, frame times and images are not part of it.
const FB_NUM_KEYS = ["hipDrop", "hipDropAbs", "hipDropDeg", "lWristCross", "rWristCross",
  "lKneeValgus", "rKneeValgus", "lKneeValgusDeg", "rKneeValgusDeg", "avgConfidence"];
function isObj(v) { return !!v && typeof v === "object" && !Array.isArray(v); }
function num(v) { return typeof v === "number" && isFinite(v); }
function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

function canonicalAnalysis(phases, issues, sex, noFront) {
  const out = {
    v: 1,
    sex: sex === "male" || sex === "female" ? sex : null,
    noFront: noFront === true,
    phases: {},
    issues: rd.cleanIssues(issues),
  };
  const phs = isObj(phases) ? phases : {};
  rd.PHASE_DEFS.forEach((def) => {
    if (out.noFront && def.videoKey === "front") return;
    const ph = own(phs, def.key) && isObj(phs[def.key]) ? phs[def.key] : null;
    if (!ph || ph.noPose === true) return;
    if (def.videoKey === "side") {
      if (!isObj(ph.metrics)) return;
      const m = {};
      rd.METRIC_ROWS.forEach((r) => {
        if (rd.isRelevant(def.key, r.key) && num(ph.metrics[r.key])) m[r.key] = ph.metrics[r.key];
      });
      out.phases[def.key] = { sideView: ph.sideView !== false, m };
    } else {
      const src = isObj(ph.frontBackMetrics) ? ph.frontBackMetrics : isObj(ph.metrics) ? ph.metrics : null;
      if (!src) return;
      const f = {};
      FB_NUM_KEYS.forEach((k) => { if (num(src[k])) f[k] = src[k]; });
      if (src.stanceSide === "left" || src.stanceSide === "right") f.stanceSide = src.stanceSide;
      if (src.hipDropRef === "tilt-corrected" || src.hipDropRef === "trunk") f.hipDropRef = src.hipDropRef;
      out.phases[def.key] = f;
    }
  });
  return out;
}

// JSON with object keys sorted, so equal content gives equal text.
function stableJson(v) {
  if (Array.isArray(v)) return "[" + v.map(stableJson).join(",") + "]";
  if (isObj(v)) return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + stableJson(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
function fingerprintOf(canon) {
  return crypto.createHash("sha256").update(stableJson(canon)).digest("hex");
}
// A saved analysis doc (users/{uid}/analyses/{id}).
function fingerprintSavedDoc(doc) {
  const d = isObj(doc) ? doc : {};
  return fingerprintOf(canonicalAnalysis(d.phases, d.issues, d.sex, d.noFront));
}
// A generateFormReport request.
function fingerprintPayload(data) {
  const d = isObj(data) ? data : {};
  return fingerprintOf(canonicalAnalysis(d.phases, d.lastIssues, d.selectedSex, d.noFront));
}
// Whether a saved doc holds a report: issues and at least one phase with readings.
function hasReport(doc) {
  if (!isObj(doc) || !isObj(doc.issues)) return false;
  const c = canonicalAnalysis(doc.phases, doc.issues, doc.sex, doc.noFront);
  return Object.keys(c.issues).length > 0 && Object.keys(c.phases).length > 0;
}

// ── The PDF gate (generateFormReport, for a caller without a pass) ──
// The code of the caller's spent credit whose fingerprint is the payload's,
// else null.
async function creditUnlocks(uid, data) {
  if (!uid) return null;
  const fp = fingerprintPayload(data);
  const snap = await credits().where("uid", "==", uid).get();
  for (const doc of snap.docs) {
    const c = doc.data() || {};
    if (c.spentAt && c.fingerprint === fp) return c.code || "";
  }
  return null;
}

// ── redeemAccessCode ─────────────────────────────────────────────
// { code } -> { status } where status is
//   redeemed (with code and expiresAt, ms) | has-access | wrong | expired |
//   full | already-redeemed | throttled (with retryAfterSec).
// wrong, expired and full count as failed tries: FAIL_LIMIT of them in
// FAIL_WINDOW_MS and the account waits. The check and the count happen in one
// transaction, so the cap can't be passed by redeeming at the same time.
async function redeem(uid, rawCode, nowMs) {
  if (await hasFullAccess(uid)) return { status: "has-access" };
  const code = normalizeCode(rawCode);
  const attemptRef = attempts().doc(uid);
  return db.runTransaction(async (t) => {
    const aSnap = await t.get(attemptRef);
    const recent = ((aSnap.exists && Array.isArray(aSnap.data().failures)) ? aSnap.data().failures : [])
      .filter((x) => num(x) && x > nowMs - FAIL_WINDOW_MS);
    if (recent.length >= FAIL_LIMIT) {
      const retryAfterSec = Math.max(1, Math.ceil((Math.min(...recent) + FAIL_WINDOW_MS - nowMs) / 1000));
      return { status: "throttled", retryAfterSec };
    }
    const codeRef = code ? codes().doc(code) : null;
    const creditRef = code ? credits().doc(creditId(code, uid)) : null;
    const cSnap = codeRef ? await t.get(codeRef) : null;
    const crSnap = creditRef ? await t.get(creditRef) : null;
    const fail = (status) => {
      t.set(attemptRef, { failures: recent.concat([nowMs]), updatedAt: ts(nowMs) });
      return { status };
    };
    if (!cSnap || !cSnap.exists) return fail("wrong");
    if (crSnap.exists) return { status: "already-redeemed" };
    const c = cSnap.data() || {};
    const redeemBy = toMs(c.redeemBy);
    if (c.active === false || redeemBy === null || nowMs > redeemBy) return fail("expired");
    const used = num(c.redemptions) ? c.redemptions : 0;
    const max = num(c.maxRedemptions) ? c.maxRedemptions : 0;
    if (used >= max) return fail("full");
    const expiresAt = nowMs + CREDIT_DAYS * DAY_MS;
    t.update(codeRef, { redemptions: used + 1, lastRedeemedAt: ts(nowMs) });
    t.set(creditRef, {
      uid, code, redeemedAt: ts(nowMs), expiresAt: ts(expiresAt),
      spentAt: null, analysisId: null, analysisIds: [], fingerprint: null,
    });
    return { status: "redeemed", code, expiresAt };
  });
}

// ── spendAccessCredit ────────────────────────────────────────────
// { analysisId } (a saved analysis of the caller's) -> { status } where status is
//   spent | unlocked (already: a spent credit holds this analysis), each with
//   code and the credit's fingerprint (the page compares it, as the PDF does) |
//   has-access | no-credit.
// The credit spent is the caller's unused, unlapsed one that lapses first. It
// takes the fingerprint of the saved doc as it is now.
async function spend(uid, analysisId, nowMs) {
  if (typeof analysisId !== "string" || !ANALYSIS_ID.test(analysisId)) {
    throw new HttpsError("invalid-argument", "Save the analysis before using your free report on it.");
  }
  if (await hasFullAccess(uid)) return { status: "has-access" };
  const aSnap = await db.collection("users").doc(uid).collection("analyses").doc(analysisId).get();
  if (!aSnap.exists) throw new HttpsError("not-found", "That saved analysis was not found.");
  const doc = aSnap.data();
  if (!hasReport(doc)) throw new HttpsError("failed-precondition", "That analysis has no report yet.");
  const fp = fingerprintSavedDoc(doc);

  return db.runTransaction(async (t) => {
    const snap = await t.get(credits().where("uid", "==", uid));
    const mine = snap.docs.map((d) => ({ ref: d.ref, c: d.data() || {} }));
    // Already unlocked: the same doc, or the same analysis saved again (then this doc is added).
    const same = mine.find((x) => x.c.spentAt && (x.c.analysisId === analysisId || x.c.fingerprint === fp));
    if (same) {
      const ids = Array.isArray(same.c.analysisIds) ? same.c.analysisIds : [];
      if (same.c.fingerprint === fp && ids.indexOf(analysisId) === -1 && ids.length < 10) {
        t.update(same.ref, { analysisIds: ids.concat([analysisId]) });
      }
      return { status: "unlocked", code: same.c.code || "", fingerprint: same.c.fingerprint };
    }
    const open = mine.filter((x) => !x.c.spentAt && (toMs(x.c.expiresAt) || 0) > nowMs)
      .sort((a, b) => toMs(a.c.expiresAt) - toMs(b.c.expiresAt));
    if (!open.length) return { status: "no-credit" };
    const pick = open[0];
    const codeRef = codes().doc(pick.c.code);
    const cSnap = await t.get(codeRef);
    t.update(pick.ref, { spentAt: ts(nowMs), analysisId, analysisIds: [analysisId], fingerprint: fp });
    if (cSnap.exists) {
      const spent = num(cSnap.data().spent) ? cSnap.data().spent : 0;
      t.update(codeRef, { spent: spent + 1 });
    }
    return { status: "spent", code: pick.c.code, fingerprint: fp };
  });
}

// ── Admin ────────────────────────────────────────────────────────
function requireAdmin(request) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first.");
  if (uid !== ADMIN_UID) throw new HttpsError("permission-denied", "Only the admin can manage access codes.");
  return uid;
}

// { code?, redeemBy (ms), maxRedemptions, note } -> { code }. No code: one is generated.
async function createCode(data, nowMs) {
  const typed = typeof data.code === "string" && data.code.trim() !== "";
  const code = typed ? normalizeCode(data.code) : null;
  if (typed && (!code || code.length < NEW_CODE_MIN)) {
    throw new HttpsError("invalid-argument", "A code you type is " + NEW_CODE_MIN + " to 32 letters, digits or hyphens.");
  }
  const redeemBy = num(data.redeemBy) ? Math.floor(data.redeemBy) : null;
  if (redeemBy === null || redeemBy <= nowMs || redeemBy > nowMs + MAX_REDEEM_BY_MS) {
    throw new HttpsError("invalid-argument", "Pick a redeem-by date in the future, at most two years out.");
  }
  const max = data.maxRedemptions;
  if (!Number.isInteger(max) || max < 1 || max > MAX_REDEMPTIONS) {
    throw new HttpsError("invalid-argument", "The maximum number of redemptions is a whole number from 1 to " + MAX_REDEMPTIONS + ".");
  }
  const note = typeof data.note === "string" ? data.note.trim().slice(0, 200) : "";
  for (let tries = 0; tries < 5; tries++) {
    const c = code || generateCode();
    const ref = codes().doc(c);
    const made = await db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      if (snap.exists) return false;
      t.set(ref, {
        code: c, note, maxRedemptions: max, redeemBy: ts(redeemBy), active: true,
        redemptions: 0, spent: 0, createdAt: ts(nowMs), createdBy: ADMIN_UID,
      });
      return true;
    });
    if (made) return { code: c };
    if (code) throw new HttpsError("already-exists", "The code " + c + " already exists.");
  }
  throw new HttpsError("internal", "Could not make a new code. Try again.");
}

// -> { codes: [{ code, note, active, redeemBy, createdAt, maxRedemptions,
//      redemptions, spent, open, lapsed }] }, newest first. open: redeemed,
// unused and not lapsed; lapsed: redeemed, never used, past 30 days.
async function listCodes(nowMs) {
  const [cSnap, crSnap] = await Promise.all([codes().get(), credits().get()]);
  const byCode = {};
  crSnap.docs.forEach((d) => {
    const c = d.data() || {};
    if (!c.code) return;
    const b = byCode[c.code] || (byCode[c.code] = { open: 0, lapsed: 0 });
    if (c.spentAt) return;
    if ((toMs(c.expiresAt) || 0) > nowMs) b.open++; else b.lapsed++;
  });
  const out = cSnap.docs.map((d) => {
    const c = d.data() || {};
    const b = byCode[d.id] || { open: 0, lapsed: 0 };
    return {
      code: d.id, note: c.note || "", active: c.active !== false,
      redeemBy: toMs(c.redeemBy), createdAt: toMs(c.createdAt),
      maxRedemptions: num(c.maxRedemptions) ? c.maxRedemptions : 0,
      redemptions: num(c.redemptions) ? c.redemptions : 0,
      spent: num(c.spent) ? c.spent : 0,
      open: b.open, lapsed: b.lapsed,
    };
  });
  out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return { codes: out };
}

// { code, active } -> { code, active }. Off: no new redemptions; credits
// already redeemed stay usable until they lapse.
async function setActive(data) {
  const code = normalizeCode(data.code);
  if (!code || typeof data.active !== "boolean") throw new HttpsError("invalid-argument", "Name a code and whether it is on.");
  const ref = codes().doc(code);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError("not-found", "No code " + code + ".");
  await ref.update({ active: data.active });
  return { code, active: data.active };
}

// ── Callables ────────────────────────────────────────────────────
function signedIn(request, what) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in to " + what + ".");
  return uid;
}

const redeemAccessCode = onCall({ cors: true }, async (request) => {
  const uid = signedIn(request, "use a code");
  return redeem(uid, (request.data || {}).code, Date.now());
});

const spendAccessCredit = onCall({ cors: true }, async (request) => {
  const uid = signedIn(request, "use your free report");
  return spend(uid, (request.data || {}).analysisId, Date.now());
});

const adminCreateAccessCode = onCall({ cors: true }, async (request) => {
  requireAdmin(request);
  return createCode(request.data || {}, Date.now());
});

const adminListAccessCodes = onCall({ cors: true }, async (request) => {
  requireAdmin(request);
  return listCodes(Date.now());
});

const adminSetAccessCodeActive = onCall({ cors: true }, async (request) => {
  requireAdmin(request);
  return setActive(request.data || {});
});

module.exports = {
  redeemAccessCode, spendAccessCredit,
  adminCreateAccessCode, adminListAccessCodes, adminSetAccessCodeActive,
  setFullAccessCheck, creditUnlocks,
  // for tests and index.js
  ADMIN_UID, CREDIT_DAYS, FAIL_LIMIT, FAIL_WINDOW_MS, GEN_LENGTH, NEW_CODE_MIN,
  normalizeCode, generateCode, canonicalAnalysis, fingerprintSavedDoc, fingerprintPayload, hasReport,
  redeem, spend, createCode, listCodes, setActive,
};
