# Gear testers: progress

Branch `feat/gear-testers`, from 29d2c00 (main). Brief (owner, 2026-12-16): an
admin-only signup for pod + TBR IQ app testers: email, watch (only models we can
sideload, or Other), average weekly running; an account as with an event report;
one of two emails, both with the link to activate the account.

- [x] watch list, checked against the app's 1.0.6 manifest (51 of 51)
- [x] functions/gear-testers.js, runner-account.js (taken out of sendEventReport)
- [x] /admin/testers/ (list + full-screen signup), link on the account page
- [x] site.js setup panel: "There's an account waiting for ..." (it said "Your
      running form analysis is saved", wrong for a tester)
- [x] tests, docs, render-harness check (1280 dark, 390 light)
- [ ] deployed and pushed (needs the owner's OK)

## To go live (functions first, then the site)

    firebase deploy --only functions:submitGearTester,functions:adminListGearTesters,functions:sendEventReport,functions:adminDeleteUser
    git push origin main   (after merging this branch)

No rules change. Not seen yet: a real email, a real account set up from its link.
