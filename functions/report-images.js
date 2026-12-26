// ════════════════════════════════════════════════════════════════
// functions/report-images.js
//
// The phase frames a PDF request may carry (generateFormReport and
// sendEventReport, through parseReportInput in index.js). The page
// sends each detected phase's frame as a JPEG data URL at most 640 px
// wide (capturePhaseImages in esformlab/index.html). jsPDF goes by the
// bytes, not the data URL's label: a PNG, GIF or BMP labelled
// image/jpeg is decoded to raw pixels, so a few KB can cost the
// function gigabytes. A JPEG is embedded as it is, but its header
// sets the size every PDF reader decodes it at. So only these pass:
//   - under a phase key the renderer draws (PHASE_DEFS), at most one each;
//   - "data:image/jpeg;base64," then strict base64, at most
//     MAX_IMG_LEN characters;
//   - the bytes start FF D8 FF, and the first frame header is
//     baseline, extended or progressive (SOF0-SOF2, the frames jsPDF
//     reads the size of), 1 or 3 colour components, width and height
//     each 1 to MAX_SIDE px.
// Anything else is left out without an error: the PDF skips a phase
// with no frame, as for older sessions. No dependencies.
// ════════════════════════════════════════════════════════════════
"use strict";
const { PHASE_DEFS } = require("./esformlab-report-data");

const MAX_IMG_LEN = 400000; // characters of data URL, ~300 KB of JPEG
// The page's frames are at most 640 px wide; a 9:16 portrait clip gives
// 640 x 1138. 1920 leaves room for any clip shape the page can make, and
// a frame at the cap decodes to about 11 MB in a PDF reader.
const MAX_SIDE = 1920;
const PREFIX = "data:image/jpeg;base64,";
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

// The width and height in a JPEG's first frame header, or null when the
// bytes are not a JPEG this accepts. Walks the marker segments from the
// start as jsPDF does; a fill byte, a stand-alone marker, the scan or
// the end before a frame header refuses it.
function jpegSize(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8 || buf[2] !== 0xFF) return null;
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xFF) return null;
    const m = buf[i + 1];
    if (m === 0xC0 || m === 0xC1 || m === 0xC2) {
      if (i + 10 > buf.length) return null;
      const len = buf.readUInt16BE(i + 2);
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      const comps = buf[i + 9];
      if (len < 8 || (comps !== 1 && comps !== 3)) return null;
      return { width, height };
    }
    // Other frame types, and markers with no length or that end the header.
    if ((m >= 0xC3 && m <= 0xCF && m !== 0xC4 && m !== 0xCC) ||
        m === 0xFF || m === 0x01 || m === 0x00 || (m >= 0xD0 && m <= 0xDA)) return null;
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

// One frame: the data URL itself when it passes, else null.
function cleanFrame(v) {
  if (typeof v !== "string" || v.length > MAX_IMG_LEN || !v.startsWith(PREFIX)) return null;
  const b64 = v.slice(PREFIX.length);
  if (b64.length % 4 !== 0 || !BASE64.test(b64)) return null;
  const size = jpegSize(Buffer.from(b64, "base64"));
  if (!size || size.width < 1 || size.height < 1 || size.width > MAX_SIDE || size.height > MAX_SIDE) return null;
  return v;
}

// The request's images: { phaseKey: dataURL } with only the frames that pass.
function cleanReportImages(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const def of PHASE_DEFS) {
    if (!Object.prototype.hasOwnProperty.call(raw, def.key)) continue;
    const v = cleanFrame(raw[def.key]);
    if (v) out[def.key] = v;
  }
  return out;
}

module.exports = { cleanReportImages, cleanFrame, jpegSize, MAX_IMG_LEN, MAX_SIDE };
