import { createHash, timingSafeEqual } from "node:crypto";
import { formatIsoDay } from "./domain/evaluator";
import { assessIssue, type IssueAssessment } from "./issue-assessment";
import { asAppClient, assertIssueRef, type JiraClient } from "./jira";

/**
 * Forge web trigger for Landfall Desk.
 *
 * Incoming HTTPS calls are not authenticated by Forge. This handler checks a
 * shared secret from the Forge environment variable LANDFALL_WEBHOOK_SECRET
 * (constant-time compare) before any Jira work. Jira is reached only through
 * asApp(): web triggers have no Atlassian user identity.
 *
 * The assessment reuses assessIssue. An optional sync writes the issue
 * property bm.blueintelligence.review and never records a Gold approval.
 * The whole invocation stays within the Forge web-trigger budget of 55 s.
 */

export const WEBHOOK_SECRET_ENV = "LANDFALL_WEBHOOK_SECRET";
export const REVIEW_PROPERTY_KEY = "bm.blueintelligence.review";
export const REVIEW_PROPERTY_SCHEMA = "bm.blueintelligence.review/v1";
export const WEBTRIGGER_BUDGET_MS = 55_000;
/** Cap the JSON body well below Forge's 5 MB web-trigger payload limit. */
export const WEBTRIGGER_MAX_BODY_BYTES = 16_384;

const JSON_HEADERS = { "Content-Type": ["application/json"] };

export interface WebTriggerEvent {
  method?: string;
  body?: string;
  headers?: Record<string, string[] | string | undefined>;
  queryParameters?: Record<string, string[] | string | undefined>;
  path?: string;
  userPath?: string;
}

export interface WebTriggerResult {
  outputKey: string;
  statusCode: number;
  headers: Record<string, string[]>;
  body: string;
}

export interface WebTriggerDeps {
  client?: () => JiraClient;
  now?: () => Date;
  secret?: () => string | undefined;
  budgetMs?: number;
}

interface LandfallSnapshot {
  status: IssueAssessment["status"];
  issueKey: string | null;
  assessmentClock: string;
  verdict: string | null;
  reasons: string[];
  recommendedAction: string | null;
  problems: string[];
  error: string | null;
}

/** Forge entry point declared in manifest.yml (`webtrigger.handler`). */
export async function handler(event: WebTriggerEvent = {}): Promise<WebTriggerResult> {
  return handleWebTrigger(event, {});
}

export async function handleWebTrigger(
  event: WebTriggerEvent = {},
  deps: WebTriggerDeps = {},
): Promise<WebTriggerResult> {
  const budgetMs = deps.budgetMs ?? WEBTRIGGER_BUDGET_MS;
  try {
    return await withBudget(run(event, deps), budgetMs);
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return jsonResult("timeout", 504, {
        ok: false,
        error: "The Landfall Desk web trigger exceeded its 55 second budget.",
      });
    }
    return jsonResult("error", 500, {
      ok: false,
      error: "The Landfall Desk web trigger failed.",
    });
  }
}

async function run(event: WebTriggerEvent, deps: WebTriggerDeps): Promise<WebTriggerResult> {
  const configured = readConfiguredSecret(deps);
  if (!configured) {
    return jsonResult("unconfigured", 503, {
      ok: false,
      error: "LANDFALL_WEBHOOK_SECRET is not configured.",
    });
  }

  const provided = readProvidedSecret(event.headers);
  if (!provided || !secretsEqual(provided, configured)) {
    return jsonResult("unauthorized", 401, {
      ok: false,
      error: "Missing or invalid webhook secret.",
    });
  }

  const method = typeof event.method === "string" ? event.method.trim().toUpperCase() : "";
  if (method !== "POST") {
    return jsonResult("method-not-allowed", 405, {
      ok: false,
      error: "POST a JSON body with issueKey.",
    });
  }

  const payload = parseJsonBody(event.body);
  if (!payload.ok) {
    return jsonResult("bad-request", 400, { ok: false, error: payload.error });
  }

  const issueKey = readIssueKey(payload.value);
  if (!issueKey) {
    return jsonResult("bad-request", 400, {
      ok: false,
      error: "issueKey is required.",
    });
  }

  let ref: string;
  try {
    ref = assertIssueRef(issueKey);
  } catch (error) {
    return jsonResult("bad-request", 400, {
      ok: false,
      error: error instanceof Error ? error.message : "Invalid issue key.",
    });
  }

  const now = (deps.now ?? (() => new Date()))();
  const client = (deps.client ?? asAppClient)();
  const assessment = await assessIssue(client, ref, now);
  const snapshot = toSnapshot(assessment, formatIsoDay(now), ref);

  if (assessment.status === "ERROR") {
    const missing = /does not exist|cannot see it/i.test(assessment.error);
    return jsonResult(missing ? "not-found" : "error", missing ? 404 : 500, {
      ok: false,
      ...snapshot,
    });
  }

  const wantsSync = payload.value.sync === true;
  let sync: { requested: boolean; written: boolean; property: string; goldApproved: false } = {
    requested: wantsSync,
    written: false,
    property: REVIEW_PROPERTY_KEY,
    goldApproved: false,
  };

  if (wantsSync) {
    // Incomplete evidence has no landfall verdict to store. Leave the review
    // property untouched and never approve Gold.
    if (assessment.status !== "INCOMPLETE") {
      const written = await syncReviewProperty(client, ref, snapshot);
      if (!written.ok) {
        return jsonResult("error", 500, {
          ok: false,
          ...snapshot,
          error: written.error,
          sync,
        });
      }
      sync = { ...sync, written: true };
    }
  }

  return jsonResult("ok", 200, {
    ok: true,
    ...snapshot,
    assessment: assessment.status === "ASSESSED" ? assessment.assessment : null,
    sync,
    goldApproved: false,
  });
}

function readConfiguredSecret(deps: WebTriggerDeps): string | undefined {
  const raw = deps.secret ? deps.secret() : process.env[WEBHOOK_SECRET_ENV];
  if (typeof raw !== "string") {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed === "" ? undefined : trimmed;
}

function readProvidedSecret(
  headers: WebTriggerEvent["headers"],
): string | undefined {
  const dedicated = firstHeader(headers, "x-landfall-secret");
  if (dedicated) {
    return dedicated;
  }
  const authorization = firstHeader(headers, "authorization");
  if (!authorization) {
    return undefined;
  }
  const match = /^Bearer\s+(\S.*)$/i.exec(authorization.trim());
  return match ? match[1].trim() : undefined;
}

function firstHeader(
  headers: WebTriggerEvent["headers"],
  name: string,
): string | undefined {
  if (!headers) {
    return undefined;
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) {
      continue;
    }
    const text = Array.isArray(value) ? value[0] : value;
    if (typeof text === "string" && text.trim() !== "") {
      return text.trim();
    }
  }
  return undefined;
}

/** Compare SHA-256 digests so the check stays constant-time even when lengths differ. */
export function secretsEqual(provided: string, expected: string): boolean {
  const left = createHash("sha256").update(provided, "utf8").digest();
  const right = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(left, right);
}

function parseJsonBody(
  body: string | undefined,
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (body === undefined || body.trim() === "") {
    return { ok: true, value: {} };
  }
  if (Buffer.byteLength(body, "utf8") > WEBTRIGGER_MAX_BODY_BYTES) {
    return { ok: false, error: "JSON body is too large." };
  }
  try {
    const parsed: unknown = JSON.parse(body);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "JSON body must be an object." };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: "JSON body is invalid." };
  }
}

function readIssueKey(payload: Record<string, unknown>): string | undefined {
  const fromBody = payload.issueKey ?? payload.issue;
  return typeof fromBody === "string" && fromBody.trim() !== "" ? fromBody.trim() : undefined;
}

function toSnapshot(result: IssueAssessment, clock: string, ref: string): LandfallSnapshot {
  if (result.status === "ASSESSED") {
    return {
      status: result.status,
      issueKey: result.issue.key,
      assessmentClock: clock,
      verdict: result.assessment.verdict,
      reasons: result.assessment.reasons.map((reason) => reason.code),
      recommendedAction: result.assessment.recommendedAction,
      problems: [],
      error: null,
    };
  }
  if (result.status === "INCOMPLETE") {
    return {
      status: result.status,
      issueKey: result.issue.key,
      assessmentClock: clock,
      verdict: null,
      reasons: [],
      recommendedAction: null,
      problems: result.problems.map((problem) => problem.message),
      error: null,
    };
  }
  return {
    status: "ERROR",
    issueKey: ref,
    assessmentClock: clock,
    verdict: null,
    reasons: [],
    recommendedAction: null,
    problems: [],
    error: result.error,
  };
}

async function syncReviewProperty(
  client: JiraClient,
  issueRef: string,
  snapshot: LandfallSnapshot,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const path = `/rest/api/3/issue/${issueRef}/properties/${REVIEW_PROPERTY_KEY}`;
  const existingResponse = await client.request(path);
  if (!existingResponse.ok && existingResponse.status !== 404) {
    return {
      ok: false,
      error: `Could not read ${REVIEW_PROPERTY_KEY}. Jira answered ${existingResponse.status}.`,
    };
  }
  const existing =
    existingResponse.ok && existingResponse.body && typeof existingResponse.body === "object"
      ? (existingResponse.body as { value?: unknown }).value
      : undefined;

  const property = mergeReviewProperty(existing, snapshot);
  const write = await client.request(path, { method: "PUT", body: property });
  if (!write.ok) {
    return {
      ok: false,
      error: `Could not write ${REVIEW_PROPERTY_KEY}. Jira answered ${write.status}.`,
    };
  }
  return { ok: true };
}

/**
 * Keep any existing review fields. Gold stays pending unless a human already
 * recorded a decision; this handler never writes decision "confirmed".
 */
export function mergeReviewProperty(
  existing: unknown,
  snapshot: LandfallSnapshot,
): Record<string, unknown> {
  const base =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : {};
  const previousGold =
    base.gold && typeof base.gold === "object" && !Array.isArray(base.gold)
      ? (base.gold as Record<string, unknown>)
      : {};
  const previousDecision = previousGold.decision;
  // Never write a Gold approval. A decision already recorded by a human is left
  // untouched; otherwise Gold stays pending.
  const gold =
    previousDecision === "confirmed" || previousDecision === "rejected"
      ? previousGold
      : { decision: "pending" };

  return {
    ...base,
    schema: typeof base.schema === "string" ? base.schema : REVIEW_PROPERTY_SCHEMA,
    landfall: snapshot,
    autoGold: false,
    gold,
  };
}

function jsonResult(outputKey: string, statusCode: number, payload: unknown): WebTriggerResult {
  return {
    outputKey,
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  };
}

class BudgetExceededError extends Error {
  constructor() {
    super("budget exceeded");
    this.name = "BudgetExceededError";
  }
}

async function withBudget<T>(work: Promise<T>, budgetMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BudgetExceededError()), budgetMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
