// ════════════════════════════════════════════════════════════════
// functions/runner-account.js
//
// The account behind an email a runner types on the admin's device: an
// event report (index.js sendEventReport) or a gear tester signup
// (gear-testers.js). Finds the Firebase Auth account for the email, or
// creates one with no password and no Google link, which nobody can sign
// in to until it is set up from the emailed link (event-report.js
// describes the setup panel). Creates the users doc if there is none; an
// existing doc is left as it is.
// Tests: node functions/event-report.test.js, node functions/gear-testers.test.js
// ════════════════════════════════════════════════════════════════
"use strict";
const { HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const eventReport = require("./event-report");

// The same uid as ADMIN_UID in index.js (gear-testers.test.js checks it).
const ADMIN_UID = "2z9Z3K5ZwShvadUuqZmwMv0s1Od2";

// opts: { email (cleaned), name, userDoc (written only if there is none),
// label (the callable, for the log) }
// -> { rec, newAccount, pending }; pending: no way to sign in yet.
async function ensureRunnerAccount(opts) {
  const { email, name, userDoc, label } = opts;
  let rec = null;
  let newAccount = false;
  try {
    rec = await admin.auth().getUserByEmail(email);
  } catch (e) {
    if (!e || e.code !== "auth/user-not-found") {
      console.error(label + ": account lookup failed:", e && e.message);
      throw new HttpsError("internal", "Could not look up the runner's account. Please try again.");
    }
  }
  if (!rec) {
    try {
      rec = await admin.auth().createUser(Object.assign({ email, emailVerified: false }, name ? { displayName: name } : {}));
      newAccount = true;
    } catch (e) {
      if (e && e.code === "auth/email-already-exists") {
        rec = await admin.auth().getUserByEmail(email); // made meanwhile
      } else {
        console.error(label + ": account create failed:", e && e.message);
        throw new HttpsError("internal", "Could not set up the runner's account. Please try again.");
      }
    }
  }
  if (rec.uid === ADMIN_UID) {
    throw new HttpsError("invalid-argument", "That is your own account's email. Enter the runner's email.");
  }
  if (rec.disabled) {
    throw new HttpsError("failed-precondition", "That email's account is disabled.");
  }
  try {
    await admin.firestore().collection("users").doc(rec.uid).create(userDoc);
  } catch (e) {
    if (!e || e.code !== 6) {
      console.error(label + ": users doc create failed:", e && e.message);
      throw new HttpsError("internal", "Could not set up the runner's account. Please try again.");
    }
  }
  return { rec, newAccount, pending: eventReport.isPendingAccount(rec) };
}

module.exports = { ADMIN_UID, ensureRunnerAccount };
