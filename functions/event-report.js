// ════════════════════════════════════════════════════════════════
// functions/event-report.js
//
// esFormLab at events: the coach (admin account) films a runner and runs
// the analysis on their own device; the runner types only their email.
// index.js sendEventReport then finds or creates the Firebase Auth
// account for that email (created with no password and no Google link:
// a "set-up pending" account), creates its users doc if missing, saves
// the session to it, renders the PDF and emails it with a link to
// finish setting up the account.
//
// Setting up: the link opens esFormLab's sign-in screen, whose setup
// panel (shared/site.js) offers Continue with Google (Firebase puts the
// Google sign-in on the same account) or a link to set a password
// (index.js accountSetup emails a Firebase password link). A pending
// account that tries a password sign-in gets the same panel instead of
// "wrong password".
//
// This file has no dependencies beyond Node's own: it checks input,
// builds the documents and the emails, and sends them. index.js does the
// Firestore and Auth calls and the rendering.
// Tests: node functions/event-report.test.js
// ════════════════════════════════════════════════════════════════
"use strict";

const crypto = require("crypto");
const formSession = require("./form-session");
const reportData = require("./esformlab-report-data");

const SITE_URL = "https://endurancesciencelabs.com";
const FROM_NAME = "Endurance Science Labs";
const MAX_NAME = 80;
const MAX_EVENT = 80;
// accountSetup sends at most one password link per account in this window.
const SETUP_RESEND_SEC = 60;

// Header- and title-safe text: no line breaks, trimmed, capped.
function oneLine(s, max) {
  return String(s == null ? "" : s).replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max || 120);
}

// The address as typed, trimmed and lower-cased, or "" when it isn't one.
function cleanEmail(s) {
  const e = typeof s === "string" ? s.trim().toLowerCase() : "";
  return formSession.isEmail(e) ? e : "";
}

// True for an account nobody can sign in to yet: no password, no Google,
// no other provider. These are the accounts sendEventReport makes.
function isPendingAccount(rec) {
  return !!rec && rec.disabled !== true && Array.isArray(rec.providerData) && rec.providerData.length === 0;
}

// The name on the PDF and in the greeting: what was typed, never an email.
function runnerName(typed) {
  const t = oneLine(typed, MAX_NAME);
  return t && t.indexOf("@") === -1 ? t : "";
}

function eventName(s) {
  return oneLine(s, MAX_EVENT);
}

// users/{uid} for a runner who has none yet: the same fields the coaching
// page seeds on a first sign-in, plus where the account came from.
function newUserDoc(email, name, event, createdAt) {
  const doc = {
    email,
    displayName: name || email.split("@")[0],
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

// Where the "finish setting up" link goes: esFormLab's sign-in screen, which
// opens its setup panel for this email (shared/site.js). Long-lived, unlike
// a Firebase password link (one hour).
function setupUrl(email) {
  return SITE_URL + "/esformlab/?setup=1&email=" + encodeURIComponent(email);
}

// The runner's email with the PDF. opts: { name, email, event, pending }
// pending: the account has no way to sign in yet, so the email links to setup.
function runnerEmail(opts) {
  opts = opts || {};
  const first = formSession.firstName(opts.name);
  const where = opts.event ? " at " + opts.event : "";
  const blocks = [
    first ? "Hi " + first + "," : "Hi there,",
    "Thanks for getting your running form analyzed with Endurance Science Labs" + where + ". Your report is attached as a PDF: what we found in your stride, why it matters, and the cues to work on.",
  ];
  if (opts.pending) {
    blocks.push(
      [{ b: "Your account is ready to set up." }, " We saved this analysis to an Endurance Science Labs account for " + opts.email + ". Finish setting it up to see it under My Sessions and to analyze future runs: sign in with Google, or set a password."],
      [{ a: setupUrl(opts.email), text: "Set up your account" }]
    );
  } else {
    blocks.push(["We saved this analysis to your Endurance Science Labs account (" + opts.email + "). Sign in at ",
      { a: SITE_URL + "/esformlab/", text: "endurancesciencelabs.com/esformlab" }, " to find it under My Sessions."]);
  }
  blocks.push(
    [{ b: "Want to go through it together?" }, " A one-on-one Running Form Analysis Session covers your report in detail, over a video call or in person in Broomfield, CO. Reply to this email with any questions."],
    "Didn't ask for this? You can ignore this email.",
    { br: ["Austen", "Endurance Science Labs", [{ a: SITE_URL, text: "endurancesciencelabs.com" }]] }
  );
  return {
    subject: "Your running form report from Endurance Science Labs",
    text: formSession.renderText(blocks),
    html: formSession.renderHtml(blocks),
  };
}

// The password link asked for from the setup panel. link: a Firebase password
// link (expires in an hour).
function setupLinkEmail(email, link) {
  const blocks = [
    "Hi there,",
    "Here is the link to set a password for your Endurance Science Labs account (" + email + "):",
    [{ a: link, text: "Set your password" }],
    "The link works for one hour. After you set your password, sign in at endurancesciencelabs.com with your email and that password. You can also sign in with Google using this email instead, with no password needed.",
    "Didn't ask for this? You can ignore this email.",
    { br: ["Endurance Science Labs", [{ a: SITE_URL, text: "endurancesciencelabs.com" }]] },
  ];
  return {
    subject: "Set your Endurance Science Labs password",
    text: formSession.renderText(blocks),
    html: formSession.renderHtml(blocks),
  };
}

// The id of the doc that holds accountSetup's throttle for an email
// (setupLinks/{id}): a SHA-256 of the cleaned address, so the doc exists
// whether or not the account has a users doc, and holds no address in plain text.
function setupLinkKey(email) {
  return crypto.createHash("sha256").update("setup:" + cleanEmail(email)).digest("hex");
}

// True when a link was sent for this account under SETUP_RESEND_SEC ago.
// sentAt: setupLinks/{id} sentAt (Timestamp, seconds or missing).
function setupLinkThrottled(sentAt, nowSec) {
  const s = sentAt && typeof sentAt.seconds === "number" ? sentAt.seconds : (typeof sentAt === "number" ? sentAt : null);
  return s !== null && nowSec - s < SETUP_RESEND_SEC;
}

// Sends one email. transport: anything with sendMail(msg) -> Promise (a
// nodemailer transport). Returns "sent" or "failed".
async function sendMail(transport, cfg, to, m, attachments, log) {
  log = log || console;
  try {
    const msg = { from: { name: FROM_NAME, address: cfg.user }, to, subject: m.subject, text: m.text, html: m.html };
    if (attachments) msg.attachments = attachments;
    await transport.sendMail(msg);
    return "sent";
  } catch (e) {
    log.error("Event report: email failed:", e && e.message);
    return "failed";
  }
}

// The runner's email with the PDF attached. Returns "sent" or "failed".
function sendRunnerEmail(transport, cfg, opts, pdf, filename, log) {
  return sendMail(transport, cfg, opts.email, runnerEmail(opts),
    [{ filename, content: pdf, contentType: "application/pdf" }], log);
}

function sendSetupLinkEmail(transport, cfg, email, link, log) {
  return sendMail(transport, cfg, email, setupLinkEmail(email, link), null, log);
}

module.exports = {
  SETUP_RESEND_SEC,
  cleanEmail,
  isPendingAccount,
  runnerName,
  eventName,
  newUserDoc,
  analysisDoc,
  pdfFilename,
  setupUrl,
  runnerEmail,
  setupLinkEmail,
  setupLinkKey,
  setupLinkThrottled,
  sendRunnerEmail,
  sendSetupLinkEmail,
};
