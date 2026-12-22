import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replayMeae, reviewShoreWatch } from "../src/shore-watch-review";
import type { ShoreWatchInput } from "../src/domain/shore-watch-live";

const { app, fetchShoreWatch } = vi.hoisted(() => ({
  app: { environmentType: "DEVELOPMENT", moduleKey: "landfall-desk-panel" },
  fetchShoreWatch: vi.fn(),
}));

vi.mock("@forge/api", () => ({ getAppContext: () => app }));
vi.mock("../src/shore-watch-client", () => ({ fetchShoreWatch }));

const hash = (digit: string) => digit.repeat(64);
const clock = "2026-12-22T18:00:00.000Z";
const captain = "captain-account";
const crew = "crew-account";
const cloud = "cloud-test";
const issue = "TEST-9";

function liveInput(): ShoreWatchInput {
  const times = {
    asOf: "2026-12-22T16:00:00Z",
    fetchedAt: "2026-12-22T17:00:00Z",
    validUntil: "2026-12-24T00:00:00Z",
  };
  const source = (host: string, path: string, name: string) => ({
    label: "live" as const, name, attribution: "Test attribution",
    url: `https://${host}${path}`, sha256: hash("a"), ...times,
  });
  return {
    schemaVersion: 1,
    lookoutReviewedAt: "2026-12-22T17:30:00Z",
    baseline: {
      id: "leg-1", planVersion: "pacific-v1", from: "Manta", to: "Buenaventura",
      zones: ["East Sector", "West Sector"],
      eta: { start: "2026-12-23T04:00:00Z", end: "2026-12-23T08:00:00Z" },
      source: source("api.blueintelligence.online", "/v1/plan", "Blue Intelligence plan"),
    },
    signal: {
      kind: "advisory", zone: "East Sector",
      validity: { start: "2026-12-22T16:00:00Z", end: "2026-12-24T00:00:00Z" },
      previous: { level: "Vigilance renforcée", materialText: "Prior advisory text." },
      current: { level: "Formellement déconseillé", materialText: "Updated advisory text." },
      source: {
        ...source("www.diplomatie.gouv.fr", "/fr/information-par-pays/colombie/dernieres-minutes-et-alertes", "MEAE"),
        url: "https://www.diplomatie.gouv.fr/fr/information-par-pays/colombie/dernieres-minutes-et-alertes#dernieres_minutes-11152",
      },
    },
    candidates: [{
      id: "divert", stopover: "Balboa", zone: "West Sector",
      simulation: {
        candidateId: "divert", distanceNm: 180,
        eta: { start: "2026-12-23T06:00:00Z", end: "2026-12-23T10:00:00Z" },
        inputVersion: "sim-v1", planVersion: "pacific-v1",
        waypoints: [{ lon: -79.5, lat: 8.9 }, { lon: -79.56, lat: 8.95 }],
        assumptions: "Recorded exercise assumptions",
        source: source("api.naviguide.fr", "/v1/estimate", "NAVIGUIDE estimate"),
      },
      evidence: {
        candidateId: "divert", level: "Vigilance normale", portOfEntryVerified: true,
        source: source("api.blueintelligence.online", "/v1/port", "Blue Intelligence port"),
      },
    }],
  };
}

const context = (accountId?: string, key = issue) => ({
  accountId, cloudId: cloud, extension: { issue: { key } },
});

beforeEach(() => {
  app.environmentType = "DEVELOPMENT";
  app.moduleKey = "landfall-desk-panel";
  process.env.SHORE_WATCH_TEST_CLOUD = cloud;
  process.env.SHORE_WATCH_TEST_ISSUE = issue;
  process.env.SHORE_WATCH_CAPTAIN_ACCOUNT = captain;
  fetchShoreWatch.mockReset();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(clock));
});

afterEach(() => {
  vi.useRealTimers();
  delete process.env.SHORE_WATCH_TEST_CLOUD;
  delete process.env.SHORE_WATCH_TEST_ISSUE;
  delete process.env.SHORE_WATCH_CAPTAIN_ACCOUNT;
});

describe("replayMeae", () => {
  it("replays the dated Colombia snapshot with both candidates blocked and a pending decision", () => {
    const view = replayMeae();
    expect(view).toMatchObject({
      mode: "DATED_REPLAY",
      decision: { state: "PENDING", selectedCandidateId: null },
      packet: null,
      approvalRevision: null,
    });
    expect("options" in view && view.options.map((option) => [option.id, option.verdict, option.pricing])).toEqual([
      ["keep", "BLOCKED", null],
      ["divert", "BLOCKED", null],
    ]);
    expect("signal" in view && view.signal).toContain("Le risque d’attentat demeure très élevé.");
  });
});

describe("reviewShoreWatch", () => {
  it.each([
    ["PRODUCTION", { environmentType: "PRODUCTION" }, context(crew), {}],
    ["wrong module", { moduleKey: "other-panel" }, context(crew), {}],
    ["missing account", {}, { cloudId: cloud, extension: { issue: { key: issue } } }, {}],
    ["wrong cloud", {}, context(crew), { SHORE_WATCH_TEST_CLOUD: "other-cloud" }],
    ["wrong issue env", {}, context(crew), { SHORE_WATCH_TEST_ISSUE: "TEST-8" }],
    ["BMLT-2", {}, context(crew, "BMLT-2"), { SHORE_WATCH_TEST_ISSUE: "BMLT-2" }],
  ] as const)("returns UNAVAILABLE for %s", async (_label, appPatch, ctx, envPatch) => {
    Object.assign(app, { environmentType: "DEVELOPMENT", moduleKey: "landfall-desk-panel" }, appPatch);
    Object.assign(process.env, envPatch);
    await expect(reviewShoreWatch(ctx, "read")).resolves.toMatchObject({ status: "UNAVAILABLE" });
    expect(fetchShoreWatch).not.toHaveBeenCalled();
  });

  it("keeps a non-captain review pending and lets the configured captain approve a session packet", async () => {
    const data = liveInput();
    fetchShoreWatch.mockResolvedValue({ status: "OK", data });
    const revision = createHash("sha256").update(JSON.stringify(data)).digest("hex");

    const crewView = await reviewShoreWatch(context(crew), "read");
    expect(crewView).toMatchObject({
      mode: "LIVE",
      decision: { state: "PENDING", selectedCandidateId: null },
      packet: null,
      approvalRevision: null,
    });

    const captainView = await reviewShoreWatch(context(captain), "read");
    expect(captainView).toMatchObject({
      mode: "LIVE",
      decision: { state: "PENDING", selectedCandidateId: null },
      approvalRevision: revision,
    });

    const approved = await reviewShoreWatch(context(captain), "approve", { revision, candidateId: "divert" });
    expect(approved).toMatchObject({
      mode: "LIVE",
      decision: { state: "APPROVED", selectedCandidateId: "divert", authority: "captain", approvedAt: clock },
      approvalRevision: null,
      packet: { stopover: "Balboa", eta: { start: "2026-12-23T06:00:00Z", end: "2026-12-23T10:00:00Z" } },
    });
    expect("packet" in approved && approved.packet?.waypoints).toEqual([
      { lon: -79.5, lat: 8.9 }, { lon: -79.56, lat: 8.95 },
    ]);
  });
});
