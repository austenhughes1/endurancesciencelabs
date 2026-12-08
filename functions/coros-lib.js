// Pure helpers for the COROS link (no Firebase, no network): what COROS's MCP
// server answers, read into activity entries, FIT bytes and run docs. COROS
// answers in prose; the formats here are pinned in coros-lib.test.js and
// described in docs/coros.md.
"use strict";
const crypto = require("crypto");
const { dynamicsFromFitSession } = require("./garmin-lib");

// COROS sport codes for runs. Anything else is never downloaded.
const RUN_TYPES = { 100: "Running", 101: "Treadmill Running", 102: "Trail Running", 103: "Track Running" };
const RUN_CODES = Object.keys(RUN_TYPES).map(Number);

function pos(v) { return typeof v === "number" && isFinite(v) && v > 0 ? v : null; }

// An error with a kind the sync acts on: auth | busy | quota | progress | format | tool.
function corosError(kind, message) {
  const e = new Error(message);
  e.kind = kind;
  return e;
}

function jwtClaims(jwt) {
  try { return JSON.parse(Buffer.from(String(jwt).split(".")[1], "base64url").toString("utf8")) || {}; } catch (e) { return {}; }
}

// One key per COROS account, from the token reply: a hash of the id token's
// subject (or the access token's), so it is a safe doc id and the COROS id
// itself is not stored. "" when the reply names no user; the client's own id
// is not a user. The reply came straight from COROS over TLS, so the
// signature is not checked again.
function accountKey(tok, clientId) {
  for (const t of [tok && tok.id_token, tok && tok.access_token]) {
    const sub = t ? jwtClaims(t).sub : null;
    if (((typeof sub === "string" && sub) || Number.isSafeInteger(sub)) && String(sub) !== String(clientId)) {
      return crypto.createHash("sha256").update("coros:" + sub).digest("hex");
    }
  }
  return "";
}

// The JSON-RPC reply to request id, from a JSON or an event-stream body.
function rpcReply(contentType, body, id) {
  const parse = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };
  if (!/event-stream/i.test(String(contentType || ""))) return parse(body);
  for (const event of String(body).split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
    const m = data ? parse(data) : null;
    if (m && m.id === id) return m;
  }
  return null;
}

// A tool result's text. COROS wraps its prose in a JSON string.
function resultText(result) {
  const text = ((result && result.content) || []).filter((c) => c && c.type === "text").map((c) => String(c.text)).join("\n");
  if (!text.startsWith('"')) return text;
  try { return String(JSON.parse(text)); } catch (e) { return text; }
}

// COROS's error texts, some of which arrive as successful results. The quota
// wording is not documented, so it is matched loosely, on error replies only.
function errorKind(text) {
  if (/in progress/i.test(text)) return "progress";
  if (/quota|limit|exceed|too many|allowance/i.test(text)) return "quota";
  if (/temporarily unavailable|try again later/i.test(text)) return "busy";
  return "tool";
}

// An error reply for the log, with links, numbers and long opaque strings masked.
function maskText(text) {
  return String(text).replace(/https?:\/\/\S+/g, "<url>").replace(/[A-Za-z0-9_\-.]{24,}/g, "<masked>")
    .replace(/\d+/g, "#").replace(/\s+/g, " ").trim().slice(0, 160);
}

// The activities in a querySportRecords result:
//   1. Outdoor Run — 2026-10-22
//      Location: <the activity's name>
//      Time Window: startTimestamp=... | endTimestamp=...
//      LabelId: <18 digits> | SportType: 100
// Throws (kind "format") when any record can't be read: a run dropped here in
// silence would never arrive. The message holds counts only, no record text.
function parseRecords(text) {
  if (/temporarily unavailable|Tool call anomalies detected/i.test(text)) throw corosError("busy", "the activity list is unavailable");
  const declared = /\((\d+) records?\)/.exec(text);
  const blocks = text.split(/\n(?=\s*\d+\. .* — \d{4}-\d{2}-\d{2})/).slice(1);
  const entries = [];
  for (const b of blocks) {
    const id = /LabelId:\s*(\d+)/i.exec(b), sport = /SportType:\s*(\d+)/i.exec(b), start = /startTimestamp=(\d+)/.exec(b), end = /endTimestamp=(\d+)/.exec(b);
    if (!id || !sport) continue;
    const head = /^\s*\d+\. (.*?) — /.exec(b), name = /^\s*Location:[ \t]*(.*)$/m.exec(b);
    const title = name ? name[1].trim() : "";
    entries.push({
      labelId: id[1], sportType: Number(sport[1]),
      title: head && title === head[1].trim() ? "" : title.slice(0, 200),
      startMs: start ? Number(start[1]) * 1000 : null, endMs: end ? Number(end[1]) * 1000 : null,
      inProgress: /in progress/i.test(b.replace(/^\s*Location:.*$/m, "")),
    });
  }
  const want = declared ? Number(declared[1]) : blocks.length;
  if (entries.length !== want || (!declared && !blocks.length && !/^\s*No sport records found/i.test(text))) {
    throw corosError("format", `the activity list could not be read (${declared ? declared[1] : "?"} declared, ${blocks.length} found, ${entries.length} readable)`);
  }
  return entries;
}

// The FIT bytes in a downloadActivityFitFiles result: one embedded file.
function fitBytes(result) {
  const files = ((result && result.content) || []).filter((c) => c && c.type === "resource" && c.resource && typeof c.resource.blob === "string");
  if (files.length !== 1) {
    const text = resultText(result);
    throw corosError(files.length ? "format" : errorKind(text), `no single FIT file in the reply: ${maskText(text)}`);
  }
  const buf = Buffer.from(files[0].resource.blob, "base64");
  if (buf.length < 14 || buf.toString("latin1", 8, 12) !== ".FIT") throw corosError("format", "the file COROS sent is not a FIT file");
  return buf;
}

// One activity and its FIT session -> the run-doc shape the other importers
// write to users/{uid}/garminActivities. The session fields are mapped by the
// Garmin import's dynamicsFromFitSession, the twin of the .zip importer's.
function runDoc(entry, s) {
  const type = RUN_TYPES[entry.sportType];
  if (!type || !s) return null;
  const start = s.start_time ? new Date(s.start_time).getTime() : entry.startMs;
  if (!Number.isFinite(start) || start <= 0) return null;
  const distM = pos(s.total_distance);
  const spd = pos(s.avg_speed != null ? s.avg_speed : s.enhanced_avg_speed);
  return Object.assign({
    id: "coros_" + entry.labelId, type, title: entry.title, leverTitle: /lever/i.test(entry.title),
    ts: start, dateISO: new Date(start).toISOString(),
    distMi: distM == null ? null : distM / 1609.34,
    durSec: pos(s.total_timer_time != null ? s.total_timer_time : s.total_elapsed_time),
    avgHr: pos(s.avg_heart_rate), maxHr: pos(s.max_heart_rate),
    paceSec: spd ? 1609.34 / spd : null, gapSec: null,
    source: "coros",
  }, dynamicsFromFitSession(s));
}

module.exports = { RUN_CODES, corosError, accountKey, rpcReply, resultText, errorKind, maskText, parseRecords, fitBytes, runDoc };
