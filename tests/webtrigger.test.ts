import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { assessmentDate } from "../src/domain/evaluator";
import {
  REVIEW_PROPERTY_KEY,
  WEBHOOK_SECRET_ENV,
  WEBTRIGGER_BUDGET_MS,
  handler,
  mergeReviewProperty,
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
  method?: string;
}): {
  method: string;
  headers: Record<string, string[]>;
  body: string;
} {
  const headers: Record<string, string[]> = { "Content-Type": ["application/json"] };
  if (init.secretHeader !== undefined) {
    headers["x-landfall-secret"] = [init.secretHeader];
  }
  if (init.bearer !== undefined) {
    headers.authorization = [`Bearer ${init.bearer}`];
  }
  return {
    method: init.method ?? "POST",
    headers,
    body: JSON.stringify(init.body ?? { issueKey: "LAND-1" }),
  };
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
    expect(parseBody(response).ok).toBe(false);
    expect(appClient.calls).toHaveLength(0);
    expect(asUserCalls).toEqual([]);
  });

  it("returns 401 when the secret header is missing", async () => {
    const response = await handler(event({}));
    expect(response.statusCode).toBe(401);
    expect(parseBody(response).ok).toBe(false);
    expect(appClient.calls).toHaveLength(0);
  });

  it("returns 401 when the secret is wrong", async () => {
    const response = await handler(event({ secretHeader: "wrong-fixture-token" }));
    expect(response.statusCode).toBe(401);
    expect(appClient.calls).toHaveLength(0);
  });

  it("returns 200 and the Landfall Desk verdict JSON when x-landfall-secret is valid", async () => {
    const response = await handler(event({ secretHeader: FIXTURE_TOKEN }));
    expect(response.statusCode).toBe(200);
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
  it("declares a static webtrigger pointing at webtrigger.handler and leaves the panel module unchanged", () => {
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
    expect(manifest.modules.webtrigger).toHaveLength(1);
    const trigger = manifest.modules.webtrigger[0];
    expect(trigger.response?.type).toBe("static");
    const fn = manifest.modules.function.find((entry) => entry.key === trigger.function);
    expect(fn?.handler).toBe("webtrigger.handler");
    const outputCodes = (trigger.response?.outputs ?? []).map((output) => output.statusCode).sort();
    expect(outputCodes).toEqual(expect.arrayContaining([200, 401, 503]));
    expect(manifest.modules["jira:issuePanel"][0]).toMatchObject({
      key: "landfall-desk-panel",
      resource: "main",
    });
    expect(manifest.modules.function.some((entry) => entry.key === "resolver")).toBe(true);
  });
});
