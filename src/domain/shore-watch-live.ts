import { isMeaePageUrl, isSha256, MAX_FETCH_AGE_MS } from "./meae";
import { readingTimeMs } from "./reading-time";
import { receiveSignal, scoreCandidate, type Candidate, type Decision, type Leg, type LiveSource, type RiskSignal } from "./shore-watch";
import type { LonLat, Verdict } from "./types";

interface Diversion extends Candidate {
  simulation: Candidate["simulation"] & {
    candidateId: string;
    waypoints: LonLat[];
    assumptions: string;
    source: LiveSource;
  };
  evidence: Candidate["evidence"] & { candidateId: string; source: LiveSource };
}

/** Proposed, read-only integration contract. No client-provided scores or approvals. */
export interface ShoreWatchInput {
  schemaVersion: 1;
  baseline: Leg & { source: LiveSource };
  signal: RiskSignal & { source: LiveSource };
  lookoutReviewedAt: string;
  candidates: Diversion[];
}

export interface Option {
  id: string;
  stopover: string;
  verdict: Verdict;
  reasons: string[];
  pricing: string | null;
}

export interface Packet {
  stopover: string;
  waypoints: LonLat[];
  eta: { start: string; end: string };
  rationale: string;
  citations: string[];
  recheckAt: string;
  invalidateOn: string;
}

export interface WatchView {
  mode: "DATED_REPLAY" | "LIVE";
  signal: string;
  /** Replay only. What the notice does and does not establish for this leg. */
  notes?: string[];
  sources: string[];
  baseline: string;
  options: Option[];
  decision: Decision;
  packet: Packet | null;
  approvalRevision: string | null;
}

const text = (s: unknown, limit = 160): s is string =>
  typeof s === "string" && !!s.trim() && s.length <= limit && !/[\u0000-\u001F\u007F]/.test(s);
const instant = (s: unknown) => typeof s === "string" ? readingTimeMs(s) : NaN;
const biHost = "api.blueintelligence.online";

function validSource(source: LiveSource, host: string): boolean {
  if (!source || source.label !== "live" || !text(source.name) || !text(source.attribution)
    || !text(source.url, 512) || !isSha256(source.sha256)
    || !(instant(source.asOf) <= instant(source.fetchedAt) && instant(source.fetchedAt) < instant(source.validUntil))) return false;
  let url: URL;
  try { url = new URL(source.url); } catch { return false; }
  return url.protocol === "https:" && url.host === host && !url.username && !url.password && !url.search
    && url.pathname !== "/" && url.href === source.url;
}

function isInput(value: unknown): value is ShoreWatchInput {
  const data = value as ShoreWatchInput | null;
  if (data?.schemaVersion !== 1 || !Array.isArray(data.candidates) || !data.candidates.length ||
    data.candidates.length > 8 || "decision" in data || "conflictingUpdate" in data) return false;
  const { baseline: leg, signal } = data;
  if (!validSource(leg?.source, biHost) || !validSource(signal?.source, "www.diplomatie.gouv.fr")
    || signal.kind !== "advisory" || !isMeaePageUrl(signal.source.url.split("#")[0])
    || !/^#dernieres_minutes-\d+$/.test(new URL(signal.source.url).hash)
    || ![leg.id, leg.from, leg.to, leg.planVersion, signal.zone].every(s => text(s))
    || !Array.isArray(leg.zones) || !leg.zones.every(s => text(s))
    || !text(signal.previous?.materialText, 512) || !text(signal.current?.materialText, 512)
    || !Number.isFinite(instant(data.lookoutReviewedAt))) return false;

  const ids = new Set<string>();
  for (const item of data.candidates) {
    if (!item || !text(item.id, 64) || ids.has(item.id) || !text(item.stopover) || !text(item.zone)) return false;
    ids.add(item.id);
    const { simulation: sim, evidence } = item;
    if (sim?.candidateId !== item.id || evidence?.candidateId !== item.id ||
      !validSource(sim.source, "api.naviguide.fr") || !validSource(evidence.source, biHost) ||
      !text(sim.assumptions, 256) || !text(sim.inputVersion) || !text(sim.planVersion) ||
      !Number.isFinite(sim.distanceNm) || !text(sim.eta?.start) || !text(sim.eta?.end) ||
      !Array.isArray(sim.waypoints) || sim.waypoints.length < 2 || sim.waypoints.length > 24 ||
      !sim.waypoints.every(p => p && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180 &&
        Number.isFinite(p.lat) && Math.abs(p.lat) <= 90) ||
      !sim.waypoints.some(p => p.lon !== sim.waypoints[0].lon || p.lat !== sim.waypoints[0].lat) ||
      ![true, false, null].includes(evidence.portOfEntryVerified)) return false;
  }
  return true;
}

const citation = (s: LiveSource) => `${s.attribution} · ${s.url} · source ${s.asOf} · fetched ${s.fetchedAt}`;

/** Re-run all gates at the server clock on both initial review and explicit approval. */
export function reviewLive(
  raw: unknown, clock: string, revision: string, captain: boolean,
  approval?: { revision: string; candidateId: string },
): WatchView | null {
  const now = instant(clock);
  if (!isInput(raw) || !Number.isFinite(now) || !isSha256(revision)) return null;
  const { baseline, signal, candidates } = raw;
  const [incident] = receiveSignal([], baseline, signal);
  if (!incident) return null;
  const reviewed = instant(raw.lookoutReviewedAt);
  const options: Option[] = candidates.map(item => {
    const result = scoreCandidate(incident, item, clock);
    const { simulation: sim, evidence } = item;
    const problems: string[] = [];
    const sources = [baseline.source, signal.source, sim.source, evidence.source];
    if (sources.some(s => now - instant(s.fetchedAt) >= MAX_FETCH_AGE_MS)) {
      problems.push("Fetch older than the review limit. Refresh all sources.");
    }
    if (reviewed > now || sources.some(s => instant(s.fetchedAt) > reviewed)) {
      problems.push("The lookout must review this exact set of inputs.");
    }
    if (instant(signal.validity.start) > now || instant(signal.validity.end) < instant(sim.eta.end)) {
      problems.push("The qualified advisory does not cover the whole decision window.");
    }
    const verdict = problems.length && result.verdict === "READY" ? "NEEDS_REVIEW" : result.verdict;
    const reasons = result.reasons.filter(r => r.code !== "CHECKS_PASSED" || verdict === "READY").map(r => r.detail);
    return {
      id: item.id, stopover: item.stopover, verdict, reasons: [...reasons, ...problems],
      pricing: `${sim.distanceNm} NM · ETA ${sim.eta.start} – ${sim.eta.end} · ${sim.inputVersion} · ${sim.assumptions}`,
    };
  });
  const view: WatchView = {
    mode: "LIVE",
    signal: `${signal.zone} · ${signal.current.level} · “${signal.current.materialText}”`,
    sources: [baseline.source, signal.source, ...candidates.flatMap(c => [c.simulation.source, c.evidence.source])].map(citation),
    baseline: `${baseline.planVersion} · ${baseline.from} → ${baseline.to} · ETA ${baseline.eta.start} – ${baseline.eta.end}`,
    options, decision: incident.decision, packet: null,
    approvalRevision: captain && options.some(o => o.verdict === "READY") ? revision : null,
  };
  if (!approval) return view;
  const index = options.findIndex(o => o.id === approval.candidateId && o.verdict === "READY");
  if (!captain || index < 0 || approval.revision !== revision) return null;
  const candidate = candidates[index];
  const sim = candidate.simulation;
  const sources = [signal.source, baseline.source, sim.source, candidate.evidence.source];
  const recheck = Math.min(instant(sim.eta.start), instant(signal.validity.end),
    ...sources.flatMap(s => [instant(s.validUntil), instant(s.fetchedAt) + MAX_FETCH_AGE_MS]));
  if (recheck <= now) return null;
  return {
    ...view, approvalRevision: null,
    decision: { state: "APPROVED", selectedCandidateId: candidate.id, approvedAt: clock, authority: "captain" },
    packet: {
      stopover: candidate.stopover,
      waypoints: sim.waypoints.map(({ lon, lat }) => ({ lon, lat })),
      eta: { start: sim.eta.start, end: sim.eta.end },
      rationale: `${signal.zone} · ${signal.current.level}. Entry verified, normal zone. ${baseline.planVersion} · ${sim.inputVersion} · ${sim.assumptions}`,
      citations: sources.map(citation), recheckAt: new Date(recheck).toISOString(),
      invalidateOn: "Reassess on a change to the plan, advisory, simulation, vessel or entry evidence.",
    },
  };
}
