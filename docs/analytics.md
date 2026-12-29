# Site traffic

Page views and a few funnel events go to Umami Cloud (cloud.umami.is, Hobby plan: 100K
events a month, 6 months kept). The code is the "Site traffic" section of
`shared/site.js`; `shared/analytics.test.js` pins it. Stripe is the record of sales:
ad blockers hide some visitors, and a buyer who closes the tab on Stripe's last page is
not counted here.

## Events

Pages call `esLabs.track(name, data)`.

| Event | Fires when | Data |
|---|---|---|
| (page view) | a page loads, once; tabs and hash changes inside a page don't count | |
| `account-created` | a new account signs in for the first time | `method`: google, email |
| `video-added` | the first clip of a visit is picked in esFormLab | |
| `scan-finished` | the scan ends (not cancelled; re-scans don't count) | |
| `scan-failed` | a scan stops on an error (re-scans count too), or a scan finishes without one of its clips (one event per clip, first scan only, after `scan-finished`) | `clip`, `stage`, `device`: below |
| `page-error` | an error in our own code that nothing caught, or that a failed scan caught, on any page | `error`: its type, for example TypeError; `at`: the place in our code, for example `/shared/site.js:283` |
| `report-opened` | Complete analysis is pressed | `access`: locked, unlocked |
| `calendar-opened` | the Shockwave calendar opens (Google can't tell us about the booking) | `product`: shockwave |
| `checkout-opened` | Stripe's page is about to open | `product`: formlab-pass, form-session, coaching-standard, coaching-premium, metlab-single, metlab-yearly, metlab-lifetime, metlab-inperson, shockwave |
| `purchase` | the buyer lands back from Stripe | `product`: formlab-pass, form-session, coaching, metlab, metlab-inperson, shockwave |
| `code-redeemed` | an esFormLab access code is accepted (not for wrong, expired, fully used or repeated codes) | `code`: the code as the admin made it, for example PODCAST |
| `code-spent` | a redeemed code's free report is used on an analysis | `code`: the same |

The esFormLab funnel in Umami: `/esformlab/` > `account-created` > `video-added` >
`scan-finished` > `report-opened` > `checkout-opened` > `purchase`.

What a code produced (esFormLab access codes, docs/esformlab.md 12.5): `code-redeemed` and
`code-spent` filtered by `code`. The `code` value is a campaign label the admin chose, like a
`utm_campaign` tag: only a code the server accepted is sent, never what someone typed. The
admin page's counts (redeemed / spent, from Firestore) are the record; these follow the same
rules as the other events (ad blockers, Do Not Track, the admin's own browsers not counted).

## When something breaks

`scan-failed` says where a scan failed. The code is `eflScanStopped` and
`eflCountClipFailures` in `esformlab/index.html`:

- `clip`: side, front, back, or none (between clips).
- `device`: phone or desktop, as the page decides it for the scan.
- `stage`, when the scan went on without the clip: `load` (no frames could be loaded),
  `model` (the pose model didn't load), `track` (an error while following the runner),
  `pick` (an error while picking the phase frames).
- `stage`, when the whole scan stopped: `stopped-load`, `stopped-scan`, or `stopped-cards`
  (the review screen was already up, and it stays).

A scan where some clips failed sends both `scan-finished` and `scan-failed`; a stopped scan
sends only `scan-failed`. A cancelled scan sends neither. A stop also sends a `page-error`,
which says where in the code.

`page-error` comes from `trackError` in `shared/site.js`, which pages can also call with an
error they caught. It never sends the error's message: that can hold a file name, an email or
a link. Each error counts once per page load, five at most. An error with none of our code in
its stack (an extension, an app's built-in browser, "Script error.") is not counted.

What neither can show: a tab the phone closes for lack of memory runs no more code, and a scan
that hangs throws nothing. Those only appear as `video-added` without a `scan-finished` or a
`scan-failed`, together with people who cancelled or left.

## Campaign links

Add tags to links you post, for example
`https://endurancesciencelabs.com/esformlab/?utm_source=instagram&utm_campaign=overstride-reel`.

## Rules

- `site.js` posts to Umami itself. Do not add Umami's `<script>` tag: it would run
  outside code on pages with health data, and it sends full URLs. Event-report links
  hold the runner's email in the query (`/esformlab/?setup=1&email=...`).
- What leaves the page is the path, `utm_*` tags, the referring site's address, screen
  size and language. Event data is fixed labels only (for `page-error`, the error's type and a
  line of our own code): never an ID, email, file name, error message, measurement or result. A new kind of data needs the privacy page changed first.
- Not counted: any host but the live site, `/admin/`, `/reference-data/`,
  `/esmetaboliclab/tests/`, browsers sending Global Privacy Control or Do Not Track, and
  any browser the admin has signed in on (`eslNoAnalytics` in localStorage; remove it to
  count that browser again while signed out).
