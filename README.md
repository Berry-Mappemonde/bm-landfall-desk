# BM Landfall Desk

Atlassian Forge app for Codegeist 2026, by Association Berry-Mappemonde. It turns embedded maritime and port evidence into a traceable Jira decision for one port call (a landfall): `ready`, `needs_review`, or `blocked`, with the missing or stale evidence and a recommended action.

The demo bundle is inside the app. The running app does not call external APIs.

## Judge path (under 3 minutes)

```bash
npm install
npm test
npm run typecheck
```

Node.js 22 or newer. No Atlassian account, no Forge CLI, and no network beyond `npm install` are required for this path.

On the embedded clock `2026-12-06`:

| Case | Place | Verdict | Gap |
| --- | --- | --- | --- |
| `ajaccio` | Commercial port of Ajaccio, Corsica, France | `ready` | 0.317 km between Quai l'Herminier and Boulevard Sampiero |
| `marigot` | Marigot, Collectivité de Saint-Martin | `blocked` | 1.473 km between the administrative seat and the Galisbay locality |

Ajaccio has no reasons. Harbour master, arrival formalities, and French Mediterranean jurisdiction agree, both gates are official street geocodes, and the oldest source (arrêté 286/2026, 20 July 2026) is 139 days old.

Marigot is blocked because the customs regime page was last updated on 20 March 2019 (2,818 days) and the port clearance page still assigns the island to Guadeloupe (`GP`) while the call is declared `MF`. It also carries review reasons: the seat-to-Galisbay gap is between 1 and 5 km, the quay coordinates are missing, the Galisbay locality has no feature date, and the January 2026 clearance documents are 310 days old. A blocked reason outranks a review reason.

The public expedition page states 61 planned stops and does not publish the list. These two calls are candidate stops consistent with the expedition, not confirmed itinerary entries. Provenance, dates, and rights are in [DATA_SOURCES.md](DATA_SOURCES.md).

## Rules

`evaluateLandfall(landfall, now)` is deterministic. `now` is injected. The demo uses the retrieval day stored in `src/data/landfall_cases.json`, not `Date.now()`. Age is the difference of UTC calendar days. The source date is the date of the evidence artefact (editorial "mis à jour", the face of an order, or a documented HTTP `Last-Modified` / catalogue date). It is not the original enactment date of a statute that is still in force.

Blocked if any of these is true:

- a source `zoneCode` is set and differs from the declared zone
- the widest gap between a declared position and a reference position is greater than 5 km
- a source is older than 365 days

Needs review otherwise if any of these is true:

- no official record, or a position has no coordinates
- the gap is from 1.0 km through 5.0 km inclusive
- a source is from 180 through 365 days old inclusive
- the record is not marked validated
- a source date is missing, not a real ISO calendar day, or later than the assessment clock

Ready only when none of the above applies. A gap under 1 km is not a reason.

## Layout

Forge resolves function handlers relative to `src/`.

| Path | Role |
| --- | --- |
| `manifest.yml` | `jira:issuePanel`, `function`, `rovo:agent`, and the read-only `action` module (`actionVerb: GET`) |
| `src/data/landfall_cases.json` | The two embedded cases |
| `src/domain/evaluator.ts` | The rules |
| `src/domain/types.ts` | Shared types |
| `src/domain/cases.ts` | Loads the bundle and the embedded clock |
| `src/resolvers/index.ts` | Panel resolver: `getAssessments`, `createSubtask` |
| `src/seed.ts` | Idempotent creation of the two demo issues, as the app |
| `src/actions.ts` | Idempotent subtask creation, as the current user. Key `bm.landfall.subtask.<issueId>.<caseId>` in Forge KVS |
| `src/rovo.ts` | Read-only `assess-landfall`. Ignores any clock supplied by the model |
| `src/frontend/index.tsx` | UI Kit panel |
| `tests/evaluator.test.ts` | Contradictions, date boundaries, and both verdicts |
| `docs/J1_CHECKLIST.md` | Manual Atlassian steps for the association |

`manifest.yml` uses the placeholder app id `ari:cloud:ecosystem::app/00000000-0000-0000-0000-000000000000`. `forge register` replaces it. Do not commit tokens or `.forge/` credentials.

## What this milestone does not do

The panel, the seed function, and the Rovo action have not been executed against a Jira Cloud site. There is no developer account and no site in this repository. The checklist for creating the account, two sites, `forge register`, `forge deploy -e production`, `forge install`, and external sharing is [docs/J1_CHECKLIST.md](docs/J1_CHECKLIST.md).

No point-in-polygon was computed against the SHOM DELMAR limit or décret n° 2017-481. Zone agreement is concordance of the jurisdiction codes on the cited pages. HTTP `Last-Modified` is a response header, not an editorial line. The Galisbay hit is a named-place locality with no edition date, so its source date is missing.

## Licence

MIT. See [LICENSE](LICENSE). Third-party pages keep their own rights; this repository cites facts and does not republish page text. See [DATA_SOURCES.md](DATA_SOURCES.md).
