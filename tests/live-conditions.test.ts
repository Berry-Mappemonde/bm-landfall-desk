import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { assessmentDate } from "../src/domain/evaluator";
import { fieldsToDescriptionLines } from "../src/domain/evidence";
import {
  LIVE_CONDITIONS_HOST,
  liveConditionsUrl,
  loadLiveConditions,
  parseLiveConditions,
  type LiveFetch,
} from "../src/live-conditions";
import { loadPanel } from "../src/panel";
import { runAssessment } from "../src/rovo";
import { doc, fakeJira, issueResponse } from "./fake-jira";

const NOW = assessmentDate("2026-12-06");
const STOP = { lat: 41.9192, lon: 8.7386 };

const GOOD_BODY = {
  current: {
    time: "2026-12-06T09:00",
    temperature_2m: 14.2,
    wind_speed_10m: 18.5,
    wind_direction_10m: 240,
    wind_gusts_10m: 31.0,
  },
};

const okFetch =
  (body: unknown, seen?: string[]): LiveFetch =>
  async (url) => {
    seen?.push(url);
    return { ok: true, status: 200, json: async () => body };
  };

describe("live conditions connector (Open-Meteo, context only)", () => {
  it("fetches current wind and temperature for the rounded stop position", async () => {
    const seen: string[] = [];
    const live = await loadLiveConditions(STOP, { fetchFn: okFetch(GOOD_BODY, seen) });
    expect(seen).toEqual([liveConditionsUrl(41.92, 8.74)]);
    expect(seen[0]).toContain(`https://${LIVE_CONDITIONS_HOST}/v1/forecast?`);
    expect(seen[0]).toContain("latitude=41.92");
    expect(seen[0]).not.toContain("41.9192");
    expect(live).toMatchObject({
      status: "AVAILABLE",
      source: "Open-Meteo",
      latitude: 41.92,
      longitude: 8.74,
      observedAt: "2026-12-06T09:00:00Z",
      temperatureC: 14.2,
      windSpeedKmh: 18.5,
      windDirectionDeg: 240,
      windGustsKmh: 31.0,
    });
  });

  it("falls back to UNAVAILABLE on HTTP errors, network failure and timeout, never throwing", async () => {
    const httpError = await loadLiveConditions(STOP, {
      fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) }),
    });
    expect(httpError).toMatchObject({ status: "UNAVAILABLE" });
    if (httpError.status === "UNAVAILABLE") {
      expect(httpError.reason).toContain("503");
      expect(httpError.reason).toContain("verdict does not depend");
    }
    const offline = await loadLiveConditions(STOP, {
      fetchFn: async () => {
        throw new Error("network down");
      },
    });
    expect(offline.status).toBe("UNAVAILABLE");
    const slow = await loadLiveConditions(STOP, {
      timeoutMs: 10,
      fetchFn: () => new Promise(() => {}),
    });
    expect(slow.status).toBe("UNAVAILABLE");
    if (slow.status === "UNAVAILABLE") {
      expect(slow.reason).toContain("did not answer within 10 ms");
    }
  });

  it("rejects malformed or out-of-range feed bodies instead of guessing", () => {
    for (const body of [
      null,
      {},
      { current: { time: "2026-12-06T09:00" } },
      { current: { ...GOOD_BODY.current, wind_speed_10m: "fast" } },
      { current: { ...GOOD_BODY.current, wind_direction_10m: 720 } },
      { current: { ...GOOD_BODY.current, temperature_2m: Number.NaN } },
      { current: { ...GOOD_BODY.current, time: "tomorrow" } },
    ]) {
      expect(parseLiveConditions(body, 41.92, 8.74).status).toBe("UNAVAILABLE");
    }
  });

  it("does not call the feed for an unusable stop position", async () => {
    let called = false;
    const live = await loadLiveConditions(
      { lat: 999, lon: 0 },
      {
        fetchFn: async () => {
          called = true;
          return { ok: true, status: 200, json: async () => GOOD_BODY };
        },
      },
    );
    expect(called).toBe(false);
    expect(live.status).toBe("UNAVAILABLE");
  });

  it("attaches live conditions beside the verdict in the action and the panel, verdict unchanged", async () => {
    const lines = fieldsToDescriptionLines({
      stop_name: "Ajaccio (Corse)",
      stop_lat: "41.9192",
      stop_lon: "8.7386",
      stop_zone_mrgid: "5677",
      record_lat: "41.9263991",
      record_lon: "8.7376029",
      record_zone_mrgid: "5677",
      record_extracted_at: "2026-08-26T11:14:21Z",
      record_validated: "yes",
    });
    const issue = () =>
      fakeJira([
        issueResponse("LAND-12", {
          summary: "Ajaccio arrival",
          project: { key: "LAND" },
          description: doc(...lines),
        }),
      ]);
    const withFeed = (await runAssessment(
      { issueKey: "LAND-12" },
      { client: issue, now: () => NOW, live: { fetchFn: okFetch(GOOD_BODY) } },
    )) as { assessment: unknown; liveConditions: { status: string } };
    const withoutFeed = (await runAssessment(
      { issueKey: "LAND-12" },
      {
        client: issue,
        now: () => NOW,
        live: {
          fetchFn: async () => {
            throw new Error("offline");
          },
        },
      },
    )) as { assessment: unknown; liveConditions: { status: string } };
    expect(withFeed.liveConditions.status).toBe("AVAILABLE");
    expect(withoutFeed.liveConditions.status).toBe("UNAVAILABLE");
    // The whole point: absent or present, the assessment is identical.
    expect(withoutFeed.assessment).toEqual(withFeed.assessment);

    const panel = await loadPanel(issue(), "LAND-12", NOW, undefined, {
      fetchFn: okFetch(GOOD_BODY),
    });
    expect(panel.liveConditions.status).toBe("AVAILABLE");
    expect(panel.result.status === "ASSESSED" && panel.result.assessment.verdict).toBe("READY");
    const panelOffline = await loadPanel(issue(), "LAND-12", NOW);
    expect(panelOffline.liveConditions.status).toBe("UNAVAILABLE");
  });

  it("declares exactly the one egress host in the manifest", () => {
    const manifest = parse(readFileSync("manifest.yml", "utf8")) as {
      permissions: {
        scopes: string[];
        external?: { fetch?: { backend?: Array<{ address: string } | string> } };
      };
    };
    expect(manifest.permissions.external?.fetch?.backend).toEqual([
      { address: `https://${LIVE_CONDITIONS_HOST}` },
    ]);
    // No new OAuth scope for a public, keyless feed.
    expect(manifest.permissions.scopes).not.toContain("read:external");
  });
});
