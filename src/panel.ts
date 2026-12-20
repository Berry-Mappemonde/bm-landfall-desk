import { exampleInputs, type ExampleInput } from "./domain/cases";
import { formatIsoDay } from "./domain/evaluator";
import { EVIDENCE_FIELD_KEYS, EVIDENCE_FIELD_LABELS, EVIDENCE_PROPERTY_KEY, type EvidenceFieldKey } from "./domain/evidence";
import { DEFAULT_THRESHOLDS } from "./domain/thresholds";
import type { Thresholds } from "./domain/types";
import { assessIssue, saveEvidence, type IssueAssessment } from "./issue-assessment";
import { loadGraphContext, type GraphContext, type GraphLookup } from "./graph";
import type { JiraClient } from "./jira";
import {
  loadLiveConditions,
  LIVE_CONDITIONS_SOURCE,
  type LiveConditions,
  type LiveConditionsDeps,
} from "./live-conditions";

export interface PanelState {
  assessmentClock: string;
  result: IssueAssessment;
  examples: ExampleInput[];
  formFields: Array<{ key: EvidenceFieldKey; label: string; required: boolean }>;
  /** Shown next to the optional threshold fields: a blank field keeps this default. */
  defaultThresholds: Thresholds;
  evidenceProperty: string;
  /** Optional Teamwork Graph context. Absence or UNAVAILABLE must not change the verdict. */
  graph: GraphContext;
  /** Optional live conditions at the stop (Open-Meteo). Context only, never a verdict input. */
  liveConditions: LiveConditions;
}

const REQUIRED: ReadonlySet<EvidenceFieldKey> = new Set<EvidenceFieldKey>(["stop_lat", "stop_lon"]);

function panelState(result: IssueAssessment, now: Date, graph: GraphContext, liveConditions: LiveConditions): PanelState {
  return {
    assessmentClock: formatIsoDay(now),
    result,
    examples: exampleInputs(),
    formFields: EVIDENCE_FIELD_KEYS.map((key) => ({ key, label: EVIDENCE_FIELD_LABELS[key], required: REQUIRED.has(key) })),
    defaultThresholds: { ...DEFAULT_THRESHOLDS },
    evidenceProperty: EVIDENCE_PROPERTY_KEY,
    graph,
    liveConditions,
  };
}

/** What the issue panel shows for the issue it is open on. Reads as the current user. */
export async function loadPanel(
  client: JiraClient,
  issueRef: string,
  now: Date,
  graphLookup?: GraphLookup,
  liveDeps?: LiveConditionsDeps,
): Promise<PanelState> {
  const result = await assessIssue(client, issueRef, now);
  const graph = await loadGraphContext(graphLookup);
  return panelState(result, now, graph, await liveFor(result, liveDeps));
}

export type SavePanelResult =
  | { ok: true; panel: PanelState }
  | { ok: false; problems: string[] };

/** Re-read the issue as the viewer. Never send browser-supplied coordinates
 * to the provider or attach a different stop's weather to the open panel. */
export async function refreshConditions(
  client: JiraClient,
  issueRef: string,
  expected: { issueId?: unknown; lat?: unknown; lon?: unknown },
  liveDeps: LiveConditionsDeps,
): Promise<LiveConditions> {
  const result = await assessIssue(client, issueRef, new Date());
  if (
    result.status !== "ASSESSED" ||
    result.issue.id !== expected.issueId ||
    result.fields.stop_lat !== expected.lat ||
    result.fields.stop_lon !== expected.lon
  ) {
    return {
      status: "UNAVAILABLE",
      source: LIVE_CONDITIONS_SOURCE,
      reason: "The saved stop changed or could not be verified. Reload the issue before retrying.",
    };
  }
  return liveFor(result, liveDeps);
}

/** Validates and stores the form values on the issue, then returns the refreshed panel. */
export async function savePanel(
  client: JiraClient,
  issueRef: string,
  values: Record<string, unknown>,
  now: Date,
  graphLookup?: GraphLookup,
  liveDeps?: LiveConditionsDeps,
): Promise<SavePanelResult> {
  const saved = await saveEvidence(client, issueRef, values, now);
  if (saved.ok) {
    const graph = await loadGraphContext(graphLookup);
    return { ok: true, panel: panelState(saved.result, now, graph, await liveFor(saved.result, liveDeps)) };
  }
  return {
    ok: false,
    problems: "problems" in saved ? saved.problems.map((problem) => problem.message) : [saved.error],
  };
}

/**
 * Live conditions for an assessed issue, when the caller wired the connector
 * (`liveDeps` present; the resolver passes `{}` for the real Open-Meteo
 * fetch). Without it, or without a usable stop, UNAVAILABLE — the verdict
 * above was computed either way and does not read this.
 */
async function liveFor(
  result: IssueAssessment,
  liveDeps: LiveConditionsDeps | undefined,
): Promise<LiveConditions> {
  if (!liveDeps || result.status !== "ASSESSED") {
    return {
      status: "UNAVAILABLE",
      source: LIVE_CONDITIONS_SOURCE,
      reason:
        "Live conditions were not requested for this assessment. " +
        "The landfall verdict does not depend on live conditions.",
    };
  }
  const lat = Number((result.fields.stop_lat ?? "").replace(",", "."));
  const lon = Number((result.fields.stop_lon ?? "").replace(",", "."));
  return loadLiveConditions({ lat, lon }, liveDeps);
}
