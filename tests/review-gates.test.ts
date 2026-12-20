import { expect, it } from "vitest";
import { assessReview, parseReview, SAMPLE_REVIEW, type BlueIntelligenceReview } from "../src/domain/review";
import { prepareTolokaBatch, recordGoldDecision } from "../src/review-assessment";
import { fakeJira } from "./fake-jira";

const unread: BlueIntelligenceReview = { ...SAMPLE_REVIEW, sample: false, rovo: undefined };
const agreement: BlueIntelligenceReview = {
  ...unread, biVerdict: "confirmed", rovo: { ...SAMPLE_REVIEW.rovo!, missing: [] },
};
const disagree: BlueIntelligenceReview = { ...agreement, biVerdict: "rejected" };

it.each([
  ["ROVO_FIRST", unread, false, false],
  ["NEEDS_EVIDENCE", SAMPLE_REVIEW, false, false],
  ["TOLOKA_REVIEW", disagree, true, false],
  ["READY_FOR_GOLD", agreement, false, true],
] as const)("enforces %s on fresh reads even for direct resolver calls", async (route, review, batch, gold) => {
  expect(assessReview(review).route).toBe(route);
  const client = fakeJira([c => c.method === "PUT" ? { status: 204 } : { body: { value: review } }]);
  await prepareTolokaBatch(client, "LAND-12", review);
  expect(client.calls.filter(c => c.method === "PUT")).toHaveLength(Number(batch));
  client.calls.length = 0;
  await recordGoldDecision(client, "LAND-12", "confirmed", new Date(), review);
  expect(client.calls.filter(c => c.method === "PUT")).toHaveLength(Number(gold));
});

it("keeps missing evidence ahead of batch status and split votes", () => {
  for (const status of ["batch_prepared", "awaiting_world_run", "verdicts_imported"] as const) {
    const toloka = { status, verdicts: [{ verdict: "confirmed" as const, count: 1 }, { verdict: "rejected" as const, count: 1 }] };
    expect(assessReview({ ...SAMPLE_REVIEW, toloka }).route).toBe("NEEDS_EVIDENCE");
    expect(assessReview({ ...unread, toloka }).route).toBe("ROVO_FIRST");
  }
});

it("accepts the public v1 fields without adding an invented reading", () => {
  const { schema, port, tier, biVerdict, evidence } = unread;
  const parsed = parseReview({ schema, port, tier, biVerdict, evidence });
  if (!parsed.ok) throw Error(parsed.problems.join(", "));
  expect(assessReview(parsed.review)).toMatchObject({ route: "ROVO_FIRST", agreement: null });
  expect(parsed.review.rovo).toBeUndefined();
});

it.each([
  { toloka: { status: "already_sent" } },
  { gold: { decision: "approved" } },
  { rovo: { ...agreement.rovo, missing: "unknown" } },
  { rovo: { ...agreement.rovo, citedEvidence: ["unknown"] } },
  { evidence: [...agreement.evidence, agreement.evidence[0]] },
])("refuses malformed review state instead of resetting the workflow (%#)", (invalid) => {
  expect(parseReview({ ...agreement, ...invalid }).ok).toBe(false);
});
