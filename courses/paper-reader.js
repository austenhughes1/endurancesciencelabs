// ════════════════════════════════════════════════════════════════
// courses/paper-reader.js
//
// The view-only reader for a paywalled paper (docs/courses.md, "Papers"):
// PDF.js draws each page into a canvas, so the page never hands the browser a
// PDF. No object URL, no browser PDF toolbar, no download or new-tab link;
// right-click and printing are turned off on the pages. This keeps the paper
// from being offered for download; it cannot stop someone who reads the bytes
// out of the browser on purpose.
//
// PDF.js is loaded on first use from jsdelivr, pinned with SRI. Its worker is
// fetched with the same check and started from a blob URL (a worker must be
// same-origin). Pages are drawn only near the screen and dropped when far
// from it, so a long paper does not hold every page in memory.
//
//   CoursePaperReader.mount(host, bytes, { label }) -> Promise<{ pages, destroy() }>
// ════════════════════════════════════════════════════════════════
(function (root) {
'use strict';

var VERSION = '6.5.438';
var BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@' + VERSION + '/';
var SRI = {
  lib: 'sha384-6MTG6VynDVMfHzijur0VKc9BdrA6HaXHZd+pK6iGWh2acDj3CibR0CRwHizMoy1N',
  worker: 'sha384-/+r9qqXFj/8aZJ0d2yiuf6sqAR9T1UyN6NdZoI8cMvzccicdUNx62wDS8JsPedce'
};
var ZOOM_MIN = 0.5, ZOOM_MAX = 3, ZOOM_STEP = 1.25;

var ready = null;
function load() {
  if (ready) return ready;
  ready = new Promise(function (resolve, reject) {
    if (root.pdfjsLib) { resolve(root.pdfjsLib); return; }
    var s = document.createElement('script');
    s.type = 'module';
    s.src = BASE + 'build/pdf.min.mjs';
    s.integrity = SRI.lib;
    s.crossOrigin = 'anonymous';
    s.onload = function () { root.pdfjsLib ? resolve(root.pdfjsLib) : reject(new Error('PDF.js did not start')); };
    s.onerror = function () { reject(new Error('Could not load PDF.js')); };
    document.head.appendChild(s);
  }).then(function (lib) {
    return fetch(BASE + 'build/pdf.worker.min.mjs', { integrity: SRI.worker, mode: 'cors', credentials: 'omit' }).then(function (r) {
      if (!r.ok) throw new Error('Could not load the PDF.js worker (' + r.status + ')');
      return r.blob();
    }).then(function (b) {
      var url = URL.createObjectURL(new Blob([b], { type: 'text/javascript' }));
      lib.GlobalWorkerOptions.workerPort = new Worker(url, { type: 'module' });
      return lib;
    });
  }).catch(function (e) { ready = null; throw e; });
  return ready;
}

function mount(host, bytes, opts) {
  opts = opts || {};
  var label = opts.label || 'Paper';
  host.innerHTML =
    '<div class="crs-pdf-bar" role="toolbar" aria-label="' + attr(label) + ' view">' +
      '<button type="button" class="esl-btn esl-btn--sm esl-btn--ghost" data-zoom="out" aria-label="Zoom out">&minus;</button>' +
      '<button type="button" class="esl-btn esl-btn--sm esl-btn--ghost" data-zoom="fit">Fit width</button>' +
      '<button type="button" class="esl-btn esl-btn--sm esl-btn--ghost" data-zoom="in" aria-label="Zoom in">+</button>' +
      '<span class="esl-small" data-zoom-pct aria-live="polite">100%</span>' +
      '<span class="esl-small" data-count></span>' +
    '</div>' +
    '<div class="crs-pdf-pages" data-pages><div class="esl-loading" role="status"><span class="esl-spin" aria-hidden="true"></span>Drawing the pages…</div></div>';
  var pagesEl = host.querySelector('[data-pages]');
  var noMenu = function (e) { e.preventDefault(); };
  pagesEl.addEventListener('contextmenu', noMenu);
  pagesEl.addEventListener('dragstart', noMenu);

  var destroyed = false, doc = null, task = null, observer = null, slots = [], zoom = 1, resizeTimer = null;
  function onResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 200); }
  var api = {
    pages: 0,
    destroy: function () {
      destroyed = true;
      clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
      if (observer) observer.disconnect();
      slots.forEach(drop);
      if (task) task.destroy();   // ends the document and its worker-side state
    }
  };

  function drop(slot) {
    if (slot.render) { slot.render.cancel(); slot.render = null; slot.renderScale = null; }
    if (slot.canvas) { slot.canvas.width = 0; slot.canvas.height = 0; slot.canvas.remove(); slot.canvas = null; }
    slot.drawnAt = null;
  }
  function cssScale(slot) {
    var avail = Math.max(200, pagesEl.clientWidth - 2);
    return avail / slot.base.width * zoom;
  }
  function draw(slot) {
    var scale = cssScale(slot);
    if (slot.drawnAt === scale || (slot.render && slot.renderScale === scale)) return;
    if (slot.render) { slot.render.cancel(); slot.render = null; }
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var vp = slot.page.getViewport({ scale: scale * dpr });
    var canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    var r = slot.page.render({ canvasContext: canvas.getContext('2d'), viewport: vp });
    slot.render = r;
    slot.renderScale = scale;
    r.promise.then(function () {
      if (slot.render !== r) return;
      slot.render = null;
      if (destroyed) return;
      if (slot.canvas) slot.canvas.remove();
      slot.canvas = canvas;
      slot.drawnAt = scale;
      slot.el.appendChild(canvas);
    }, function (e) {
      if (slot.render === r) slot.render = null;
      if (!e || e.name !== 'RenderingCancelledException') console.warn('paper page', e);
    });
  }
  function layout() {
    if (destroyed) return;
    slots.forEach(function (slot) {
      var s = cssScale(slot);
      slot.el.style.width = Math.floor(slot.base.width * s) + 'px';
      slot.el.style.height = Math.floor(slot.base.height * s) + 'px';
      if ((slot.drawnAt !== null && slot.drawnAt !== s) || (slot.render && slot.renderScale !== s)) drop(slot);
    });
    host.querySelector('[data-zoom-pct]').textContent = Math.round(zoom * 100) + '%';
    // Observing again reports each page's current place, so the visible ones redraw.
    observer.disconnect();
    slots.forEach(function (slot) { observer.observe(slot.el); });
  }

  host.querySelector('.crs-pdf-bar').addEventListener('click', function (e) {
    var b = e.target.closest('[data-zoom]');
    if (!b || !slots.length) return;
    var z = b.getAttribute('data-zoom');
    zoom = z === 'fit' ? 1 : Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom * (z === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP)));
    layout();
  });

  return load().then(function (lib) {
    if (destroyed) return api;
    task = lib.getDocument({
      data: bytes,
      cMapUrl: BASE + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: BASE + 'standard_fonts/',
      wasmUrl: BASE + 'wasm/',
      iccUrl: BASE + 'iccs/',
      enableXfa: false,
      disableWorkerRendering: true
    });
    return task.promise.then(function (d) {
      doc = d;
      if (destroyed) { task.destroy(); return api; }
      var n = d.numPages, gets = [];
      for (var i = 1; i <= n; i++) gets.push(d.getPage(i));
      return Promise.all(gets).then(function (pages) {
        if (destroyed) return api;
        api.pages = n;
        host.querySelector('[data-count]').textContent = n + (n === 1 ? ' page' : ' pages');
        pagesEl.innerHTML = '';
        slots = pages.map(function (page, i) {
          var el = document.createElement('div');
          el.className = 'crs-pdf-page';
          el.setAttribute('role', 'img');
          el.setAttribute('aria-label', 'Page ' + (i + 1) + ' of ' + n);
          pagesEl.appendChild(el);
          return { page: page, el: el, base: page.getViewport({ scale: 1 }), canvas: null, render: null, drawnAt: null };
        });
        var bySlot = new Map();
        slots.forEach(function (s) { bySlot.set(s.el, s); });
        observer = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            var slot = bySlot.get(en.target);
            if (en.isIntersecting) draw(slot); else drop(slot);
          });
        }, { rootMargin: '1200px 0px' });
        window.addEventListener('resize', onResize);
        layout();
        return api;
      });
    });
  });
}

function attr(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

root.CoursePaperReader = { mount: mount, load: load, VERSION: VERSION };
})(this);
