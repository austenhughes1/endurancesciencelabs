// ════════════════════════════════════════════════════════════════
// functions/event-report.js
//
// esFormLab at events: the coach (admin account) films a runner, runs
// the analysis on their own device, and the runner signs in there
// (Google or email and password) to get the report. index.js
// (sendEventReport) then creates the runner's users doc if it is
// missing, saves the analysis to their account, renders the PDF and
// emails it to them. The page signs the runner out straight after.
//
// This file has no dependencies: it checks the runner's sign-in, builds
// the documents and the email, and sends it. index.js does the
// Firestore and Auth calls and the rendering.
// Tests: node functions/event-report.test.js
// ════════════════════════════════════════════════════════════════
"use strict";

const formSession = require("./form-session");
const reportData = require("./esformlab-report-data");

const SITE_URL = "https://endurancesciencelabs.com";
const FROM_NAME = "Endurance Science Labs";
// The runner's sign-in must be this recent: the page sends the token right
// after they sign in, so an older one is a token kept or replayed.
const FRESH_SIGNIN_SEC = 15 * 60;
const MAX_NAME = 80;
const MAX_EVENT = 80;

// Header- and title-safe text: no line breaks, trimmed, capped.
function oneLine(s, max) {
  return String(s == null ? "" : s).replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max || 120);
}

// The runner from their decoded ID token (admin.auth().verifyIdToken).
// Returns { ok: true, uid, email, name, provider } or { ok: false, code, message }.
function checkRunnerToken(decoded, nowSec, adminUid) {
  if (!decoded || typeof decoded.uid !== "string" || !decoded.uid) {
    return { ok: false, code: "unauthenticated", message: "The runner's sign-in could not be read. Ask them to sign in again." };
  }
  if (decoded.uid === adminUid) {
    return { ok: false, code: "invalid-argument", message: "That is your own account. Sign the runner in with their account." };
  }
  const email = typeof decoded.email === "string" ? decoded.email.trim().toLowerCase() : "";
  if (!formSession.isEmail(email)) {
    return { ok: false, code: "failed-precondition", message: "The runner's account has no email address, so the report can't be sent." };
  }
  const authTime = typeof decoded.auth_time === "number" ? decoded.auth_time : null;
  if (authTime === null || nowSec - authTime > FRESH_SIGNIN_SEC) {
    return { ok: false, code: "unauthenticated", message: "The runner's sign-in is too old. Ask them to sign in again." };
  }
  const provider = decoded.firebase && typeof decoded.firebase.sign_in_provider === "string" ? decoded.firebase.sign_in_provider : "";
  return { ok: true, uid: decoded.uid, email, name: oneLine(decoded.name, MAX_NAME), provider };
}

// The name on the PDF and in the greeting: what the coach typed, else the
// account's name, else nothing (never the email address).
function runnerName(typed, tokenName) {
  const t = oneLine(typed, MAX_NAME);
  if (t && t.indexOf("@") === -1) return t;
  const n = oneLine(tokenName, MAX_NAME);
  return n && n.indexOf("@") === -1 ? n : "";
}

function eventName(s) {
  return oneLine(s, MAX_EVENT);
}

// users/{uid} for a runner who has none yet: the same fields the coaching
// page seeds on a first sign-in, plus where the account came from.
function newUserDoc(runner, name, event, createdAt) {
  const doc = {
    email: runner.email,
    displayName: name || runner.email.split("@")[0],
    role: "athlete",
    coachUid: null,
    stravaConnected: false,
    raceDate: null,
    raceName: null,
    signupSource: "esformlab-event",
    createdAt,
  };
  if (event) doc.signupEvent = event;
  return doc;
}

// users/{uid}/analyses doc, in the shape the page saves (eflBuildAnalysisDoc)
// and cleaned the way the page cleans saved docs on load.
function analysisDoc(input, createdAt) {
  return {
    name: input.event ? input.event : "Running form analysis",
    date: input.date,
    createdAt,
    sex: input.sex === "male" || input.sex === "female" ? input.sex : null,
    noFront: input.noFront === true,
    phases: reportData.cleanSavedPhases(input.savedPhases) || {},
    issues: reportData.cleanIssues(input.issues),
    source: "event",
  };
}

// "jane-doe" for the attachment name.
function slug(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
}

function pdfFilename(name, date) {
  const s = slug(name);
  return "esformlab-report-" + s + (s ? "-" : "") + date + ".pdf";
}

// The runner's email. opts: { name, email, event, newAccount, provider }
function runnerEmail(opts) {
  opts = opts || {};
  const first = formSession.firstName(opts.name);
  const where = opts.event ? " at " + opts.event : "";
  const howToSignIn = opts.provider === "google.com"
    ? "Sign in with Google using " + opts.email
    : "Sign in with " + opts.email + " and the password you chose";
  const blocks = [
    first ? "Hi " + first + "," : "Hi there,",
    "Thanks for getting your running form analyzed with Endurance Science Labs" + where + ". Your report is attached as a PDF: what we found in your stride, why it matters, and the cues to work on.",
    opts.newAccount
      ? [{ b: "Your account is set up." }, " We saved this analysis to your new Endurance Science Labs account. " + howToSignIn + " at ",
        { a: SITE_URL + "/esformlab/", text: "endurancesciencelabs.com/esformlab" }, " to find it under My Sessions."]
      : ["We saved this analysis to your Endurance Science Labs account. " + howToSignIn + " at ",
        { a: SITE_URL + "/esformlab/", text: "endurancesciencelabs.com/esformlab" }, " to find it under My Sessions."],
    [{ b: "Want to go through it together?" }, " A one-on-one Running Form Analysis Session covers your report in detail, over a video call or in person in Broomfield, CO. Reply to this email with any questions."],
    { br: ["Austen", "Endurance Science Labs", [{ a: SITE_URL, text: "endurancesciencelabs.com" }]] },
  ];
  return {
    subject: "Your running form report from Endurance Science Labs",
    text: formSession.renderText(blocks),
    html: formSession.renderHtml(blocks),
  };
}

// Sends the runner's email with the PDF attached. transport: anything with
// sendMail(msg) -> Promise (a nodemailer transport). Returns "sent" or "failed".
async function sendRunnerEmail(transport, cfg, opts, pdf, filename, log) {
  log = log || console;
  const m = runnerEmail(opts);
  try {
    await transport.sendMail({
      from: { name: FROM_NAME, address: cfg.user },
      to: opts.email,
      subject: m.subject,
      text: m.text,
      html: m.html,
      attachments: [{ filename, content: pdf, contentType: "application/pdf" }],
    });
    return "sent";
  } catch (e) {
    log.error("Event report: email failed:", e && e.message);
    return "failed";
  }
}

module.exports = {
  FRESH_SIGNIN_SEC,
  checkRunnerToken,
  runnerName,
  eventName,
  newUserDoc,
  analysisDoc,
  pdfFilename,
  runnerEmail,
  sendRunnerEmail,
};
