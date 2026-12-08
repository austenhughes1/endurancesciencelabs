# COROS link

An athlete presses Connect COROS on the coaching dashboard, approves on COROS,
and their runs arrive in Training Analysis. Code: `functions/coros.js` (link,
sync, purge), `functions/coros-lib.js` (reading what COROS answers), the COROS
block in `coaching/index.html`. Runs in only: nothing is written to COROS.

**Status (2026-12-08): built, not deployed, never run against a real COROS
account by us.** What COROS answers was taken from its docs, from calls that
need no account, and from two open-source projects that use real accounts
(mmornati/ai-running-coach, luketmoss/thrive).

## Route

COROS's self-service route: OAuth 2.0 against its MCP server. No push, so ESL
polls. Server: `mcpus.coros.com` (US and other regions). EU and China are
separate servers with separate client registrations; an athlete whose account
lives there can't be assumed to work.

| Fact | Source |
|---|---|
| Registration is open, gives a `client_id`, no secret, no expiry. Remote redirect URIs must be https. The device grant is dropped | tried 2026-12-08 |
| A US client is unknown to the EU and China servers | tried 2026-12-08 |
| A client without a secret may revoke tokens | tried 2026-12-08 |
| Access token 30 days, refresh token 180 days, replaced at each renewal | COROS FAQ; renewal seen by others |
| Activity list is prose, with `LabelId`, `SportType` and timestamps per record | others, real accounts |
| `downloadActivityFitFiles` embeds the FIT; the URL tool gives a link that needs no login, so ESL never uses it | others, real accounts |
| FITs carry contact time, oscillation and step length in standard fields | others, real accounts |
| 50 files per athlete per 24 hours | COROS docs |
| Lap data has contact time, balance, cadence and stride, but laps restart at each workout step: not used | others, real accounts |

**Not known until the first athlete links:** that the token names the COROS
account with a stable `sub`, what the quota error says, and whether COROS's
general terms (no commercial or automated use without written permission)
apply to this route. If the token names no account, no link is made.

## Link

Same guarantees as the Garmin link: PKCE and a 15-minute single-use state; the
callback parks the code; only the signed-in account that started the link can
finish it, with a key only the approving browser got. Tokens live in
`users/{uid}/private/coros`, which no client can read. One COROS account links
to one ESL account (`corosUsers/{hash of sub}`).

The approval is all or nothing: it also covers sleep, cycle data and writing
workouts. `TOOLS` in `coros.js` holds the two tools ESL may call.

## Sync

`corosPoll` runs every 30 minutes; the page also calls `syncCoros` once, right
after linking. Each sync lists the runs of the last 27 days (never from more
than 7 days before the link), newest first, and for each new one:

1. If the athlete's own upload or a Garmin-link run already covers it, it is
   skipped without spending a file.
2. Otherwise its FIT is fetched, parsed in memory and dropped. Session values
   are stored; GPS never is.

At most 40 files per athlete per 24 hours and 10 per sync. A file that fails is
tried 8 times over about 5 days. A quota error pauses files for 3 hours.

An activity list that can't be read in full fails the sync (log: "the activity
list could not be read"): COROS changed its format, fix `parseRecords`. Logs
carry counts and masked error text, never record text.

## One run, once

| Already stored | Then | Result |
|---|---|---|
| Strava copy | COROS sends it | COROS replaces Strava's |
| COROS copy | Strava syncs | Strava's is skipped |
| Own upload (.zip, .fit) | COROS sends it | upload stays |
| COROS copy | athlete uploads it | upload replaces it; Lever marks move |
| Garmin-link copy / COROS copy | the other link sends it | the first one stays |

## Ending

Disconnect marks the link `ending`, revokes both tokens at COROS, deletes every
`source: "coros"` run with its Lever marks and exclusions, then the link. A
purge that fails part-way is finished by the next poll. Account deletion
revokes too. If COROS refuses the refresh token (access removed there, or
lapsed), the card asks the athlete to reconnect; after 30 days the runs go.

## Going live

1. Owner: `node scripts/register-coros-client.js` (writes `functions/.env`).
2. Deploy the Firestore rules first: without them a client could set the
   `coros*` flags on its own user doc.
3. Deploy functions: `createCorosAuthUrl`, `corosCallback`, `finishCorosLink`,
   `syncCoros`, `disconnectCoros`, `corosPoll`, and `adminDeleteUser`,
   `onGarminInbox` (changed).
4. Add the first athlete's uid to `COROS_PREVIEW_UIDS`, push.
5. With that athlete: link, see runs, compare one with the COROS app,
   disconnect, link again. Then `COROS_LIVE = true`.

## History

Recommendation: no backfill over this route. The COROS Training Hub .zip import
already brings the whole history with the same fields in one go; at 40 files a
day this route would take weeks for a few years of runs.
