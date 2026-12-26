// npm test: runs every command in package.json's "tests" list, in order, from
// the repo root, and keeps going after a failure, so one red suite never hides
// the result of the others. At the end it lists the commands that failed and
// exits 1 if any did. Offline and dependency-free; it touches no project.
//
//   npm test
//   node scripts/run-tests.js
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const cmds = require(path.join(ROOT, 'package.json')).tests;
if (!Array.isArray(cmds) || !cmds.length) {
  console.error('run-tests: package.json has no "tests" list');
  process.exit(1);
}

const failed = [];
cmds.forEach(function (cmd) {
  const r = spawnSync(cmd, { cwd: ROOT, shell: true, stdio: 'inherit' });
  if (r.status !== 0) failed.push(cmd + ' (' + (r.error ? r.error.message : r.signal ? 'signal ' + r.signal : 'exit ' + r.status) + ')');
});

if (failed.length) {
  console.log('\nnpm test: ' + failed.length + ' of ' + cmds.length + ' commands failed:');
  failed.forEach(function (f) { console.log('  ' + f); });
  process.exit(1);
}
console.log('\nnpm test: all ' + cmds.length + ' commands passed');
