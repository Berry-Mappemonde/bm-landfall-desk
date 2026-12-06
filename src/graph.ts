import api from "@forge/api";

/**
 * Optional, read-only Teamwork Graph context for the current Jira work item.
 *
 * The landfall verdict never depends on this. A missing scope, an empty result, a GraphQL error
 * or an unavailable API must leave the assessment identical to PR #2.
 *
 * Official path: consume a curated query (no raw Cypher, no connector, no persisted-query
 * registration) as the current user.
 * https://developer.atlassian.com/platform/teamwork-graph/curated-queries/
 * https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/
 */

/** Jira work item ARI, as documented for curated queries and direct object queries. */
export function jiraWorkItemAri(cloudId: string, issueId: string): string | undefined {
  const site = cloudId.trim();
  const id = issueId.trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(site)) {
    return undefined;
  }
  if (!/^[0-9]+$/.test(id)) {
    return undefined;
  }
  return `ari:cloud:jira:${site}:issue/${id}`;
}

export interface GraphComment {
  id: string;
  content: string;
  createdAt?: string;
  updatedAt?: string;
  webUrl?: string;
  deleted?: boolean;
}

export type GraphContext =
  | { status: "AVAILABLE"; comments: GraphComment[]; truncated: boolean }
  | { status: "UNAVAILABLE"; reason: string };

/** A Teamwork Graph client reduced to what the app needs, so the logic can be tested without Forge. */
export interface TeamworkGraphClient {
  request(query: string, variables?: Record<string, unknown>): Promise<{ status: number; ok: boolean; body: unknown }>;
}

export interface GraphLookup {
  graph: TeamworkGraphClient;
  cloudId: string;
  issueId: string;
}

/**
 * Curated query `jiraWorkItemComments`: comments on a work item, default window the last 30 days,
 * first 25 (the curated-query cap). Starts from the work item; returns comment objects.
 * Scopes: `read:graph:issue:jira` (start) and `read:graph:issue-comment:jira` (return).
 * Author and lastEditor are not requested, so `read:graph:user:atlassian` is not needed.
 */
export const ISSUE_COMMENTS_QUERY = `query landfallDesk_issueComments($id: ID!) {
  jiraWorkItemComments(id: $id, first: 25) {
    edges {
      node {
        ... on JiraWorkItemComment {
          id
          content
          createdAt
          updatedAt
          webUrl
          deleted
        }
      }
    }
    pageInfo {
      hasNextPage
    }
  }
}`;

const UNAVAILABLE = (reason: string): GraphContext => ({ status: "UNAVAILABLE", reason });

/**
 * Reads related comments for a work item from the Teamwork Graph API, as the current user.
 * Never throws: HTTP errors, GraphQL errors, missing scopes (empty successful results) and
 * malformed payloads become an UNAVAILABLE or empty AVAILABLE context.
 */
export async function loadGraphContext(lookup?: GraphLookup): Promise<GraphContext> {
  if (!lookup) {
    return UNAVAILABLE("Teamwork Graph was not called.");
  }
  const ari = jiraWorkItemAri(lookup.cloudId, lookup.issueId);
  if (!ari) {
    return UNAVAILABLE("The issue ARI could not be built (cloud id and numeric issue id are required).");
  }
  try {
    const response = await lookup.graph.request(ISSUE_COMMENTS_QUERY, { id: ari });
    if (!response.ok) {
      return UNAVAILABLE(`Teamwork Graph answered HTTP ${response.status}. The landfall verdict does not depend on it.`);
    }
    return parseGraphBody(response.body);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Teamwork Graph request failed.";
    return UNAVAILABLE(`${message} The landfall verdict does not depend on it.`);
  }
}

export function parseGraphBody(body: unknown): GraphContext {
  if (!body || typeof body !== "object") {
    return UNAVAILABLE("Teamwork Graph returned an empty body. The landfall verdict does not depend on it.");
  }
  const payload = body as { data?: unknown; errors?: unknown };
  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    const first = payload.errors[0];
    const message =
      first && typeof first === "object" && typeof (first as { message?: unknown }).message === "string"
        ? (first as { message: string }).message
        : "Teamwork Graph returned errors.";
    return UNAVAILABLE(`${message} The landfall verdict does not depend on it.`);
  }
  const connection = (payload.data as { jiraWorkItemComments?: unknown } | undefined)?.jiraWorkItemComments;
  if (!connection || typeof connection !== "object") {
    // A successful query with no connection can mean a missing or declined scope (the API fails closed
    // and returns empty results without an error).
    // https://developer.atlassian.com/platform/teamwork-graph/scopes/#what-happens-when-a-scope-is-missing
    return {
      status: "AVAILABLE",
      comments: [],
      truncated: false,
    };
  }
  const record = connection as { edges?: unknown; pageInfo?: { hasNextPage?: unknown } };
  const comments: GraphComment[] = [];
  if (Array.isArray(record.edges)) {
    for (const edge of record.edges) {
      const node = edge && typeof edge === "object" ? (edge as { node?: unknown }).node : undefined;
      const comment = readComment(node);
      if (comment) {
        comments.push(comment);
      }
    }
  }
  return {
    status: "AVAILABLE",
    comments,
    truncated: record.pageInfo?.hasNextPage === true,
  };
}

function readComment(node: unknown): GraphComment | undefined {
  if (!node || typeof node !== "object") {
    return undefined;
  }
  const item = node as Record<string, unknown>;
  if (typeof item.id !== "string" || item.id.trim() === "") {
    return undefined;
  }
  return {
    id: item.id,
    content: typeof item.content === "string" ? item.content : "",
    createdAt: typeof item.createdAt === "string" ? item.createdAt : undefined,
    updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : undefined,
    webUrl: typeof item.webUrl === "string" ? item.webUrl : undefined,
    deleted: typeof item.deleted === "boolean" ? item.deleted : undefined,
  };
}

/** Runs as the person using the app. Forge apps cannot call Teamwork Graph as the app. */
export function asUserGraph(): TeamworkGraphClient {
  return {
    async request(query, variables) {
      const response = await api.asUser().requestTeamworkGraph(query, variables);
      const text = await response.text();
      return { status: response.status, ok: response.ok, body: text ? safeJson(text) : null };
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
