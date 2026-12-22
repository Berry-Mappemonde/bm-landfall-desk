// Offline capture adapter. Never imported by Forge. The host supplies bytes from a polite, scheduled GET.
import { createHash } from "node:crypto";
import { compareMeae, isMeaePage, MEAE_ATTRIBUTION, torontoTime, type MeaePage } from "./domain/meae";
import { parseMeaePage } from "./meae-parser";

export function inspectCapture(
  capture: { url: string; httpStatus: number; fetchedAt: string; bytes: Uint8Array },
  previous: MeaePage | null,
  clock: string,
) {
  const { url, httpStatus, fetchedAt, bytes } = capture;
  if (httpStatus !== 200 || bytes.length > 2_000_000) throw new Error("MEAE capture unavailable or too large.");
  const page: MeaePage = {
    url, httpStatus, fetchedAt, fetchedAtToronto: torontoTime(fetchedAt),
    attribution: MEAE_ATTRIBUTION,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    items: parseMeaePage(new TextDecoder("utf-8", { fatal: true }).decode(bytes), url),
  };
  if (!isMeaePage(page)) throw new Error("Invalid MEAE capture.");
  return { page, status: compareMeae(previous, page, clock) };
}
