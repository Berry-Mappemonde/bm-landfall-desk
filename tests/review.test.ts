import { describe, expect, it } from "vitest";
import { assessReview, parseReview, SAMPLE_REVIEW, tolokaExport } from "../src/domain/review";
import { loadIssueReview, prepareTolokaBatch, recordGoldDecision, saveSampleReview } from "../src/review-assessment";
import { runReviewAssessment } from "../src/review-rovo";
import { fakeJira } from "./fake-jira";

describe("Blue Intelligence review routing", () => {
  it("parses the labelled sample review", () => {
    expect(parseReview(SAMPLE_REVIEW).ok).toBe(true);
  });
  it("routes Rovo/BI disagreement to Toloka without goldifying", () => {
    const result = assessReview(SAMPLE_REVIEW);
    expect(result.route).toBe("NEEDS_EVIDENCE");
    expect(result.agreement).toBe(false);
    expect(result.autoGold).toBe(false);
  });
  it("routes disagreement with no missing evidence to Toloka", () => {
    const review = { ...SAMPLE_REVIEW, rovo: { ...SAMPLE_REVIEW.rovo!, missing: [] } };
    expect(assessReview(review).route).toBe("TOLOKA_REVIEW");
  });
  it("does not count agreement when reader independence is unproven", () => {
    const review = {
      ...SAMPLE_REVIEW,
      readerIndependence: "same_model" as const,
      biVerdict: "confirmed" as const,
      rovo: { ...SAMPLE_REVIEW.rovo!, missing: [] },
    };
    const result = assessReview(review);
    expect(result.agreement).toBeNull();
    expect(result.route).toBe("TOLOKA_REVIEW");
  });
  it("ready for Gold only on independent agreement", () => {
    const review = {
      ...SAMPLE_REVIEW,
      biVerdict: "confirmed" as const,
      rovo: { ...SAMPLE_REVIEW.rovo!, missing: [] },
    };
    expect(assessReview(review).route).toBe("READY_FOR_GOLD");
  });
  it("asks Rovo first when no Rovo reading exists", () => {
    const { rovo: _rovo, ...rest } = SAMPLE_REVIEW;
    expect(assessReview(rest).route).toBe("ROVO_FIRST");
  });
  it("keeps split Toloka verdicts in human review", () => {
    const review = {
      ...SAMPLE_REVIEW,
      toloka: {
        status: "verdicts_imported" as const,
        verdicts: [
          { verdict: "confirmed" as const, count: 2, sample: true },
          { verdict: "rejected" as const, count: 1, sample: true },
        ],
      },
    };
    expect(assessReview(review).route).toBe("TOLOKA_REVIEW");
  });
  it("reports incomplete evidence instead of inventing a review", () => {
    const parsed = parseReview({ schema: "bm.blueintelligence.review/v1" });
    expect(parsed.ok).toBe(false);
  });
  it("prepares a Toloka export with no campaign and no spend", () => {
    const exported = tolokaExport(SAMPLE_REVIEW);
    expect(exported.campaignLaunched).toBe(false);
    expect(exported.spendApproved).toBe(false);
  });
});

describe("review issue property", () => {
  it("loads, prepares a batch and records a human Gold decision", async () => {
    let stored: unknown;
    const client = fakeJira([
      (call) => {
        if (call.path.endsWith("/properties/bm.blueintelligence.review") && call.method === "PUT") {
          stored = call.body;
          return { status: 201, body: {} };
        }
        if (call.path.endsWith("/properties/bm.blueintelligence.review") && call.method === "GET") {
          return stored ? { status: 200, body: { value: stored } } : { status: 404, body: {} };
        }
        return undefined;
      },
    ]);
    expect((await loadIssueReview(client, "LAND-12")).status).toBe("NOT_PRESENT");
    expect((await saveSampleReview(client, "LAND-12")).status).toBe("ASSESSED");
    const prepared = await prepareTolokaBatch(client, "LAND-12", SAMPLE_REVIEW);
    expect(prepared.status === "ASSESSED" && prepared.tolokaStatusLabel).toBe("Batch prepared (export)");
    const gold = await recordGoldDecision(client, "LAND-12", "confirmed", new Date("2026-12-20T12:00:00Z"),
      prepared.status === "ASSESSED" && prepared.review, "  Checked the cited registry.  ");
    expect(gold.status === "ASSESSED" && gold.route).toBe("GOLD_DECIDED");
    expect(gold.status === "ASSESSED" && gold.review.gold.note).toBe("Checked the cited registry.");
  });
  it("assess-port sample is read-only and labelled", async () => {
    const result = (await runReviewAssessment(
      { caseId: "sample-doubtful-port" },
      { blue: { fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) }) } },
    )) as { readOnly: boolean; sample: boolean };
    expect(result.readOnly).toBe(true);
    expect(result.sample).toBe(true);
  });
});
