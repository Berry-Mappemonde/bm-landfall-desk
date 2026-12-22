import { fetch as forgeFetch, type APIResponse, type RequestInit } from "@forge/api";
import { BLUE_INTELLIGENCE_HOST, BLUE_INTELLIGENCE_TIMEOUT_MS } from "./blue-intelligence";

const endpoint = `https://${BLUE_INTELLIGENCE_HOST}/v1/shore-watch/demo`;
const maxBytes = 64 * 1024;

type Reply = { status: "OK"; data: unknown } | { status: "UNAVAILABLE"; reason: string };
type ResponseBody = Pick<APIResponse, "ok" | "status" | "headers" | "arrayBuffer"> & {
  redirected?: boolean;
  body?: ReadableStream<Uint8Array> | null;
};
type Dependencies = {
  fetchFn?: (url: string, init: RequestInit) => Promise<ResponseBody>;
  timeoutMs?: number;
};
const unavailable = (reason: string): Reply => ({ status: "UNAVAILABLE", reason });

async function readBytes(response: ResponseBody, signal: AbortSignal): Promise<Uint8Array | null> {
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) return null;
  const encoding = response.headers.get("content-encoding")?.toLowerCase();
  const compressed = encoding && encoding !== "identity";
  // Forge's declared APIResponse only guarantees arrayBuffer(). Without a reader,
  // require a bounded, uncompressed body before allocating the buffer.
  if (!response.body?.getReader) {
    if (length === null || compressed) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.length === Number(length) ? bytes : null;
  }

  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) {
        if (!compressed && length !== null && offset !== Number(length)) return null;
        return bytes.subarray(0, offset);
      }
      if (offset + value.length > maxBytes) {
        cancel();
        return null;
      }
      bytes.set(value, offset);
      offset += value.length;
    }
    return null;
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

/** Fixed, read-only demo transport. Callers must validate the returned JSON before use. */
export async function fetchShoreWatch(deps: Dependencies = {}): Promise<Reply> {
  const fetchFn = deps.fetchFn ?? forgeFetch;
  const controller = new AbortController();
  const signal = controller.signal;
  const read = async (): Promise<Reply> => {
    const response: ResponseBody = await fetchFn(endpoint, {
      method: "GET", redirect: "error", headers: { Accept: "application/json" }, signal,
    });
    signal.throwIfAborted();
    if (response.redirected) return unavailable("Shore Watch refused a redirect.");
    if (response.status === 404) return unavailable("Shore Watch demo route not found (HTTP 404). It may not be deployed.");
    if (!response.ok || response.status !== 200) return unavailable("Shore Watch returned an unexpected HTTP status.");
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return unavailable("Shore Watch did not return JSON.");
    const bytes = await readBytes(response, signal);
    signal.throwIfAborted();
    if (!bytes) return unavailable("Shore Watch could not verify the response size (64 KiB maximum).");
    return { status: "OK", data: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Race the entire read. A stalled fetch or body may ignore cancellation.
    return await Promise.race([
      read(),
      new Promise<Reply>(resolve => {
        timer = setTimeout(() => {
          resolve(unavailable("Shore Watch request timed out."));
          controller.abort();
        }, deps.timeoutMs ?? BLUE_INTELLIGENCE_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return unavailable("Shore Watch could not retrieve valid JSON.");
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    controller.abort();
  }
}
