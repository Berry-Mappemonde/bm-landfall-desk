import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { assessmentDate, evaluateLandfall } from "../src/domain/evaluator";
import { landfallCases } from "../src/domain/cases";
import {
  BLUE_INTELLIGENCE_PUBLIC_HOST,
  MARINE_AMP_MAX,
  MARINE_WAVES_ATTRIBUTION,
  MARINE_WAVES_HOST,
  loadMarineAmp,
  loadMarineConditions,
  loadMarineDepth,
  loadMarineWaves,
  marineAmpNearUrl,
  marineDepthUrl,
  marineWavesUrl,
  parseMarineAmp,
  parseMarineDepth,
  parseMarineWaves,
  type MarineFetch,
} from "../src/marine-conditions";

const checked = () => new Date("2026-12-06T09:17:21Z");
const STOP = { lat: 41.9192, lon: 8.7386 };

const WAVE_BODY = {
  current: {
    time: "2026-12-06T09:00",
    wave_height: 2.36,
    wave_direction: 242,
    wave_period: 7.95,
  },
};

const DEPTH_SEA = {
  lat: 41.92,
  lon: 8.74,
  depth_m: 1836.2,
  on_land: false,
  source: "emodnet-bathymetry",
  cached: true,
};

const DEPTH_LAND = {
  lat: 48.85,
  lon: 2.35,
  depth_m: null,
  on_land: true,
  source: "emodnet-bathymetry",
  cached: false,
};

const AMP_BODY = {
  items: [
    { id: "AMP-1", name: "Bouches de Bonifacio", lat: 41.9, lon: 8.7, distance_km: 12.4 },
    { site_id: "AMP-2", site_name: "Iles Sanguinaires" },
  ],
};

const okFetch =
  (body: unknown, seen?: string[]): MarineFetch =>
  async (url) => {
    seen?.push(url);
    return { ok: true, status: 200, json: async () => body };
  };

describe("marine conditions connector (waves, depth, AMP; context only)", () => {
  it("fetches waves, depth and AMP for the rounded stop, on the declared hosts only", async () => {
    const seen: string[] = [];
    const fetchFn: MarineFetch = async (url) => {
      seen.push(url);
      if (url.startsWith(`https://${MARINE_WAVES_HOST}/`)) {
        return { ok: true, status: 200, json: async () => WAVE_BODY };
      }
      if (url.includes("/api/depth?")) {
        return { ok: true, status: 200, json: async () => DEPTH_SEA };
      }
      return { ok: true, status: 200, json: async () => AMP_BODY };
    };
    const marine = await loadMarineConditions(STOP, { fetchFn, now: checked });
    expect(seen).toEqual([
      marineWavesUrl(41.92, 8.74),
      marineDepthUrl(41.92, 8.74),
      marineAmpNearUrl(41.92, 8.74),
    ]);
    expect(seen[0]).toContain(`https://${MARINE_WAVES_HOST}/v1/marine?`);
    expect(seen[0]).toContain("current=wave_height%2Cwave_direction%2Cwave_period");
    expect(seen[0]).toContain("latitude=41.92");
    expect(seen[0]).not.toContain("41.9192");
    expect(seen[1]).toBe(`https://${BLUE_INTELLIGENCE_PUBLIC_HOST}/api/depth?lat=41.92&lon=8.74`);
    expect(seen[2]).toBe(`https://${BLUE_INTELLIGENCE_PUBLIC_HOST}/api/amp/near?lat=41.92&lon=8.74`);
    expect(seen.join(" ")).not.toMatch(/marineregions\.org|emodnet-bathymetry\.eu/);
    expect(seen.every((url) => !url.includes("https://api.open-meteo.com"))).toBe(true);
    expect(marine.waves).toMatchObject({
      status: "AVAILABLE",
      source: "Open-Meteo Marine",
      licence: "CC-BY-4.0",
      commercialUse: "non-commercial",
      attribution: MARINE_WAVES_ATTRIBUTION,
      latitude: 41.92,
      longitude: 8.74,
      waveHeightM: 2.36,
      waveDirectionDeg: 242,
      wavePeriodS: 7.95,
      observedAt: "2026-12-06T09:00:00Z",
      ageMinutesAtCheck: 17,
    });
    expect(marine.waves.status === "AVAILABLE" && marine.waves.attribution).toContain("CC BY 4.0");
    expect(marine.waves.status === "AVAILABLE" && marine.waves.attribution).toContain("non-commercial");
    expect(marine.depth).toMatchObject({
      status: "AVAILABLE",
      depthM: 1836.2,
      onLand: false,
      cached: true,
    });
    expect(marine.amp.status).toBe("AVAILABLE");
    if (marine.amp.status === "AVAILABLE") {
      expect(marine.amp.areas.map((area) => area.id)).toEqual(["AMP-1", "AMP-2"]);
    }
    expect(marine).not.toHaveProperty("verdict");
  });

  it("falls back to UNAVAILABLE on HTTP errors, network failure and timeout, never throwing", async () => {
    const httpError = await loadMarineWaves(STOP, {
      fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    });
    expect(httpError).toMatchObject({ status: "UNAVAILABLE" });
    if (httpError.status === "UNAVAILABLE") {
      expect(httpError.reason).toContain("503");
      expect(httpError.reason).toContain("verdict does not depend");
      expect(httpError.attribution).toContain("CC BY 4.0");
    }
    const offline = await loadMarineDepth(STOP, {
      fetchFn: async () => {
        throw new Error("network down");
      },
    });
    expect(offline.status).toBe("UNAVAILABLE");
    const slow = await loadMarineWaves(STOP, {
      timeoutMs: 10,
      fetchFn: () => new Promise(() => {}),
    });
    expect(slow.status).toBe("UNAVAILABLE");
    if (slow.status === "UNAVAILABLE") {
      expect(slow.reason).toContain("did not answer within 10 ms");
    }
  });

  it("treats a 404 from depth or AMP as UNAVAILABLE, including the current AMP /near gap", async () => {
    const depth = await loadMarineDepth(STOP, {
      fetchFn: async () => ({ ok: false, status: 404, json: async () => ({ detail: "missing" }) }),
    });
    expect(depth.status).toBe("UNAVAILABLE");
    if (depth.status === "UNAVAILABLE") {
      expect(depth.reason).toContain("404");
    }
    const amp = await loadMarineAmp(STOP, {
      fetchFn: async () => ({ ok: false, status: 404, json: async () => ({ detail: "Not Found" }) }),
    });
    expect(amp.status).toBe("UNAVAILABLE");
    if (amp.status === "UNAVAILABLE") {
      expect(amp.reason).toContain("404");
      expect(amp.reason).toContain("verdict does not depend");
    }
  });

  it("bounds the response body even when the reader ignores the abort signal", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const pending = loadMarineWaves(STOP, {
        timeoutMs: 50,
        fetchFn: async (_, init) => {
          signal = init?.signal;
          return { ok: true, status: 200, json: () => new Promise(() => {}) };
        },
      });
      await vi.advanceTimersByTimeAsync(50);
      expect(signal?.aborted).toBe(true);
      const result = await Promise.race([pending, Promise.resolve("still waiting")]);
      expect(result).toMatchObject({ status: "UNAVAILABLE", reason: expect.stringContaining("50 ms") });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects malformed wave, depth and AMP bodies instead of guessing", () => {
    for (const body of [
      null,
      {},
      { current: { time: "2026-12-06T09:00" } },
      { current: { ...WAVE_BODY.current, wave_height: "high" } },
      { current: { ...WAVE_BODY.current, wave_direction: 720 } },
      { current: { ...WAVE_BODY.current, wave_period: Number.NaN } },
      { current: { ...WAVE_BODY.current, wave_height: null } },
      { current: { ...WAVE_BODY.current, time: "tomorrow" } },
    ]) {
      expect(parseMarineWaves(body, 41.92, 8.74, checked()).status).toBe("UNAVAILABLE");
    }
    expect(parseMarineDepth(DEPTH_LAND, 48.85, 2.35)).toMatchObject({
      status: "AVAILABLE",
      onLand: true,
      depthM: null,
      feedSource: "emodnet-bathymetry",
    });
    expect(parseMarineDepth({ ...DEPTH_SEA, source: undefined }, 41.92, 8.74)).toMatchObject({
      status: "AVAILABLE",
      feedSource: "",
    });
    for (const body of [null, {}, { on_land: false }, { on_land: false, depth_m: "deep" }, { on_land: true, depth_m: 12 }]) {
      expect(parseMarineDepth(body, 41.92, 8.74).status).toBe("UNAVAILABLE");
    }
    expect(parseMarineAmp({ features: [] }, 41.92, 8.74)).toMatchObject({ status: "AVAILABLE", areas: [] });
    expect(
      parseMarineAmp(
        {
          type: "FeatureCollection",
          features: [{ type: "Feature", id: "AMP-9", properties: { name: "Test AMP", lat: 41.9, lon: 8.7 } }],
        },
        41.92,
        8.74,
      ),
    ).toMatchObject({ status: "AVAILABLE", areas: [{ id: "AMP-9", name: "Test AMP" }] });
    expect(parseMarineAmp({ unexpected: true }, 41.92, 8.74).status).toBe("UNAVAILABLE");
    const many = {
      items: Array.from({ length: 25 }, (_, index) => ({ id: `AMP-${index}`, name: `Area ${index}` })),
    };
    const bounded = parseMarineAmp(many, 41.92, 8.74);
    expect(bounded.status).toBe("AVAILABLE");
    if (bounded.status === "AVAILABLE") {
      expect(bounded.areas).toHaveLength(MARINE_AMP_MAX);
      expect(bounded.areas[0]?.id).toBe("AMP-0");
      expect(bounded.areas[19]?.id).toBe("AMP-19");
    }
  });

  it("does not call any feed for an unusable stop position", async () => {
    let called = false;
    const fetchFn: MarineFetch = async () => {
      called = true;
      return { ok: true, status: 200, json: async () => WAVE_BODY };
    };
    const marine = await loadMarineConditions({ lat: 999, lon: 0 }, { fetchFn });
    expect(called).toBe(false);
    expect(marine.waves.status).toBe("UNAVAILABLE");
    expect(marine.depth.status).toBe("UNAVAILABLE");
    expect(marine.amp.status).toBe("UNAVAILABLE");
  });

  it("never feeds marine context into the landfall verdict", async () => {
    const source = readFileSync("src/marine-conditions.ts", "utf8");
    expect(source).not.toMatch(/from ["']\.\/domain\/evaluator["']/);
    expect(source).not.toMatch(/from ["']\.\/panel["']/);
    expect(source).not.toMatch(/\bverdict\s*[:=]/);
    const sample = landfallCases[0];
    const before = evaluateLandfall(sample, assessmentDate("2026-12-06"));
    await loadMarineConditions(
      { lat: sample.route_stop.lat, lon: sample.route_stop.lon },
      { fetchFn: okFetch(WAVE_BODY), now: checked },
    );
    const after = evaluateLandfall(sample, assessmentDate("2026-12-06"));
    expect(after).toEqual(before);
  });

  it("declares exactly the four authorized egress hosts and omits forbidden sources", () => {
    const manifest = parse(readFileSync("manifest.yml", "utf8")) as {
      permissions: { external?: { fetch?: { backend?: Array<{ address: string }> } } };
    };
    const hosts = (manifest.permissions.external?.fetch?.backend ?? []).map((entry) => entry.address);
    expect(hosts).toEqual([
      "https://api.open-meteo.com",
      `https://${MARINE_WAVES_HOST}`,
      "https://api.blueintelligence.online",
      `https://${BLUE_INTELLIGENCE_PUBLIC_HOST}`,
    ]);
    expect(hosts.join("\n")).not.toMatch(
      /www\.marineregions\.org|rest\.emodnet-bathymetry\.eu|noonsite|noforeignland|navily|activecaptain|cruiserswiki|doyle|imray|navoplan/i,
    );
  });
});
