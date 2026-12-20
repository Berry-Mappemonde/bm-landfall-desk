import { describe, expect, it } from "vitest";
import { blueIntelligenceUrls, loadBlueIntelligence, parseBlueIntelligence } from "../src/blue-intelligence";

const ports = {
  attribution: "Marine Regions / Blue Intelligence",
  count: 1,
  items: [{ name: "Marigot", lat: 18.07, lon: -63.08, distanceFromQueryKm: 0.4, country_iso2: "MF", mrgid: 123 }],
};
const zone = { lat: 18.07, lon: -63.08, highSeas: false, eez: { name: "Saint-Martin EEZ", mrgid: 123 } };

describe("Blue Intelligence connector", () => {
  it("builds exact-host URLs with rounded coordinates", () => {
    const urls = blueIntelligenceUrls(18.07123, -63.08123);
    expect(urls.ports).toContain("https://api.blueintelligence.online/api/ports-of-entry/near?lat=18.07&lon=-63.08");
    expect(urls.zone).toContain("/api/zones/at?lat=18.07&lon=-63.08");
  });
  it("parses nearby ports and EEZ context", () => {
    const result = parseBlueIntelligence(ports, zone, 18.07, -63.08);
    expect(result.status).toBe("AVAILABLE");
    if (result.status === "AVAILABLE") {
      expect(result.nearbyPorts[0].name).toBe("Marigot");
      expect(result.zoneMrgid).toBe(123);
    }
  });
  it("falls back without throwing on HTTP failure", async () => {
    const result = await loadBlueIntelligence(
      { lat: 18.07, lon: -63.08 },
      { fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) }) },
    );
    expect(result.status).toBe("UNAVAILABLE");
  });
  it("rejects unusable positions without a request", async () => {
    let called = false;
    const result = await loadBlueIntelligence(
      { lat: 999, lon: 0 },
      { fetchFn: async () => { called = true; return { ok: true, status: 200, json: async () => ({}) }; } },
    );
    expect(result.status).toBe("UNAVAILABLE");
    expect(called).toBe(false);
  });
});

describe("port context cross-checks", () => {
  it("never infers high seas from missing or contradictory zone data", () => {
    for (const body of [{}, { eez: null }, { highSeas: false }, { ...zone, highSeas: true },
      { ...zone, lat: -18.07 }, { eez: { mrgid: -1 } }]) {
      expect(parseBlueIntelligence(ports, body, 18.07, -63.08).status).toBe("UNAVAILABLE");
    }
    expect(parseBlueIntelligence(ports, { highSeas: true, eez: null }, 18.07, -63.08))
      .toMatchObject({ status: "AVAILABLE", highSeas: true });
  });

  it("distinguishes an empty search from unusable or geographically unrelated rows", () => {
    const empty = parseBlueIntelligence({ items: [] }, zone, 18.07, -63.08);
    expect(empty).toMatchObject({ status: "AVAILABLE", nearbyPorts: [] });
    for (const lat of [94, -18.07, NaN]) {
      const bad = { items: [{ ...ports.items[0], lat }] };
      expect(parseBlueIntelligence(bad, zone, 18.07, -63.08).status).toBe("UNAVAILABLE");
    }
  });

  it("deduplicates and ranks by position and flags a different zone", () => {
    const items = [
      { name: "Farther", lat: 18.17, lon: -63.08, mrgid: 456, distanceFromQueryKm: 0 },
      { name: "Nearby", lat: 18.08, lon: -63.08, mrgid: 123 },
      { name: "Nearby", lat: 18.08, lon: -63.08, mrgid: 123 },
      { name: "No zone", lat: 18.09, lon: -63.08 },
      { name: "Outside", lat: 34, lon: -63.08 },
    ];
    const result = parseBlueIntelligence({ items }, zone, 18.07, -63.08);
    expect(result.status).toBe("AVAILABLE");
    if (result.status !== "AVAILABLE") return;
    expect(result.nearbyPorts.map(p => [p.name, p.zoneMatch, p.approximateKm])).toEqual([
      ["Nearby", "same", 1.1], ["No zone", "unknown", 2.2], ["Farther", "different", 11.1],
    ]);
    expect(result.excludedRows).toBe(2);
  });

  it("handles longitude wrap and cannot equate two missing zone IDs", () => {
    const items = [{ name: "Across", lat: 0, lon: -179.9, distanceFromQueryKm: -3 }];
    const context = parseBlueIntelligence({ items }, { eez: { name: "Test zone" } }, 0, 179.9);
    expect(context).toMatchObject({
      status: "AVAILABLE", nearbyPorts: [{ zoneMatch: "unknown", approximateKm: 22.2 }],
    });
    if (context.status === "AVAILABLE") expect(context.nearbyPorts[0].distanceKm).toBeUndefined();
  });
});
