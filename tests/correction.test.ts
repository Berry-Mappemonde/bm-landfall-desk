import { describe, expect, it } from "vitest";
import { FRAME, MARINA, parseCorrection, problem, project, propose, unproject } from "../src/domain/correction";
import { jiraDraft } from "../correction/ticket";

const edit = {
  lat: 16.242, lon: -61.5314, vhf: 9,
  justification: " Move to the berth. ", source: " Example harbour plan ",
};
const id = "12345678-1234-4000-8000-123456789abc";
const created = "2026-12-22T01:00:00.000Z";
const proposal = propose(edit, id, created)!;

describe("marina correction sandbox", () => {
  it("round-trips keyboard coordinates through a north-up chart at metre scale", () => {
    expect(project(MARINA)).toEqual({ x: FRAME.x, y: FRAME.y });
    const { x, y } = project(edit);
    expect(x - FRAME.x).toBeCloseTo(181.5, 0);
    expect(FRAME.y - y).toBeCloseTo(89, 0);
    expect(unproject(x, y)).toEqual({ lat: edit.lat, lon: edit.lon });
  });

  it("recomputes the example shift and exports longitude first", () => {
    expect(proposal).toMatchObject({
      type: "FeatureCollection",
      metadata: {
        sample: true, status: "NEEDS_REVIEW", base_version: MARINA.version,
        proposal_id: id, created_at: created, geometry_shift_m: 202.1, bearing_deg: 63.9,
        justification: "Move to the berth.", source_note: "Example harbour plan",
        field_diff: [{ field: "vhf", before: null, after: 9 }],
      },
      features: [
        { geometry: { coordinates: [-61.5331, 16.2412] }, properties: { role: "before", vhf: null } },
        { geometry: { coordinates: [-61.5314, 16.242] }, properties: { role: "after", vhf: 9 } },
      ],
    });
  });

  it("allows VHF-only and geometry-only edits without inventing a bearing or a field change", () => {
    const radio = propose({ ...edit, ...MARINA }, id, created)!;
    expect(radio.metadata).toMatchObject({ geometry_shift_m: 0, bearing_deg: null });
    expect(parseCorrection(JSON.stringify(radio))).toEqual(radio);
    expect(propose({ ...edit, vhf: null }, id, created)?.metadata.field_diff).toEqual([]);
  });

  it.each([true, false])("links the manual Jira handoff to the export in both languages (fr=%s)", fr => {
    const draft = jiraDraft(proposal, fr);
    for (const part of [
      id, created, "NEEDS_REVIEW", MARINA.version, "202.1 m", "63.9°", "VHF 9",
      "before-after.png", "correction.geojson", edit.source.trim(), edit.justification.trim(),
      fr ? "Aucun ticket créé" : "No issue created",
    ]) expect(draft).toContain(part);
  });

  it.each([
    [{ lat: NaN }, "position"], [{ lon: Infinity }, "position"],
    [{ lat: 16.2420001 }, "position"], [{ lon: -181 }, "position"],
    [unproject(10, FRAME.y), "range"], [unproject(FRAME.x, 10), "range"],
    [unproject(80, 74), "range"], [unproject(675, 104), "range"], [unproject(80, 400), "range"],
    [{ vhf: 0 }, "vhf"], [{ vhf: 100 }, "vhf"], [{ vhf: 9.5 }, "vhf"],
    [{ ...MARINA, vhf: null }, "unchanged"],
    [{ justification: " " }, "justification"], [{ justification: "x".repeat(301) }, "justification"],
    [{ source: "x".repeat(181) }, "source"], [{ source: "line\nbreak" }, "source"],
    [{ source: "\u202ehidden" }, "source"],
    [{ source: "\u2060\u200b" }, "source"], [{ justification: "  \u200b" }, "justification"],
  ] as const)("rejects %j as %s", (patch, reason) => {
    expect(problem({ ...edit, ...patch })).toBe(reason);
    expect(propose({ ...edit, ...patch }, id, created)).toBeNull();
  });
});

describe("pasted correction GeoJSON", () => {
  const { metadata, features: [before, after] } = proposal;

  it("accepts reordered keys even inside features", () => {
    const { properties, geometry, type } = after;
    const reordered = { features: [before, { properties, geometry, type }], metadata, type: proposal.type };
    expect(parseCorrection(JSON.stringify(reordered))).toEqual(proposal);
  });

  it("fails closed on malformed, oversized and deeply nested input", () => {
    const deep = "[".repeat(3000) + "0" + "]".repeat(3000);
    for (const raw of ["{", "null", "{}", " ".repeat(8192) + JSON.stringify(proposal),
      JSON.stringify(proposal).replace('"Point"', deep)]) {
      expect(parseCorrection(raw)).toBeNull();
    }
  });

  it("rejects stale, forged and unexpected metadata", () => {
    for (const patch of [
      { base_version: "old" }, { sample: false }, { status: "APPROVED" }, { extra: true },
      { proposal_id: "invalid" }, { created_at: "2026-02-30T01:00:00.000Z" },
      { geometry_shift_m: 212 }, { bearing_deg: 0 }, { field_diff: [] },
      { chart: { ...metadata.chart, width: 1 } },
    ]) {
      expect(parseCorrection(JSON.stringify({ ...proposal, metadata: { ...metadata, ...patch } }))).toBeNull();
    }
  });

  it("rejects a modified baseline, a wrong geometry type or coordinates inconsistent with the shift", () => {
    for (const features of [
      [after, after],
      [before, { ...after, geometry: { ...after.geometry, type: "LineString" } }],
      [before, { ...after, geometry: { ...after.geometry, coordinates: [-61.532, 16.242] } }],
    ]) {
      expect(parseCorrection(JSON.stringify({ ...proposal, features }))).toBeNull();
    }
  });
});
