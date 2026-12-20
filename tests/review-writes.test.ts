import { expect, it } from "vitest";
import { SAMPLE_REVIEW } from "../src/domain/review";
import { saveSampleReview, prepareTolokaBatch, recordGoldDecision } from "../src/review-assessment";
import { fakeJira } from "./fake-jira";

function jiraWith(value: unknown) {
  return fakeJira([(call) => {
    if (call.method === "PUT") {
      value = call.body;
      return { status: 204 };
    }
    return { body: { value } };
  }]);
}

it("does not replace an existing review with a sample", async () => {
  const client = jiraWith({ ...SAMPLE_REVIEW, sample: false });
  await saveSampleReview(client, "LAND-12");
  expect(client.calls.map(c => c.method)).toEqual(["GET"]);
});

it("does not rewind imported votes when another reviewer clicks prepare", async () => {
  const review = { ...SAMPLE_REVIEW, toloka: { status: "verdicts_imported" as const } };
  const client = jiraWith(review);
  await prepareTolokaBatch(client, "LAND-12", review);
  expect(client.calls.map(c => c.method)).toEqual(["GET"]);
});

it("does not reverse an existing human decision", async () => {
  const review = { ...SAMPLE_REVIEW, gold: { decision: "confirmed" as const } };
  const client = jiraWith(review);
  await recordGoldDecision(client, "LAND-12", "rejected", new Date(), review);
  expect(client.calls.map(c => c.method)).toEqual(["GET"]);
});

it("refuses an old view when only the evidence changed", async () => {
  const client = jiraWith({ ...SAMPLE_REVIEW, evidence: [{ title: "Update", excerpt: "Changed" }] });
  await recordGoldDecision(client, "LAND-12", "confirmed", new Date(), SAMPLE_REVIEW);
  expect(client.calls.map(c => c.method)).toEqual(["GET"]);
});

it("rejects an oversized note and a missing snapshot before writing", async () => {
  const client = jiraWith(SAMPLE_REVIEW);
  const long = await recordGoldDecision(client, "LAND-12", "confirmed", new Date(), SAMPLE_REVIEW, "x".repeat(501));
  expect(long.status).toBe("REFUSED");
  expect((await prepareTolokaBatch(client, "LAND-12", undefined)).status).toBe("REFUSED");
  expect(client.calls.every(call => call.method === "GET")).toBe(true);
});

it("preserves fields outside the panel schema without trusting the browser copy", async () => {
  const complete = { ...SAMPLE_REVIEW, rovo: { ...SAMPLE_REVIEW.rovo!, missing: [] } };
  const client = jiraWith({ ...complete, externalReference: "saved" });
  await prepareTolokaBatch(client, "LAND-12", { ...complete, externalReference: "unsaved" });
  expect(client.calls.find(call => call.method === "PUT")?.body).toMatchObject({
    externalReference: "saved", toloka: { status: "batch_prepared" },
  });
});
