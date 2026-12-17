---
name: assess-landfall
description: Read-only landfall verdict (READY, NEEDS_REVIEW or BLOCKED) for a Jira issue from the BM Landfall Desk Forge app. Use when a user asks whether the port call (landfall) on a Jira issue is ready for validation, why it is blocked, or which source the verdict used. Call the assess-landfall action with an issue key, or with caseId ajaccio or marigot for a built-in example.
---

# BM Landfall Desk — `assess-landfall` Skill

**App**: `bm-landfall-desk` (Forge app, `ari:cloud:ecosystem::app/1b08a3a4-e569-4157-a084-4c6bdd3b472e`)
**Module**: `action` key `assess-landfall`, function `assess-landfall-fn` (handler `src/rovo.ts`)
**Manifest**: `actionVerb: GET`, read-only, no side effects.

---

## Purpose

Read a Jira issue's landfall evidence and return a deterministic verdict (`READY`, `NEEDS_REVIEW`, `BLOCKED`) with every reason, the assessment clock, ranked port citations, and the **Muted Sensor / Prediction Only** badge when sensor data is missing. The action is **read-only**: it creates or updates nothing. The same logic powers the issue panel, the Rovo agent, and the MCP tool.

---

## Inputs

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `issueKey` | `string` | no | Jira issue key (e.g. `LAND-12`). When omitted, the issue the user is viewing (`context.jira.issueKey`) is used. |
| `caseId` | `string` | no | Built-in example: `ajaccio` or `marigot`. Evaluates the example at the bundle clock (`2026-12-06`) without calling Jira. |

Only one of `issueKey` or `caseId` is used. If neither is provided, the action returns an error asking for an issue key or a `caseId`.

---

## Outputs

### Success (`status: "ASSESSED"`)

```json
{
  "readOnly": true,
  "status": "ASSESSED",
  "assessmentClock": "2026-12-06",
  "issueKey": "LAND-12",
  "assessment": {
    "caseId": "LAND-12",
    "name": "Ajaccio arrival",
    "verdict": "READY",
    "assessmentClock": "2026-12-06",
    "gapKm": 0.804743,
    "gapKmDisplay": "0.8",
    "ageDays": 102,
    "zoneMatch": true,
    "stopZoneMrgid": 5677,
    "recordMrgid": 5677,
    "reasons": [],
    "recommendedAction": "Offer this landfall for human validation. The stop and the validated record share an EEZ, the unrounded gap is under 1 km, and the record is fresher than 180 days.",
    "sources": [
      { "id": "route-stop", "title": "Route stop Ajaccio arrival", "detail": "lat 41.9192, lon 8.7386; zone MRGID 5677 (French Exclusive Economic Zone)" },
      { "id": "6f5fe17a-0790-433a-bf93-ccf1caa83212", "title": "Ajaccio (official record)", "url": "https://www.douane.gouv.fr/...", "detail": "id 6f5fe17a-0790-433a-bf93-ccf1caa83212; lat 41.9263991, lon 8.7376029; extracted_at 2026-08-26T11:14:21Z; validated true; zone MRGID 5677 (France)" }
    ],
    "citations": [
      { "url": "https://ajaccio-port.cci.corsica/acteurs-portuaires/", "title": "Port d'Ajaccio — acteurs portuaires", "rank": 1, "authority": "port_authority" },
      { "url": "https://ajaccio-port.cci.corsica/procedure/", "title": "Port d'Ajaccio — procédures", "rank": 1, "authority": "port_authority" },
      { "url": "https://ajaccio-port.cci.corsica/contacter-la-cci/", "title": "Port d'Ajaccio — contact", "rank": 1, "authority": "port_authority" },
      { "url": "https://premar-mediterranee.gouv.fr/uploads/mediterranee/arretes/a3004b33544c479c5308b9c47ed93121.pdf", "title": "Arrêté préfectoral n° 286/2026", "rank": 3, "authority": "other" },
      { "url": "https://data.geopf.fr/geocodage/search", "title": "Géoplateforme / BAN address index", "rank": 3, "authority": "other" },
      { "url": "https://www.data.gouv.fr/datasets/base-adresse-nationale", "title": "Base Adresse Nationale", "rank": 3, "authority": "other" },
      { "url": "https://www.douane.gouv.fr/particuliers/vous-naviguez/vous-naviguez-en-provenance-ou-destination-dun-pays-non-membre-de", "title": "Ajaccio (official record)", "rank": 3, "authority": "other" }
    ],
    "sensor": { "muted": true, "badge": "Muted Sensor / Prediction Only" }
  },
  "evidenceOrigin": { "stop_lat": "description", "stop_lon": "description", ... },
  "graph": { "status": "AVAILABLE", "comments": [...], "truncated": false }
}
```

### Incomplete Evidence (`status: "INCOMPLETE"`)

```json
{
  "readOnly": true,
  "status": "INCOMPLETE",
  "assessmentClock": "2026-12-06",
  "issueKey": "LAND-12",
  "problems": [
    "Stop latitude is missing.",
    "Stop longitude is missing."
  ],
  "howToFix": "Add the landfall evidence to the issue: use the Landfall Desk panel form, or put lines such as 'Stop latitude: 41.9192' in the description. No verdict is given for incomplete evidence.",
  "graph": { "status": "UNAVAILABLE", "reason": "Teamwork Graph was not called (no cloud id or issue id)." }
}
```

### Error (`status: "ERROR"`)

```json
{
  "readOnly": true,
  "status": "ERROR",
  "assessmentClock": "2026-12-06",
  "issueKey": "LAND-404",
  "error": "Could not read issue LAND-404. The issue does not exist or you cannot see it.",
  "graph": { "status": "UNAVAILABLE", "reason": "..." }
}
```

### Built-in Example (`caseId: "ajaccio" | "marigot"`)

```json
{
  "readOnly": true,
  "status": "ASSESSED",
  "example": true,
  "assessmentClock": "2026-12-06",
  "issueKey": null,
  "assessment": { ... }
}
```

---

## Verdict Rules (PICO Harbour Evaluation)

Evaluated against the **server's current UTC day** (`assessmentClock`). The model-supplied date is ignored.

| Verdict | Condition (any) | Reason Codes (order) |
|---------|-----------------|----------------------|
| `BLOCKED` | Stop EEZ MRGID ≠ Record EEZ MRGID (including null stop zone with record present) | `ZONE_MISMATCH` |
| `BLOCKED` | Unrounded haversine gap > 5 km | `GAP_OVER_LIMIT` |
| `BLOCKED` | Record age > 365 days | `SOURCE_EXPIRED` |
| `NEEDS_REVIEW` | Record not validated | `NOT_VALIDATED` |
| `NEEDS_REVIEW` | 1 km ≤ Unrounded gap ≤ 5 km | `GAP_REVIEW` |
| `NEEDS_REVIEW` | 180 ≤ Record age ≤ 365 days | `SOURCE_AGING` |
| `NEEDS_REVIEW` | No official record provided | `NO_OFFICIAL_RECORD` |
| `NEEDS_REVIEW` | `extracted_at` unparsable or after reference date | `SOURCE_DATE_INVALID` |
| `READY` | None of the above | — |

A blocking reason outranks a review reason. Every triggered reason is listed in the fixed order above.

---

## Port Citation Ranking

Citations are sorted by **authority**, not quality:

1. **Rank 1 — Official Port Authority** (e.g. `port-ajaccio.cci.corsica`, `capitainerie-*`, `autoridad-portuaria-*`, `mairie-*`, `ville-*`, `cci-*`, `harbor-master-*`, `ports-de-*`)
2. **Rank 2 — National Hydrographic Service** (SHOM `shom.fr`, NOAA `noaa.gov` and subdomains)
3. **Rank 3 — Other sources** (everything else http(s))

Authority is decided from the URL host only; nothing is fetched. Duplicate URLs keep the first title. Non-http(s) URLs are dropped.

---

## Muted Sensor / Prediction Only Badge

- **Shown** when `sensorReading` is missing, blank, or not a live reading.
- **Live readings**: a number (e.g. `1.2`, `1,25`), or `live`, `measured`, `observed`, `yes`, `true` (case-insensitive).
- **Badge text**: `Muted Sensor / Prediction Only`
- **Does not change the verdict**. It is an independent signal.
- When muted, the issue panel creates a **human-verification subtask** (once per issue). The action itself does not create it.

---

## Evidence Sources (Priority Order)

1. **Issue property** `bm.landfall.evidence` (written by the panel form, schema `bm-landfall-desk/evidence@1`)
2. **Issue fields** whose display name matches a known label (e.g. custom field `Landfall stop latitude`)
3. **Description lines** `Label: value` or `Label = value` in plain text, ADF paragraphs, lists, or two-column tables

The first source that provides a field wins. The panel reports a count per origin (e.g. `2 from the saved evidence property`).

---

## Required Fields

| Field | Required | Notes |
|-------|----------|-------|
| Stop latitude, Stop longitude | yes | Decimal degrees; comma accepted (`41,9192`) |
| Stop zone MRGID | no | Marine Regions MRGID; unknown stop zone with a record present = `ZONE_MISMATCH` |
| Record latitude, longitude, zone MRGID, extracted at, validated | all five if any record field given | Partly filled record = problem, never guessed |
| Record extracted at | if record given | ISO instant (`2026-08-26T11:14:21Z`) or calendar day (`2026-08-26` → `2026-08-26T00:00:00Z`) |
| Record validated | if record given | `yes`/`true`/`oui`/`y`/`1` or `no`/`false`/`non`/`n`/`0` |
| Port citation URLs | no | Space-separated http(s) links; ranked with record URL |
| Sensor reading | no | Number or live/measured/observed; missing → muted badge |

---

## Limits

- **Read-only**: no Jira writes, no property writes, no subtask creation.
- **No external calls**: does not fetch citation URLs, does not call maritime APIs, does not call the harbor bundle.
- **No date input**: assessment clock is the server's current UTC day (`new Date()`).
- **Teamwork Graph optional**: calls `jiraWorkItemComments` curated query as the current user; `UNAVAILABLE` or missing scopes leave the verdict unchanged.
- **Forge runtime**: Node.js 22 (`nodejs22.x`).
- **Scopes used**: `read:jira-work`, `read:graph:issue:jira`, `read:graph:issue-comment:jira` (the last two only for optional graph context).

---

## Examples from Test Data

### Ajaccio (`caseId: "ajaccio"`)

- **Verdict**: `READY`
- **Gap**: 0.8 km (unrounded 0.804743 km)
- **Age**: 102 days (record extracted 2026-08-26T11:14:21Z, clock 2026-12-06)
- **Zone match**: true (both MRGID 5677, French EEZ)
- **Citations**: 7 total — 3 port authority (CCI Ajaccio), 4 other (préfecture maritime, Géoplateforme, BAN, Douane)
- **Sensor**: muted (no reading in example) → badge shown

### Marigot (`caseId: "marigot"`)

- **Verdict**: `BLOCKED`
- **Gap**: 12.9 km (unrounded 12.949129 km)
- **Age**: 102 days (record extracted 2026-08-26T10:43:01Z)
- **Zone mismatch**: stop MRGID 8495 (French EEZ, Collectivity of Saint Martin) vs record MRGID 8412 (British EEZ, Anguilla)
- **Reasons**: `ZONE_MISMATCH`, `GAP_OVER_LIMIT`
- **Citations**: 1 other (UK Gov entry requirements for Anguilla)
- **Sensor**: muted → badge shown

---

## Usage in Rovo

### Agent (`rovo:agent` key `landfall-desk-agent`)

Conversation starters:
- "Is the landfall on this issue ready for validation?"
- "Why is this landfall blocked?"
- "Assess the landfall on issue LAND-12"

The agent calls `assess-landfall` with the issue key from context or user input.

### MCP Tool (`rovo:mcp` key `landfall-desk-mcp`)

Tool name: `assess-landfall`
Inputs: `issueKey` (optional), `caseId` (optional)
Exposed to custom agents in Rovo Studio.

---

## Testing the Action Locally

```bash
npm ci
npm test          # vitest run — 101 tests passed, 7 files
npm run typecheck # tsc --noEmit — exits 0
```

The test suite covers:
- PICO golden vectors (`src/data/evaluator_test_vectors.json`)
- Port citation ranking and muted sensor badge
- Evidence parsing from property, fields, description (ADF)
- Arbitrary-input assessment (300 pseudo-random inputs vs PICO evaluator)
- Rovo action against a fake Jira client (issue reads, examples, incomplete, error)
- Subtask idempotency and seed function
- Manifest validation

---

## Source Files

| File | Role |
|------|------|
| `src/rovo.ts` | Read-only action handler (`handler`, `runAssessment`) |
| `src/issue-assessment.ts` | `assessIssue` — reads issue, merges sources, parses, evaluates |
| `src/domain/evaluator.ts` | `evaluateHarbor`, `assessEvidence` — verdict rules, haversine, age, citations, sensor |
| `src/domain/citations.ts` | `rankPortCitations`, `sensorStatus`, `needsHumanVerification` |
| `src/domain/evidence.ts` | Reading/parsing evidence from property, fields, description |
| `src/domain/types.ts` | Shared TypeScript types (`Assessment`, `PortCitation`, `SensorStatus`, `Verdict`, `ReasonCode`, ...) |
| `src/domain/cases.ts` | Built-in examples (`ajaccio`, `marigot`) and bundle clock |
| `src/actions.ts` | Idempotent subtask creation (panel button only, not the action) |
| `manifest.yml` | `action` module, `rovo:agent`, `rovo:mcp`, `app.rovo` metadata |
| `tests/` | Full test suite |

---

## License

MIT. Embedded facts keep their upstream licences (CC-BY 4.0 for Maritime Boundaries v12). See `LICENSE` and `DATA_SOURCES.md`.