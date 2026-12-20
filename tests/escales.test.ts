import { describe, expect, it } from "vitest";
import {
  evaluateExample,
  evaluateExampleEscale,
  exampleEscales,
  exampleIds,
  exampleInputs,
} from "../src/domain/cases";
import { MUTED_SENSOR_BADGE } from "../src/domain/sensor";
import { handler as rovoHandler } from "../src/rovo";

describe("example escales beyond Ajaccio and Marigot", () => {
  it("covers the departure port and overseas territories, each clearly an example", () => {
    expect(exampleEscales.map((escale) => escale.id)).toEqual([
      "la-rochelle",
      "pointe-a-pitre",
      "fort-de-france",
      "saint-pierre",
      "le-port-reunion",
      "noumea",
      "papeete",
    ]);
    for (const escale of exampleEscales) {
      expect(escale.territory.length).toBeGreaterThan(0);
      expect(Math.abs(escale.stop.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(escale.stop.lon)).toBeLessThanOrEqual(180);
      const assessment = evaluateExampleEscale(escale.id)!;
      // No official record is invented for an example: the honest verdict is
      // NEEDS_REVIEW until real record evidence is entered.
      expect(assessment.verdict).toBe("NEEDS_REVIEW");
      expect(assessment.reasons.map((reason) => reason.code)).toEqual(["NO_OFFICIAL_RECORD"]);
      expect(assessment.gapKm).toBeNull();
      expect(assessment.recordMrgid).toBeNull();
      expect(assessment.sources.at(-1)?.detail).toContain("clearly an example");
    }
    expect(exampleIds().slice(0, 2)).toEqual(["ajaccio", "marigot"]);
    expect(exampleInputs().filter((example) => example.kind === "escale")).toHaveLength(7);
    expect(exampleInputs().filter((example) => example.kind === "bundle")).toHaveLength(2);
  });

  it("shows the muted badge on Saint-Pierre and a live sensor at La Rochelle", () => {
    const saintPierre = evaluateExample("saint-pierre")!;
    expect(saintPierre.sensor.badge).toBe(MUTED_SENSOR_BADGE);
    expect(saintPierre.sensor.lastReadingAt).toBe("2026-11-28T06:00:00Z");
    const laRochelle = evaluateExample("la-rochelle")!;
    expect(laRochelle.sensor).toMatchObject({ state: "live", badge: null });
    const noumea = evaluateExample("noumea")!;
    expect(noumea.sensor).toMatchObject({ state: "unknown", badge: null });
  });

  it("answers caseId for an escale through the Rovo action, without Jira", async () => {
    const result = (await rovoHandler({ caseId: "saint-pierre" })) as {
      readOnly: boolean;
      example: boolean;
      assessment: { name: string; verdict: string; sensor: { badge: string | null } };
    };
    expect(result.readOnly).toBe(true);
    expect(result.example).toBe(true);
    expect(result.assessment.name).toBe("Saint-Pierre");
    expect(result.assessment.sensor.badge).toBe(MUTED_SENSOR_BADGE);
    const unknown = (await rovoHandler({ caseId: "nowhere" })) as { exampleIds: string[] };
    expect(unknown.exampleIds).toEqual(exampleIds());
  });

  it("prefills an escale with stop and sensor fields only, no invented record", () => {
    const saintPierre = exampleInputs().find((example) => example.id === "saint-pierre")!;
    expect(saintPierre.fields).toMatchObject({
      stop_lat: "46.78",
      stop_lon: "-56.18",
      sensor_state: "muted",
      sensor_last_reading_at: "2026-11-28T06:00:00Z",
    });
    expect(Object.keys(saintPierre.fields).some((key) => key.startsWith("record_"))).toBe(false);
    expect(saintPierre.fields.stop_zone_mrgid).toBeUndefined();
  });
});
