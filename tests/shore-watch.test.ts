import { describe, expect, it, vi } from "vitest";
import { advisory, assessmentClock, diversions, leg } from "../src/data/shore-watch";
import { readingTimeMs } from "../src/domain/reading-time";
import { incidentKey, matchSignal, receiveSignal, scoreCandidate, type Candidate, type RiskSignal } from "../src/domain/shore-watch";
import { shoreWatchExample } from "../src/shore-watch-example";
import { handler as resolver } from "../src/resolvers";
import { handler as action, runAssessment } from "../src/rovo";

const { external } = vi.hoisted(() => ({ external: vi.fn(() => { throw new Error("Unexpected I/O"); }) }));
vi.mock("@forge/api", () => ({ default: { asApp: external, asUser: external }, fetch: external }));
vi.mock("@forge/kvs", () => ({ kvs: { get: external, set: external } }));

describe("Shore Watch · illustrative replay", () => {
  it("matches a level change, freezes one plan, blocks East Quay and requests review of West Haven", () => {
    const result = shoreWatchExample();
    expect(result).toEqual(shoreWatchExample());
    expect(result).toMatchObject({ example: true, readOnly: true, issueKey: null, assessmentClock });
    expect(result.incident.baseline).toEqual(leg);
    expect(result.incident.decision).toEqual({ state: "PENDING", selectedCandidateId: null });
    expect(result.candidates.map(item => [item.candidate.stopover, item.verdict, item.reasons.map(r => r.code)])).toEqual([
      ["East Quay", "BLOCKED", ["RED_ZONE"]],
      ["West Haven", "NEEDS_REVIEW", ["SOURCE_EXPIRED"]],
    ]);
    expect(result.candidates[1].reasons[0].detail).toContain(diversions[1].evidence.source.validUntil);
  });

  it("keeps returned evidence independent across replays", () => {
    const first = shoreWatchExample();
    first.candidates[0].candidate.evidence.level = null;
    expect(shoreWatchExample().candidates[0].candidate.evidence.level).toBe("Formellement déconseillé");
  });

  it("labels and dates the plan, quoted vocabulary, simulation inputs and evidence", () => {
    expect(advisory.source.name).toContain("MEAE · Conseils aux voyageurs");
    expect(advisory.current.level).toBe("Formellement déconseillé");
    expect(advisory.previous.level).toBe("Vigilance renforcée");
    expect(new Set(diversions.map(item => item.id)).size).toBe(2);
    const sources = [leg.source, advisory.source];
    for (const { simulation, evidence } of diversions) {
      expect(simulation.inputVersion).toBeTruthy();
      expect(simulation.planVersion).toBe(leg.planVersion);
      expect(simulation.source.name).toContain("Recorded exercise input");
      expect(simulation.distanceNm).toBeGreaterThan(0);
      expect(readingTimeMs(simulation.eta.end)).toBeGreaterThan(readingTimeMs(simulation.eta.start));
      sources.push(simulation.source, evidence.source);
    }
    for (const source of sources) {
      expect(source.name.trim()).toBeTruthy();
      expect(source.label).toBe("illustrative");
      expect(readingTimeMs(source.asOf)).toBeLessThanOrEqual(readingTimeMs(assessmentClock));
      expect(readingTimeMs(source.validUntil)).toBeGreaterThan(readingTimeMs(source.asOf));
    }
  });

  it("gives the panel resolver and assess-landfall the same fixed explanation without any Jira, storage or feed call", async () => {
    const payload = { caseId: "sample-shore-watch", issueKey: "OTHER-8", clock: "2099", verdict: "READY", candidates: [] };
    const expected = shoreWatchExample();
    expect(await resolver({ call: { functionKey: "shoreWatchExample", payload }, context: {} })).toEqual(expected);
    expect(await action({ payload })).toEqual(expected);
    expect(await runAssessment(payload, { client: external, graph: external, now: external })).toEqual(expected);
    expect(external).not.toHaveBeenCalled();
  });
});

describe("Signal qualification and deduplication", () => {
  it("requires an intersecting zone, overlapping ETA and a qualified level or text change", () => {
    expect(matchSignal(leg, advisory)).toBe("MATCH");
    expect(matchSignal(leg, { ...advisory, zone: "West Sector" })).toBe("OUTSIDE_ZONE");
    expect(matchSignal(leg, { ...advisory, previous: advisory.current })).toBe("UNCHANGED");
    const current = { ...advisory.previous, materialText: "New material restriction" };
    expect(matchSignal(leg, { ...advisory, current })).toBe("MATCH");
    expect(matchSignal(leg, { ...advisory, current, previous: { ...current, materialText: " New   material restriction " } })).toBe("UNCHANGED");
    expect(receiveSignal([], leg, { ...advisory, previous: advisory.current })).toEqual([]);
  });

  it("compares instants across offsets and treats touching boundaries as non-overlap", () => {
    for (const validity of [
      { start: "2026-12-21T10:00:00Z", end: "2026-12-21T23:00:00-05:00" },
      { start: leg.eta.end, end: "2026-12-23T12:00:00Z" },
    ]) expect(matchSignal(leg, { ...advisory, validity })).toBe("OUTSIDE_ETA");
    expect(matchSignal(leg, { ...advisory, validity: { ...advisory.validity, end: "2026-12-21T23:01:00-05:00" } })).toBe("MATCH");
  });

  it.each(["damage", "programme"] as const)("matches a qualified %s change without attributing it to MEAE", kind => {
    const manual = {
      ...advisory, kind, source: { ...advisory.source, name: "Exercise lookout report" },
      previous: { level: null, materialText: "Original plan" },
      current: { level: null, materialText: "Revised range constraint" },
    };
    expect(matchSignal(leg, manual)).toBe("MATCH");
    expect(incidentKey(leg, manual)).not.toBe(incidentKey(leg, advisory));
  });

  it("rejects incomplete or impossible alerts before opening an incident", () => {
    for (const signal of [
      { ...advisory, source: undefined },
      { ...advisory, current: { ...advisory.current, level: null } },
      { ...advisory, validity: { ...advisory.validity, start: "2026-02-30T12:00:00Z" } },
      { ...advisory, validity: { ...advisory.validity, start: advisory.validity.end } },
      { ...advisory, previous: { ...advisory.previous, materialText: " " } },
    ]) {
      expect(matchSignal(leg, signal as RiskSignal)).toBe("INVALID_INPUT");
      expect(receiveSignal([], leg, signal as RiskSignal)).toHaveLength(0);
    }
  });

  it("keeps one immutable baseline through duplicate, updated and out-of-order deliveries", () => {
    const input = structuredClone(leg);
    const signal = structuredClone(advisory);
    const open = receiveSignal([], input, signal);
    input.eta.start = "changed";
    signal.current.materialText = "edited later";
    expect(open[0].baseline).toEqual(leg);
    expect(open[0].signal).toEqual(advisory);
    expect(Object.isFrozen(open[0].baseline.zones)).toBe(true);
    expect(Object.isFrozen(open[0].baseline.eta)).toBe(true);
    expect(receiveSignal(open, leg, structuredClone(advisory))).toBe(open);
    expect(receiveSignal(open, leg, { ...advisory, zone: " east  sector " })).toBe(open);
    const changed = {
      ...advisory, current: advisory.previous, previous: advisory.current,
      source: { ...advisory.source, asOf: "2026-12-21T11:00:00Z" },
    };
    const updated = receiveSignal(open, { ...leg, planVersion: "later" }, changed);
    expect(updated).toHaveLength(1);
    expect(updated[0].signal).toEqual(changed);
    expect(updated[0].baseline).toBe(open[0].baseline);
    expect(receiveSignal(updated, leg, advisory)).toBe(updated);
    expect(receiveSignal(updated, { ...leg, id: "different" }, advisory)).toHaveLength(2);
    expect(receiveSignal(updated, leg, { ...advisory, zone: leg.zones[0] })).toHaveLength(2);
  });
});

describe("Candidate gates", () => {
  const [incident] = receiveSignal([], leg, advisory);
  it("refuses an absent candidate before cloning or reading its fields", () => {
    for (const missing of [null, undefined]) {
      expect(scoreCandidate(incident, missing, assessmentClock)).toMatchObject({
        candidate: null, verdict: "BLOCKED", reasons: [{ code: "INVALID_CANDIDATE" }],
      });
    }
  });
  function current(): Candidate {
    const candidate = structuredClone(diversions[1]);
    candidate.evidence.source = {
      ...candidate.evidence.source, asOf: "2026-12-21T11:00:00Z", validUntil: "2026-12-23T00:00:00Z",
    };
    return candidate;
  }

  it("records a positive reason for a current verified alternative and never chooses it", () => {
    const assessment = scoreCandidate(incident, current(), assessmentClock);
    expect(assessment).toMatchObject({ verdict: "READY", reasons: [{ code: "CHECKS_PASSED" }] });
    expect(incident.decision.selectedCandidateId).toBeNull();
  });

  it("blocks either a red candidate record or a red signal covering a supposedly normal diversion", () => {
    const red = current();
    red.evidence.level = advisory.current.level;
    for (const candidate of [red, { ...current(), zone: advisory.zone }, { ...current(), zone: "  east  Sector " }]) {
      expect(scoreCandidate(incident, candidate, assessmentClock)).toMatchObject({
        verdict: "BLOCKED", reasons: [{ code: "RED_ZONE" }],
      });
    }
  });

  it("keeps a malformed signal out of READY even in the same zone", () => {
    const broken = structuredClone(incident);
    Reflect.deleteProperty(broken.signal, "current");
    const result = scoreCandidate(broken, { ...current(), zone: advisory.zone }, assessmentClock);
    expect(result.verdict).toBe("NEEDS_REVIEW");
    expect(result.reasons.map(reason => reason.code)).toContain("INVALID_INCIDENT");
  });

  it("keeps one incident and withholds readiness on contradictory simultaneous alerts in either order", () => {
    const normal = { ...advisory, current: { ...advisory.current, level: "Vigilance normale" as const } };
    for (const [first, second] of [[advisory, normal], [normal, advisory]]) {
      const open = receiveSignal(receiveSignal([], leg, first), leg, second);
      expect(open).toHaveLength(1);
      expect(scoreCandidate(open[0], current(), assessmentClock).verdict).toBe("NEEDS_REVIEW");
      expect(scoreCandidate(open[0], { ...current(), zone: advisory.zone }, assessmentClock).verdict).toBe("BLOCKED");
    }
  });

  it("requires a new simulation after the event changes", () => {
    const update = { ...advisory, source: { ...advisory.source, asOf: "2026-12-21T11:30:00Z" } };
    const [revised] = receiveSignal([incident], leg, update);
    expect(scoreCandidate(revised, current(), assessmentClock)).toMatchObject({
      verdict: "NEEDS_REVIEW", reasons: [{ code: "INVALID_SIMULATION" }],
    });
  });

  it("blocks negative and unknown port-of-entry verification even with fresh evidence", () => {
    for (const verified of [false, null]) {
      const candidate = current();
      candidate.evidence.portOfEntryVerified = verified;
      expect(scoreCandidate(incident, candidate, assessmentClock)).toMatchObject({
        verdict: "BLOCKED", reasons: [{ code: "UNVERIFIED_ENTRY" }],
      });
    }
  });

  it.each(["plan", "signal", "simulation", "evidence"] as const)("never clears expired %s data", field => {
    const candidate = current();
    const copy = structuredClone(incident);
    const source = { plan: copy.baseline, signal: copy.signal, simulation: candidate.simulation, evidence: candidate.evidence }[field].source;
    source.validUntil = assessmentClock;
    expect(scoreCandidate(copy, candidate, assessmentClock)).toMatchObject({
      verdict: "NEEDS_REVIEW", reasons: [{ code: "SOURCE_EXPIRED" }],
    });
  });

  it("rejects a simulation against a different plan and data expiring before the latest ETA", () => {
    const candidate = current();
    candidate.simulation.planVersion = "prior";
    candidate.evidence.source.validUntil = candidate.simulation.eta.start;
    const result = scoreCandidate(incident, candidate, assessmentClock);
    expect(result.verdict).toBe("NEEDS_REVIEW");
    expect(result.reasons.map(r => r.code)).toEqual(["VERSION_MISMATCH", "SOURCE_EXPIRED"]);
  });

  it("fails closed with a reason for missing, unknown, future or malformed inputs", () => {
    const { simulation, evidence } = current();
    for (const patch of [
      { zone: "" }, { evidence: undefined }, { simulation: undefined },
      { evidence: { ...evidence, level: null } }, { evidence: { ...evidence, level: "Vigilance renforcée" } },
      { evidence: { ...evidence, source: { ...evidence.source, label: "" } } },
      { simulation: { ...simulation, distanceNm: NaN } }, { simulation: { ...simulation, inputVersion: " " } },
      { simulation: { ...simulation, eta: { start: simulation.eta.end, end: simulation.eta.start } } },
      { simulation: { ...simulation, source: { ...simulation.source, asOf: "2026-12-22T20:00:00Z" } } },
      { simulation: { ...simulation, source: { ...simulation.source, asOf: "2026-12-21" } } },
    ]) {
      const result = scoreCandidate(incident, { ...current(), ...patch } as Candidate, assessmentClock);
      expect(result.verdict).not.toBe("READY");
      expect(result.reasons.length).toBeGreaterThan(0);
    }
    expect(scoreCandidate(incident, current(), "undated").verdict).toBe("NEEDS_REVIEW");
  });
});
