# Adding a user from Manage Users

The admin can create an account for someone from **Manage Users → + Add user**
(`admin/users/`), with a temporary password, and optionally email them their
sign-in details.

## The admin's side

The dialog (`admin/users/add-user.js`) asks for:

- **Email**: the account's sign-in email.
- **Name** (optional): shown on the account and in the email's greeting.
- **Role**: athlete or coach.
- **Temporary password**: made for the admin, like `Kq7m-Xp3t-Rw9z` (three
  groups of four, no look-alike characters). The admin may type their own:
  8 to 128 characters, no spaces. **New** makes another.
- **Email them their sign-in details**: ticked to start.

**Create account** calls `adminCreateUser`. The dialog then shows the email,
the temporary password and the sign-in link, with **Copy sign-in details**.
It also says whether the email went out:

| `emailed`        | What happened                                          |
|------------------|--------------------------------------------------------|
| `sent`           | Emailed from the site mailbox (SMTP_USER)              |
| `skipped`        | The box was unticked                                   |
| `failed`         | SMTP refused it; the server log has the error          |
| `not_configured` | SMTP_USER / SMTP_PASS not set for the functions        |

In every case the account exists, so the details can be passed on by hand.
The temporary password isn't stored anywhere. Once the dialog closes it's
gone; a forgotten one is replaced by Firebase's password reset.

Coach assignment and access grants are set in the table afterwards, as for
any user. Until the person picks their own password, their row shows a
**Temp password** badge.

## The server (`functions/new-accounts.js`)

`adminCreateUser({ email, name, role, password, sendEmail })`, admin only:

1. Checks the input (the dialog checks the same things; the test suites keep
   the two in step).
2. **Refuses an email that already has an account** (`already-exists`). It
   never changes an existing account's password, including an event account
   that has no sign-in yet; that one sets itself up from the sign-in screen.
3. Creates the Firebase Auth account: email, password, display name, email
   not verified.
4. Writes `users/{uid}`: the usual first-sign-in fields, the chosen `role`,
   `signupSource: "admin"`, `tempPassword: true`, `createdAt`. Like any new
   users doc, this runs `onUserSignup`, which adds the email to the MailerLite
   signed-up group. If the write fails, the Auth account is deleted again.
5. With `sendEmail`, sends the welcome email (subject "Your Endurance Science
   Labs account"): the email, the temporary password, a **Sign in** link to
   `/account/?setup=1&email=…` (which opens the email sign-in form with the
   address filled in), and a note that they'll be asked to choose their own
   password, or can use Google.

The password is never logged. The email carries it in plain text, which is
what was asked for. The person replaces it on first sign-in, below.

## The person's side (`shared/site.js`)

On any page, after a sign-in, if `users/{uid}.tempPassword` is true and the
account still has a password, a **Choose your own password** dialog opens:
new password twice (8+ characters), **Save password** or **Not now**.

- Saving calls `updatePassword`, then deletes `tempPassword` (the owner's own
  write; it is not a protected field in `firestore.rules.txt`).
- If Firebase wants a recent sign-in (`auth/requires-recent-login`, a session
  signed in long ago), the dialog also asks for the temporary password,
  signs in again with it, and saves.
- **Not now** (or Escape) waits until the next sign-in in that tab (signing out ends it).
- Someone who resets the password with **Forgot password** instead is still
  asked once more after signing in; the reset can't clear the reminder.
- Signing in with Google instead takes the password off an unverified
  account (Firebase), so the reminder is just cleared.
- The admin is never asked, and nothing is asked while acting as someone.

`tempPassword` is a reminder, not a security control.

## Tests

- `functions/new-accounts.test.js`: the callable over the fake Firestore and a
  fake Auth (who may call, input, existing accounts, undo, email outcomes,
  nothing logs the password).
- `admin/users/add-user.test.js`: the dialog's helpers, agreeing with the
  server's checks.
- `shared/temp-password.test.js`: who is asked, who is cleared, the wiring.

Checked in the render harness (2026-12-12):
- **Add user** at 1280 dark: validation, the result panel, focus.
- **Choose your own password** at 390 light and 1280 dark: validation, save,
  the reminder cleared through the rules emulation, Not now, the
  recent-sign-in fallback with a wrong and a right temporary password, a
  Google-only account cleared, the admin not asked.

Not checked: the real SMTP send, or Firebase's real `updatePassword` and
`requires-recent-login`. They need the deployed function and a real account.
