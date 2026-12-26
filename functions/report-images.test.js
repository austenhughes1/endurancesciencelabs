// ════════════════════════════════════════════════════════════════
// functions/report-images.test.js
//
// The phase frames a PDF request may carry (functions/report-images.js,
// used by parseReportInput in index.js): only real JPEGs of a sane size,
// under the phase keys the PDF draws. A PNG, GIF or BMP labelled
// image/jpeg, a JPEG header with huge dimensions, loose base64 and
// unknown keys are left out. When jspdf is installed in functions/,
// jsPDF must read every frame that passes as a JPEG of the same size.
// Plain node, no npm install needed for the rest:
//
//   node functions/report-images.test.js
//
// Every image here is made up: flat grey, built below.
// ════════════════════════════════════════════════════════════════
"use strict";
const zlib = require("zlib");
const ri = require("./report-images");

let failures = 0, checks = 0;
function eq(label, got, want) {
  checks++;
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failures++; console.log("  FAIL " + label + ": got " + a + ", want " + b); }
}
function ok(label, cond, info) {
  checks++;
  if (!cond) { failures++; console.log("  FAIL " + label + (info !== undefined ? ": " + JSON.stringify(info) : "")); }
}

// A flat grey JPEG, w x h, that decoders read: one quantisation table, one
// Huffman code per table, every block "no change, end of block". opts.sof
// sets the frame marker, opts.comps the colour components (1 or 3),
// opts.data replaces the scan data (a header with almost no data).
function makeJpeg(w, h, opts) {
  opts = opts || {};
  const comps = opts.comps || 3, sof = opts.sof == null ? 0xC0 : opts.sof;
  const seg = (m, body) => Buffer.concat([Buffer.from([0xFF, m, (body.length + 2) >> 8, (body.length + 2) & 255]), Buffer.from(body)]);
  const dht = (cls) => seg(0xC4, [cls, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const compSpec = [], scanSpec = [];
  for (let c = 1; c <= comps; c++) { compSpec.push(c, 0x11, 0); scanSpec.push(c, 0); }
  let data = opts.data;
  if (!data) {
    const bits = Math.ceil(w / 8) * Math.ceil(h / 8) * comps * 2, n = Math.ceil(bits / 8);
    data = Buffer.alloc(n, 0);
    if (n * 8 > bits) data[n - 1] = (1 << (n * 8 - bits)) - 1;
  }
  return Buffer.concat([
    Buffer.from([0xFF, 0xD8]),
    seg(0xE0, [0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    seg(0xDB, [0].concat(new Array(64).fill(1))),
    seg(sof, [8, h >> 8, h & 255, w >> 8, w & 255, comps].concat(compSpec)),
    dht(0x00), dht(0x10),
    seg(0xDA, [comps].concat(scanSpec, [0, 63, 0])),
    data, Buffer.from([0xFF, 0xD9]),
  ]);
}
// A flat grey PNG, w x h, RGB: deflate shrinks it about a thousand times.
function makePng(w, h) {
  const crcTable = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  const crc = (b) => { let c = 0xFFFFFFFF; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (type, body) => {
    const t = Buffer.concat([Buffer.from(type, "latin1"), body]);
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(t));
    return Buffer.concat([len, t, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + w * 3, 128); row[0] = 0;
  const raw = Buffer.alloc(row.length * h);
  for (let y = 0; y < h; y++) row.copy(raw, y * row.length);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
// A GIF89a header for a w x h single-colour image with only clear and end codes.
function makeGif(w, h) {
  return Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 255, w >> 8, h & 255, h >> 8, 0x80, 0, 0, 128, 128, 128, 0, 0, 0,
    0x2C, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, 2, 2, 0x44, 0x01, 0, 0x3B]);
}
// A BMP file header only: "BM" and a 2000 x 2000 size.
function makeBmp() {
  const b = Buffer.alloc(54); b.write("BM", 0, "latin1"); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(2000, 18); b.writeInt32LE(2000, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  return b;
}
const url = (buf, mime) => "data:image/" + (mime || "jpeg") + ";base64," + buf.toString("base64");

// ── 1. the JPEG frame header ──
console.log("jpegSize");
eq("a page-sized frame", ri.jpegSize(makeJpeg(640, 360)), { width: 640, height: 360 });
eq("a portrait frame", ri.jpegSize(makeJpeg(640, 1138)), { width: 640, height: 1138 });
eq("grey, one component", ri.jpegSize(makeJpeg(8, 8, { comps: 1 })), { width: 8, height: 8 });
eq("progressive (SOF2)", ri.jpegSize(makeJpeg(320, 240, { sof: 0xC2 })), { width: 320, height: 240 });
eq("lossless (SOF3): refused", ri.jpegSize(makeJpeg(320, 240, { sof: 0xC3 })), null);
eq("arithmetic coded (SOF9): refused", ri.jpegSize(makeJpeg(320, 240, { sof: 0xC9 })), null);
eq("four components: refused", ri.jpegSize(makeJpeg(8, 8, { comps: 4 })), null);
eq("a PNG: refused", ri.jpegSize(makePng(4, 4)), null);
eq("a GIF: refused", ri.jpegSize(makeGif(2000, 2000)), null);
eq("a BMP: refused", ri.jpegSize(makeBmp()), null);
eq("SOI only: refused", ri.jpegSize(Buffer.from([0xFF, 0xD8, 0xFF, 0xD9])), null);
const scanFirst = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xDA, 0, 2]), makeJpeg(8, 8).subarray(2)]);
eq("the scan before a frame header: refused", ri.jpegSize(scanFirst), null);
const fill = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF]), makeJpeg(8, 8).subarray(2)]);
eq("a fill byte before a marker: refused (jsPDF would misread it)", ri.jpegSize(fill), null);
eq("cut off in the frame header: refused", ri.jpegSize(makeJpeg(640, 360).subarray(0, 2 + 18 + 69 + 6)), null);
eq("empty / not a buffer: refused", [ri.jpegSize(Buffer.alloc(0)), ri.jpegSize(null)], [null, null]);

// ── 2. one frame ──
console.log("cleanFrame");
const small = url(makeJpeg(640, 360));
eq("a normal small JPEG passes, unchanged", ri.cleanFrame(small), small);
eq("a portrait page frame (640 x 1138) passes", typeof ri.cleanFrame(url(makeJpeg(640, 1138))), "string");
eq("at the cap (1920 x 1920) passes", typeof ri.cleanFrame(url(makeJpeg(1920, 1920, { data: Buffer.from([0x3F]) }))), "string");
eq("a PNG labelled image/jpeg: refused", ri.cleanFrame(url(makePng(64, 64))), null);
eq("a PNG labelled image/png: refused", ri.cleanFrame(url(makePng(64, 64), "png")), null);
const pngBomb = url(makePng(4000, 4000), "png");
ok("a 4000 x 4000 PNG fits the old 400,000-character cap", pngBomb.length < 400000, pngBomb.length);
eq("... and is refused", ri.cleanFrame(pngBomb), null);
eq("a GIF labelled image/jpeg: refused", ri.cleanFrame(url(makeGif(3000, 3000))), null);
eq("a BMP labelled image/jpeg: refused", ri.cleanFrame(url(makeBmp())), null);
const huge = url(makeJpeg(30000, 30000, { data: Buffer.from([0x3F]) }));
ok("a header-only 30000 x 30000 JPEG is tiny", huge.length < 1000, huge.length);
eq("... and is refused", ri.cleanFrame(huge), null);
eq("one side over the cap (1921 x 100): refused", ri.cleanFrame(url(makeJpeg(1921, 100, { data: Buffer.from([0x3F]) }))), null);
eq("one side over the cap (100 x 1921): refused", ri.cleanFrame(url(makeJpeg(100, 1921, { data: Buffer.from([0x3F]) }))), null);
eq("zero height (set later by DNL): refused", ri.cleanFrame(url(makeJpeg(640, 0, { data: Buffer.from([0x3F]) }))), null);
eq("a real JPEG labelled image/png: refused", ri.cleanFrame(url(makeJpeg(8, 8), "png")), null);
eq("loose base64 (a line break): refused", ri.cleanFrame(small.slice(0, 40) + "\n" + small.slice(40)), null);
eq("loose base64 (a character outside it): refused", ri.cleanFrame(small.slice(0, 40) + "*" + small.slice(41)), null);
eq("base64 not a whole number of groups: refused", ri.cleanFrame(small.slice(0, -1)), null);
const longJpeg = url(makeJpeg(1920, 1920, { data: Buffer.alloc(300000, 0x00) }));
ok("a JPEG over 400,000 characters...", longJpeg.length > ri.MAX_IMG_LEN, longJpeg.length);
eq("... is refused", ri.cleanFrame(longJpeg), null);
eq("not a string, a script URL, an empty prefix: refused",
  [ri.cleanFrame(42), ri.cleanFrame({}), ri.cleanFrame("javascript:alert(1)"), ri.cleanFrame("data:image/jpeg;base64,")], [null, null, null, null]);

// ── 3. the request's images ──
console.log("cleanReportImages");
const all = {};
["l_foot", "r_foot", "l_toe", "r_toe", "mid", "mid_front_l", "mid_front_r", "mid_back_l", "mid_back_r"].forEach((k) => { all[k] = small; });
eq("all nine phase keys kept", Object.keys(ri.cleanReportImages(all)), Object.keys(all));
const mixed = Object.assign({ extra1: small, extra2: small, extra3: small, extra4: small }, { l_foot: url(makePng(64, 64)), r_foot: small, mid: url(makeGif(2000, 2000)), bad: "javascript:alert(1)" });
eq("only phase keys, only frames that pass", ri.cleanReportImages(mixed), { r_foot: small });
eq("keys outside the phases never crowd out a phase", Object.keys(ri.cleanReportImages(Object.assign({ a: small, b: small, c: small, d: small, e: small, f: small, g: small, h: small, i: small, j: small, k: small, l: small }, { mid_back_r: small }))), ["mid_back_r"]);
eq("inherited keys ignored", ri.cleanReportImages(Object.create({ l_foot: small })), {});
eq("__proto__ in JSON ignored", ri.cleanReportImages(JSON.parse('{"__proto__": {"l_foot": "x"}, "mid": 1}')), {});
eq("no images, or not an object", [ri.cleanReportImages(undefined), ri.cleanReportImages(null), ri.cleanReportImages("x"), ri.cleanReportImages([small])], [{}, {}, {}, {}]);

// ── 4. jsPDF reads every frame that passes as a JPEG of the same size (needs jspdf) ──
(function jspdfChecks() {
  let jsPDF;
  try { ({ jsPDF } = require("jspdf")); } catch (e) {
    console.log("jsPDF reads the frames that pass -- SKIPPED: run npm install in functions/ to check them");
    return;
  }
  console.log("jsPDF");
  const doc = new jsPDF();
  [makeJpeg(640, 360), makeJpeg(640, 1138), makeJpeg(8, 8, { comps: 1 }), makeJpeg(320, 240, { sof: 0xC2 }),
    makeJpeg(1920, 1920, { data: Buffer.from([0x3F]) })].forEach((buf) => {
    const u = url(buf), mine = ri.jpegSize(buf);
    let p = null;
    try { p = doc.getImageProperties(u); } catch (e) { p = { error: e.message }; }
    eq("jsPDF: " + mine.width + " x " + mine.height + " passes and reads as JPEG of that size",
      [ri.cleanFrame(u) === u, p && p.fileType, p && p.width, p && p.height], [true, "JPEG", mine.width, mine.height]);
  });
  // What the old check let through: jsPDF goes by the bytes, so these decode.
  eq("jsPDF: a PNG labelled image/jpeg reads as PNG (why the label is not enough)", doc.getImageProperties(url(makePng(4, 4))).fileType, "PNG");
})();

console.log("report-images: " + (checks - failures) + " of " + checks + " checks passed");
if (failures) process.exit(1);
