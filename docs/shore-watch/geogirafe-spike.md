# GeoGirafe 1.3.0 spike (slice 0)

Tested on 22 December 2026, on a local machine, with fictional data labelled illustrative. Nothing here is deployed or connected to the Forge app.

**Question.** Can a user move a point and redraw a route line in GeoGirafe 1.3.0, save it to a local stub server, reload, and see the same geometry?

## Verdict: GO WITH LIMITS

Yes. Both edits worked in the unmodified official build, with a small stub instead of a GeoMapFish backend. The limits below need answers before GeoGirafe is adopted. Adoption is the product owner's decision.

## Evidence

Tested in Chrome with real mouse actions on the map.

| Step | Result |
| --- | --- |
| Drag the point, Save | "Feature saved". `PUT` returned 204. Stored position: `[-31.508154565568706, 1.9683993998573848]`. |
| Move the line's middle corner, add a corner, Save | "Feature saved". The line went from 3 to 4 positions. |
| Reload the page | The point and the line appear in their new positions. |
| Restart the server, reload, select the line, Save without moving it | Every stored coordinate is identical to the one before. The viewer loaded and returned the same geometry. |
| Save the point after another client has saved it | GeoGirafe shows "Failed to update feature: Error: 409 - Conflict". The first save is kept. |

`tests/geogirafe-contract.test.ts` runs the real stub offline, without GeoGirafe. It covers the services GeoGirafe reads, both edits, invalid geometry, outdated versions and local-only access. It does not run the viewer.

## Licence and version

| Item | Value |
| --- | --- |
| Licence | Apache-2.0, read from the `LICENSE` file at the release commit (SHA-256 `cf2bb8373ef1f02170d04243a43b527183d825cd1ca0f1c9a1a88e95bf5b36ee`) |
| Source | https://gitlab.com/geogirafe/gg-viewer, tag `v1.3.0`, commit `c7a70cbc9bda2bfd9f41ac007a6d64261808a67e` |
| Build used | https://hub.docker.com/r/geogirafe/viewer, tag `1.3.0`, build 3227579983 |
| Image SHA-256 | `028c2997c9b72136aab974f425d7bed743b81626f71d4f00a3d4794203da5c89` |
| `index.html` SHA-256 | `6c2d609ececeb3826017270bc9f5eb21765cbf308c62390b4e9c6b8266a43e04` |

No GeoGirafe file is committed and `package.json` is unchanged. The licences of the libraries bundled in the build were not reviewed.

## Try it

You need Docker running, Node 22 or later, and port 8123 free. Run from the repository root.

1. `./spike/geogirafe/fetch-viewer.sh` copies the static build into `spike/geogirafe/vendor/`, which is gitignored. The container never starts.
2. `node spike/geogirafe/stub-server.mjs`, then open http://127.0.0.1:8123/. Use that exact address, not `localhost`.
3. In the layer list on the left, hover over **stopovers** and click the pencil.
4. Click the orange point. Drag it, then click **Save**. "Feature saved" appears.
5. Hover over **route_legs** and click its pencil. Click the line. Drag a corner, or drag an edge to add a corner. Click **Save**.
6. Reload the page. Both shapes keep their new positions.
7. To see a conflict, open a second tab. Select the point in both tabs, save in one, then save in the other. The second save shows the 409 error.

Stop the server with Ctrl+C. To start again from the fixture, stop it and delete `spike/geogirafe/sandbox/proposals.geojson`.

## What GeoGirafe needs

- **Backend.** No GeoMapFish. It needs a `themes.json`, a WMS image service and OGC API Features. Only WMS layers can be edited, and the layer's `layers` value must match a collection id.
- **Schema.** The server must declare OGC API Features Part 1 (core, GeoJSON), Part 4 (create/replace/delete) and Part 5 (schemas). Without schemas the viewer refuses to edit a layer. Without Part 4 the user can edit, but Save fails. The schema must name the geometry type, for example `geometry-point`.
- **Rights.** They come from the `Allow` header of an `OPTIONS` request. A missing header means everything is allowed, so a server must always send it.
- **Configuration.** `config.json` needs a `crs` key, even empty. The viewer does not start without it.

## Limits

- **Save writes at once.** There is no "propose" step. A real server must only accept edits into a separate proposal collection.
- **No standard version check.** GeoGirafe sends no `If-Match` header. The stub puts `base_version` in the schema as a read-only field, which the viewer sends back. A real server would need the same.
- **Short error messages.** The user sees the HTTP status, not the server's explanation.
- **Coordinates.** The map and the stub both use longitude/latitude (EPSG:4326). According to the source, if a server lacks the map's projection, the viewer converts positions when it saves but not when it reads. It could then store wrong positions. The viewer offers to switch projection when the server stores another one, but the user can decline. A Web Mercator map therefore needs a server that supports that projection.
- **HTTPS for login.** Over HTTP the viewer reports that authentication will not work.
- **Desktop only.** Mobile editing was not tested.

## Not tested

- Login of any kind. The provider is the product owner's decision.
- Drawing a new line from scratch, creating or deleting features. The stub only allows changing existing ones.
- A real base map, Web Mercator, or a line crossing the 180° meridian.
- pygeoapi or any other real server, large datasets, and several people editing at once beyond the conflict above.
- Browsers other than Chrome, mobile, keyboard-only editing and the French interface.

## MEAE RSS feed

Separate check, 22 December 2026. **No working feed found.** Five ordinary `GET` requests, following redirects:

| Time (UTC) | URL | Final status | Content type | Result |
| --- | --- | --- | --- | --- |
| 17:52 | https://www.diplomatie.gouv.fr/spip.php?page=backend_fcv | 200 | `text/html; charset=utf-8` | Two redirects to the home page. Not a feed. |
| 17:52 | https://www.diplomatie.gouv.fr/fr/mentions-legales-infos-pratiques/flux-rss/ | 404 | `text/html; charset=utf-8` | "Page non trouvée" |
| 17:52 | https://www.diplomatie.gouv.fr/fr/information-par-pays | 200 | `text/html; charset=utf-8` | Web page. No feed link in its HTML. |
| 17:52 | https://www.diplomatie.gouv.fr/spip.php?page=backend | 200 | `text/html; charset=utf-8` | Two redirects to the home page. Not a feed. |
| 17:52 | https://www.diplomatie.gouv.fr/fr/information-par-pays/colombie/dernieres-minutes-et-alertes | 200 | `text/html; charset=utf-8` | Web page. No feed link in its HTML. |

A 200 status alone proves nothing here: the old feed address returns the home page. This does not prove that no feed exists elsewhere on the site. The per-section addresses (`id_rubrique=…`) were not tried. The country pages do load, and the existing offline importer already reads that format. The choice of source is the product owner's.
