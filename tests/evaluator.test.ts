import { describe, expect, it } from "vitest";
import { EMBEDDED_ASSESSMENT_CLOCK, landfallCases } from "../src/domain/cases";
import {
  assessmentDate,
  distanceKm,
  evaluateLandfall,
  formatIsoDay,
} from "../src/domain/evaluator";
import type { EvidenceSource, GeoPosition, LandfallCase, ReasonCode } from "../src/domain/types";

const CLOCK = "2026-12-06";
const NOW = assessmentDate(CLOCK);

function daysBefore(isoDay: string, days: number): string {
  const date = assessmentDate(isoDay);
  date.setUTCDate(date.getUTCDate() - days);
  return formatIsoDay(date);
}

function source(overrides: Partial<EvidenceSource> = {}): EvidenceSource {
  return {
    id: "src",
    role: "harbour_master",
    title: "Official notice",
    url: "https://example.test/notice",
    publisher: "Test authority",
    retrievedOn: CLOCK,
    sourceDate: daysBefore(CLOCK, 10),
    dateMethod: "fixture",
    official: true,
    zoneCode: "FR",
    licence: "fixture",
    statement: "fixture",
    ...overrides,
  };
}

function position(
  role: GeoPosition["role"],
  lat: number | null,
  lon: number | null,
  id: string = role,
): GeoPosition {
  return {
    id,
    role,
    label: id,
    lat,
    lon,
    sourceId: "src",
    geocoderQuery: null,
    geocoderScore: null,
    geocoderType: null,
  };
}

function landfall(overrides: Partial<LandfallCase> = {}): LandfallCase {
  return {
    id: "fixture",
    name: "Fixture",
    territory: "Fixture",
    summary: "Fixture",
    declaredZone: "FR",
    officialRecordPresent: true,
    recordValidated: true,
    positions: [position("declared", 0, 0, "declared"), position("reference", 0, 0, "reference")],
    sources: [source()],
    unverified: [],
    ...overrides,
  };
}

function codes(result: ReturnType<typeof evaluateLandfall>): ReasonCode[] {
  return result.reasons.map((reason) => reason.code);
}

function latitudeForGap(targetKm: number, side: "below" | "atLeast"): number {
  const origin = { lat: 0, lon: 0 };
  let low = 0;
  let high = 1;
  while (distanceKm(origin, { lat: high, lon: 0 }) < targetKm) {
    high *= 2;
  }
  for (let step = 0; step < 80; step += 1) {
    const mid = (low + high) / 2;
    if (distanceKm(origin, { lat: mid, lon: 0 }) < targetKm) {
      low = mid;
    } else {
      high = mid;
    }
  }
  if (side === "below") {
    return low;
  }
  const atLeastKm = distanceKm(origin, { lat: high, lon: 0 });
  return atLeastKm > targetKm ? high : high + 1e-8;
}

function withGap(targetKm: number, side: "below" | "atLeast"): LandfallCase {
  return landfall({
    positions: [
      position("declared", 0, 0, "declared"),
      position("reference", latitudeForGap(targetKm, side), 0, "reference"),
    ],
  });
}

describe("date rules", () => {
  it("treats a source 179 days old as fresh", () => {
    const result = evaluateLandfall(
      landfall({ sources: [source({ sourceDate: daysBefore(CLOCK, 179) })] }),
      NOW,
    );
    expect(result.verdict).toBe("ready");
    expect(codes(result)).not.toContain("source_age_180_to_365_days");
  });

  it("holds a source exactly 180 days old for review", () => {
    const result = evaluateLandfall(
      landfall({ sources: [source({ sourceDate: daysBefore(CLOCK, 180) })] }),
      NOW,
    );
    expect(result.verdict).toBe("needs_review");
    expect(codes(result)).toContain("source_age_180_to_365_days");
  });

  it("holds a source exactly 365 days old for review", () => {
    const result = evaluateLandfall(
      landfall({ sources: [source({ sourceDate: daysBefore(CLOCK, 365) })] }),
      NOW,
    );
    expect(result.verdict).toBe("needs_review");
    expect(codes(result)).toContain("source_age_180_to_365_days");
    expect(codes(result)).not.toContain("source_older_than_365_days");
  });

  it("blocks a source 366 days old", () => {
    const result = evaluateLandfall(
      landfall({ sources: [source({ sourceDate: daysBefore(CLOCK, 366) })] }),
      NOW,
    );
    expect(result.verdict).toBe("blocked");
    expect(codes(result)).toContain("source_older_than_365_days");
  });

  it("holds a future source date for review", () => {
    const result = evaluateLandfall(
      landfall({ sources: [source({ sourceDate: "2026-12-07" })] }),
      NOW,
    );
    expect(result.verdict).toBe("needs_review");
    expect(codes(result)).toContain("invalid_or_future_source_date");
  });

  it("holds a missing or impossible source date for review", () => {
    for (const sourceDate of [null, "20/03/2019", "2026-02-31"]) {
      const result = evaluateLandfall(landfall({ sources: [source({ sourceDate })] }), NOW);
      expect(result.verdict).toBe("needs_review");
      expect(codes(result)).toContain("invalid_or_future_source_date");
    }
  });

  it("uses the injected clock rather than the wall clock", () => {
    const freshOnRetrievalDay = landfall({
      sources: [source({ sourceDate: "2026-11-25" })],
    });
    expect(evaluateLandfall(freshOnRetrievalDay, NOW).verdict).toBe("ready");
    expect(evaluateLandfall(freshOnRetrievalDay, assessmentDate("2027-12-06")).verdict).toBe(
      "blocked",
    );
  });
});

describe("contradictions", () => {
  it("blocks a jurisdiction code that disagrees with the call", () => {
    const result = evaluateLandfall(
      landfall({ sources: [source({ zoneCode: "GP" })] }),
      NOW,
    );
    expect(result.verdict).toBe("blocked");
    expect(codes(result)).toContain("zone_mismatch");
  });

  it("classifies the 1 km and 5 km gap boundaries", () => {
    const justUnder1 = evaluateLandfall(withGap(1, "below"), NOW);
    expect(justUnder1.gapKm).toBeLessThan(1);
    expect(justUnder1.gapKm as number).toBeGreaterThan(0.999);
    expect(justUnder1.verdict).toBe("ready");

    const atLeast1 = evaluateLandfall(withGap(1, "atLeast"), NOW);
    expect(atLeast1.gapKm).toBeGreaterThanOrEqual(1);
    expect(atLeast1.gapKm as number).toBeLessThan(1.001);
    expect(atLeast1.verdict).toBe("needs_review");
    expect(codes(atLeast1)).toContain("gap_between_1_and_5km");

    const atMost5 = evaluateLandfall(withGap(5, "below"), NOW);
    expect(atMost5.gapKm).toBeLessThanOrEqual(5);
    expect(atMost5.gapKm as number).toBeGreaterThan(4.999);
    expect(atMost5.verdict).toBe("needs_review");
    expect(codes(atMost5)).toContain("gap_between_1_and_5km");

    const over5 = evaluateLandfall(withGap(5, "atLeast"), NOW);
    expect(over5.gapKm).toBeGreaterThan(5);
    expect(over5.verdict).toBe("blocked");
    expect(codes(over5)).toContain("gap_over_5km");
  });

  it("lets a blocked rule outrank a review rule", () => {
    const result = evaluateLandfall(
      landfall({
        sources: [source({ sourceDate: daysBefore(CLOCK, 400), zoneCode: "FR" })],
        positions: [
          position("declared", 0, 0, "declared"),
          position("reference", latitudeForGap(2, "atLeast"), 0, "reference"),
        ],
      }),
      NOW,
    );
    expect(result.verdict).toBe("blocked");
    expect(codes(result)).toEqual(
      expect.arrayContaining(["source_older_than_365_days", "gap_between_1_and_5km"]),
    );
    expect(result.recommendedAction).toContain("Do not validate");
  });

  it("holds a call with no official record", () => {
    const result = evaluateLandfall(landfall({ officialRecordPresent: false }), NOW);
    expect(result.verdict).toBe("needs_review");
    expect(codes(result)).toContain("no_official_record");
  });

  it("holds a record that is not validated", () => {
    const result = evaluateLandfall(landfall({ recordValidated: false }), NOW);
    expect(result.verdict).toBe("needs_review");
    expect(codes(result)).toContain("record_not_validated");
  });

  it("holds a position that has no official coordinates", () => {
    const result = evaluateLandfall(
      landfall({
        positions: [position("declared", 0, 0, "declared"), position("reference", null, null, "quay")],
      }),
      NOW,
    );
    expect(result.verdict).toBe("needs_review");
    expect(result.gapKm).toBeNull();
    expect(codes(result)).toContain("no_official_record");
  });
});

describe("embedded Berry-Mappemonde cases", () => {
  it("uses the retrieval day as the embedded clock", () => {
    expect(EMBEDDED_ASSESSMENT_CLOCK).toBe("2026-12-06");
  });

  it("marks Ajaccio ready on the retrieval day", () => {
    const ajaccio = landfallCases.find((item) => item.id === "ajaccio");
    expect(ajaccio).toBeDefined();
    const result = evaluateLandfall(ajaccio as LandfallCase, NOW);
    expect(result.verdict).toBe("ready");
    expect(result.reasons).toEqual([]);
    expect(result.gapKm).not.toBeNull();
    expect(result.gapKm as number).toBeLessThan(1);
    expect(result.gapKm as number).toBeGreaterThan(0);
    expect(result.recommendedAction).toContain("human validation");
  });

  it("blocks Marigot on the retrieval day", () => {
    const marigot = landfallCases.find((item) => item.id === "marigot");
    expect(marigot).toBeDefined();
    const result = evaluateLandfall(marigot as LandfallCase, NOW);
    expect(result.verdict).toBe("blocked");
    expect(codes(result)).toContain("source_older_than_365_days");
    expect(codes(result)).toContain("zone_mismatch");
    expect(codes(result)).toContain("gap_between_1_and_5km");
    expect(codes(result)).toContain("no_official_record");
    expect(codes(result)).toContain("invalid_or_future_source_date");
    expect(codes(result)).toContain("source_age_180_to_365_days");
    expect(result.gapKm).not.toBeNull();
    expect(result.gapKm as number).toBeGreaterThan(1);
    expect(result.gapKm as number).toBeLessThanOrEqual(5);
    expect(result.recommendedAction).toContain("Do not validate");
    const stale = result.reasons.find((reason) => reason.code === "source_older_than_365_days");
    expect(stale?.sourceId).toBe("douane-sxm-regime-2019");
    const mismatch = result.reasons.find((reason) => reason.code === "zone_mismatch");
    expect(mismatch?.sourceId).toBe("port-marigot-clearances");
  });

  it("does not treat the Aspretto tide gauge as the commercial quay", () => {
    const aspretto = { lat: 41.92279816, lon: 8.76284981 };
    const gareMaritime = { lat: 41.921404, lon: 8.739357 };
    const separation = distanceKm(aspretto, gareMaritime);
    expect(separation).toBeGreaterThan(1);
    expect(separation).toBeLessThanOrEqual(5);
    const mixed = landfall({
      id: "ajaccio-aspretto-mix",
      positions: [
        position("declared", gareMaritime.lat, gareMaritime.lon, "gare-maritime"),
        position("reference", aspretto.lat, aspretto.lon, "aspretto"),
      ],
    });
    const result = evaluateLandfall(mixed, NOW);
    expect(result.verdict).toBe("needs_review");
    expect(codes(result)).toEqual(["gap_between_1_and_5km"]);
  });

  it("blocks Ajaccio once its sources age past 365 days", () => {
    const ajaccio = landfallCases.find((item) => item.id === "ajaccio") as LandfallCase;
    const later = evaluateLandfall(ajaccio, assessmentDate("2027-12-06"));
    expect(later.verdict).toBe("blocked");
    expect(codes(later)).toContain("source_older_than_365_days");
  });
});
