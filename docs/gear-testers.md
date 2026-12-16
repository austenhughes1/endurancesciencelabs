# Gear testers

Signing up runners to test the TBR foot pods and Garmin app: `/admin/testers/`,
admin account only, linked from the account page's Admin tools.

## The page (`admin/testers/`)

- **The list**: every signup, newest first: email, watch and the sideload build
  it needs, weekly running, and whether their email went out. **Send again**
  sends the same email again with the same answers.
- **The signup** (`#signup`, "Open the signup"): a full-screen form the admin
  hands over on their own device. It asks for the email (twice, as in an event
  report: a typo would go to a stranger), the watch, and average weekly running
  in miles or km. The list is cleared before it opens. The thank-you screen says
  whether the watch qualifies and clears itself after 30 seconds; if the email
  failed it stays until someone presses Done.

Nobody signs in on the admin's device.

## Who qualifies (`functions/gear-tester-watches.js`)

Every Garmin model the TBR Garmin app builds for, 51 builds, or **Other**. The page
loads this file with a script tag (the site serves `functions/`) and the server
requires it, so the menu and the decision can't differ. Several models can share a
build (a tactix 7 is a `fenix7x`).

When the app's `manifest.xml` gains or loses a watch, change the list and the
build names in `functions/gear-testers.test.js`, then compare:

```bash
TBR_MANIFEST=<path to manifest.xml> node functions/gear-testers.test.js
```

Both the function and the site need to go out for a changed list.

## The server (`functions/gear-testers.js`)

`submitGearTester({ email, watch, weekly, unit })`, admin only:

1. finds or makes the account with `functions/runner-account.js`, the same code as
   an event report: no password, no Google link, until the runner sets it up
   (docs/esformlab.md 12.4). A new users doc has `signupSource: "gear-tester"`;
2. saves the answers in `gearTesters/{uid}`. Signing up again replaces them;
3. sends one email from the site mailbox (`SMTP_*`):
   - the watch qualifies: 10 runs with the pods over the next 2 to 3 weeks,
     preferably 2 or more as workouts; we'll reach out to coordinate a meeting
     to set up their watch and pods, and they can write to
     austen@endurancesciencelabs.com. It also lists what testers get (below);
   - Other: the watch doesn't qualify, and the code `COATHLETE20` for shockwave.

   Both have the logo on top (`images/email-logo.png`, loaded from the live site, so
   push it before deploying a change to it). Both link to `/account/?setup=1&email=…`, which opens the setup panel. An
   account that already has a sign-in gets a plain sign-in link instead.

It returns `emailed`: `sent`, `failed` or `not_configured`. The signup is kept in
every case.

`adminListGearTesters()` returns the list. `adminDeleteUser` deletes a signup with
its account. `gearTesters` has no rule: the rules deny clients whatever they don't
name.

## What testers get

Listed on the signup and in the acceptance email; change both together:
a free shockwave session, $100 off an in-person Running Form Analysis Session
($50 instead of $150), 1 month of esFormLab, and the first month of coaching free.
Nothing applies these by itself: the tester emails first, and the admin sets it up.

## The coupon

`COATHLETE20` is a Stripe promotion code: 20% off once, only for the "Shockwave +
EMTT Session" product, no end date (checked 2026-12-16). The shockwave checkout
accepts promotion codes. If the code or the percentage changes in Stripe, change
`COUPON` and `COUPON_PERCENT` too.
