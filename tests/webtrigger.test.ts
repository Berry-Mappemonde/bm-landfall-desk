import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { assessmentDate } from "../src/domain/evaluator";
import {
  REVIEW_PROPERTY_KEY,
  WEBHOOK_SECRET_ENV,
  WEBTRIGGER_BUDGET_MS,
  WEBTRIGGER_MAX_BODY_BYTES,
  handler,
  mergeReviewProperty,
  secretsEqual,
} from "../src/webtrigger";
import { doc, fakeJira, issueResponse } from "./fake-jira";

const NOW = assessmentDate("2026-12-06");
const FIXTURE_TOKEN = "fixture-webhook-token";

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

let appClient: ReturnType<typeof fakeJira>;
const asUserCalls: string[] = [];

vi.mock("../src/jira", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/jira")>();
  return {
    ...original,
    asAppClient: () => appClient,
    asUserClient: () => {
      asUserCalls.push("asUserClient");
      throw new Error("asUser must not be used by the web trigger.");
    },
  };
});

function ajaccioClient() {
  return fakeJira([
    issueResponse("LAND-1", {
      summary: "Ajaccio arrival",
      description: doc(...AJACCIO_LINES),
    }),
    (call) =>
      call.method === "GET" && call.path.endsWith(`/properties/${REVIEW_PROPERTY_KEY}`)
        ? { status: 404, body: { errorMessages: ["not found"] } }
        : undefined,
    (call) =>
      call.method === "PUT" && call.path.endsWith(`/properties/${REVIEW_PROPERTY_KEY}`)
        ? { status: 200, body: null }
        : undefined,
  ]);
}

function event(init: {
  secretHeader?: string;
  bearer?: string;
  body?: unknown;
  method?: string | null;
  queryParameters?: Record<string, string[]>;
  rawBody?: string;
}): {
  method?: string;
  headers: Record<string, string[]>;
  body: string;
  queryParameters?: Record<string, string[]>;
} {
  const headers: Record<string, string[]> = { "Content-Type": ["application/json"] };
  if (init.secretHeader !== undefined) {
    headers["x-landfall-secret"] = [init.secretHeader];
  }
  if (init.bearer !== undefined) {
    headers.authorization = [`Bearer ${init.bearer}`];
  }
  const payload: {
    method?: string;
    headers: Record<string, string[]>;
    body: string;
    queryParameters?: Record<string, string[]>;
  } = {
    headers,
    body: init.rawBody ?? JSON.stringify(init.body ?? { issueKey: "LAND-1" }),
  };
  if (init.method !== null) {
    payload.method = init.method ?? "POST";
  }
  if (init.queryParameters) {
    payload.queryParameters = init.queryParameters;
  }
  return payload;
}

function parseBody(response: { body: string }): Record<string, unknown> {
  return JSON.parse(response.body) as Record<string, unknown>;
}

describe("Forge web trigger handler", () => {
  const previousSecret = process.env[WEBHOOK_SECRET_ENV];

  beforeEach(() => {
    asUserCalls.length = 0;
    appClient = ajaccioClient();
    process.env[WEBHOOK_SECRET_ENV] = FIXTURE_TOKEN;
    vi.stubGlobal("fetch", () => {
      throw new Error("network calls are forbidden in web trigger tests");
    });
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    if (previousSecret === undefined) {
      delete process.env[WEBHOOK_SECRET_ENV];
    } else {
      process.env[WEBHOOK_SECRET_ENV] = previousSecret;
    }
  });

  it("returns 503 when LANDFALL_WEBHOOK_SECRET is absent", async () => {
    delete process.env[WEBHOOK_SECRET_ENV];
    const response = await handler(event({ secretHeader: FIXTURE_TOKEN }));
    expect(response.statusCode).toBe(503);
    expect(response.headers["Content-Type"]).toEqual(["application/json"]);
    expect(parseBody(response)).toMatchObject({
      ok: false,
      error: "LANDFALL_WEBHOOK_SECRET is not configured.",
    });
    expect(response.body).not.toContain(FIXTURE_TOKEN);
    expect(appClient.calls).toHaveLength(0);
    expect(asUserCalls).toEqual([]);
  });

  it("returns 401 when the secret header is missing", async () => {
    const response = await handler(event({}));
    expect(response.statusCode).toBe(401);
    expect(parseBody(response)).toMatchObject({
      ok: false,
      error: "Missing or invalid webhook secret.",
    });
    expect(appClient.calls).toHaveLength(0);
  });

  it("returns 401 when the secret is wrong", async () => {
    const response = await handler(event({ secretHeader: "wrong-fixture-token" }));
    expect(response.statusCode).toBe(401);
    expect(parseBody(response).ok).toBe(false);
    expect(response.body).not.toContain("wrong-fixture-token");
    expect(appClient.calls).toHaveLength(0);
  });

  it("returns 200 and the Landfall Desk verdict JSON when x-landfall-secret is valid", async () => {
    const response = await handler(event({ secretHeader: FIXTURE_TOKEN }));
    expect(response.statusCode).toBe(200);
    expect(response.headers["Content-Type"]).toEqual(["application/json"]);
    expect(response.body).not.toBe('{"ok":true}');
    const payload = parseBody(response);
    expect(payload.ok).toBe(true);
    expect(payload.status).toBe("ASSESSED");
    expect(payload.verdict).toBe("READY");
    expect(payload.issueKey).toBe("LAND-1");
    expect(payload.goldApproved).toBe(false);
    expect((payload.assessment as { verdict: string }).verdict).toBe("READY");
    expect(asUserCalls).toEqual([]);
    expect(appClient.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("accepts Authorization Bearer with the same shared secret", async () => {
    const response = await handler(event({ bearer: FIXTURE_TOKEN }));
    expect(response.statusCode).toBe(200);
    expect(parseBody(response).verdict).toBe("READY");
  });

  it("syncs bm.blueintelligence.review as the app and never approves Gold", async () => {
    const response = await handler(
      event({
        secretHeader: FIXTURE_TOKEN,
        body: { issueKey: "LAND-1", sync: true, gold: { decision: "confirmed" } },
      }),
    );
    expect(response.statusCode).toBe(200);
    const payload = parseBody(response);
    expect(payload.verdict).toBe("READY");
    expect(payload.goldApproved).toBe(false);
    expect(payload.sync).toMatchObject({
      requested: true,
      written: true,
      property: REVIEW_PROPERTY_KEY,
      goldApproved: false,
    });

    const writes = appClient.calls.filter((call) => call.method === "PUT");
    expect(writes).toHaveLength(1);
    expect(writes[0].path).toBe(`/rest/api/3/issue/LAND-1/properties/${REVIEW_PROPERTY_KEY}`);
    const written = writes[0].body as { gold?: { decision?: string }; autoGold?: boolean };
    expect(written.autoGold).toBe(false);
    expect(written.gold?.decision).toBe("pending");
    expect(written.gold?.decision).not.toBe("confirmed");
    expect(asUserCalls).toEqual([]);
  });

  it("returns 405 when the HTTP method is omitted", async () => {
    const response = await handler(event({ secretHeader: FIXTURE_TOKEN, method: null }));
    expect(response.statusCode).toBe(405);
    expect(parseBody(response)).toMatchObject({
      ok: false,
      error: "POST a JSON body with issueKey.",
    });
    expect(appClient.calls).toHaveLength(0);
  });

  it("returns 400 with a JSON error when the body is not valid JSON", async () => {
    const response = await handler(event({ secretHeader: FIXTURE_TOKEN, rawBody: "{not-json" }));
    expect(response.statusCode).toBe(400);
    expect(parseBody(response)).toMatchObject({ ok: false, error: "JSON body is invalid." });
    expect(appClient.calls).toHaveLength(0);
  });

  it("returns 404 with a JSON error when the issue cannot be read", async () => {
    appClient = fakeJira([]);
    const response = await handler(
      event({ secretHeader: FIXTURE_TOKEN, body: { issueKey: "LAND-9" } }),
    );
    expect(response.statusCode).toBe(404);
    const payload = parseBody(response);
    expect(payload.ok).toBe(false);
    expect(String(payload.error)).toContain("does not exist or you cannot see it");
    expect(asUserCalls).toEqual([]);
  });

  it("returns 500 with a JSON error when Jira fails upstream", async () => {
    appClient = fakeJira([
      (call) =>
        call.method === "GET" && call.path.startsWith("/rest/api/3/issue/LAND-1?")
          ? { status: 502, body: { errorMessages: ["upstream"] } }
          : undefined,
    ]);
    const response = await handler(event({ secretHeader: FIXTURE_TOKEN }));
    expect(response.statusCode).toBe(500);
    const payload = parseBody(response);
    expect(payload.ok).toBe(false);
    expect(String(payload.error)).toContain("Jira answered 502");
    expect(asUserCalls).toEqual([]);
  });

  it("ignores issueKey in the query string and requires it in the JSON body", async () => {
    const response = await handler(
      event({
        secretHeader: FIXTURE_TOKEN,
        body: {},
        queryParameters: { issueKey: ["LAND-1"] },
      }),
    );
    expect(response.statusCode).toBe(400);
    expect(parseBody(response).error).toBe("issueKey is required.");
    expect(appClient.calls).toHaveLength(0);
  });

  it("returns 400 when the JSON body exceeds the size cap", async () => {
    const oversized = `{"issueKey":"LAND-1","pad":"${"x".repeat(WEBTRIGGER_MAX_BODY_BYTES)}"}`;
    expect(Buffer.byteLength(oversized, "utf8")).toBeGreaterThan(WEBTRIGGER_MAX_BODY_BYTES);
    const response = await handler(event({ secretHeader: FIXTURE_TOKEN, rawBody: oversized }));
    expect(response.statusCode).toBe(400);
    expect(parseBody(response).error).toBe("JSON body is too large.");
    expect(appClient.calls).toHaveLength(0);
  });

  it("does not write landfall on an INCOMPLETE assessment", async () => {
    appClient = fakeJira([
      issueResponse("LAND-4", { summary: "Nothing here", description: null }),
      (call) =>
        call.method === "GET" && call.path.endsWith(`/properties/${REVIEW_PROPERTY_KEY}`)
          ? { status: 404, body: { errorMessages: ["not found"] } }
          : undefined,
      (call) =>
        call.method === "PUT" && call.path.endsWith(`/properties/${REVIEW_PROPERTY_KEY}`)
          ? { status: 200, body: null }
          : undefined,
    ]);
    const response = await handler(
      event({
        secretHeader: FIXTURE_TOKEN,
        body: { issueKey: "LAND-4", sync: true },
      }),
    );
    expect(response.statusCode).toBe(200);
    const payload = parseBody(response);
    expect(payload.status).toBe("INCOMPLETE");
    expect(payload.goldApproved).toBe(false);
    expect(payload.sync).toMatchObject({ requested: true, written: false, goldApproved: false });
    expect(appClient.calls.filter((call) => call.method === "PUT")).toHaveLength(0);
    expect(asUserCalls).toEqual([]);
  });

  it("compares secrets of different lengths in constant time without matching", () => {
    expect(secretsEqual("short", "a-much-longer-fixture-token")).toBe(false);
    expect(secretsEqual(FIXTURE_TOKEN, FIXTURE_TOKEN)).toBe(true);
  });

  it("does not turn a pending Gold decision into confirmed when merging", () => {
    const merged = mergeReviewProperty(
      { gold: { decision: "pending" }, schema: "bm.blueintelligence.review/v1" },
      {
        status: "ASSESSED",
        issueKey: "LAND-1",
        assessmentClock: "2026-12-06",
        verdict: "READY",
        reasons: [],
        recommendedAction: "ok",
        problems: [],
        error: null,
      },
    );
    expect(merged.gold).toEqual({ decision: "pending" });
    expect(merged.autoGold).toBe(false);
  });

  it("keeps the handler source on asApp only and within the 55 s budget", () => {
    const source = readFileSync("src/webtrigger.ts", "utf8");
    expect(source).toMatch(/asAppClient/);
    expect(source).not.toMatch(/asUserClient/);
    expect(source).not.toMatch(/api\.asUser/);
    expect(WEBTRIGGER_BUDGET_MS).toBeLessThanOrEqual(55_000);
  });
});

describe("manifest webtrigger module", () => {
  it("declares a dynamic webtrigger pointing at webtrigger.handler and leaves the panel module unchanged", () => {
    const manifest = parse(readFileSync("manifest.yml", "utf8")) as {
      modules: {
        webtrigger: Array<{
          key: string;
          function: string;
          response?: { type?: string; outputs?: Array<{ key: string; statusCode: number }> };
        }>;
        function: Array<{ key: string; handler: string }>;
        "jira:issuePanel": Array<{ key: string; resource: string }>;
      };
    };
    const trigger = manifest.modules.webtrigger.find((entry) => entry.key === "landfall-desk-webhook");
    expect(trigger).toBeDefined();
    expect(trigger?.response?.type).toBe("dynamic");
    expect(trigger?.response?.outputs).toBeUndefined();
    const fn = manifest.modules.function.find((entry) => entry.key === trigger?.function);
    expect(fn?.handler).toBe("webtrigger.handler");
    expect(manifest.modules["jira:issuePanel"][0]).toMatchObject({
      key: "landfall-desk-panel",
      resource: "main",
    });
    expect(manifest.modules.function.some((entry) => entry.key === "resolver")).toBe(true);
  });
});
