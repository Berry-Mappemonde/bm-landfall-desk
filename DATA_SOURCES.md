# Data sources

The case inputs are the two `escales` in `src/data/landfall_cases.json`. They were copied from the canonical PICO bundle. This app does not call those URLs, and it does not modify `bm-harbor-spatial`.

| Field | Value |
| --- | --- |
| Repository | `Berry-Mappemonde/bm-harbor-spatial` (private, read-only for this change) |
| Git ref | `main` |
| Commit | `baf880025ddf81bd8c8c83c91b6f80c56c29169d` |
| File | `shared/harbor_spatial_bundle.json` |
| sha256 | `9caba6191ede37adebf79b32d6de16cf7ed8b54f6094b807b0101ee12db38321` |
| Schema | `bm-harbor-spatial/bundle@1`, bundle version `1.0.0` |
| Vectors | `shared/evaluator_test_vectors.json`, copied byte for byte to `src/data/evaluator_test_vectors.json` |
| Reference date | `2026-12-06` |
| Earth radius | `6371.0` km |
| Route | `NAVIGUIDE 2027, La Rochelle to Marigot` |

`harbour_view` was not copied. It is a viewport for the spatial app, not a verdict input. `build_check.gap_km_unrounded` in the bundle is the haversine rounded to 6 decimal places (`scripts/build_bundle.py` calls `round(..., 6)`). The evaluator compares the full haversine and shows it with `Math.round(gap * 10) / 10`, half-up, to one decimal. Both displays match the stored checks: 0.804743 km shows as 0.8 km, and 12.949129 km shows as 12.9 km.

Age is whole UTC calendar days from the UTC date of `primary_record.extracted_at` to `2026-12-06`. Both primary records were extracted on 2026-08-26, so both ages are 102 days. 102 is below 180, so age is not a reason on either case.

Hidden records and the NaviMap uncertainty profile are stored and are not verdict inputs. The rules text in the JSON is the bundle's `rules` object. Blue-Intelligence-V3 was not accessed; the bundle says the rules were rebuilt from the public Blue Intelligence fields `validated`, `mrgid`, and `extracted_at`.

## Catalogue (from the bundle `sources` array)

| Id | Licence | File | Repository |
| --- | --- | --- | --- |
| `naviguide-route` | Apache-2.0 | `naviguide-partner-api/data/route_2027.geojson` | https://github.com/Berry-Mappemonde/naviguide-partner-api |
| `marine-regions-eez-v12` | CC-BY-4.0 | `naviguide-partner-api/data/eez_v12.geojson` | https://github.com/Berry-Mappemonde/naviguide-partner-api |
| `bi-port-records` | MIT | `blue-intelligence-936da9fb/public/data/places-v1/world/port.json` | https://github.com/Berry-Mappemonde/blue-intelligence-936da9fb |
| `navimap-ground-quality` | MIT OR Apache-2.0 | `NaviMap-Ground/src/navimap_ground/data/source_quality.json` | https://github.com/Berry-Mappemonde/NaviMap-Ground |
| `naviguide-simulator-style` | MIT | `NAVIGUIDE/naviguide-simulator/src/index.css` | https://github.com/Berry-Mappemonde/NAVIGUIDE |

The first three are the verdict inputs (waypoint, EEZ MRGID, primary port record). The NaviMap profile and the simulator palette are bundle catalogue entries. They do not change the verdict.

Required attribution, as printed in the bundle: "Flanders Marine Institute (2023). Maritime Boundaries Geodatabase: Maritime Boundaries and Exclusive Economic Zones (200NM), version 12. Marine Regions, https://www.marineregions.org/. CC-BY 4.0."

BI port records in the bundle carry `bi_snapshot` `2026-12-04T08:27:52.002Z`. Input sha256 values recorded by the bundle generator:

| Input | sha256 |
| --- | --- |
| route | `175f9189e39162a87756e28d8320070b22ee3d1cb45088a68161d336e9d57a15` |
| ports | `78e5f4037336682b36fa4b4728b92d5e3df8c67205b7dbb3ade17af91e459bbb` |
| eez | `37351ce0b1f852880bc2c86b546d03e6d81949991b791cc0ef1b7435004e78dd` |
| source_quality | `4ffce221453595c6e6fed9ad5fd9580f41dc06bafcb447b1aa1a0d3bd0cf4f8d` |

Those four hashes are the bundle's `generated_from.input_sha256`. They are not recomputed here.

## Case `ajaccio` — verdict `READY`

Named waypoint **Ajaccio (Corse)** on `route_2027`.

| Input | Value |
| --- | --- |
| Route stop | lat 41.9192, lon 8.7386, source `NAVIGUIDE route_2027` |
| Stop zone | MRGID 5677, French Exclusive Economic Zone, iso2 FR, `match_method` `nearest-boundary`, `boundary_distance_deg` 0.024532 |
| Primary record | id `6f5fe17a-0790-433a-bf93-ccf1caa83212`, name Ajaccio, city Ajaccio, lat 41.9263991, lon 8.7376029, validated true, MRGID 5677, `extracted_at` `2026-08-26T11:14:21Z`, source `BI places-v1 world/port` |
| Record URL | `https://www.douane.gouv.fr/particuliers/vous-naviguez/vous-naviguez-en-provenance-ou-destination-dun-pays-non-membre-de` |
| Shown gap / age | 0.8 km / 102 days |
| Reasons | none |

The hidden record `4cdae5b8-8199-4575-a884-48ef391d551e` has the same coordinates, `validated: false`, `hidden_reason: "not validated"`, and MRGID 48976 (Joint regime area: France / Italy). It is not a verdict input.

## Case `marigot` — verdict `BLOCKED`

Named waypoint **Marigot (Saint-Martin)** on the same route.

| Input | Value |
| --- | --- |
| Route stop | lat 18.0829, lon -63.0922, source `NAVIGUIDE route_2027` |
| Stop zone | MRGID 8495, French Exclusive Economic Zone (Collectivity of Saint Martin), iso2 MF, `match_method` `nearest-boundary`, `boundary_distance_deg` 0.012236 |
| Primary record | id `290f4bbc-dfc2-4b0c-b7e3-7eb40b524467`, name Road Bay, city Sandy Ground, lat 18.1993278, lon -63.0948151, validated true, MRGID 8412, `extracted_at` `2026-08-26T10:43:01Z`, source `BI places-v1 world/port` |
| Record zone | British Exclusive Economic Zone (Anguilla), iso2 AI, sovereign United Kingdom |
| Record URL | `https://www.gov.uk/foreign-travel-advice/anguilla/entry-requirements` |
| Shown gap / age | 12.9 km / 102 days |
| Reasons | `ZONE_MISMATCH`, `GAP_OVER_LIMIT` |

`hidden_records` is an empty array. The EEZ conflict is the stop MRGID 8495 (French zone) against the record MRGID 8412 (Anguilla zone): an EEZ limit at sea. The bundle's `zone_borders` entry `fr-uk-saint-martin-anguilla` is the identifier of that EEZ limit. On the island itself the border is FR/NL. Its line geometry is not copied into this app.

## Supplementary context

These pages are **not** case inputs. They do not supply the coordinates, the dates, the zones, or the verdict. They are listed so a reader can see which public pages were set aside when the cases were aligned to the bundle. `supplementaryContext` in `src/data/landfall_cases.json` is the only copy (`caseId` `ajaccio`). The panel and `assess-landfall` show the items whose `cite` is not false under "Background pages (not used for this verdict)". They are still not read at runtime. The record URL is shown separately as the source used for this verdict.

The Géoplateforme row is an API endpoint with no query (`cite: false`). It stays in this list because it was set aside with the other pages, and it is not shown.

| Page | Publisher |
| --- | --- |
| https://ajaccio-port.cci.corsica/acteurs-portuaires/ | Port d'Ajaccio (CCI de Corse) |
| https://ajaccio-port.cci.corsica/procedure/ | Port d'Ajaccio (CCI de Corse) |
| https://ajaccio-port.cci.corsica/contacter-la-cci/ | Port d'Ajaccio (CCI de Corse) |
| https://premar-mediterranee.gouv.fr/uploads/mediterranee/arretes/a3004b33544c479c5308b9c47ed93121.pdf | Préfecture maritime de la Méditerranée |
| https://data.geopf.fr/geocodage/search | IGN, Base Adresse Nationale. Not shown: API endpoint, `cite: false` |
| https://www.data.gouv.fr/datasets/base-adresse-nationale | DINUM / IGN |

No open licence is displayed on the port pages or on the préfecture PDF. The BAN dataset page states Licence Ouverte 2.0. None of these pages is read at runtime.

## Example escales (`src/data/example_escales.json`)

Seven example escales beyond the bundle cases: La Rochelle (departure port), Pointe-à-Pitre (Guadeloupe), Fort-de-France (Martinique), Saint-Pierre (Saint-Pierre-et-Miquelon), Le Port (La Réunion), Nouméa (Nouvelle-Calédonie) and Papeete (Polynésie française). These are clearly examples, not sourced records: each stop position is an illustrative port-area coordinate rounded to 3 decimals, no EEZ MRGID and no official port record are supplied, and nothing is copied from the PICO bundle. They therefore assess `NEEDS_REVIEW` (`NO_OFFICIAL_RECORD`) until real record evidence is entered on an issue. The two sensor entries (La Rochelle live, last reading 2026-12-05T18:00:00Z; Saint-Pierre muted, last reading 2026-11-28T06:00:00Z) are examples pinned to the bundle clock.

## Live conditions (Open-Meteo)

At assessment time on a real issue, current wind and temperature at the stop are fetched from the public Open-Meteo forecast API (`https://api.open-meteo.com/v1/forecast`, no key; stop coordinates rounded to 2 decimals). This is runtime context only: it is not stored, not a case input, and never changes the verdict; an absent or malformed feed is reported `UNAVAILABLE`. Open-Meteo is a model forecast, not an official warning source.

## Marine context (waves, depth, AMP)

At assessment time on a real issue, the Landfall Desk panel fetches runtime marine context beside the verdict: Open-Meteo Marine waves, Blue Intelligence approach depth, and nearby ProtectedSeas MPAs from `https://blueintelligence.online/api/landfall/assess` (`amp_near.items`). This is runtime context only: it is not stored, not a case input, and never changes the verdict. Stop coordinates are rounded to 2 decimals. A timeout, HTTP error, 404, or malformed body is `UNAVAILABLE`. Tests may still parse `/api/amp/near` shapes (`items`, `areas`, `features`, `amps`).

| Feed | URL | Notes |
| --- | --- | --- |
| Waves | `https://marine-api.open-meteo.com/v1/marine` | `wave_height`, `wave_direction`, `wave_period`. Open-Meteo data: CC BY 4.0. Free API for non-commercial use. |
| Depth | `https://blueintelligence.online/api/depth` | Approach depth via Blue Intelligence (EMODnet bathymetry cache). The connector does not call EMODnet directly. |
| AMP | `https://blueintelligence.online/api/landfall/assess` | Nearby ProtectedSeas MPAs via Blue Intelligence `amp_near.items`. Timeout 4 s. A 404 is `UNAVAILABLE`. At most 20 areas are kept. |

`manifest.yml` declares exactly these public egress hosts: `https://api.open-meteo.com`, `https://marine-api.open-meteo.com`, `https://api.blueintelligence.online`, and `https://blueintelligence.online`. Development validation only. It does not declare `www.marineregions.org` or `rest.emodnet-bathymetry.eu`.

## Shore Watch replay leg (`src/data/leg-cayenne-papeete-2027.json`)

Recorded on 2026-12-22 from the official 2027 plan. Only leg index 8, Cayenne (Guyane) to Papeete (Polynésie française), was copied. Not for navigation.

| Field | Value |
| --- | --- |
| Repository | `Berry-Mappemonde/naviguide-partner-api` |
| Commit | `75ba7d45331bdb2b21bb80714719e1aab78fe631` |

| File | sha256 | Used for |
| --- | --- | --- |
| `data/plan_2027.json` | `acd7c9ba1f608991c9cf224b0290b90a36e1460a0d414385f5ca29ca0da50086` | Endpoints, planned dates, distance (6467 NM) |
| `data/route_2027.geojson` | `175f9189e39162a87756e28d8320070b22ee3d1cb45088a68161d336e9d57a15` | The 192 route points, unchanged |
| `data/eez_v12.geojson` | `37351ce0b1f852880bc2c86b546d03e6d81949991b791cc0ef1b7435004e78dd` | Zones crossed. The geometry is not copied. |

**Dates.** The planned dates (2027-08-30 to 2027-10-13, UTC) come from a NAVIGUIDE snapshot of 3 December 2026, shifted by 365 days. They were not recomputed for 2027 weather.

**Zones.** The plan file lists no zones for this leg. The 14 zones were computed by intersecting the route line with the polygons, and checked with a second point-in-polygon method. They are listed in the order the route enters them. The polygons are simplified, so positions close to a limit are approximate. Colombia is MRGID 8426 and Panama is MRGID 8423. Crossing a zone says nothing about whether a travel notice applies.

| Order | Zone | MRGID |
| --- | --- | --- |
| 1 | French Exclusive Economic Zone (French Guiana) | 8462 |
| 2 | Surinamese Exclusive Economic Zone | 8461 |
| 3 | Guyanese Exclusive Economic Zone | 8460 |
| 4 | Venezuelan Exclusive Economic Zone | 8433 |
| 5 | Trinidadian and Tobagonian Exclusive Economic Zone | 8420 |
| 6 | Dutch Exclusive Economic Zone (Bonaire) | 26520 |
| 7 | Dutch Exclusive Economic Zone (Curaçao) | 26517 |
| 8 | Dutch Exclusive Economic Zone (Aruba) | 26519 |
| 9 | Colombian Exclusive Economic Zone | 8426 |
| 10 | Panamanian Exclusive Economic Zone | 8423 |
| 11 | Costa Rican Exclusive Economic Zone | 8424 |
| 12 | Joint regime area: Costa Rica / Ecuador (Galapagos) | 48968 |
| 13 | Ecuadorian Exclusive Economic Zone (Galapagos) | 8403 |
| 14 | French Exclusive Economic Zone (French Polynesia) | 8440 |

The panel shows only the number of zones and names Colombia and Panama.

Attribution: "Flanders Marine Institute — Marine Regions, Maritime Boundaries v12 (CC-BY 4.0)", https://www.marineregions.org/.
