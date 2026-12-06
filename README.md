# BM Landfall Desk

Atlassian Forge app for Codegeist 2026, by Association Berry-Mappemonde. It reads the **current Jira issue** and tells you whether the port call (landfall) described on it is ready for human validation: `READY`, `NEEDS_REVIEW`, or `BLOCKED`, with every reason, the missing or stale evidence, and a recommended action.

Category: **Specialized Industries** (maritime and logistics port-call formalities). The only bonus prize targeted is **Best Agents** (`rovo:agent` + `action`). The agent and the MCP tool run the same assessment as the issue panel, on the same issue fields.

## What it does on a real issue

1. A work item carries landfall evidence: the route stop position, the stop zone, and the official port record (position, zone, extraction date, validated yes or no).
2. The **Landfall Desk** panel on the issue reads that evidence, runs the rules below, and shows the verdict with the reasons. Edit the issue (or the form) and the verdict follows. The verdict is never stored: it is recomputed from the issue every time.
3. The **Landfall Desk** Rovo agent and the **Landfall Desk MCP** tool (`assess-landfall`) take an issue key (or the issue the user is viewing) and return the same verdict. They are read-only and run as the invoking user.
4. If the verdict is `NEEDS_REVIEW` or `BLOCKED`, one button creates the follow-up subtask, once per issue and verdict.

If the evidence is incomplete, there is **no verdict**: the panel, the agent and the tool say exactly what is missing. A landfall with no official record at all is a legitimate `NEEDS_REVIEW` (`NO_OFFICIAL_RECORD`), not an error.

### Where the evidence is read from

All Jira reads use the official REST API as the current user (`asUser`), so a user only gets a verdict on issues they may see. When a field exists in several places, the first of these wins, and the panel shows which source each value came from:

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
| Record latitude, Record longitude, Record zone MRGID, Record extracted at, Record validated | all five, if any record field is given | `Record extracted at` is an ISO instant (`2026-08-26T11:14:21Z`) or a day. `Record validated` is yes or no (oui and non too). A partly filled record is reported, never guessed. |
| Record id, Record name, Record zone name, Record URL | no | Display and traceability. A record URL becomes a source link. |

## Judge path (under 3 minutes, offline)

```bash
npm install
npm test
npm run typecheck
```

Node.js 22 or newer. No Atlassian account, no Forge CLI, and no network beyond `npm install` are required for this path. The tests run the PICO vectors, the parsing of fields, description and property, the assessment of arbitrary inputs (including 300 pseudo-random ones checked against the PICO evaluator), the panel and the Rovo action against a fake Jira client, the subtask and seed flows, and the manifest.

## Examples: Ajaccio and Marigot

Ajaccio and Marigot are two example inputs, not code paths. They prefill the panel form (buttons **Prefill: Ajaccio** and **Prefill: Marigot**), they are written on the two optional demo issues created by the seed function, and `caseId` (`ajaccio` or `marigot`) lets the agent evaluate one without an issue. They are named waypoints on NAVIGUIDE `route_2027` (`NAVIGUIDE 2027, La Rochelle to Marigot`). Their inputs are copied from the canonical PICO bundle in `Berry-Mappemonde/bm-harbor-spatial` (`shared/harbor_spatial_bundle.json` at commit `baf880025ddf81bd8c8c83c91b6f80c56c29169d`, sha256 `9caba6191ede37adebf79b32d6de16cf7ed8b54f6094b807b0101ee12db38321`). That upstream repository is not modified by this app. The running app does not call external APIs.

Reference date for this table: **2026-12-06**, the clock the examples are pinned to when evaluated with `caseId` and in the tests. Distance is the haversine with Earth radius **6371.0 km**, compared unrounded and shown to 0.1 km, half-up. Age is whole UTC calendar days from `extracted_at` to the reference date.

| Example | Verdict | Shown gap | Age | Why |
| --- | --- | --- | --- | --- |
| `ajaccio` | `READY` | 0.8 km | 102 days | `route_2027` waypoint 41.9192, 8.7386 against BI places-v1 record `6f5fe17a-0790-433a-bf93-ccf1caa83212` (41.9263991, 8.7376029), extracted 2026-08-26T11:14:21Z. Both zones are MRGID 5677. The bundle records the gap as 0.804743 km at 6 decimal places. |
| `marigot` | `BLOCKED` | 12.9 km | 102 days | Waypoint 18.0829, -63.0922 (stop MRGID 8495, Collectivity of Saint Martin) against Road Bay `290f4bbc-dfc2-4b0c-b7e3-7eb40b524467` (18.1993278, -63.0948151, record MRGID 8412, Anguilla), extracted 2026-08-26T10:43:01Z. Reasons: `ZONE_MISMATCH`, `GAP_OVER_LIMIT`. The conflict is the EEZ limit between the French zone of the stop and the Anguilla zone of the record. (On the island itself the land border is France and the Netherlands, FR/NL; it plays no part here.) The bundle records the gap as 12.949129 km at 6 decimal places. |

On a real issue the clock is the **current UTC day**, set by the server (the panel, the agent and the tool never accept a date from the browser or the model). So an issue holding the Ajaccio evidence shows an age that grows by one day per day: it stays `READY` until 2027-02-21 and becomes `NEEDS_REVIEW` (`SOURCE_AGING`, 180 days) on 2027-02-22. An unvalidated Ajaccio record is stored as hidden in the bundle. Hidden records do not change the verdict. Provenance, licences, and the supplementary pages are in [DATA_SOURCES.md](DATA_SOURCES.md).

## For judges

**Requires an Atlassian Cloud site with Rovo enabled.** The Landfall Desk agent and the MCP tool run on Rovo, as the organiser asked judges to expect ([Codegeist forum, "Will judges test environments have Rovo enabled?"](https://codegeist2026.devpost.com/forum_topics/45901-will-judges-test-environments-have-rovo-enabled)). The Jira issue panel needs only Jira. Rovo is not required to run the offline path above.

### Install from the install link

The app is deployed to the Forge production environment, version 2.0.0. Distribution: anyone can install. The install link is shared with everyone ([Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/)).

1. Open the install link: `https://developer.atlassian.com/console/install/1b08a3a4-e569-4157-a084-4c6bdd3b472e?signature=AYABeD%2Fn%2BwtdWIP%2FBHipdJjS3LYAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB%2BvCtKKbPdDeLKYFw0kLl0AAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDA42PZjEf3ZWgchEEwIBEIA7DyKn4uXrdoNbNiJh9VQvxwQi5djeVUtm62yjnSJcpdOCDXpS6nqd6%2Bd97NrRnqFQxpq%2Bpd9iPCcCOpsAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEnVzHhIwuaqAKH%2BJlCSNa%2FAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMX7WxHK8TnDu6sZb%2FAgEQgDueNlU6LqoxU5TPdENplXT%2BPEJc2N3dJr8Aj7%2B7ejWMLqdvDJ%2B6RFS0Z2e8TBrrG2JRgFQg5z39YfSwNgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAY3VtPM53wowb5bNJVsGIJQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz28pD4%2FIic1lD7960CARCAO0ToVey76hx1oauFeCsA%2F%2BpqEiEzYvxBk%2FQLw2Ue5CDtOECAh%2BvjKTQPRQy7%2BzJnb7Qbm%2F7lIIQNhv97AgAAAAAMAAAQAAAAAAAAAAAAAAAAADYpKzkCM1ORZ%2FGI8y6Gj1b%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJO5Qtbp2%2FLWoKsZEbf7LFdok4RY%2FjUUPJ69ZZRFzbuUmbAy6e3tobinO1gZPl23akXgO%2Fjk1rL%2FMGuZ7KI07LLbMc%3D&product=jira`
2. Choose your Atlassian site and select **Jira**. You must be an admin of that site.
3. Review the permissions and install: `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:issue-comment:jira`. Nothing else is requested, and there are no external network calls. Granting `read:graph:issue:jira` and `read:graph:issue-comment:jira` requires an organization administrator (see the install caveat below).
4. Open any Jira work item and click the **Landfall Desk** icon to add the panel. On an issue with no landfall evidence it says what is missing. Click **Prefill: Marigot**, then **Save evidence and assess**: the panel shows `BLOCKED` (12.9 km, `ZONE_MISMATCH`, `GAP_OVER_LIMIT`). Now set the record latitude and longitude to the stop's (`18.0829`, `-63.0922`) and the record zone MRGID to `8495`, and save again: the panel turns `READY` (0.0 km, same zone).
5. In Rovo Chat, open the issue and ask the **Landfall Desk** agent "Is the landfall on this issue ready for validation?", or name another issue ("Assess the landfall on issue LAND-12"). It calls the read-only `assess-landfall` action as you and does not create or change any issue.
6. Optional, Rovo Studio: add the **Landfall Desk MCP** tool (`rovo:mcp`, Preview) to a custom agent. The tool is the same read-only `GET` action, with an `issueKey` input and the `context.jira.issueKey` fallback, as in [Read Jira issues with a Rovo MCP tool](https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/). External MCP clients stay off until a site or org admin enables the tools in Atlassian Administration, under Connected apps ([Rovo MCP](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)). For an external MCP client, `asUser()` can fail unless the user has a Connected apps consent entry. The tool then returns a clear error. It does not fall back to `asApp()`, which would read issues the user cannot see.
7. Optional demo data: the seed function creates two issues, `BM-LANDFALL-AJACCIO` and `BM-LANDFALL-MARIGOT`, that carry the example evidence ([docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md), section 6).

The "Create the recommended subtask" button writes to Jira as the current user. It appears only for `NEEDS_REVIEW` and `BLOCKED`. Saving the evidence form writes one issue property as the current user. These are the only write paths. The MIT licence is in [LICENSE](LICENSE).

### Scopes: the minimum, and why

| Scope | Used for |
| --- | --- |
| `read:jira-work` | `GET` issue, `GET` issue property, `GET` create metadata, and the `POST /search/jql` read of the optional seed. Also all of the agent and MCP tool. |
| `write:jira-work` | `PUT` the evidence issue property (panel form), `POST` the follow-up subtask, and `POST` the two optional demo issues. |
| `storage:app` | `@forge/kvs`: one idempotency record per issue and verdict, so a double click does not create two subtasks. Required by [Forge KVS](https://developer.atlassian.com/platform/forge/storage-reference/kvs/). |
| `read:graph:issue:jira` | Start object of the optional curated query `jiraWorkItemComments` (the current work item). [Teamwork Graph scopes](https://developer.atlassian.com/platform/teamwork-graph/scopes/). |
| `read:graph:issue-comment:jira` | Return type of that query (`JiraWorkItemComment`). Author and lastEditor are not requested, so `read:graph:user:atlassian` is not needed. |

The landfall verdict itself still needs only `read:jira-work`. The two `read:graph:*` scopes are only for the optional Teamwork Graph comments. There is no external fetch, no Forge LLM, no licence in the manifest and no Marketplace listing.


### Optional Teamwork Graph context (does not change the verdict)

The panel and the Rovo / MCP tool also **consume** the Teamwork Graph API. This is one official [curated query](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/), `jiraWorkItemComments`, as the current user. There is no connector, no persisted-query registration, and no raw Cypher (unavailable to new apps).

- Call: `api.asUser().requestTeamworkGraph(query, variables)` from the Forge backend ([Call the Teamwork Graph API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/)). Forge apps cannot call the graph as the app.
- Argument: the work-item ARI `ari:cloud:jira:{cloudId}:issue/{issueId}` ([Understanding ARIs](https://developer.atlassian.com/platform/teamwork-graph/understanding-aris/), [Direct object querying](https://developer.atlassian.com/platform/teamwork-graph/direct-object-querying/)).
- Window: last 30 days (`since` defaults to `P30D`), at most 25 comments (the curated-query cap).
- If the call fails, the site has no graph, a scope is declined, or the result is empty, the landfall verdict is unchanged. The panel says so. Missing scopes fail closed with empty results and no error ([What happens when a scope is missing](https://developer.atlassian.com/platform/teamwork-graph/scopes/#what-happens-when-a-scope-is-missing)).

Preview status: the Teamwork Graph API is in Forge Preview ([changelog, 15 Oct 2026](https://developer.atlassian.com/platform/teamwork-graph/changelog/)). Preview features may still change, with a 1-month deprecation notice.

**Install caveat:** installing an app that requests Teamwork Graph scopes requires **organization administrator** permissions, not only site-admin ([Limitations and considerations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/)). The official demo-site page lists Jira, Confluence, Jira Service Management and Rovo, but does not mention Teamwork Graph ([Provision a demo development site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/)). If a site cannot grant the graph scopes, the rest of the app must still install and work.

### Why this meets the prize criteria

- **Technological Implementation**: the panel, the agent and the MCP tool read the live Jira issue through the official REST API as the invoking user, parse it (issue property, labelled fields, Atlassian Document Format description), and run one deterministic evaluator. There is no hard-coded demo path: Ajaccio and Marigot are prefilled examples of the same inputs.
- **Best Agents**: a `rovo:agent` whose single `action` reads the user's current issue (or a named one), explains each reason, says what is missing, and refuses to guess on incomplete evidence. The action ignores any date from the model, because the clock is server-side ([Rovo agent](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/), [Rovo action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/)).
- **Specialized Industries**: a readiness check before a decision (missing or stale evidence, gap, zone) on maritime port-call requests.

### Docs followed

- [Rovo MCP module (`rovo:mcp`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/): one read-only `GET` action exposed as a tool.
- [Manifest, `app.rovo` metadata](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo-metadata): `tag`, `description` and `keywords`, required for `rovo:mcp` from 5 January 2027 ([changelog, 27 Nov 2026](https://developer.atlassian.com/platform/forge/changelog/)).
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
- [Limitations and considerations](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/): org-admin install, Jira/Confluence only, Runs on Atlassian recommended (this app has no egress).
- [Jira REST API: Get issue and issue properties](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-properties/): reading the fields and the stored evidence property.
- [Key-Value Store](https://developer.atlassian.com/platform/forge/storage-reference/kvs/): `@forge/kvs` with the `storage:app` scope, for idempotent subtask keys.
- [Permissions](https://developer.atlassian.com/platform/forge/manifest-reference/permissions/): minimum scopes.
- [Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/): distribution status Sharing and the install link.
- [Provision a demo development site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) and [Getting started with Forge](https://developer.atlassian.com/platform/forge/getting-started/): `forge site provision`, `forge install --demo-site`, scoped API token login.
- [Forge CLI: deploy](https://developer.atlassian.com/platform/forge/cli-reference/deploy/), [install](https://developer.atlassian.com/platform/forge/cli-reference/install/), [login](https://developer.atlassian.com/platform/forge/cli-reference/login/).

## Rules

`evaluateHarbor` follows the PICO conventions in `shared/evaluator_test_vectors.json`, copied byte for byte into `src/data/evaluator_test_vectors.json`. `assessEvidence` runs that function on any evidence (an issue, the form, an example); `evaluateLandfall` does the same for one built-in example. The reference date is injected: the examples and the tests pin it to 2026-12-06, and the live panel, agent and tool pass the server's current UTC day.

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
| `src/domain/evidence.ts` | Reading evidence from the issue property, labelled fields and description (ADF), parsing and validation |
| `src/domain/types.ts` | Shared types |
| `src/domain/cases.ts` | Loads the bundle clock and the two examples, and their form prefill |
| `src/jira.ts` | Jira REST client (`asUser`, and `asApp` for the seed only), reduced to one interface |
| `src/issue-assessment.ts` | Reads the current issue and assesses it; saves the evidence property |
| `src/graph.ts` | Optional Teamwork Graph curated query (`jiraWorkItemComments`); never throws into the verdict path |
| `src/panel.ts` | What the panel loads and saves, including optional graph context |
| `src/resolvers/index.ts` | Panel resolver: `loadPanel`, `saveEvidence`, `createSubtask`. The issue comes from the request context |
| `src/seed.ts` | Optional, idempotent creation of the two example issues, as the app |
| `src/actions.ts` | Idempotent subtask creation, as the current user. Key `bm.landfall.subtask.<issueId>.<verdict>` in Forge KVS |
| `src/rovo.ts` | Read-only `assess-landfall` for the agent and the MCP tool. Ignores any clock supplied by the model |
| `src/frontend/index.tsx` | UI Kit panel: verdict, reasons, optional graph comments, evidence form, example buttons |
| `tests/` | PICO vectors; evidence parsing; arbitrary-input assessment; panel, Rovo action, subtask and seed against a fake Jira; manifest |
| `docs/J1_CHECKLIST.md` | Manual Atlassian steps for the association |

The app id is `1b08a3a4-e569-4157-a084-4c6bdd3b472e` (`ari:cloud:ecosystem::app/1b08a3a4-e569-4157-a084-4c6bdd3b472e` in `manifest.yml`). Do not commit tokens or `.forge/` credentials.

## What this milestone does not do

The app is deployed to the Forge production environment, version 2.0.0. In this repository, the panel, the seed function, the Rovo action and the Teamwork Graph call are tested against fake clients that follow the documented shapes, and the UI Kit panel is type-checked, not rendered. This repository contains no developer account, no site, and no `forge login`. On a site, confirm that the curated query is accepted, that an organization admin can grant the two graph scopes, and that a declined or missing graph still leaves the verdict path unchanged. The manual checklist is [docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md).

## Licence

MIT. See [LICENSE](LICENSE). The embedded facts keep the licences of their upstream sources, including CC-BY 4.0 for Maritime Boundaries v12. See [DATA_SOURCES.md](DATA_SOURCES.md).
