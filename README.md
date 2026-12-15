# BM Landfall Desk

Atlassian Forge app for Codegeist 2026, by Association Berry-Mappemonde. It reads the **current Jira issue** and tells you whether the port call (landfall) described on it is ready for human validation: `READY`, `NEEDS_REVIEW`, or `BLOCKED`, with every reason, the missing or stale evidence, and a recommended action.

Category: **Specialized Industries** (maritime and logistics port-call formalities). The only bonus prize targeted is **Best Agents** (`rovo:agent` + `action`). The agent and the MCP tool run the same assessment as the issue panel, on the same issue fields.

## What it does on a real issue

1. A work item carries landfall evidence: the route stop position, the stop zone, and the official port record (position, zone, extraction date, validated yes or no).
2. The **Landfall Desk** panel on the issue reads that evidence, runs the rules below, and shows the verdict with the reasons. Edit the issue (or the form) and the next assessment follows. The panel does not write the verdict onto the issue: each load recomputes it. The subtask idempotency record in Forge KVS keeps the verdict string from the moment the subtask was created.
3. The **Landfall Desk** Rovo agent and the **Landfall Desk MCP** tool (`assess-landfall`) take an issue key (or the issue the user is viewing) and return the same verdict. They are read-only and run as the invoking user.
4. If the verdict is `NEEDS_REVIEW` or `BLOCKED`, one button creates the follow-up subtask, once per issue and verdict. The same click also creates one human-verification subtask when the issue has no live sensor reading. A `READY` verdict with no sensor reading shows that button for the verification subtask only.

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
| Record id, Record name, Record zone name, Record URL | no | Display and traceability. A record URL becomes a source link and a ranked port citation. |
| Port citation URLs | no | Space-separated http(s) links. Ranked with the record URL: 1 official port authority, 2 national hydrographic service (SHOM, NOAA), 3 other sources. |
| Sensor reading | no | A number, or live / measured / observed. Missing, blank, or anything else shows the Muted Sensor / Prediction Only badge. The badge does not change the verdict. |

## Judge path (under 3 minutes, offline)

```bash
npm install
npm test
npm run typecheck
```

Node.js 22 or newer (`package.json` `engines`, and `app.runtime.name: nodejs22.x` in `manifest.yml`). No Atlassian account, no Forge CLI, and no network beyond `npm install` are required for this path.

`npm test` is `vitest run`. On this tree it reports **101 tests passed, 7 files**. `npm run typecheck` is `tsc --noEmit` and exits 0. `npm run test:watch` is the same suite under `vitest` (watch mode). There is no other npm script.

The tests run the PICO vectors, the parsing of fields, description and property, the assessment of arbitrary inputs (including 300 pseudo-random ones checked against the PICO evaluator), port citation ranking, the muted-sensor badge, the panel and the Rovo action against a fake Jira client, the subtask and seed flows, and the manifest.

## Examples: Ajaccio and Marigot

Ajaccio and Marigot are two example inputs, not code paths. They prefill the panel form (buttons **Prefill: Ajaccio** and **Prefill: Marigot**, from `landfall.name` in the case file), they are written on the two optional demo issues created by the seed function, and `caseId` (`ajaccio` or `marigot`) lets the agent evaluate one without an issue. A `caseId` call does not read Jira and does not call Teamwork Graph (`assessExample` in `src/rovo.ts`). They are named waypoints on NAVIGUIDE `route_2027` (`NAVIGUIDE 2027, La Rochelle to Marigot`).

The numbers in the table are the fields of `src/data/landfall_cases.json`: `route_stop`, `stop_zone`, `primary_record`, `build_check.gap_km_unrounded`, and `hidden_records`. That file records the copy from the canonical PICO bundle in `Berry-Mappemonde/bm-harbor-spatial` (`provenance.path` `shared/harbor_spatial_bundle.json`, `provenance.commit` `baf880025ddf81bd8c8c83c91b6f80c56c29169d`, `provenance.sha256` `9caba6191ede37adebf79b32d6de16cf7ed8b54f6094b807b0101ee12db38321`). That upstream repository is not modified by this app. The running app does not call the harbor bundle or any other maritime API. `assessmentClock` in the same file is `2026-12-06`. `earthRadiusKm` is `6371.0`, the same constant as `EARTH_RADIUS_KM` in `src/domain/evaluator.ts`. Shown gaps use `formatGapKm` (`Math.round(gap * 10) / 10`). Ages use `ageDays`: whole UTC calendar days from the UTC date of `extracted_at` to the reference date.

Reference date for this table: **2026-12-06**, the clock the examples are pinned to when evaluated with `caseId` and in the tests. Distance is the haversine with Earth radius **6371.0 km**, compared unrounded and shown to 0.1 km, half-up. Age is whole UTC calendar days from `extracted_at` to the reference date.

| Example | Verdict | Shown gap | Age | Why |
| --- | --- | --- | --- | --- |
| `ajaccio` | `READY` | 0.8 km | 102 days | `route_2027` waypoint 41.9192, 8.7386 against BI places-v1 record `6f5fe17a-0790-433a-bf93-ccf1caa83212` (41.9263991, 8.7376029), extracted 2026-08-26T11:14:21Z. Stop zone and record zone are both MRGID 5677, `French Exclusive Economic Zone`. `build_check.gap_km_unrounded` is 0.804743. |
| `marigot` | `BLOCKED` | 12.9 km | 102 days | Waypoint 18.0829, -63.0922 (stop MRGID 8495, `French Exclusive Economic Zone (Collectivity of Saint Martin)`, sovereign France) against Road Bay `290f4bbc-dfc2-4b0c-b7e3-7eb40b524467` (18.1993278, -63.0948151, record MRGID 8412, `British Exclusive Economic Zone (Anguilla)`, sovereign United Kingdom), extracted 2026-08-26T10:43:01Z. Reasons: `ZONE_MISMATCH`, `GAP_OVER_LIMIT`. `build_check.gap_km_unrounded` is 12.949129. The case file has no land-border geometry. [DATA_SOURCES.md](DATA_SOURCES.md) states that the island land border is France and the Netherlands (FR/NL) and that this line is not copied into the app. |

On a real issue the clock is the **current UTC day**, set by the server (`new Date()` in `src/resolvers/index.ts` and `src/rovo.ts`). The panel, the agent and the tool have no date input. An issue holding the Ajaccio `extracted_at` `2026-08-26T11:14:21Z` is aged by `ageDays` against that clock and `review_age_days` 180 in `src/data/landfall_cases.json`: age 179 on 2027-02-21 (`READY`) and age 180 on 2027-02-22 (`NEEDS_REVIEW`, `SOURCE_AGING`). Age 365 on 2027-08-26 is still `SOURCE_AGING`; age 366 on 2027-08-27 is `SOURCE_EXPIRED` (`block_age_days` 365, strict `>`). The Ajaccio `hidden_records` entry `4cdae5b8-8199-4575-a884-48ef391d551e` is unvalidated (`validated: false`, MRGID 48976). `evidenceFromCase` does not pass hidden records or `uncertainty_profile` into the evaluator. Provenance, licences, and the supplementary pages are in [DATA_SOURCES.md](DATA_SOURCES.md).

## For judges

**Requires an Atlassian Cloud site with Rovo enabled.** The Landfall Desk agent and the MCP tool run on Rovo, as the organiser asked judges to expect ([Codegeist forum, "Will judges test environments have Rovo enabled?"](https://codegeist2026.devpost.com/forum_topics/45901-will-judges-test-environments-have-rovo-enabled)). The Jira issue panel needs only Jira. Rovo is not required to run the offline path above.

### Install from the install link

This repository records a Forge production deployment of version 2.0.0, and describes distribution as anyone can install. That record is `docs/J1_CHECKLIST.md` and the title of merged pull request #3, `docs: Codegeist submission — app id, prod v2.0.0, install link, Best Agents` (merge `ad9e01b`). `manifest.yml` stores the app id and has no version field. `package.json` `"version"` is `0.1.0`. There is no changelog in the repository, and this file states no deploy date. The install link below is the one already recorded here ([Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/)).

1. Open the install link: `https://developer.atlassian.com/console/install/1b08a3a4-e569-4157-a084-4c6bdd3b472e?signature=AYABeD%2Fn%2BwtdWIP%2FBHipdJjS3LYAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB%2BvCtKKbPdDeLKYFw0kLl0AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDA42PZjEf3ZWgchEEwIBEIA7DyKn4uXrdoNbNiJh9VQvxwQi5djeVUtm62yjnSJcpdOCDXpS6nqd6%2Bd97NrRnqFQxpq%2Bpd9iPCcCOpsAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEnVzHhIwuaqAKH%2BJlCSNa%2FAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMX7WxHK8TnDu6sZb%2FAgEQgDueNlU6LqoxU5TPdENplXT%2BPEJc2N3dJr8Aj7%2B7ejWMLqdvDJ%2B6RFS0Z2e8TBrrG2JRgFQg5z39YfSwNgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAY3VtPM53wowb5bNJVsGIJQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz28pD4%2FIic1lD7960CARCAO0ToVey76hx1oauFeCsA%2F%2BpqEiEzYvxBk%2FQLw2Ue5CDtOECAh%2BvjKTQPRQy7%2BzJnb7Qbm%2F7lIIQNhv97AgAAAAAMAAAQAAAAAAAAAAAAAAAAADYpKzkCM1ORZ%2FGI8y6Gj1b%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJO5Qtbp2%2FLWoKsZEbf7LFdok4RY%2FjUUPJ69ZZRFzbuUmbAy6e3tobinO1gZPl23akXgO%2Fjk1rL%2FMGuZ7KI07LLbMc%3D&product=jira`
2. Choose your Atlassian site and select **Jira**. You must be an admin of that site.
3. Review the permissions and install. `manifest.yml` requests only `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, and `read:graph:issue-comment:jira`. It has no `external` permissions entry, and `src/` does not call `fetch`. Who can grant the two `read:graph:*` scopes is the install caveat below.
4. Open any Jira work item and click the **Landfall Desk** icon to add the panel. On an issue with no landfall evidence it says what is missing. Click **Prefill: Marigot**, then **Save evidence and assess**: the panel shows `BLOCKED` (12.9 km, `ZONE_MISMATCH`, `GAP_OVER_LIMIT`). Now set the record latitude and longitude to the stop's (`18.0829`, `-63.0922`) and the record zone MRGID to `8495`, and save again: the panel turns `READY` (0.0 km, same zone).
5. In Rovo Chat, open the issue and ask the **Landfall Desk** agent "Is the landfall on this issue ready for validation?", or name another issue ("Assess the landfall on issue LAND-12"). It calls the read-only `assess-landfall` action as you and does not create or change any issue.
6. Optional, Rovo Studio: add the **Landfall Desk MCP** tool (`rovo:mcp` module key `landfall-desk-mcp`, name `Landfall Desk MCP`) to a custom agent. The tool is the same read-only `GET` action, with an optional `issueKey` and a fallback to `context.jira.issueKey` (`src/rovo.ts`). The manifest marks the module with the Preview comment in `manifest.yml`. Atlassian documents external clients separately ([Rovo MCP](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)). In this repository the action calls `api.asUser().requestJira` only (`src/jira.ts`). It does not call `asApp()`. A non-OK issue read is returned as `status: "ERROR"` (`src/issue-assessment.ts`). `asApp()` is used only by the seed (`src/seed.ts`).
7. Optional demo data: `src/seed.ts` creates one issue per example, as the app. The summaries are `BM-LANDFALL-AJACCIO — Ajaccio` and `BM-LANDFALL-MARIGOT — Marigot` (the issue key is whatever Jira assigns). Labels are `bm-landfall-demo` plus `landfall-ajaccio` or `landfall-marigot`. Each issue stores the example as description lines and as the `bm.landfall.evidence` property. The invoke command is in [docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md), section 6.

The "Create the recommended subtask" button writes to Jira as the current user. It is rendered when the verdict is not `READY`, and also when the Muted Sensor / Prediction Only badge is showing, including a `READY` verdict with no sensor reading (`src/frontend/index.tsx`). A verdict that is not `READY` still creates the verdict follow-up. A muted sensor creates a separate human-verification subtask (`bm.landfall.subtask.<issueId>.human-verification`), once per issue. `assess-landfall` stays read-only and does not create it. Saving the evidence form writes one issue property as the current user. The seed is the other write path, and it runs as the app. The MIT licence is in [LICENSE](LICENSE).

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

The app id in `manifest.yml` is already `1b08a3a4-e569-4157-a084-4c6bdd3b472e`. Do not replace it. The checklist lists `forge register` only while explaining a first registration, and `forge site provision` for a demo site. After a scope change it uses `forge install --upgrade`. Confirm the current flags with `forge install --help`. The same file records the local-schema note for `app.rovo` (`forge lint`, `forge deploy`, and `forge deploy --no-verify`). Optional demo issues, once the app is installed:

```bash
forge invoke --environment production --functionKey seed-demo-issues --payload '{"projectKey":"LAND"}'
```

`src/seed.ts` reads `projectKey` or `payload.projectKey`. `LAND` is an example that matches `assertProjectKey` (`[A-Z][A-Z0-9]{1,9}`).

### Scopes: the minimum, and why

| Scope | Used for |
| --- | --- |
| `read:jira-work` | `GET /rest/api/3/issue/{ref}?fields=*all&expand=names` and `GET` `bm.landfall.evidence` (`src/issue-assessment.ts`); `GET /rest/api/3/issue/createmeta/{projectKey}/issuetypes` for the subtask and the seed; `POST /rest/api/3/search/jql` for the seed only (`src/jira.ts`). The agent and the MCP tool use the same issue reads. |
| `write:jira-work` | `PUT` `bm.landfall.evidence` from the panel (`src/issue-assessment.ts`) and from the seed; `POST /rest/api/3/issue` for the follow-up subtask (`src/actions.ts`) and the two demo issues (`src/seed.ts`). |
| `storage:app` | `@forge/kvs` in `src/actions.ts` (`bm.landfall.subtask.<issueId>.<verdict>`, verdict lowercased and `_` replaced by `-`) and in `src/seed.ts` (`bm.landfall.seed.<projectKey>.landfall-<caseId>`). Required by [Forge KVS](https://developer.atlassian.com/platform/forge/storage-reference/kvs/). |
| `read:graph:issue:jira` | Start object of `jiraWorkItemComments`: the work-item ARI built in `jiraWorkItemAri` (`src/graph.ts`). [Teamwork Graph scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/). |
| `read:graph:issue-comment:jira` | Fields selected on `JiraWorkItemComment` in `ISSUE_COMMENTS_QUERY`: `id`, `content`, `createdAt`, `updatedAt`, `webUrl`, `deleted`. The query does not select `author` or `lastEditor`, and `read:graph:user:atlassian` is not in `manifest.yml`. |

The landfall verdict itself still needs only `read:jira-work`. The two `read:graph:*` scopes are only for the optional Teamwork Graph comments. This repository has no `fetch` in `src/`, no `@forge/llm` dependency, no licence key in `manifest.yml`, and no Marketplace listing.


### Optional Teamwork Graph context (does not change the verdict)

On an issue assessment, the panel and the Rovo action also call the Teamwork Graph API as the current user. A `caseId` example does not. The code comment in `src/graph.ts` describes one curated query, `jiraWorkItemComments`, with no connector, no persisted-query registration, and no raw Cypher ([curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/)).

- Call: `api.asUser().requestTeamworkGraph(query, variables)` from the Forge backend ([Call the Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/)). Forge apps cannot call the graph as the app.
- Argument: the work-item ARI `ari:cloud:jira:{cloudId}:issue/{issueId}` ([Understanding ARIs](https://developer.atlassian.com/platform/teamwork-graph/understanding-aris/), [Direct object querying](https://developer.atlassian.com/platform/teamwork-graph/direct-object-querying/)).
- Query: `jiraWorkItemComments(id: $id, first: 25)` (`ISSUE_COMMENTS_QUERY` in `src/graph.ts`). The app does not pass `since`. The comment above that query, and the panel headings in `src/frontend/index.tsx`, call the window the last 30 days. `pageInfo.hasNextPage` sets `truncated`; the panel then says more than the 25 shown exist. Comments with `deleted: true` are left out of the list.
- If the HTTP call is not OK, the client throws, the body has GraphQL `errors`, the cloud id or issue id is missing, or the lookup is omitted, `loadGraphContext` returns `UNAVAILABLE` and does not throw. A successful body with no `jiraWorkItemComments` connection is `AVAILABLE` with an empty list (the code comment cites [missing scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/#what-happens-when-a-scope-is-missing)). In every one of those cases the verdict is the issue assessment. The panel states that the verdict does not depend on the graph.

This repository does not record a Teamwork Graph preview date. The call site is `api.asUser().requestTeamworkGraph` ([Call the Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/)).

**Install caveat:** Atlassian documentation still states that granting `read:graph:issue:jira` and `read:graph:issue-comment:jira` may require an organization administrator ([Limitations and considerations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/)). On 6 December 2026 at 14:55 (America/Toronto), a `forge install` (development environment) on the demo site `bm-landfall-desk.atlassian.net` (install `daa1e0c9-2505-4411-b2ce-b0b3cb657547`) accepted those two scopes without an organization administrator, as recorded in the project notes and the V9 audit of the same day. The same checklist describes the Forge demo site as Jira, Confluence, Jira Service Management and Rovo, and links [Provision a demo development site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/). `assessEvidence` does not read the graph result: comments, an empty list, and `UNAVAILABLE` all leave the verdict as the issue assessment.

### Why this meets the prize criteria

- **Technological Implementation**: the panel, the agent and the MCP tool read the live Jira issue through the official REST API as the invoking user, parse it (issue property, labelled fields, Atlassian Document Format description), and run one deterministic evaluator. There is no hard-coded demo path: Ajaccio and Marigot are prefilled examples of the same inputs.
- **Best Agents**: a `rovo:agent` whose single `action` reads the user's current issue (or a named one), explains each reason, says what is missing, and refuses to guess on incomplete evidence. The action ignores any date from the model, because the clock is server-side ([Rovo agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/), [Rovo action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/)).
- **Specialized Industries**: a readiness check before a decision (missing or stale evidence, gap, zone) on maritime port-call requests.

## Codegeist 2026 Submission Tracks

This submission targets three tracks, as documented in the repository:

### 1. Best Agents (primary bonus prize)

- **Module**: `rovo:agent` key `landfall-desk-agent` (manifest.yml lines 47–78)
- **Action**: `action` key `assess-landfall`, function `assess-landfall-fn` (manifest.yml lines 14–37)
- **Behaviour**: The agent calls the read-only `assess-landfall` action on the user's current issue (or a named issue key). It reports the verdict, assessment clock, every reason, the gap, missing or stale evidence, the recommended action, and port citations in authority order. When the Muted Sensor / Prediction Only badge is present, the agent says a person must verify the prediction. It never invents coordinates, dates, distances, zones, record IDs, or sources. It does not create or edit Jira issues.
- **Conversation starters** (manifest.yml lines 69–72): "Is the landfall on this issue ready for validation?", "Why is this landfall blocked?", "Assess the landfall on issue LAND-12".
- **Follow-up prompt** (manifest.yml lines 73–76): suggests at most two short follow-ups drawn only from the verdict just given (explanation of a reason code, or what to add to improve the verdict). Never suggests creating or editing Jira issues.

### 2. Atlassian MCP (Model Context Protocol)

- **Module**: `rovo:mcp` key `landfall-desk-mcp` (manifest.yml lines 41–45)
- **Tool**: `assess-landfall` exposed as an MCP tool for custom agents in Rovo Studio (Preview)
- **Inputs**: optional `issueKey` (string) and optional `caseId` (string: `ajaccio` or `marigot`)
- **Behaviour**: Same read-only assessment as the agent. Falls back to `context.jira.issueKey` when `issueKey` is omitted (src/rovo.ts line 43). A `caseId` call evaluates the built-in example at the bundle clock without calling Jira or Teamwork Graph.
- **Manifest note**: Marked with the Preview comment in manifest.yml (line 38). Atlassian documents external clients separately ([Rovo MCP](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)).

### 3. Teamwork Graph

- **Scopes**: `read:graph:issue:jira` and `read:graph:issue-comment:jira` (manifest.yml lines 100–104)
- **Curated query**: `jiraWorkItemComments(id: $id, first: 25)` (src/graph.ts, `ISSUE_COMMENTS_QUERY`)
- **Call site**: `api.asUser().requestTeamworkGraph` from the Forge backend (src/graph.ts line 98)
- **Window**: Last 30 days (panel headings in src/frontend/index.tsx, code comment above the query)
- **Truncation**: `pageInfo.hasNextPage` sets `truncated`; the panel then says more than the 25 shown exist.
- **Deleted comments**: Left out of the list (`deleted: true` filtered).
- **Does not change the verdict**: If the HTTP call is not OK, the body has GraphQL `errors`, the cloud id or issue id is missing, or the lookup is omitted, `loadGraphContext` returns `UNAVAILABLE` and does not throw. A successful body with no `jiraWorkItemComments` connection is `AVAILABLE` with an empty list. In every case the verdict is the issue assessment. The panel states that the verdict does not depend on the graph.
- **Install caveat**: Atlassian documentation states granting the two graph scopes may require an organization administrator ([Limitations and considerations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/)). On 6 December 2026 at 14:55 (America/Toronto), a `forge install` on the demo site `bm-landfall-desk.atlassian.net` accepted those scopes without an organization administrator (see the install caveat in the Scopes section).

### Docs followed for these tracks

- [Rovo MCP module (`rovo:mcp`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/): one read-only `GET` action exposed as a tool.
- [Manifest, `app.rovo` metadata](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo-metadata): `tag`, `description` and `keywords` are present on `app.rovo` in `manifest.yml`. `docs/J1_CHECKLIST.md` records that this block is required for `rovo:mcp` from 5 January 2027, and records a local `forge lint` caveat for the field.
- [Rovo Agent module (`rovo:agent`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/): `icon`, `conversationStarters`, `followUpPrompt`, `actions`.
- [Rovo Action module (`action`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/): `actionVerb: GET`, typed optional inputs, and no trust in model-supplied values (the assessment clock is fixed server-side).
- [Build a Rovo MCP hello world app](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/): the `context` object on the action payload (`context.jira.issueKey`), used to default to the user's current issue.
- [Read Jira issues with a Rovo MCP tool](https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/): `asUser().requestJira` with `read:jira-work`, scopes limited to what the functions call.
- [Call the Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/): `api.asUser().requestTeamworkGraph`, Preview, as the current user only.
- [Curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/): `jiraWorkItemComments` (no registration, no raw Cypher).
- [Teamwork Graph scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/): one read scope per object type; missing scopes return empty results, not errors.
- [Understanding ARIs](https://developer.atlassian.com/platform/teamwork-graph/understanding-aris/) and [Direct object querying](https://developer.atlassian.com/platform/teamwork-graph/direct-object-querying/): work-item ARI `ari:cloud:jira:{siteId}:issue/{issueId}`.
- [Limitations and considerations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/): Atlassian documents an org-admin install requirement, Jira/Confluence only, Runs on Atlassian recommended (this app has no egress). A recorded `forge install` on `bm-landfall-desk.atlassian.net` on 6 December 2026 at 14:55 (America/Toronto) accepted the two graph scopes without an organization administrator.

### Docs followed

[The rest of the "Docs followed" list continues unchanged below.]

- [Rovo MCP module (`rovo:mcp`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/): one read-only `GET` action exposed as a tool.
- [Manifest, `app.rovo` metadata](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo-metadata): `tag`, `description` and `keywords` are present on `app.rovo` in `manifest.yml`. `docs/J1_CHECKLIST.md` records that this block is required for `rovo:mcp` from 5 January 2027, and records a local `forge lint` caveat for the field.
- [Rovo Agent module (`rovo:agent`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/): `icon`, `conversationStarters`, `followUpPrompt`, `actions`.
- [Rovo Action module (`action`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/): `actionVerb: GET`, typed optional inputs, and no trust in model-supplied values (the assessment clock is fixed server-side).
- [Build a Rovo MCP hello world app](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/): the `context` object on the action payload (`context.jira.issueKey`), used to default to the user's current issue.
- [Read Jira issues with a Rovo MCP tool](https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/): `asUser().requestJira` with `read:jira-work`, scopes limited to what the functions call.
- [Product fetch: `asUser` and `asApp`](https://developer.atlassian.com/platform/forge/runtime-reference/fetch-api/#product-authentication): the app reads and writes issues as the user; only the optional seed runs as the app.
- [Forge resolver](https://developer.atlassian.com/platform/forge/runtime-reference/forge-resolver/): the panel backend reads the issue from the request `context.extension.issue`, not from the browser payload.
- [Jira issue panel module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/): UI Kit (`render: native`) with the required `icon`.
- [UI Kit `Form`](https://developer.atlassian.com/platform/forge/ui-kit/components/form/) with `useForm`, [`Textfield`](https://developer.atlassian.com/platform/forge/ui-kit/components/textfield/) and [`useProductContext`](https://developer.atlassian.com/platform/forge/ui-kit/hooks/use-product-context/): the evidence form on the issue. (`view.getContext` is documented for Custom UI, so the UI Kit panel uses `useProductContext`.)
- [Call the Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/): `api.asUser().requestTeamworkGraph`, Preview, as the current user only.
- [Curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/): `jiraWorkItemComments` (no registration, no raw Cypher).
- [Teamwork Graph scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/): one read scope per object type; missing scopes return empty results, not errors.
- [Understanding ARIs](https://developer.atlassian.com/platform/teamwork-graph/understanding-aris/) and [Direct object querying](https://developer.atlassian.com/platform/teamwork-graph/direct-object-querying/): work-item ARI `ari:cloud:jira:{siteId}:issue/{issueId}`.
- [Limitations and considerations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/): Atlassian documents an org-admin install requirement, Jira/Confluence only, Runs on Atlassian recommended (this app has no egress). A recorded `forge install` on `bm-landfall-desk.atlassian.net` on 6 December 2026 at 14:55 (America/Toronto) accepted the two graph scopes without an organization administrator (see the install caveat above).
- [Jira REST API: Get issue and issue properties](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-properties/): reading the fields and the stored evidence property.
- [Key-Value Store](https://developer.atlassian.com/platform/forge/storage-reference/kvs/): `@forge/kvs` with the `storage:app` scope, for idempotent subtask keys.
- [Permissions](https://developer.atlassian.com/platform/forge/manifest-reference/permissions/): minimum scopes.
- [Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/): distribution status Sharing and the install link.
- [Provision a demo development site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) and [Getting started with Forge](https://developer.atlassian.com/platform/forge/getting-started/): `forge site provision`, `forge install --demo-site`, scoped API token login.
- [Forge CLI: deploy](https://developer.atlassian.com/platform/forge/cli-reference/deploy/), [install](https://developer.atlassian.com/platform/forge/cli-reference/install/), [login](https://developer.atlassian.com/platform/forge/cli-reference/login/).

## Rules

`evaluateHarbor` follows the PICO vectors in `src/data/evaluator_test_vectors.json`. [DATA_SOURCES.md](DATA_SOURCES.md) states that this file was copied byte for byte from `shared/evaluator_test_vectors.json` in the harbor bundle. The upstream file is not in this repository. `assessEvidence` runs that function on any evidence (an issue, the form, an example); `evaluateLandfall` does the same for one built-in example. The reference date is injected: the examples and the tests pin it to 2026-12-06, and the live panel, agent and tool pass the server's current UTC day.

Blocked if any of these is true:

- the stop EEZ MRGID differs from the record EEZ MRGID, including a null stop zone when a record is present (`ZONE_MISMATCH`)
- the unrounded gap is greater than 5 km (`GAP_OVER_LIMIT`)
- the record is older than 365 days (`SOURCE_EXPIRED`)

Needs review, when nothing above applies, if any of these is true:

- the record is not validated (`NOT_VALIDATED`)
- the unrounded gap is from 1 km through 5 km inclusive (`GAP_REVIEW`)
- the record is from 180 through 365 days old inclusive (`SOURCE_AGING`)
- there is no official record (`NO_OFFICIAL_RECORD`); gap, age, and zone are then left empty
- `extracted_at` is unparsable or after the reference date (`SOURCE_DATE_INVALID`)

Ready only when none of these apply. A blocking reason outranks a review reason. Every triggered reason is listed in the order `ZONE_MISMATCH`, `GAP_OVER_LIMIT`, `SOURCE_EXPIRED`, `NOT_VALIDATED`, `GAP_REVIEW`, `SOURCE_AGING`, `NO_OFFICIAL_RECORD`, `SOURCE_DATE_INVALID`.

Port citation rank and the Muted Sensor / Prediction Only badge are not verdict inputs. They do not add a reason and they do not change `READY`, `NEEDS_REVIEW`, or `BLOCKED`.

The NaviMap uncertainty profile sizes a halo in the spatial app. It is stored on the case and is not a verdict input.

## Layout

Forge resolves function handlers relative to `src/`.

| Path | Role |
| --- | --- |
| `manifest.yml` | `jira:issuePanel`, `function`, `rovo:agent`, `rovo:mcp`, the read-only `action` module (`actionVerb: GET`, optional `issueKey` and `caseId` inputs), and `app.rovo` metadata |
| `static/assets/icons/landfall-desk.svg` | Icon for the Rovo agent and the issue panel |
| `src/data/landfall_cases.json` | The two example escales, the bundle provenance, and supplementary context |
| `src/data/evaluator_test_vectors.json` | The PICO golden vectors, byte-identical to the upstream file |
| `src/domain/evaluator.ts` | Haversine, age, the verdict rules, and `assessEvidence` for any evidence |
| `src/domain/citations.ts` | Port citation rank (1 port authority, 2 hydrographic service, 3 other) and the muted-sensor badge. No Forge import and no `fetch` |
| `src/domain/evidence.ts` | Reading evidence from the issue property, labelled fields and description (ADF), parsing and validation |
| `src/domain/types.ts` | Shared types |
| `src/domain/cases.ts` | Loads the bundle clock and the two examples, and their form prefill |
| `src/jira.ts` | Jira REST client (`asUser`, and `asApp` for the seed only), reduced to one interface |
| `src/issue-assessment.ts` | Reads the current issue and assesses it; saves the evidence property |
| `src/graph.ts` | Optional Teamwork Graph curated query (`jiraWorkItemComments`); never throws into the verdict path |
| `src/panel.ts` | What the panel loads and saves, including optional graph context |
| `src/resolvers/index.ts` | Panel resolver: `loadPanel`, `saveEvidence`, `createSubtask`. The issue comes from the request context |
| `src/seed.ts` | Optional, idempotent creation of the two example issues, as the app |
| `src/actions.ts` | Idempotent subtask creation, as the current user. KVS key `bm.landfall.subtask.<issueId>.<verdict>` with the verdict lowercased and `_` turned into `-` (`needs-review`, `blocked`), plus `bm.landfall.subtask.<issueId>.human-verification` when the sensor is muted |
| `src/rovo.ts` | Read-only `assess-landfall` for the agent and the MCP tool. Ignores any clock supplied by the model |
| `src/frontend/index.tsx` | UI Kit panel: verdict, muted-sensor badge, ranked citation links, reasons, optional graph comments, evidence form, example buttons |
| `tests/` | PICO vectors; evidence parsing; arbitrary-input assessment; panel, Rovo action, subtask and seed against a fake Jira; manifest |
| `docs/J1_CHECKLIST.md` | Manual Atlassian steps for the association |

The app id is `1b08a3a4-e569-4157-a084-4c6bdd3b472e` (`ari:cloud:ecosystem::app/1b08a3a4-e569-4157-a084-4c6bdd3b472e` in `manifest.yml`). Do not commit tokens or `.forge/` credentials.

## What this repository does not contain

`docs/J1_CHECKLIST.md` and the title of merged pull request #3 record a Forge production deployment of version 2.0.0. This repository has no changelog, no deploy date, and no version field in `manifest.yml`. The panel, the seed function, the Rovo action and the Teamwork Graph call are tested against fake clients that follow the documented shapes, and the UI Kit panel is type-checked, not rendered. This repository contains no developer account, no site, and no `forge login`. On a site, confirm that the curated query is accepted, and that a declined or missing graph still leaves the verdict path unchanged. A recorded `forge install` on `bm-landfall-desk.atlassian.net` on 6 December 2026 at 14:55 (America/Toronto) already accepted the two graph scopes without an organization administrator (see the install caveat above). The manual checklist is [docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md).

## Licence

MIT. See [LICENSE](LICENSE). The embedded facts keep the licences of their upstream sources, including CC-BY 4.0 for Maritime Boundaries v12. See [DATA_SOURCES.md](DATA_SOURCES.md).

