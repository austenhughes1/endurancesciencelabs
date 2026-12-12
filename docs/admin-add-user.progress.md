# Admin "Add user": progress

Branch `feat/admin-add-user`, from b9c84c7 (= origin/main).
Brief (owner, 2026-12-12): when the admin adds a user, optionally email them
"here's your new account, sign in with these credentials": their email and a
temporary password the admin sets when creating the account.

## Order

- [x] (a) callable adminCreateUser (functions/new-accounts.js) + welcome email + tests
- [x] (b) Manage Users: Add user dialog, result with copyable credentials, "Temporary password" badge
- [x] (c) site.js: after a sign-in with the temporary password, ask for their own password
- [x] docs, AGENTS.md, npm test green (34 suites)
- [x] browser check (render harness: Add user 1280 dark; password dialog 390 light + 1280 dark, Not now, sign-out, recent-sign-in fallback, Google-only, admin)
- [x] report (2026-12-12); not deployed or pushed: waiting on the owner

## Decisions

- An email that already has an account is refused (never resets someone's password).
- The password is never stored or logged; users/{uid}.tempPassword: true marks
  the account until its owner picks their own (a UX nudge, not a security control:
  the owner may clear it, which the rules already allow).
- Welcome email links to /account/?setup=1&email=…, which opens the sign-in form
  with the email filled in (existing site.js behaviour for accounts with a password).

## To go live (owner)

- Functions: `firebase deploy --only functions:adminCreateUser` (new; no other
  function changes behaviour, but index.js changed, so a full functions deploy
  also works). Needs SMTP_USER / SMTP_PASS in functions/.env (already set for
  the form-session and event-report emails).
- No Firestore rules change.
- Site: push the branch to main (Manage Users, site.js and the ?v= bumps).
  Deploy the function first: the dialog calls it.

## Live 2026-12-12

- `firebase deploy --only functions:adminCreateUser` (created; an unauthenticated
  call answers PERMISSION_DENIED "Only the admin can add users.").
- Site pushed to main at a63daae.
