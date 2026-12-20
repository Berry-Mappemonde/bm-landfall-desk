import { describe, expect, it } from "vitest";
import { exampleInputs, landfallCases } from "../src/domain/cases";
import {
  adfToText,
  evidenceFromCase,
  evidenceToFields,
  fieldsFromDescription,
  fieldsFromIssueFields,
  fieldsFromProperty,
  fieldsFromRecord,
  fieldsToDescriptionLines,
  mergeFieldSources,
  normalizeLabel,
  parseEvidence,
  type EvidenceFields,
} from "../src/domain/evidence";
import { assessEvidence, assessmentDate, evaluateHarbor, evaluateLandfall, DEFAULT_THRESHOLDS } from "../src/domain/evaluator";
import type { LandfallEvidence } from "../src/domain/types";

const NOW = assessmentDate("2026-12-06");

const BASE: EvidenceFields = {
  stop_lat: "41.9192",
  stop_lon: "8.7386",
  stop_zone_mrgid: "5677",
  record_lat: "41.9263991",
  record_lon: "8.7376029",
  record_zone_mrgid: "5677",
  record_extracted_at: "2026-08-26T11:14:21Z",
  record_validated: "yes",
};

function assess(fields: EvidenceFields, now = NOW) {
  const parsed = parseEvidence(fields, { stopName: "Test stop" });
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.problems));
  }
  return assessEvidence(parsed.evidence, now, { id: "TEST-1" });
}

describe("label normalisation", () => {
  it("accepts labels, canonical keys, accents, case and a Landfall prefix", () => {
    expect(normalizeLabel("Landfall — Stop Latitude")).toBe("stop_latitude");
    expect(normalizeLabel("  Stop zone MRGID ")).toBe("stop_zone_mrgid");
    expect(normalizeLabel("Enregistrement")).toBe("enregistrement");
  });
});

describe("description lines", () => {
  it("reads Label: value lines, bullets and = separators, and ignores everything else", () => {
    const fields = fieldsFromDescription(
      [
        "Port call request for the crew.",
        "Stop latitude: 41.9192",
        "- Stop longitude = 8.7386",
        "**Record validated**: Yes",
        "Record extracted at: 2026-08-26T11:14:21Z",
        "Unrelated: line",
      ].join("\n"),
    );
    expect(fields).toEqual({
      stop_lat: "41.9192",
      stop_lon: "8.7386",
      record_validated: "Yes",
      record_extracted_at: "2026-08-26T11:14:21Z",
    });
  });

  it("reads Atlassian Document Format paragraphs, lists and a two-column table", () => {
    const adf = {
      type: "doc",
      version: 1,
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Stop latitude: 18.0829" }] },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "Stop longitude: -63.0922" }] }],
            },
          ],
        },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "Record URL" }] }] },
                {
                  type: "tableCell",
                  content: [{ type: "paragraph", content: [{ type: "text", text: "https://example.org/entry" }] }],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(adfToText(adf)).toContain("Stop latitude: 18.0829");
    expect(fieldsFromDescription(adf)).toEqual({
      stop_lat: "18.0829",
      stop_lon: "-63.0922",
      record_url: "https://example.org/entry",
    });
  });

  it("handles a null or empty description", () => {
    expect(fieldsFromDescription(null)).toEqual({});
    expect(fieldsFromDescription("")).toEqual({});
  });
});

describe("issue fields, property and precedence", () => {
  it("reads custom fields by display name, including option and number values", () => {
    const fields = fieldsFromIssueFields(
      {
        summary: "Stop latitude: 99",
        customfield_10001: 41.9192,
        customfield_10002: { value: "Yes" },
        customfield_10003: "ignored",
        description: null,
      },
      {
        summary: "Summary",
        customfield_10001: "Landfall stop latitude",
        customfield_10002: "Record validated",
        customfield_10003: "Some other field",
      },
    );
    expect(fields).toEqual({ stop_lat: "41.9192", record_validated: "Yes" });
  });

  it("reads the stored property, as { schema, fields } or flat", () => {
    expect(fieldsFromProperty({ schema: "x", fields: { stop_lat: "1", stop_lon: 2 } })).toEqual({
      stop_lat: "1",
      stop_lon: "2",
    });
    expect(fieldsFromProperty({ stop_lat: "3" })).toEqual({ stop_lat: "3" });
    expect(fieldsFromProperty(undefined)).toEqual({});
    expect(fieldsFromProperty("text")).toEqual({});
  });

  it("keeps the property over the field over the description, and records the origin", () => {
    const merged = mergeFieldSources([
      { origin: "property", fields: { stop_lat: "1" } },
      { origin: "field", fields: { stop_lat: "2", stop_lon: "3" } },
      { origin: "description", fields: { stop_lat: "4", stop_lon: "5", record_url: "u" } },
    ]);
    expect(merged.fields).toEqual({ stop_lat: "1", stop_lon: "3", record_url: "u" });
    expect(merged.origin).toEqual({ stop_lat: "property", stop_lon: "field", record_url: "description" });
  });

  it("maps form values keyed by label or canonical key", () => {
    expect(fieldsFromRecord({ "Stop latitude": " 4.5 ", stop_lon: 6, junk: "x", record_url: "" })).toEqual({
      stop_lat: "4.5",
      stop_lon: "6",
    });
  });
});

describe("parseEvidence", () => {
  it("parses a full set of fields", () => {
    const parsed = parseEvidence(BASE, { stopName: "Ajaccio request" });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.evidence.stop).toMatchObject({ name: "Ajaccio request", lat: 41.9192, lon: 8.7386, zoneMrgid: 5677 });
      expect(parsed.evidence.record).toMatchObject({ mrgid: 5677, validated: true, extractedAt: "2026-08-26T11:14:21Z" });
    }
  });

  it("keeps a citation title that itself contains \" | \"", () => {
    const parsed = parseEvidence({
      ...BASE,
      citation_urls:
        "https://www.shom.fr/ | SHOM | Service hydrographique || https://example.org/a | Page A || https://example.org/b",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.evidence.citations).toEqual([
        { url: "https://www.shom.fr/", title: "SHOM | Service hydrographique" },
        { url: "https://example.org/a", title: "Page A" },
        { url: "https://example.org/b" },
      ]);
      const again = parseEvidence(evidenceToFields(parsed.evidence));
      expect(again.ok && again.evidence.citations).toEqual(parsed.evidence.citations);
    }
  });

  it("requires the stop position and says which field is wrong", () => {
    const parsed = parseEvidence({ stop_lat: "91", stop_lon: "abc" });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.problems.map((problem) => problem.field)).toEqual(["stop_lat", "stop_lon"]);
    }
    const missing = parseEvidence({});
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.problems.map((problem) => problem.field)).toEqual(["stop_lat", "stop_lon"]);
    }
  });

  it("accepts decimal commas, a date-only extraction day, and oui/non", () => {
    const parsed = parseEvidence({
      ...BASE,
      stop_lat: "41,9192",
      record_extracted_at: "2026-08-26",
      record_validated: "Oui",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.evidence.stop.lat).toBe(41.9192);
      expect(parsed.evidence.record?.extractedAt).toBe("2026-08-26T00:00:00Z");
      expect(parsed.evidence.record?.validated).toBe(true);
    }
  });

  it("treats a record with no field at all as no official record", () => {
    const parsed = parseEvidence({ stop_lat: "18.0829", stop_lon: "-63.0922" });
    expect(parsed.ok && parsed.evidence.record).toBeNull();
    const result = assess({ stop_lat: "18.0829", stop_lon: "-63.0922" });
    expect(result.verdict).toBe("NEEDS_REVIEW");
    expect(result.reasons.map((reason) => reason.code)).toEqual(["NO_OFFICIAL_RECORD"]);
    expect(result.gapKm).toBeNull();
  });

  it("rejects a partly filled record instead of guessing", () => {
    const parsed = parseEvidence({ stop_lat: "1", stop_lon: "2", record_lat: "1" });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.problems.map((problem) => problem.field)).toEqual([
        "record_lon",
        "record_zone_mrgid",
        "record_extracted_at",
        "record_validated",
      ]);
    }
  });

  it("rejects a bad MRGID and a bad validated flag", () => {
    const parsed = parseEvidence({ ...BASE, stop_zone_mrgid: "FR", record_validated: "maybe" });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.problems.map((problem) => problem.field)).toEqual(["stop_zone_mrgid", "record_validated"]);
    }
  });
});

describe("assessment of arbitrary inputs", () => {
  it("READY when the position, the zone and the date agree (0.8 km, 102 days)", () => {
    const result = assess(BASE);
    expect(result.verdict).toBe("READY");
    expect(result.gapKmDisplay).toBe("0.8");
    expect(result.ageDays).toBe(102);
    expect(result.caseId).toBe("TEST-1");
    expect(result.name).toBe("Test stop");
  });

  it("BLOCKED at a 12.9 km gap: edit the record position and the verdict follows", () => {
    const result = assess({ ...BASE, record_lat: "42.0344" });
    expect(result.verdict).toBe("BLOCKED");
    expect(result.reasons.map((reason) => reason.code)).toEqual(["GAP_OVER_LIMIT"]);
    expect(Number(result.gapKmDisplay)).toBeGreaterThan(12);
  });

  it("NEEDS_REVIEW between 1 and 5 km", () => {
    const result = assess({ ...BASE, record_lat: "41.9492" });
    expect(result.verdict).toBe("NEEDS_REVIEW");
    expect(result.reasons.map((reason) => reason.code)).toEqual(["GAP_REVIEW"]);
  });

  it("flags a zone mismatch, and an unknown stop zone as a mismatch too", () => {
    const mismatch = assess({ ...BASE, stop_zone_mrgid: "8495", stop_zone_name: "French EEZ", record_zone_name: "UK EEZ" });
    expect(mismatch.verdict).toBe("BLOCKED");
    expect(mismatch.reasons[0].code).toBe("ZONE_MISMATCH");
    expect(mismatch.reasons[0].detail).toBe(
      "Stop zone MRGID 8495 (French EEZ) does not equal record MRGID 5677 (UK EEZ).",
    );
    const unknown = assess({ ...BASE, stop_zone_mrgid: undefined });
    expect(unknown.verdict).toBe("BLOCKED");
    expect(unknown.stopZoneMrgid).toBeNull();
    expect(unknown.reasons[0].detail).toContain("MRGID unknown");
  });

  it("applies the age thresholds to the extraction date (179, 180 and 366 days)", () => {
    const at = (extracted: string) => assess({ ...BASE, record_extracted_at: extracted });
    expect(at("2026-06-10T00:00:00Z").verdict).toBe("READY");
    expect(at("2026-06-09T00:00:00Z").reasons.map((reason) => reason.code)).toEqual(["SOURCE_AGING"]);
    expect(at("2025-12-05T00:00:00Z").reasons.map((reason) => reason.code)).toEqual(["SOURCE_EXPIRED"]);
    expect(at("2026-12-07T00:00:00Z").reasons.map((reason) => reason.code)).toEqual(["SOURCE_DATE_INVALID"]);
    expect(at("26 August 2026").reasons.map((reason) => reason.code)).toEqual(["SOURCE_DATE_INVALID"]);
  });

  it("NEEDS_REVIEW when the record is not validated", () => {
    const result = assess({ ...BASE, record_validated: "no" });
    expect(result.verdict).toBe("NEEDS_REVIEW");
    expect(result.reasons.map((reason) => reason.code)).toEqual(["NOT_VALIDATED"]);
  });

  it("uses the clock it is given, not a fixed one", () => {
    const later = assess(BASE, assessmentDate("2027-03-01"));
    expect(later.assessmentClock).toBe("2027-03-01");
    expect(later.reasons.map((reason) => reason.code)).toEqual(["SOURCE_AGING"]);
  });

  it("lists a source URL only when one was entered", () => {
    expect(assess(BASE).sources.every((source) => source.url === undefined)).toBe(true);
    const withUrl = assess({ ...BASE, record_url: "https://example.org/entry" });
    expect(withUrl.sources.find((source) => source.url)?.url).toBe("https://example.org/entry");
  });

  it("agrees with the PICO evaluator on 300 pseudo-random inputs", () => {
    let seed = 20261206;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let index = 0; index < 300; index += 1) {
      const evidence: LandfallEvidence = {
        stop: {
          name: "S",
          lat: random() * 160 - 80,
          lon: random() * 340 - 170,
          zoneMrgid: random() < 0.1 ? null : Math.floor(random() * 3) + 1,
        },
        record:
          random() < 0.1
            ? null
            : {
                id: "r",
                name: "R",
                lat: random() < 0.5 ? 0 : random() * 160 - 80,
                lon: random() < 0.5 ? 0 : random() * 340 - 170,
                mrgid: Math.floor(random() * 3) + 1,
                extractedAt: new Date(Date.UTC(2025, 0, 1) + random() * 700 * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z"),
                validated: random() < 0.8,
              },
      };
      if (evidence.record && random() < 0.5) {
        evidence.record.lat = evidence.stop.lat + (random() - 0.5) * 0.2;
        evidence.record.lon = evidence.stop.lon + (random() - 0.5) * 0.2;
      }
      const expected = evaluateHarbor({
        reference_date: "2026-12-06",
        thresholds: { ...DEFAULT_THRESHOLDS },
        route_stop: { lat: evidence.stop.lat, lon: evidence.stop.lon },
        stop_zone_mrgid: evidence.stop.zoneMrgid,
        primary_record: evidence.record && {
          lat: evidence.record.lat,
          lon: evidence.record.lon,
          mrgid: evidence.record.mrgid,
          validated: evidence.record.validated,
          extracted_at: evidence.record.extractedAt,
        },
      });
      const actual = assessEvidence(evidence, NOW, { id: "x" });
      expect(actual.verdict).toBe(expected.verdict);
      expect(actual.reasons.map((reason) => reason.code)).toEqual(expected.reasons);
      expect(actual.gapKm).toBe(expected.gap_km);
      expect(actual.ageDays).toBe(expected.age_days);
    }
  });
});

describe("the built-in cases and example escales are example inputs", () => {
  it("assess identically through the generic path and through the example path", () => {
    for (const landfall of landfallCases) {
      const generic = assessEvidence(evidenceFromCase(landfall), NOW, { id: landfall.id, name: landfall.name });
      const example = evaluateLandfall(landfall, NOW);
      expect({ ...generic, sources: undefined }).toEqual({ ...example, sources: undefined });
    }
  });

  it("round-trip through form fields, description lines and parsing to the same verdicts", () => {
    const expected: Record<string, string> = {
      ajaccio: "READY",
      marigot: "BLOCKED",
      "la-rochelle": "NEEDS_REVIEW",
      "pointe-a-pitre": "NEEDS_REVIEW",
      "fort-de-france": "NEEDS_REVIEW",
      "saint-pierre": "NEEDS_REVIEW",
      "le-port-reunion": "NEEDS_REVIEW",
      noumea: "NEEDS_REVIEW",
      papeete: "NEEDS_REVIEW",
    };
    for (const example of exampleInputs()) {
      const viaLines = fieldsFromDescription(fieldsToDescriptionLines(example.fields).join("\n"));
      expect(viaLines).toEqual(example.fields);
      const parsed = parseEvidence(viaLines);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(evidenceToFields(parsed.evidence)).toEqual(example.fields);
        expect(assessEvidence(parsed.evidence, NOW, { id: example.id }).verdict).toBe(expected[example.id]);
      }
    }
  });

  it("prefills Marigot with the EEZ conflict of the stop zone against the record zone", () => {
    const marigot = exampleInputs().find((example) => example.id === "marigot");
    expect(marigot?.fields).toMatchObject({ stop_zone_mrgid: "8495", record_zone_mrgid: "8412", record_validated: "yes" });
  });
});

describe("configurable thresholds", () => {
  it("keeps the defaults, and the default texts, when no threshold field is set", () => {
    const result = assess(BASE);
    expect(result.verdict).toBe("READY");
    expect(result.thresholds).toEqual({ review_gap_km: 1, block_gap_km: 5, review_age_days: 180, block_age_days: 365 });
    expect(result.thresholds).toEqual(DEFAULT_THRESHOLDS);
    expect(result.recommendedAction).toBe(
      "Offer this landfall for human validation. The stop and the validated record share an EEZ, the unrounded gap is under 1 km, and the record is fresher than 180 days.",
    );
    const review = assess({ ...BASE, record_lat: "41.9492" });
    expect(review.reasons[0].detail).toContain("which is from 1 km through 5 km.");
    expect(review.recommendedAction).toContain("The unrounded gap is between 1 and 5 km.");
  });

  it("turns READY into NEEDS_REVIEW when the review gap is tightened under the gap", () => {
    // BASE gap is 0.8 km: READY at the default 1 km, GAP_REVIEW once review starts at 0.5 km.
    const result = assess({ ...BASE, review_gap_km: "0.5" });
    expect(result.verdict).toBe("NEEDS_REVIEW");
    expect(result.reasons.map((reason) => reason.code)).toEqual(["GAP_REVIEW"]);
    expect(result.thresholds).toEqual({ ...DEFAULT_THRESHOLDS, review_gap_km: 0.5 });
    expect(result.reasons[0].detail).toContain("which is from 0.5 km through 5 km.");
    expect(result.recommendedAction).toContain("The unrounded gap is between 0.5 and 5 km.");
  });

  it("turns NEEDS_REVIEW into BLOCKED when the block gap is tightened under the gap", () => {
    // record_lat 41.9492 puts the gap near 3.3 km: GAP_REVIEW by default, over a 3 km block limit.
    expect(assess({ ...BASE, record_lat: "41.9492" }).verdict).toBe("NEEDS_REVIEW");
    const result = assess({ ...BASE, record_lat: "41.9492", block_gap_km: "3" });
    expect(result.verdict).toBe("BLOCKED");
    expect(result.reasons.map((reason) => reason.code)).toEqual(["GAP_OVER_LIMIT"]);
    expect(result.thresholds).toEqual({ ...DEFAULT_THRESHOLDS, block_gap_km: 3 });
    expect(result.reasons[0].detail).toContain("which is over 3 km.");
    expect(result.recommendedAction).toContain("more than 3 km apart");
  });

  it("applies custom age thresholds, with dynamic reason and action texts", () => {
    // BASE record is 102 days old at NOW.
    const aging = assess({ ...BASE, review_age_days: "90" });
    expect(aging.verdict).toBe("NEEDS_REVIEW");
    expect(aging.reasons.map((reason) => reason.code)).toEqual(["SOURCE_AGING"]);
    expect(aging.reasons[0].detail).toContain("which is from 90 through 365 days.");
    expect(aging.recommendedAction).toContain("The record is 90 to 365 days old.");

    const expired = assess({ ...BASE, review_age_days: "90", block_age_days: "100" });
    expect(expired.verdict).toBe("BLOCKED");
    expect(expired.reasons.map((reason) => reason.code)).toEqual(["SOURCE_EXPIRED"]);
    expect(expired.thresholds).toEqual({ ...DEFAULT_THRESHOLDS, review_age_days: 90, block_age_days: 100 });
    expect(expired.reasons[0].detail).toContain("which is over 100 days.");
    expect(expired.recommendedAction).toContain("older than 100 days");
  });

  it("rejects thresholds that are not positive finite numbers", () => {
    for (const fields of [
      { review_gap_km: "0" },
      { review_gap_km: "-1" },
      { block_gap_km: "abc" },
      { review_age_days: "Infinity" },
      { block_age_days: "NaN" },
      { block_gap_km: "9".repeat(400) },
    ]) {
      const parsed = parseEvidence({ ...BASE, ...fields });
      expect(parsed.ok, JSON.stringify(fields)).toBe(false);
      if (!parsed.ok) {
        expect(parsed.problems).toHaveLength(1);
        expect(parsed.problems[0].message).toContain("must be a positive finite number");
      }
    }
    // Also with no record at all: a bad threshold is reported, never silently ignored.
    const noRecord = parseEvidence({ stop_lat: "18.0829", stop_lon: "-63.0922", review_gap_km: "0" });
    expect(noRecord.ok).toBe(false);
    if (!noRecord.ok) {
      expect(noRecord.problems.map((problem) => problem.field)).toEqual(["review_gap_km"]);
    }
  });

  it("rejects a review threshold that is not below its block threshold, defaults included", () => {
    const cases: Array<[EvidenceFields, string, string]> = [
      // One side set, judged against the default on the other side.
      [{ review_gap_km: "5" }, "review_gap_km", "Review gap km (5) must be less than Block gap km (5)."],
      [{ review_gap_km: "10" }, "review_gap_km", "Review gap km (10) must be less than Block gap km (5)."],
      [{ block_gap_km: "0.5" }, "block_gap_km", "Review gap km (1) must be less than Block gap km (0.5)."],
      [{ review_age_days: "365" }, "review_age_days", "Review age days (365) must be less than Block age days (365)."],
      [{ block_age_days: "180" }, "block_age_days", "Review age days (180) must be less than Block age days (180)."],
      // Both sides set.
      [
        { review_age_days: "400", block_age_days: "300" },
        "review_age_days",
        "Review age days (400) must be less than Block age days (300).",
      ],
    ];
    for (const [fields, field, message] of cases) {
      const parsed = parseEvidence({ ...BASE, ...fields });
      expect(parsed.ok, JSON.stringify(fields)).toBe(false);
      if (!parsed.ok) {
        expect(parsed.problems).toEqual([{ field, message }]);
      }
    }
  });

  it("never produces a verdict from invalid thresholds given programmatically", () => {
    const parsed = parseEvidence(BASE);
    if (!parsed.ok) {
      throw new Error("BASE must parse");
    }
    expect(() =>
      assessEvidence({ ...parsed.evidence, thresholds: { review_gap_km: 10 } }, NOW, { id: "x" }),
    ).toThrow("Review gap km (10) must be less than Block gap km (5).");
    expect(() =>
      assessEvidence({ ...parsed.evidence, thresholds: { block_age_days: Number.NaN } }, NOW, { id: "x" }),
    ).toThrow("Block age days must be a positive finite number");
    expect(() =>
      evaluateHarbor({
        reference_date: "2026-12-06",
        thresholds: { ...DEFAULT_THRESHOLDS, review_gap_km: 0 },
        route_stop: { lat: 0, lon: 0 },
        stop_zone_mrgid: null,
        primary_record: null,
      }),
    ).toThrow("Review gap km must be a positive finite number");
  });

  it("round-trips threshold overrides through fields and description lines", () => {
    const fields: EvidenceFields = {
      ...BASE,
      review_gap_km: "0,5",
      block_gap_km: "3",
      review_age_days: "90",
      block_age_days: "100",
    };
    const parsed = parseEvidence(fields);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.evidence.thresholds).toEqual({
      review_gap_km: 0.5,
      block_gap_km: 3,
      review_age_days: 90,
      block_age_days: 100,
    });
    const back = evidenceToFields(parsed.evidence);
    expect(back).toMatchObject({
      review_gap_km: "0.5",
      block_gap_km: "3",
      review_age_days: "90",
      block_age_days: "100",
    });
    const lines = fieldsToDescriptionLines(back);
    expect(lines).toContain("Review gap km: 0.5");
    expect(lines).toContain("Block age days: 100");
    const again = parseEvidence(fieldsFromDescription(lines.join("\n")));
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.evidence.thresholds).toEqual(parsed.evidence.thresholds);
      expect(assessEvidence(again.evidence, NOW, { id: "x" }).verdict).toBe(
        assessEvidence(parsed.evidence, NOW, { id: "x" }).verdict,
      );
    }
    // The labels alone, as a user would write them in a description.
    expect(
      fieldsFromDescription("Review gap km: 0.5\nBlock gap km: 3\nReview age days: 90\nBlock age days: 100"),
    ).toEqual({ review_gap_km: "0.5", block_gap_km: "3", review_age_days: "90", block_age_days: "100" });
  });

  it("stores only the thresholds actually set, so the rest keep following the defaults", () => {
    const parsed = parseEvidence({ ...BASE, block_age_days: "730" });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.evidence.thresholds).toEqual({ block_age_days: 730 });
      const fields = evidenceToFields(parsed.evidence);
      expect(fields.block_age_days).toBe("730");
      expect(fields.review_gap_km).toBeUndefined();
      expect(fields.block_gap_km).toBeUndefined();
      expect(fields.review_age_days).toBeUndefined();
      expect(assessEvidence(parsed.evidence, NOW, { id: "x" }).thresholds).toEqual({
        ...DEFAULT_THRESHOLDS,
        block_age_days: 730,
      });
    }
  });
});
