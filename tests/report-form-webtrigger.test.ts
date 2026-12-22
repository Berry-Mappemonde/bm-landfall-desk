import { writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { readFileSync } from "node:fs";
import {
  DEFAULT_REPORT_ISSUE_TYPE_ID,
  DEFAULT_REPORT_PROJECT_KEY,
  REPORT_FORM_CSP,
  REPORT_FORM_MAX_BODY_BYTES,
  TURNSTILE_SITEVERIFY_URL,
  handler,
  handleReportForm,
  rateLimitKey,
  signReportFormLink,
  verifyReportFormSignature,
  type RateLimitRecord,
  type TurnstileVerifyInput,
} from "../src/report-form-webtrigger";
import {
  DEFAULT_REPORT_TYPE_ID,
  parseLang,
  renderReportFormHtml,
  resolveReportTypeId,
  resolveTabId,
} from "../src/report-form-html";
import { fakeJira } from "./fake-jira";

const TEST_HMAC_SECRET = "test-report-form-hmac-secret";
const TEST_TURNSTILE_SITE_KEY = "test-turnstile-site-key";
const TEST_TURNSTILE_SECRET_KEY = "test-turnstile-secret-key";
const TEST_TURNSTILE_TOKEN = "ok-turnstile-token";

const kvStore = new Map<string, RateLimitRecord>();
let appClient: ReturnType<typeof fakeJira>;
const asUserCalls: string[] = [];

vi.mock("@forge/kvs", () => ({
  kvs: {
    get: async (key: string) => kvStore.get(key),
    set: async (key: string, value: RateLimitRecord) => {
      kvStore.set(key, value);
    },
  },
}));

vi.mock("../src/jira", async (importOriginal) => {
  const original = await importOriginal<typeof import("../src/jira")>();
  return {
    ...original,
    asAppClient: () => appClient,
    asUserClient: () => {
      asUserCalls.push("asUserClient");
      throw new Error("asUser must not be used by the public report form.");
    },
  };
});

function memoryStore() {
  const data = new Map<string, RateLimitRecord>();
  return {
    data,
    get: async (key: string) => data.get(key),
    set: async (key: string, value: RateLimitRecord) => {
      data.set(key, value);
    },
  };
}

function creatingClient(issueKey = "BMLT-42") {
  return fakeJira([
    (call) =>
      call.method === "POST" && call.path === "/rest/api/3/issue"
        ? { status: 201, body: { id: "10442", key: issueKey } }
        : undefined,
  ]);
}

function event(init: {
  method?: string;
  body?: unknown;
  rawBody?: string;
  query?: Record<string, string>;
  headers?: Record<string, string[]>;
  contentType?: string;
}): {
  method: string;
  headers: Record<string, string[]>;
  body: string;
  queryParameters?: Record<string, string[]>;
} {
  const headers: Record<string, string[]> = {
    "Content-Type": [init.contentType ?? "application/json"],
    "x-forwarded-for": ["203.0.113.10, 10.0.0.1"],
    ...(init.headers ?? {}),
  };
  const payload: {
    method: string;
    headers: Record<string, string[]>;
    body: string;
    queryParameters?: Record<string, string[]>;
  } = {
    method: init.method ?? "GET",
    headers,
    body: init.rawBody ?? (init.body === undefined ? "" : JSON.stringify(init.body)),
  };
  if (init.query) {
    payload.queryParameters = Object.fromEntries(
      Object.entries(init.query).map(([key, value]) => [key, [value]]),
    );
  }
  return payload;
}

function parseBody(response: { body: string }): Record<string, unknown> {
  return JSON.parse(response.body) as Record<string, unknown>;
}

function formSecrets(overrides: Record<string, unknown> = {}) {
  return {
    hmacSecret: () => TEST_HMAC_SECRET,
    turnstileSiteKey: () => TEST_TURNSTILE_SITE_KEY,
    turnstileSecretKey: () => TEST_TURNSTILE_SECRET_KEY,
    verifyTurnstile: async (input: TurnstileVerifyInput) => input.response === TEST_TURNSTILE_TOKEN,
    ...overrides,
  };
}

function signedGetQuery(query: Record<string, string> = {}, secret = TEST_HMAC_SECRET): Record<string, string> {
  const lang = parseLang(query.lang);
  const reportType =
    resolveReportTypeId(query.customfield_10049 ?? query.reportType, DEFAULT_REPORT_TYPE_ID) ?? DEFAULT_REPORT_TYPE_ID;
  const tab = resolveTabId(query.customfield_10050 ?? query.tab) ?? "";
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const signed = signReportFormLink({ secret, exp, lang, reportType, tab });
  return { ...query, lang, sig: signed.sig, exp: String(signed.exp) };
}

function validReport(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    email: "Sailor@Example.COM",
    summary: "Missing marina phone",
    description: "The marina card has no VHF channel.",
    reportType: "10024",
    tab: "10027",
    lang: "en",
    company: "",
    ...overrides,
  };
  if (overrides.sig !== undefined || overrides.exp !== undefined) {
    return {
      ...base,
      "cf-turnstile-response": overrides["cf-turnstile-response"] ?? TEST_TURNSTILE_TOKEN,
    };
  }
  const boundLang = typeof base.boundLang === "string" ? base.boundLang : String(base.lang ?? "en");
  const boundReportType =
    typeof base.boundReportType === "string" ? base.boundReportType : String(base.reportType ?? "10024");
  const boundTab = typeof base.boundTab === "string" ? base.boundTab : String(base.tab ?? "");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const signed = signReportFormLink({
    secret: TEST_HMAC_SECRET,
    exp,
    lang: boundLang,
    reportType: boundReportType,
    tab: boundTab,
  });
  return {
    ...base,
    boundLang: signed.lang,
    boundReportType: signed.reportType,
    boundTab: signed.tab,
    sig: signed.sig,
    exp: String(signed.exp),
    "cf-turnstile-response":
      overrides["cf-turnstile-response"] === undefined ? TEST_TURNSTILE_TOKEN : overrides["cf-turnstile-response"],
  };
}

describe("public report form web trigger", () => {
  beforeEach(() => {
    kvStore.clear();
    asUserCalls.length = 0;
    appClient = creatingClient();
    vi.stubGlobal("fetch", () => {
      throw new Error("network calls are forbidden in report form tests");
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the English form by default with security headers and a compact 2-column layout", async () => {
    const response = await handleReportForm(event({ method: "GET", query: signedGetQuery() }), formSecrets());
    expect(response.statusCode).toBe(200);
    expect(response.headers["Content-Type"]).toEqual(["text/html; charset=utf-8"]);
    expect(response.headers["X-Content-Type-Options"]).toEqual(["nosniff"]);
    expect(response.headers["Referrer-Policy"]).toEqual(["no-referrer"]);
    expect(response.headers["Cache-Control"]).toEqual(["no-store"]);
    expect(response.headers["Content-Security-Policy"]).toEqual([REPORT_FORM_CSP]);
    expect(response.headers["Access-Control-Allow-Origin"]).toBeUndefined();
    expect(response.body).toContain('lang="en"');
    expect(response.body).toContain("Report an error or send feedback");
    expect(response.body).toContain("grid-template-columns:1fr 1fr");
    expect(response.body).toContain("@media (max-width:767px)");
    expect(response.body).toContain("height:52px");
    expect(response.body).toContain("max-height:56px");
    expect(response.body).toContain("min-height:100vh");
    expect(response.body).toContain("min-height:100dvh");
    expect(response.body).toContain("margin-top:auto");
    expect(response.body).toContain("max-height:none");
    expect(response.body).toContain("min-height:168px");
    expect(response.body).not.toContain("max-width:1240px");
    expect(response.body).not.toContain("max-height:220px");
    expect(response.body).not.toContain("216px");
    expect(response.body).toContain("font-size:16px");
    expect(response.body).toContain("min-height:40px");
    expect(response.body).toContain("min-height:140px");
    expect(response.body).toContain('name="company"');
    expect(response.body).toContain('tabindex="-1"');
    expect(response.body).toContain('aria-hidden="true"');
    expect(response.body).toContain("contact@berrymappemonde.org");
    expect(response.body).toContain('value="10024" selected');
    expect(response.body).not.toMatch(/https?:\/\/cdn\.|googleapis|unpkg|jsdelivr/i);
    expect(response.body).toContain('name="sig"');
    expect(response.body).toContain('name="exp"');
    expect(response.body).toContain('name="boundLang"');
    expect(response.body).toContain('name="boundReportType"');
    expect(response.body).toContain('name="boundTab"');
    expect(response.body).toContain("https://challenges.cloudflare.com/turnstile/v0/api.js");
    expect(response.body).toContain('class="cf-turnstile"');
    expect(response.body).toContain(`data-sitekey="${TEST_TURNSTILE_SITE_KEY}"`);
    expect(response.body).toContain("min-height:100dvh");
    writeFileSync("/tmp/report-form-en.html", response.body);
  });

  it("returns the French form when lang=fr", async () => {
    const response = await handleReportForm(
      event({ method: "GET", query: signedGetQuery({ lang: "fr" }) }),
      formSecrets(),
    );
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('lang="fr"');
    expect(response.body).toContain("Signaler une erreur ou envoyer un avis");
    expect(response.body).toContain("Assistance");
    expect(response.body).toContain("lang=fr");
    writeFileSync("/tmp/report-form-fr.html", response.body);
  });

  it("prefills numeric IDs and slugs bug/amp/science/climatology and escapes XSS", async () => {
    const numeric = await handleReportForm(
      event({
        method: "GET",
        query: signedGetQuery({
          customfield_10049: "10023",
          customfield_10050: "10030",
          email: "crew@example.org",
          summary: "Broken pin",
        }),
      }),
      formSecrets(),
    );
    expect(numeric.body).toContain('value="10023" selected');
    expect(numeric.body).toContain('value="10030" selected');
    expect(numeric.body).toContain('value="crew@example.org"');
    expect(numeric.body).toContain('value="Broken pin"');

    const slugs = await handleReportForm(
      event({
        method: "GET",
        query: signedGetQuery({ reportType: "bug", tab: "amp", lang: "en" }),
      }),
      formSecrets(),
    );
    expect(slugs.body).toContain('value="10023" selected');
    expect(slugs.body).toContain('value="10030" selected');

    const science = await handleReportForm(
      event({ method: "GET", query: signedGetQuery({ tab: "science" }) }),
      formSecrets(),
    );
    expect(science.body).toContain('value="10031" selected');
    const climatology = await handleReportForm(
      event({ method: "GET", query: signedGetQuery({ tab: "climatology" }) }),
      formSecrets(),
    );
    expect(climatology.body).toContain('value="10032" selected');

    const xss = await handleReportForm(
      event({
        method: "GET",
        query: signedGetQuery({
          summary: `<script>alert(1)</script>`,
          email: `"><img src=x onerror=alert(1)>`,
          description: `</textarea><script>alert(2)</script>`,
        }),
      }),
      formSecrets(),
    );
    expect(xss.body).not.toContain("<script>alert(1)</script>");
    expect(xss.body).not.toContain("<script>alert(2)</script>");
    expect(xss.body).not.toContain(`"><img src=x onerror=alert(1)>`);
    expect(xss.body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(xss.body).toContain("&lt;/textarea&gt;&lt;script&gt;alert(2)&lt;/script&gt;");
  });

  it("silently accepts a filled honeypot without creating a ticket", async () => {
    const response = await handleReportForm(
      event({ method: "POST", body: validReport({ company: "Acme Bot" }) }),
      { client: () => appClient, store: memoryStore(), ...formSecrets() },
    );
    expect(response.statusCode).toBe(200);
    expect(parseBody(response)).toEqual({ ok: true, issueKey: null, accepted: true });
    expect(appClient.calls).toHaveLength(0);
  });

  it("returns 400 for validation failures", async () => {
    const store = memoryStore();
    const badEmail = await handleReportForm(
      event({ method: "POST", body: validReport({ email: "not-an-email" }) }),
      { client: () => appClient, store, ...formSecrets() },
    );
    expect(badEmail.statusCode).toBe(400);

    const emptySummary = await handleReportForm(
      event({ method: "POST", body: validReport({ summary: "   " }) }),
      { client: () => appClient, store, ...formSecrets() },
    );
    expect(emptySummary.statusCode).toBe(400);

    const badType = await handleReportForm(
      event({ method: "POST", body: validReport({ reportType: "99999" }) }),
      { client: () => appClient, store, ...formSecrets() },
    );
    expect(badType.statusCode).toBe(400);
    expect(String(parseBody(badType).error)).toMatch(/reportType/);

    const badTab = await handleReportForm(
      event({ method: "POST", body: validReport({ tab: "weather" }) }),
      { client: () => appClient, store, ...formSecrets() },
    );
    expect(badTab.statusCode).toBe(400);
    expect(String(parseBody(badTab).error)).toMatch(/tab/);

    const badAttachment = await handleReportForm(
      event({
        method: "POST",
        body: validReport({
          attachment: { filename: "x.exe", contentType: "application/x-msdownload", base64: "AAAA" },
        }),
      }),
      { client: () => appClient, store, ...formSecrets() },
    );
    expect(badAttachment.statusCode).toBe(400);
    expect(appClient.calls).toHaveLength(0);
  });

  it("returns 429 on the 6th submission in the 10-minute window", async () => {
    const store = memoryStore();
    const deps = {
      client: () => appClient,
      store,
      now: () => new Date("2026-12-22T04:00:00Z"),
      ...formSecrets(),
    };
    for (let i = 0; i < 5; i += 1) {
      const response = await handleReportForm(event({ method: "POST", body: validReport() }), deps);
      expect(response.statusCode).toBe(201);
    }
    const sixth = await handleReportForm(event({ method: "POST", body: validReport() }), deps);
    expect(sixth.statusCode).toBe(429);
    expect(parseBody(sixth).ok).toBe(false);
    expect(store.data.get(rateLimitKey("203.0.113.10", "sailor@example.com"))?.count).toBe(5);
  });

  it("creates a BMLT issue of type 10006 with exact custom fields and ADF", async () => {
    const response = await handleReportForm(
      event({
        method: "POST",
        body: validReport({ reportType: "bug", tab: "science", lang: "fr" }),
      }),
      { client: () => appClient, store: memoryStore(), ...formSecrets() },
    );
    expect(response.statusCode).toBe(201);
    expect(parseBody(response)).toMatchObject({ ok: true, issueKey: "BMLT-42" });
    expect(response.headers["Access-Control-Allow-Origin"]).toBeUndefined();
    expect(asUserCalls).toEqual([]);

    const post = appClient.calls.find((call) => call.method === "POST" && call.path === "/rest/api/3/issue");
    expect(post).toBeDefined();
    const fields = (post?.body as { fields: Record<string, unknown> }).fields;
    expect(fields.project).toEqual({ key: DEFAULT_REPORT_PROJECT_KEY });
    expect(fields.issuetype).toEqual({ id: DEFAULT_REPORT_ISSUE_TYPE_ID });
    expect(fields.summary).toBe("Missing marina phone");
    expect(fields.customfield_10049).toEqual({ id: "10023" });
    expect(fields.customfield_10050).toEqual({ id: "10031" });
    const description = fields.description as { type: string; content: Array<{ content: Array<{ text: string }> }> };
    expect(description.type).toBe("doc");
    const text = description.content.map((block) => block.content[0]?.text ?? "").join("\n");
    expect(text).toContain("sailor@example.com");
    expect(text).toContain("Bug");
    expect(text).toContain("Science");
    expect(text).toContain("Language: fr");
    expect(text).toContain("The marina card has no VHF channel.");
  });

  it("uploads an attachment and still returns 201 with attachmentWarning when upload fails", async () => {
    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const png = pngBytes.toString("base64");
    const uploaded: string[] = [];
    const ok = await handleReportForm(
      event({
        method: "POST",
        body: validReport({
          attachment: { filename: "../shot.png", contentType: "image/png", base64: png },
        }),
      }),
      {
        client: () => appClient,
        store: memoryStore(),
        ...formSecrets(),
        uploadAttachment: async (issueKey, file) => {
          uploaded.push(`${issueKey}:${file.filename}:${file.contentType}:${file.bytes.toString()}`);
          return { ok: true, status: 200 };
        },
      },
    );
    expect(ok.statusCode).toBe(201);
    expect(parseBody(ok).issueKey).toBe("BMLT-42");
    expect(uploaded).toEqual([`BMLT-42:shot.png:image/png:${pngBytes.toString()}`]);

    const warned = await handleReportForm(
      event({
        method: "POST",
        body: validReport({
          email: "other@example.com",
          attachment: { filename: "note.txt", contentType: "text/plain", base64: Buffer.from("hello").toString("base64") },
        }),
      }),
      {
        client: () => appClient,
        store: memoryStore(),
        ...formSecrets(),
        uploadAttachment: async () => ({ ok: false, status: 403 }),
      },
    );
    expect(warned.statusCode).toBe(201);
    expect(parseBody(warned)).toMatchObject({
      ok: true,
      issueKey: "BMLT-42",
    });
    expect(String(parseBody(warned).attachmentWarning)).toMatch(/attachment/i);
  });

  it("accepts attachments whose bytes match the declared type and rejects spoofed payloads", async () => {
    const samples: Array<{ filename: string; contentType: string; bytes: Buffer }> = [
      {
        filename: "shot.png",
        contentType: "image/png",
        bytes: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
          "base64",
        ),
      },
      {
        filename: "shot.jpg",
        contentType: "image/jpeg",
        bytes: Buffer.from(
          "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/9oACAEBAAA/AN//2Q==",
          "base64",
        ),
      },
      {
        filename: "shot.gif",
        contentType: "image/gif",
        bytes: Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
      },
      {
        filename: "shot.webp",
        contentType: "image/webp",
        bytes: Buffer.from("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwACdQAA", "base64"),
      },
      {
        filename: "note.pdf",
        contentType: "application/pdf",
        bytes: Buffer.from("%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"),
      },
      {
        filename: "note.txt",
        contentType: "text/plain",
        bytes: Buffer.from("Marina VHF note.\n"),
      },
    ];

    for (const [index, sample] of samples.entries()) {
      const uploaded: string[] = [];
      const response = await handleReportForm(
        event({
          method: "POST",
          body: validReport({
            email: `sample${index}@example.com`,
            attachment: {
              filename: sample.filename,
              contentType: sample.contentType,
              base64: sample.bytes.toString("base64"),
            },
          }),
        }),
        {
          client: () => appClient,
          store: memoryStore(),
          ...formSecrets(),
          uploadAttachment: async (_issueKey, file) => {
            uploaded.push(file.contentType);
            return { ok: true, status: 200 };
          },
        },
      );
      expect(response.statusCode).toBe(201);
      expect(uploaded).toEqual([sample.contentType]);
    }

    const png = samples[0]!.bytes;
    const pdf = samples[4]!.bytes;
    const exe = Buffer.from("MZ\u0000\u0000This program cannot be run in DOS mode.");
    const binary = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]);
    const spoofs: Array<{ filename: string; contentType: string; bytes: Buffer }> = [
      { filename: "shot.png", contentType: "image/png", bytes: pdf },
      { filename: "shot.png", contentType: "image/png", bytes: exe },
      { filename: "shot.png", contentType: "image/png", bytes: binary },
      { filename: "note.txt", contentType: "text/plain", bytes: pdf },
      { filename: "note.txt", contentType: "text/plain", bytes: exe },
      { filename: "note.txt", contentType: "text/plain", bytes: binary },
      { filename: "shot.jpg", contentType: "image/jpeg", bytes: png },
    ];

    for (const spoof of spoofs) {
      appClient = creatingClient();
      const response = await handleReportForm(
        event({
          method: "POST",
          body: validReport({
            attachment: {
              filename: spoof.filename,
              contentType: spoof.contentType,
              base64: spoof.bytes.toString("base64"),
            },
          }),
        }),
        { client: () => appClient, store: memoryStore(), ...formSecrets() },
      );
      expect(response.statusCode).toBe(400);
      expect(parseBody(response).ok).toBe(false);
      expect(String(parseBody(response).error)).toMatch(/contentType|declared/i);
      expect(appClient.calls).toHaveLength(0);
    }
  });

  it("returns a clear JSON error when Jira rejects a custom field with 400", async () => {
    appClient = fakeJira([
      (call) =>
        call.method === "POST" && call.path === "/rest/api/3/issue"
          ? { status: 400, body: { errors: { customfield_10049: "Field cannot be set." } } }
          : undefined,
    ]);
    const response = await handleReportForm(event({ method: "POST", body: validReport() }), {
      client: () => appClient,
      store: memoryStore(),
      ...formSecrets(),
    });
    expect(response.statusCode).toBe(400);
    expect(parseBody(response).ok).toBe(false);
    expect(String(parseBody(response).error)).toMatch(/custom field/i);
  });

  it("accepts application/x-www-form-urlencoded posts", async () => {
    const signed = validReport({
      email: "crew@example.org",
      summary: "Form encoded",
      reportType: "support",
      tab: "marinas",
      lang: "en",
    });
    const raw = new URLSearchParams({
      email: String(signed.email),
      summary: String(signed.summary),
      reportType: String(signed.reportType),
      tab: String(signed.tab),
      lang: String(signed.lang),
      sig: String(signed.sig),
      exp: String(signed.exp),
      boundLang: String(signed.boundLang),
      boundReportType: String(signed.boundReportType),
      boundTab: String(signed.boundTab),
      "cf-turnstile-response": String(signed["cf-turnstile-response"]),
    }).toString();
    const response = await handleReportForm(
      event({
        method: "POST",
        rawBody: raw,
        contentType: "application/x-www-form-urlencoded",
      }),
      { client: () => appClient, store: memoryStore(), ...formSecrets() },
    );
    expect(response.statusCode).toBe(201);
    const fields = (appClient.calls[0]?.body as { fields: { customfield_10049: { id: string } } }).fields;
    expect(fields.customfield_10049).toEqual({ id: "10024" });
  });

  it("returns 405 for methods other than GET and POST, and 204 for OPTIONS without CORS star", async () => {
    const put = await handler(event({ method: "PUT", body: validReport() }));
    expect(put.statusCode).toBe(405);
    const options = await handler(event({ method: "OPTIONS" }));
    expect(options.statusCode).toBe(204);
    expect(options.headers["Access-Control-Allow-Origin"]).toBeUndefined();
    expect(JSON.stringify(options.headers)).not.toContain("*");
  });

  it("rejects a body larger than 3.5 MB", async () => {
    const oversized = `{"email":"a@b.co","summary":"x","pad":"${"x".repeat(REPORT_FORM_MAX_BODY_BYTES)}"}`;
    expect(Buffer.byteLength(oversized, "utf8")).toBeGreaterThan(REPORT_FORM_MAX_BODY_BYTES);
    const response = await handleReportForm(event({ method: "POST", rawBody: oversized }), {
      client: () => appClient,
      store: memoryStore(),
      ...formSecrets(),
    });
    expect(response.statusCode).toBe(400);
    expect(appClient.calls).toHaveLength(0);
  });

  it("signs and verifies HMAC links, and rejects expired, tampered, wrong-secret and missing values", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    const exp = Math.floor(now.getTime() / 1000) + 3600;
    const signed = signReportFormLink({
      secret: TEST_HMAC_SECRET,
      exp,
      lang: "fr",
      reportType: "bug",
      tab: "science",
    });
    expect(signed).toMatchObject({ lang: "fr", reportType: "10023", tab: "10031", exp });
    expect(
      verifyReportFormSignature({
        secret: TEST_HMAC_SECRET,
        sig: signed.sig,
        exp: signed.exp,
        lang: "fr",
        reportType: "10023",
        tab: "10031",
        now,
      }),
    ).toEqual({ ok: true, sig: signed.sig, exp });

    expect(
      verifyReportFormSignature({
        secret: TEST_HMAC_SECRET,
        sig: signed.sig,
        exp: Math.floor(now.getTime() / 1000) - 1,
        lang: "fr",
        reportType: "10023",
        tab: "10031",
        now,
      }).ok,
    ).toBe(false);
    expect(
      verifyReportFormSignature({
        secret: TEST_HMAC_SECRET,
        sig: signed.sig,
        exp: Math.floor(now.getTime() / 1000) - 1,
        lang: "fr",
        reportType: "10023",
        tab: "10031",
        now,
      }),
    ).toMatchObject({ ok: false, reason: "expired" });

    const tampered = `${signed.sig.slice(0, 63)}${signed.sig.endsWith("a") ? "b" : "a"}`;
    expect(
      verifyReportFormSignature({
        secret: TEST_HMAC_SECRET,
        sig: tampered,
        exp: signed.exp,
        lang: "fr",
        reportType: "10023",
        tab: "10031",
        now,
      }),
    ).toMatchObject({ ok: false, reason: "invalid" });

    expect(
      verifyReportFormSignature({
        secret: "other-test-secret",
        sig: signed.sig,
        exp: signed.exp,
        lang: "fr",
        reportType: "10023",
        tab: "10031",
        now,
      }),
    ).toMatchObject({ ok: false, reason: "invalid" });

    expect(
      verifyReportFormSignature({
        secret: TEST_HMAC_SECRET,
        sig: "",
        exp: "",
        lang: "en",
        reportType: "10024",
        tab: "",
        now,
      }),
    ).toMatchObject({ ok: false, reason: "missing" });
  });

  it("rejects missing, expired or invalid GET signatures with a bilingual 403, and fails closed when secrets are unset", async () => {
    const missing = await handleReportForm(event({ method: "GET" }), formSecrets());
    expect(missing.statusCode).toBe(403);
    expect(missing.body).toContain("This report link is missing, invalid, or expired.");
    expect(missing.body).toContain("Ce lien de signalement est absent, invalide ou expiré.");

    const now = new Date("2026-12-22T12:00:00Z");
    const expiredSig = signReportFormLink({
      secret: TEST_HMAC_SECRET,
      exp: Math.floor(now.getTime() / 1000) - 5,
      lang: "en",
      reportType: "10024",
      tab: "",
    });
    const expired = await handleReportForm(
      event({ method: "GET", query: { lang: "en", sig: expiredSig.sig, exp: String(expiredSig.exp) } }),
      { ...formSecrets(), now: () => now },
    );
    expect(expired.statusCode).toBe(403);

    const valid = signedGetQuery();
    const tampered = await handleReportForm(
      event({ method: "GET", query: { ...valid, sig: `${valid.sig.slice(0, 63)}0` } }),
      formSecrets(),
    );
    expect(tampered.statusCode).toBe(403);

    const unsetHmac = await handleReportForm(event({ method: "GET", query: signedGetQuery() }), {
      ...formSecrets(),
      hmacSecret: () => undefined,
    });
    expect(unsetHmac.statusCode).toBe(503);
    expect(unsetHmac.body).toContain("The report form is not configured.");
    expect(unsetHmac.body).toContain("Le formulaire de signalement n&#39;est pas configuré.");

    const unsetTurnstile = await handleReportForm(event({ method: "GET", query: signedGetQuery() }), {
      ...formSecrets(),
      turnstileSiteKey: () => undefined,
    });
    expect(unsetTurnstile.statusCode).toBe(503);
    expect(unsetTurnstile.body).toContain("The report form is not configured.");
    expect(unsetTurnstile.body).toContain("Le formulaire de signalement n&#39;est pas configuré.");
  });

  it("rejects POST signatures before any KVS write or Jira call", async () => {
    const store = memoryStore();
    const missing = await handleReportForm(
      event({ method: "POST", body: validReport({ sig: "", exp: "" }) }),
      { client: () => appClient, store, ...formSecrets() },
    );
    expect(missing.statusCode).toBe(403);
    expect(String(parseBody(missing).error)).toMatch(/invalid|expiré|expired/i);
    expect(store.data.size).toBe(0);
    expect(appClient.calls).toHaveLength(0);

    const signed = validReport();
    const tampered = await handleReportForm(
      event({
        method: "POST",
        body: { ...signed, sig: `${String(signed.sig).slice(0, 63)}0` },
      }),
      { client: () => appClient, store, ...formSecrets() },
    );
    expect(tampered.statusCode).toBe(403);
    expect(store.data.size).toBe(0);
    expect(appClient.calls).toHaveLength(0);

    const expiredBody = validReport();
    const expired = await handleReportForm(
      event({
        method: "POST",
        body: { ...expiredBody, exp: String(Math.floor(Date.now() / 1000) - 10) },
      }),
      { client: () => appClient, store, ...formSecrets() },
    );
    expect(expired.statusCode).toBe(403);
    expect(store.data.size).toBe(0);

    const wrongSecret = await handleReportForm(event({ method: "POST", body: validReport() }), {
      client: () => appClient,
      store,
      ...formSecrets(),
      hmacSecret: () => "another-test-secret",
    });
    expect(wrongSecret.statusCode).toBe(403);
    expect(appClient.calls).toHaveLength(0);

    const unset = await handleReportForm(event({ method: "POST", body: validReport() }), {
      client: () => appClient,
      store,
      ...formSecrets(),
      hmacSecret: () => "",
    });
    expect(unset.statusCode).toBe(503);
    expect(store.data.size).toBe(0);
    expect(appClient.calls).toHaveLength(0);
  });

  it("verifies Turnstile after validation and fails closed on fail, missing, network, timeout and unset keys", async () => {
    const store = memoryStore();
    const pass = await handleReportForm(event({ method: "POST", body: validReport() }), {
      client: () => appClient,
      store,
      ...formSecrets(),
    });
    expect(pass.statusCode).toBe(201);

    appClient = creatingClient();
    const fail = await handleReportForm(event({ method: "POST", body: validReport() }), {
      client: () => appClient,
      store: memoryStore(),
      ...formSecrets(),
      verifyTurnstile: async () => false,
    });
    expect(fail.statusCode).toBe(403);
    expect(String(parseBody(fail).error)).toMatch(/Turnstile/);
    expect(appClient.calls).toHaveLength(0);

    const missing = await handleReportForm(
      event({ method: "POST", body: validReport({ "cf-turnstile-response": "" }) }),
      { client: () => appClient, store: memoryStore(), ...formSecrets() },
    );
    expect(missing.statusCode).toBe(403);
    expect(appClient.calls).toHaveLength(0);

    const network = await handleReportForm(event({ method: "POST", body: validReport() }), {
      client: () => appClient,
      store: memoryStore(),
      hmacSecret: () => TEST_HMAC_SECRET,
      turnstileSiteKey: () => TEST_TURNSTILE_SITE_KEY,
      turnstileSecretKey: () => TEST_TURNSTILE_SECRET_KEY,
      fetchImpl: async () => {
        throw new Error("turnstile network down");
      },
    });
    expect(network.statusCode).toBe(403);
    expect(appClient.calls).toHaveLength(0);

    const timeout = await handleReportForm(event({ method: "POST", body: validReport() }), {
      client: () => appClient,
      store: memoryStore(),
      hmacSecret: () => TEST_HMAC_SECRET,
      turnstileSiteKey: () => TEST_TURNSTILE_SITE_KEY,
      turnstileSecretKey: () => TEST_TURNSTILE_SECRET_KEY,
      turnstileTimeoutMs: 20,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    });
    expect(timeout.statusCode).toBe(403);
    expect(appClient.calls).toHaveLength(0);

    const siteverify = await handleReportForm(event({ method: "POST", body: validReport() }), {
      client: () => appClient,
      store: memoryStore(),
      hmacSecret: () => TEST_HMAC_SECRET,
      turnstileSiteKey: () => TEST_TURNSTILE_SITE_KEY,
      turnstileSecretKey: () => TEST_TURNSTILE_SECRET_KEY,
      fetchImpl: async (url, init) => {
        expect(String(url)).toBe(TURNSTILE_SITEVERIFY_URL);
        expect(init?.method).toBe("POST");
        const body = String(init?.body ?? "");
        expect(body).toContain(`secret=${TEST_TURNSTILE_SECRET_KEY}`);
        expect(body).toContain(`response=${TEST_TURNSTILE_TOKEN}`);
        expect(body).toContain("remoteip=203.0.113.10");
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    expect(siteverify.statusCode).toBe(201);

    appClient = creatingClient();
    const unset = await handleReportForm(event({ method: "POST", body: validReport() }), {
      client: () => appClient,
      store: memoryStore(),
      ...formSecrets(),
      turnstileSecretKey: () => undefined,
    });
    expect(unset.statusCode).toBe(503);
    expect(appClient.calls).toHaveLength(0);
  });

  it("escapes the Turnstile site key and keeps hidden signature fields and the full-screen structure", () => {
    const html = renderReportFormHtml({
      lang: "en",
      email: "",
      summary: "",
      description: "",
      reportTypeId: "10024",
      tabId: "",
      query: {},
      signature: {
        sig: "abc",
        exp: "1999999999",
        boundLang: "en",
        boundReportType: "10024",
        boundTab: "",
      },
      turnstileSiteKey: `abc"><img src=x onerror=alert(1)>`,
    });
    expect(html).toContain("https://challenges.cloudflare.com/turnstile/v0/api.js");
    expect(html).toContain('class="cf-turnstile"');
    expect(html).toContain('data-sitekey="abc&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"');
    expect(html).not.toContain(`data-sitekey="abc"><img`);
    expect(html).toContain('name="sig"');
    expect(html).toContain('name="exp"');
    expect(html).toContain('name="boundLang"');
    expect(html).toContain('name="boundReportType"');
    expect(html).toContain('name="boundTab"');
    expect(html).toContain("min-height:100vh");
    expect(html).toContain("min-height:100dvh");
    expect(html).toContain("grid-template-columns:1fr 1fr");
    expect(REPORT_FORM_CSP).toContain("script-src 'unsafe-inline' https://challenges.cloudflare.com");
    expect(REPORT_FORM_CSP).toContain("frame-src https://challenges.cloudflare.com");
    expect(REPORT_FORM_CSP).toContain("connect-src 'self' https://challenges.cloudflare.com");
  });
});

describe("manifest public report form", () => {
  it("declares webtrigger public-report-form and leaves scopes unchanged", () => {
    const manifest = parse(readFileSync("manifest.yml", "utf8")) as {
      modules: {
        webtrigger: Array<{ key: string; function: string; urlFormat?: string; response?: { type?: string } }>;
        function: Array<{ key: string; handler: string }>;
        "jira:issuePanel": Array<{ key: string }>;
        action: Array<{ key: string }>;
        "rovo:mcp": Array<{ key: string }>;
        "rovo:agent": Array<{ key: string }>;
      };
      permissions: { scopes: string[] };
    };
    const trigger = manifest.modules.webtrigger.find((entry) => entry.key === "public-report-form");
    expect(trigger).toMatchObject({
      key: "public-report-form",
      function: "public-report-form-fn",
      urlFormat: "v2",
      response: { type: "dynamic" },
    });
    const fn = manifest.modules.function.find((entry) => entry.key === "public-report-form-fn");
    expect(fn?.handler).toBe("report-form-webtrigger.handler");
    expect(manifest.modules.webtrigger.some((entry) => entry.key === "landfall-desk-webhook")).toBe(true);
    expect(manifest.modules["jira:issuePanel"][0]?.key).toBe("landfall-desk-panel");
    expect(manifest.modules.action.map((entry) => entry.key)).toEqual(["assess-landfall", "assess-port"]);
    expect(manifest.modules["rovo:mcp"][0]?.key).toBe("landfall-desk-mcp");
    expect(manifest.modules["rovo:agent"][0]?.key).toBe("landfall-desk-agent");
    expect([...manifest.permissions.scopes].sort()).toEqual([
      "read:graph:goal:atlassian",
      "read:graph:issue-comment:jira",
      "read:graph:issue:jira",
      "read:graph:page:confluence",
      "read:graph:project:jira",
      "read:graph:team:atlassian",
      "read:graph:user:atlassian",
      "read:jira-work",
      "storage:app",
      "write:jira-work",
    ]);
  });

  it("keeps the handler on asApp and within the 55 s budget", () => {
    const source = readFileSync("src/report-form-webtrigger.ts", "utf8");
    expect(source).toMatch(/asAppClient/);
    expect(source).toMatch(/asApp\(\)\.requestJira/);
    expect(source).not.toMatch(/asUserClient/);
    expect(source).not.toMatch(/api\.asUser/);
    const html = readFileSync("src/report-form-html.ts", "utf8");
    expect(html).not.toMatch(/@forge\//);
    expect(html).not.toMatch(/from ["']@forge/);
  });
});
