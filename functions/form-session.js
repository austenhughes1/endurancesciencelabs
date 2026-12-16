// ════════════════════════════════════════════════════════════════
// functions/form-session.js
//
// The one-on-one Running Form Analysis Session (Stripe product
// prod_VjsG8GwWYQLgPU, $150 one-time). When its payment succeeds,
// index.js (onFormSessionPayment) sends two emails over SMTP: one to
// the buyer with the next steps, one to the coach with the buyer's
// details. Scheduling happens by email reply; there is no booking page.
//
// This file has no dependencies: it builds the emails and reads the
// SMTP settings. index.js does the Firestore reads and the sending.
// Tests: node functions/form-session.test.js
//
// SMTP settings (functions/.env, like the other secrets):
//   SMTP_USER   the mailbox that sends, e.g. the site's contact address
//   SMTP_PASS   its app password (Zoho: Account Security >
//               Application-Specific Passwords)
//   SMTP_HOST   default smtppro.zoho.com (Zoho paid plans); free Zoho
//               plans use smtp.zoho.com
//   SMTP_PORT   default 465 (SSL); 587 uses STARTTLS
//   FORM_SESSION_NOTIFY_TO  where the coach's copy goes; default SMTP_USER
// With SMTP_USER or SMTP_PASS unset nothing is sent (the admin bell
// item is still written), so this is safe to deploy before the mailbox
// is set up.
// ════════════════════════════════════════════════════════════════
"use strict";

// Keep in sync with FORM_SESSION_PRICE_ID in shared/site.js.
const FORM_SESSION_PRICE_ID = "price_1UiOWEIFO8pppwnFi0zLeJyX";
const FORM_SESSION_PRODUCT_ID = "prod_VjsG8GwWYQLgPU";
const SESSION_NAME = "Running Form Analysis Session";
const SITE_URL = "https://endurancesciencelabs.com";
const FROM_NAME = "Endurance Science Labs";

// SMTP settings from the environment, or null when sending is not set up.
// event-report.js (the event report email) uses the same mailbox.
function smtpConfig(env) {
  env = env || {};
  const user = String(env.SMTP_USER || "").trim();
  const pass = String(env.SMTP_PASS || "");
  if (!user || !pass) return null;
  const port = Number(env.SMTP_PORT) || 465;
  return {
    host: String(env.SMTP_HOST || "").trim() || "smtppro.zoho.com",
    port,
    secure: port === 465,
    user,
    pass,
    notifyTo: String(env.FORM_SESSION_NOTIFY_TO || "").trim() || user,
  };
}

// True when a payment doc is a succeeded payment for the session.
// priceIds: the doc's price ids (index.js extractPriceIds).
function isFormSessionPayment(payment, priceIds) {
  return !!payment && payment.status === "succeeded" &&
    Array.isArray(priceIds) && priceIds.indexOf(FORM_SESSION_PRICE_ID) !== -1;
}

// A plausible single address (no display names, no header breaks).
function isEmail(s) {
  return typeof s === "string" && s.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(s);
}

// Header-safe text: no line breaks, trimmed, capped.
function oneLine(s, max) {
  return String(s == null ? "" : s).replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max || 120);
}

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  })[c]);
}

// First name for the greeting; never an email address.
function firstName(displayName) {
  const n = oneLine(displayName, 80);
  if (!n || n.indexOf("@") !== -1) return "";
  return n.split(" ")[0];
}

// Cents -> "$150.00" (USD) or "150.00 EUR".
function formatAmount(cents, currency) {
  if (typeof cents !== "number" || !isFinite(cents) || cents < 0) return "";
  const cur = String(currency || "usd").toUpperCase();
  const v = (cents / 100).toFixed(2);
  return cur === "USD" ? "$" + v : v + " " + cur;
}

// Firestore Timestamp / seconds / Date -> "Dec 2, 2026, 3:14 PM MST" (Mountain time).
function formatPaidAt(v) {
  let d = null;
  if (v && typeof v.toDate === "function") d = v.toDate();
  else if (typeof v === "number") d = new Date(v * 1000);
  else if (v instanceof Date) d = v;
  if (!d || isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
    timeZone: "America/Denver", timeZoneName: "short",
  }).format(d);
}

// Plain-text paragraphs -> a small, inline-styled HTML email. Each
// paragraph is an array of parts: strings (escaped) or {b: text},
// {a: href, text}, or {ol: [items]} on its own. opts.logo puts the logo on
// top, loaded from the live site: images/email-logo.png, on white so it still
// reads in a dark inbox.
const LOGO_HTML = "<p style=\"margin:0 0 24px\"><a href=\"https://endurancesciencelabs.com\">" +
  "<img src=\"https://endurancesciencelabs.com/images/email-logo.png\" width=\"220\" height=\"68\" alt=\"Endurance Science Labs\"" +
  " style=\"display:block;border:0;width:220px;height:68px\"></a></p>\n";

function renderHtml(blocks, opts) {
  const part = (p) => {
    if (typeof p === "string") return esc(p);
    if (p && p.b != null) return "<strong>" + esc(p.b) + "</strong>";
    if (p && p.a) return "<a href=\"" + esc(p.a) + "\" style=\"color:#0b7f71\">" + esc(p.text || p.a) + "</a>";
    return "";
  };
  const body = blocks.map((b) => {
    if (b && b.ol) {
      return "<ol style=\"margin:0 0 16px;padding-left:22px\">" +
        b.ol.map((li) => "<li style=\"margin:0 0 6px\">" + [].concat(li).map(part).join("") + "</li>").join("") + "</ol>";
    }
    if (b && b.br) {
      return "<p style=\"margin:0 0 16px\">" + b.br.map((line) => [].concat(line).map(part).join("")).join("<br>") + "</p>";
    }
    return "<p style=\"margin:0 0 16px\">" + [].concat(b).map(part).join("") + "</p>";
  }).join("\n");
  return "<!DOCTYPE html><html><body style=\"margin:0;padding:24px 16px;background:#ffffff\">" +
    "<div style=\"max-width:560px;margin:0 auto;font:15px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1a1d24\">\n" +
    (opts && opts.logo ? LOGO_HTML : "") + body + "\n</div></body></html>";
}

function renderText(blocks) {
  const part = (p) => {
    if (typeof p === "string") return p;
    if (p && p.b != null) return String(p.b);
    if (p && p.a) return p.text && p.text !== p.a ? p.text + " (" + p.a + ")" : p.a;
    return "";
  };
  return blocks.map((b) => {
    if (b && b.ol) return b.ol.map((li, i) => (i + 1) + ". " + [].concat(li).map(part).join("")).join("\n");
    if (b && b.br) return b.br.map((line) => [].concat(line).map(part).join("")).join("\n");
    return [].concat(b).map(part).join("");
  }).join("\n\n") + "\n";
}

// The buyer's email: thanks, what we need from them to schedule, clips.
//   buyer: { name, email }; payment: { amount, currency }
function buyerEmail(buyer, payment) {
  const first = firstName(buyer && buyer.name);
  const amount = formatAmount(payment && payment.amount, payment && payment.currency);
  const blocks = [
    first ? "Hi " + first + "," : "Hi there,",
    "Thanks for booking a one-on-one " + SESSION_NAME + " with Endurance Science Labs." +
      (amount ? " Your payment of " + amount + " went through." : " Your payment went through."),
    [{ b: "Next step: pick a time." }, " Reply to this email with:"],
    { ol: [
      "Video call or in person in Broomfield, CO",
      "Two or three days and times that work for you, with your time zone",
      "Anything we should know: your goals, a current or past injury, or what you've noticed in your stride",
    ] },
    "We'll reply within one business day to confirm your session.",
    [{ b: "Already have running clips?" }, " Attach them or send a link. A few seconds of steady running filmed from the side and from behind is ideal. No clips yet? That's fine: we'll tell you how to film them, or film them together in person."],
    "Questions, or need to reschedule? Just reply to this email.",
    { br: ["Austen", "Endurance Science Labs", [{ a: SITE_URL, text: "endurancesciencelabs.com" }]] },
  ];
  return {
    subject: "Your running form analysis session: next steps",
    text: renderText(blocks),
    html: renderHtml(blocks),
  };
}

// The coach's email: who paid, how to reach them, the Stripe payment.
//   buyer: { name, email, uid }; payment: { id, amount, currency, created }
function ownerEmail(buyer, payment) {
  buyer = buyer || {};
  payment = payment || {};
  const name = oneLine(buyer.name, 80);
  const email = isEmail(buyer.email) ? buyer.email : "";
  const who = name || email || "Someone";
  const amount = formatAmount(payment.amount, payment.currency);
  const paidAt = formatPaidAt(payment.created);
  const payId = oneLine(payment.id, 80);
  const blocks = [
    [{ b: who }, email && name ? " (" + email + ")" : "", " just paid for a " + SESSION_NAME + "."],
    { br: [
      "Amount: " + (amount || "unknown"),
      "Paid: " + (paidAt || "unknown"),
      ["Buyer email: ", email || "not on file (find them in Stripe)"],
      payId ? ["Stripe payment: ", { a: "https://dashboard.stripe.com/payments/" + encodeURIComponent(payId), text: payId }] : "Stripe payment: unknown",
      "ESL account: " + (oneLine(buyer.uid, 128) || "unknown"),
    ] },
    email
      ? "They were emailed to reply with video call or in person, a few times that work, and their goals or injuries. Reply to this email to write to them directly."
      : "They have no email on file, so they did not get the next-steps email. Reach them through the email on their Stripe payment.",
  ];
  return {
    subject: "New form analysis session: " + oneLine(who, 80) + (amount ? " (" + amount + ")" : ""),
    text: renderText(blocks),
    html: renderHtml(blocks),
    replyTo: email || undefined,
  };
}

// Send both emails. transport: anything with sendMail(msg) -> Promise
// (a nodemailer transport). Returns { buyer, owner }, each "sent",
// "failed" or "skipped" (the buyer has no email on file). One failing
// does not stop the other.
async function sendSessionEmails(transport, cfg, buyer, payment, log) {
  log = log || console;
  const from = { name: FROM_NAME, address: cfg.user };
  const result = { buyer: "skipped", owner: "failed" };
  if (isEmail(buyer && buyer.email)) {
    const m = buyerEmail(buyer, payment);
    try {
      // Replies go to the sending mailbox (From), where scheduling happens.
      await transport.sendMail({ from, to: buyer.email, subject: m.subject, text: m.text, html: m.html });
      result.buyer = "sent";
    } catch (e) {
      result.buyer = "failed";
      log.error("Form session: buyer email failed:", e && e.message);
    }
  }
  const o = ownerEmail(buyer, payment);
  try {
    await transport.sendMail({ from, to: cfg.notifyTo, replyTo: o.replyTo, subject: o.subject, text: o.text, html: o.html });
    result.owner = "sent";
  } catch (e) {
    log.error("Form session: owner email failed:", e && e.message);
  }
  return result;
}

module.exports = {
  FORM_SESSION_PRICE_ID,
  FORM_SESSION_PRODUCT_ID,
  smtpConfig,
  isFormSessionPayment,
  isEmail,
  firstName,
  formatAmount,
  formatPaidAt,
  renderHtml,
  renderText,
  buyerEmail,
  ownerEmail,
  sendSessionEmails,
};
