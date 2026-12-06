import { describe, expect, it } from "vitest";
import {
  ISSUE_COMMENTS_QUERY,
  jiraWorkItemAri,
  loadGraphContext,
  parseGraphBody,
  type TeamworkGraphClient,
} from "../src/graph";
import { assessmentDate } from "../src/domain/evaluator";
import { loadPanel } from "../src/panel";
import { runAssessment } from "../src/rovo";
import { doc, fakeJira, issueResponse } from "./fake-jira";

const NOW = assessmentDate("2026-12-06");
const CLOUD = "a436116f-02ce-4520-8fbb-7301462a1674";

function graphClient(handler: TeamworkGraphClient["request"]): TeamworkGraphClient {
  return { request: handler };
}

const COMMENT_BODY = {
  data: {
    jiraWorkItemComments: {
      edges: [
        {
          node: {
            id: "ari:cloud:jira:site:comment/1",
            content: "The official record is 12.9 km away.",
            createdAt: "2026-12-01T10:00:00.000Z",
            webUrl: "https://example.atlassian.net/browse/LAND-1?focusedCommentId=1",
            deleted: false,
          },
        },
      ],
      pageInfo: { hasNextPage: false },
    },
  },
};

describe("jira work item ARI", () => {
  it("follows the official format ari:cloud:jira:{siteId}:issue/{issueId}", () => {
    expect(jiraWorkItemAri(CLOUD, "10001")).toBe(`ari:cloud:jira:${CLOUD}:issue/10001`);
  });

  it("rejects a non-UUID cloud id or a non-numeric issue id", () => {
    expect(jiraWorkItemAri("not-a-uuid", "10001")).toBeUndefined();
    expect(jiraWorkItemAri(CLOUD, "LAND-1")).toBeUndefined();
    expect(jiraWorkItemAri(CLOUD, "")).toBeUndefined();
  });
});

describe("parseGraphBody", () => {
  it("reads comments from a curated-query payload and ignores a node without an id", () => {
    const result = parseGraphBody({
      data: {
        jiraWorkItemComments: {
          edges: [COMMENT_BODY.data.jiraWorkItemComments.edges[0], { node: { content: "orphan" } }],
          pageInfo: { hasNextPage: true },
        },
      },
    });
    expect(result.status).toBe("AVAILABLE");
    if (result.status === "AVAILABLE") {
      expect(result.comments).toHaveLength(1);
      expect(result.comments[0]).toMatchObject({ content: "The official record is 12.9 km away." });
      expect(result.truncated).toBe(true);
    }
  });

  it("treats a successful empty payload as available with no comments (missing scope fails closed)", () => {
    expect(parseGraphBody({ data: {} })).toEqual({ status: "AVAILABLE", comments: [], truncated: false });
  });

  it("turns GraphQL errors into UNAVAILABLE without throwing", () => {
    const result = parseGraphBody({ errors: [{ message: "Field not found" }] });
    expect(result.status).toBe("UNAVAILABLE");
    if (result.status === "UNAVAILABLE") {
      expect(result.reason).toContain("Field not found");
      expect(result.reason).toContain("does not depend");
    }
  });
});

describe("loadGraphContext", () => {
  it("sends the curated query with the work-item ARI and does not ask for author fields", async () => {
    const calls: Array<{ query: string; variables?: Record<string, unknown> }> = [];
    const graph = graphClient(async (query, variables) => {
      calls.push({ query, variables });
      return { status: 200, ok: true, body: COMMENT_BODY };
    });
    const result = await loadGraphContext({ graph, cloudId: CLOUD, issueId: "10001" });
    expect(result.status).toBe("AVAILABLE");
    expect(calls).toHaveLength(1);
    expect(calls[0].variables).toEqual({ id: `ari:cloud:jira:${CLOUD}:issue/10001` });
    expect(calls[0].query).toBe(ISSUE_COMMENTS_QUERY);
    expect(ISSUE_COMMENTS_QUERY).toContain("jiraWorkItemComments");
    expect(ISSUE_COMMENTS_QUERY).not.toMatch(/\bauthor\b|\blastEditor\b/);
  });

  it("is UNAVAILABLE on HTTP errors, thrown clients, or a missing lookup, and never throws", async () => {
    const http = await loadGraphContext({
      graph: graphClient(async () => ({ status: 503, ok: false, body: null })),
      cloudId: CLOUD,
      issueId: "10001",
    });
    expect(http.status).toBe("UNAVAILABLE");
    const thrown = await loadGraphContext({
      graph: graphClient(async () => {
        throw new Error("network down");
      }),
      cloudId: CLOUD,
      issueId: "10001",
    });
    expect(thrown.status).toBe("UNAVAILABLE");
    if (thrown.status === "UNAVAILABLE") {
      expect(thrown.reason).toContain("network down");
    }
    expect((await loadGraphContext()).status).toBe("UNAVAILABLE");
  });
});

const AJACCIO_LINES = [
  "Stop latitude: 41.9192",
  "Stop longitude: 8.7386",
  "Stop zone MRGID: 5677",
  "Record latitude: 41.9263991",
  "Record longitude: 8.7376029",
  "Record zone MRGID: 5677",
  "Record extracted at: 2026-08-26T11:14:21Z",
  "Record validated: yes",
];

describe("the panel and the Rovo action stay on the PR #2 path when the graph fails", () => {
  it("still assesses Ajaccio READY when Teamwork Graph errors, and still shows comments when it works", async () => {
    const jira = fakeJira([
      issueResponse("LAND-1", { summary: "Ajaccio arrival", description: doc(...AJACCIO_LINES) }, {}, "10001"),
    ]);
    const failed = await loadPanel(jira, "LAND-1", NOW, {
      graph: graphClient(async () => ({ status: 500, ok: false, body: null })),
      cloudId: CLOUD,
      issueId: "10001",
    });
    expect(failed.result.status === "ASSESSED" && failed.result.assessment.verdict).toBe("READY");
    expect(failed.graph.status).toBe("UNAVAILABLE");

    const ok = await loadPanel(fakeJira([
      issueResponse("LAND-1", { summary: "Ajaccio arrival", description: doc(...AJACCIO_LINES) }, {}, "10001"),
    ]), "LAND-1", NOW, {
      graph: graphClient(async () => ({ status: 200, ok: true, body: COMMENT_BODY })),
      cloudId: CLOUD,
      issueId: "10001",
    });
    expect(ok.result.status === "ASSESSED" && ok.result.assessment.verdict).toBe("READY");
    expect(ok.graph.status === "AVAILABLE" && ok.graph.comments[0].content).toContain("12.9 km");
  });

  it("does not call Teamwork Graph for a built-in example, and does not change an issue verdict when the graph fails", async () => {
    const example = (await runAssessment(
      { caseId: "ajaccio" },
      {
        graph: () => {
          throw new Error("Teamwork Graph must not be called for an example");
        },
      },
    )) as { example: boolean; assessment: { verdict: string }; graph?: unknown };
    expect(example.example).toBe(true);
    expect(example.assessment.verdict).toBe("READY");
    expect(example.graph).toBeUndefined();

    const issue = (await runAssessment(
      { issueKey: "LAND-1", context: { cloudId: CLOUD } },
      {
        client: () =>
          fakeJira([issueResponse("LAND-1", { summary: "Ajaccio arrival", description: doc(...AJACCIO_LINES) }, {}, "10001")]),
        now: () => NOW,
        graph: () =>
          graphClient(async () => {
            throw new Error("graph down");
          }),
      },
    )) as { readOnly: boolean; status: string; assessment: { verdict: string }; graph: { status: string; reason: string } };
    expect(issue.readOnly).toBe(true);
    expect(issue.status).toBe("ASSESSED");
    expect(issue.assessment.verdict).toBe("READY");
    expect(issue.graph.status).toBe("UNAVAILABLE");
    expect(issue.graph.reason).toContain("graph down");
  });
});
