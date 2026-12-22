import api from "@forge/api";
import type { JiraClient } from "./jira";

/**
 * Optional, read-only Teamwork Graph context for the current Jira work item.
 *
 * The landfall verdict never depends on this. A missing scope, an empty result, a GraphQL error
 * or an unavailable API must leave the assessment identical to PR #2.
 *
 * Official path: consume curated queries (no raw Cypher, no connector, no persisted-query
 * registration) as the current user.
 * https://developer.atlassian.com/platform/teamwork-graph/curated-queries/
 * https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONFLUENCE_PAGE = /\/wiki\/(?:spaces\/[^/\s]+\/)?pages\/(\d+)/i;
/** How many other project work items may be assessed as landfalls on one panel or Rovo call. */
export const FLEET_ASSESS_CAP = 4;
/** Stop starting further landfall assessments once this budget is spent. */
export const FLEET_ASSESS_BUDGET_MS = 2500;
const PAGE_HYDRATE_CAP = 10;

/** Jira work item ARI, as documented for curated queries and direct object queries. */
export function jiraWorkItemAri(cloudId: string, issueId: string): string | undefined {
  const site = cloudId.trim();
  const id = issueId.trim();
  if (!UUID.test(site)) {
    return undefined;
  }
  if (!/^[0-9]+$/.test(id)) {
    return undefined;
  }
  return `ari:cloud:jira:${site}:issue/${id}`;
}

/** Jira space (project) ARI. https://developer.atlassian.com/platform/teamwork-graph/understanding-aris/ */
export function jiraSpaceAri(cloudId: string, projectId: string): string | undefined {
  const site = cloudId.trim();
  const id = projectId.trim();
  if (!UUID.test(site) || !/^[0-9]+$/.test(id)) {
    return undefined;
  }
  return `ari:cloud:jira:${site}:project/${id}`;
}

/** Confluence page ARI built from a numeric page id. */
export function confluencePageAri(cloudId: string, pageId: string): string | undefined {
  const site = cloudId.trim();
  const id = pageId.trim();
  if (!UUID.test(site) || !/^[0-9]+$/.test(id)) {
    return undefined;
  }
  return `ari:cloud:confluence:${site}:page/${id}`;
}

export interface GraphComment {
  id: string;
  content: string;
  createdAt?: string;
  updatedAt?: string;
  webUrl?: string;
  deleted?: boolean;
  authorName?: string;
  lastEditorName?: string;
}

export interface GraphStopover {
  id: string;
  key?: string;
  issueId?: string;
  summary?: string;
  webUrl?: string;
  /** Fleet verdict for this sibling issue. Context only; never feeds the current verdict. */
  verdict?: string;
}

export interface GraphPage {
  id: string;
  pageId?: string;
  title?: string;
  webUrl?: string;
  creatorName?: string;
}

export interface GraphTeam {
  id: string;
  displayName?: string;
  profileUrl?: string;
}

export interface GraphGoal {
  id: string;
  key?: string;
  name?: string;
  url?: string;
}

export type GraphContext =
  | {
      status: "AVAILABLE";
      comments: GraphComment[];
      truncated: boolean;
      stopovers: GraphStopover[];
      stopoversTruncated: boolean;
      pages: GraphPage[];
      teams: GraphTeam[];
      goals: GraphGoal[];
      notes: string[];
    }
  | { status: "UNAVAILABLE"; reason: string };

/** A Teamwork Graph client reduced to what the app needs, so the logic can be tested without Forge. */
export interface TeamworkGraphClient {
  request(query: string, variables?: Record<string, unknown>): Promise<{ status: number; ok: boolean; body: unknown }>;
}

export interface GraphLookup {
  graph: TeamworkGraphClient;
  cloudId: string;
  issueId: string;
  projectId?: string;
  issueKey?: string;
  /** Optional Jira client used only to discover remote links to Confluence pages. */
  jira?: JiraClient;
}

/**
 * Curated query `jiraWorkItemComments`: comments on a work item, default window the last 30 days,
 * first 25 (the curated-query cap). Starts from the work item; returns comment objects.
 * Scopes: `read:graph:issue:jira` (start), `read:graph:issue-comment:jira` (return),
 * and `read:graph:user:atlassian` for `author` / `lastEditor` display names.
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
          author {
            name
          }
          lastEditor {
            name
          }
        }
      }
    }
    pageInfo {
      hasNextPage
    }
  }
}`;

/**
 * Same comments query without author fields. Used when the user-scope selection fails or
 * returns no comments, so a missing `read:graph:user:atlassian` grant does not hide comments
 * that `read:graph:issue-comment:jira` can still read.
 */
export const ISSUE_COMMENTS_WITHOUT_AUTHOR_QUERY = `query landfallDesk_issueComments($id: ID!) {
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

/**
 * Curated query `jiraSpaceWorkItems`: other work items in the same Jira space (project).
 * Scopes: `read:graph:project:jira` (start) and `read:graph:issue:jira` (return).
 * Selected fields are the published JiraWorkItem object fields (updated 17 Dec 2026):
 * https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/JiraWorkItem/
 * `title` is not in that field list; `summary` is.
 */
export const SPACE_WORK_ITEMS_QUERY = `query landfallDesk_spaceWorkItems($spaceAri: ID!) {
  jiraSpaceWorkItems(spaceAri: $spaceAri, first: 25) {
    edges {
      node {
        ... on JiraWorkItem {
          id
          key
          issueId
          summary
          webUrl
        }
      }
    }
    pageInfo {
      hasNextPage
    }
  }
}`;

/**
 * Curated query `atlassianTeamsBySpace`: teams linked to the Jira space.
 * Scopes: `read:graph:project:jira` (start) and `read:graph:team:atlassian` (return).
 * `displayName` and `profileUrl` are published AtlassianTeam fields (updated 17 Dec 2026):
 * https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/AtlassianTeam/
 */
export const TEAMS_BY_SPACE_QUERY = `query landfallDesk_teamsBySpace($spaceAri: ID!) {
  atlassianTeamsBySpace(spaceAri: $spaceAri, first: 25) {
    edges {
      node {
        ... on AtlassianTeam {
          id
          displayName
          profileUrl
        }
      }
    }
    pageInfo {
      hasNextPage
    }
  }
}`;

/**
 * Curated query `jiraWorkItemGoals`: goals linked to the current work item.
 * Scopes: `read:graph:issue:jira` (start) and `read:graph:goal:atlassian` (return).
 * `key`, `name`, and `url` are published AtlassianGoal fields (updated 17 Dec 2026):
 * https://developer.atlassian.com/platform/teamwork-graph/api-reference/object-types/AtlassianGoal/
 */
export const WORK_ITEM_GOALS_QUERY = `query landfallDesk_workItemGoals($id: ID!) {
  jiraWorkItemGoals(id: $id, first: 25) {
    edges {
      node {
        ... on AtlassianGoal {
          id
          key
          name
          url
        }
      }
    }
    pageInfo {
      hasNextPage
    }
  }
}`;

/**
 * Curated query `confluencePageCreator`: starts from a Confluence page ARI.
 * Used only to name the creator of a page already discovered as documentary evidence.
 * Scopes: `read:graph:page:confluence` (start) and `read:graph:user:atlassian` (return).
 */
export const PAGE_CREATOR_QUERY = `query landfallDesk_pageCreator($id: ID!) {
  confluencePageCreator(id: $id, first: 1) {
    edges {
      node {
        ... on AtlassianUser {
          name
        }
      }
    }
  }
}`;

const UNAVAILABLE = (reason: string): GraphContext => ({ status: "UNAVAILABLE", reason });

const EMPTY_AVAILABLE = {
  comments: [] as GraphComment[],
  truncated: false,
  stopovers: [] as GraphStopover[],
  stopoversTruncated: false,
  pages: [] as GraphPage[],
  teams: [] as GraphTeam[],
  goals: [] as GraphGoal[],
  notes: [] as string[],
};

/**
 * Longest wait for one Teamwork Graph request. Forge stops a panel resolver after 25 seconds, and the
 * panel waits for the graph before it shows the verdict, so a request that never answers must end here.
 */
export const TEAMWORK_GRAPH_TIMEOUT_MS = 3000;

/** The same client, with every request rejected after `TEAMWORK_GRAPH_TIMEOUT_MS`. */
function withTimeout(graph: TeamworkGraphClient): TeamworkGraphClient {
  return {
    async request(query, variables) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          graph.request(query, variables),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new Error(`Teamwork Graph did not answer within ${TEAMWORK_GRAPH_TIMEOUT_MS} ms.`)),
              TEAMWORK_GRAPH_TIMEOUT_MS,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * Reads related comments and optional wider graph context for a work item, as the current user.
 * Never throws, and never waits more than `TEAMWORK_GRAPH_TIMEOUT_MS` for one graph request: timeouts,
 * HTTP errors, GraphQL errors, missing scopes (empty successful results) and malformed payloads become
 * an UNAVAILABLE or empty AVAILABLE context.
 */
export async function loadGraphContext(request?: GraphLookup): Promise<GraphContext> {
  if (!request) {
    return UNAVAILABLE("Teamwork Graph was not called.");
  }
  const lookup: GraphLookup = { ...request, graph: withTimeout(request.graph) };
  const ari = jiraWorkItemAri(lookup.cloudId, lookup.issueId);
  if (!ari) {
    return UNAVAILABLE("The issue ARI could not be built (cloud id and numeric issue id are required).");
  }
  try {
    const comments = await loadComments(lookup.graph, ari);
    if (comments.status === "UNAVAILABLE") {
      return comments;
    }
    const extras = await loadWiderContext(lookup, ari, comments.comments);
    return {
      ...comments,
      ...extras,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Teamwork Graph request failed.";
    return UNAVAILABLE(`${message} The landfall verdict does not depend on it.`);
  }
}

async function loadComments(graph: TeamworkGraphClient, ari: string): Promise<GraphContext> {
  const response = await graph.request(ISSUE_COMMENTS_QUERY, { id: ari });
  if (!response.ok) {
    return UNAVAILABLE(`Teamwork Graph answered HTTP ${response.status}. The landfall verdict does not depend on it.`);
  }
  const withAuthors = parseGraphBody(response.body);
  const needsFallback =
    withAuthors.status === "UNAVAILABLE" || (withAuthors.status === "AVAILABLE" && withAuthors.comments.length === 0);
  if (!needsFallback) {
    return withAuthors;
  }
  try {
    const fallback = await graph.request(ISSUE_COMMENTS_WITHOUT_AUTHOR_QUERY, { id: ari });
    if (!fallback.ok) {
      return withAuthors;
    }
    const withoutAuthors = parseGraphBody(fallback.body);
    if (withoutAuthors.status === "AVAILABLE" && (withAuthors.status === "UNAVAILABLE" || withoutAuthors.comments.length > 0)) {
      return withoutAuthors;
    }
  } catch {
    // Author names are optional. Keep the first comments result when the fallback request fails.
  }
  return withAuthors;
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
      ...EMPTY_AVAILABLE,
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
    ...EMPTY_AVAILABLE,
    comments,
    truncated: record.pageInfo?.hasNextPage === true,
  };
}

async function loadWiderContext(
  lookup: GraphLookup,
  workItemAri: string,
  comments: GraphComment[],
): Promise<Pick<Extract<GraphContext, { status: "AVAILABLE" }>, "stopovers" | "stopoversTruncated" | "pages" | "teams" | "goals" | "notes">> {
  const notes: string[] = [];
  const spaceAri = lookup.projectId ? jiraSpaceAri(lookup.cloudId, lookup.projectId) : undefined;
  if (!lookup.projectId) {
    notes.push("The Jira project id was not available, so sibling stopovers and the responsible team were not requested.");
  } else if (!spaceAri) {
    notes.push("The Jira space ARI could not be built, so sibling stopovers and the responsible team were not requested.");
  }

  const [spaceItems, teams, goals, pages] = await Promise.all([
    spaceAri ? queryConnection(lookup.graph, SPACE_WORK_ITEMS_QUERY, { spaceAri }, "jiraSpaceWorkItems") : Promise.resolve(emptySlice("Sibling stopovers were not requested.")),
    spaceAri ? queryConnection(lookup.graph, TEAMS_BY_SPACE_QUERY, { spaceAri }, "atlassianTeamsBySpace") : Promise.resolve(emptySlice("The responsible team was not requested.")),
    queryConnection(lookup.graph, WORK_ITEM_GOALS_QUERY, { id: workItemAri }, "jiraWorkItemGoals"),
    loadDocumentaryPages(lookup, comments),
  ]);

  if (spaceItems.note) notes.push(spaceItems.note);
  if (teams.note) notes.push(teams.note);
  if (goals.note) notes.push(goals.note);
  if (pages.note) notes.push(pages.note);

  const currentId = lookup.issueId;
  const currentKey = lookup.issueKey?.toUpperCase();
  const stopovers = spaceItems.nodes
    .map(readStopover)
    .filter((item): item is GraphStopover => Boolean(item))
    .filter((item) => item.issueId !== currentId && item.key?.toUpperCase() !== currentKey);

  return {
    stopovers,
    stopoversTruncated: spaceItems.truncated,
    pages: pages.pages,
    teams: teams.nodes.map(readTeam).filter((item): item is GraphTeam => Boolean(item)),
    goals: goals.nodes.map(readGoal).filter((item): item is GraphGoal => Boolean(item)),
    notes,
  };
}

async function loadDocumentaryPages(
  lookup: GraphLookup,
  comments: GraphComment[],
): Promise<{ pages: GraphPage[]; note?: string }> {
  const found = new Map<string, GraphPage>();
  for (const comment of comments) {
    addPagesFromText(found, comment.content, comment.webUrl);
  }
  if (lookup.jira && lookup.issueKey) {
    try {
      const response = await lookup.jira.request(`/rest/api/3/issue/${lookup.issueKey}/remotelink`);
      if (response.ok && Array.isArray(response.body)) {
        for (const entry of response.body) {
          const object = entry && typeof entry === "object" ? (entry as { object?: { url?: unknown; title?: unknown } }).object : undefined;
          const url = typeof object?.url === "string" ? object.url : undefined;
          const title = typeof object?.title === "string" ? object.title : undefined;
          addPagesFromText(found, url, url, title);
        }
      }
    } catch {
      // Remote links are optional documentary evidence. A Jira miss leaves graph pages from comments.
    }
  }
  const pages = [...found.values()].slice(0, PAGE_HYDRATE_CAP);
  if (pages.length === 0) {
    return { pages: [], note: "No linked Confluence page was found on this work item." };
  }
  await Promise.all(
    pages.map(async (page) => {
      const ari = page.pageId ? confluencePageAri(lookup.cloudId, page.pageId) : undefined;
      if (!ari) {
        return;
      }
      page.id = ari;
      const slice = await queryConnection(lookup.graph, PAGE_CREATOR_QUERY, { id: ari }, "confluencePageCreator");
      const creator = slice.nodes.map(readUserName).find((name) => Boolean(name));
      if (creator) {
        page.creatorName = creator;
      }
    }),
  );
  return { pages };
}

function addPagesFromText(found: Map<string, GraphPage>, ...parts: Array<string | undefined>): void {
  const title = parts.length > 2 ? parts[2] : undefined;
  for (const part of parts.slice(0, 2)) {
    if (!part) continue;
    const matches = part.matchAll(new RegExp(CONFLUENCE_PAGE, "gi"));
    for (const match of matches) {
      const pageId = match[1];
      if (!pageId || found.has(pageId)) continue;
      const webUrl = extractUrl(part, match.index ?? 0, match[0].length);
      found.set(pageId, {
        id: pageId,
        pageId,
        title,
        webUrl,
      });
    }
  }
}

/** The URL that contains the matched page path. A nearby URL is not used. */
function extractUrl(text: string, index: number, matchLength: number): string | undefined {
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
    const start = match.index ?? 0;
    const raw = match[0];
    if (start <= index && start + raw.length >= index + matchLength) {
      return raw.replace(/[),.;]+$/g, "");
    }
  }
  return undefined;
}

interface ConnectionSlice {
  nodes: unknown[];
  truncated: boolean;
  note?: string;
}

function emptySlice(note: string): ConnectionSlice {
  return { nodes: [], truncated: false, note };
}

async function queryConnection(
  graph: TeamworkGraphClient,
  query: string,
  variables: Record<string, unknown>,
  field: string,
): Promise<ConnectionSlice> {
  try {
    const response = await graph.request(query, variables);
    if (!response.ok) {
      return emptySlice(`${field} answered HTTP ${response.status}.`);
    }
    return parseConnection(response.body, field);
  } catch (error) {
    const message = error instanceof Error ? error.message : `${field} request failed.`;
    return emptySlice(message);
  }
}

function parseConnection(body: unknown, field: string): ConnectionSlice {
  if (!body || typeof body !== "object") {
    return emptySlice(`${field} returned an empty body.`);
  }
  const payload = body as { data?: unknown; errors?: unknown };
  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    const first = payload.errors[0];
    const message =
      first && typeof first === "object" && typeof (first as { message?: unknown }).message === "string"
        ? (first as { message: string }).message
        : `${field} returned errors.`;
    return emptySlice(message);
  }
  const connection = (payload.data as Record<string, unknown> | undefined)?.[field];
  if (!connection || typeof connection !== "object") {
    return { nodes: [], truncated: false };
  }
  const record = connection as { edges?: unknown; pageInfo?: { hasNextPage?: unknown } };
  const nodes: unknown[] = [];
  if (Array.isArray(record.edges)) {
    for (const edge of record.edges) {
      const node = edge && typeof edge === "object" ? (edge as { node?: unknown }).node : undefined;
      if (node) nodes.push(node);
    }
  }
  return { nodes, truncated: record.pageInfo?.hasNextPage === true };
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
    authorName: readUserName(item.author),
    lastEditorName: readUserName(item.lastEditor),
  };
}

function readUserName(node: unknown): string | undefined {
  if (!node || typeof node !== "object") {
    return undefined;
  }
  const name = (node as { name?: unknown }).name;
  return typeof name === "string" && name.trim() !== "" ? name.trim() : undefined;
}

function readStopover(node: unknown): GraphStopover | undefined {
  if (!node || typeof node !== "object") {
    return undefined;
  }
  const item = node as Record<string, unknown>;
  if (typeof item.id !== "string" || item.id.trim() === "") {
    return undefined;
  }
  return {
    id: item.id,
    key: typeof item.key === "string" ? item.key : undefined,
    issueId: typeof item.issueId === "string" ? item.issueId : undefined,
    summary: typeof item.summary === "string" ? item.summary : undefined,
    webUrl: typeof item.webUrl === "string" ? item.webUrl : undefined,
  };
}

function readTeam(node: unknown): GraphTeam | undefined {
  if (!node || typeof node !== "object") {
    return undefined;
  }
  const item = node as Record<string, unknown>;
  if (typeof item.id !== "string" || item.id.trim() === "") {
    return undefined;
  }
  return {
    id: item.id,
    displayName: typeof item.displayName === "string" ? item.displayName : undefined,
    profileUrl: typeof item.profileUrl === "string" ? item.profileUrl : undefined,
  };
}

function readGoal(node: unknown): GraphGoal | undefined {
  if (!node || typeof node !== "object") {
    return undefined;
  }
  const item = node as Record<string, unknown>;
  if (typeof item.id !== "string" || item.id.trim() === "") {
    return undefined;
  }
  return {
    id: item.id,
    key: typeof item.key === "string" ? item.key : undefined,
    name: typeof item.name === "string" ? item.name : undefined,
    url: typeof item.url === "string" ? item.url : undefined,
  };
}

/**
 * Keeps only other work items that assess as landfalls. The Jira space query returns every work
 * item; items without a landfall verdict are omitted. Assessment stops after `FLEET_ASSESS_CAP`
 * issues or `FLEET_ASSESS_BUDGET_MS`, whichever comes first. The current issue verdict is never
 * rewritten from this list.
 */
export async function attachFleetVerdicts(
  graph: GraphContext,
  currentKey: string | undefined,
  assess: (issueKey: string) => Promise<{ status: string; verdict?: string }>,
  clock: () => number = Date.now,
): Promise<GraphContext> {
  if (graph.status !== "AVAILABLE" || graph.stopovers.length === 0) {
    return graph;
  }
  const current = currentKey?.toUpperCase();
  const started = clock();
  const stopovers: GraphStopover[] = [];
  const notes = [...graph.notes];
  let assessed = 0;
  let omitted = 0;
  let deferred = 0;
  for (const item of graph.stopovers) {
    const key = item.key?.trim();
    if (!key || key.toUpperCase() === current) {
      continue;
    }
    if (assessed >= FLEET_ASSESS_CAP || clock() - started >= FLEET_ASSESS_BUDGET_MS) {
      deferred += 1;
      continue;
    }
    assessed += 1;
    try {
      const result = await assess(key);
      if (result.status === "ASSESSED" && result.verdict) {
        stopovers.push({ ...item, verdict: result.verdict });
      } else {
        omitted += 1;
      }
    } catch {
      omitted += 1;
    }
  }
  if (omitted > 0) {
    notes.push(
      `${omitted} other project work items had no landfall verdict and are not listed as stopovers.`,
    );
  }
  if (deferred > 0) {
    notes.push(
      `${deferred} other project work items were not assessed (limit: ${FLEET_ASSESS_CAP} issues or ${FLEET_ASSESS_BUDGET_MS} ms).`,
    );
  }
  return {
    ...graph,
    stopovers,
    stopoversTruncated: graph.stopoversTruncated || deferred > 0,
    notes,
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
