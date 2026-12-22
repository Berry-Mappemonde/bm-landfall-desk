# BM Landfall Desk

Atlassian Forge app for Codegeist 2026, by Association Berry-Mappemonde. It reads the **current Jira issue** and tells you whether the port call (landfall) described on it is ready for human validation: `READY`, `NEEDS_REVIEW`, or `BLOCKED`, with every reason, the missing or stale evidence, and a recommended action.

Category: **Specialized Industries** (maritime and logistics port-call formalities). The only Codegeist 2026 bonus prize this submission targets is **Best Agents** (`rovo:agent` + `action`). Atlassian MCP (`rovo:mcp`, Preview) and Teamwork Graph are implemented surfaces and optional context. The agent and the MCP tools run the same assessment as the issue panel, on the same issue fields.

## What it does on a real issue

1. A work item carries landfall evidence: the route stop position, the stop zone, and the official port record (position, zone, extraction date, validated yes or no). It may also carry its own verdict thresholds (gap and record-age limits); a threshold it does not set keeps the default below.
2. The **Landfall Desk** panel on the issue reads that evidence, runs the rules below, and shows the verdict with the reasons. Edit the issue (or the form) and the next assessment follows. The panel does not write the verdict onto the issue: each load recomputes it. The subtask idempotency record in Forge KVS keeps the verdict string from the moment the subtask was created.
3. The **Landfall Desk** Rovo agent and the **Landfall Desk MCP** tool (`assess-landfall`) take an issue key (or the issue the user is viewing) and return the same verdict. They are read-only and run as the invoking user.
4. If the verdict is `NEEDS_REVIEW` or `BLOCKED`, one button creates the follow-up subtask, once per issue and verdict. If the sensor is muted, the same button also creates one human-verification subtask. A `READY` verdict creates no subtask. The PICO verdict is not changed.

If the evidence is incomplete, there is **no verdict**: the panel, the agent and the tool say exactly what is missing. A landfall with no official record at all is a legitimate `NEEDS_REVIEW` (`NO_OFFICIAL_RECORD`), not an error.

### Where the evidence is read from

All Jira reads use the official REST API as the current user (`asUser`), so a user only gets a verdict on issues they may see. When a field exists in several places, the first of these wins. The panel does not label each value: it prints a count per origin, for example `2 from the saved evidence property` (`summariseOrigins` in `src/frontend/index.tsx`).

| Priority | Source | How |
| --- | --- | --- |
| 1 | Issue property `bm.landfall.evidence` | Written by the panel form ("Save evidence and assess") with the Edit issues permission. [Issue properties](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-properties/). |
| 2 | Issue fields | Any field, including a custom field, whose display name is one of the labels below (`Landfall stop latitude` and `Stop latitude` both match). Read with `GET /rest/api/3/issue/{issueIdOrKey}?fields=*all&expand=names` ([Get issue](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-issueidorkey-get)). |
| 3 | Description | Lines such as `Stop latitude: 41.9192` or `Stop latitude = 41.9192`, in plain text, lists or a two-column table (Atlassian Document Format). The issue summary is the default stop name. |

| Label | Required | Notes |
| --- | --- | --- |
| Stop latitude, Stop longitude | yes | Decimal degrees. `41,9192` is accepted. |
| Stop zone MRGID | no | Marine Regions MRGID of the stop zone. An unknown stop zone next to a record is a `ZONE_MISMATCH`, as in the PICO rules. |
| Stop name, Stop zone name | no | Display only. |
| Record latitude, Record longitude, Record zone MRGID, Record extracted at, Record validated | all five, if any record field is given | `Record extracted at` is an ISO instant (`2026-08-26T11:14:21Z`) or a calendar day, which `parseEvidence` stores as `YYYY-MM-DDT00:00:00Z`. `Record validated` is accepted by `parseBoolean` in `src/domain/evidence.ts` as yes, true, oui, y, 1 or no, false, non, n, 0. A partly filled record is reported, never guessed. |
| Record id, Record name, Record zone name, Record URL | no | Display and traceability. The record URL is shown first as the source used for this verdict. |
| Review gap km, Block gap km, Review age days, Block age days | no | Verdict thresholds, each optional on its own; a blank field keeps the default (1 km, 5 km, 180 days, 365 days, `DEFAULT_THRESHOLDS` in `src/domain/thresholds.ts`). A set threshold must be a positive finite number (decimal comma accepted, as for coordinates), and each review threshold must be less than its block threshold, defaults included: `Review gap km: 10` alone is rejected because the default block gap is 5 km. An invalid threshold is reported like any other field problem and no verdict is computed from it; the panel form refuses to save it. Only the thresholds actually set are stored, so the others keep following the defaults. The panel, the agent and the tool report the thresholds used (`assessment.thresholds`), and the reason details and recommended action quote those values. |
| AIS or live position name, AIS or live position state, AIS or live position last reading at | no | The AIS or live position of the landfall. State is `live` or `muted` (`muet`, `en ligne` and the alias labels `Sensor reading`, `Sensor name`, `Sensor state` and `Sensor last reading at` are read too); any of these fields makes the state required, and an unusable state or reading time is reported like any other field problem. The sensor **never changes the verdict** — the rules judge the official record only. What it changes is how the verdict may be read: a muted sensor, or one declared live but silent for over 24 hours (`SENSOR_STALE_HOURS` in `src/domain/sensor.ts`), sets `assessment.sensor.badge` to **Muted Sensor / Prediction Only**, shown as a lozenge in the panel and reported by the agent and the MCP tool, and the recommended action states the verdict is a prediction not confirmed by a live reading. No sensor declared is `unknown` and carries no badge. When the verdict is not `READY` and the measurement is muted, the panel button also creates one human-verification subtask. |
| Port citation URLs | no | Background pages, not used for the verdict. An entry is a URL, or `URL \| title`, and entries are separated by ` \|\| `. Ranked from the web address only: 1 public-authority host (`gov`, `mil`, `gouv`, `gob`, `govt`, `gouv.qc.ca`), 2 national hydrographic service (SHOM, NOAA), 3 other sources. Rank 1 (`public_authority`) means a government host, for example a préfecture or a national dataset; it does not mean the port authority. A domain that only looks like a port is rank 3. Directories and blogs stay at rank 3. The panel shows the class in words ("Public authority", "Hydrographic service", "Other source") before each title, not the rank number. |

## Blue Intelligence review, Toloka and Gold

The same panel carries a second mode for a doubtful Blue Intelligence port of entry, saved as the `bm.blueintelligence.review` issue property. It shows the port, tier, Blue Intelligence verdict, doubt reasons and cited evidence excerpts; routes the case Rovo-first; prepares a Toloka export only on disagreement, split human verdicts, or unproven reader independence; and records Gold only after a human previews and submits a decision at `READY_FOR_GOLD`. Agreement is `null` unless reader independence is proven, so one model is never counted as two readers. The read-only `assess-port` Rovo/MCP action returns the same routing, and `caseId=sample-doubtful-port` uses clearly labelled sample data. Toloka status is one of Not prepared, Batch prepared (export), Awaiting world run, or Verdicts imported. This app never calls Toloka, launches a campaign, or spends money; a real pilot needs a fresh world run and explicit approval. See `docs/BLUE_INTELLIGENCE_REVIEW.md`.

At `ROVO_FIRST`, a reviewer can paste, check and save an existing agent reply for that issue and port. The panel validates the reply against the saved evidence. Authorship requires a manual check. Missing evidence blocks both batch preparation and Gold, including on the labelled sample.

External data is deliberately broader than weather: Open-Meteo gives live wind and temperature, Open-Meteo Marine gives waves, and the public keyless Blue Intelligence APIs give nearby ports of entry, the EEZ, approach depth and nearby ProtectedSeas MPAs. Teamwork Graph comments, sibling stopovers, linked Confluence pages, teams and goals remain optional context. Exact HTTPS egress hosts only, no wildcards, coordinates rounded to two decimals, timeouts and UNAVAILABLE fallbacks; no feed changes a verdict by being down. `manifest.yml` declares five exact egress hosts: the four data hosts `https://api.open-meteo.com`, `https://marine-api.open-meteo.com`, `https://api.blueintelligence.online` and `https://blueintelligence.online`, plus `https://challenges.cloudflare.com`, which the public report form uses for Cloudflare Turnstile verification (see "Public report form and web triggers" below).

## Judge path (under 3 minutes, offline)

```bash
npm install
npm test
npm run typecheck
```

Node.js 22 or newer (`package.json` `engines`, and `app.runtime.name: nodejs22.x` in `manifest.yml`). No Atlassian account, no Forge CLI, and no network beyond `npm install` are required for this path.

`npm test` is `vitest run`. `npm run typecheck` is `tsc --noEmit` and exits 0. `npm run test:watch` is the same suite under `vitest` (watch mode). There is no other npm script.

The tests run the PICO vectors, the parsing of fields, description and property, the assessment of arbitrary inputs (including 300 pseudo-random ones checked against the PICO evaluator), the configurable thresholds (defaults unchanged, custom thresholds changing a verdict, invalid thresholds rejected, field and description round-trip), the muted-sensor badge (declared muted, declared live but silent over 24 hours, verdict unchanged, AIS or live position field labels, human-verification subtask when the verdict is not READY and the sensor is muted), the example escales, the live-conditions connector against a fake fetch (success, HTTP error, offline, timeout, malformed body, verdict identical with and without the feed), the marine-conditions connector against a fake fetch (`tests/marine-conditions.test.ts`: waves, depth, `amp_near.items`, HTTP error, offline, timeout, malformed body, verdict identical when the feeds fail), port citation ranking, the verdict source, the panel and the Rovo action against a fake Jira client, the subtask and seed flows, the manifest, the Blue Intelligence review routing and Gold recording (`tests/review.test.ts`), and the Blue Intelligence connector against a fake fetch (`tests/blue-intelligence.test.ts`), the dynamic `landfall-desk-webhook` web trigger (`tests/webtrigger.test.ts`), and the public bilingual report form and its FR/EN toggle (`tests/report-form-webtrigger.test.ts`, `tests/report-form-toggle-i18n.test.ts`). On `main` at `9134087`, `npm test` passes 278 tests in 23 test files.

## Examples: Ajaccio, Marigot and the example escales

Ajaccio and Marigot are two example inputs, not code paths. They prefill the panel form (buttons **Prefill: Ajaccio** and **Prefill: Marigot**, from `landfall.name` in the case file), they are written on the two optional demo issues created by the seed function, and `caseId` (`ajaccio` or `marigot`) lets the agent evaluate one without an issue. A `caseId` call does not read Jira, does not call Teamwork Graph and does not request live conditions (`assessExample` in `src/rovo.ts`). They are named waypoints on NAVIGUIDE `route_2027` (`NAVIGUIDE 2027, La Rochelle to Marigot`).

Beyond them, `src/data/example_escales.json` carries seven **example escales** of the expedition — `la-rochelle` (departure port), `pointe-a-pitre` (Guadeloupe), `fort-de-france` (Martinique), `saint-pierre` (Saint-Pierre-et-Miquelon), `le-port-reunion` (La Réunion), `noumea` (Nouvelle-Calédonie) and `papeete` (Polynésie française). They prefill the panel form (buttons labelled "(example escale)") and answer `caseId` the same way, but the seed does not create issues for them. They are clearly examples, not official records: each stop position is an illustrative port-area coordinate rounded to 3 decimals, and no EEZ MRGID and no official record are supplied, because inventing either would fake the evidence the verdict judges. Assessed as-is, every escale is `NEEDS_REVIEW` (`NO_OFFICIAL_RECORD`) — the honest state of a planned escale whose evidence has not been gathered yet — until real record fields are entered on an issue. Two carry an example sensor pinned to the bundle clock: La Rochelle live (last reading 2026-12-05T18:00:00Z) and Saint-Pierre muted (last reading 2026-11-28T06:00:00Z), which shows the badge below.

The numbers in the table are the fields of `src/data/landfall_cases.json`: `route_stop`, `stop_zone`, `primary_record`, `build_check.gap_km_unrounded`, and `hidden_records`. That file records the copy from the canonical PICO bundle in `Berry-Mappemonde/bm-harbor-spatial` (`provenance.path` `shared/harbor_spatial_bundle.json`, `provenance.commit` `baf880025ddf81bd8c8c83c91b6f80c56c29169d`, `provenance.sha256` `9caba6191ede37adebf79b32d6de16cf7ed8b54f6094b807b0101ee12db38321`). That upstream repository is not modified by this app. The running app does not call the harbor bundle. Its public read-only external calls are the Open-Meteo live-conditions fetch, Open-Meteo Marine waves, and the Blue Intelligence APIs, on the exact hosts `https://api.open-meteo.com`, `https://marine-api.open-meteo.com`, `https://api.blueintelligence.online` and `https://blueintelligence.online`; none of those calls is a case input. `manifest.yml` also declares `https://challenges.cloudflare.com` (five egress hosts in total), used only by the public report form for Cloudflare Turnstile verification. There is no Toloka egress and no API key. `assessmentClock` in the same file is `2026-12-06`. `earthRadiusKm` is `6371.0`, the same constant as `EARTH_RADIUS_KM` in `src/domain/evaluator.ts`. Shown gaps use `formatGapKm` (`Math.round(gap * 10) / 10`). Ages use `ageDays`: whole UTC calendar days from the UTC date of `extracted_at` to the reference date.

Reference date for this table: **2026-12-06**, the clock the examples are pinned to when evaluated with `caseId` and in the tests. Distance is the haversine with Earth radius **6371.0 km**, compared unrounded and shown to 0.1 km, half-up. Age is whole UTC calendar days from `extracted_at` to the reference date.

| Example | Verdict | Shown gap | Age | Why |
| --- | --- | --- | --- | --- |
| `ajaccio` | `READY` | 0.8 km | 102 days | `route_2027` waypoint 41.9192, 8.7386 against BI places-v1 record `6f5fe17a-0790-433a-bf93-ccf1caa83212` (41.9263991, 8.7376029), extracted 2026-08-26T11:14:21Z. Stop zone and record zone are both MRGID 5677, `French Exclusive Economic Zone`. `build_check.gap_km_unrounded` is 0.804743. |
| `marigot` | `BLOCKED` | 12.9 km | 102 days | Waypoint 18.0829, -63.0922 (stop MRGID 8495, `French Exclusive Economic Zone (Collectivity of Saint Martin)`, sovereign France) against Road Bay `290f4bbc-dfc2-4b0c-b7e3-7eb40b524467` (18.1993278, -63.0948151, record MRGID 8412, `British Exclusive Economic Zone (Anguilla)`, sovereign United Kingdom), extracted 2026-08-26T10:43:01Z. Reasons: `ZONE_MISMATCH`, `GAP_OVER_LIMIT`. `build_check.gap_km_unrounded` is 12.949129. The case file has no land-border geometry. [DATA_SOURCES.md](DATA_SOURCES.md) states that the island land border is France and the Netherlands (FR/NL) and that this line is not copied into the app. |

On a real issue the clock is the **current UTC day**, set by the server (`new Date()` in `src/resolvers/index.ts` and `src/rovo.ts`). The panel, the agent and the tool have no date input. An issue holding the Ajaccio `extracted_at` `2026-08-26T11:14:21Z` is aged by `ageDays` against that clock and the default `review_age_days` 180 (the bundle value, in `src/domain/thresholds.ts`; the issue sets no threshold override): age 179 on 2027-02-21 (`READY`) and age 180 on 2027-02-22 (`NEEDS_REVIEW`, `SOURCE_AGING`). Age 365 on 2027-08-26 is still `SOURCE_AGING`; age 366 on 2027-08-27 is `SOURCE_EXPIRED` (default `block_age_days` 365, strict `>`). The Ajaccio `hidden_records` entry `4cdae5b8-8199-4575-a884-48ef391d551e` is unvalidated (`validated: false`, MRGID 48976). `evidenceFromCase` does not pass hidden records or `uncertainty_profile` into the evaluator. Provenance, licences, and the supplementary pages are in [DATA_SOURCES.md](DATA_SOURCES.md).

## For judges

**Rovo is only required for the agent.** The deterministic Jira issue panel works without Rovo. In this app that panel is `jira:issuePanel` in `manifest.yml`. `manifest.yml` declares no Confluence macro module and no Jira Service Management portal module. Production v6.2.0 of the manifest app `1b08a3a4-e569-4157-a084-4c6bdd3b472e` (commit `9134087`, 22 December 2026) is Up-to-date on Jira and on Confluence on `bm-landfall-desk.atlassian.net`; that status is the installed app version on each product. The Landfall Desk agent runs on Rovo, which is what the organiser asked judges to expect ([Codegeist forum, "Will judges test environments have Rovo enabled?"](https://codegeist2026.devpost.com/forum_topics/45901-will-judges-test-environments-have-rovo-enabled)). The optional MCP tools run in Rovo Studio. The offline path above works without Rovo.

Demo video: [https://youtu.be/ZUlgpClFgJg](https://youtu.be/ZUlgpClFgJg) (03:09, English narration with subtitles).

### Install from the install link

Two Forge app ids exist. `manifest.yml` keeps `1b08a3a4-e569-4157-a084-4c6bdd3b472e` (`ari:cloud:ecosystem::app/1b08a3a4-e569-4157-a084-4c6bdd3b472e`). That id is deployed at Forge production **v6.2.0** (major 6) on `bm-landfall-desk.atlassian.net` (commit `9134087`, 22 December 2026), with the **10 scopes** in `manifest.yml`, the five external egress hosts listed below, 6 functions and 2 web triggers. Jira and Confluence are both Up-to-date (verified 22 December 2026). That app was submitted to the Atlassian Marketplace, which disables Forge direct sharing links for this app id. The previous install link for `1b08a3a4-e569-4157-a084-4c6bdd3b472e` returns HTTP 200 showing "Now listed on Atlassian Marketplace" with an "Install via Atlassian Marketplace" link (and Developer Console Distribution shows "No link available" while the listing is Submitted).

Judges install the unlisted Sharing copy, `ari:cloud:ecosystem::app/aae023a3-fa72-4975-8450-c2eb6c3e314b`. It was deployed from the same `main` commit `91340871d561edc1f414bbbabe24add699456e61` (`9134087`), at production **v3.1.0** of that copy (major 3, 22 December 2026), with the same 10 scopes, the same five egress hosts, 6 functions and 2 web triggers, License set to false, and distribution **Sharing with anyone**. It is not linked to the Marketplace. Atlassian keeps a direct install link on this copy so judges can install without waiting for Marketplace approval ([Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/)). A fresh install of this v3.0.0 copy on a clean site (`one-atlas-k7a6c.atlassian.net`, 22 December 2026) showed the 10 scopes and 5 external domains, including `https://challenges.cloudflare.com`, with no organization-administrator or scope warning, and the Landfall Desk issue panel and the Rovo `Landfall Desk` agent worked without configuration.

Marketplace review: Listing ID **1991561333** (v5.0.0 Public) was submitted on 21 December 2026 under [ECOHELP-201241](http://go.atlassian.com/marketplace-support/ECOHELP-201241). A typical review takes 5–10 business days. The Privacy & Security questionnaire was submitted the same day under ECOHELP-200729. The only Codegeist bonus prize targeted remains **Best Agents**. ECOHELP-201241 does not add a bonus prize.

The title of merged pull request #3, `docs: Codegeist submission — app id, prod v2.0.0, install link, Best Agents` (merge `ad9e01b`), records an earlier production deployment of version 2.0.0 of the manifest app; that record is historical. The Sharing copy is a separate Forge app with its own version numbering; it is now at production v3.1.0, deployed from `9134087`. `manifest.yml` stores the manifest app id and has no version field. `package.json` `"version"` is `0.1.0` and is the npm package version. There is no changelog file in the repository.

1. Open the Sharing install link (one-click Jira, unlisted copy aae023a3-fa72-4975-8450-c2eb6c3e314b): `https://developer.atlassian.com/console/install/aae023a3-fa72-4975-8450-c2eb6c3e314b?signature=AYABeJOxROw4pm1%2FCTQ9QzomX64AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB337cKxFRax3w2GJflUU3IwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDE1QzpZzlu%2BZiawB7wIBEIA7RdzUyP5APddVj7tOv72VwWyB7c12diJPPQ6X8AuL6S7qZBeN3wR1AME40SmyD0eVbm%2FlDkDyGk3SalkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHVNWBuT7EU2eSCKvT6OVPrAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMOCwMSHsHaBs%2BNFhxAgEQgDuk7I88jrIvCFdGSSzyE6KtEPskQ89G04BFmLqMAMwNi5CD2CnkfDTTp5KO8JqfqYVwkD053CzjHn6JkgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAVggQ%2BA9EvU6OO6MdH3sZ8QAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAw9Gb91Ma7j7eirM%2BwCARCAOwj0DN2LYmtbLjBBJuF%2F0hEOUlcmPtDQXcKu8a148TEXtZren%2F2WzKA6GtI%2FWw7YoqvCLhfrVGoNBP3lAgAAAAAMAAAQAAAAAAAAAAAAAAAAACFggi%2BhTnmMqGCI2O3P3N%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIUkgv9vGW25yZtwZAU%2FPiKfKCoj%2B2tIhJJYyuLbGR%2F%2Bp4lERGZcoazwPB7qQc8jTyK%2BaNC35pVKr3fAgAD0YmJwS0%3D&product=jira`
2. Choose your Atlassian site and select **Jira**. You must be an admin of that site.
3. Review the permissions and install. `manifest.yml` requests **10 scopes**: `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:user:atlassian`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian`, and `read:graph:goal:atlassian`. It also declares five external egress entries, and the app calls them: `https://api.open-meteo.com` for live conditions, `https://marine-api.open-meteo.com` for marine waves, `https://api.blueintelligence.online` for the Blue Intelligence partner API, and `https://blueintelligence.online` for approach depth and nearby MPAs (four public, keyless, read-only data hosts), plus `https://challenges.cloudflare.com` for Cloudflare Turnstile verification by the public report form. There is no Toloka egress and no API key. The Sharing install and the manifest app request these same 10 scopes. The Sharing copy's production version is v3.1.0 (commit `9134087`, 22 December 2026). The manifest app on `bm-landfall-desk.atlassian.net` is production v6.2.0 (commit `9134087`, 22 December 2026); Jira and Confluence are both Up-to-date (verified 22 December 2026). A later scope addition would be a Forge major version upgrade and would require admin re-consent on redeploy. Who can grant the `read:graph:*` scopes is the install caveat below.
4. Open any Jira work item and click the **Landfall Desk** icon to add the panel. On an issue with no landfall evidence it says what is missing. Click **Prefill: Marigot**, then **Save evidence and assess**: the panel shows `BLOCKED` (12.9 km, `ZONE_MISMATCH`, `GAP_OVER_LIMIT`). Now set the record latitude and longitude to the stop's (`18.0829`, `-63.0922`) and the record zone MRGID to `8495`, and save again: the panel turns `READY` (0.0 km, same zone). The thresholds are editable the same way: click **Prefill: Ajaccio** (0.8 km gap), set **Review gap km** to `0.5` and save: the panel turns `NEEDS_REVIEW` (`GAP_REVIEW`) and shows the thresholds used; clear the field and save to return to the 1 km default. For the sensor badge, click **Prefill: Saint-Pierre (example escale)** and save: `NEEDS_REVIEW` (`NO_OFFICIAL_RECORD`, no record is invented for an example) with the **Muted Sensor / Prediction Only** lozenge and the last reading time; set **AIS or live position state** to `live` with a fresh **AIS or live position last reading at** and the badge disappears, verdict unchanged. On a real issue the panel also shows live wind/temperature at the stop (Open-Meteo), marine waves, EMODnet depth and nearby ProtectedSeas MPAs, or why a feed is unavailable; either way the verdict is the same.
5. In Rovo Chat, open the issue and ask the **Landfall Desk** agent "Is the landfall on this issue ready for validation?", or name another issue ("Assess the landfall on issue LAND-12"). It calls the read-only `assess-landfall` action as you and does not create or change any issue.
6. Optional, Rovo Studio: add the **Landfall Desk MCP** tools (`rovo:mcp` module key `landfall-desk-mcp`, name `Landfall Desk MCP`) to a custom agent. The tools are the read-only `GET` actions `assess-landfall` and `assess-port`, with an optional `issueKey` and a fallback to `context.jira.issueKey` (`src/rovo.ts`, `src/review-rovo.ts`). The manifest marks the module with the Preview comment in `manifest.yml`. Atlassian documents external clients separately ([Rovo MCP](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)). In this repository the action reads Jira through `api.asUser().requestJira` (`src/jira.ts`) and fetches live conditions through `@forge/api` fetch (`src/live-conditions.ts`). It does not call `asApp()`. A non-OK issue read is returned as `status: "ERROR"` (`src/issue-assessment.ts`). `asApp()` is used by the seed (`src/seed.ts`) and by the two web triggers, which have no user identity (`src/webtrigger.ts`, `src/report-form-webtrigger.ts`).
7. Optional demo data: `src/seed.ts` creates one issue per PICO bundle example (Ajaccio, Marigot; the example escales are not seeded), as the app. The summaries are `BM-LANDFALL-AJACCIO — Ajaccio` and `BM-LANDFALL-MARIGOT — Marigot` (the issue key is whatever Jira assigns). Labels are `bm-landfall-demo` plus `landfall-ajaccio` or `landfall-marigot`. Each issue stores the example as description lines and as the `bm.landfall.evidence` property. The invoke command is in [docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md), section 6.

The "Create the recommended subtask" button writes to Jira as the current user. It is rendered only when the verdict is not `READY` (`src/frontend/index.tsx`), so it appears for `NEEDS_REVIEW` and `BLOCKED`. When that verdict is paired with a muted sensor, the same button also creates one human-verification subtask, keyed `bm.landfall.subtask.<issueId>.human-verification`. A `READY` verdict creates no subtask. Saving the evidence form writes one issue property as the current user. The seed and the two web triggers (the `landfall-desk-webhook` sync and the public report form) are the other write paths, and they run as the app. The MIT licence is in [LICENSE](LICENSE).

### Install or redeploy with the Forge CLI

The association's manual steps are [docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md). From the repository root, with Node.js 22, that checklist uses:

```bash
npm install
npm install -g @forge/cli@latest
forge login
forge lint
forge deploy -e production
forge install --demo-site
# or: forge install --site <site>.atlassian.net --product Jira -e production
```

The app id in `manifest.yml` is already `1b08a3a4-e569-4157-a084-4c6bdd3b472e`. Do not replace it. That id is the Marketplace app, deployed at production v6.2.0 (commit `9134087`, 22 December 2026). The judge install link above is the separate Sharing copy `aae023a3-fa72-4975-8450-c2eb6c3e314b`. The checklist lists `forge register` only while explaining a first registration, and `forge site provision` for a demo site. After a scope change it uses `forge install --upgrade`. Confirm the current flags with `forge install --help`. The same file records the local-schema note for `app.rovo` (`forge lint`, `forge deploy`, and `forge deploy --no-verify`). Optional demo issues, once the app is installed:

```bash
forge invoke --environment production --functionKey seed-demo-issues --payload '{"projectKey":"LAND"}'
```

`src/seed.ts` reads `projectKey` or `payload.projectKey`. `LAND` is an example that matches `assertProjectKey` (`[A-Z][A-Z0-9]{1,9}`).

### Scopes: the minimum, and why

`manifest.yml` `permissions.scopes` lists these **10 scopes**. Production v6.2.0 of the manifest app (commit `9134087`, 22 December 2026) is installed with all of them, and so is production v3.1.0 of the Sharing copy. Jira and Confluence are both Up-to-date (verified 22 December 2026). The same manifest declares five external egress hosts under `permissions.external.fetch.backend`, and the app calls those hosts.

| Scope | Used for |
| --- | --- |
| `read:jira-work` | `GET /rest/api/3/issue/{ref}?fields=*all&expand=names` and `GET` `bm.landfall.evidence` (`src/issue-assessment.ts`); `GET /rest/api/3/issue/createmeta/{projectKey}/issuetypes` for the subtask and the seed; `POST /rest/api/3/search/jql` for the seed only (`src/jira.ts`). The agent and the MCP tool use the same issue reads. |
| `write:jira-work` | `PUT` `bm.landfall.evidence` from the panel (`src/issue-assessment.ts`) and from the seed; `POST /rest/api/3/issue` for the follow-up subtask (`src/actions.ts`) and the two demo issues (`src/seed.ts`). |
| `storage:app` | `@forge/kvs` in `src/actions.ts` (`bm.landfall.subtask.<issueId>.<verdict>`, verdict lowercased and `_` replaced by `-`) and in `src/seed.ts` (`bm.landfall.seed.<projectKey>.landfall-<caseId>`). Required by [Forge KVS](https://developer.atlassian.com/platform/forge/storage-reference/kvs/). |
| `read:graph:issue:jira` | Start object of `jiraWorkItemComments` and `jiraWorkItemGoals`, and return type of `jiraSpaceWorkItems`. Work-item ARI built in `jiraWorkItemAri` (`src/graph.ts`). [Teamwork Graph scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/). |
| `read:graph:issue-comment:jira` | Fields selected on `JiraWorkItemComment` in `ISSUE_COMMENTS_QUERY`: `id`, `content`, `createdAt`, `updatedAt`, `webUrl`, `deleted`, plus `author` and `lastEditor` display names. |
| `read:graph:user:atlassian` | Comment author and last editor names, and the Confluence page creator from `confluencePageCreator`. |
| `read:graph:project:jira` | Start object of `jiraSpaceWorkItems` and `atlassianTeamsBySpace`: the Jira space ARI built in `jiraSpaceAri`. |
| `read:graph:page:confluence` | Start object of `confluencePageCreator` for a Confluence page already linked from a comment URL or a Jira remote link. |
| `read:graph:team:atlassian` | Teams returned by `atlassianTeamsBySpace`. |
| `read:graph:goal:atlassian` | Goals returned by `jiraWorkItemGoals`. Documented on the [Teamwork Graph scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/) page (AtlassianGoal). `read:graph:goal-update:atlassian` is not requested: the app does not read goal updates. |

The landfall verdict itself still needs only `read:jira-work`. The seven `read:graph:*` scopes are only for optional Teamwork Graph context. With `write:jira-work` and `storage:app`, the manifest requests 10 scopes. Production v6.2.0 of the manifest app and production v3.1.0 of the Sharing copy (both commit `9134087`, 22 December 2026) include all 10; Jira and Confluence are both Up-to-date (verified 22 December 2026). A further scope addition would be a Forge major version upgrade and would require admin re-consent on redeploy ([App versions](https://developer.atlassian.com/platform/forge/versions/)). Four of the five external egress entries (`permissions.external.fetch.backend`: `https://api.open-meteo.com`, `https://marine-api.open-meteo.com`, `https://api.blueintelligence.online` and `https://blueintelligence.online`) are for live conditions, marine waves, the Blue Intelligence partner API, and Blue Intelligence depth / nearby MPAs. The fifth, `https://challenges.cloudflare.com`, is used by the public report form to verify Cloudflare Turnstile tokens. The app calls those hosts. The four data feeds are public and keyless and need no OAuth scope. There is no Toloka egress and no API key. This repository has no `@forge/llm` dependency and no licence key in `manifest.yml`. The manifest app has a Marketplace listing submitted for approval (Listing ID 1991561333, v5.0.0 Public, ECOHELP-201241, 21 December 2026). That listing is under review. Judges install the unlisted Sharing copy from the install link above. The only Codegeist bonus prize targeted remains Best Agents.


### Live conditions connector (does not change the verdict)

On a real issue assessment, the panel and the Rovo action also fetch current wind and temperature at the route stop from the public [Open-Meteo](https://open-meteo.com/) forecast API (no key), through `@forge/api` fetch, through the public read-only egress host `https://api.open-meteo.com` declared in `manifest.yml`. The same `permissions.external.fetch.backend` list also declares `https://marine-api.open-meteo.com`, `https://api.blueintelligence.online` and `https://blueintelligence.online`, plus `https://challenges.cloudflare.com` for the public report form's Turnstile verification. The four data hosts are keyless. There is no Toloka egress (see [Runtime egress permissions](https://developer.atlassian.com/platform/forge/runtime-egress-permissions/)). Only the stop coordinates, rounded to 2 decimals (about 1 km), are sent; no issue key, summary or user data leaves the app. The result rides beside the assessment as `liveConditions` (`AVAILABLE` with wind, gusts, temperature and the feed instant, or `UNAVAILABLE` with the reason): an HTTP error, a network failure, a 2.5 s timeout or a malformed/out-of-range body all fall back to `UNAVAILABLE`, never to a guessed value. The evaluator never reads it — the test suite asserts the assessment is byte-identical with the feed present, absent or offline — so a missing feed can never falsify a verdict. Built-in examples do not request live conditions: their clock is pinned to 2026-12-06, and a live feed would be anachronistic. Open-Meteo data is a model forecast, not an official warning source.

Use **Refresh conditions** or **Retry conditions** in the Jira panel to check the saved stop
without saving the draft form. The panel re-reads the issue as the viewer and skips the weather
and marine requests if the stop has changed. Reload the issue to see a changed stop. The forecast time and
its age at the last check travel together in the panel and action output. The 2.5-second limit
covers the response body too. A future forecast is unavailable. A sensor reading after the
assessment clock carries the prediction-only badge until the clock catches up or the reading
is corrected. Use an ISO timestamp with a time zone or a calendar day (midnight UTC).

### Marine conditions connector (does not change the verdict)

On a real issue assessment, the panel also fetches Open-Meteo Marine waves, Blue Intelligence approach depth, and nearby ProtectedSeas MPAs from `https://blueintelligence.online/api/landfall/assess` (`amp_near.items`). Coordinates stay rounded to 2 decimals. Waves and depth use a 2.5 s timeout; the AMP assess call uses 4 s so a slow upstream Open-Meteo wait inside Blue Intelligence does not mark nearby MPAs `UNAVAILABLE` too early. A timeout, HTTP error, 404, `ok: false`, or a non-OK AMP status yields `UNAVAILABLE`. The evaluator never reads this context. **Refresh conditions** reloads live and marine feeds together. Open-Meteo Marine data is CC BY 4.0.

### Optional Teamwork Graph context (does not change the verdict)

On an issue assessment, the panel and the Rovo action also call the Teamwork Graph API as the current user. A `caseId` example does not. `src/graph.ts` uses curated queries only: no connector, no persisted-query registration, and no raw Cypher ([curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/)).

- Call: `api.asUser().requestTeamworkGraph(query, variables)` from the Forge backend ([Call the Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/)). Forge apps cannot call the graph as the app.
- Argument: the work-item ARI `ari:cloud:jira:{cloudId}:issue/{issueId}` ([Understanding ARIs](https://developer.atlassian.com/platform/teamwork-graph/understanding-aris/), [Direct object querying](https://developer.atlassian.com/platform/teamwork-graph/direct-object-querying/)). Sibling stopovers and teams start from `ari:cloud:jira:{cloudId}:project/{projectId}`.
- Queries: `jiraWorkItemComments(id: $id, first: 25)` (`ISSUE_COMMENTS_QUERY`), then `jiraSpaceWorkItems`, `atlassianTeamsBySpace`, `jiraWorkItemGoals`, and `confluencePageCreator` when a page id is already known. The app does not pass `since` on comments. The comment above that query, and the panel headings in `src/frontend/index.tsx`, call the window the last 30 days. `pageInfo.hasNextPage` sets `truncated`; the panel then says more than the 25 shown exist. Comments with `deleted: true` are left out of the list.
- There is no curated query from a Jira work item to Confluence pages. Linked pages are discovered from comment URLs and `GET /rest/api/3/issue/{key}/remotelink`, then named with `confluencePageCreator`. A page link is kept only when the URL itself contains the matched page path. Sibling work items come from `jiraSpaceWorkItems`, which returns every work item in the project. Only those that assess as landfalls are listed, at most 4 assessments or 2500 ms. Those fleet verdicts never rewrite the current issue verdict.
- Each Teamwork Graph request has a 3000 ms timeout (`TEAMWORK_GRAPH_TIMEOUT_MS` in `src/graph.ts`), so a graph that never answers cannot stop the panel or the Rovo action from returning the verdict.
- If the comments HTTP call is not OK, the client throws, the body has GraphQL `errors`, the cloud id or issue id is missing, or the lookup is omitted, `loadGraphContext` returns `UNAVAILABLE` and does not throw. A successful body with no `jiraWorkItemComments` connection is `AVAILABLE` with an empty list (the code comment cites [missing scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/#what-happens-when-a-scope-is-missing)). If the author-name selection fails or returns no comments, the app retries the comments query without `author` / `lastEditor`. Extra slices fail on their own and leave a note. In every one of those cases the verdict is the issue assessment. The panel states that the verdict does not depend on the graph.

This repository does not record a Teamwork Graph preview date. The call site is `api.asUser().requestTeamworkGraph` ([Call the Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/)).

**Install caveat:** Atlassian documentation still states that granting Teamwork Graph scopes may require an organization administrator ([Limitations and considerations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/)). On 6 December 2026 at 14:55 (America/Toronto), a `forge install` (development environment) on the demo site `bm-landfall-desk.atlassian.net` (install `daa1e0c9-2505-4411-b2ce-b0b3cb657547`) accepted `read:graph:issue:jira` and `read:graph:issue-comment:jira` without an organization administrator, as recorded in the project notes and the V9 audit of the same day. Production v6.2.0 of the manifest app (commit `9134087`, 22 December 2026) includes all 10 scopes from `manifest.yml`. Jira and Confluence are both Up-to-date (verified 22 December 2026). The 6 December development install recorded above covered the original two graph scopes. A further scope addition would be a Forge major version upgrade and would require admin re-consent on redeploy. The same checklist describes the Forge demo site as Jira, Confluence, Jira Service Management and Rovo, and links [Provision a demo development site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/). `assessEvidence` does not read the graph result: comments, sibling stopovers, pages, teams, goals, an empty list, and `UNAVAILABLE` all leave the verdict as the issue assessment.

### Why this meets the prize criteria

- **Technological Implementation**: the panel, the agent and the MCP tool read the live Jira issue through the official REST API as the invoking user, parse it (issue property, labelled fields, Atlassian Document Format description), and run one deterministic evaluator. There is no hard-coded demo path: Ajaccio, Marigot and the seven example escales are prefilled examples of the same inputs.
- **Best Agents**: a `rovo:agent` with two read-only actions. `assess-landfall` reads the user's current issue (or a named one), explains each reason, says what is missing, and refuses to guess on incomplete evidence. `assess-port` reports the doubtful-port review. Both actions ignore any date from the model, because the clock is server-side ([Rovo agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/), [Rovo action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/)).
- **Specialized Industries**: a readiness check before a decision (missing or stale evidence, gap, zone) on maritime port-call requests.

## Codegeist 2026 Submission Tracks

The only bonus prize targeted is **Best Agents**. The MCP and Teamwork Graph sections below describe implemented surfaces.

### 1. Best Agents (selected bonus prize)

- **Module**: `rovo:agent` key `landfall-desk-agent` (`modules.rovo:agent` in manifest.yml)
- **Actions**: `action` keys `assess-landfall` (function `assess-landfall-fn`) and `assess-port` (function `assess-port-fn`) in `modules.action` of manifest.yml
- **Behaviour**: The agent calls the read-only `assess-landfall` action on the user's current issue (or a named issue key). It reports the verdict, assessment clock, every reason, the gap, missing or stale evidence, the recommended action, the source used for the verdict, and then the background pages with their class in words (public authority, hydrographic service, other source). A public-authority host is not the port authority. It never invents coordinates, dates, distances, zones, record IDs, or sources. It does not create or edit Jira issues. For a doubtful Blue Intelligence port it calls the read-only `assess-port` action and reports the review route, Toloka status and Gold state.
- **Conversation starters** (`conversationStarters` of `landfall-desk-agent` in manifest.yml): "Is the landfall on this issue ready for validation?", "Review the doubtful Blue Intelligence port on this issue", "Why is this landfall blocked?", "Assess the landfall on issue LAND-12".
- **Follow-up prompt** (`followUpPrompt` of `landfall-desk-agent` in manifest.yml): suggests at most two short follow-ups drawn only from the verdict just given (explanation of a reason code, or what to add to improve the verdict). Never suggests creating or editing Jira issues.

### 2. Atlassian MCP (Model Context Protocol, Preview)

Implemented `rovo:mcp` surface. This submission does not enter the Atlassian MCP bonus prize.

- **Module**: `rovo:mcp` key `landfall-desk-mcp` (`modules.rovo:mcp` in manifest.yml)
- **Tools**: `assess-landfall` and `assess-port`, exposed as MCP tools for custom agents in Rovo Studio (Preview)
- **Inputs**: optional `issueKey` (string) and optional `caseId` (string: `ajaccio`, `marigot`, an example escale id, or `sample-doubtful-port` for `assess-port`)
- **Behaviour**: `assess-landfall` is the same read-only landfall assessment as the agent. It falls back to `context.jira.issueKey` when `issueKey` is omitted (`runAssessment` in src/rovo.ts). A landfall `caseId` evaluates the built-in example at the bundle clock without calling Jira or Teamwork Graph. `assess-port` (`src/review-rovo.ts`) reports the doubtful-port review. `caseId=sample-doubtful-port` uses the labelled sample and does not read Jira. Any other review `caseId` returns an unknown-case error.
- **Manifest note**: Marked with the Preview comment above `rovo:mcp` in manifest.yml. Atlassian documents external clients separately ([Rovo MCP](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)).

### 3. Teamwork Graph (optional context)

Implemented Teamwork Graph context. This submission does not enter the Teamwork Graph bonus prize. Graph context does not change the landfall verdict.

- **Scopes**: `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:user:atlassian`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian`, and `read:graph:goal:atlassian` (`permissions.scopes` in manifest.yml)
- **Curated queries**: `jiraWorkItemComments`, `jiraSpaceWorkItems`, `atlassianTeamsBySpace`, `jiraWorkItemGoals`, `confluencePageCreator` (src/graph.ts)
- **Call site**: `api.asUser().requestTeamworkGraph` from the Forge backend (`asUserGraph` in src/graph.ts)
- **Window**: Last 30 days (panel headings in src/frontend/index.tsx, code comment above the query)
- **Truncation**: `pageInfo.hasNextPage` sets `truncated`; the panel then says more than the 25 shown exist.
- **Deleted comments**: Left out of the list (`deleted: true` filtered).
- **Does not change the verdict**: If the HTTP call is not OK, the body has GraphQL `errors`, the cloud id or issue id is missing, or the lookup is omitted, `loadGraphContext` returns `UNAVAILABLE` and does not throw. A successful body with no `jiraWorkItemComments` connection is `AVAILABLE` with an empty list. Extra slices that fail stay empty. Fleet verdicts on sibling issues are context only. In every case the verdict is the issue assessment. The panel states that the verdict does not depend on the graph.
- **Install caveat**: Atlassian documentation states granting graph scopes may require an organization administrator ([Limitations and considerations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/)). On 6 December 2026 at 14:55 (America/Toronto), a `forge install` on the demo site `bm-landfall-desk.atlassian.net` accepted the original two graph scopes without an organization administrator (see the install caveat in the Scopes section). Production v6.2.0 of the manifest app (commit `9134087`, 22 December 2026) includes all 10 scopes. Jira and Confluence are both Up-to-date (verified 22 December 2026).

### Docs followed

- [Rovo MCP module (`rovo:mcp`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/): two read-only `GET` actions, `assess-landfall` and `assess-port`, exposed as tools.
- [Manifest, `app.rovo` metadata](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo-metadata): `tag`, `description` and `keywords` are present on `app.rovo` in `manifest.yml`. `docs/J1_CHECKLIST.md` records that this block is required for `rovo:mcp` from 5 January 2027, and records a local `forge lint` caveat for the field.
- [Rovo Agent module (`rovo:agent`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/): `icon`, `conversationStarters`, `followUpPrompt`, `actions`.
- [Rovo Action module (`action`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/): `actionVerb: GET`, typed optional inputs, and no trust in model-supplied values (the assessment clock is fixed server-side).
- [Build a Rovo MCP hello world app](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/): the `context` object on the action payload (`context.jira.issueKey`), used to default to the user's current issue.
- [Read Jira issues with a Rovo MCP tool](https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/): `asUser().requestJira` with `read:jira-work`, scopes limited to what the functions call.
- [Product fetch: `asUser` and `asApp`](https://developer.atlassian.com/platform/forge/runtime-reference/fetch-api/#product-authentication): the panel, the agent and the MCP tools read and write issues as the user; the optional seed and the two web triggers run as the app.
- [Forge resolver](https://developer.atlassian.com/platform/forge/runtime-reference/forge-resolver/): the panel backend reads the issue from the request `context.extension.issue`, not from the browser payload.
- [Jira issue panel module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/): UI Kit (`render: native`) with the required `icon`.
- [UI Kit `Form`](https://developer.atlassian.com/platform/forge/ui-kit/components/form/) with `useForm`, [`Textfield`](https://developer.atlassian.com/platform/forge/ui-kit/components/textfield/) and [`useProductContext`](https://developer.atlassian.com/platform/forge/ui-kit/hooks/use-product-context/): the evidence form on the issue. (`view.getContext` is documented for Custom UI, so the UI Kit panel uses `useProductContext`.)
- [Call the Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/): `api.asUser().requestTeamworkGraph`, Preview, as the current user only.
- [Curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/): `jiraWorkItemComments`, `jiraSpaceWorkItems`, `atlassianTeamsBySpace`, `jiraWorkItemGoals`, `confluencePageCreator` (no registration, no raw Cypher).
- [Teamwork Graph scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/): one read scope per object type; missing scopes return empty results, not errors.
- [Understanding ARIs](https://developer.atlassian.com/platform/teamwork-graph/understanding-aris/) and [Direct object querying](https://developer.atlassian.com/platform/teamwork-graph/direct-object-querying/): work-item ARI `ari:cloud:jira:{siteId}:issue/{issueId}`.
- [Limitations and considerations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/): Atlassian documents an org-admin install requirement, Jira/Confluence only, Runs on Atlassian recommended (this app has five declared egress hosts: four public read-only data hosts, `https://api.open-meteo.com` for live conditions, `https://marine-api.open-meteo.com` for marine waves, `https://api.blueintelligence.online` for the Blue Intelligence partner API, and `https://blueintelligence.online` for depth and nearby MPAs, plus `https://challenges.cloudflare.com` for the public report form's Turnstile verification; no Toloka egress and no API key). A recorded `forge install` on `bm-landfall-desk.atlassian.net` on 6 December 2026 at 14:55 (America/Toronto) accepted the two graph scopes without an organization administrator (see the install caveat above).
- [Jira REST API: Get issue and issue properties](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-properties/): reading the fields and the stored evidence property.
- [Key-Value Store](https://developer.atlassian.com/platform/forge/storage-reference/kvs/): `@forge/kvs` with the `storage:app` scope, for idempotent subtask keys.
- [Permissions](https://developer.atlassian.com/platform/forge/manifest-reference/permissions/): minimum scopes.
- [Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/): submitting the manifest app id to the Marketplace disables its direct sharing link. Judges use the unlisted Sharing copy and the install link in "Install from the install link".
- [Provision a demo development site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) and [Getting started with Forge](https://developer.atlassian.com/platform/forge/getting-started/): `forge site provision`, `forge install --demo-site`, scoped API token login.
- [Forge CLI: deploy](https://developer.atlassian.com/platform/forge/cli-reference/deploy/), [install](https://developer.atlassian.com/platform/forge/cli-reference/install/), [login](https://developer.atlassian.com/platform/forge/cli-reference/login/).

## Rules

`evaluateHarbor` follows the PICO vectors in `src/data/evaluator_test_vectors.json`. [DATA_SOURCES.md](DATA_SOURCES.md) states that this file was copied byte for byte from `shared/evaluator_test_vectors.json` in the harbor bundle. The upstream file is not in this repository. `assessEvidence` runs that function on any evidence (an issue, the form, an example); `evaluateLandfall` does the same for one built-in example. The reference date is injected: the examples and the tests pin it to 2026-12-06, and the live panel, agent and tool pass the server's current UTC day.

The four limits below are thresholds. Their defaults are the PICO bundle values (`review_gap_km` 1, `block_gap_km` 5, `review_age_days` 180, `block_age_days` 365, in `src/domain/thresholds.ts`); an issue may override any of them with the threshold fields above, and the built-in examples use the defaults. The bullets state the defaults. Every assessment reports the thresholds it used, and an unusable threshold set (not positive and finite, or a review threshold not below its block threshold) is rejected before any verdict: `parseEvidence` reports it as a field problem, and `assessEvidence` and `evaluateHarbor` throw.

Blocked if any of these is true:

- the stop EEZ MRGID differs from the record EEZ MRGID, including a null stop zone when a record is present (`ZONE_MISMATCH`)
- the unrounded gap is greater than the block gap threshold, 5 km by default (`GAP_OVER_LIMIT`)
- the record is older than the block age threshold, 365 days by default (`SOURCE_EXPIRED`)

Needs review, when nothing above applies, if any of these is true:

- the record is not validated (`NOT_VALIDATED`)
- the unrounded gap is from the review gap threshold through the block gap threshold inclusive, 1 km through 5 km by default (`GAP_REVIEW`)
- the record is from the review age threshold through the block age threshold old inclusive, 180 through 365 days by default (`SOURCE_AGING`)
- there is no official record (`NO_OFFICIAL_RECORD`); gap, age, and zone are then left empty
- `extracted_at` is unparsable or after the reference date (`SOURCE_DATE_INVALID`)

Ready only when none of these apply. A blocking reason outranks a review reason. Every triggered reason is listed in the order `ZONE_MISMATCH`, `GAP_OVER_LIMIT`, `SOURCE_EXPIRED`, `NOT_VALIDATED`, `GAP_REVIEW`, `SOURCE_AGING`, `NO_OFFICIAL_RECORD`, `SOURCE_DATE_INVALID`.

Port citation rank is not a verdict input. It does not add a reason and they do not change `READY`, `NEEDS_REVIEW`, or `BLOCKED`.

The NaviMap uncertainty profile sizes a halo in the spatial app. It is stored on the case and is not a verdict input.

## Public report form and web triggers

`manifest.yml` declares two dynamic web triggers (`response.type: dynamic`, `urlFormat: v2`), backed by 6 functions in total (`resolver`, `assess-landfall-fn`, `assess-port-fn`, `seed-demo-issues`, `landfall-webtrigger-fn`, `public-report-form-fn`). Web triggers have no Atlassian user identity, so both reach Jira as the app (`asApp()`), with the already-granted `write:jira-work` and `storage:app` scopes.

- **`landfall-desk-webhook`** (`src/webtrigger.ts`): returns the Landfall Desk verdict JSON for an issue key. Incoming calls must carry the shared secret from the Forge environment variable `LANDFALL_WEBHOOK_SECRET` (header `x-landfall-secret` or `Authorization: Bearer`), compared in constant time. An optional `sync: true` writes the review snapshot to the `bm.blueintelligence.review` issue property and never records a Gold approval.
- **`public-report-form`** (`src/report-form-webtrigger.ts`, `src/report-form-html.ts`): serves a bilingual FR/EN report form whose links are HMAC-SHA256 signed (`sig`, `exp`, language, report type, tab), including the FR/EN toggle, which translates only untouched default Summary and Description prefills. A submission is checked with Cloudflare Turnstile (siteverify on `https://challenges.cloudflare.com`), a honeypot, a Forge KVS rate limit, and attachment type and magic-byte checks, then creates a Jira ticket in project `BMLT` as the app and uploads accepted attachments. If a required secret is missing, the form answers that it is not configured.

Forge environment variable names (values are never stored in this repository):

| Name | Used by | Required |
| --- | --- | --- |
| `REPORT_FORM_HMAC_SECRET` | `public-report-form` signed links | yes, otherwise the form is not configured |
| `TURNSTILE_SITE_KEY` | `public-report-form` Turnstile widget | yes, otherwise the form is not configured |
| `TURNSTILE_SECRET_KEY` | `public-report-form` Turnstile siteverify | yes, otherwise the form is not configured |
| `REPORT_PROJECT_KEY` | target project of report tickets | no, default `BMLT` |
| `REPORT_ISSUE_TYPE_ID` | issue type of report tickets (numeric id) | no, default `10006` |
| `LANDFALL_WEBHOOK_SECRET` | `landfall-desk-webhook` shared secret | yes for that webhook |

## Layout

Forge resolves function handlers relative to `src/`.

| Path | Role |
| --- | --- |
| `manifest.yml` | `jira:issuePanel`, `function` (6 functions), `rovo:agent`, `rovo:mcp`, the read-only `action` module (`actionVerb: GET`, optional `issueKey` and `caseId` inputs), two dynamic `webtrigger` modules (`landfall-desk-webhook`, `public-report-form`, `urlFormat: v2`), 10 scopes, 5 egress hosts, and `app.rovo` metadata |
| `static/assets/icons/landfall-desk.svg` | Icon for the Rovo agent and the issue panel |
| `src/data/landfall_cases.json` | The two PICO bundle cases, the bundle provenance, and supplementary context |
| `src/data/example_escales.json` | Seven example escales (illustrative positions, no invented record or MRGID) |
| `src/domain/sensor.ts` | Sensor standing and the Muted Sensor / Prediction Only badge; never a verdict input. Form labels name the AIS or live position |
| `src/live-conditions.ts` | Live wind/temperature connector (Open-Meteo) with offline fallback; context only |
| `src/marine-conditions.ts` | Marine waves, EMODnet depth and nearby ProtectedSeas MPAs with offline fallback; context only |
| `src/data/evaluator_test_vectors.json` | The PICO golden vectors, byte-identical to the upstream file |
| `src/domain/evaluator.ts` | Haversine, age, the verdict rules, and `assessEvidence` for any evidence |
| `src/domain/citations.ts` | Background-page rank (1 public-authority host, 2 hydrographic service, 3 other) No Forge import and no `fetch` |
| `src/domain/evidence.ts` | Reading evidence from the issue property, labelled fields and description (ADF), parsing and validation |
| `src/domain/thresholds.ts` | Default verdict thresholds, their labels, validation and resolution over the defaults |
| `src/domain/types.ts` | Shared types |
| `src/domain/cases.ts` | Loads the bundle clock, the bundle cases and the example escales, and their form prefill |
| `src/jira.ts` | Jira REST client (`asUser`, and `asApp` for the seed and the web triggers), reduced to one interface |
| `src/issue-assessment.ts` | Reads the current issue and assesses it; saves the evidence property |
| `src/graph.ts` | Optional Teamwork Graph curated queries (comments, sibling stopovers, teams, goals, Confluence page creator); never throws into the verdict path |
| `src/panel.ts` | What the panel loads and saves, including optional graph, live and marine context |
| `src/resolvers/index.ts` | Panel resolver: `loadPanel`, `saveEvidence`, `createSubtask`, `saveSampleReview`, `saveRovoReading`, `prepareTolokaBatch`, `recordGoldDecision`. The issue comes from the request context |
| `src/seed.ts` | Optional, idempotent creation of the two example issues, as the app |
| `src/actions.ts` | Idempotent subtask creation, as the current user. KVS key `bm.landfall.subtask.<issueId>.<verdict>` with the verdict lowercased and `_` turned into `-` (`needs-review`, `blocked`). When the verdict is not `READY` and the sensor is muted, also `bm.landfall.subtask.<issueId>.human-verification` |
| `src/rovo.ts` | Read-only `assess-landfall` for the agent and the MCP tool. Ignores any clock supplied by the model |
| `src/review-rovo.ts` | Read-only `assess-port` for the agent and the MCP tool |
| `src/webtrigger.ts` | Dynamic web trigger `landfall-desk-webhook`: shared-secret check (`LANDFALL_WEBHOOK_SECRET`), landfall verdict JSON, optional sync of `bm.blueintelligence.review` as the app; never approves Gold |
| `src/report-form-webtrigger.ts` | Public report form web trigger `public-report-form`: HMAC-signed links, Turnstile, honeypot, KVS rate limit, attachment checks, BMLT ticket creation as the app |
| `src/report-form-html.ts` | Bilingual FR/EN HTML of the public report form, with the signed FR/EN toggle |
| `src/frontend/index.tsx` | UI Kit panel: verdict, verdict source, background-page links, reasons, live and marine conditions, optional graph context, evidence form, example buttons |
| `tests/` | PICO vectors; evidence parsing; arbitrary-input assessment; live and marine connectors against a fake fetch; panel, Rovo action, subtask and seed against a fake Jira; manifest |
| `docs/J1_CHECKLIST.md` | Manual Atlassian steps for the association |

The manifest app id is `1b08a3a4-e569-4157-a084-4c6bdd3b472e` (`ari:cloud:ecosystem::app/1b08a3a4-e569-4157-a084-4c6bdd3b472e` in `manifest.yml`). Do not replace it. Judges install the unlisted Sharing copy `aae023a3-fa72-4975-8450-c2eb6c3e314b`. Do not commit tokens or `.forge/` credentials.

## What this repository does not contain

Forge production of the manifest app `1b08a3a4-e569-4157-a084-4c6bdd3b472e` is version 6.2.0 (major 6), deployed 22 December 2026 from commit `9134087` on `bm-landfall-desk.atlassian.net`, with the 10 scopes, 5 egress hosts, 6 functions and 2 web triggers in `manifest.yml`. Jira and Confluence are both Up-to-date (verified 22 December 2026). That app is in Marketplace review (Listing ID 1991561333, ECOHELP-201241). Judges install the unlisted Sharing copy `aae023a3-fa72-4975-8450-c2eb6c3e314b` (production v3.1.0 of that copy, commit `9134087`, 22 December 2026, same 10 scopes and 5 egress hosts, License false, Sharing with anyone; fresh clean-site install verified on `one-atlas-k7a6c.atlassian.net`). The title of merged pull request #3 records an earlier production deployment of version 2.0.0 of the manifest app; that record is historical. `manifest.yml` has no version field. `package.json` `"version"` remains `0.1.0`. There is no changelog file. The panel, the seed function, the Rovo actions and the Teamwork Graph call are tested against fake clients that follow the documented shapes, and the UI Kit panel is type-checked, not rendered. This repository contains no developer account, no site, and no `forge login`. On a site, confirm that the curated query is accepted, and that a declined or missing graph still leaves the verdict path unchanged. A recorded `forge install` on `bm-landfall-desk.atlassian.net` on 6 December 2026 at 14:55 (America/Toronto) accepted the original two graph scopes without an organization administrator; production of the manifest app has since been installed with all 10 scopes (v5.0.0 on 21 December 2026, then v6.1.0 and v6.2.0 on 22 December 2026) (see the install caveat above). The manual checklist is [docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md).

## Licence

MIT. See [LICENSE](LICENSE). The embedded facts keep the licences of their upstream sources, including CC-BY 4.0 for Maritime Boundaries v12. See [DATA_SOURCES.md](DATA_SOURCES.md).

