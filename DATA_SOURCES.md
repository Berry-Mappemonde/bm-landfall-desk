# Data sources

Retrieval day and embedded assessment clock: **2026-12-06**. Every URL in `src/data/landfall_cases.json` was read that day. The app does not call these URLs at runtime.

A **source date** is the date of the evidence artefact: the editorial "Mis à jour" / "Modifié le" line, the date on the face of an administrative order, or a documented HTTP `Last-Modified` or catalogue date. It is not the original enactment date of a statute that the page still cites. Using enactment dates would mark almost all maritime law as stale even when the official reference page was revised in 2026.

Age is UTC calendar days from that source date to 2026-12-06. 2026 is not a leap year.

Coordinates come only from the Géoplateforme geocoder response for the query written on the position. The gap is the haversine distance on the IUGG mean Earth radius 6371.0088 km, and it is the widest pair of a declared position and a reference position that both have coordinates.

The Berry-Mappemonde homepage (https://berrymappemonde.org/fr/, read 2026-12-06) says the expedition has 61 stops and that the figures were checked on 9 November 2026. It does not publish the stop list. Ajaccio and Marigot are candidate calls consistent with that expedition. They are not asserted as confirmed itinerary entries.

## Case A — Ajaccio, verdict `ready`

Declared zone `FR` (metropolitan France, including Corsica). Gap **0.317 km** between the two commercial-port gates. Oldest source date 2026-07-20 (139 days). No reason is raised.

| Id | Role | Source date | Age (days) | Zone | URL |
| --- | --- | --- | --- | --- | --- |
| `ajaccio-capitainerie` | harbour master | 2026-11-25 | 11 | FR | https://ajaccio-port.cci.corsica/acteurs-portuaires/ |
| `ajaccio-gates` | port authority | 2026-11-25 | 11 | FR | https://ajaccio-port.cci.corsica/procedure/ |
| `ajaccio-port-contact` | port authority | 2026-11-25 | 11 | FR | https://ajaccio-port.cci.corsica/contacter-la-cci/ |
| `gump-formalities` | arrival formalities | 2026-10-09 | 58 | FR | https://www.mer.gouv.fr/le-portail-guichet-unique-maritime-et-portuaire-gump |
| `limites-maritimes-metropole` | EEZ / maritime spaces | 2026-09-14 | 83 | FR | https://limitesmaritimes.gouv.fr/thematiques/espaces-maritimes-francais |
| `arrete-286-2026` | harbour master | 2026-07-20 | 139 | FR | https://premar-mediterranee.gouv.fr/uploads/mediterranee/arretes/a3004b33544c479c5308b9c47ed93121.pdf |
| `ban-address-index` | position | 2026-12-06 | 0 | none | https://data.geopf.fr/geocodage/search |

Date methods:

- The three port pages have no editorial "mis à jour" line. Their dates are the HTTP `Last-Modified` values observed on 2026-12-06: 25 Nov 2026 18:23:48 GMT (acteurs portuaires), 15:54:40 GMT (procédures), and 14:57:52 GMT (contact). `Last-Modified` is a response header. It is not an editorial revision line.
- GUMP: page line "Mis à jour le 09/10/2026". The HTTP `Last-Modified` of that response was 19 Nov 2026; the editorial line is the source date.
- Maritime limits: page line "Mis à jour le 14/09/2026".
- Arrêté n° 286/2026: date on the face of the order, Toulon, 20 July 2026. The distribution list names the commandant du port d'Ajaccio. The WGS84 table in the order is the airport restriction polygon at Campo dell'Oro. It is not used as a port position.
- BAN address index: the data.gouv.fr dataset "Base Adresse Nationale" showed "Dernière mise à jour" on 6 December 2026 (`published_date` 2026-12-06T12:32:30.571Z). The geocoding guide (modified 24 November 2026) says the address index is refreshed weekly from the BAN. The geocoder response has no per-feature timestamp. This catalogue date is applied only to `type=street` hits. A catalogue "dernière mise à jour" can be a portal synchronisation; the weekly refresh policy is the independent freshness claim.

Positions retrieved 2026-12-06 from `https://data.geopf.fr/geocodage/search`:

- `Quai l'Herminier Ajaccio` → street, score 0.9625163636363635, 41.921404 N, 8.739357 E, id `2A004_0780`. The query that added the cedex postcode 20179 scored about 0.70 and was not used.
- `Boulevard Sampiero 20000 Ajaccio` → street, score 0.969250909090909, 41.924227 N, 8.738824 E, id `2A004_1290`.

Facts used, not copied at length:

- Capitainerie contact as published: Commandant du Port d'Ajaccio Jacques JONOT, Gare Maritime Gargo, 20000 Ajaccio, `capitainerie.ajaccio@mer.gouv.fr`. Customs port office: Boulevard Sampiero, 20000 Ajaccio. The duty roster is not copied.
- Two gates of the same commercial port: gare cargo, boulevard Sampiero; gare maritime, quai l'Herminier.
- Postal address: Quai l'Herminier, CS 30253, 20179 Ajaccio Cedex 1.
- GUMP: formalities for a call in a French port are forwarded to the capitainerie and to the local administrations. The harbour master may refuse a file.
- Maritime limits page: metropolitan France, including Corsica, territorial sea under décret n° 2018-681 of 30 July 2018; EEZ under ordonnance n° 2016-1687 article 11; boundary with Italy under décret n° 89-490 (Paris, 28 November 1986). The area table dated 01/2023 on that site is not used as a fresh source.

Rights:

- Port pages on `ajaccio-port.cci.corsica`: no open licence is displayed. Facts and the published office contact are cited. Page text is not reproduced at length. Publisher is the Port d'Ajaccio site operated under the CCI de Corse domain.
- `mer.gouv.fr` and the maritime-prefecture PDF: public administrative information. No separate reuse licence is printed on the GUMP page. The coordinate table of the arrêté is not copied.
- `limitesmaritimes.gouv.fr`: Licence Ouverte 2.0 (Etalab, April 2017), stated on the page. Not for navigation. Cite the source. Publisher: Shom, for the Ministère de l'Europe et des Affaires étrangères.
- BAN: Licence Ouverte / Open Licence 2.0, stated on https://www.data.gouv.fr/datasets/base-adresse-nationale. Publisher: IGN and the Base Adresse Nationale (DINUM). Geocoding guide: https://cartes.gouv.fr/aide/fr/guides-utilisateur/utiliser-les-services-de-la-geoplateforme/geocodage/ (the former geoservices.ign.fr guide redirects here). Service limit stated there: 50 requests per second. Search endpoint: `https://data.geopf.fr/geocodage/search`.

## Case B — Marigot, verdict `blocked`

Declared zone `MF` (Collectivité de Saint-Martin). Gap **1.473 km** between Rue de la Mairie (administrative seat) and the BAN locality Galisbay. The commercial-quay coordinates are absent.

Blocked reasons:

- `douane-sxm-regime-2019` is dated 2019-03-20 (2,818 days): `source_older_than_365_days`.
- `port-marigot-clearances` assigns zone `GP` against declared `MF`: `zone_mismatch`.

Review reasons that do not themselves block, and that a blocked verdict outranks:

- `gap_between_1_and_5km` (1.473 km).
- `no_official_record` on the Fort-Louis / Galisbay quay position (`lat` and `lon` are null).
- `invalid_or_future_source_date` on `port-marigot-clearances` (no date) and on `ban-locality-galisbay` (locality hit, no edition date).
- `source_age_180_to_365_days` on the two 30 January 2026 customs documents (310 days).

| Id | Role | Source date | Age (days) | Zone | URL |
| --- | --- | --- | --- | --- | --- |
| `douane-sxm-regime-2019` | regulatory | 2019-03-20 | 2818 | MF | https://www.douane.gouv.fr/fiche/cas-particuliers-de-lile-de-saint-martin-et-de-lile-de-saint-barthelemy |
| `douane-clearance-dom-2026` | arrival formalities | 2026-01-30 | 310 | MF | https://www.douane.gouv.fr/fiche/navigation-dans-les-departements-doutre-mer |
| `sxm-clearance-list` | arrival formalities | 2026-01-30 | 310 | MF | https://www.douane.gouv.fr/sites/default/files/2026-01/30/liste-points-clearance-agrees-mise-a-jour.pdf |
| `port-marigot-clearances` | regulatory | missing | — | GP | https://www.portdemarigot.com/clearances |
| `sxm-admin-seat` | administrative seat | 2026-10-23 | 44 | MF | https://lannuaire.service-public.gouv.fr/collectivites-d-outre-mer/saint-martin/364b7ebe-56de-47df-b478-ba5dc53a63f6 |
| `limites-maritimes-antilles` | EEZ / maritime spaces | 2026-09-14 | 83 | none | https://limitesmaritimes.gouv.fr/thematiques/espaces-maritimes-francais |
| `ban-address-index-sxm` | position | 2026-12-06 | 0 | none | https://data.geopf.fr/geocodage/search?q=Rue%20de%20la%20Mairie%2097150%20Saint-Martin |
| `ban-locality-galisbay` | position | missing | — | none | https://data.geopf.fr/geocodage/search?q=Galisbay%2097150%20Saint-Martin |

Date methods and facts:

- Regime page: "Mise à jour le 20/03/2019". It states that the French part of Saint-Martin was part of Guadeloupe until 2007, that organic law 2007-223 of 21 February 2007 made it a collectivité d'outre-mer, and that it remains an EU outermost region inside the EU customs territory. Saint-Barthélemy is a different status (PTOM, outside the EU customs territory from 1 January 2012) and is not treated as the Marigot call.
- Clearance page: "Mise à jour le 30/01/2026". Pleasure-craft clearance is mandatory for Martinique, Guadeloupe, Saint-Barthélemy and Saint-Martin under the prefectural order of 5 August 2024. The online form dates from 1 September 2024.
- Clearance list: the PDF extract has no cover date. The date used is the path `/2026-01/30/` together with the companion page dated 30/01/2026. Under Saint-Martin / Marigot the list names two places and does not give coordinates: Marina Fort-Louis, capitainerie, Baie de Marigot; and Marina Marigot, gare maritime, Baie de la Potence, BP 3218, Galisbay. Phone numbers and the rest of the national list are not copied.
- Port clearance page: no editorial date and no usable `Last-Modified`. Quoted sentence, because it is the jurisdiction claim: "L'île de Saint-Martin fait partie de la division administrative Française d'Outremer de la Guadeloupe." That sentence is coded `GP`. The same page says the master must report to the harbour master before landing, and that French immigration rules apply on entering French waters 12 miles off the Saint-Martin coast. It does not name which basin is the call.
- Service-Public directory: "Modifié le 23 octobre 2026". Seat: Hôtel de la Collectivité, Rue de la Mairie, Marigot, 97801 Saint-Martin. The staff list is not copied. The collectivity contact page https://www.com-saint-martin.fr/contactez_nous repeats the address and states no date in the extract, so the dated directory entry is the source.
- Antilles section of the maritime-limits page, "Mis à jour le 14/09/2026": territorial sea under ordonnance n° 2016-1687 articles 5–6; EEZ under décrets 78-276 and 78-277 and ordonnance article 11; boundary with the Netherlands under décret n° 2017-481 of 5 April 2017 (Accord de Philipsburg, 6 April 2016). The page does not say whether a Marigot or Galisbay coordinate lies on the French side of that line, so `zoneCode` is null. Null does not mismatch `MF`. `FR` is not used as the declared zone: the contradiction on file is `MF` against the port page's Guadeloupe claim, not France against Saint-Martin.

Positions:

- `Rue de la Mairie 97150 Saint-Martin` → street, score 0.9584445454545454, 18.067034 N, 63.084008 W, id `97801_0064`. The query "Rue de la Mairie Marigot Saint-Martin" returned Le Marigot in Martinique (97225) and was discarded.
- `Galisbay 97150 Saint-Martin` → locality, score 0.95428, 18.079694 N, 63.079904 W, id `97801_hgonbq`. Named places may come from BD TOPO on a quarterly cycle, and the guide states no edition date for that layer, so `sourceDate` is null. A lower-scoring street hit for Rue de Galisbay (about 0.69) was not used.
- Queries for "Baie de la Potence Galisbay", "Fort Louis Marigot", and "Hôtel de la Collectivité Marigot" returned no result. The quay position is therefore missing.

Rights:

- `douane.gouv.fr` pages and the clearance PDF: public information of the Direction générale des douanes et droits indirects. No separate reuse licence is printed on the pages. Two Marigot rows are cited; the rest of the list is not copied.
- `portdemarigot.com`: port-authority site of the Établissement portuaire de Saint-Martin. No open licence is displayed. One sentence is quoted because it is the jurisdiction claim.
- Service-Public directory: public directory entry of the Direction de l'information légale et administrative. The street address is cited; the staff list is not copied.
- Maritime limits and BAN: same licences as in the Ajaccio section. A locality hit may come from BD TOPO; the documentation page does not attach a separate licence to that hit.

## Inspected and excluded

These were read on 2026-12-06 and are not inputs to either verdict.

| Item | Why it is excluded |
| --- | --- |
| SHOM REFMAR tide gauge AJACCIO, https://refmar.shom.fr/donnees/300, 41.92279816 N, 8.76284981 E, "Ville d'hébergement: Ajaccio Aspretto" | Different site from the commercial gates (about 1.95 km). The page states no editorial date. The HTTP `Last-Modified` equalled the fetch instant and is not a content date. Mixing it with Quai l'Herminier would be `needs_review` on the gap alone; a test locks that. |
| Commune centroid of Ajaccio, geo.api.gouv.fr, INSEE 2A004, about 41.9228 N, 8.7058 E | Commune centre, not the harbour. |
| Collectivity centroid of Saint-Martin, INSEE 97801, about 18.0855 N, 63.062 W | Centroid of the whole collectivity, not Marigot harbour. |
| Customs directory for the Ajaccio port office, https://lannuaire.service-public.gouv.fr/corse/corse-du-sud/f82edcba-1e3e-437b-81bd-ce7dd5a192b7, Boulevard Sampiero, modified 18 March 2024 | Older than 365 days. Including it would block the Ajaccio case. The November 2026 port page states the same street. |
| DMLC/CGAM Ajaccio address on the mer.gouv.fr plaisance contacts page (updated 29/09/2026), Terre-plein de la gare | Geocode of that address scored about 0.51 on the wrong street. Not a position. CGAM is not the capitainerie. |
| "Gare Maritime Gargo Ajaccio" as a geocode | Score about 0.38 on the wrong street. The published string is kept as the office contact, not as a coordinate. |
| Hôtel de la Collectivité page https://www.com-saint-martin.fr/lieux/hotel-de-la-collectivite, "Mis à jour le 29 mai 2024" | Older than 365 days. The 23 October 2026 directory entry is used instead. |
| https://www.portdemarigot.com/commerce | Describes quay length and draft. The extracted page has no date and no coordinates. |
| data.gouv.fr "Classes des zones maritimes", updated 6 December 2026 | CEREMA ship-class zones under directive 2009/45/CE. It is not the EEZ. |
| Upply seaports dataset on data.gouv.fr, updated 6 November 2025, CC-BY | Not an official port authority, and older than 365 days. |
| A Préfecture maritime PDF of 19 September 2025 about the Ajaccio port zone | About 443 days old on the retrieval day. Not used in the ready case. |
| Légifrance article of the 18 July 2023 ports list | The page was blocked to the retrieval client. A search snippet is not treated as a verified source and is not cited. |
| Schengen pleasure-craft page on douane.gouv.fr | No update date in the extract. Not used. |

## What is not verified

- No point-in-polygon was computed against the SHOM DELMAR territorial-sea polyline, or against décret n° 2017-481. The zone result is concordance of the jurisdiction codes written on the cited pages.
- No official coordinate, on the pages read, for the Fort-Louis basin or the Galisbay commercial quay.
- The Géoplateforme response has no per-feature timestamp. The 6 December 2026 BAN catalogue date is used only for street hits, with the caveat above.
- The port of Marigot clearance page is undated.
- The expedition stop list is unpublished, so neither call is a confirmed published stop.
