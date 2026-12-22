import { readingTimeMs } from "./reading-time";
import { isSha256 } from "./meae";
import type { Verdict } from "./types";

interface DatedSource {
  name: string;
  asOf: string;
  validUntil: string;
}

export interface LiveSource extends DatedSource {
  label: "live";
  url: string;
  fetchedAt: string;
  sha256: string;
  attribution: string;
}

export type Source = LiveSource | (DatedSource & { label: "illustrative" | "recorded" });

interface Window {
  start: string;
  end: string;
}

export interface Leg {
  id: string;
  planVersion: string;
  from: string;
  to: string;
  /** Qualified zone IDs crossed by the leg, including its destination. */
  zones: readonly string[];
  eta: Window;
  source: Source;
}

const RED = "Formellement déconseillé";
const LEVELS = ["Vigilance normale", "Vigilance renforcée", "Déconseillé sauf raison impérative", RED] as const;
type Level = typeof LEVELS[number];

interface Snapshot {
  level: Level | null;
  /** Only the material part qualified by the lookout, excluding feed boilerplate. */
  materialText: string;
}

export interface RiskSignal {
  kind: "advisory" | "damage" | "programme";
  source: Source;
  zone: string;
  validity: Window;
  previous: Snapshot;
  current: Snapshot;
}

export interface PendingDecision {
  state: "PENDING";
  selectedCandidateId: null;
}

export type Decision = PendingDecision | {
  state: "APPROVED";
  selectedCandidateId: string;
  approvedAt: string;
  authority: "captain";
};

export interface Incident {
  readonly key: string;
  readonly baseline: Leg;
  readonly signal: RiskSignal;
  readonly decision: PendingDecision;
  readonly conflictingUpdate?: true;
}

export interface Candidate {
  id: string;
  stopover: string;
  zone: string;
  simulation: {
    distanceNm: number;
    eta: Window;
    inputVersion: string;
    planVersion: string;
    source: Source;
  };
  evidence: {
    level: Level | null;
    portOfEntryVerified: boolean | null;
    source: Source;
  };
}

type ReasonCode =
  | "RED_ZONE" | "UNVERIFIED_ENTRY" | "RISK_REVIEW" | "INVALID_INCIDENT" | "INVALID_CANDIDATE"
  | "INVALID_SIMULATION" | "VERSION_MISMATCH" | "SOURCE_EXPIRED" | "SOURCE_INVALID" | "CHECKS_PASSED";

export interface CandidateAssessment {
  candidate: Candidate;
  verdict: Verdict;
  reasons: { code: ReasonCode; detail: string }[];
}

const clean = (text: string) => typeof text === "string" ? text.trim().replace(/\s+/gu, " ") : "";
const identifier = (text: string) => clean(text).normalize("NFKC").toLowerCase();
const time = (text: string) => typeof text === "string" ? readingTimeMs(text) : NaN;

function ordered(window: Window): boolean {
  return !!window && time(window.start) < time(window.end);
}

function qualified(source: Source): boolean {
  if (!source || !clean(source.name) || !(time(source.asOf) < time(source.validUntil))) return false;
  if (source.label !== "live") return source.label === "illustrative" || source.label === "recorded";
  return isSha256(source.sha256) && !!clean(source.attribution) && /^https:\/\//.test(source.url)
    && time(source.asOf) <= time(source.fetchedAt) && time(source.fetchedAt) < time(source.validUntil);
}

export function matchSignal(leg: Leg, signal: RiskSignal) {
  if (!leg || !signal || !clean(leg.id) || !clean(leg.planVersion) || !clean(leg.from) || !clean(leg.to)
    || !qualified(leg.source) || !qualified(signal.source) || !ordered(leg.eta) || !ordered(signal.validity)
    || !Array.isArray(leg.zones) || !clean(signal.zone) || !["advisory", "damage", "programme"].includes(signal.kind)) {
    return "INVALID_INPUT";
  }
  if (!leg.zones.some(zone => identifier(zone) === identifier(signal.zone))) return "OUTSIDE_ZONE";
  // Half-open windows. An alert ending exactly at first arrival does not intersect it.
  if (time(leg.eta.end) <= time(signal.validity.start) || time(signal.validity.end) <= time(leg.eta.start)) {
    return "OUTSIDE_ETA";
  }
  const { previous, current } = signal;
  for (const snapshot of [previous, current]) {
    if (!snapshot || !clean(snapshot.materialText) ||
      (signal.kind === "advisory" ? !snapshot.level || !LEVELS.includes(snapshot.level) : snapshot.level !== null)) {
      return "INVALID_INPUT";
    }
  }
  return previous.level !== current.level || clean(previous.materialText) !== clean(current.materialText)
    ? "MATCH" : "UNCHANGED";
}

/** A later level updates the same open incident. A revision never replaces its frozen plan. */
export function incidentKey(leg: Leg, signal: RiskSignal): string {
  return JSON.stringify([identifier(signal.source.name), signal.kind, identifier(signal.zone), identifier(leg.id)]);
}

function freezeSignal(signal: RiskSignal): RiskSignal {
  return Object.freeze({
    ...signal,
    source: Object.freeze({ ...signal.source }),
    validity: Object.freeze({ ...signal.validity }),
    previous: Object.freeze({ ...signal.previous }),
    current: Object.freeze({ ...signal.current }),
  });
}

/** Pure replay of one open-incident set. No Jira identity, storage or submission. */
export function receiveSignal(open: readonly Incident[], leg: Leg, signal: RiskSignal): readonly Incident[] {
  if (!leg || !signal?.source) return open;
  const key = incidentKey(leg, signal);
  const existing = open.find(incident => incident.key === key);
  if (matchSignal(existing?.baseline ?? leg, signal) !== "MATCH") return open;
  if (existing) {
    const delta = time(signal.source.asOf) - time(existing.signal.source.asOf);
    if (delta < 0) return open;
    if (delta === 0) {
      const prior = existing.signal;
      if (prior.current.level === signal.current.level
        && clean(prior.current.materialText) === clean(signal.current.materialText)
        && time(prior.validity.start) === time(signal.validity.start)
        && time(prior.validity.end) === time(signal.validity.end)
        && time(prior.source.validUntil) === time(signal.source.validUntil)) return open;
      // Simultaneous contradictory reports need human review. Preserve the red warning in either order.
      const warning = signal.current.level === RED ? freezeSignal(signal) : prior;
      const conflict = Object.freeze({ ...existing, signal: warning, conflictingUpdate: true as const });
      return open.map(incident => incident === existing ? conflict : incident);
    }
    const updated = Object.freeze({ key, baseline: existing.baseline, decision: existing.decision, signal: freezeSignal(signal) });
    return open.map(incident => incident === existing ? updated : incident);
  }
  const baseline = Object.freeze({
    ...leg,
    zones: Object.freeze([...leg.zones]),
    eta: Object.freeze({ ...leg.eta }),
    source: Object.freeze({ ...leg.source }),
  });
  const decision = Object.freeze({ state: "PENDING" as const, selectedCandidateId: null });
  return [...open, Object.freeze({ key, baseline, signal: freezeSignal(signal), decision })];
}

type AbsentCandidate = Omit<CandidateAssessment, "candidate" | "verdict"> & { candidate: null; verdict: "BLOCKED" };

export function scoreCandidate(incident: Incident, candidate: Candidate, clock: string): CandidateAssessment;
export function scoreCandidate(incident: Incident, candidate: null | undefined, clock: string): AbsentCandidate;
export function scoreCandidate(incident: Incident, candidate: Candidate | null | undefined, clock: string): CandidateAssessment | AbsentCandidate {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return { candidate: null, verdict: "BLOCKED", reasons: [
      { code: "INVALID_CANDIDATE", detail: "Missing diversion record. No entry verification available." },
    ] };
  }
  const reasons: CandidateAssessment["reasons"] = [];
  const { baseline, signal } = incident;
  // A caller may retain or change its inputs between replays. Keep each verdict with its own evidence.
  const snapshot = structuredClone(candidate);
  const { simulation, evidence } = candidate;
  const now = time(clock);
  const arrival = time(simulation?.eta?.end);
  if (matchSignal(baseline, signal) !== "MATCH" || time(signal.validity.end) <= now || time(baseline.eta.end) <= now) {
    reasons.push({ code: "INVALID_INCIDENT", detail: "Recheck the signal and the planned arrival window." });
  }
  if (incident.conflictingUpdate) {
    reasons.push({ code: "INVALID_INCIDENT", detail: "Conflicting reports share a timestamp. Recheck with the lookout." });
  }
  if (!clean(candidate.id) || !clean(candidate.stopover) || !clean(candidate.zone)) {
    reasons.push({ code: "INVALID_CANDIDATE", detail: "Stopover identity or zone is missing." });
  }
  if (!simulation || !clean(simulation.inputVersion) || !Number.isFinite(simulation.distanceNm)
    || simulation.distanceNm <= 0 || !ordered(simulation.eta) || time(simulation.eta.start) < now) {
    reasons.push({ code: "INVALID_SIMULATION", detail: "Check the recorded distance, ETA range and input version." });
  }
  if (simulation?.planVersion !== baseline?.planVersion) {
    reasons.push({ code: "VERSION_MISMATCH", detail: "The simulation must reference the frozen plan version." });
  }

  if (time(simulation?.source?.asOf) < Math.max(time(signal?.source?.asOf), time(baseline?.source?.asOf))) {
    reasons.push({ code: "INVALID_SIMULATION", detail: "Reprice the diversion using the latest signal and frozen plan." });
  }

  // A conflicting candidate claim cannot clear a red signal in the same zone.
  const inSignalZone = identifier(candidate.zone) === identifier(signal?.zone);
  if (evidence?.level === RED || (inSignalZone && signal?.current?.level === RED)) {
    reasons.push({ code: "RED_ZONE", detail: "The diversion is in a red zone." });
  } else if (evidence?.level !== "Vigilance normale" || (inSignalZone && signal?.current?.level !== "Vigilance normale")) {
    reasons.push({ code: "RISK_REVIEW", detail: "The lookout must check missing or elevated zone advice." });
  }
  if (evidence?.portOfEntryVerified !== true) {
    reasons.push({ code: "UNVERIFIED_ENTRY", detail: "Port-of-entry verification is absent or negative." });
  }

  // The replay clock and each evidence horizon are explicit. Never use the host clock.
  for (const [name, source] of [
    ["Plan", baseline?.source], ["Signal", signal?.source],
    ["Simulation", simulation?.source], ["Port and zone evidence", evidence?.source],
  ] as const) {
    if (!qualified(source) || !Number.isFinite(now) || time(source.asOf) > now ||
        (source.label === "live" && time(source.fetchedAt) > now)) {
      reasons.push({ code: "SOURCE_INVALID", detail: `${name} needs dated, labelled provenance at the review time.` });
    } else if (time(source.validUntil) <= now || time(source.validUntil) < arrival) {
      reasons.push({ code: "SOURCE_EXPIRED", detail: `${name} expires at ${source.validUntil}. Recheck through arrival.` });
    }
  }
  const blocked = reasons.some(reason => reason.code === "RED_ZONE" || reason.code === "UNVERIFIED_ENTRY");
  const verdict: Verdict = blocked ? "BLOCKED" : reasons.length ? "NEEDS_REVIEW" : "READY";
  if (verdict === "READY") {
    reasons.push({ code: "CHECKS_PASSED", detail: "Entry verified, normal zone and current inputs. Captain approval still required." });
  }
  return { candidate: snapshot, verdict, reasons };
}
