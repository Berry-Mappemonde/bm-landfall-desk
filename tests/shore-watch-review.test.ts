import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replayMeae, reviewShoreWatch } from "../src/shore-watch-review";
import type { ShoreWatchInput } from "../src/domain/shore-watch-live";
import recordedLeg from "../src/data/leg-cayenne-papeete-2027.json";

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
    // Illustrative leg for these synthetic inputs. Not in the official plan.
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

/** Replays the recorded leg with one zone taken out, then puts the zone back. */
function replayWithout(mrgid: number) {
  const { zones } = recordedLeg;
  const at = zones.findIndex(zone => zone.mrgid === mrgid);
  if (at < 0) throw new Error(`Zone ${mrgid} is not in the fixture.`);
  const [zone] = zones.splice(at, 1);
  try {
    return replayMeae();
  } finally {
    zones.splice(at, 0, zone);
  }
}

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

  it("uses the official leg with its recorded dates, distance, zone count and sources", () => {
    const view = replayMeae();
    if (!("options" in view)) throw new Error("Expected a replay.");
    expect(view.baseline).toContain("Official 2027 plan · Cayenne (Guyane) → Papeete (Polynésie française)");
    expect(view.baseline).not.toMatch(/leg \d/);
    expect(view.baseline).toContain("2027-08-30 to 2027-10-13");
    expect(view.baseline).toContain("6,467 NM");
    expect(view.baseline).toContain("shifted by 365 days");
    expect(view.baseline).toContain("Crosses 14 maritime zones, including Colombia and Panama.");
    expect(view.baseline).not.toContain("MRGID");
    expect(view.sources.join("\n")).toContain(recordedLeg.source.commit);
    expect(view.sources.join("\n")).toContain("Flanders Marine Institute — Marine Regions, Maritime Boundaries v12 (CC-BY 4.0)");
    expect(view.options.map(option => option.stopover)).toEqual(["Keep the plan: Papeete", "Stop at Balboa"]);
  });

  it("crosses Colombia's zone, and is unavailable without it", () => {
    expect(recordedLeg.zones.map(zone => zone.mrgid)).toContain(8426);
    expect(replayMeae()).toMatchObject({ mode: "DATED_REPLAY" });
    expect(replayWithout(8426)).toEqual({ status: "UNAVAILABLE", reason: "The recorded leg does not cross Colombia's zone." });
  });

  it("names Panama only if the leg crosses it, and counts the zones in the fixture", () => {
    expect(replayWithout(8423)).toEqual({ status: "UNAVAILABLE", reason: "The recorded leg does not cross Panama's zone." });
    expect(replayWithout(8440)).toMatchObject({ baseline: expect.stringContaining("Crosses 13 maritime zones,") });
  });

  it("drops the old leg and the unrelated Pacific coast section", () => {
    expect(JSON.stringify(replayMeae())).not.toMatch(/Manta|Buenaventura|Côte pacifique|conseils-aux-voyageurs-securite/i);
  });

  it("leaves the notice's relevance to the lookout and asks for a new check before departure", () => {
    const view = replayMeae();
    const notes = "notes" in view ? view.notes?.join(" ") : "";
    expect(notes).toContain("about security in Colombia");
    expect(notes).toContain("the boat crosses Colombia's maritime zone but does not stop there.");
    expect(notes).toContain("does not prove that the notice applies. The lookout must decide.");
    expect(notes).toContain("dated December 2026 and the leg runs from August to October 2027. Check it again before departure.");
  });

  it("gives no Balboa estimate or entry status", () => {
    const view = replayMeae();
    const balboa = "options" in view ? view.options[1] : undefined;
    expect(balboa).toMatchObject({ id: "divert", verdict: "BLOCKED", pricing: null });
    expect(balboa?.reasons.join(" ")).toContain("Entry at Balboa unverified.");
    expect(balboa?.reasons.join(" ")).toContain("No distance, ETA or route to Balboa has been estimated.");
    expect(balboa?.reasons.join(" ")).not.toMatch(/\d/);
  });
});

describe("recorded leg", () => {
  it("is consistent with its own route points and pins its source", () => {
    const { label, source, leg, route, zones } = recordedLeg;
    expect(label).toBe("recorded");
    expect(source.commit).toBe("75ba7d45331bdb2b21bb80714719e1aab78fe631");
    expect(leg).toEqual({
      index: 8, from: "Cayenne (Guyane)", to: "Papeete (Polynésie française)",
      departIso: "2027-08-30T03:57:30Z", arriveIso: "2027-10-13T19:07:28Z", distanceNm: 6467,
    });
    expect(route).toHaveLength(192);
    expect(route[0]).toEqual([-52.3533, 4.9333]);
    expect(route[191]).toEqual([-149.5685, -17.511600000000005]);
    const rad = Math.PI / 180;
    const total = route.slice(1).reduce((sum, [lon, lat], i) => {
      const [lon0, lat0] = route[i];
      const h = Math.sin((lat - lat0) * rad / 2) ** 2
        + Math.cos(lat0 * rad) * Math.cos(lat * rad) * Math.sin((lon - lon0) * rad / 2) ** 2;
      return sum + 2 * 6371.0088 * Math.asin(Math.sqrt(h)) / 1.852;
    }, 0);
    expect(Math.round(total)).toBe(leg.distanceNm);
    expect(zones.map(zone => zone.mrgid)).toEqual([
      8462, 8461, 8460, 8433, 8420, 26520, 26517, 26519, 8426, 8423, 8424, 48968, 8403, 8440,
    ]);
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
