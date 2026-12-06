import type { JiraClient, JiraResponse } from "../src/jira";

export interface RecordedCall {
  method: string;
  path: string;
  body?: unknown;
}

type Handler = (call: RecordedCall) => Partial<JiraResponse> | undefined;

/** A Jira client that answers from a table and records every call, so no Forge runtime is needed. */
export function fakeJira(handlers: Handler[]): JiraClient & { calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  return {
    calls,
    async request(path, init) {
      const call: RecordedCall = { method: init?.method ?? "GET", path, body: init?.body };
      calls.push(call);
      for (const handler of handlers) {
        const answer = handler(call);
        if (answer) {
          const status = answer.status ?? 200;
          return { status, ok: status >= 200 && status < 300, body: answer.body ?? null };
        }
      }
      return { status: 404, ok: false, body: { errorMessages: ["not found"] } };
    },
  };
}

export function issueResponse(
  key: string,
  fields: Record<string, unknown>,
  names: Record<string, string> = {},
  id = "10001",
): Handler {
  return (call) =>
    call.method === "GET" &&
    (call.path.startsWith(`/rest/api/3/issue/${key}?`) || call.path.startsWith(`/rest/api/3/issue/${id}?`))
      ? { status: 200, body: { id, key, fields, names } }
      : undefined;
}

export function propertyResponse(key: string, value: unknown): Handler {
  return (call) =>
    call.method === "GET" && call.path.endsWith(`/${key}/properties/bm.landfall.evidence`)
      ? { status: 200, body: { key: "bm.landfall.evidence", value } }
      : undefined;
}

export const para = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
export const doc = (...lines: string[]) => ({ type: "doc", version: 1, content: lines.map(para) });
