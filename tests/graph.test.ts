import { describe, expect, it } from "vitest";
import {
  FLEET_ASSESS_BUDGET_MS,
  FLEET_ASSESS_CAP,
  ISSUE_COMMENTS_QUERY,
  ISSUE_COMMENTS_WITHOUT_AUTHOR_QUERY,
  PAGE_CREATOR_QUERY,
  SPACE_WORK_ITEMS_QUERY,
  TEAMS_BY_SPACE_QUERY,
  WORK_ITEM_GOALS_QUERY,
  attachFleetVerdicts,
  confluencePageAri,
  jiraSpaceAri,
  jiraWorkItemAri,
  loadGraphContext,
  parseGraphBody,
  type GraphContext,
  type TeamworkGraphClient,
} from "../src/graph";
import { assessmentDate } from "../src/domain/evaluator";
import { loadPanel } from "../src/panel";
import { runAssessment } from "../src/rovo";
import { doc, fakeJira, issueResponse } from "./fake-jira";

const NOW = assessmentDate("2026-12-06");
const CLOUD = "a436116f-02ce-4520-8fbb-7301462a1674";
const PROJECT = "10000";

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
            author: { name: "Ada Lovelace" },
            lastEditor: { name: "Ada Lovelace" },
          },
        },
      ],
      pageInfo: { hasNextPage: false },
    },
  },
};

const EMPTY_AVAILABLE: Extract<GraphContext, { status: "AVAILABLE" }> = {
  status: "AVAILABLE",
  comments: [],
  truncated: false,
  stopovers: [],
  stopoversTruncated: false,
  pages: [],
  teams: [],
  goals: [],
  notes: [],
};

function connection(field: string, nodes: unknown[], hasNextPage = false) {
  return {
    data: {
      [field]: {
        edges: nodes.map((node) => ({ node })),
        pageInfo: { hasNextPage },
      },
    },
  };
}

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

describe("space and Confluence ARIs", () => {
  it("builds the documented Jira project and Confluence page ARIs", () => {
    expect(jiraSpaceAri(CLOUD, PROJECT)).toBe(`ari:cloud:jira:${CLOUD}:project/${PROJECT}`);
    expect(confluencePageAri(CLOUD, "4242")).toBe(`ari:cloud:confluence:${CLOUD}:page/4242`);
  });

  it("rejects a missing or non-numeric project or page id", () => {
    expect(jiraSpaceAri(CLOUD, "LAND")).toBeUndefined();
    expect(confluencePageAri("not-a-uuid", "4242")).toBeUndefined();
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
      expect(result.comments[0]).toMatchObject({
        content: "The official record is 12.9 km away.",
        authorName: "Ada Lovelace",
        lastEditorName: "Ada Lovelace",
      });
      expect(result.truncated).toBe(true);
    }
  });

  it("treats a successful empty payload as available with no comments (missing scope fails closed)", () => {
    expect(parseGraphBody({ data: {} })).toEqual(EMPTY_AVAILABLE);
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
  it("sends the curated comments query with author names and the work-item ARI", async () => {
    const calls: Array<{ query: string; variables?: Record<string, unknown> }> = [];
    const graph = graphClient(async (query, variables) => {
      calls.push({ query, variables });
      if (query === ISSUE_COMMENTS_QUERY) {
        return { status: 200, ok: true, body: COMMENT_BODY };
      }
      return { status: 200, ok: true, body: { data: {} } };
    });
    const result = await loadGraphContext({ graph, cloudId: CLOUD, issueId: "10001" });
    expect(result.status).toBe("AVAILABLE");
    if (result.status === "AVAILABLE") {
      expect(result.comments[0].authorName).toBe("Ada Lovelace");
      expect(result.notes.some((note) => note.includes("project id"))).toBe(true);
    }
    expect(calls[0].variables).toEqual({ id: `ari:cloud:jira:${CLOUD}:issue/10001` });
    expect(calls[0].query).toBe(ISSUE_COMMENTS_QUERY);
    expect(ISSUE_COMMENTS_QUERY).toContain("jiraWorkItemComments");
    expect(ISSUE_COMMENTS_QUERY).toMatch(/\bauthor\b/);
    expect(ISSUE_COMMENTS_QUERY).toMatch(/\blastEditor\b/);
    expect(calls.some((call) => call.query === WORK_ITEM_GOALS_QUERY)).toBe(true);
    expect(calls.some((call) => call.query === SPACE_WORK_ITEMS_QUERY)).toBe(false);
  });

  it("selects only published object fields for work items, teams, and goals", () => {
    // Object type pages updated 17 Dec 2026. `title` is not a JiraWorkItem field; `summary` is.
    expect(SPACE_WORK_ITEMS_QUERY).toContain("key");
    expect(SPACE_WORK_ITEMS_QUERY).toContain("issueId");
    expect(SPACE_WORK_ITEMS_QUERY).toContain("summary");
    expect(SPACE_WORK_ITEMS_QUERY).toContain("webUrl");
    expect(SPACE_WORK_ITEMS_QUERY).not.toMatch(/\btitle\b/);
    expect(TEAMS_BY_SPACE_QUERY).toContain("displayName");
    expect(TEAMS_BY_SPACE_QUERY).toContain("profileUrl");
    expect(WORK_ITEM_GOALS_QUERY).toContain("key");
    expect(WORK_ITEM_GOALS_QUERY).toContain("name");
    expect(WORK_ITEM_GOALS_QUERY).toContain("url");
  });

  it("retries comments without author fields when the user-scope selection returns none", async () => {
    const calls: string[] = [];
    const graph = graphClient(async (query) => {
      calls.push(query);
      if (query === ISSUE_COMMENTS_QUERY) {
        return { status: 200, ok: true, body: { data: {} } };
      }
      if (query === ISSUE_COMMENTS_WITHOUT_AUTHOR_QUERY) {
        return {
          status: 200,
          ok: true,
          body: {
            data: {
              jiraWorkItemComments: {
                edges: [
                  {
                    node: {
                      id: "ari:cloud:jira:site:comment/1",
                      content: "The official record is 12.9 km away.",
                      deleted: false,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false },
              },
            },
          },
        };
      }
      return { status: 200, ok: true, body: { data: {} } };
    });
    const result = await loadGraphContext({ graph, cloudId: CLOUD, issueId: "10001" });
    expect(result.status === "AVAILABLE" && result.comments[0].content).toContain("12.9 km");
    expect(calls).toContain(ISSUE_COMMENTS_WITHOUT_AUTHOR_QUERY);
  });

  it("loads sibling stopovers, teams, goals and a linked Confluence page when those queries succeed", async () => {
    const graph = graphClient(async (query) => {
      if (query === ISSUE_COMMENTS_QUERY) {
        return {
          status: 200,
          ok: true,
          body: {
            data: {
              jiraWorkItemComments: {
                edges: [
                  {
                    node: {
                      id: "c1",
                      content:
                        "Unrelated https://evil.example/not-a-page then https://example.atlassian.net/wiki/spaces/SEA/pages/4242/Pilot-book.",
                      deleted: false,
                    },
                  },
                ],
                pageInfo: { hasNextPage: false },
              },
            },
          },
        };
      }
      if (query === SPACE_WORK_ITEMS_QUERY) {
        return {
          status: 200,
          ok: true,
          body: connection("jiraSpaceWorkItems", [
            { id: `ari:cloud:jira:${CLOUD}:issue/10001`, key: "LAND-1", issueId: "10001", summary: "Current" },
            { id: `ari:cloud:jira:${CLOUD}:issue/10002`, key: "LAND-2", issueId: "10002", summary: "Marigot arrival" },
          ]),
        };
      }
      if (query === TEAMS_BY_SPACE_QUERY) {
        return {
          status: 200,
          ok: true,
          body: connection("atlassianTeamsBySpace", [
            { id: "ari:cloud:identity::team/1", displayName: "Bridge watch", profileUrl: "https://example.atlassian.net/people/team/1" },
          ]),
        };
      }
      if (query === WORK_ITEM_GOALS_QUERY) {
        return {
          status: 200,
          ok: true,
          body: connection("jiraWorkItemGoals", [
            { id: "ari:cloud:townsquare:site:goal/1", key: "GOAL-1", name: "Safe landfalls", url: "https://example.atlassian.net/goal/1" },
          ]),
        };
      }
      if (query === PAGE_CREATOR_QUERY) {
        return { status: 200, ok: true, body: connection("confluencePageCreator", [{ name: "Grace Hopper" }]) };
      }
      return { status: 200, ok: true, body: { data: {} } };
    });
    const result = await loadGraphContext({
      graph,
      cloudId: CLOUD,
      issueId: "10001",
      projectId: PROJECT,
      issueKey: "LAND-1",
    });
    expect(result.status).toBe("AVAILABLE");
    if (result.status === "AVAILABLE") {
      expect(result.stopovers.map((item) => item.key)).toEqual(["LAND-2"]);
      expect(result.teams[0].displayName).toBe("Bridge watch");
      expect(result.goals[0].name).toBe("Safe landfalls");
      expect(result.pages[0]).toMatchObject({
        pageId: "4242",
        creatorName: "Grace Hopper",
        webUrl: "https://example.atlassian.net/wiki/spaces/SEA/pages/4242/Pilot-book",
      });
      expect(result.pages[0].webUrl).not.toContain("evil.example");
    }
  });

  it("keeps comments available when sibling, team, goal or page queries fail", async () => {
    const graph = graphClient(async (query) => {
      if (query === ISSUE_COMMENTS_QUERY) {
        return { status: 200, ok: true, body: COMMENT_BODY };
      }
      return { status: 503, ok: false, body: null };
    });
    const result = await loadGraphContext({
      graph,
      cloudId: CLOUD,
      issueId: "10001",
      projectId: PROJECT,
      issueKey: "LAND-1",
    });
    expect(result.status).toBe("AVAILABLE");
    if (result.status === "AVAILABLE") {
      expect(result.comments).toHaveLength(1);
      expect(result.stopovers).toEqual([]);
      expect(result.teams).toEqual([]);
      expect(result.goals).toEqual([]);
      expect(result.notes.length).toBeGreaterThan(0);
    }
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

describe("attachFleetVerdicts", () => {
  it("lists only assessed landfalls and never rewrites the current issue", async () => {
    const graph: GraphContext = {
      ...EMPTY_AVAILABLE,
      stopovers: [
        { id: "a", key: "LAND-1", summary: "Current" },
        { id: "b", key: "LAND-2", summary: "Sibling" },
        { id: "c", key: "LAND-3", summary: "Not a landfall" },
      ],
    };
    const assessed: string[] = [];
    const result = await attachFleetVerdicts(graph, "LAND-1", async (key) => {
      assessed.push(key);
      if (key === "LAND-3") return { status: "INCOMPLETE" };
      return { status: "ASSESSED", verdict: "BLOCKED" };
    });
    expect(assessed).toEqual(["LAND-2", "LAND-3"]);
    expect(result.status === "AVAILABLE" && result.stopovers).toEqual([
      { id: "b", key: "LAND-2", summary: "Sibling", verdict: "BLOCKED" },
    ]);
    expect(result.status === "AVAILABLE" && result.notes.join(" ")).toContain("no landfall verdict");
  });

  it("stops assessing once the fleet time budget is spent", async () => {
    const graph: GraphContext = {
      ...EMPTY_AVAILABLE,
      stopovers: [
        { id: "b", key: "LAND-2", summary: "First" },
        { id: "c", key: "LAND-3", summary: "Second" },
      ],
    };
    const times = [0, 0, FLEET_ASSESS_BUDGET_MS];
    let tick = 0;
    const assessed: string[] = [];
    const result = await attachFleetVerdicts(
      graph,
      "LAND-1",
      async (key) => {
        assessed.push(key);
        return { status: "ASSESSED", verdict: "READY" };
      },
      () => times[Math.min(tick++, times.length - 1)],
    );
    expect(FLEET_ASSESS_CAP).toBe(4);
    expect(assessed).toEqual(["LAND-2"]);
    expect(result.status === "AVAILABLE" && result.stopovers.map((item) => item.key)).toEqual(["LAND-2"]);
    expect(result.status === "AVAILABLE" && result.notes.join(" ")).toContain("were not assessed");
    expect(result.status === "AVAILABLE" && result.stopoversTruncated).toBe(true);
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
      graph: graphClient(async (query) => {
        if (query === ISSUE_COMMENTS_QUERY || query === ISSUE_COMMENTS_WITHOUT_AUTHOR_QUERY) {
          return { status: 200, ok: true, body: COMMENT_BODY };
        }
        return { status: 200, ok: true, body: { data: {} } };
      }),
      cloudId: CLOUD,
      issueId: "10001",
    });
    expect(ok.result.status === "ASSESSED" && ok.result.assessment.verdict).toBe("READY");
    expect(ok.graph.status === "AVAILABLE" && ok.graph.comments[0].content).toContain("12.9 km");
  });

  it("does not change the current verdict when a sibling stopover is BLOCKED", async () => {
    const jira = fakeJira([
      issueResponse(
        "LAND-1",
        { summary: "Ajaccio arrival", project: { id: PROJECT, key: "LAND" }, description: doc(...AJACCIO_LINES) },
        {},
        "10001",
      ),
      issueResponse(
        "LAND-2",
        {
          summary: "Marigot arrival",
          project: { id: PROJECT, key: "LAND" },
          description: doc(
            "Stop latitude: 18.0829",
            "Stop longitude: -63.0922",
            "Stop zone MRGID: 8495",
            "Record latitude: 18.1990",
            "Record longitude: -63.0922",
            "Record zone MRGID: 8412",
            "Record extracted at: 2026-08-26T11:14:21Z",
            "Record validated: yes",
          ),
        },
        {},
        "10002",
      ),
    ]);
    const panel = await loadPanel(jira, "LAND-1", NOW, {
      graph: graphClient(async (query) => {
        if (query === ISSUE_COMMENTS_QUERY) {
          return { status: 200, ok: true, body: COMMENT_BODY };
        }
        if (query === SPACE_WORK_ITEMS_QUERY) {
          return {
            status: 200,
            ok: true,
            body: connection("jiraSpaceWorkItems", [
              { id: `ari:cloud:jira:${CLOUD}:issue/10002`, key: "LAND-2", issueId: "10002", summary: "Marigot arrival" },
            ]),
          };
        }
        return { status: 200, ok: true, body: { data: {} } };
      }),
      cloudId: CLOUD,
      issueId: "10001",
    });
    expect(panel.result.status === "ASSESSED" && panel.result.assessment.verdict).toBe("READY");
    expect(panel.graph.status === "AVAILABLE" && panel.graph.stopovers[0]).toMatchObject({
      key: "LAND-2",
      verdict: "BLOCKED",
    });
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
