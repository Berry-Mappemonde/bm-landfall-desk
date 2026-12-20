import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assessEvidence, assessmentDate } from "../src/domain/evaluator";
import {
  EVIDENCE_FIELD_LABELS,
  evidenceToFields,
  fieldsFromDescription,
  fieldsToDescriptionLines,
  parseEvidence,
  type EvidenceFields,
} from "../src/domain/evidence";
import {
  assessSensor,
  MUTED_SENSOR_BADGE,
  SENSOR_FIELD_LABELS,
  SENSOR_STALE_HOURS,
} from "../src/domain/sensor";
import { runAssessment } from "../src/rovo";
import { doc, fakeJira, issueResponse } from "./fake-jira";

const NOW = assessmentDate("2026-12-06");

const READY_FIELDS: EvidenceFields = {
  stop_name: "Ajaccio (Corse)",
  stop_lat: "41.9192",
  stop_lon: "8.7386",
  stop_zone_mrgid: "5677",
  record_lat: "41.9263991",
  record_lon: "8.7376029",
  record_zone_mrgid: "5677",
  record_extracted_at: "2026-08-26T11:14:21Z",
  record_validated: "yes",
};

function assess(fields: EvidenceFields) {
  const parsed = parseEvidence(fields);
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.problems));
  }
  return assessEvidence(parsed.evidence, NOW, { id: "x" });
}

describe("muted sensor badge", () => {
  it("names AIS or live position in the sensor fields and the muted badge", () => {
    expect(MUTED_SENSOR_BADGE).toBe("Muted AIS or live position / Prediction Only");
    expect(MUTED_SENSOR_BADGE).toContain("AIS or live position");
    expect(SENSOR_FIELD_LABELS).toEqual({
      sensor_name: "AIS or live position name",
      sensor_state: "AIS or live position state",
      sensor_last_reading_at: "AIS or live position last reading at",
    });
    expect(EVIDENCE_FIELD_LABELS.sensor_name).toBe(SENSOR_FIELD_LABELS.sensor_name);
    expect(EVIDENCE_FIELD_LABELS.sensor_state).toBe(SENSOR_FIELD_LABELS.sensor_state);
    expect(EVIDENCE_FIELD_LABELS.sensor_last_reading_at).toBe(SENSOR_FIELD_LABELS.sensor_last_reading_at);
    const muted = assess({ ...READY_FIELDS, sensor_state: "muted" });
    expect(muted.sensor.badge).toBe(MUTED_SENSOR_BADGE);
    expect(muted.sensor.detail).toContain("AIS or live position");
    expect(muted.verdict).toBe("READY");
  });

  it("badges a muted sensor without changing the verdict or the reasons", () => {
    const plain = assess(READY_FIELDS);
    const muted = assess({
      ...READY_FIELDS,
      sensor_name: "Ajaccio tide gauge",
      sensor_state: "muted",
      sensor_last_reading_at: "2026-12-01T08:30:00Z",
    });
    expect(plain.sensor).toMatchObject({ state: "unknown", muted: false, badge: null });
    expect(muted.verdict).toBe(plain.verdict);
    expect(muted.reasons).toEqual(plain.reasons);
    expect(muted.sensor).toMatchObject({
      name: "Ajaccio tide gauge",
      declaredState: "muted",
      state: "muted",
      muted: true,
      badge: MUTED_SENSOR_BADGE,
      stale: false,
      lastReadingAt: "2026-12-01T08:30:00Z",
    });
    expect(muted.sensor.lastReadingAgeHours).toBe(111.5);
    expect(muted.sensor.detail).toContain("Prediction only");
    expect(muted.recommendedAction).toContain(MUTED_SENSOR_BADGE);
    expect(muted.sources.some((source) => source.id === "sensor")).toBe(true);
  });

  it("shows no badge for a live sensor with a fresh reading", () => {
    const live = assess({
      ...READY_FIELDS,
      sensor_state: "live",
      sensor_last_reading_at: "2026-12-05T22:00:00Z",
    });
    expect(live.sensor).toMatchObject({ state: "live", muted: false, badge: null, stale: false });
    expect(live.sensor.lastReadingAgeHours).toBe(2);
    expect(live.recommendedAction).not.toContain(MUTED_SENSOR_BADGE);
  });

  it("counts a declared-live sensor silent past the staleness limit as muted", () => {
    const stale = assessSensor(
      { state: "live", lastReadingAt: "2026-12-04T23:59:00Z" },
      NOW,
    );
    expect(SENSOR_STALE_HOURS).toBe(24);
    expect(stale).toMatchObject({ declaredState: "live", state: "muted", muted: true, stale: true, badge: MUTED_SENSOR_BADGE });
    const justFresh = assessSensor({ state: "live", lastReadingAt: "2026-12-05T00:00:00Z" }, NOW);
    expect(justFresh).toMatchObject({ state: "live", muted: false, badge: null });
  });

  it("never treats a future timestamp as a live confirmation, even before rounding", () => {
    const future = assess({
      ...READY_FIELDS,
      sensor_state: "live",
      sensor_last_reading_at: "2026-12-06T01:00:01+01:00",
    });
    expect(future.sensor).toMatchObject({ muted: true, stale: false, badge: MUTED_SENSOR_BADGE });
    expect(future.sensor.detail).toContain("after the assessment clock");
    expect(future.verdict).toBe(assess(READY_FIELDS).verdict);
    expect(assessSensor({ state: "live", lastReadingAt: NOW.toISOString() }, NOW).muted).toBe(false);
  });

  it("rejects ambiguous or impossible readings and accepts a real leap day", () => {
    const parse = (value: string) => parseEvidence({
      ...READY_FIELDS, sensor_state: "live", sensor_last_reading_at: value,
    });
    for (const bad of ["0", "2026-02-29", "2026-12-01T22:00", "2026-12-01T24:00Z"]) {
      expect(parse(bad).ok).toBe(false);
    }
    expect(parse("2024-02-29").ok).toBe(true);
  });

  it("badges a muted sensor even with no last reading recorded", () => {
    const muted = assess({ ...READY_FIELDS, sensor_state: "muet" });
    expect(muted.sensor.badge).toBe(MUTED_SENSOR_BADGE);
    expect(muted.sensor.lastReadingAt).toBeNull();
    expect(muted.sensor.detail).toContain("no last reading is recorded");
  });

  it("reads the sensor from description lines, including the Sensor reading alias", () => {
    const fields = fieldsFromDescription(
      ["Sensor name: Harbour gauge", "Sensor reading: muted", "Sensor last reading at: 2026-12-02"].join("\n"),
    );
    expect(fields).toMatchObject({
      sensor_name: "Harbour gauge",
      sensor_state: "muted",
      sensor_last_reading_at: "2026-12-02",
    });
    const parsed = parseEvidence({ ...READY_FIELDS, ...fields });
    expect(parsed.ok && parsed.evidence.sensor).toEqual({
      name: "Harbour gauge",
      state: "muted",
      lastReadingAt: "2026-12-02T00:00:00Z",
    });
    const named = fieldsFromDescription(
      [
        "AIS or live position name: Harbour gauge",
        "AIS or live position state: muted",
        "AIS or live position last reading at: 2026-12-02",
      ].join("\n"),
    );
    expect(named).toMatchObject({
      sensor_name: "Harbour gauge",
      sensor_state: "muted",
      sensor_last_reading_at: "2026-12-02",
    });
  });

  it("round-trips the sensor through fields and description lines", () => {
    const parsed = parseEvidence({
      ...READY_FIELDS,
      sensor_name: "Gauge",
      sensor_state: "live",
      sensor_last_reading_at: "2026-12-05T10:00:00Z",
    });
    if (!parsed.ok) {
      throw new Error("expected ok");
    }
    const fields = evidenceToFields(parsed.evidence);
    expect(fields).toMatchObject({
      sensor_name: "Gauge",
      sensor_state: "live",
      sensor_last_reading_at: "2026-12-05T10:00:00Z",
    });
    const again = parseEvidence(fieldsFromDescription(fieldsToDescriptionLines(fields).join("\n")));
    expect(again.ok && again.evidence.sensor).toEqual(parsed.evidence.sensor);
  });

  it("rejects an unusable sensor instead of guessing a badge", () => {
    const badState = parseEvidence({ ...READY_FIELDS, sensor_state: "sleepy" });
    expect(badState.ok).toBe(false);
    if (!badState.ok) {
      expect(badState.problems).toEqual([
        { field: "sensor_state", message: 'AIS or live position state must be live or muted, got "sleepy".' },
      ]);
    }
    const noState = parseEvidence({ ...READY_FIELDS, sensor_name: "Gauge" });
    expect(noState.ok).toBe(false);
    if (!noState.ok) {
      expect(noState.problems.map((problem) => problem.field)).toEqual(["sensor_state"]);
    }
    const badTime = parseEvidence({
      ...READY_FIELDS,
      sensor_state: "live",
      sensor_last_reading_at: "last Tuesday",
    });
    expect(badTime.ok).toBe(false);
    if (!badTime.ok) {
      expect(badTime.problems.map((problem) => problem.field)).toEqual(["sensor_last_reading_at"]);
    }
  });

  it("carries the badge to the Rovo action and MCP tool output, and the panel renders it", async () => {
    const lines = fieldsToDescriptionLines({
      ...READY_FIELDS,
      sensor_state: "muted",
      sensor_last_reading_at: "2026-12-01T00:00:00Z",
    });
    const result = (await runAssessment(
      { issueKey: "LAND-12" },
      {
        client: () =>
          fakeJira([
            issueResponse("LAND-12", {
              summary: "Ajaccio arrival",
              project: { key: "LAND" },
              description: doc(...lines),
            }),
          ]),
        now: () => NOW,
      },
    )) as { assessment: { verdict: string; sensor: { badge: string | null } } };
    expect(result.assessment.verdict).toBe("READY");
    expect(result.assessment.sensor.badge).toBe(MUTED_SENSOR_BADGE);
    const frontend = readFileSync("src/frontend/index.tsx", "utf8");
    expect(frontend).toContain("assessment.sensor.badge");
    expect(frontend).toContain("AIS or live position");
    expect(readFileSync("manifest.yml", "utf8")).toContain("Muted AIS or live position / Prediction");
  });
});
