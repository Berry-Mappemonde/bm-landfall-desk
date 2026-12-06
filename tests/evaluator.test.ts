import { describe, expect, it } from "vitest";
import rawCases from "../src/data/landfall_cases.json";
import rawVectors from "../src/data/evaluator_test_vectors.json";
import { EMBEDDED_ASSESSMENT_CLOCK, landfallCases } from "../src/domain/cases";
import {
  DEFAULT_THRESHOLDS,
  EARTH_RADIUS_KM,
  assessmentDate,
  evaluateHarbor,
  evaluateLandfall,
  formatGapKm,
} from "../src/domain/evaluator";
import type { EvaluatorInput, LandfallCase, ReasonCode, Verdict } from "../src/domain/types";

const vectors = rawVectors as {
  vectors: Array<{
    id: string;
    input: EvaluatorInput;
    expected: {
      verdict: Verdict;
      reasons: ReasonCode[];
      gap_km_display: string | null;
      age_days: number | null;
      zone_match: boolean | null;
    };
  }>;
};

const NOW = assessmentDate("2026-12-06");

function byId(id: string): LandfallCase {
  const found = landfallCases.find((item) => item.id === id);
  if (!found) {
    throw new Error(`missing case ${id}`);
  }
  return found;
}

describe("PICO vectors", () => {
  it.each(vectors.vectors.map((vector) => [vector.id, vector] as const))("%s", (_id, vector) => {
    const result = evaluateHarbor(vector.input);
    expect(result.verdict).toBe(vector.expected.verdict);
    expect(result.reasons).toEqual(vector.expected.reasons);
    expect(result.gap_km_display).toBe(vector.expected.gap_km_display);
    expect(result.age_days).toBe(vector.expected.age_days);
    expect(result.zone_match).toBe(vector.expected.zone_match);
  });
});

describe("embedded canonical cases", () => {
  it("uses the bundle reference date, radius, and thresholds", () => {
    expect(EMBEDDED_ASSESSMENT_CLOCK).toBe("2026-12-06");
    expect(rawCases.assessmentClock).toBe("2026-12-06");
    expect(EARTH_RADIUS_KM).toBe(6371.0);
    expect(rawCases.earthRadiusKm).toBe(6371.0);
    expect(rawCases.thresholds).toEqual(DEFAULT_THRESHOLDS);
    expect(rawCases.provenance.commit).toBe("baf880025ddf81bd8c8c83c91b6f80c56c29169d");
    expect(rawCases.provenance.path).toBe("shared/harbor_spatial_bundle.json");
    expect(rawCases.provenance.sha256).toBe(
      "9caba6191ede37adebf79b32d6de16cf7ed8b54f6094b807b0101ee12db38321",
    );
    expect(rawCases.provenance.vectorsPath).toBe("shared/evaluator_test_vectors.json");
  });

  it("marks Ajaccio READY at 0.8 km and 102 days", () => {
    const ajaccio = byId("ajaccio");
    expect(ajaccio.route_stop).toMatchObject({ lat: 41.9192, lon: 8.7386, source: "NAVIGUIDE route_2027" });
    expect(ajaccio.primary_record.id).toBe("6f5fe17a-0790-433a-bf93-ccf1caa83212");
    expect(ajaccio.primary_record).toMatchObject({
      lat: 41.9263991,
      lon: 8.7376029,
      extracted_at: "2026-08-26T11:14:21Z",
      validated: true,
      mrgid: 5677,
    });
    expect(ajaccio.stop_zone.mrgid).toBe(5677);
    expect(ajaccio.build_check.gap_km_unrounded).toBe(0.804743);

    const result = evaluateLandfall(ajaccio, NOW);
    expect(result.verdict).toBe("READY");
    expect(result.reasons).toEqual([]);
    expect(result.gapKmDisplay).toBe("0.8");
    expect(result.ageDays).toBe(102);
    expect(result.zoneMatch).toBe(true);
    expect(Math.round((result.gapKm as number) * 1e6) / 1e6).toBe(0.804743);
    expect(formatGapKm(result.gapKm as number)).toBe("0.8");
    expect(result.recommendedAction).toContain("human validation");
  });

  it("does not let the hidden unvalidated Ajaccio record change the verdict", () => {
    const ajaccio = byId("ajaccio");
    expect(ajaccio.hidden_records).toHaveLength(1);
    expect(ajaccio.hidden_records[0]?.validated).toBe(false);
    expect(ajaccio.hidden_records[0]?.mrgid).not.toBe(ajaccio.stop_zone.mrgid);
    const result = evaluateLandfall(ajaccio, NOW);
    expect(result.verdict).toBe("READY");
    expect(result.reasons).toEqual([]);
  });

  it("marks Marigot BLOCKED at 12.9 km and 102 days, including the EEZ conflict", () => {
    const marigot = byId("marigot");
    expect(marigot.route_stop).toMatchObject({
      lat: 18.0829,
      lon: -63.0922,
      name: "Marigot (Saint-Martin)",
      source: "NAVIGUIDE route_2027",
    });
    expect(marigot.primary_record).toMatchObject({
      id: "290f4bbc-dfc2-4b0c-b7e3-7eb40b524467",
      name: "Road Bay",
      lat: 18.1993278,
      lon: -63.0948151,
      extracted_at: "2026-08-26T10:43:01Z",
      validated: true,
      mrgid: 8412,
    });
    expect(marigot.stop_zone.mrgid).toBe(8495);
    expect(marigot.build_check.gap_km_unrounded).toBe(12.949129);

    const result = evaluateLandfall(marigot, NOW);
    expect(result.verdict).toBe("BLOCKED");
    expect(result.reasons.map((reason) => reason.code)).toEqual(["ZONE_MISMATCH", "GAP_OVER_LIMIT"]);
    expect(result.gapKmDisplay).toBe("12.9");
    expect(result.ageDays).toBe(102);
    expect(result.zoneMatch).toBe(false);
    expect(Math.round((result.gapKm as number) * 1e6) / 1e6).toBe(12.949129);
    expect(formatGapKm(result.gapKm as number)).toBe("12.9");
    expect(result.recommendedAction).toContain("Do not validate");
    expect(result.reasons[0]?.detail).toContain("8495");
    expect(result.reasons[0]?.detail).toContain("8412");
  });

  it("blocks Ajaccio once the same record is older than 365 days", () => {
    const later = evaluateLandfall(byId("ajaccio"), assessmentDate("2027-12-06"));
    expect(later.verdict).toBe("BLOCKED");
    expect(later.reasons.map((reason) => reason.code)).toEqual(["SOURCE_EXPIRED"]);
    expect(later.gapKmDisplay).toBe("0.8");
  });
});
