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
