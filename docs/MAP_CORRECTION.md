# Map correction sandbox

This branch implements a manual review handoff for one **fictional** marina at Pointe-à-Pitre. The point and VHF example come from the supplied GeoGirafe storyboard. The harbour drawing is synthetic. Do not use the example for navigation. The editor runs in a local browser and uses no map tiles or network services.

## Try the example

With Node 22.12+ and the repository dependencies installed (`npm ci`), run the following commands from the repository root.

```sh
npm run build:correction
npm run typecheck
npm test
```

1. Open **dist/map-correction.html** in a current desktop browser. The HTML file is self-contained. Switch between FR and EN in the header.
2. Drag the blue pin, click the chart or focus it and use the arrow keys. Shift plus an arrow moves approximately ten metres. The coordinate fields accept a decimal point or comma and up to six decimal places. The orange square marks the original point.
3. Select **Reset example** to recover the sample. Check the reason and source before continuing. Use fictional notes only. Both are required and appear in the files. The optional VHF field accepts integers 1–99 as a demonstration of a field edit. It does not validate local channel assignments.
4. Select **Review proposal**. The sample moves from latitude 16.2412°, longitude −61.5331° to 16.2420°, −61.5314° and adds channel 9. The existing spherical distance calculation gives **202.1 m** and the initial bearing is **63.9°**. The original illustration rounded the move differently.
5. Download all three files. Confirm the proposal ID agrees across them. Return to the editor and use **Review GeoJSON** to reopen the saved file. The reviewer sees a fresh drawing from the two points. Returning to the editor preserves the local draft. A reload discards unsaved changes.

| Download | Contents |
| --- | --- |
| `before-after.png` | Two views of the same 720 × 450 m local frame, north up, with a scale, attribution, version and timestamp. |
| `correction.geojson` | A GeoJSON FeatureCollection with ordered before/after points in [longitude, latitude] order. Metadata includes the VHF diff, shift, bearing, source, reason, version and a local UUID. |
| `jira-draft.txt` | Plain-text summary, proposed review status, changes, provenance and manual attachment instructions in the selected language. |

## Review boundaries

The branch's **Preview correction / Aperçu de la correction** control at the end of the Jira issue panel accepts the complete GeoJSON text. The local file reader and the panel share `src/domain/correction.ts`. The parser rebuilds the allowed proposal from the fixed baseline, checks the sample version and compares the entire structure and computed diff. It cannot establish authorship, authenticate a PNG or check an external layer. The panel keeps the pasted draft in memory and clears it on close or issue change. This UI is tested with a simulated Forge bridge.

`NEEDS_REVIEW` is a proposed status in a draft. No Jira issue or attachment is created. No approval, rejection, production update or audit event occurs. The existing landfall verdict, Gold review and Rovo actions remain independent. The sandbox has no GeoGirafe runtime, WMS/OGC service, contributor authentication or live data connection.

## Checks to repeat

- Choose **Use this position** and clear VHF. The unchanged proposal must be refused. Add VHF 9 and check that the bearing is absent for the zero-metre edit.
- Clear the source or enter out-of-frame coordinates. The editor must withhold the downloads.
- Change `base_version`, `geometry_shift_m` or `status` in a copy of the GeoJSON. The reader must reject the altered file.
- Switch language in the review view. The UI and ticket template change while the proposal ID, original notes and geometry stay the same.
- A missing canvas or failed PNG capture must leave the editor open and no download links active.
