// ════════════════════════════════════════════════════════════════
// courses/garmin-link.js
//
// Connecting Garmin Connect from a lesson (docs/courses.md, "Connect Garmin
// Connect"). The card, and the Connect press. Garmin always sends the browser
// back to the coaching page, which finishes the link (handleGarminReturn in
// coaching/index.html). So a press here leaves the lesson's address for that
// page in this tab's sessionStorage, and that page returns here with the result.
//
//   eslGarminBack    { to, at }    written here, read by takeGarminBack there
//   eslGarminResult  { msg, err }  written there, read by takeResult here
//
// The link always belongs to the signed-in account, so a page showing another
// account's runs must not offer the card.
// ════════════════════════════════════════════════════════════════
(function () {
'use strict';

// `lead` is the lesson's own line on why to connect, as HTML. The tile is
// Garmin's official one, shown unaltered; the note is the coaching page's.
function card(title, lead) {
  return '<section class="crs-garmin" aria-label="Connect Garmin Connect">' +
    '<img src="/images/garmin/garmin-connect-tile.png" alt="Garmin Connect" width="88" height="88">' +
    '<div><p class="crs-garmin-title">' + title + '</p><p>' + lead + '</p>' +
      '<button type="button" class="esl-btn" data-garmin-connect>Connect Garmin Connect</button>' +
      '<p class="esl-small">Only you and your coach see your Garmin data. Disconnecting deletes it. By connecting you agree to our <a href="/terms/" target="_blank" class="esl-link">Terms</a> and <a href="/privacy/" target="_blank" class="esl-link">Privacy Policy</a>.</p>' +
    '</div></section>';
}

// Off to Garmin's approval page, once `save` (a function returning a promise)
// has put away what is unsaved here.
function connect(btn, save) {
  btn.disabled = true;
  return Promise.resolve().then(save).then(function () {
    return esLabs.firebase.functions().httpsCallable('createGarminAuthUrl')({});
  }).then(function (res) {
    // Without storage the link still works; it ends on the coaching page.
    try { sessionStorage.setItem('eslGarminBack', JSON.stringify({ to: location.pathname + location.hash, at: Date.now() })); } catch (e) { /* as above */ }
    window.location.href = res.data.url;
  }).catch(function (e) {
    console.warn('createGarminAuthUrl:', e && e.message);
    btn.disabled = false;
    esLabs.toast('Couldn’t start the Garmin Connect link. Try again in a minute.', { err: true });
  });
}

// Back from a connect: says how it went, once.
function showResult() {
  var r = null;
  try {
    r = JSON.parse(sessionStorage.getItem('eslGarminResult') || 'null');
    sessionStorage.removeItem('eslGarminResult');
  } catch (e) { /* nothing to say */ }
  if (r && r.msg) esLabs.toast(String(r.msg), r.err ? { err: true } : undefined);
}

// Back with the browser's Back button, the page can return just as it was left.
window.addEventListener('pageshow', function (e) {
  if (e.persisted) document.querySelectorAll('[data-garmin-connect]').forEach(function (b) { b.disabled = false; });
});

window.CourseGarminLink = { card: card, connect: connect, showResult: showResult };
})();
