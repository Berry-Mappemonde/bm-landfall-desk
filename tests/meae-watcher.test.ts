import { describe, expect, it } from "vitest";
import capture from "../src/data/meae-colombia-2026-12-22.json";
import { compareMeae, isMeaePage, torontoTime } from "../src/domain/meae";
import { inspectCapture } from "../src/meae-watcher";

const { page } = capture;
const clock = "2026-12-22T18:00:00Z";
const later = () => ({
  ...structuredClone(page), fetchedAt: clock, fetchedAtToronto: torontoTime(clock), sha256: "a".repeat(64),
});

describe("MEAE snapshots · metadata and change detection", () => {
  it("keeps the dated observation distinct from the zone heading and an actual change", () => {
    expect(isMeaePage(page)).toBe(true);
    expect(page.items).toHaveLength(7);
    expect(page.items.find(i => i.link === capture.selectedLink)).toMatchObject({
      country: "Colombie", date: "2026-12-18", title: "Situation sécuritaire",
    });
    expect(capture.level).toBeNull();
    expect(capture.security.date).toBe("2026-09-21");
    expect(capture.security.fetchedAtToronto).toBe(torontoTime(capture.security.fetchedAt));
    expect(compareMeae(null, page, clock)).toBe("BASELINE");
    expect(compareMeae(page, page, clock)).toBe("DUPLICATE");
    expect(torontoTime("2026-07-05T02:00:00Z")).toBe("2026-07-04T22:00:00-04:00");
  });

  it("ignores order, layout and date-only churn, flags revised, new and removed items", () => {
    const next = later();
    next.items.reverse();
    next.items[0].date = "2026-12-21";
    expect(compareMeae(page, next, clock)).toBe("UNCHANGED");
    next.items[0].materialSha256 = "c".repeat(64);
    expect(compareMeae(page, next, clock)).toBe("REVIEW_CHANGE");
    next.items.shift();
    expect(compareMeae(page, next, clock)).toBe("REVIEW_CHANGE");
    expect(compareMeae({ ...page, items: page.items.slice(1) }, later(), clock)).toBe("REVIEW_CHANGE");
  });

  it("rejects stale or future observations, conflicts and regressions", () => {
    expect(compareMeae(null, page, "2026-12-23T16:19:14Z")).toBe("STALE");
    expect(compareMeae(null, page, "2026-12-22T16:19:13Z")).toBe("INVALID");
    expect(compareMeae(later(), page, clock)).toBe("OUT_OF_ORDER");
    const conflict = { ...page, items: page.items.slice(1) };
    expect(compareMeae(page, conflict, clock)).toBe("CONFLICT");
    expect(compareMeae(page, { ...conflict, sha256: later().sha256 }, clock)).toBe("CONFLICT");
  });

  it("refuses malformed provenance and duplicated links", () => {
    for (const patch of [
      { httpStatus: 404 }, { sha256: "bad" }, { fetchedAtToronto: clock },
      { attribution: "" }, { url: page.url + "?test" }, { items: [] },
      { items: [...page.items, page.items[0]] },
      { items: [{ ...page.items[0], date: "2026-02-30" }] },
      { items: [{ ...page.items[0], link: "https://example.invalid/" }] },
    ]) expect(compareMeae(null, { ...page, ...patch }, clock)).toBe("INVALID");
  });

  it("never interprets a failed GET, homepage or oversized response as a withdrawal", () => {
    const input = { ...page, bytes: Buffer.from("<html>Accueil</html>") };
    for (const sample of [input, { ...input, httpStatus: 503 }, { ...input, bytes: Buffer.alloc(2_000_001) }]) {
      expect(() => inspectCapture(sample, page, clock)).toThrow();
    }
  });
});
