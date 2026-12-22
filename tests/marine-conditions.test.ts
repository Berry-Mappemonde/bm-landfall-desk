import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { assessmentDate, evaluateLandfall } from "../src/domain/evaluator";
import { landfallCases } from "../src/domain/cases";
import { fieldsToDescriptionLines } from "../src/domain/evidence";
import {
  AMP_CONDITIONS_TIMEOUT_MS,
  BLUE_INTELLIGENCE_PUBLIC_HOST,
  MARINE_AMP_MAX,
  MARINE_CONDITIONS_TIMEOUT_MS,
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
import { loadPanel, refreshMarineConditions, savePanel } from "../src/panel";
import { doc, fakeJira, issueResponse } from "./fake-jira";

vi.mock("@forge/api", () => ({
  fetch: async () => {
    throw new Error("live network calls are forbidden in unit tests");
  },
}));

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
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, amp_near: { status: "OK", items: AMP_BODY.items } }),
      };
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
    expect(seen[2]).toBe(`https://${BLUE_INTELLIGENCE_PUBLIC_HOST}/api/landfall/assess?lat=41.92&lon=8.74`);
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

  it("gives the AMP assess call a 4000 ms timeout", async () => {
    expect(AMP_CONDITIONS_TIMEOUT_MS).toBe(4000);
    expect(MARINE_CONDITIONS_TIMEOUT_MS).toBe(2500);
    vi.useFakeTimers();
    try {
      let settled = false;
      const pending = loadMarineAmp(STOP, {
        fetchFn: () => new Promise(() => {}),
      }).then((result) => {
        settled = true;
        return result;
      });
      await vi.advanceTimersByTimeAsync(MARINE_CONDITIONS_TIMEOUT_MS);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(AMP_CONDITIONS_TIMEOUT_MS - MARINE_CONDITIONS_TIMEOUT_MS);
      const result = await pending;
      expect(result.status).toBe("UNAVAILABLE");
      if (result.status === "UNAVAILABLE") {
        expect(result.reason).toContain("4000 ms");
        expect(result.reason).toContain("verdict does not depend");
      }
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats a 404 from depth or AMP as UNAVAILABLE, including a missing assess feed", async () => {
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
        { ok: true, amp_near: { status: "OK", items: AMP_BODY.items } },
        41.92,
        8.74,
      ),
    ).toMatchObject({
      status: "AVAILABLE",
      areas: [{ id: "AMP-1", name: "Bouches de Bonifacio" }, { id: "AMP-2", name: "Iles Sanguinaires" }],
    });
    expect(
      parseMarineAmp(
        { data: { amp_near: { items: [{ id: "AMP-3", name: "Scandola", distance_km: 18.2 }] } } },
        41.92,
        8.74,
      ),
    ).toMatchObject({ status: "AVAILABLE", areas: [{ id: "AMP-3", name: "Scandola", distanceKm: 18.2 }] });
    expect(parseMarineAmp({ amp_near: { status: "UNAVAILABLE", items: [] } }, 41.92, 8.74).status).toBe("UNAVAILABLE");
    expect(parseMarineAmp({ ok: false, amp_near: { status: "OK", items: [] } }, 41.92, 8.74).status).toBe("UNAVAILABLE");
    expect(parseMarineAmp({ amp_near: { status: "ERROR", items: [] } }, 41.92, 8.74).status).toBe("UNAVAILABLE");
    expect(parseMarineAmp({ data: { ok: false, amp_near: { items: [] } } }, 41.92, 8.74).status).toBe("UNAVAILABLE");
    expect(parseMarineAmp({ amp_near: { ok: false, items: AMP_BODY.items } }, 41.92, 8.74).status).toBe("UNAVAILABLE");
    expect(parseMarineAmp({ items: AMP_BODY.items }, 41.92, 8.74)).toMatchObject({
      status: "AVAILABLE",
      areas: [{ id: "AMP-1" }, { id: "AMP-2" }],
    });
    expect(parseMarineAmp({ areas: AMP_BODY.items }, 41.92, 8.74).status).toBe("AVAILABLE");
    expect(parseMarineAmp({ amps: AMP_BODY.items }, 41.92, 8.74).status).toBe("AVAILABLE");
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

  it("declares exactly the authorized egress hosts and omits forbidden sources", () => {
    const manifest = parse(readFileSync("manifest.yml", "utf8")) as {
      permissions: { external?: { fetch?: { backend?: Array<{ address: string }> } } };
    };
    const hosts = (manifest.permissions.external?.fetch?.backend ?? []).map((entry) => entry.address);
    expect(hosts).toEqual([
      "https://api.open-meteo.com",
      `https://${MARINE_WAVES_HOST}`,
      "https://api.blueintelligence.online",
      `https://${BLUE_INTELLIGENCE_PUBLIC_HOST}`,
      "https://challenges.cloudflare.com",
    ]);
    expect(hosts.join("\n")).not.toMatch(
      /www\.marineregions\.org|rest\.emodnet-bathymetry\.eu|noonsite|noforeignland|navily|activecaptain|cruiserswiki|doyle|imray|navoplan/i,
    );
  });
});

describe("marine conditions on the Landfall Desk panel", () => {
  const NOW = assessmentDate("2026-12-06");
  const AJACCIO_FIELDS = {
    stop_name: "Ajaccio (Corse)",
    stop_lat: "41.9192",
    stop_lon: "8.7386",
    stop_zone_mrgid: "5677",
    record_lat: "41.9263991",
    record_lon: "8.7376029",
    record_zone_mrgid: "5677",
    record_extracted_at: "2026-08-26T11:14:21Z",
    record_validated: "yes",
  };

  const marineFetch: MarineFetch = async (url) => {
    if (url.startsWith(`https://${MARINE_WAVES_HOST}/`)) {
      return { ok: true, status: 200, json: async () => WAVE_BODY };
    }
    if (url.includes("/api/depth?")) {
      return { ok: true, status: 200, json: async () => DEPTH_SEA };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, amp_near: { status: "OK", items: AMP_BODY.items } }),
    };
  };

  function assessedIssue() {
    return fakeJira([
      issueResponse("LAND-12", {
        summary: "Ajaccio arrival",
        project: { key: "LAND" },
        description: doc(...fieldsToDescriptionLines(AJACCIO_FIELDS)),
      }),
    ]);
  }

  function savableIssue() {
    let stored: unknown;
    return fakeJira([
      (call) => (call.method === "PUT" ? ((stored = call.body), { status: 200 }) : undefined),
      issueResponse("LAND-12", { summary: "Ajaccio arrival", project: { key: "LAND" } }),
      (call) =>
        call.method === "GET" && call.path.endsWith("/properties/bm.landfall.evidence")
          ? stored
            ? { status: 200, body: { value: stored } }
            : { status: 404 }
          : undefined,
    ]);
  }

  it("returns UNAVAILABLE marineConditions when marineDeps is omitted, without a live fetch", async () => {
    const panel = await loadPanel(assessedIssue(), "LAND-12", NOW);
    expect(panel.result.status === "ASSESSED" && panel.result.assessment.verdict).toBe("READY");
    expect(panel.marineConditions.waves.status).toBe("UNAVAILABLE");
    expect(panel.marineConditions.depth.status).toBe("UNAVAILABLE");
    expect(panel.marineConditions.amp.status).toBe("UNAVAILABLE");
    if (panel.marineConditions.waves.status === "UNAVAILABLE") {
      expect(panel.marineConditions.waves.reason).toContain("not requested");
      expect(panel.marineConditions.waves.reason).toContain("verdict does not depend");
    }
  });

  it("returns marineConditions from loadPanel and savePanel when marineDeps is provided", async () => {
    const seen: string[] = [];
    const deps = {
      fetchFn: (async (url, init) => {
        seen.push(url);
        return marineFetch(url, init);
      }) satisfies MarineFetch,
      now: checked,
    };
    const panel = await loadPanel(assessedIssue(), "LAND-12", NOW, undefined, undefined, undefined, deps);
    expect(panel.marineConditions.waves).toMatchObject({ status: "AVAILABLE", waveHeightM: 2.36 });
    expect(panel.marineConditions.depth).toMatchObject({ status: "AVAILABLE", depthM: 1836.2 });
    expect(panel.marineConditions.amp.status).toBe("AVAILABLE");
    if (panel.marineConditions.amp.status === "AVAILABLE") {
      expect(panel.marineConditions.amp.areas.map((area) => area.id)).toEqual(["AMP-1", "AMP-2"]);
    }
    expect(seen).toEqual([
      marineWavesUrl(41.92, 8.74),
      marineDepthUrl(41.92, 8.74),
      marineAmpNearUrl(41.92, 8.74),
    ]);
    expect(panel.result.status === "ASSESSED" && panel.result.assessment.verdict).toBe("READY");

    const saved = await savePanel(savableIssue(), "LAND-12", AJACCIO_FIELDS, NOW, undefined, undefined, undefined, deps);
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.panel.marineConditions.waves.status).toBe("AVAILABLE");
      expect(saved.panel.marineConditions.depth.status).toBe("AVAILABLE");
      expect(saved.panel.marineConditions.amp.status).toBe("AVAILABLE");
      expect(saved.panel.result.status === "ASSESSED" && saved.panel.result.assessment.verdict).toBe("READY");
    }

    const savedWithoutDeps = await savePanel(savableIssue(), "LAND-12", AJACCIO_FIELDS, NOW);
    expect(savedWithoutDeps.ok).toBe(true);
    if (savedWithoutDeps.ok) {
      expect(savedWithoutDeps.panel.marineConditions.waves.status).toBe("UNAVAILABLE");
      expect(savedWithoutDeps.panel.result.status === "ASSESSED" && savedWithoutDeps.panel.result.assessment.verdict).toBe("READY");
    }
  });

  it("never alters the verdict when marine, depth or AMP fetches fail", async () => {
    const withFeed = await loadPanel(assessedIssue(), "LAND-12", NOW, undefined, undefined, undefined, {
      fetchFn: marineFetch,
      now: checked,
    });
    const failed = await loadPanel(assessedIssue(), "LAND-12", NOW, undefined, undefined, undefined, {
      fetchFn: async () => {
        throw new Error("offline");
      },
    });
    expect(withFeed.marineConditions.waves.status).toBe("AVAILABLE");
    expect(failed.marineConditions.waves.status).toBe("UNAVAILABLE");
    expect(failed.marineConditions.depth.status).toBe("UNAVAILABLE");
    expect(failed.marineConditions.amp.status).toBe("UNAVAILABLE");
    expect(failed.result).toEqual(withFeed.result);
    expect(failed.result.status === "ASSESSED" && failed.result.assessment.verdict).toBe("READY");

    const savedFailed = await savePanel(
      savableIssue(),
      "LAND-12",
      AJACCIO_FIELDS,
      NOW,
      undefined,
      undefined,
      undefined,
      {
        fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) }),
      },
    );
    expect(savedFailed.ok).toBe(true);
    if (savedFailed.ok) {
      expect(savedFailed.panel.marineConditions.waves.status).toBe("UNAVAILABLE");
      expect(savedFailed.panel.result.status === "ASSESSED" && savedFailed.panel.result.assessment.verdict).toBe("READY");
    }
  });

  it("refreshes marine conditions for the same saved stop and skips the feed when the stop changed", async () => {
    const client = assessedIssue();
    const panel = await loadPanel(client, "LAND-12", NOW);
    expect(panel.result.status).toBe("ASSESSED");
    if (panel.result.status !== "ASSESSED") throw new Error("Expected a saved stop");
    const { issue, fields } = panel.result;
    const expected = { issueId: issue.id, lat: fields.stop_lat, lon: fields.stop_lon };
    const seen: string[] = [];
    const deps = {
      fetchFn: (async (url, init) => {
        seen.push(url);
        return marineFetch(url, init);
      }) satisfies MarineFetch,
      now: checked,
    };
    const omitted = await refreshMarineConditions(client, "LAND-12", expected);
    expect(omitted.waves.status).toBe("UNAVAILABLE");
    expect(seen).toEqual([]);

    const refreshed = await refreshMarineConditions(client, "LAND-12", expected, deps);
    expect(refreshed.waves).toMatchObject({ status: "AVAILABLE", waveHeightM: 2.36, observedAt: "2026-12-06T09:00:00Z" });
    expect(refreshed.depth.status).toBe("AVAILABLE");
    expect(refreshed.amp.status).toBe("AVAILABLE");

    for (const mismatch of [{ issueId: "10002" }, { lat: "12" }, { lon: "0" }]) {
      const blocked = await refreshMarineConditions(client, "LAND-12", { ...expected, ...mismatch }, deps);
      expect(blocked.waves.status).toBe("UNAVAILABLE");
      if (blocked.waves.status === "UNAVAILABLE") {
        expect(blocked.waves.reason).toContain("Reload");
      }
    }
    expect(seen).toEqual([
      marineWavesUrl(41.92, 8.74),
      marineDepthUrl(41.92, 8.74),
      marineAmpNearUrl(41.92, 8.74),
    ]);
    expect(client.calls.every((call) => call.method === "GET")).toBe(true);
  });
});
