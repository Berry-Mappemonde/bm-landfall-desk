# Blue Intelligence review, Toloka and Gold

One Forge app, two verdicts:

1. **Landfall verdict** — READY, NEEDS_REVIEW or BLOCKED for a port call.
2. **Review verdict** — routing for a doubtful Blue Intelligence port of entry.

## Data flow

- Blue Intelligence evidence is carried on the Jira issue as the
  `bm.blueintelligence.review` property (`bm.blueintelligence.review/v1`):
  port, coordinates, tier, Blue Intelligence verdict, doubt reasons, cited
  evidence excerpts, reader independence, optional Rovo reading, Toloka
  status and human Gold decision.
- The panel also calls the public, keyless Blue Intelligence partner API
  (`api.blueintelligence.online`) for nearby ports of entry and the EEZ at
  the position. Only coordinates rounded to two decimals leave the app.
  Open-Meteo remains live-weather context. Teamwork Graph remains optional
  related-comments context. Neither context feed changes a verdict.
- `assess-port` is the read-only Rovo/MCP action for the review loop.
  `caseId=sample-doubtful-port` returns clearly labelled sample data.

## Compare nearby entries

The Jira panel and assess-port response use the rounded query position to
rank up to five distinct ports within 100 km. The panel shows approximate
straight-line distances to the nearest tenth of a kilometre. A shared Marine
Regions ID gives **Same zone**. Different IDs flag **Different zone**. Missing
IDs give **Zone unverified**. These labels describe the feed, never clearance
or readiness. A missing zone record cannot establish high seas.

An empty search and an unusable response have different messages. When only
some records are usable, the panel reports how many were skipped.

## Routing rules

- No Rovo reading yet: `ROVO_FIRST`.
- Rovo names missing evidence: `NEEDS_EVIDENCE`.
- Rovo and Blue Intelligence disagree, Toloka verdicts split, or reader
  independence is `same_model`/`unknown`: `TOLOKA_REVIEW`. Agreement is
  `null` unless independence is proven; one model is never counted as two
  readers.
- Independent agreement: `READY_FOR_GOLD`.
- Gold is recorded only by a human in the panel. Rovo never goldifies.
  Toloka never goldifies.

## Toloka boundary

The app prepares an export and tracks exactly four states: Not prepared,
Batch prepared (export), Awaiting world run, Verdicts imported. It does not
call the Toloka API, launch a campaign, or spend money. A real pilot batch
requires a fresh world run and explicit approval. Hidden controls stay
outside Jira-visible fields.

## Egress quality

Exact HTTPS hosts only, no wildcards: `api.open-meteo.com` and
`api.blueintelligence.online`. Both are public and keyless, so judges need
no account or secret. Each connector has a timeout and an UNAVAILABLE
fallback. Adding an egress host is a Forge major-version/consent event:
deploy, upgrade installations, refresh the install link if needed, and
align the Marketplace listing before claiming it.

## Reviewing a decision in Jira

Choose **Confirm Gold** or **Reject Gold** to preview the port, decision and
missing evidence. Add an optional note (up to 500 characters). **Cancel**
discards the preview. Only the Record button submits it. Notes are saved on
the issue and visible to readers of the review property.

The panel keeps unsaved landfall fields intact. Before writing, the resolver
reads the review again and compares its displayed fields with the open copy.
A changed review prompts another look. Samples require an absent property,
batch preparation cannot rewind imported results, and recorded decisions
cannot be reversed here. The Jira read and write are separate operations,
so two simultaneous writes can still race.
