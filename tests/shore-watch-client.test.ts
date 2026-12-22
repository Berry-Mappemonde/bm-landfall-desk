import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchShoreWatch } from "../src/shore-watch-client";
import { BLUE_INTELLIGENCE_TIMEOUT_MS } from "../src/blue-intelligence";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@forge/api", () => ({ fetch: request }));

const headers = { "content-type": "application/json" };
const maxBytes = 64 * 1024;
const pending = <T>() => new Promise<T>(() => {});

afterEach(() => {
  vi.useRealTimers();
  request.mockReset();
});

describe("Shore Watch demo transport", () => {
  it("makes one fixed Forge GET without browser data and leaves schema validation to the caller", async () => {
    request.mockResolvedValue(new Response('{"demo":true}', { headers: { "Content-Type": "Application/JSON; charset=UTF-8" } }));
    expect(await fetchShoreWatch()).toEqual({ status: "OK", data: { demo: true } });
    expect(request).toHaveBeenCalledExactlyOnceWith("https://api.blueintelligence.online/v1/shore-watch/demo", {
      method: "GET", redirect: "error", headers: { Accept: "application/json" }, signal: expect.any(AbortSignal),
    });
  });

  it.each([301, 401, 404, 429, 503])("distinguishes missing route from other HTTP failures (%i)", async status => {
    request.mockResolvedValue(new Response("private details", { status, headers, statusText: "private details" }));
    const reply = await fetchShoreWatch();
    expect(reply.status).toBe("UNAVAILABLE");
    expect(JSON.stringify(reply)).not.toContain("private details");
    expect(JSON.stringify(reply).includes("HTTP 404")).toBe(status === 404);
  });

  it("refuses followed redirects and suppresses upstream error details", async () => {
    request.mockResolvedValueOnce(Object.defineProperty(Response.json({}), "redirected", { value: true }));
    expect(await fetchShoreWatch()).toMatchObject({ status: "UNAVAILABLE", reason: expect.stringContaining("redirect") });
    request.mockRejectedValueOnce(new Error("private details"));
    expect(await fetchShoreWatch()).toEqual({ status: "UNAVAILABLE", reason: "Shore Watch could not retrieve valid JSON." });
  });

  it.each([
    new Response("{}", { headers: { "content-type": "text/html" } }),
    new Response("{}", { headers: { "content-type": "application/jsonp" } }),
    new Response("{", { headers }),
    new Response(Uint8Array.of(34, 255, 34), { headers }),
    new Response("{}", { headers: { ...headers, "content-length": "2.0" } }),
    new Response("{}", { headers: { ...headers, "content-length": "1" } }),
  ])("fails closed on wrong type, malformed JSON, invalid UTF-8 or invalid length %#", async response => {
    expect(await fetchShoreWatch({ fetchFn: async () => response })).toMatchObject({ status: "UNAVAILABLE" });
  });

  it("checks streamed bytes across chunks, including multi-byte UTF-8", async () => {
    const text = "é".repeat((maxBytes - 2) / 2);
    request.mockResolvedValueOnce(new Response(JSON.stringify(text), { headers }));
    expect(await fetchShoreWatch()).toEqual({ status: "OK", data: text });
    const cancel = vi.fn();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(text)));
        controller.enqueue(Uint8Array.of(32));
      },
      cancel,
    });
    request.mockResolvedValueOnce(new Response(stream, { headers }));
    expect(await fetchShoreWatch()).toMatchObject({ status: "UNAVAILABLE" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("requires verified length and identity encoding on Forge responses without a reader", async () => {
    const arrayBuffer = vi.fn(async () => new TextEncoder().encode("{}").buffer);
    const load = (extra: Record<string, string>) => fetchShoreWatch({
      fetchFn: async () => ({ ok: true, status: 200, headers: new Headers({ ...headers, ...extra }), arrayBuffer }),
    });
    expect(await load({})).toMatchObject({ status: "UNAVAILABLE" });
    expect(await load({ "content-length": String(maxBytes + 1) })).toMatchObject({ status: "UNAVAILABLE" });
    expect(await load({ "content-length": "2", "content-encoding": "gzip" })).toMatchObject({ status: "UNAVAILABLE" });
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(await load({ "content-length": "1" })).toMatchObject({ status: "UNAVAILABLE" });
    expect(await load({ "content-length": "2" })).toEqual({ status: "OK", data: {} });
  });

  it("times out a request ignoring abort at the shared default deadline", async () => {
    vi.useFakeTimers();
    request.mockImplementationOnce(() => pending());
    const reply = fetchShoreWatch();
    await vi.advanceTimersByTimeAsync(BLUE_INTELLIGENCE_TIMEOUT_MS);
    expect(await reply).toMatchObject({ status: "UNAVAILABLE", reason: expect.stringContaining("timed out") });
    expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it("bounds body reads even if cancellation hangs", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn(() => pending<void>());
    const response = new Response(new ReadableStream({ cancel }), { headers });
    const reply = fetchShoreWatch({ fetchFn: async () => response, timeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(50);
    expect(await reply).toMatchObject({ status: "UNAVAILABLE", reason: expect.stringContaining("timed out") });
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
