import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEAMWORK_GRAPH_TIMEOUT_MS, loadGraphContext, type TeamworkGraphClient } from "../src/graph";
import type { JiraClient } from "../src/jira";
import { loadPanel, savePanel } from "../src/panel";
import { runAssessment } from "../src/rovo";

const NOW = new Date("2026-12-22T10:00:00Z");
const CLOUD = "a436116f-02ce-4520-8fbb-7301462a1674";
/** Forge stops a panel resolver after 25 seconds. The app must answer well before that. */
const FORGE_LIMIT_MS = 20_000;

const hangingGraph: TeamworkGraphClient = { request: () => new Promise(() => undefined) };

/** One issue whose saved evidence is Ajaccio-like: READY without any graph input. */
function jiraWithEvidence(): JiraClient & { saved: unknown } {
  const client = {
    saved: undefined as unknown,
    async request(path: string, init?: { method?: string; body?: unknown }) {
      if (path.includes("/properties/bm.landfall.evidence")) {
        if (init?.method === "PUT") {
          client.saved = init.body;
          return { status: 201, ok: true, body: null };
        }
        return client.saved
          ? { status: 200, ok: true, body: { key: "bm.landfall.evidence", value: client.saved } }
          : { status: 404, ok: false, body: {} };
      }
      if (path.includes("/properties/") || path.includes("/remotelink")) {
        return { status: 404, ok: false, body: {} };
      }
      return {
        status: 200,
        ok: true,
        body: {
          id: "10001",
          key: "LAND-1",
          names: {},
          fields: {
            summary: "Landfall",
            project: { id: "10000", key: "LAND" },
            description: "Stop latitude: 41.9192\nStop longitude: 8.7386",
          },
        },
      };
    },
  };
  return client;
}

/** Resolves to "STUCK" when the work is still pending at the Forge limit. */
async function withinForgeLimit<T>(work: Promise<T>): Promise<T | "STUCK"> {
  const limit = new Promise<"STUCK">((resolve) => setTimeout(() => resolve("STUCK"), FORGE_LIMIT_MS));
  const race = Promise.race([work, limit]);
  await vi.advanceTimersByTimeAsync(FORGE_LIMIT_MS);
  return race;
}

describe("a Teamwork Graph that never answers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const lookup = { graph: hangingGraph, cloudId: CLOUD, issueId: "10001" };

  it("does not stop the panel from showing the verdict", async () => {
    const panel = await withinForgeLimit(loadPanel(jiraWithEvidence(), "LAND-1", NOW, lookup));
    if (panel === "STUCK") throw new Error("loadPanel was still waiting at the Forge limit");
    expect(panel.result.status).toBe("ASSESSED");
    expect(panel.graph).toMatchObject({
      status: "UNAVAILABLE",
      reason: expect.stringContaining(`within ${TEAMWORK_GRAPH_TIMEOUT_MS} ms`),
    });
  });

  it("does not make a completed save look like a failure", async () => {
    const saved = await withinForgeLimit(
      savePanel(jiraWithEvidence(), "LAND-1", { stop_lat: "41.9192", stop_lon: "8.7386" }, NOW, lookup),
    );
    if (saved === "STUCK") throw new Error("savePanel was still waiting at the Forge limit");
    expect(saved.ok).toBe(true);
  });

  it("does not stop the Rovo action from returning the verdict", async () => {
    const answer = await withinForgeLimit(
      runAssessment(
        { issueKey: "LAND-1", context: { cloudId: CLOUD } },
        { client: jiraWithEvidence, graph: () => hangingGraph, now: () => NOW },
      ),
    );
    if (answer === "STUCK") throw new Error("runAssessment was still waiting at the Forge limit");
    expect(answer).toMatchObject({ status: "ASSESSED", graph: { status: "UNAVAILABLE" } });
  });

  it("keeps the comments when only the wider context hangs", async () => {
    const graph: TeamworkGraphClient = {
      request: (query) =>
        query.includes("jiraWorkItemComments")
          ? Promise.resolve({
              status: 200,
              ok: true,
              body: { data: { jiraWorkItemComments: { edges: [{ node: { id: "c1", content: "Berth confirmed" } }] } } },
            })
          : new Promise(() => undefined),
    };
    const context = await withinForgeLimit(loadGraphContext({ ...lookup, graph, projectId: "10000" }));
    if (context === "STUCK") throw new Error("loadGraphContext was still waiting at the Forge limit");
    if (context.status !== "AVAILABLE") throw new Error(context.reason);
    expect(context.comments.map((comment) => comment.content)).toEqual(["Berth confirmed"]);
    expect(context.notes.join(" ")).toContain("did not answer within");
  });
});
