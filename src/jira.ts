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

export function assertLabel(label: string): string {
  if (!/^[a-z0-9-]+$/.test(label)) {
    throw new Error("label must contain only lowercase letters, digits and hyphens.");
  }
  return label;
}

export function asAppClient(): RequestProductMethod {
  return api.asApp().requestJira;
}

export function asUserClient(): RequestProductMethod {
  return api.asUser().requestJira;
}

export async function jira(
  client: RequestProductMethod,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<unknown> {
  const response = await client(assumeTrustedRoute(path), {
    method: init?.method ?? "GET",
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await response.text();
  const parsed = text ? safeJson(text) : null;
  if (!response.ok) {
    const detail = typeof parsed === "string" ? parsed : JSON.stringify(parsed);
    throw new Error(
      `Jira ${response.status} on ${init?.method ?? "GET"} ${path}: ${detail.slice(0, 500)}`,
    );
  }
  return parsed;
}

export async function listIssueTypes(
  client: RequestProductMethod,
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
  client: RequestProductMethod,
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
