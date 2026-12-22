---
name: assess-landfall
description: Read-only landfall verdict (READY, NEEDS_REVIEW or BLOCKED) for a Jira issue from the BM Landfall Desk Forge app. Use when a user asks whether the port call (landfall) on a Jira issue is ready for validation, why it is blocked, or which source the verdict used. Call the assess-landfall action with an issue key, or with a caseId (ajaccio, marigot, or an example escale id such as saint-pierre) for a built-in example.
---

# BM Landfall Desk — `assess-landfall` Skill

**App**: `bm-landfall-desk` (Forge app, `ari:cloud:ecosystem::app/1b08a3a4-e569-4157-a084-4c6bdd3b472e`)
**Module**: `action` key `assess-landfall`, function `assess-landfall-fn` (handler `src/rovo.ts`)
**Manifest**: `actionVerb: GET`, read-only, no side effects.

---

## Purpose

Read a Jira issue's landfall evidence and return a deterministic verdict (`READY`, `NEEDS_REVIEW`, `BLOCKED`) with every reason, the assessment clock, the record page the verdict used (`verdictSource`), and ranked background pages (`citations`). The action is **read-only**: it creates or updates nothing. The same logic powers the issue panel, the Rovo agent, and the MCP tool.

---

## Inputs

| Name | Type | Required | Description |
|------|------|----------|-------------|
| `issueKey` | `string` | no | Jira issue key (e.g. `LAND-12`). When omitted, the issue the user is viewing (`context.jira.issueKey`) is used. |
| `caseId` | `string` | no | Built-in example: `ajaccio`, `marigot`, or an example escale id (`la-rochelle`, `pointe-a-pitre`, `fort-de-france`, `saint-pierre`, `le-port-reunion`, `noumea`, `papeete`). Evaluates the example at the bundle clock (`2026-12-06`) without calling Jira. Example escales carry no official record, so they assess `NEEDS_REVIEW` (`NO_OFFICIAL_RECORD`). |

Only one of `issueKey` or `caseId` is used. If neither is provided, the action returns an error asking for an issue key or a `caseId`.

---

## Outputs

Every example below is real output of `runAssessment` in `src/rovo.ts` at clock `2026-12-06`, with a fake Jira client, no Teamwork Graph context (so `graph` is `UNAVAILABLE`) and no live-conditions connector wired (so `liveConditions` is `UNAVAILABLE`; in production the handler wires the Open-Meteo fetch, see Limits).

### Success (`status: "ASSESSED"`)

Issue `LAND-12` whose description holds the Ajaccio example lines (the lines the seed writes). `verdictSource` is the record page; it is not repeated in `citations`. The geocoding endpoint `data.geopf.fr` is not a citation.

```json
{
  "readOnly": true,
  "status": "ASSESSED",
  "assessmentClock": "2026-12-06",
  "issueKey": "LAND-12",
  "assessment": {
    "caseId": "LAND-12",
    "name": "Ajaccio (Corse)",
    "verdict": "READY",
    "assessmentClock": "2026-12-06",
    "sensor": {"name": null, "declaredState": null, "state": "unknown", "muted": false, "badge": null, "stale": false, "lastReadingAt": null, "lastReadingAgeHours": null, "detail": "No sensor evidence on this issue; the verdict rests on the record evidence alone."},
    "thresholds": {"review_gap_km": 1, "block_gap_km": 5, "review_age_days": 180, "block_age_days": 365},
    "gapKm": 0.8047428022398733,
    "gapKmDisplay": "0.8",
    "ageDays": 102,
    "zoneMatch": true,
    "stopZoneMrgid": 5677,
    "recordMrgid": 5677,
    "reasons": [],
    "recommendedAction": "Offer this landfall for human validation. The stop and the validated record share an EEZ, the unrounded gap is under 1 km, and the record is fresher than 180 days.",
    "sources": [
      {"id": "route-stop", "title": "Route stop Ajaccio (Corse)", "detail": "lat 41.9192, lon 8.7386; zone MRGID 5677 (French Exclusive Economic Zone)"},
      {"id": "6f5fe17a-0790-433a-bf93-ccf1caa83212", "title": "Ajaccio (official record)", "url": "https://www.douane.gouv.fr/particuliers/vous-naviguez/vous-naviguez-en-provenance-ou-destination-dun-pays-non-membre-de", "detail": "id 6f5fe17a-0790-433a-bf93-ccf1caa83212; lat 41.9263991, lon 8.7376029; extracted_at 2026-08-26T11:14:21Z; validated true; zone MRGID 5677 (French Exclusive Economic Zone)"}
    ],
    "verdictSource": {"url": "https://www.douane.gouv.fr/particuliers/vous-naviguez/vous-naviguez-en-provenance-ou-destination-dun-pays-non-membre-de", "title": "Ajaccio", "host": "douane.gouv.fr"},
    "citations": [
      {"url": "https://premar-mediterranee.gouv.fr/uploads/mediterranee/arretes/a3004b33544c479c5308b9c47ed93121.pdf", "title": "Arrêté préfectoral n° 286/2026", "rank": 1, "authority": "public_authority"},
      {"url": "https://www.data.gouv.fr/datasets/base-adresse-nationale", "title": "Base Adresse Nationale", "rank": 1, "authority": "public_authority"},
      {"url": "https://ajaccio-port.cci.corsica/acteurs-portuaires/", "title": "Port d'Ajaccio — acteurs portuaires", "rank": 3, "authority": "other"},
      {"url": "https://ajaccio-port.cci.corsica/procedure/", "title": "Port d'Ajaccio — procédures", "rank": 3, "authority": "other"},
      {"url": "https://ajaccio-port.cci.corsica/contacter-la-cci/", "title": "Port d'Ajaccio — contact", "rank": 3, "authority": "other"}
    ]
  },
  "evidenceOrigin": {"stop_name": "description", "stop_lat": "description", "stop_lon": "description", "stop_zone_mrgid": "description", "stop_zone_name": "description", "record_id": "description", "record_name": "description", "record_lat": "description", "record_lon": "description", "record_zone_mrgid": "description", "record_zone_name": "description", "record_extracted_at": "description", "record_validated": "description", "record_url": "description", "citation_urls": "description"},
  "graph": {"status": "UNAVAILABLE", "reason": "Teamwork Graph was not called (no cloud id or issue id)."},
  "liveConditions": {"status": "UNAVAILABLE", "source": "Open-Meteo", "reason": "Live conditions were not requested for this assessment. The landfall verdict does not depend on live conditions."}
}
```

### Incomplete Evidence (`status: "INCOMPLETE"`)

Issue `LAND-13` whose description has only `Record latitude: 41.9`.

```json
{
  "readOnly": true,
  "status": "INCOMPLETE",
  "assessmentClock": "2026-12-06",
  "issueKey": "LAND-13",
  "problems": [
    "Stop latitude is missing.",
    "Stop longitude is missing.",
    "Record longitude is missing.",
    "Record zone MRGID is missing.",
    "Record extracted at is missing.",
    "Record validated is missing (yes or no)."
  ],
  "howToFix": "Add the landfall evidence to the issue: use the Landfall Desk panel form, or put lines such as 'Stop latitude: 41.9192' in the description. No verdict is given for incomplete evidence.",
  "graph": {"status": "UNAVAILABLE", "reason": "Teamwork Graph was not called (no cloud id or issue id)."}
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
  "graph": {"status": "UNAVAILABLE", "reason": "Teamwork Graph was not called (no cloud id or issue id)."}
}
```

### Built-in Example (`caseId: "ajaccio" | "marigot" | <example escale id>`)

```json
{
  "readOnly": true,
  "status": "ASSESSED",
  "example": true,
  "assessmentClock": "2026-12-06",
  "issueKey": null,
  "assessment": { "...": "same shape as above" }
}
```

No `evidenceOrigin` and no `graph` key: an example never reads Jira or Teamwork Graph.

---

## Verdict Rules (PICO Harbour Evaluation)

Evaluated against the **server's current UTC day** (`assessmentClock`). The model-supplied date is ignored.

The gap and age limits are thresholds the issue can override (fields `Review gap km`, `Block gap km`, `Review age days`, `Block age days`; see Required Fields). The table shows the defaults. `assessment.thresholds` always reports the thresholds actually used, and the reason details and `recommendedAction` quote those values.

| Verdict | Condition (any) | Reason Codes (order) |
|---------|-----------------|----------------------|
| `BLOCKED` | Stop EEZ MRGID ≠ Record EEZ MRGID (including null stop zone with record present) | `ZONE_MISMATCH` |
| `BLOCKED` | Unrounded haversine gap > block gap threshold (default 5 km) | `GAP_OVER_LIMIT` |
| `BLOCKED` | Record age > block age threshold (default 365 days) | `SOURCE_EXPIRED` |
| `NEEDS_REVIEW` | Record not validated | `NOT_VALIDATED` |
| `NEEDS_REVIEW` | Review gap threshold (default 1 km) ≤ Unrounded gap ≤ block gap threshold (default 5 km) | `GAP_REVIEW` |
| `NEEDS_REVIEW` | Review age threshold (default 180 days) ≤ Record age ≤ block age threshold (default 365 days) | `SOURCE_AGING` |
| `NEEDS_REVIEW` | No official record provided | `NO_OFFICIAL_RECORD` |
| `NEEDS_REVIEW` | `extracted_at` unparsable or after reference date | `SOURCE_DATE_INVALID` |
| `READY` | None of the above | — |

A blocking reason outranks a review reason. Every triggered reason is listed in the fixed order above.

---

## Port Citation Ranking

`verdictSource` is the record URL (the page the verdict used). It is shown first and is not ranked. Background pages (`citations`) are not verdict inputs. They are sorted by the class of their web address, not by quality:

1. **Rank 1, `public_authority`**: a public-authority host. A `.gov` or `.mil` host, `gov`, `gouv`, `gob` or `govt` followed by a two-letter country code (`gov.uk`, `data.gouv.fr`, `premar-mediterranee.gouv.fr`), or `gouv.qc.ca`. This is a government host, not necessarily the port authority.
2. **Rank 2, `hydrographic_service`**: SHOM (`shom.fr`) or NOAA (`noaa.gov`), with subdomains. A NOAA host stays rank 2 even though it is a `.gov` host.
3. **Rank 3, `other`**: every other http(s) page. This includes names that only look like a port or a town (`ajaccio-port.cci.corsica`, `mairie-paris.fr`, `port-de-plaisance-example.com`), directories and social sites (for example Wikipedia, OpenStreetMap, Facebook), and any `/blog` path, even on a government host.

Authority is decided from the URL only; nothing is fetched. Order inside a rank is the input order. A repeated URL keeps its first title. Non-http(s) URLs and URLs with a user name or password are dropped. The issue panel writes the class in words before each title ("Public authority · Arrêté préfectoral n° 286/2026"), not the rank number.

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
| Review gap km, Block gap km, Review age days, Block age days | no | Verdict thresholds, each optional on its own; a blank field keeps the default (1 km, 5 km, 180 days, 365 days). A set threshold must be a positive finite number (decimal comma accepted), and each review threshold must be less than its block threshold, defaults included. An invalid threshold makes the evidence `INCOMPLETE` with the exact problem; no verdict is computed from it |
| AIS or live position name, AIS or live position state, AIS or live position last reading at | no | AIS or live position (`live` or `muted`; `muet`, `en ligne` and the alias labels `Sensor reading`, `Sensor name`, `Sensor state` and `Sensor last reading at` are read too). Any of these fields makes the state required; an unusable state or reading time is `INCOMPLETE`. The sensor never changes the verdict: a muted sensor, or one declared live but silent for over 24 hours, sets `assessment.sensor.badge` to `Muted Sensor / Prediction Only` (panel lozenge, agent and MCP output alike) and the recommended action says the verdict is a prediction not confirmed by a live reading |
| Port citation URLs | no | Background pages only. An entry is `URL` or `URL \| title`; entries are separated by ` \|\| `. Only the first ` \| ` separates the URL, so a title may contain ` \| `. A field with no ` \| ` is read as space-separated URLs. The record URL is the verdict source and is not listed again |

---

## Limits

- **Read-only**: no Jira writes, no property writes, no subtask creation.
- **Four public read-only egress hosts** (`permissions.external.fetch.backend` in `manifest.yml`): `https://api.open-meteo.com` for live wind/temperature at the stop, `https://marine-api.open-meteo.com` for marine waves, `https://api.blueintelligence.online` for the Blue Intelligence partner API, and `https://blueintelligence.online` for approach depth and nearby MPAs. All four are keyless, and the app calls them. There is no Toloka egress and no API key. Stop coordinates are rounded to 2 decimals, with a 2.5 s timeout. Live conditions are context only (`liveConditions` beside the assessment; when available it also carries `observedAt`, `checkedAt` and `ageMinutesAtCheck`, so consumers can see how old the model forecast was when checked): an absent, slow or malformed feed is `UNAVAILABLE` and the verdict is identical either way. Citation URLs are never fetched. Built-in examples request no live conditions (pinned clock).
- **Blue Intelligence review loop**: the read-only `assess-port` action (`src/review-rovo.ts`, also exposed on the Rovo agent and the MCP tool list) reports the doubtful-port review, Rovo-first routing, Toloka status and human Gold state. `caseId=sample-doubtful-port` uses clearly labelled sample data. At `ROVO_FIRST` a reviewer can check and save a pasted reply in the panel. The action remains read-only and a paste cannot prove authorship. Only `TOLOKA_REVIEW` permits batch preparation and only `READY_FOR_GOLD` permits a human decision. The app may prepare a Toloka export; it does not call Toloka, launch a campaign, or spend money. A real pilot needs a fresh world run and explicit approval. This skill does not claim that a live Toloka campaign has run or been funded.
- **No date input**: assessment clock is the server's current UTC day (`new Date()`).
- **Teamwork Graph optional**: calls curated queries as the current user (`jiraWorkItemComments`, `jiraSpaceWorkItems`, `atlassianTeamsBySpace`, `jiraWorkItemGoals`, `confluencePageCreator`); `UNAVAILABLE` or missing scopes leave the verdict unchanged. Graph context may include comment authors, other assessed landfalls with fleet verdicts (at most 4 issues or 2500 ms; work items without a landfall verdict are omitted), linked Confluence pages, the responsible team, and linked goals.
- **Forge runtime**: Node.js 22 (`nodejs22.x`).
- **Scopes used**: the 10 scopes in `manifest.yml`: `read:jira-work`, `write:jira-work`, `storage:app`, `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:user:atlassian`, `read:graph:project:jira`, `read:graph:page:confluence`, `read:graph:team:atlassian`, and `read:graph:goal:atlassian`. The `read:graph:*` scopes are only for optional graph context. `write:jira-work` and `storage:app` serve the panel, the subtask and the seed. The read-only actions do not write Jira. Egress is the four hosts `https://api.open-meteo.com`, `https://marine-api.open-meteo.com`, `https://api.blueintelligence.online` and `https://blueintelligence.online` (no OAuth scope for a public feed). No Toloka egress and no API key. The same agent and MCP module also expose the read-only `assess-port` action for the Blue Intelligence review loop. Production v5.0.0 (21 December 2026) includes these 10 scopes. Jira and Confluence are both Up-to-date. A further scope addition would be a Forge major version upgrade and would require admin re-consent on redeploy.

---

## Examples from Test Data

### Ajaccio (`caseId: "ajaccio"`)

- **Verdict**: `READY`
- **Gap**: 0.8 km (unrounded 0.8047428022398733 km)
- **Age**: 102 days (record extracted 2026-08-26T11:14:21Z, clock 2026-12-06)
- **Zone match**: true (stop and record MRGID 5677, `French Exclusive Economic Zone`)
- **Verdict source**: the record page on `douane.gouv.fr`, title "Ajaccio"
- **Background pages**: 5. Two `public_authority` (préfecture maritime arrêté PDF on `premar-mediterranee.gouv.fr`, Base Adresse Nationale on `data.gouv.fr`), three `other` (CCI Ajaccio pages on `ajaccio-port.cci.corsica`). The geocoding endpoint is not shown.

### Marigot (`caseId: "marigot"`)

- **Verdict**: `BLOCKED`
- **Gap**: 12.9 km (unrounded 12.949129443501562 km)
- **Age**: 102 days (record extracted 2026-08-26T10:43:01Z)
- **Zone mismatch**: stop MRGID 8495 (`French Exclusive Economic Zone (Collectivity of Saint Martin)`) vs record MRGID 8412 (`British Exclusive Economic Zone (Anguilla)`)
- **Reasons**: `ZONE_MISMATCH`, `GAP_OVER_LIMIT`
- **Verdict source**: the gov.uk Anguilla entry requirements page, title "Road Bay"
- **Background pages**: none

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
npm test          # vitest run
npm run typecheck # tsc --noEmit — exits 0
```

The test suite covers:
- PICO golden vectors (`src/data/evaluator_test_vectors.json`)
- Verdict source and background-page ranking
- Evidence parsing from property, fields, description (ADF)
- Arbitrary-input assessment (300 pseudo-random inputs vs PICO evaluator)
- Rovo action against a fake Jira client (issue reads, examples, incomplete, error)
- Subtask idempotency and seed function
- Muted-sensor badge, example escales, and the live-conditions connector against a fake fetch
- Blue Intelligence review routing, fail-closed agreement, Toloka export with no spend, and human Gold recording (`tests/review.test.ts`)
- Blue Intelligence connector against a fake fetch (`tests/blue-intelligence.test.ts`)
- Manifest validation

---

## Source Files

| File | Role |
|------|------|
| `src/rovo.ts` | Read-only action handler (`handler`, `runAssessment`) |
| `src/issue-assessment.ts` | `assessIssue` — reads issue, merges sources, parses, evaluates |
| `src/domain/evaluator.ts` | `evaluateHarbor`, `assessEvidence` — verdict rules, haversine, age, verdict source, citations |
| `src/domain/citations.ts` | `citationAuthority`, `rankPortCitations` |
| `src/domain/evidence.ts` | Reading/parsing evidence from property, fields, description |
| `src/domain/thresholds.ts` | Default verdict thresholds, their labels and validation |
| `src/domain/types.ts` | Shared TypeScript types (`Assessment`, `PortCitation`, `VerdictSource`, `Verdict`, `ReasonCode`, ...) |
| `src/domain/cases.ts` | Built-in examples (bundle cases + example escales) and bundle clock |
| `src/domain/sensor.ts` | Sensor standing and the Muted Sensor / Prediction Only badge |
| `src/live-conditions.ts` | Live-conditions connector (Open-Meteo) with offline fallback |
| `src/actions.ts` | Idempotent subtask creation (panel button only, not the action) |
| `manifest.yml` | `action` module, `rovo:agent`, `rovo:mcp`, `app.rovo` metadata |
| `tests/` | Full test suite |

---

## License

MIT. Embedded facts keep their upstream licences (CC-BY 4.0 for Maritime Boundaries v12). See `LICENSE` and `DATA_SOURCES.md`.