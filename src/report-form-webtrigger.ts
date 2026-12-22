import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import api, { assumeTrustedRoute } from "@forge/api";
import { kvs } from "@forge/kvs";
import {
  asAppClient,
  assertIssueRef,
  assertProjectKey,
  type JiraClient,
} from "./jira";
import {
  DEFAULT_REPORT_TYPE_ID,
  parseLang,
  renderReportFormHtml,
  reportTypeLabel,
  resolveReportTypeId,
  resolveTabId,
  tabLabel,
  type ReportLang,
} from "./report-form-html";

/**
 * Public Forge web trigger that serves a compact FR/EN report form and
 * creates BMLT Jira tickets as the app. Incoming calls are unauthenticated.
 * Uses only the already-granted write:jira-work and storage:app scopes.
 * Anti-spam: HMAC-SHA256 signed links, Cloudflare Turnstile, honeypot,
 * KVS rate limit, and attachment magic-byte checks.
 *
 * Manifest: function public-report-form-fn, handler report-form-webtrigger.handler,
 * webtrigger key public-report-form, urlFormat v2, response type dynamic.
 */

export const REPORT_PROJECT_KEY_ENV = "REPORT_PROJECT_KEY";
export const REPORT_ISSUE_TYPE_ID_ENV = "REPORT_ISSUE_TYPE_ID";
export const DEFAULT_REPORT_PROJECT_KEY = "BMLT";
export const DEFAULT_REPORT_ISSUE_TYPE_ID = "10006";
export const REPORT_FORM_BUDGET_MS = 55_000;
/** Stay under Forge's 5 MB web-trigger payload limit. */
export const REPORT_FORM_MAX_BODY_BYTES = Math.floor(3.5 * 1024 * 1024);
export const REPORT_ATTACHMENT_MAX_BYTES = 2 * 1024 * 1024;
export const REPORT_RATE_LIMIT_MAX = 5;
export const REPORT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const REPORT_FORM_HMAC_SECRET_ENV = "REPORT_FORM_HMAC_SECRET";
export const TURNSTILE_SITE_KEY_ENV = "TURNSTILE_SITE_KEY";
export const TURNSTILE_SECRET_KEY_ENV = "TURNSTILE_SECRET_KEY";
export const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_VERIFY_TIMEOUT_MS = 5_000;

export const REPORT_FORM_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; img-src data:; connect-src 'self' https://challenges.cloudflare.com; form-action 'self'; frame-ancestors 'self' https://blueintelligence.online https://app.blueintelligence.online";

const ALLOWED_ATTACHMENT_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
]);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export interface ReportFormEvent {
  method?: string;
  body?: string;
  isBase64Encoded?: boolean;
  headers?: Record<string, string[] | string | undefined>;
  queryParameters?: Record<string, string[] | string | undefined>;
  path?: string;
}

export interface ReportFormResult {
  statusCode: number;
  headers: Record<string, string[]>;
  body: string;
}

export interface RateLimitRecord {
  count: number;
  windowStart: number;
}

export interface RateLimitStore {
  get(key: string): Promise<RateLimitRecord | undefined>;
  set(key: string, value: RateLimitRecord): Promise<void>;
}

export interface AttachmentUpload {
  filename: string;
  contentType: string;
  bytes: Buffer;
}

export interface ReportFormDeps {
  client?: () => JiraClient;
  store?: RateLimitStore;
  now?: () => Date;
  budgetMs?: number;
  projectKey?: () => string;
  issueTypeId?: () => string;
  uploadAttachment?: (issueKey: string, file: AttachmentUpload) => Promise<{ ok: boolean; status: number }>;
  hmacSecret?: () => string | undefined;
  turnstileSiteKey?: () => string | undefined;
  turnstileSecretKey?: () => string | undefined;
  verifyTurnstile?: (input: TurnstileVerifyInput) => Promise<boolean>;
  fetchImpl?: typeof fetch;
  turnstileTimeoutMs?: number;
}

export interface ReportFormLinkClaims {
  secret: string;
  exp: number;
  lang?: string;
  reportType?: string;
  tab?: string;
}

export interface SignedReportFormLink {
  sig: string;
  exp: number;
  lang: ReportLang;
  reportType: string;
  tab: string;
}

export interface TurnstileVerifyInput {
  secret: string;
  response: string;
  remoteip?: string;
}

interface ParsedAttachment {
  filename: string;
  contentType: string;
  bytes: Buffer;
}

interface ValidReport {
  email: string;
  summary: string;
  description: string;
  reportTypeId: string;
  tabId: string | undefined;
  lang: ReportLang;
  attachment: ParsedAttachment | undefined;
}

/** Forge entry point declared in manifest.yml (`report-form-webtrigger.handler`). */
export async function handler(event: ReportFormEvent = {}): Promise<ReportFormResult> {
  return handleReportForm(event, {});
}

export async function handleReportForm(
  event: ReportFormEvent = {},
  deps: ReportFormDeps = {},
): Promise<ReportFormResult> {
  const budgetMs = deps.budgetMs ?? REPORT_FORM_BUDGET_MS;
  try {
    return await withBudget(run(event, deps), budgetMs);
  } catch (error) {
    if (error instanceof BudgetExceededError) {
      return jsonResult(504, {
        ok: false,
        error: "The public report form exceeded its 55 second budget.",
      });
    }
    return jsonResult(500, {
      ok: false,
      error: "The public report form failed.",
    });
  }
}

async function run(event: ReportFormEvent, deps: ReportFormDeps): Promise<ReportFormResult> {
  const method = typeof event.method === "string" ? event.method.trim().toUpperCase() : "GET";

  if (method === "OPTIONS") {
    return {
      statusCode: 204,
      headers: securityHeaders(),
      body: "",
    };
  }

  if (method === "GET") {
    return htmlResult(event, deps);
  }

  if (method !== "POST") {
    return jsonResult(405, { ok: false, error: "GET the form or POST a JSON report." });
  }

  const config = readAntiSpamConfig(deps);
  if (!config.ok) {
    return jsonResult(config.status, { ok: false, error: config.error });
  }

  const rawBody = decodeBody(event);
  if (Buffer.byteLength(rawBody, "utf8") > REPORT_FORM_MAX_BODY_BYTES) {
    return jsonResult(400, { ok: false, error: "Request body is too large." });
  }

  const parsed = parseSubmission(rawBody, event.headers);
  if (!parsed.ok) {
    return jsonResult(400, { ok: false, error: parsed.error });
  }

  const signature = verifyPostedSignature(parsed.value, config.hmacSecret, deps);
  if (!signature.ok) {
    return jsonResult(403, { ok: false, error: signature.error });
  }

  if (isHoneypotFilled(parsed.value.company)) {
    return jsonResult(200, { ok: true, issueKey: null, accepted: true });
  }

  const validated = validateReport(parsed.value);
  if (!validated.ok) {
    return jsonResult(400, { ok: false, error: validated.error });
  }

  const turnstileToken = turnstileTokenOf(parsed.value);
  if (turnstileToken === "") {
    return jsonResult(403, {
      ok: false,
      error: bilingual("Turnstile verification is required.", "La vérification Turnstile est obligatoire."),
    });
  }
  const turnstileOk = await verifyTurnstileToken(
    {
      secret: config.turnstileSecret,
      response: turnstileToken,
      remoteip: callerIp(event.headers),
    },
    deps,
  );
  if (!turnstileOk) {
    return jsonResult(403, {
      ok: false,
      error: bilingual("Turnstile verification failed.", "La vérification Turnstile a échoué."),
    });
  }

  const ip = callerIp(event.headers);
  const limited = await enforceRateLimit(ip, validated.value.email, deps);
  if (limited) {
    return jsonResult(429, { ok: false, error: "Too many reports. Please wait a few minutes." });
  }

  let projectKey: string;
  let issueTypeId: string;
  try {
    projectKey = assertProjectKey(readProjectKey(deps));
    issueTypeId = readIssueTypeId(deps);
  } catch (error) {
    return jsonResult(500, {
      ok: false,
      error: error instanceof Error ? error.message : "Report form configuration is invalid.",
    });
  }

  const client = (deps.client ?? asAppClient)();
  const created = await client.request("/rest/api/3/issue", {
    method: "POST",
    body: buildIssuePayload(projectKey, issueTypeId, validated.value),
  });

  if (!created.ok) {
    if (created.status === 400 && customFieldRejected(created.body)) {
      return jsonResult(400, {
        ok: false,
        error: "Jira rejected a custom field on the BMLT report.",
        details: summarizeJiraError(created.body),
      });
    }
    return jsonResult(created.status >= 400 && created.status < 500 ? created.status : 502, {
      ok: false,
      error: `Jira could not create the report ticket (${created.status}).`,
    });
  }

  const issueKey = readCreatedKey(created.body);
  if (!issueKey) {
    return jsonResult(502, { ok: false, error: "Jira created a ticket without returning its key." });
  }

  if (!validated.value.attachment) {
    return jsonResult(201, { ok: true, issueKey });
  }

  const upload = deps.uploadAttachment ?? uploadIssueAttachment;
  try {
    const uploaded = await upload(issueKey, validated.value.attachment);
    if (!uploaded.ok) {
      return jsonResult(201, {
        ok: true,
        issueKey,
        attachmentWarning: `The ticket was created, but the attachment upload failed (${uploaded.status}).`,
      });
    }
  } catch {
    return jsonResult(201, {
      ok: true,
      issueKey,
      attachmentWarning: "The ticket was created, but the attachment upload failed.",
    });
  }

  return jsonResult(201, { ok: true, issueKey });
}

function htmlResult(event: ReportFormEvent, deps: ReportFormDeps): ReportFormResult {
  const query = flattenQuery(event.queryParameters);
  const lang = parseLang(query.lang);
  const config = readAntiSpamConfig(deps);
  if (!config.ok) {
    return htmlError(config.status, lang, config.htmlEn, config.htmlFr);
  }
  const reportTypeRaw = query.customfield_10049 ?? query.reportType;
  const tabRaw = query.customfield_10050 ?? query.tab;
  const reportTypeId = resolveReportTypeId(reportTypeRaw, DEFAULT_REPORT_TYPE_ID) ?? DEFAULT_REPORT_TYPE_ID;
  const tabId = resolveTabId(tabRaw) ?? "";
  const verified = verifyReportFormSignature({
    secret: config.hmacSecret,
    sig: query.sig ?? "",
    exp: query.exp ?? "",
    lang,
    reportType: reportTypeId,
    tab: tabId,
    now: deps.now?.() ?? new Date(),
  });
  if (!verified.ok) {
    return htmlError(
      403,
      lang,
      "This report link is missing, invalid, or expired.",
      "Ce lien de signalement est absent, invalide ou expiré.",
    );
  }
  const html = renderReportFormHtml({
    lang,
    email: clip(query.email ?? "", 254),
    summary: clip(query.summary ?? "", 200),
    description: clip(query.description ?? "", 4000),
    reportTypeId,
    tabId,
    query,
    signature: {
      sig: verified.sig,
      exp: String(verified.exp),
      boundLang: lang,
      boundReportType: reportTypeId,
      boundTab: tabId,
    },
    turnstileSiteKey: config.turnstileSiteKey,
    langHrefs: {
      fr: signedToggleHref(query, "fr", config.hmacSecret, verified.exp, reportTypeId, tabId),
      en: signedToggleHref(query, "en", config.hmacSecret, verified.exp, reportTypeId, tabId),
    },
  });
  return {
    statusCode: 200,
    headers: {
      ...securityHeaders(),
      "Content-Type": ["text/html; charset=utf-8"],
    },
    body: html,
  };
}

/**
 * Canonical HMAC-SHA256 payload for a public report-form link.
 *
 * Bound fields, in this order, separated by a newline:
 *   v1
 *   {exp}         Unix seconds
 *   {lang}        "en" or "fr" after parseLang
 *   {reportType}  resolved report type id (default 10024)
 *   {tab}         resolved tab id, or an empty string when none
 *
 * The signature is the lowercase hex HMAC-SHA256 of this UTF-8 payload.
 * GET verifies query lang, report type and tab after the same resolution.
 * POST verifies the hidden boundLang, boundReportType and boundTab fields,
 * so changing the visible selects does not invalidate the signature.
 * Language toggle links are re-signed for the new lang after the current
 * GET signature verifies, keeping the same exp, report type and tab.
 */
export function reportFormCanonicalPayload(claims: {
  exp: number;
  lang: string;
  reportType: string;
  tab: string;
}): string {
  return `v1\n${claims.exp}\n${claims.lang}\n${claims.reportType}\n${claims.tab}`;
}

export function signReportFormLink(claims: ReportFormLinkClaims): SignedReportFormLink {
  const lang = parseLang(claims.lang);
  const reportType = resolveReportTypeId(claims.reportType, DEFAULT_REPORT_TYPE_ID) ?? DEFAULT_REPORT_TYPE_ID;
  const tab = resolveTabId(claims.tab) ?? "";
  const exp = claims.exp;
  const payload = reportFormCanonicalPayload({ exp, lang, reportType, tab });
  const sig = createHmac("sha256", claims.secret).update(payload, "utf8").digest("hex");
  return { sig, exp, lang, reportType, tab };
}

export function verifyReportFormSignature(input: {
  secret: string;
  sig: string;
  exp: string | number;
  lang?: string;
  reportType?: string;
  tab?: string;
  now?: Date;
}):
  | { ok: true; sig: string; exp: number }
  | { ok: false; reason: "missing" | "malformed" | "expired" | "invalid" } {
  const sig = typeof input.sig === "string" ? input.sig.trim() : "";
  const expRaw = typeof input.exp === "number" ? String(input.exp) : typeof input.exp === "string" ? input.exp.trim() : "";
  if (sig === "" || expRaw === "") {
    return { ok: false, reason: "missing" };
  }
  if (!/^[0-9]+$/.test(expRaw) || !/^[0-9a-fA-F]{64}$/.test(sig)) {
    return { ok: false, reason: "malformed" };
  }
  const exp = Number(expRaw);
  if (!Number.isSafeInteger(exp)) {
    return { ok: false, reason: "malformed" };
  }
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (nowSeconds >= exp) {
    return { ok: false, reason: "expired" };
  }
  const expected = signReportFormLink({
    secret: input.secret,
    exp,
    lang: input.lang,
    reportType: input.reportType,
    tab: input.tab,
  });
  const provided = Buffer.from(sig.toLowerCase(), "utf8");
  const wanted = Buffer.from(expected.sig, "utf8");
  if (provided.length !== wanted.length || !timingSafeEqual(provided, wanted)) {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, sig: expected.sig, exp };
}

function readEnvValue(dep: (() => string | undefined) | undefined, envName: string): string | undefined {
  const raw = dep ? dep() : process.env[envName];
  return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : undefined;
}

function readAntiSpamConfig(deps: ReportFormDeps):
  | {
      ok: true;
      hmacSecret: string;
      turnstileSiteKey: string;
      turnstileSecret: string;
    }
  | { ok: false; status: 503; error: string; htmlEn: string; htmlFr: string } {
  const hmacSecret = readEnvValue(deps.hmacSecret, REPORT_FORM_HMAC_SECRET_ENV);
  if (!hmacSecret) {
    return {
      ok: false,
      status: 503,
      error: bilingual(
        "The report form is not configured.",
        "Le formulaire de signalement n'est pas configuré.",
      ),
      htmlEn: "The report form is not configured.",
      htmlFr: "Le formulaire de signalement n'est pas configuré.",
    };
  }
  const turnstileSiteKey = readEnvValue(deps.turnstileSiteKey, TURNSTILE_SITE_KEY_ENV);
  const turnstileSecret = readEnvValue(deps.turnstileSecretKey, TURNSTILE_SECRET_KEY_ENV);
  if (!turnstileSiteKey || !turnstileSecret) {
    return {
      ok: false,
      status: 503,
      error: bilingual(
        "The report form is not configured.",
        "Le formulaire de signalement n'est pas configuré.",
      ),
      htmlEn: "The report form is not configured.",
      htmlFr: "Le formulaire de signalement n'est pas configuré.",
    };
  }
  return { ok: true, hmacSecret, turnstileSiteKey, turnstileSecret };
}

function bilingual(en: string, fr: string): string {
  return `${en} / ${fr}`;
}

function verifyPostedSignature(
  payload: Record<string, unknown>,
  secret: string,
  deps: ReportFormDeps,
): { ok: true } | { ok: false; error: string } {
  const verified = verifyReportFormSignature({
    secret,
    sig: stringField(payload.sig),
    exp: stringField(payload.exp),
    lang: stringField(payload.boundLang),
    reportType: stringField(payload.boundReportType),
    tab: stringField(payload.boundTab),
    now: deps.now?.() ?? new Date(),
  });
  if (!verified.ok) {
    return {
      ok: false,
      error: bilingual(
        "This report link is missing, invalid, or expired.",
        "Ce lien de signalement est absent, invalide ou expiré.",
      ),
    };
  }
  return { ok: true };
}

function stringField(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return "";
}

function turnstileTokenOf(payload: Record<string, unknown>): string {
  return stringField(payload["cf-turnstile-response"]).trim();
}

async function verifyTurnstileToken(input: TurnstileVerifyInput, deps: ReportFormDeps): Promise<boolean> {
  if (deps.verifyTurnstile) {
    try {
      return (await deps.verifyTurnstile(input)) === true;
    } catch {
      return false;
    }
  }
  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutMs = deps.turnstileTimeoutMs ?? TURNSTILE_VERIFY_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const body = new URLSearchParams();
    body.set("secret", input.secret);
    body.set("response", input.response);
    if (input.remoteip && input.remoteip !== "unknown") {
      body.set("remoteip", input.remoteip);
    }
    const response = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: controller.signal,
    });
    if (!response.ok) {
      return false;
    }
    const json: unknown = await response.json();
    return Boolean(json && typeof json === "object" && (json as { success?: unknown }).success === true);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function signedToggleHref(
  query: Record<string, string>,
  lang: ReportLang,
  secret: string,
  exp: number,
  reportType: string,
  tab: string,
): string {
  const signed = signReportFormLink({ secret, exp, lang, reportType, tab });
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (key === "lang" || key === "sig" || key === "exp" || value === "") {
      continue;
    }
    params.set(key, value);
  }
  params.set("lang", lang);
  params.set("sig", signed.sig);
  params.set("exp", String(signed.exp));
  return `?${params.toString()}`;
}

function htmlError(statusCode: number, _lang: ReportLang, en: string, fr: string): ReportFormResult {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Report form</title>
</head>
<body>
<p>${escapeForHtml(en)}</p>
<p>${escapeForHtml(fr)}</p>
</body>
</html>`;
  return {
    statusCode,
    headers: {
      ...securityHeaders(),
      "Content-Type": ["text/html; charset=utf-8"],
    },
    body: html,
  };
}

function escapeForHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function flattenQuery(
  params: ReportFormEvent["queryParameters"],
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!params) {
    return out;
  }
  for (const [key, value] of Object.entries(params)) {
    const text = Array.isArray(value) ? value[0] : value;
    if (typeof text === "string") {
      out[key] = text;
    }
  }
  return out;
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function decodeBody(event: ReportFormEvent): string {
  const body = typeof event.body === "string" ? event.body : "";
  if (event.isBase64Encoded) {
    return Buffer.from(body, "base64").toString("utf8");
  }
  return body;
}

function contentTypeOf(headers: ReportFormEvent["headers"]): string {
  return (firstHeader(headers, "content-type") ?? "").toLowerCase();
}

function parseSubmission(
  body: string,
  headers: ReportFormEvent["headers"],
): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  const type = contentTypeOf(headers);
  if (type.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(body);
    const value: Record<string, unknown> = {};
    for (const [key, entry] of params.entries()) {
      value[key] = entry;
    }
    return { ok: true, value };
  }
  if (body.trim() === "") {
    return { ok: false, error: "JSON body is required." };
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

function isHoneypotFilled(company: unknown): boolean {
  return typeof company === "string" && company.trim() !== "";
}

function validateReport(
  payload: Record<string, unknown>,
): { ok: true; value: ValidReport } | { ok: false; error: string } {
  const email = typeof payload.email === "string" ? payload.email.trim() : "";
  if (email === "" || email.length > 254 || !EMAIL_RE.test(email)) {
    return { ok: false, error: "A valid email of at most 254 characters is required." };
  }

  const summary = typeof payload.summary === "string" ? payload.summary.trim() : "";
  if (summary === "") {
    return { ok: false, error: "Summary is required." };
  }
  if (summary.length > 200) {
    return { ok: false, error: "Summary must be at most 200 characters." };
  }

  const description = typeof payload.description === "string" ? payload.description : "";
  if (description.length > 4000) {
    return { ok: false, error: "Description must be at most 4000 characters." };
  }

  const reportTypeRaw = firstString(payload.reportType, payload.customfield_10049);
  const reportTypeId = resolveReportTypeId(reportTypeRaw, DEFAULT_REPORT_TYPE_ID);
  if (!reportTypeId) {
    return { ok: false, error: "reportType is not an allowed value." };
  }

  const tabRaw = firstString(payload.tab, payload.customfield_10050);
  let tabId: string | undefined;
  if (tabRaw !== undefined && tabRaw.trim() !== "") {
    tabId = resolveTabId(tabRaw);
    if (!tabId) {
      return { ok: false, error: "tab is not an allowed value." };
    }
  }

  const lang = parseLang(typeof payload.lang === "string" ? payload.lang : undefined);
  const attachment = parseAttachment(payload.attachment);
  if (!attachment.ok) {
    return attachment;
  }

  return {
    ok: true,
    value: {
      email: email.toLowerCase(),
      summary,
      description,
      reportTypeId: reportTypeId ?? DEFAULT_REPORT_TYPE_ID,
      tabId,
      lang,
      attachment: attachment.value,
    },
  };
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string") {
      return value;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }
  return undefined;
}

function parseAttachment(
  raw: unknown,
): { ok: true; value: ParsedAttachment | undefined } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: undefined };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "attachment must be an object with filename, contentType and base64." };
  }
  const record = raw as Record<string, unknown>;
  const filename = typeof record.filename === "string" ? record.filename : "";
  const contentType = typeof record.contentType === "string" ? record.contentType.trim().toLowerCase() : "";
  const base64 = typeof record.base64 === "string" ? record.base64.replace(/\s+/g, "") : "";
  if (!ALLOWED_ATTACHMENT_TYPES.has(contentType)) {
    return { ok: false, error: "attachment contentType is not allowed." };
  }
  if (base64 === "" || base64.length % 4 !== 0 || !BASE64_RE.test(base64)) {
    return { ok: false, error: "attachment base64 is invalid." };
  }
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length === 0 || bytes.length > REPORT_ATTACHMENT_MAX_BYTES) {
    return { ok: false, error: "attachment must be at most 2 MB." };
  }
  if (!attachmentBytesMatchType(contentType, bytes)) {
    return { ok: false, error: "attachment content does not match the declared contentType." };
  }
  return {
    ok: true,
    value: {
      filename: sanitizeFilename(filename),
      contentType,
      bytes,
    },
  };
}

function attachmentBytesMatchType(contentType: string, bytes: Buffer): boolean {
  switch (contentType) {
    case "image/png":
      return hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return hasPrefix(bytes, [0xff, 0xd8, 0xff]);
    case "image/gif":
      return hasAsciiPrefix(bytes, "GIF87a") || hasAsciiPrefix(bytes, "GIF89a");
    case "image/webp":
      return bytes.length >= 12 && hasAsciiPrefix(bytes, "RIFF") && bytes.subarray(8, 12).toString("ascii") === "WEBP";
    case "application/pdf":
      return hasAsciiPrefix(bytes, "%PDF-");
    case "text/plain":
      return isPlainTextAttachment(bytes);
    default:
      return false;
  }
}

function isPlainTextAttachment(bytes: Buffer): boolean {
  if (bytes.includes(0) || hasDisguisedBinaryHeader(bytes)) {
    return false;
  }
  for (const byte of bytes) {
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) {
      return false;
    }
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function hasDisguisedBinaryHeader(bytes: Buffer): boolean {
  return (
    hasPrefix(bytes, [0x4d, 0x5a]) ||
    hasPrefix(bytes, [0x7f, 0x45, 0x4c, 0x46]) ||
    hasPrefix(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ||
    hasPrefix(bytes, [0xff, 0xd8, 0xff]) ||
    hasAsciiPrefix(bytes, "GIF87a") ||
    hasAsciiPrefix(bytes, "GIF89a") ||
    (bytes.length >= 12 && hasAsciiPrefix(bytes, "RIFF") && bytes.subarray(8, 12).toString("ascii") === "WEBP") ||
    hasAsciiPrefix(bytes, "%PDF-")
  );
}

function hasPrefix(bytes: Buffer, signature: number[]): boolean {
  if (bytes.length < signature.length) {
    return false;
  }
  return signature.every((value, index) => bytes[index] === value);
}

function hasAsciiPrefix(bytes: Buffer, signature: string): boolean {
  return bytes.length >= signature.length && bytes.subarray(0, signature.length).toString("ascii") === signature;
}

export function sanitizeFilename(name: string): string {
  const base = name.replace(/\\/g, "/").split("/").pop() ?? "attachment";
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "").slice(0, 120);
  return cleaned === "" ? "attachment" : cleaned;
}

function buildIssuePayload(projectKey: string, issueTypeId: string, report: ValidReport): Record<string, unknown> {
  const fields: Record<string, unknown> = {
    project: { key: projectKey },
    issuetype: { id: issueTypeId },
    summary: report.summary,
    description: reportAdf(report),
    customfield_10049: { id: report.reportTypeId },
  };
  if (report.tabId) {
    fields.customfield_10050 = { id: report.tabId };
  }
  return { fields };
}

function reportAdf(report: ValidReport): { type: "doc"; version: 1; content: unknown[] } {
  const lines = [
    `Reporter email: ${report.email}`,
    `Report type: ${reportTypeLabel(report.reportTypeId, "en")} (${report.reportTypeId})`,
    report.tabId
      ? `Blue Intelligence tab: ${tabLabel(report.tabId, "en")} (${report.tabId})`
      : "Blue Intelligence tab: (none)",
    `Language: ${report.lang}`,
    report.description.trim() === "" ? "Description: (none)" : report.description,
  ];
  return {
    type: "doc",
    version: 1,
    content: lines.map((text) => ({
      type: "paragraph",
      content: [{ type: "text", text }],
    })),
  };
}

function customFieldRejected(body: unknown): boolean {
  if (!body || typeof body !== "object") {
    return false;
  }
  const record = body as { errors?: Record<string, unknown>; errorMessages?: unknown };
  const errors = record.errors && typeof record.errors === "object" ? Object.keys(record.errors) : [];
  if (errors.some((key) => key === "customfield_10049" || key === "customfield_10050")) {
    return true;
  }
  const messages = Array.isArray(record.errorMessages) ? record.errorMessages.join(" ") : "";
  return /customfield_10049|customfield_10050/i.test(messages);
}

function summarizeJiraError(body: unknown): string {
  try {
    return JSON.stringify(body).slice(0, 400);
  } catch {
    return "Jira returned HTTP 400.";
  }
}

function readCreatedKey(body: unknown): string | undefined {
  if (!body || typeof body !== "object") {
    return undefined;
  }
  const key = (body as { key?: unknown }).key;
  if (typeof key !== "string") {
    return undefined;
  }
  try {
    return assertIssueRef(key);
  } catch {
    return undefined;
  }
}

function readProjectKey(deps: ReportFormDeps): string {
  if (deps.projectKey) {
    return deps.projectKey();
  }
  const raw = process.env[REPORT_PROJECT_KEY_ENV];
  return typeof raw === "string" && raw.trim() !== "" ? raw : DEFAULT_REPORT_PROJECT_KEY;
}

function readIssueTypeId(deps: ReportFormDeps): string {
  const raw = deps.issueTypeId
    ? deps.issueTypeId()
    : (process.env[REPORT_ISSUE_TYPE_ID_ENV] ?? DEFAULT_REPORT_ISSUE_TYPE_ID);
  const id = String(raw).trim();
  if (!/^[0-9]+$/.test(id)) {
    throw new Error("REPORT_ISSUE_TYPE_ID must be a numeric Jira issue type id.");
  }
  return id;
}

async function enforceRateLimit(ip: string, email: string, deps: ReportFormDeps): Promise<boolean> {
  const store = deps.store ?? defaultStore();
  const now = (deps.now ?? (() => new Date()))().getTime();
  const key = rateLimitKey(ip, email);
  const current = await store.get(key);
  if (!current || now - current.windowStart >= REPORT_RATE_LIMIT_WINDOW_MS) {
    await store.set(key, { count: 1, windowStart: now });
    return false;
  }
  if (current.count >= REPORT_RATE_LIMIT_MAX) {
    return true;
  }
  await store.set(key, { count: current.count + 1, windowStart: current.windowStart });
  return false;
}

export function rateLimitKey(ip: string, email: string): string {
  const digest = createHash("sha256").update(`${ip}\n${email}`, "utf8").digest("hex");
  return `bm.report.rl.${digest}`;
}

function defaultStore(): RateLimitStore {
  return {
    get: async (key) => kvs.get<RateLimitRecord>(key),
    set: async (key, value) => {
      await kvs.set(key, value, { ttl: { value: 15, unit: "MINUTES" } });
    },
  };
}

export function callerIp(headers: ReportFormEvent["headers"]): string {
  const forwarded = firstHeader(headers, "x-forwarded-for");
  if (forwarded) {
    const hop = forwarded.split(",")[0]?.trim();
    if (hop) {
      return hop;
    }
  }
  return firstHeader(headers, "x-real-ip") ?? "unknown";
}

function firstHeader(
  headers: ReportFormEvent["headers"],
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

async function uploadIssueAttachment(
  issueKey: string,
  file: AttachmentUpload,
): Promise<{ ok: boolean; status: number }> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(file.bytes)], { type: file.contentType });
  form.append("file", blob, file.filename);
  const encoded = new Response(form);
  const contentType = encoded.headers.get("content-type");
  if (!contentType) {
    return { ok: false, status: 500 };
  }
  const body = await encoded.arrayBuffer();
  const response = await api.asApp().requestJira(
    assumeTrustedRoute(`/rest/api/3/issue/${assertIssueRef(issueKey)}/attachments`),
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "X-Atlassian-Token": "no-check",
        "Content-Type": contentType,
      },
      body,
    },
  );
  return { ok: response.ok, status: response.status };
}

function securityHeaders(): Record<string, string[]> {
  return {
    "X-Content-Type-Options": ["nosniff"],
    "Referrer-Policy": ["no-referrer"],
    "Cache-Control": ["no-store"],
    "Content-Security-Policy": [REPORT_FORM_CSP],
  };
}

function jsonResult(statusCode: number, payload: unknown): ReportFormResult {
  return {
    statusCode,
    headers: {
      ...securityHeaders(),
      "Content-Type": ["application/json"],
    },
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
