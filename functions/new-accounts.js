// ════════════════════════════════════════════════════════════════
// functions/new-accounts.js
//
// Manage Users' "Add user" (admin/users/add-user.js): the admin makes an
// email-and-password account for someone, with a temporary password the
// admin chooses, and can email them their sign-in details.
//
// adminCreateUser({ email, name, role, password, sendEmail })
//   Admin only. Refuses an email that already has an account: it never
//   changes anyone's password. Creates the Firebase Auth account, then
//   users/{uid} (which also runs onUserSignup, as any new users doc does),
//   with tempPassword: true. If the users doc can't be written the Auth
//   account is deleted again, so a retry starts clean. With sendEmail, it
//   emails the email address and the temporary password over SMTP (the
//   same mailbox as form-session.js and event-report.js).
//   -> { uid, email, name, role, emailed: sent | failed | not_configured | skipped }
//
// The password is never stored or logged here. users/{uid}.tempPassword
// makes shared/site.js ask the account's owner to choose their own
// password after they sign in with it; the owner's own write clears it.
// It is a reminder, not a security control.
//
// docs/admin-add-user.md. Tests: node functions/new-accounts.test.js
// ════════════════════════════════════════════════════════════════
"use strict";
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const formSession = require("./form-session");

const db = admin.firestore();

// The same uid as ADMIN_UID in index.js (new-accounts.test.js checks it).
const ADMIN_UID = "2z9Z3K5ZwShvadUuqZmwMv0s1Od2";
const SITE_URL = "https://endurancesciencelabs.com";
const FROM_NAME = "Endurance Science Labs";
const MAX_NAME = 80;
const MIN_PASSWORD = 8;     // Firebase takes 6; the page generates 14
const MAX_PASSWORD = 128;
const ROLES = ["athlete", "coach"];

// The nodemailer transport for formSession.smtpConfig's settings; index.js
// sets its smtpTransport, tests set a fake.
let makeTransport = () => { throw new Error("no SMTP transport set"); };
function setTransport(fn) { makeTransport = fn; }

function oneLine(s, max) {
  return String(s == null ? "" : s).replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max);
}

// The request, checked. Throws invalid-argument with a message for the form.
function checkInput(data) {
  data = data || {};
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  if (!formSession.isEmail(email)) throw new HttpsError("invalid-argument", "Enter the person's email address.");
  const name = oneLine(data.name, MAX_NAME);
  if (name.indexOf("@") !== -1) throw new HttpsError("invalid-argument", "Enter a name, not an email address, as the name.");
  const role = data.role == null || data.role === "" ? "athlete" : data.role;
  if (ROLES.indexOf(role) === -1) throw new HttpsError("invalid-argument", "Role must be athlete or coach.");
  const password = typeof data.password === "string" ? data.password : "";
  if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
    throw new HttpsError("invalid-argument", "The temporary password must be " + MIN_PASSWORD + " to " + MAX_PASSWORD + " characters.");
  }
  if (/\s/.test(password)) throw new HttpsError("invalid-argument", "The temporary password can't contain spaces.");
  return { email, name, role, password, sendEmail: data.sendEmail === true };
}

// users/{uid}: the fields the coaching page seeds on a first sign-in, the
// role the admin chose, where the account came from, and the reminder.
function newUserDoc(input, createdAt) {
  return {
    email: input.email,
    displayName: input.name || input.email.split("@")[0],
    role: input.role,
    coachUid: null,
    stravaConnected: false,
    raceDate: null,
    raceName: null,
    signupSource: "admin",
    tempPassword: true,
    createdAt,
  };
}

// Opens the sign-in form with the email filled in (shared/site.js
// handleSetupLink: for an account with a password, the email form in
// Sign in mode).
function signInUrl(email) {
  return SITE_URL + "/account/?setup=1&email=" + encodeURIComponent(email);
}

// The welcome email. opts: { name, email, password }
function welcomeEmail(opts) {
  const first = formSession.firstName(opts.name);
  const blocks = [
    first ? "Hi " + first + "," : "Hi there,",
    "We've set up an Endurance Science Labs account for you. Sign in with:",
    { br: [
      ["Email: ", { b: opts.email }],
      ["Temporary password: ", { b: opts.password }],
    ] },
    [{ a: signInUrl(opts.email), text: "Sign in to your account" }],
    "After you sign in, we'll ask you to choose your own password. If " + opts.email + " is a Google account, you can use Continue with Google instead, with no password needed.",
    "Questions, or didn't expect this? Reply to this email.",
    { br: ["Austen", "Endurance Science Labs", [{ a: SITE_URL, text: "endurancesciencelabs.com" }]] },
  ];
  return {
    subject: "Your Endurance Science Labs account",
    text: formSession.renderText(blocks),
    html: formSession.renderHtml(blocks),
  };
}

// "sent" | "failed" | "not_configured". Never logs the message itself.
async function sendWelcome(input, env, log) {
  log = log || console;
  const cfg = formSession.smtpConfig(env);
  if (!cfg) {
    log.warn("adminCreateUser: SMTP_USER / SMTP_PASS are not set: no email sent.");
    return "not_configured";
  }
  const m = welcomeEmail(input);
  try {
    await makeTransport(cfg).sendMail({
      from: { name: FROM_NAME, address: cfg.user }, to: input.email,
      subject: m.subject, text: m.text, html: m.html,
    });
    return "sent";
  } catch (e) {
    log.error("adminCreateUser: email failed:", e && e.message);
    return "failed";
  }
}

async function createUser(data, env, log) {
  log = log || console;
  const input = checkInput(data);

  try {
    await admin.auth().getUserByEmail(input.email);
    throw new HttpsError("already-exists", "An account already exists for " + input.email + ". Find it in the table.");
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    if (!e || e.code !== "auth/user-not-found") {
      log.error("adminCreateUser: lookup failed:", e && e.message);
      throw new HttpsError("internal", "Could not check for an existing account. Please try again.");
    }
  }

  let rec;
  try {
    rec = await admin.auth().createUser(Object.assign(
      { email: input.email, password: input.password, emailVerified: false },
      input.name ? { displayName: input.name } : {}));
  } catch (e) {
    const code = e && e.code;
    if (code === "auth/email-already-exists") {
      throw new HttpsError("already-exists", "An account already exists for " + input.email + ". Find it in the table.");
    }
    if (code === "auth/invalid-password") throw new HttpsError("invalid-argument", "Firebase refused that password. Try a longer one.");
    if (code === "auth/invalid-email") throw new HttpsError("invalid-argument", "Firebase refused that email address.");
    log.error("adminCreateUser: create failed:", code || (e && e.message));
    throw new HttpsError("internal", "Could not create the account. Please try again.");
  }

  try {
    await db.collection("users").doc(rec.uid).set(newUserDoc(input, admin.firestore.FieldValue.serverTimestamp()));
  } catch (e) {
    log.error("adminCreateUser: users doc failed:", e && e.message);
    try { await admin.auth().deleteUser(rec.uid); } catch (e2) {
      log.error("adminCreateUser: undo failed, delete the account by hand:", rec.uid, e2 && e2.message);
    }
    throw new HttpsError("internal", "Could not save the new account. Nothing was created; please try again.");
  }

  const emailed = input.sendEmail ? await sendWelcome(input, env, log) : "skipped";
  return { uid: rec.uid, email: input.email, name: input.name, role: input.role, emailed };
}

const adminCreateUser = onCall({ cors: true }, async (request) => {
  if (!request.auth || request.auth.uid !== ADMIN_UID) {
    throw new HttpsError("permission-denied", "Only the admin can add users.");
  }
  return createUser(request.data, process.env);
});

module.exports = {
  ADMIN_UID,
  MIN_PASSWORD,
  MAX_PASSWORD,
  setTransport,
  checkInput,
  newUserDoc,
  signInUrl,
  welcomeEmail,
  createUser,
  adminCreateUser,
};
