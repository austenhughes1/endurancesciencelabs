// Builds made-up FIT files for the suites (garmin.test.js, pod-fits.test.js).
// Tests only: no dependencies, and nothing here is read by a deployed function.
'use strict';

var FIT_EPOCH_S = 631065600; // FIT time zero, 1989-12-31T00:00:00Z, in Unix seconds
// FIT base types, and their sizes in bytes.
var ENUM = 0x00, U8 = 0x02, STR = 0x07, U16 = 0x84, S32 = 0x85, U32 = 0x86, F32 = 0x88;
var FIT_SIZE = { 0: 1, 2: 1, 132: 2, 133: 4, 134: 4, 136: 4 };

function fitCrc(bytes) {
  var T = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401, 0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400];
  var crc = 0;
  bytes.forEach(function (b) {
    var t = T[crc & 0xF]; crc = (crc >> 4) & 0x0FFF; crc = crc ^ t ^ T[b & 0xF];
    t = T[crc & 0xF]; crc = (crc >> 4) & 0x0FFF; crc = crc ^ t ^ T[(b >> 4) & 0xF];
  });
  return crc;
}
// A FIT file of session messages only: one per entry, each field given as
// [field number, base type, raw value].
function fitFile(sessions) {
  return fitFileOf(sessions.map(function (fields) { return { global: 18, fields: fields }; }));
}
// As fitFile, for any messages: each { global: message number, fields, dev? }.
// dev lists developer fields the same way, by field_definition_number, all of
// developer_data_index 0. A string field gives its size in bytes as a 4th item.
function fitFieldSize(f) { return f[1] === STR ? f[3] : FIT_SIZE[f[1]]; }
function fitFieldBytes(f) {
  var b = Buffer.alloc(fitFieldSize(f));
  if (f[1] === F32) b.writeFloatLE(f[2]);
  else if (f[1] === STR) b.write(f[2], 'utf8');
  else for (var i = 0; i < b.length; i++) b[i] = (f[2] >>> (8 * i)) & 0xFF;
  return Array.from(b);
}
function fitFileOf(messages) {
  var data = [];
  messages.forEach(function (m) {
    var fields = m.fields, dev = m.dev || [];
    // definition: local 0, little endian; 0x60 when it has developer fields
    data.push(dev.length ? 0x60 : 0x40, 0, 0, m.global, 0, fields.length);
    fields.forEach(function (f) { data.push(f[0], fitFieldSize(f), f[1]); });
    if (dev.length) {
      data.push(dev.length);
      dev.forEach(function (f) { data.push(f[0], fitFieldSize(f), 0); });
    }
    data.push(0x00); // data message, local 0
    fields.concat(dev).forEach(function (f) { data.push.apply(data, fitFieldBytes(f)); });
  });
  var n = data.length;
  var head = [14, 0x20, 0x2D, 0x08, n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >>> 24) & 0xFF, 0x2E, 0x46, 0x49, 0x54];
  var hc = fitCrc(head), fc = fitCrc(data);
  return Buffer.from(head.concat([hc & 0xFF, hc >> 8], data, [fc & 0xFF, fc >> 8]));
}

module.exports = {
  FIT_EPOCH_S: FIT_EPOCH_S, ENUM: ENUM, U8: U8, STR: STR, U16: U16, S32: S32, U32: U32, F32: F32, FIT_SIZE: FIT_SIZE,
  fitCrc: fitCrc, fitFile: fitFile, fitFieldSize: fitFieldSize, fitFieldBytes: fitFieldBytes, fitFileOf: fitFileOf,
};
