import api, { assumeTrustedRoute, type RequestProductMethod } from "@forge/api";

export interface IssueTypeInfo {
  id: string;
  name: string;
  subtask: boolean;
  hierarchyLevel?: number;
}

export interface CreatedIssue {
  id: string;
  key: string;
}

export function adf(text: string): { type: "doc"; version: 1; content: unknown[] } {
  return {
    type: "doc",
    version: 1,
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text }],
      },
    ],
  };
}

export function assertProjectKey(projectKey: string): string {
  const key = projectKey.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) {
    throw new Error("projectKey must be a Jira project key.");
  }
  return key;
}

export function assertIssueId(issueId: string): string {
  if (!/^[0-9]+$/.test(issueId)) {
    throw new Error("issueId must be a numeric Jira id.");
  }
  return issueId;
}

/** A Jira issue key (LAND-12) or a numeric issue id. Returned upper-cased for a key. */
export function assertIssueRef(ref: string): string {
  const trimmed = ref.trim();
  if (/^[0-9]+$/.test(trimmed)) {
    return trimmed;
  }
  const key = trimmed.toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,9}-[0-9]+$/.test(key)) {
    throw new Error("issue must be a Jira issue key such as LAND-12, or a numeric issue id.");
  }
  return key;
}

export function assertLabel(label: string): string {
  if (!/^[a-z0-9-]+$/.test(label)) {
    throw new Error("label must contain only lowercase letters, digits and hyphens.");
  }
  return label;
}

/** A Jira REST client reduced to what the app needs, so the logic can be tested without Forge. */
export interface JiraClient {
  request(path: string, init?: { method?: string; body?: unknown }): Promise<JiraResponse>;
}

export interface JiraResponse {
  status: number;
  ok: boolean;
  body: unknown;
}

function clientFor(requestJira: RequestProductMethod): JiraClient {
  return {
    async request(path, init) {
      const response = await requestJira(assumeTrustedRoute(path), {
        method: init?.method ?? "GET",
        headers: {
          Accept: "application/json",
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
        },
        body: init?.body ? JSON.stringify(init.body) : undefined,
      });
      const text = await response.text();
      return { status: response.status, ok: response.ok, body: text ? safeJson(text) : null };
    },
  };
}

/** Runs as the app. Used only by the seed function. */
export function asAppClient(): JiraClient {
  return clientFor(api.asApp().requestJira);
}

/** Runs as the person using the app, so Jira permissions of that person apply. */
export function asUserClient(): JiraClient {
  return clientFor(api.asUser().requestJira);
}

/** Calls Jira and throws on a non-2xx response. */
export async function jira(
  client: JiraClient,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<unknown> {
  const response = await client.request(path, init);
  if (!response.ok) {
    const parsed = response.body;
    const detail = typeof parsed === "string" ? parsed : JSON.stringify(parsed);
    throw new Error(
      `Jira ${response.status} on ${init?.method ?? "GET"} ${path}: ${detail.slice(0, 500)}`,
    );
  }
  return response.body;
}

export async function listIssueTypes(
  client: JiraClient,
  projectKey: string,
): Promise<IssueTypeInfo[]> {
  const payload = await jira(
    client,
    `/rest/api/3/issue/createmeta/${assertProjectKey(projectKey)}/issuetypes?maxResults=50`,
  );
  const record = payload as { issueTypes?: IssueTypeInfo[]; values?: IssueTypeInfo[] };
  return record.issueTypes ?? record.values ?? [];
}

export function chooseStandardType(types: IssueTypeInfo[]): IssueTypeInfo | undefined {
  return (
    types.find((type) => !type.subtask && type.name.toLowerCase() === "task") ??
    types.find((type) => !type.subtask && (type.hierarchyLevel ?? 0) === 0)
  );
}

export function chooseSubtaskType(types: IssueTypeInfo[]): IssueTypeInfo | undefined {
  return (
    types.find((type) => type.subtask && /sub-?task/i.test(type.name)) ??
    types.find((type) => type.subtask)
  );
}

export async function findLabeledIssue(
  client: JiraClient,
  projectKey: string,
  label: string,
): Promise<CreatedIssue | undefined> {
  const key = assertProjectKey(projectKey);
  const safeLabel = assertLabel(label);
  const payload = await jira(client, "/rest/api/3/search/jql", {
    method: "POST",
    body: {
      jql: `project = ${key} AND labels = ${safeLabel} ORDER BY created ASC`,
      maxResults: 1,
      fields: ["summary"],
    },
  });
  const issues = (payload as { issues?: CreatedIssue[] }).issues ?? [];
  return issues[0];
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
