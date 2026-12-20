import { expect, it, vi } from "vitest";
import { handler as panel } from "../src/resolvers/index";
import { handler as assessPort } from "../src/review-rovo";
import { SAMPLE_REVIEW, type BlueIntelligenceReview } from "../src/domain/review";
import type { PanelState } from "../src/panel";
import { fakeJira, issueResponse } from "./fake-jira";

const { user } = vi.hoisted(() => ({ user: vi.fn() }));
vi.mock("@forge/kvs", () => ({ kvs: {} }));
vi.mock("@forge/api", () => ({
  default: {},
  fetch: async () => ({ ok: false, status: 503, json: async () => ({}) }),
}));
vi.mock("../src/jira", async (original) => ({
  ...await original<typeof import("../src/jira")>(), asUserClient: user,
}));

const issueKey = "LAND-12";
const context = { extension: { issue: { id: "10001", key: issueKey } } };
const reply = (changes: Record<string, unknown> = {}) => JSON.stringify({
  issueKey, portId: "fixture", ...SAMPLE_REVIEW.rovo!, missing: [], ...changes,
});

function fixture(changes: Partial<BlueIntelligenceReview> = {}) {
  let stored = {
    ...SAMPLE_REVIEW, sample: false, port: { ...SAMPLE_REVIEW.port, id: "fixture" },
    rovo: undefined, extensionField: "preserve", ...changes,
  };
  const client = fakeJira([
    issueResponse(issueKey, { summary: "Offline test fixture" }),
    (c) => {
      if (c.path !== "/rest/api/3/issue/LAND-12/properties/bm.blueintelligence.review") return;
      if (c.method === "PUT") {
        stored = c.body as typeof stored;
        return { status: 204 };
      }
      return { body: { value: stored } };
    },
  ]);
  user.mockReturnValue(client);
  return {
    current: () => stored,
    writes: () => client.calls.filter(c => c.method !== "GET"),
    async invoke(functionKey: string, payload: Record<string, unknown>) {
      return await panel({ call: { functionKey, payload }, context }) as { panel: PanelState; notice?: string };
    },
  };
}

it("round trips a checked reading via the issue panel while assess-port stays read-only", async () => {
  const f = fixture({ biVerdict: "confirmed" });
  const initial = await panel({ call: { functionKey: "loadPanel" }, context }) as PanelState;
  expect(initial.review).toMatchObject({ route: "ROVO_FIRST", tolokaExport: null });
  if (initial.review.status !== "ASSESSED") throw Error("Missing fixture");
  const expected = initial.review.review;
  expect(await assessPort({ issueKey })).toMatchObject({ readOnly: true, review: { route: "ROVO_FIRST" } });
  await f.invoke("prepareTolokaBatch", { expected });
  await f.invoke("recordGoldDecision", { expected, decision: "confirmed" });
  expect(f.writes()).toHaveLength(0);

  const saved = await f.invoke("saveRovoReading", { expected, reply: reply(), issueKey: "OTHER-8" });
  expect(saved.notice).toBeUndefined();
  expect(saved.panel.review).toMatchObject({ route: "READY_FOR_GOLD", autoGold: false });
  expect(f.current()).toEqual({ ...expected, extensionField: "preserve", rovo: { ...SAMPLE_REVIEW.rovo!, missing: [] } });
  expect(await assessPort({ context: { jira: { issueKey } } })).toMatchObject({
    readOnly: true, review: { route: "READY_FOR_GOLD", review: { gold: { decision: "pending" } } },
  });
  await f.invoke("saveRovoReading", { expected, reply: reply({ verdict: "rejected" }) });
  expect(f.writes()).toHaveLength(1);
  const gold = await f.invoke("recordGoldDecision", { expected: f.current(), decision: "rejected" });
  expect(gold.panel.review).toMatchObject({ route: "GOLD_DECIDED", review: { gold: { decision: "rejected" } } });
  expect(f.writes()).toHaveLength(2);
});

it("prepares only once for unproven independence and never grants Gold", async () => {
  const f = fixture({ biVerdict: "confirmed", readerIndependence: "unknown" });
  const saved = await f.invoke("saveRovoReading", { expected: f.current(), reply: reply() });
  expect(saved.panel.review).toMatchObject({ route: "TOLOKA_REVIEW", agreement: null, tolokaExport: null });
  const batch = await f.invoke("prepareTolokaBatch", { expected: f.current() });
  expect(batch.panel.review).toMatchObject({ tolokaExport: { spendApproved: false, campaignLaunched: false } });
  await f.invoke("prepareTolokaBatch", { expected: f.current() });
  await f.invoke("recordGoldDecision", { expected: f.current(), decision: "confirmed" });
  expect(f.current().gold.decision).toBe("pending");
  expect(f.writes()).toHaveLength(2);
});

it("blocks an invalid or stale paste, then accepts a corrected reading with gaps", async () => {
  const f = fixture();
  const expected = f.current();
  for (const bad of [
    "", "{", reply({ issueKey: "OTHER-8" }), reply({ portId: "other" }),
    reply({ readerIndependence: "independent" }), reply({ gold: { decision: "confirmed" } }),
    reply({ missing: undefined }), reply({ missing: [" "] }), reply({ rationale: "" }),
    reply({ citedEvidence: [] }), reply({ citedEvidence: ["unlisted"] }), reply({ verdict: "yes" }),
  ]) {
    expect((await f.invoke("saveRovoReading", { expected, reply: bad })).notice).toBeTruthy();
  }
  await f.invoke("saveRovoReading", { expected: { ...expected, tier: "changed" }, reply: reply() });
  expect(f.writes()).toHaveLength(0);
  const saved = await f.invoke("saveRovoReading", { expected, reply: reply({ missing: ["dated source"] }) });
  expect(saved.panel.review).toMatchObject({ route: "NEEDS_EVIDENCE", tolokaExport: null });
  await f.invoke("prepareTolokaBatch", { expected: f.current() });
  await f.invoke("recordGoldDecision", { expected: f.current(), decision: "confirmed" });
  expect(f.writes()).toHaveLength(1);
});
