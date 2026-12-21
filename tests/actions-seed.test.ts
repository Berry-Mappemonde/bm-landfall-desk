import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRecommendedSubtask, type SubtaskRecord } from "../src/actions";
import { assessmentDate } from "../src/domain/evaluator";
import { exampleInputs } from "../src/domain/cases";
import { fieldsFromDescription } from "../src/domain/evidence";
import { adfToText } from "../src/domain/evidence";
import { doc, fakeJira, issueResponse, type RecordedCall } from "./fake-jira";

const NOW = assessmentDate("2026-12-06");

const kvStore = new Map<string, unknown>();
let appClient: ReturnType<typeof fakeJira>;

vi.mock("@forge/kvs", () => ({
  kvs: {
    get: async (key: string) => kvStore.get(key),
    set: async (key: string, value: unknown) => {
      kvStore.set(key, value);
    },
  },
}));

vi.mock("../src/jira", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/jira")>();
  return { ...original, asAppClient: () => appClient };
});

const MARIGOT = [
  "Stop latitude: 18.0829",
  "Stop longitude: -63.0922",
  "Stop zone MRGID: 8495",
  "Record latitude: 18.1993278",
  "Record longitude: -63.0948151",
  "Record zone MRGID: 8412",
  "Record extracted at: 2026-08-26T10:43:01Z",
  "Record validated: yes",
];

function subtaskClient(lines: string[], summary = "Marigot arrival") {
  let created = 0;
  return fakeJira([
    issueResponse(
      "LAND-20",
      { summary, project: { key: "LAND" }, description: doc(...lines) },
      {},
      "20020",
    ),
    (call) =>
      call.path.startsWith("/rest/api/3/issue/createmeta/LAND/issuetypes")
        ? { body: { issueTypes: [{ id: "1", name: "Task", subtask: false }, { id: "2", name: "Sub-task", subtask: true }] } }
        : undefined,
    (call) => {
      if (call.method === "POST" && call.path === "/rest/api/3/issue") {
        created += 1;
        return { status: 201, body: { id: String(20020 + created), key: `LAND-${20 + created}` } };
      }
      return undefined;
    },
  ]);
}

describe("createRecommendedSubtask", () => {
  it("recomputes the verdict from the issue, creates one subtask, and is idempotent", async () => {
    const store = new Map<string, SubtaskRecord>();
    const deps = {
      client: subtaskClient(MARIGOT),
      store: { get: async (key: string) => store.get(key), set: async (key: string, value: SubtaskRecord) => void store.set(key, value) },
      now: () => NOW,
    };
    const first = await createRecommendedSubtask({ parentIssueId: "20020" }, deps);
    expect(first.created).toBe(true);
    expect(first.record).toMatchObject({ issueKey: "LAND-21", verdict: "BLOCKED", parentIssueId: "20020" });
    expect(first.record.idempotencyKey).toBe("bm.landfall.subtask.20020.blocked");
    expect(first.createdRecords.map((record) => record.issueKey)).toEqual(["LAND-21"]);
    expect(first.existingRecords).toEqual([]);
    expect(first.humanVerification).toBeUndefined();

    const post = deps.client.calls.find((call: RecordedCall) => call.method === "POST");
    const fields = (post?.body as { fields: { summary: string; parent: { id: string }; issuetype: { id: string } } }).fields;
    expect(fields.summary).toBe("[Landfall BLOCKED] Marigot arrival");
    expect(fields.parent).toEqual({ id: "20020" });
    expect(fields.issuetype).toEqual({ id: "2" });

    const second = await createRecommendedSubtask({ parentIssueId: "20020" }, deps);
    expect(second.created).toBe(false);
    expect(second.existingRecords.map((record) => record.issueKey)).toEqual(["LAND-21"]);
    expect(deps.client.calls.filter((call: RecordedCall) => call.method === "POST")).toHaveLength(1);
  });

  it("refuses a READY verdict and incomplete evidence", async () => {
    const ready = [
      "Stop latitude: 41.9192",
      "Stop longitude: 8.7386",
      "Stop zone MRGID: 5677",
      "Record latitude: 41.9263991",
      "Record longitude: 8.7376029",
      "Record zone MRGID: 5677",
      "Record extracted at: 2026-08-26T11:14:21Z",
      "Record validated: yes",
    ];
    const store = { get: async () => undefined, set: async () => undefined };
    await expect(createRecommendedSubtask({ parentIssueId: "20020" }, { client: subtaskClient(ready), store, now: () => NOW })).rejects.toThrow(
      "READY",
    );
    await expect(createRecommendedSubtask({ parentIssueId: "20020" }, { client: subtaskClient([]), store, now: () => NOW })).rejects.toThrow(
      "incomplete",
    );
    await expect(createRecommendedSubtask({ parentIssueId: "not-an-id" }, { client: subtaskClient([]), store })).rejects.toThrow("numeric");
  });

  it("creates no subtask for a READY issue, even when the AIS or live position is muted", async () => {
    const readyMuted = [
      "Stop latitude: 41.9192",
      "Stop longitude: 8.7386",
      "Stop zone MRGID: 5677",
      "Record latitude: 41.9263991",
      "Record longitude: 8.7376029",
      "Record zone MRGID: 5677",
      "Record extracted at: 2026-08-26T11:14:21Z",
      "Record validated: yes",
      "AIS or live position state: muted",
    ];
    const store = { get: async () => undefined, set: async () => undefined };
    const client = subtaskClient(readyMuted, "Ajaccio arrival");
    await expect(createRecommendedSubtask({ parentIssueId: "20020" }, { client, store, now: () => NOW })).rejects.toThrow("READY");
    expect(client.calls.filter((call: RecordedCall) => call.method === "POST")).toHaveLength(0);
  });

  it("still refuses a READY issue whose AIS or live position is live", async () => {
    const readyLive = [
      "Stop latitude: 41.9192",
      "Stop longitude: 8.7386",
      "Stop zone MRGID: 5677",
      "Record latitude: 41.9263991",
      "Record longitude: 8.7376029",
      "Record zone MRGID: 5677",
      "Record extracted at: 2026-08-26T11:14:21Z",
      "Record validated: yes",
      "AIS or live position state: live",
      "AIS or live position last reading at: 2026-12-05T22:00:00Z",
    ];
    const store = { get: async () => undefined, set: async () => undefined };
    const client = subtaskClient(readyLive, "Ajaccio arrival");
    await expect(createRecommendedSubtask({ parentIssueId: "20020" }, { client, store, now: () => NOW })).rejects.toThrow("READY");
    expect(client.calls.filter((call: RecordedCall) => call.method === "POST")).toHaveLength(0);
  });

  it("creates only the verdict subtask for a BLOCKED issue", async () => {
    const store = new Map<string, SubtaskRecord>();
    const client = subtaskClient(MARIGOT);
    const created = await createRecommendedSubtask(
      { parentIssueId: "20020" },
      {
        client,
        store: { get: async (key: string) => store.get(key), set: async (key: string, value: SubtaskRecord) => void store.set(key, value) },
        now: () => NOW,
      },
    );
    expect(created.created).toBe(true);
    expect(created.record.idempotencyKey).toBe("bm.landfall.subtask.20020.blocked");
    expect([...store.keys()]).toEqual(["bm.landfall.subtask.20020.blocked"]);
    expect(client.calls.filter((call: RecordedCall) => call.method === "POST")).toHaveLength(1);
  });

  it("creates the verdict subtask and the human-verification subtask when a BLOCKED issue has a muted AIS or live position", async () => {
    const store = new Map<string, SubtaskRecord>();
    const client = subtaskClient([...MARIGOT, "Sensor reading: muted"]);
    const deps = {
      client,
      store: { get: async (key: string) => store.get(key), set: async (key: string, value: SubtaskRecord) => void store.set(key, value) },
      now: () => NOW,
    };
    const created = await createRecommendedSubtask({ parentIssueId: "20020" }, deps);
    expect(created.created).toBe(true);
    expect(created.record.idempotencyKey).toBe("bm.landfall.subtask.20020.blocked");
    expect(created.humanVerification?.idempotencyKey).toBe("bm.landfall.subtask.20020.human-verification");
    expect(created.createdRecords.map((record) => record.issueKey)).toEqual(["LAND-21", "LAND-22"]);
    expect(created.existingRecords).toEqual([]);
    expect([...store.keys()].sort()).toEqual([
      "bm.landfall.subtask.20020.blocked",
      "bm.landfall.subtask.20020.human-verification",
    ]);
    const posts = client.calls.filter((call: RecordedCall) => call.method === "POST" && call.path === "/rest/api/3/issue");
    expect(posts).toHaveLength(2);
    expect((posts[1].body as { fields: { summary: string } }).fields.summary).toBe("[Landfall human verification] Marigot arrival");
    expect(JSON.stringify(posts[1].body)).toContain(
      "The AIS or live position reading on this issue has no usable live measurement",
    );
    expect(JSON.stringify(posts[1].body)).not.toContain("The sensor on this issue has no usable live measurement");

    const again = await createRecommendedSubtask({ parentIssueId: "20020" }, deps);
    expect(again.created).toBe(false);
    expect(again.existingRecords.map((record) => record.issueKey)).toEqual(["LAND-21", "LAND-22"]);
    expect(client.calls.filter((call: RecordedCall) => call.method === "POST" && call.path === "/rest/api/3/issue")).toHaveLength(2);
  });

  it("creates only the human-verification subtask when the verdict subtask already exists", async () => {
    const store = new Map<string, SubtaskRecord>();
    const client = subtaskClient([...MARIGOT, "Sensor reading: muted"]);
    const deps = {
      client,
      store: { get: async (key: string) => store.get(key), set: async (key: string, value: SubtaskRecord) => void store.set(key, value) },
      now: () => NOW,
    };
    store.set("bm.landfall.subtask.20020.blocked", {
      parentIssueId: "20020",
      issueId: "20099",
      issueKey: "LAND-99",
      verdict: "BLOCKED",
      idempotencyKey: "bm.landfall.subtask.20020.blocked",
    });
    const created = await createRecommendedSubtask({ parentIssueId: "20020" }, deps);
    expect(created.created).toBe(true);
    expect(created.record.issueKey).toBe("LAND-99");
    expect(created.humanVerification?.issueKey).toBe("LAND-21");
    expect(created.createdRecords.map((record) => record.idempotencyKey)).toEqual([
      "bm.landfall.subtask.20020.human-verification",
    ]);
    expect(created.createdRecords.map((record) => record.issueKey)).toEqual(["LAND-21"]);
    expect(created.existingRecords.map((record) => record.issueKey)).toEqual(["LAND-99"]);
    expect(client.calls.filter((call: RecordedCall) => call.method === "POST" && call.path === "/rest/api/3/issue")).toHaveLength(1);
  });

  it("creates both subtasks when a NEEDS_REVIEW issue has a muted AIS or live position", async () => {
    const needsReviewMuted = [
      "Stop latitude: 41.9192",
      "Stop longitude: 8.7386",
      "Stop zone MRGID: 5677",
      "Record latitude: 41.9263991",
      "Record longitude: 8.7376029",
      "Record zone MRGID: 5677",
      "Record extracted at: 2026-08-26T11:14:21Z",
      "Record validated: yes",
      "Review gap km: 0.5",
      "AIS or live position state: muted",
    ];
    const store = new Map<string, SubtaskRecord>();
    const client = subtaskClient(needsReviewMuted, "Ajaccio arrival");
    const created = await createRecommendedSubtask(
      { parentIssueId: "20020" },
      {
        client,
        store: { get: async (key: string) => store.get(key), set: async (key: string, value: SubtaskRecord) => void store.set(key, value) },
        now: () => NOW,
      },
    );
    expect(created.created).toBe(true);
    expect(created.record.verdict).toBe("NEEDS_REVIEW");
    expect(created.humanVerification?.verdict).toBe("HUMAN_VERIFICATION");
    expect(created.createdRecords.map((record) => record.issueKey)).toEqual(["LAND-21", "LAND-22"]);
    expect(created.existingRecords).toEqual([]);
    expect([...store.keys()].sort()).toEqual([
      "bm.landfall.subtask.20020.human-verification",
      "bm.landfall.subtask.20020.needs-review",
    ]);
  });

  it("creates the human-verification subtask when a non-READY issue has a stale live reading", async () => {
    const staleLive = [
      ...MARIGOT,
      "AIS or live position state: live",
      "AIS or live position last reading at: 2026-12-04T23:59:00Z",
    ];
    const store = new Map<string, SubtaskRecord>();
    const client = subtaskClient(staleLive);
    const created = await createRecommendedSubtask(
      { parentIssueId: "20020" },
      {
        client,
        store: { get: async (key: string) => store.get(key), set: async (key: string, value: SubtaskRecord) => void store.set(key, value) },
        now: () => NOW,
      },
    );
    expect(created.created).toBe(true);
    expect(created.record.verdict).toBe("BLOCKED");
    expect(created.humanVerification?.idempotencyKey).toBe("bm.landfall.subtask.20020.human-verification");
    expect(created.createdRecords.map((record) => record.issueKey)).toEqual(["LAND-21", "LAND-22"]);
    expect(created.existingRecords).toEqual([]);
    expect(client.calls.filter((call: RecordedCall) => call.method === "POST" && call.path === "/rest/api/3/issue")).toHaveLength(2);
  });
});

describe("seed", () => {
  beforeEach(() => kvStore.clear());

  it("creates the two example issues with their evidence as description lines and as the property, idempotently", async () => {
    const created: RecordedCall[] = [];
    let counter = 100;
    appClient = fakeJira([
      (call) =>
        call.path.startsWith("/rest/api/3/issue/createmeta/LAND/issuetypes")
          ? { body: { issueTypes: [{ id: "1", name: "Task", subtask: false }] } }
          : undefined,
      (call) => (call.method === "POST" && call.path === "/rest/api/3/search/jql" ? { body: { issues: [] } } : undefined),
      (call) => {
        if (call.method === "POST" && call.path === "/rest/api/3/issue") {
          created.push(call);
          counter += 1;
          return { status: 201, body: { id: String(counter), key: `LAND-${counter}` } };
        }
        return undefined;
      },
      (call) => (call.method === "PUT" && call.path.includes("/properties/bm.landfall.evidence") ? { status: 200 } : undefined),
    ]);
    const { run } = await import("../src/seed");
    const result = await run({ projectKey: "land" });
    expect(result.issues.map((issue) => [issue.caseId, issue.created])).toEqual([
      ["ajaccio", true],
      ["marigot", true],
    ]);
    const examples = new Map(exampleInputs().map((example) => [example.id, example.fields]));
    for (const [index, call] of created.entries()) {
      const id = index === 0 ? "ajaccio" : "marigot";
      const body = call.body as { fields: { description: unknown; labels: string[] } };
      expect(fieldsFromDescription(adfToText(body.fields.description))).toEqual(examples.get(id));
      expect(body.fields.labels).toContain(`landfall-${id}`);
    }
    const puts = appClient.calls.filter((call) => call.method === "PUT");
    expect(puts).toHaveLength(2);
    expect((puts[1].body as { fields: unknown }).fields).toEqual(examples.get("marigot"));

    const again = await run({ projectKey: "LAND" });
    expect(again.issues.every((issue) => issue.created === false)).toBe(true);
    expect(created).toHaveLength(2);
  });
});
