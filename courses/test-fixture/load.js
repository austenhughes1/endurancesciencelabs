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
module.exports = { files: files, withJson: withJson };
