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
| `manifest.yml` | `jira:issuePanel`, `function`, `rovo:agent`, and the read-only `action` module (`actionVerb: GET`) |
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

The panel, the seed function, and the Rovo action have not been executed against a Jira Cloud site. There is no developer account and no site in this repository. The checklist for creating the account, two sites, `forge register`, `forge deploy -e production`, `forge install`, and external sharing is [docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md).

## Licence

MIT. See [LICENSE](LICENSE). The embedded facts keep the licences of their upstream sources, including CC-BY 4.0 for Maritime Boundaries v12. See [DATA_SOURCES.md](DATA_SOURCES.md).
