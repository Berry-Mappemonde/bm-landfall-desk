import { exampleInputs, type ExampleInput } from "./domain/cases";
import { formatIsoDay } from "./domain/evaluator";
import { EVIDENCE_FIELD_KEYS, EVIDENCE_FIELD_LABELS, EVIDENCE_PROPERTY_KEY, type EvidenceFieldKey } from "./domain/evidence";
import { DEFAULT_THRESHOLDS } from "./domain/thresholds";
import type { Thresholds } from "./domain/types";
import { assessIssue, saveEvidence, type IssueAssessment } from "./issue-assessment";
import {
  loadBlueIntelligence,
  BLUE_INTELLIGENCE_SOURCE,
  type BlueIntelligenceContext,
  type BlueIntelligenceDeps,
} from "./blue-intelligence";
import { loadIssueReview, type IssueReview } from "./review-assessment";
import { attachFleetVerdicts, loadGraphContext, type GraphContext, type GraphLookup } from "./graph";
import type { JiraClient } from "./jira";
import {
  loadLiveConditions,
  LIVE_CONDITIONS_SOURCE,
  type LiveConditions,
  type LiveConditionsDeps,
} from "./live-conditions";
import {
  loadMarineConditions,
  marineConditionsUnavailable,
  type MarineConditions,
  type MarineConditionsDeps,
} from "./marine-conditions";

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
  /** Blue Intelligence doubtful-port review on this issue, when present. */
  review: IssueReview;
  /** Nearby ports / EEZ from the Blue Intelligence partner API. Context only. */
  blueIntelligence: BlueIntelligenceContext;
  /** Optional marine waves, EMODnet depth and nearby MPAs. Context only, never a verdict input. */
  marineConditions: MarineConditions;
}

const REQUIRED: ReadonlySet<EvidenceFieldKey> = new Set<EvidenceFieldKey>(["stop_lat", "stop_lon"]);

function panelState(
  result: IssueAssessment,
  now: Date,
  graph: GraphContext,
  liveConditions: LiveConditions,
  review: IssueReview,
  blueIntelligence: BlueIntelligenceContext,
  marineConditions: MarineConditions,
): PanelState {
  return {
    assessmentClock: formatIsoDay(now),
    result,
    examples: exampleInputs(),
    formFields: EVIDENCE_FIELD_KEYS.map((key) => ({ key, label: EVIDENCE_FIELD_LABELS[key], required: REQUIRED.has(key) })),
    defaultThresholds: { ...DEFAULT_THRESHOLDS },
    evidenceProperty: EVIDENCE_PROPERTY_KEY,
    graph,
    liveConditions,
    review,
    blueIntelligence,
    marineConditions,
  };
}

/** What the issue panel shows for the issue it is open on. Reads as the current user. */
export async function loadPanel(
  client: JiraClient,
  issueRef: string,
  now: Date,
  graphLookup?: GraphLookup,
  liveDeps?: LiveConditionsDeps,
  blueDeps?: BlueIntelligenceDeps,
  marineDeps?: MarineConditionsDeps,
): Promise<PanelState> {
  const result = await assessIssue(client, issueRef, now);
  const [graph, review] = await Promise.all([
    loadIssueGraph(client, result, now, graphLookup),
    loadIssueReview(client, issueRef),
  ]);
  const [liveConditions, blueIntelligence, marineConditions] = await Promise.all([
    liveFor(result, liveDeps),
    blueFor(result, review, blueDeps),
    marineFor(result, marineDeps),
  ]);
  return panelState(result, now, graph, liveConditions, review, blueIntelligence, marineConditions);
}

export type SavePanelResult =
  | { ok: true; panel: PanelState }
  | { ok: false; problems: string[] };

function savedStopMatches(
  result: IssueAssessment,
  expected: { issueId?: unknown; lat?: unknown; lon?: unknown },
): result is Extract<IssueAssessment, { status: "ASSESSED" }> {
  return (
    result.status === "ASSESSED" &&
    result.issue.id === expected.issueId &&
    result.fields.stop_lat === expected.lat &&
    result.fields.stop_lon === expected.lon
  );
}

/** Re-read the issue as the viewer. Never send browser-supplied coordinates
 * to the provider or attach a different stop's weather to the open panel. */
export async function refreshConditions(
  client: JiraClient,
  issueRef: string,
  expected: { issueId?: unknown; lat?: unknown; lon?: unknown },
  liveDeps: LiveConditionsDeps,
): Promise<LiveConditions> {
  const result = await assessIssue(client, issueRef, new Date());
  if (!savedStopMatches(result, expected)) {
    return {
      status: "UNAVAILABLE",
      source: LIVE_CONDITIONS_SOURCE,
      reason: "The saved stop changed or could not be verified. Reload the issue before retrying.",
    };
  }
  return liveFor(result, liveDeps);
}

/** Same saved-stop check as live conditions, then marine waves, depth and AMP. */
export async function refreshMarineConditions(
  client: JiraClient,
  issueRef: string,
  expected: { issueId?: unknown; lat?: unknown; lon?: unknown },
  marineDeps?: MarineConditionsDeps,
): Promise<MarineConditions> {
  const result = await assessIssue(client, issueRef, new Date());
  if (!savedStopMatches(result, expected)) {
    return marineConditionsUnavailable(
      "The saved stop changed or could not be verified. Reload the issue before retrying.",
    );
  }
  return marineFor(result, marineDeps);
}

/** Validates and stores the form values on the issue, then returns the refreshed panel. */
export async function savePanel(
  client: JiraClient,
  issueRef: string,
  values: Record<string, unknown>,
  now: Date,
  graphLookup?: GraphLookup,
  liveDeps?: LiveConditionsDeps,
  blueDeps?: BlueIntelligenceDeps,
  marineDeps?: MarineConditionsDeps,
): Promise<SavePanelResult> {
  const saved = await saveEvidence(client, issueRef, values, now);
  if (saved.ok) {
    const [graph, review] = await Promise.all([
      loadIssueGraph(client, saved.result, now, graphLookup),
      loadIssueReview(client, issueRef),
    ]);
    const [liveConditions, blueIntelligence, marineConditions] = await Promise.all([
      liveFor(saved.result, liveDeps),
      blueFor(saved.result, review, blueDeps),
      marineFor(saved.result, marineDeps),
    ]);
    return {
      ok: true,
      panel: panelState(saved.result, now, graph, liveConditions, review, blueIntelligence, marineConditions),
    };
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

/**
 * Marine conditions for an assessed issue, when the caller wired the connector
 * (`marineDeps` present; the resolver passes `{}` for the real fetches).
 * Without it, or without an assessed stop, UNAVAILABLE — the verdict above
 * was computed either way and does not read this.
 */
async function marineFor(
  result: IssueAssessment,
  marineDeps: MarineConditionsDeps | undefined,
): Promise<MarineConditions> {
  if (!marineDeps || result.status !== "ASSESSED") {
    return marineConditionsUnavailable(
      "Marine conditions were not requested for this assessment.",
    );
  }
  const lat = Number((result.fields.stop_lat ?? "").replace(",", "."));
  const lon = Number((result.fields.stop_lon ?? "").replace(",", "."));
  return loadMarineConditions({ lat, lon }, marineDeps);
}

async function loadIssueGraph(
  client: JiraClient,
  result: IssueAssessment,
  now: Date,
  graphLookup?: GraphLookup,
): Promise<GraphContext> {
  const lookup =
    graphLookup && result.status !== "ERROR"
      ? {
          ...graphLookup,
          projectId: result.issue.projectId ?? graphLookup.projectId,
          issueKey: result.issue.key,
          jira: graphLookup.jira ?? client,
        }
      : graphLookup;
  const graph = await loadGraphContext(lookup);
  const currentKey = result.status !== "ERROR" ? result.issue.key : undefined;
  return attachFleetVerdicts(graph, currentKey, async (issueKey) => {
    const assessed = await assessIssue(client, issueKey, now);
    return {
      status: assessed.status,
      verdict: assessed.status === "ASSESSED" ? assessed.assessment.verdict : undefined,
    };
  });
}

async function blueFor(
  result: IssueAssessment,
  review: IssueReview,
  blueDeps: BlueIntelligenceDeps | undefined,
): Promise<BlueIntelligenceContext> {
  if (!blueDeps) {
    return {
      status: "UNAVAILABLE",
      source: BLUE_INTELLIGENCE_SOURCE,
      reason: "Blue Intelligence context was not requested. The verdict does not depend on this connector.",
    };
  }
  if (review.status === "ASSESSED") {
    return loadBlueIntelligence({ lat: review.review.port.lat, lon: review.review.port.lon }, blueDeps);
  }
  if (result.status === "ASSESSED") {
    const lat = Number((result.fields.stop_lat ?? "").replace(",", "."));
    const lon = Number((result.fields.stop_lon ?? "").replace(",", "."));
    return loadBlueIntelligence({ lat, lon }, blueDeps);
  }
  return {
    status: "UNAVAILABLE",
    source: BLUE_INTELLIGENCE_SOURCE,
    reason: "No assessed stop or Blue Intelligence review position is available yet. The verdict does not depend on this connector.",
  };
}
