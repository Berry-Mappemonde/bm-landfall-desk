import { describe, expect, it } from "vitest";
import { reviewLive, type ShoreWatchInput } from "../src/domain/shore-watch-live";

const hash = (digit: string) => digit.repeat(64);
const clock = "2026-12-22T18:00:00Z";
const revision = hash("b");

function live(host: string, path: string, name: string, times: { asOf: string; fetchedAt: string; validUntil: string }) {
  return {
    label: "live" as const,
    name,
    attribution: "Test attribution",
    url: `https://${host}${path}`,
    sha256: hash("a"),
    ...times,
  };
}

function fixture(overrides: {
  fetchedAt?: string;
  asOf?: string;
  lookoutReviewedAt?: string;
  validityEnd?: string;
  divertLevel?: "Vigilance normale" | "Formellement déconseillé";
  verified?: boolean | null;
  etaStart?: string;
  etaEnd?: string;
} = {}): ShoreWatchInput {
  const times = {
    asOf: overrides.asOf ?? "2026-12-22T16:00:00Z",
    fetchedAt: overrides.fetchedAt ?? "2026-12-22T17:00:00Z",
    validUntil: "2026-12-24T00:00:00Z",
  };
  const source = (host: string, path: string, name: string) => live(host, path, name, times);
  return {
    schemaVersion: 1,
    lookoutReviewedAt: overrides.lookoutReviewedAt ?? "2026-12-22T17:30:00Z",
    // Illustrative leg for these synthetic inputs. Not in the official plan.
    baseline: {
      id: "leg-1",
      planVersion: "pacific-v1",
      from: "Manta",
      to: "Buenaventura",
      zones: ["East Sector", "West Sector"],
      eta: { start: "2026-12-23T04:00:00Z", end: "2026-12-23T08:00:00Z" },
      source: source("api.blueintelligence.online", "/v1/plan", "Blue Intelligence plan"),
    },
    signal: {
      kind: "advisory",
      zone: "East Sector",
      validity: { start: "2026-12-22T16:00:00Z", end: overrides.validityEnd ?? "2026-12-24T00:00:00Z" },
      previous: { level: "Vigilance renforcée", materialText: "Prior advisory text." },
      current: { level: "Formellement déconseillé", materialText: "Updated advisory text." },
      source: {
        ...source("www.diplomatie.gouv.fr", "/fr/information-par-pays/colombie/dernieres-minutes-et-alertes", "MEAE"),
        url: "https://www.diplomatie.gouv.fr/fr/information-par-pays/colombie/dernieres-minutes-et-alertes#dernieres_minutes-11152",
      },
    },
    candidates: [
      {
        id: "keep",
        stopover: "Buenaventura",
        zone: "East Sector",
        simulation: {
          candidateId: "keep",
          distanceNm: 40,
          eta: { start: "2026-12-23T04:00:00Z", end: "2026-12-23T08:00:00Z" },
          inputVersion: "sim-v1",
          planVersion: "pacific-v1",
          waypoints: [{ lon: -77.0, lat: 3.8 }, { lon: -77.07, lat: 3.88 }],
          assumptions: "Recorded exercise assumptions",
          source: source("api.naviguide.fr", "/v1/keep", "NAVIGUIDE keep"),
        },
        evidence: {
          candidateId: "keep",
          level: "Formellement déconseillé",
          portOfEntryVerified: true,
          source: source("api.blueintelligence.online", "/v1/keep-port", "Blue Intelligence keep"),
        },
      },
      {
        id: "divert",
        stopover: "Balboa",
        zone: "West Sector",
        simulation: {
          candidateId: "divert",
          distanceNm: 180,
          eta: { start: overrides.etaStart ?? "2026-12-23T06:00:00Z", end: overrides.etaEnd ?? "2026-12-23T10:00:00Z" },
          inputVersion: "sim-v1",
          planVersion: "pacific-v1",
          waypoints: [{ lon: -79.5, lat: 8.9 }, { lon: -79.56, lat: 8.95 }],
          assumptions: "Recorded exercise assumptions",
          source: source("api.naviguide.fr", "/v1/estimate", "NAVIGUIDE estimate"),
        },
        evidence: {
          candidateId: "divert",
          level: overrides.divertLevel ?? "Vigilance normale",
          portOfEntryVerified: overrides.verified ?? true,
          source: source("api.blueintelligence.online", "/v1/port", "Blue Intelligence port"),
        },
      },
    ],
  };
}

describe("reviewLive", () => {
  it("keeps a verified divert READY and blocks red-zone or unverified alternatives", () => {
    const ready = reviewLive(fixture(), clock, revision, true);
    expect(ready).toMatchObject({
      mode: "LIVE",
      decision: { state: "PENDING", selectedCandidateId: null },
      packet: null,
      approvalRevision: revision,
    });
    expect(ready?.options.map((option) => [option.id, option.verdict])).toEqual([
      ["keep", "BLOCKED"],
      ["divert", "READY"],
    ]);
    expect(ready?.options[0].reasons.join(" ")).toMatch(/red zone/i);

    const red = reviewLive(fixture({ divertLevel: "Formellement déconseillé" }), clock, revision, true);
    expect(red?.options.find((option) => option.id === "divert")).toMatchObject({ verdict: "BLOCKED" });
    expect(red?.options.find((option) => option.id === "divert")?.reasons.join(" ")).toMatch(/red zone/i);
    expect(red?.approvalRevision).toBeNull();

    const unverified = reviewLive(fixture({ verified: false }), clock, revision, true);
    expect(unverified?.options.find((option) => option.id === "divert")).toMatchObject({ verdict: "BLOCKED" });
    expect(unverified?.options.find((option) => option.id === "divert")?.reasons.join(" ")).toMatch(/Port-of-entry/i);
    expect(unverified?.approvalRevision).toBeNull();
  });

  it("asks for review when a fetch is stale, the lookout is behind, or the advisory misses the ETA", () => {
    const stale = reviewLive(fixture({
      asOf: "2026-12-21T16:00:00Z",
      fetchedAt: "2026-12-21T17:00:00Z",
      lookoutReviewedAt: "2026-12-21T18:00:00Z",
    }), clock, revision, true);
    expect(stale?.options.find((option) => option.id === "divert")).toMatchObject({ verdict: "NEEDS_REVIEW" });
    expect(stale?.options.find((option) => option.id === "divert")?.reasons.join(" ")).toContain("Fetch older than the review limit");

    const lookout = reviewLive(fixture({ lookoutReviewedAt: "2026-12-22T16:30:00Z" }), clock, revision, true);
    expect(lookout?.options.find((option) => option.id === "divert")).toMatchObject({ verdict: "NEEDS_REVIEW" });
    expect(lookout?.options.find((option) => option.id === "divert")?.reasons.join(" ")).toContain("lookout must review");

    const validity = reviewLive(fixture({ validityEnd: "2026-12-23T09:00:00Z" }), clock, revision, true);
    expect(validity?.options.find((option) => option.id === "divert")).toMatchObject({ verdict: "NEEDS_REVIEW" });
    expect(validity?.options.find((option) => option.id === "divert")?.reasons.join(" ")).toContain("does not cover the whole decision window");
  });

  it("lets only the captain approve a matching revision and returns the full decision packet", () => {
    const pending = reviewLive(fixture(), clock, revision, true);
    expect(pending?.decision.state).toBe("PENDING");
    const approved = reviewLive(fixture(), clock, revision, true, { revision, candidateId: "divert" });
    expect(approved?.decision).toEqual({
      state: "APPROVED",
      selectedCandidateId: "divert",
      approvedAt: clock,
      authority: "captain",
    });
    expect(approved?.approvalRevision).toBeNull();
    expect(approved?.packet).toMatchObject({
      stopover: "Balboa",
      waypoints: [{ lon: -79.5, lat: 8.9 }, { lon: -79.56, lat: 8.95 }],
      eta: { start: "2026-12-23T06:00:00Z", end: "2026-12-23T10:00:00Z" },
      recheckAt: "2026-12-23T06:00:00.000Z",
      invalidateOn: "Reassess on a change to the plan, advisory, simulation, vessel or entry evidence.",
    });
    expect(approved?.packet?.rationale).toContain("Entry verified, normal zone");
    expect(approved?.packet?.citations).toHaveLength(4);
    expect(approved?.packet?.citations.every((citation) => citation.includes("Test attribution"))).toBe(true);
  });

  it("fails closed on a non-captain approval, a tampered revision, an expired recheck or a client decision", () => {
    expect(reviewLive(fixture(), clock, revision, false, { revision, candidateId: "divert" })).toBeNull();
    expect(reviewLive(fixture(), clock, revision, true, { revision: hash("c"), candidateId: "divert" })).toBeNull();

    const etaClock = "2026-12-23T06:00:00Z";
    const atEta = fixture({
      asOf: "2026-12-23T04:00:00Z",
      fetchedAt: "2026-12-23T05:00:00Z",
      lookoutReviewedAt: "2026-12-23T05:30:00Z",
    });
    expect(reviewLive(atEta, etaClock, revision, true)?.options.find((option) => option.id === "divert")?.verdict).toBe("READY");
    expect(reviewLive(atEta, etaClock, revision, true, { revision, candidateId: "divert" })).toBeNull();

    expect(reviewLive({ ...fixture(), decision: { state: "APPROVED" } }, clock, revision, true)).toBeNull();
  });
});
