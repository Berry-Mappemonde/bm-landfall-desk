import { exampleInputs, type ExampleInput } from "./domain/cases";
import { formatIsoDay } from "./domain/evaluator";
import { EVIDENCE_FIELD_KEYS, EVIDENCE_FIELD_LABELS, EVIDENCE_PROPERTY_KEY, type EvidenceFieldKey } from "./domain/evidence";
import { assessIssue, saveEvidence, type IssueAssessment } from "./issue-assessment";
import { loadGraphContext, type GraphContext, type GraphLookup } from "./graph";
import type { JiraClient } from "./jira";

export interface PanelState {
  assessmentClock: string;
  result: IssueAssessment;
  examples: ExampleInput[];
  formFields: Array<{ key: EvidenceFieldKey; label: string; required: boolean }>;
  evidenceProperty: string;
  /** Optional Teamwork Graph context. Absence or UNAVAILABLE must not change the verdict. */
  graph: GraphContext;
}

const REQUIRED: ReadonlySet<EvidenceFieldKey> = new Set<EvidenceFieldKey>(["stop_lat", "stop_lon"]);

function panelState(result: IssueAssessment, now: Date, graph: GraphContext): PanelState {
  return {
    assessmentClock: formatIsoDay(now),
    result,
    examples: exampleInputs(),
    formFields: EVIDENCE_FIELD_KEYS.map((key) => ({ key, label: EVIDENCE_FIELD_LABELS[key], required: REQUIRED.has(key) })),
    evidenceProperty: EVIDENCE_PROPERTY_KEY,
    graph,
  };
}

/** What the issue panel shows for the issue it is open on. Reads as the current user. */
export async function loadPanel(
  client: JiraClient,
  issueRef: string,
  now: Date,
  graphLookup?: GraphLookup,
): Promise<PanelState> {
  const result = await assessIssue(client, issueRef, now);
  const graph = await loadGraphContext(graphLookup);
  return panelState(result, now, graph);
}

export type SavePanelResult =
  | { ok: true; panel: PanelState }
  | { ok: false; problems: string[] };

/** Validates and stores the form values on the issue, then returns the refreshed panel. */
export async function savePanel(
  client: JiraClient,
  issueRef: string,
  values: Record<string, unknown>,
  now: Date,
  graphLookup?: GraphLookup,
): Promise<SavePanelResult> {
  const saved = await saveEvidence(client, issueRef, values, now);
  if (saved.ok) {
    const graph = await loadGraphContext(graphLookup);
    return { ok: true, panel: panelState(saved.result, now, graph) };
  }
  return {
    ok: false,
    problems: "problems" in saved ? saved.problems.map((problem) => problem.message) : [saved.error],
  };
}
