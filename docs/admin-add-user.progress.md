# Admin "Add user": progress

Branch `feat/admin-add-user`, from b9c84c7 (= origin/main).
Brief (owner, 2026-12-12): when the admin adds a user, optionally email them
"here's your new account, sign in with these credentials": their email and a
temporary password the admin sets when creating the account.

## Order

- [ ] (a) callable adminCreateUser (functions/new-accounts.js) + welcome email + tests
- [ ] (b) Manage Users: Add user dialog, result with copyable credentials, "Temporary password" badge
- [ ] (c) site.js: after a sign-in with the temporary password, ask for their own password
- [ ] docs, AGENTS.md, npm test green
- [ ] report; not deployed or pushed: waiting on the owner

## Decisions

- An email that already has an account is refused (never resets someone's password).
- The password is never stored or logged; users/{uid}.tempPassword: true marks
  the account until its owner picks their own (a UX nudge, not a security control:
  the owner may clear it, which the rules already allow).
- Welcome email links to /account/?setup=1&email=…, which opens the sign-in form
  with the email filled in (existing site.js behaviour for accounts with a password).
