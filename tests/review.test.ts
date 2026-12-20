import { describe, expect, it } from "vitest";
import { assessReview, parseReview, SAMPLE_REVIEW, tolokaExport } from "../src/domain/review";
import { loadIssueReview, prepareTolokaBatch, recordGoldDecision, saveSampleReview } from "../src/review-assessment";
import { runReviewAssessment } from "../src/review-rovo";
import { fakeJira } from "./fake-jira";

describe("Blue Intelligence review routing", () => {
  it("parses the labelled sample review", () => {
    expect(parseReview(SAMPLE_REVIEW).ok).toBe(true);
  });
  it("keeps a disagreement with missing evidence out of Toloka", () => {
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
      rovo: { ...SAMPLE_REVIEW.rovo!, missing: [], verdict: SAMPLE_REVIEW.biVerdict },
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
    expect(tolokaExport(SAMPLE_REVIEW)).toBeNull();
    const prepared = { ...SAMPLE_REVIEW, toloka: { status: "batch_prepared" as const } };
    expect(tolokaExport(prepared)).toBeNull();
    const exported = tolokaExport({ ...prepared, rovo: { ...prepared.rovo!, missing: [] } });
    expect(exported).toMatchObject({ campaignLaunched: false, spendApproved: false });
  });
});

describe("review issue property", () => {
  it("keeps the sample blocked and prepares a batch only for complete disagreement", async () => {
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
    expect((await prepareTolokaBatch(client, "LAND-12", SAMPLE_REVIEW)).status).toBe("REFUSED");
    const complete = { ...SAMPLE_REVIEW, rovo: { ...SAMPLE_REVIEW.rovo!, missing: [] } };
    stored = complete;
    const prepared = await prepareTolokaBatch(client, "LAND-12", complete);
    expect(prepared.status === "ASSESSED" && prepared.tolokaStatusLabel).toBe("Batch prepared (export)");
    expect(prepared.status === "ASSESSED" && prepared.tolokaExport).toMatchObject({ spendApproved: false });
    const ready = { ...complete, biVerdict: "confirmed" as const };
    stored = ready;
    const gold = await recordGoldDecision(client, "LAND-12", "confirmed", new Date("2026-12-20T12:00:00Z"),
      ready, "  Checked the cited registry.  ");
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
