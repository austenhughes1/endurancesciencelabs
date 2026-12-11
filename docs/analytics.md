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

## Campaign links

Add tags to links you post, for example
`https://endurancesciencelabs.com/esformlab/?utm_source=instagram&utm_campaign=overstride-reel`.

## Rules

- `site.js` posts to Umami itself. Do not add Umami's `<script>` tag: it would run
  outside code on pages with health data, and it sends full URLs. Event-report links
  hold the runner's email in the query (`/esformlab/?setup=1&email=...`).
- What leaves the page is the path, `utm_*` tags, the referring site's address, screen
  size and language. Event data is fixed labels only: never an ID, email, file name,
  measurement or result. A new kind of data needs the privacy page changed first.
- Not counted: any host but the live site, `/admin/`, `/reference-data/`,
  `/esmetaboliclab/tests/`, browsers sending Global Privacy Control or Do Not Track, and
  any browser the admin has signed in on (`eslNoAnalytics` in localStorage; remove it to
  count that browser again while signed out).
