# Shore Watch master dossier · public extract

Source: `shore-watch-complete-pack-22dec2026.zip`, 22 December 2026, master §§1–3, 5, 7 and 9. This is a technical extract. The owner’s private briefing and submission material are omitted. The master supersedes earlier architecture notes.

## Purpose and authority

A shore lookout reassesses the planned stopover after an advisory change, damage on board or a programme change. The current plan is frozen before alternatives are considered. The lookout reviews the evidence and the captain retains final authority. No alert or verdict instructs the boat to change course.

## Interfaces planned for later slices

- Verify the live MEAE feed separately. An RSS listing alone does not prove that an endpoint returns usable alerts. Retain the source, date and literal level wording.
- Run GeoGirafe as an authenticated, full-page second Blue Intelligence tab on the same domain. Edits go to a sandbox collection. WMS, OGC API Features, schema compatibility, identity and server-rendered proof need their own validation.
- Keep the simulation engine in NAVIGUIDE. A versioned API would supply results to the scorer. Blue Intelligence would supply port and zone evidence.
- A future authenticated workflow would create or update a single Jira incident, record human approval, prepare a compact decision packet and record the outcome. Sending a packet requires a separate human decision.

The [read-only replay](../../src/shore-watch-example.ts) implements the local matching and assessment portion only. See the [scenario extract](shore-watch-reroute-landfall-geogirafe-concept-en.md).
