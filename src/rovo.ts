import { EMBEDDED_ASSESSMENT_CLOCK, evaluateEmbeddedCase, landfallCases } from "./domain/cases";

interface RovoInput {
  caseId?: unknown;
  payload?: { caseId?: unknown };
  context?: { jira?: { issueKey?: unknown; issueId?: unknown } };
}

/**
 * Read-only Rovo action. It evaluates the embedded bundle and does not write to Jira or KVS.
 * The assessment clock is the retrieval day stored in the bundle, not a date supplied by the model.
 */
export async function handler(input: RovoInput = {}): Promise<unknown> {
  const caseId = readCaseId(input);
  if (!caseId) {
    return {
      readOnly: true,
      error: "caseId is required.",
      knownCaseIds: landfallCases.map((item) => item.id),
      assessmentClock: EMBEDDED_ASSESSMENT_CLOCK,
    };
  }

  const assessment = evaluateEmbeddedCase(caseId);
  if (!assessment) {
    return {
      readOnly: true,
      error: `Unknown landfall case: ${caseId}`,
      knownCaseIds: landfallCases.map((item) => item.id),
      assessmentClock: EMBEDDED_ASSESSMENT_CLOCK,
    };
  }

  const issueKey = input.context?.jira?.issueKey;
  return {
    readOnly: true,
    assessmentClock: EMBEDDED_ASSESSMENT_CLOCK,
    issueKey: typeof issueKey === "string" ? issueKey : null,
    assessment,
  };
}

function readCaseId(input: RovoInput): string {
  const raw = input.caseId ?? input.payload?.caseId;
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}
