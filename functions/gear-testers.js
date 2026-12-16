// ════════════════════════════════════════════════════════════════
// functions/gear-testers.js
//
// Gear tester signup for the TBR foot pods and Garmin app
// (docs/gear-testers.md). On the admin's device (/admin/testers/) a runner
// gives their email, watch and average weekly running. submitGearTester
// makes them an account the way an event report does (runner-account.js),
// keeps the answers in gearTesters/{uid}, and sends one of two emails: the
// watch qualifies and here is what we need, or it doesn't and here is a
// shockwave coupon. Both have the link to set up the account.
//
// Who qualifies: gear-tester-watches.js, the list the page's menu uses.
// gearTesters has no rule of its own: the rules deny every client anything
// they don't name, and the admin reads the list with adminListGearTesters.
// Tests: node functions/gear-testers.test.js
// ════════════════════════════════════════════════════════════════
"use strict";
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const formSession = require("./form-session");
const eventReport = require("./event-report");
const watches = require("./gear-tester-watches");
const { ADMIN_UID, ensureRunnerAccount } = require("./runner-account");

const db = admin.firestore();

const SITE_URL = "https://endurancesciencelabs.com";
const FROM_NAME = "Endurance Science Labs";
const CONTACT_EMAIL = "austen@endurancesciencelabs.com";
// A Stripe promotion code: 20% off once, only for the Shockwave + EMTT
// session. Changing or ending it happens in Stripe; change this text to match.
const COUPON = "COATHLETE20";
const COUPON_PERCENT = 20;
const KM_PER_MILE = 1.609344;
const MAX_WEEKLY = { mi: 300, km: 480 };

// index.js passes its smtpTransport; tests pass their own.
let makeTransport = null;
function setTransport(fn) { makeTransport = fn; }

// The survey's answers, checked, or an HttpsError that says what to fix.
function checkInput(data) {
  data = data || {};
  const email = eventReport.cleanEmail(data.email);
  if (!email) throw new HttpsError("invalid-argument", "Enter a valid email address.");
  const watch = watches.find(data.watch);
  if (!watch) throw new HttpsError("invalid-argument", "Choose a watch, or Other.");
  const unit = data.unit === "km" ? "km" : "mi";
  const weekly = data.weekly;
  if (typeof weekly !== "number" || !isFinite(weekly) || weekly < 0 || weekly > MAX_WEEKLY[unit]) {
    throw new HttpsError("invalid-argument", "Enter an average weekly distance from 0 to " + MAX_WEEKLY[unit] + " " + unit + ".");
  }
  return { email, watch, weekly: Math.round(weekly * 10) / 10, unit };
}

function weeklyMiles(weekly, unit) {
  return Math.round((unit === "km" ? weekly / KM_PER_MILE : weekly) * 10) / 10;
}

// The sign-in screen's setup panel for this email (shared/site.js), on the
// account page.
function setupUrl(email) {
  return SITE_URL + "/account/?setup=1&email=" + encodeURIComponent(email);
}

function accountBlocks(opts) {
  if (opts.pending) {
    return [
      [{ b: "Activate your account." }, " We set up an Endurance Science Labs account for " + opts.email + ". To finish, sign in with Google or set a password."],
      [{ a: setupUrl(opts.email), text: "Activate your account" }],
    ];
  }
  return [["You already have an Endurance Science Labs account for " + opts.email + ". Sign in at ",
    { a: SITE_URL + "/account/", text: "endurancesciencelabs.com/account" }, "."]];
}

const SIGN_OFF = [
  "Didn't sign up for this? You can ignore this email.",
  { br: ["Austen", "Endurance Science Labs", [{ a: SITE_URL, text: "endurancesciencelabs.com" }]] },
];

function render(subject, blocks) {
  return { subject, text: formSession.renderText(blocks), html: formSession.renderHtml(blocks, { logo: true }) };
}

// Their watch qualifies. opts: { email, watchName, pending }
function testerEmail(opts) {
  return render("You're in! Here's how to get your foot pods and Garmin app from Endurance Science Labs", [
    "Hi there,",
    "Thanks for signing up. Your watch (" + opts.watchName + ") qualifies, and we'd like you to be a gear tester for our Endurance Science Labs foot pods.",
    [{ b: "What we need from you:" }],
    { br: [
      "• 10 runs with the pods over the next 2 to 3 weeks",
      "• Preferably 2 or more of those runs as workouts, such as intervals or a tempo run",
    ] },
    [{ b: "What you get as a tester:" }],
    { br: [
      "• A free shockwave therapy session in Broomfield, CO",
      "• $100 off an in-person Running Form Analysis Session: $50 instead of $150",
      "• 1 month free of esFormLab, our running form analysis app",
      "• Your first month free when you sign up for coaching",
    ] },
    "To use any of these, email us at " + CONTACT_EMAIL + " before you book or pay, and we'll set it up.",
    [{ b: "What happens next:" }, " We'll reach out to coordinate a meeting to set up your watch and pods. You can also reach out to us at " + CONTACT_EMAIL + "."],
    ...accountBlocks(opts),
    ...SIGN_OFF,
  ]);
}

// Their watch doesn't. opts: { email, pending }
function couponEmail(opts) {
  return render("Your gear tester signup, and " + COUPON_PERCENT + "% off shockwave", [
    "Hi there,",
    "Thanks for signing up to test our running pods. Unfortunately, your watch model doesn't qualify: the pods' app only runs on certain Garmin watches.",
    [{ b: "Here's " + COUPON_PERCENT + "% off shockwave instead." }, " Enter the code ", { b: COUPON }, " at checkout for " + COUPON_PERCENT + "% off a Shockwave + EMTT session with us in Broomfield, CO."],
    [{ a: SITE_URL + "/shockwave/", text: "See how it works and book" }],
    ...accountBlocks(opts),
    "Questions? Reply to this email.",
    ...SIGN_OFF,
  ]);
}

// "sent" | "failed" | "not_configured"
async function sendSignupEmail(opts, env) {
  const cfg = formSession.smtpConfig(env);
  if (!cfg) {
    console.warn("submitGearTester: SMTP_USER / SMTP_PASS are not set: no email sent.");
    return "not_configured";
  }
  const m = opts.qualifies ? testerEmail(opts) : couponEmail(opts);
  try {
    await makeTransport(cfg).sendMail({
      from: { name: FROM_NAME, address: cfg.user }, to: opts.email,
      subject: m.subject, text: m.text, html: m.html,
    });
    return "sent";
  } catch (e) {
    console.error("submitGearTester: email failed:", e && e.message);
    return "failed";
  }
}

// Signing up again with the same email replaces the answers and sends the
// email again (the list's Send again does the same).
async function submit(data, env) {
  const input = checkInput(data);
  const now = admin.firestore.FieldValue.serverTimestamp();
  const { rec, newAccount, pending } = await ensureRunnerAccount({
    email: input.email,
    name: "",
    userDoc: Object.assign(eventReport.newUserDoc(input.email, "", "", now), { signupSource: "gear-tester" }),
    label: "submitGearTester",
  });

  const ref = db.collection("gearTesters").doc(rec.uid);
  const { watch } = input;
  try {
    const before = await ref.get();
    await ref.set(Object.assign({
      email: input.email,
      watch: watch.id,
      watchName: watch.name,
      build: watch.build,
      qualifies: watch.qualifies,
      weekly: input.weekly,
      unit: input.unit,
      weeklyMiles: weeklyMiles(input.weekly, input.unit),
      emailed: "sending",
      updatedAt: now,
    }, before.exists ? {} : { createdAt: now }), { merge: true });
  } catch (e) {
    console.error("submitGearTester: save failed:", e && e.message);
    throw new HttpsError("internal", "Could not save the signup. Please try again.");
  }

  const emailed = await sendSignupEmail({ email: input.email, watchName: watch.name, qualifies: watch.qualifies, pending }, env);
  try {
    await ref.update({ emailed });
  } catch (e) {
    // The signup and the email are done; only the list's email status is stale.
    console.error("submitGearTester: email status not saved:", e && e.message);
  }
  return { email: input.email, qualifies: watch.qualifies, watchName: watch.name, newAccount, pending, emailed };
}

function toMs(v) { return v && typeof v.toMillis === "function" ? v.toMillis() : null; }

// Every signup, newest first.
async function list() {
  const snap = await db.collection("gearTesters").get();
  const testers = snap.docs.map((d) => {
    const t = d.data();
    return {
      email: t.email, watch: t.watch, watchName: t.watchName, build: t.build, qualifies: t.qualifies === true,
      weekly: t.weekly, unit: t.unit, weeklyMiles: t.weeklyMiles, emailed: t.emailed, createdAt: toMs(t.createdAt),
    };
  });
  testers.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return { testers };
}

function requireAdmin(request) {
  if (!request.auth || request.auth.uid !== ADMIN_UID) {
    throw new HttpsError("permission-denied", "Only the admin can do this.");
  }
}

const submitGearTester = onCall({ cors: true }, async (request) => {
  requireAdmin(request);
  return submit(request.data, process.env);
});

const adminListGearTesters = onCall({ cors: true }, async (request) => {
  requireAdmin(request);
  return list();
});

module.exports = {
  submitGearTester, adminListGearTesters,
  setTransport,
  // for tests
  ADMIN_UID, COUPON, MAX_WEEKLY,
  checkInput, weeklyMiles, setupUrl, testerEmail, couponEmail, submit, list,
};
