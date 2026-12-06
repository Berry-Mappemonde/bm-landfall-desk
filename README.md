# BM Landfall Desk

Atlassian Forge app for Codegeist 2026, by Association Berry-Mappemonde. It turns one embedded port call (a landfall) into a traceable Jira decision: `READY`, `NEEDS_REVIEW`, or `BLOCKED`, with the missing or stale evidence and a recommended action.

The case inputs are copied from the canonical PICO bundle in `Berry-Mappemonde/bm-harbor-spatial` (`shared/harbor_spatial_bundle.json` at commit `baf880025ddf81bd8c8c83c91b6f80c56c29169d`, sha256 `9caba6191ede37adebf79b32d6de16cf7ed8b54f6094b807b0101ee12db38321`). The running app does not call external APIs. That upstream repository is not modified by this app.

Ajaccio and Marigot are named waypoints on NAVIGUIDE `route_2027` (`NAVIGUIDE 2027, La Rochelle to Marigot`).

## Judge path (under 3 minutes)

```bash
npm install
npm test
npm run typecheck
```

Node.js 22 or newer. No Atlassian account, no Forge CLI, and no network beyond `npm install` are required for this path.

Reference date: **2026-12-06**. Distance is the haversine with Earth radius **6371.0 km**, compared unrounded and shown to 0.1 km, half-up. Age is whole UTC calendar days from `extracted_at` to that reference date.

| Case | Verdict | Shown gap | Age | Why |
| --- | --- | --- | --- | --- |
| `ajaccio` | `READY` | 0.8 km | 102 days | `route_2027` waypoint 41.9192, 8.7386 against BI places-v1 record `6f5fe17a-0790-433a-bf93-ccf1caa83212` (41.9263991, 8.7376029), extracted 2026-08-26T11:14:21Z. Both zones are MRGID 5677. The bundle records the gap as 0.804743 km at 6 decimal places. |
| `marigot` | `BLOCKED` | 12.9 km | 102 days | Waypoint 18.0829, -63.0922 (stop MRGID 8495, Collectivity of Saint Martin) against Road Bay `290f4bbc-dfc2-4b0c-b7e3-7eb40b524467` (18.1993278, -63.0948151, record MRGID 8412, Anguilla), extracted 2026-08-26T10:43:01Z. Reasons: `ZONE_MISMATCH`, `GAP_OVER_LIMIT`. The bundle records the gap as 12.949129 km at 6 decimal places. |

An unvalidated Ajaccio record is stored as hidden. Hidden records do not change the verdict. Provenance, licences, and the supplementary pages are in [DATA_SOURCES.md](DATA_SOURCES.md).

## For judges

**Requires an Atlassian Cloud site with Rovo enabled.** The Landfall Desk agent and the MCP tool run on Rovo, as the organiser asked judges to expect ([Codegeist forum, "Will judges test environments have Rovo enabled?"](https://codegeist2026.devpost.com/forum_topics/45901-will-judges-test-environments-have-rovo-enabled)). The Jira issue panel needs only Jira. Rovo is not required to run the offline path above.

### Install from the install link

The app is distributed with the Forge distribution status **Sharing**, so anyone with the link can install it ([Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/)).

1. Open the install link: `INSTALL_LINK_PENDING` (generated in the developer console once the app is deployed to production and sharing is enabled; it is added here and in the Devpost submission at that point).
2. Choose your Atlassian site and select **Jira**. You must be an admin of that site.
3. Review the permissions and install: `read:jira-work`, `write:jira-work`, `storage:app`. Nothing else is requested, and there are no external network calls.
4. Open any Jira work item and click the **Landfall Desk** icon to add the panel. It shows both embedded cases (Ajaccio `READY`, Marigot `BLOCKED`) on the clock `2026-12-06`.
5. In Rovo Chat, ask the **Landfall Desk** agent to "Assess the Marigot landfall". It calls the read-only `assess-landfall` action and does not create or change any issue.
6. Optional, Rovo Studio: add the **Landfall Desk MCP** tool (`rovo:mcp`, Preview) to a custom agent. External MCP clients stay off until a site or org admin enables the tools in Atlassian Administration, under Connected apps ([Rovo MCP](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)).

The "Create subtask" button on the Marigot card writes to Jira as the current user, and is the only write path in the UI. The MIT licence is in [LICENSE](LICENSE).

### Docs followed

- [Rovo MCP module (`rovo:mcp`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/): one read-only `GET` action exposed as a tool.
- [Manifest, `app.rovo` metadata](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo-metadata): `tag`, `description` and `keywords`, required for `rovo:mcp` from 5 January 2027 ([changelog, 27 Nov 2026](https://developer.atlassian.com/platform/forge/changelog/)).
- [Rovo Agent module (`rovo:agent`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent/): `icon`, `conversationStarters`, `followUpPrompt`, `actions`.
- [Rovo Action module (`action`)](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/): `actionVerb: GET`, typed inputs, and no trust in model-supplied values (the assessment clock is fixed server-side).
- [Build a Rovo MCP hello world app](https://developer.atlassian.com/platform/forge/build-a-hello-world-rovo-mcp/) and [Read Jira issues with a Rovo MCP tool](https://developer.atlassian.com/platform/forge/read-jira-issues-with-a-rovo-mcp-tool/): scopes limited to what the functions call.
- [Jira issue panel module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/): UI Kit (`render: native`) with the required `icon`.
- [Key-Value Store](https://developer.atlassian.com/platform/forge/storage-reference/kvs/): `@forge/kvs` with the `storage:app` scope, for idempotent subtask keys.
- [Permissions](https://developer.atlassian.com/platform/forge/manifest-reference/permissions/): minimum scopes.
- [Distribute your apps](https://developer.atlassian.com/platform/forge/distribute-your-apps/): distribution status Sharing and the install link.
- [Provision a demo development site](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) and [Getting started with Forge](https://developer.atlassian.com/platform/forge/getting-started/): `forge site provision`, `forge install --demo-site`, scoped API token login.
- [Forge CLI: deploy](https://developer.atlassian.com/platform/forge/cli-reference/deploy/), [install](https://developer.atlassian.com/platform/forge/cli-reference/install/), [login](https://developer.atlassian.com/platform/forge/cli-reference/login/).

## Rules

`evaluateHarbor` follows the PICO conventions in `shared/evaluator_test_vectors.json`, copied byte for byte into `src/data/evaluator_test_vectors.json`. `evaluateLandfall` runs that function on one embedded escale. The reference date is injected, so the demo does not use `Date.now()`.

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
| `manifest.yml` | `jira:issuePanel`, `function`, `rovo:agent`, `rovo:mcp`, the read-only `action` module (`actionVerb: GET`), and `app.rovo` metadata |
| `static/assets/icons/landfall-desk.svg` | Icon for the Rovo agent and the issue panel |
| `src/data/landfall_cases.json` | The two escales, the bundle provenance, and supplementary context |
| `src/data/evaluator_test_vectors.json` | The PICO golden vectors, byte-identical to the upstream file |
| `src/domain/evaluator.ts` | Haversine, age, and the verdict rules |
| `src/domain/types.ts` | Shared types |
| `src/domain/cases.ts` | Loads the bundle clock and the two cases |
| `src/resolvers/index.ts` | Panel resolver: `getAssessments`, `createSubtask` |
| `src/seed.ts` | Idempotent creation of the two demo issues, as the app |
| `src/actions.ts` | Idempotent subtask creation, as the current user. Key `bm.landfall.subtask.<issueId>.<caseId>` in Forge KVS |
| `src/rovo.ts` | Read-only `assess-landfall`. Ignores any clock supplied by the model |
| `src/frontend/index.tsx` | UI Kit panel |
| `tests/evaluator.test.ts` | Every PICO vector, plus the two embedded verdicts |
| `docs/J1_CHECKLIST.md` | Manual Atlassian steps for the association |

`manifest.yml` uses the placeholder app id `ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000`. `forge register` replaces it. Do not commit tokens or `.forge/` credentials.

## What this milestone does not do

The panel, the seed function, and the Rovo action have not been executed against a Jira Cloud site. There is no developer account and no site in this repository. The checklist for creating the account, a demo site (`forge site provision`), `forge register`, `forge deploy -e production`, `forge install`, and external sharing is [docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md).

## Licence

MIT. See [LICENSE](LICENSE). The embedded facts keep the licences of their upstream sources, including CC-BY 4.0 for Maritime Boundaries v12. See [DATA_SOURCES.md](DATA_SOURCES.md).
