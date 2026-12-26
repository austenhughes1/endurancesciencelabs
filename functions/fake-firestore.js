// The in-memory Firestore behind garmin.test.js and coros.test.js. Tests only.
'use strict';
var store = new Map(); // full doc path -> plain object

function Timestamp(ms) { this.ms = ms; }
Timestamp.prototype.toMillis = function () { return this.ms; };
Timestamp.prototype.valueOf = function () { return this.ms; };
Timestamp.fromMillis = function (ms) { return new Timestamp(ms); };
Timestamp.now = function () { return new Timestamp(Date.now()); };
var SERVER_TS = { op: 'serverTimestamp' }, DELETE_FIELD = { op: 'delete' };
var FieldValue = { serverTimestamp: function () { return SERVER_TS; }, delete: function () { return DELETE_FIELD; } };

function applyFields(base, data) {
  var out = Object.assign({}, base);
  Object.keys(data).forEach(function (k) {
    var v = data[k];
    if (v === DELETE_FIELD) delete out[k];
    else out[k] = v === SERVER_TS ? Timestamp.now() : v;
  });
  return out;
}

// Reads answer on a later turn of the event loop, as a real backend does, so
// work started together interleaves the way it does in production.
function later(v) { return new Promise(function (r) { setImmediate(function () { r(v); }); }); }

// A write outside a transaction to a document an open transaction has read
// waits until that transaction ends, as the server SDK's locks make it.
var locks = new Map(); // doc path -> promise that settles when its transaction ends
function unlocked(p, apply) {
  var l = locks.get(p);
  if (l) return l.then(function () { return unlocked(p, apply); });
  try { apply(); return Promise.resolve(); } catch (e) { return Promise.reject(e); }
}

var autoId = 0;
function DocRef(p) { this.path = p; this.id = p.slice(p.lastIndexOf('/') + 1); }
DocRef.prototype.collection = function (name) { return new Query(this.path + '/' + name, []); };
DocRef.prototype.get = function () { return later(new Snap(this, store.get(this.path))); };
DocRef.prototype._set = function (data, opts) {
  store.set(this.path, applyFields(opts && opts.merge ? store.get(this.path) || {} : {}, data));
};
DocRef.prototype._update = function (data) {
  if (!store.has(this.path)) throw new Error('NOT_FOUND: ' + this.path);
  store.set(this.path, applyFields(store.get(this.path), data));
};
DocRef.prototype._delete = function () { store.delete(this.path); };
DocRef.prototype.set = function (data, opts) { var r = this; return unlocked(r.path, function () { r._set(data, opts); }); };
DocRef.prototype.create = function (data) {
  var r = this;
  return unlocked(r.path, function () {
    if (store.has(r.path)) { var e = new Error('ALREADY_EXISTS: ' + r.path); e.code = 6; throw e; }
    r._set(data);
  });
};
DocRef.prototype.update = function (data) { var r = this; return unlocked(r.path, function () { r._update(data); }); };
DocRef.prototype.delete = function () { var r = this; return unlocked(r.path, function () { r._delete(); }); };

function Snap(ref, data) { this.ref = ref; this.id = ref.id; this.exists = data !== undefined; this._d = data; }
Snap.prototype.data = function () { return this.exists ? Object.assign({}, this._d) : undefined; };
Snap.prototype.get = function (f) { return this.exists ? this._d[f] : undefined; };

function field(d, f) { return f.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, d); }
function cmp(a, op, b) {
  var x = a && a.toMillis ? a.toMillis() : a, y = b && b.toMillis ? b.toMillis() : b;
  if (op === '==') return x === y;
  if (op === 'in') return Array.isArray(b) && b.indexOf(x) !== -1;
  if (x === undefined || x === null) return false;
  return op === '<' ? x < y : op === '<=' ? x <= y : op === '>' ? x > y : op === '>=' ? x >= y : false;
}
function Query(collPath, filters, lim) { this.collPath = collPath; this.filters = filters; this.lim = lim; }
Query.prototype.doc = function (id) { return new DocRef(this.collPath + '/' + (id || 'auto' + (++autoId))); };
Query.prototype.where = function (f, op, v) { return new Query(this.collPath, this.filters.concat([[f, op, v]]), this.lim); };
Query.prototype.limit = function (n) { return new Query(this.collPath, this.filters, n); };
// A projection; the stand-in returns whole docs, which reading code can't tell apart.
Query.prototype.select = function () { return this; };
Query.prototype.get = function () {
  var self = this, docs = [];
  store.forEach(function (d, p) {
    if (p.slice(0, p.lastIndexOf('/')) !== self.collPath) return;
    if (self.filters.every(function (w) { return cmp(field(d, w[0]), w[1], w[2]); })) docs.push(new Snap(new DocRef(p), d));
  });
  if (self.lim != null) docs = docs.slice(0, self.lim);
  return later({ docs: docs, size: docs.length, empty: docs.length === 0 });
};

var db = {
  collection: function (name) { return new Query(name, []); },
  batch: function () {
    var ops = [];
    return {
      set: function (ref, data, opts) { ops.push(function () { return ref.set(data, opts); }); },
      update: function (ref, data) { ops.push(function () { return ref.update(data); }); },
      delete: function (ref) { ops.push(function () { return ref.delete(); }); },
      commit: async function () { for (var i = 0; i < ops.length; i++) await ops[i](); },
    };
  },
  // One transaction at a time, standing in for the locks a real one takes;
  // documents it reads are locked (see unlocked) and its writes apply when the
  // callback finishes, all or none: a write that fails undoes the ones before
  // it, as a failed commit stores nothing.
  runTransaction: function (fn) {
    var run = txQueue.then(async function () {
      var ops = [], held = [], release;
      var ended = new Promise(function (r) { release = r; });
      var t = {
        get: function (x) {
          if (x instanceof DocRef && !locks.has(x.path)) { locks.set(x.path, ended); held.push(x.path); }
          return x.get();
        },
        set: function (ref, data, opts) { ops.push(function () { ref._set(data, opts); }); return t; },
        update: function (ref, data) { ops.push(function () { ref._update(data); }); return t; },
        delete: function (ref) { ops.push(function () { ref._delete(); }); return t; },
      };
      try {
        var out = await fn(t);
        var before = new Map(store);
        try {
          ops.forEach(function (op) { op(); });
        } catch (e) {
          store.clear();
          before.forEach(function (d, p) { store.set(p, d); });
          throw e;
        }
        return out;
      } finally {
        held.forEach(function (p) { locks.delete(p); });
        release();
      }
    });
    txQueue = run.catch(function () {});
    return run;
  },
};
var txQueue = Promise.resolve();

module.exports = { store: store, Timestamp: Timestamp, FieldValue: FieldValue, DocRef: DocRef, Query: Query, Snap: Snap, later: later, db: db };
