# Access codes: progress

Branch `feat/access-codes`, from b22d409 (origin/main is 4a128bd + one docs commit).
Brief: an admin-made code gives a signed-in user one free full esFormLab report
(one analysis: on-screen report + PDF). Due for a podcast on 2026-12-11.

## Order

- [x] (a) data model, rules, redeem + spend callables, server PDF gate, tests
- [x] (b) paywall field, ?code= link, unlocked view, tests
- [x] (c) admin page (admin/codes/)
- [x] docs/esformlab.md, AGENTS.md, privacy page, npm test green (31 suites)
- [x] browser check (render harness: redeem, offer, confirm, unlock at 1280 dark and 390 light; signed-out arrival)
- [x] report (2026-12-11); not deployed or pushed: waiting on the owner

## Decisions

- Codes `accessCodes/{CODE}`, credits `accessCredits/{CODE}__{uid}` (the id makes
  one redemption per account per code), failed tries `accessCodeAttempts/{uid}`.
  Clients: read own credits only; codes and attempts no client access. All
  writes by Cloud Functions (functions/access-codes.js).
- The PDF gate binds a spent credit to a fingerprint of the analysis computed on
  the server from the saved doc at spend time; generateFormReport recomputes it
  from the request payload. The fingerprint normalises the live and the saved
  shapes (relevant side metrics only, front/back readings from either field).
- On screen: unlocked when the saved doc id on screen is one the spent credit
  names (same client-side level as the pass).
- The page compares the same fingerprint (esformlab/access-codes.js ports the
  normalising and SHA-256; the page suite checks both agree), so a second
  "Complete analysis", a second save and a reopened session stay unlocked, and a
  changed analysis locks again. The credit's doc ids are a fallback.
- Events: `code-redeemed` and `code-spent`, data `{ code }` (docs/analytics.md).

## Deployed 2026-12-11

- Firestore rules: tested in the emulator (19 checks: own credits readable, nothing
  else readable or writable by clients; existing rules unchanged), then
  `firebase deploy --only firestore:rules` from a copy of firestore.rules.txt.
- Functions from 4c7835a: redeemAccessCode, spendAccessCredit, adminCreateAccessCode,
  adminListAccessCodes, adminSetAccessCodeActive (new); generateFormReport,
  adminDeleteUser (updated). Signed-out calls answer UNAUTHENTICATED with the new messages.
- Not pushed: the site (paywall field, /admin/codes/) goes live with the push to main.
