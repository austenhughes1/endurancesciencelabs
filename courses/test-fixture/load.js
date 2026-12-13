// Reads the made-up fixture course as the import page would see a chosen
// folder: [{ path, text }] with paths relative to the folder's parent.
'use strict';
var fs = require('fs'), path = require('path');

function walk(dir, out) {
  fs.readdirSync(dir).sort().forEach(function (n) {
    var p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) walk(p, out); else out.push(p);
  });
  return out;
}
// folder: 'practice-course' or 'practice-course/module-00'
function files(folder) {
  var base = path.join(__dirname, folder);
  var parent = path.dirname(base);
  return walk(base, []).map(function (p) {
    return { path: path.relative(parent, p).split(path.sep).join('/'), text: fs.readFileSync(p, 'utf8') };
  });
}
// A deep copy of the files with one JSON file changed by fn(data).
function withJson(list, suffix, fn) {
  return list.map(function (f) {
    if (f.path.slice(-suffix.length) !== suffix) return { path: f.path, text: f.text };
    var d = JSON.parse(f.text); fn(d);
    return { path: f.path, text: JSON.stringify(d) };
  });
}
// A made-up paper as the import page hands it over: { path, bytes, sha256 }.
// body: a string (prefixed with %PDF-1.4 unless raw) or a byte count of filler.
function paper(p, body, raw) {
  var bytes = typeof body === 'number'
    ? Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(Math.max(0, body - 9), 0x41)])
    : Buffer.from((raw ? '' : '%PDF-1.4\n') + (body == null ? 'made-up paper' : body));
  var u8 = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
  return { path: p, bytes: u8, sha256: require('crypto').createHash('sha256').update(bytes).digest('hex') };
}
module.exports = { files: files, withJson: withJson, paper: paper };
