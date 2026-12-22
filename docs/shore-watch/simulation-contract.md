# Shore Watch prototype · diversion estimates

The dated replay compares keeping the official 2027 leg from **Cayenne to Papeete** (leg index 8) with a stop at **Balboa**. The Balboa stop is a scenario only. No simulation ran. The existing recompute handler can change a voyage draft and cannot accept a new destination with an edited route. For Balboa, distance, ETA range, entry verification and readiness remain unproven.

## Public HTTP checks

| Request | Observation |
| --- | --- |
| [GET API schema](https://api.naviguide.fr/openapi.json) | HTTP 200, `application/json`. No POST operations. Voyage data uses GET `/api/voyage/summary`, `/api/voyage/legs`, `/api/voyage/legs/{index}` and `/api/route.geojson`. |
| [GET simulator schema](https://simulator.naviguide.fr/openapi.json) | HTTP 301 to [the main site](https://naviguide.fr/openapi.json), then HTTP 200, `text/html`. No machine-readable simulation contract was returned. |

## Simulator source review

References below are relative to `naviguide-simulator/server/`. The source describes implementation behavior. Deployment, caller authorization, pricing and overall request timeout remain unconfirmed.

* `main.py:113` mounts the voyage router. `POST /voyage/{voyage_id}/recompute` takes optional strings `to_name`, `t` and optional numbers `wind_max_kt`, `hs_max_m` (`voyage_api.py:130–135`). Values outside 10–80 kt or 0.5–12 m silently fall back to defaults (`:1995–1996`).
* The destination search matches a substring of an existing mark and otherwise falls back to the next or last mark (`voyage_api.py:496–506`). Official voyages return 403, unknown voyages 404, plane or side legs 409 and missing position or destination 400 (`:1940–1965`).
* The solver uses the current leg corridor (`voyage_api.py:2015–2051`). Results include `status`, `kind_mix`, `draft_geojson`, `hours`, `distance_nm`, `steps` and `route` (`isochrone.py:504–517`). The handler adds constraints, `versus_searoute`, `old_geojson`, advice and optional `planAdvice`, then calls `update_voyage(..., draft=...)` (`voyage_api.py:2053–2098`). A duration alone cannot establish an ETA range or input version.
* The handler shows a compute limiter and no explicit additional authentication dependency. Limits are six requests per IP per 60 seconds and `global_limit=40` per process, with an admin exemption and HTTP 429 plus `Retry-After` (`voyage_api.py:105–106`, `admin_guard.py:134–145`). The six-second budget covers atlas prefetch only (`voyage_api.py:72–73`). Advice can invoke a fast model (`:647`). Cost is unknown.
* `GET /voyage/official/advice?leg=…` accepts indices 0–400 and reports pending, done or unavailable (`voyage_api.py:1557–1574`). The advisor optimizes dates and corridors on an existing leg (`plan_advisor.py:45,597–679`).

## Proposed service contract · unimplemented

Add an authenticated, side-effect-free `POST /v1/diversions/estimate` on the simulation service. Blue Intelligence would call it server to server. Forge would read validated results through the existing Blue Intelligence host.

* Send the frozen `planVersion`, departure timestamp, candidate ID, stopover, zone, ordered waypoints in longitude/latitude order and explicit vessel and weather assumptions. Reject ambiguous targets or invalid constraints without substituting another mark.
* Echo the candidate, waypoints, assumptions and plan version. Return `inputVersion`, `distanceNm`, `eta.start`, `eta.end` and a source record with `url`, `asOf`, `validUntil`, `fetchedAt`, `sha256` and `attribution`. All timestamps must include a time zone.
* Reject incomplete estimates, expired inputs and version mismatches. Verify entry and risk independently. A human must review the choice and the captain retains final authority.
