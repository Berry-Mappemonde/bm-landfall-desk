import { EMBEDDED_ASSESSMENT_CLOCK, evaluateEmbeddedCase, landfallCases } from "./domain/cases";
import { formatIsoDay } from "./domain/evaluator";
import { assessIssue } from "./issue-assessment";
import { asUserClient, type JiraClient } from "./jira";

interface RovoInput {
  issueKey?: unknown;
  caseId?: unknown;
  payload?: { issueKey?: unknown; caseId?: unknown };
  context?: { jira?: { issueKey?: unknown; issueId?: unknown } };
}

export interface RovoDeps {
  /** Created lazily, so an example request never touches Jira. */
  client?: () => JiraClient;
  now?: () => Date;
}

/**
 * Read-only Rovo action behind the `landfall-desk-agent` agent and the `landfall-desk-mcp` rovo:mcp tool.
 *
 * Normal use: reads the Jira issue named by `issueKey`, or the issue the user is viewing
 * (`context.jira.issueKey`), as the invoking user, and assesses the evidence found on it. It writes nothing.
 * The assessment clock is the server's current UTC day. A date supplied by the model is ignored.
 *
 * `caseId` (ajaccio or marigot) evaluates one of the two built-in examples at the bundle clock, so
 * the PICO numbers can be reproduced without an issue.
 */
export async function handler(input: RovoInput = {}): Promise<unknown> {
  return runAssessment(input);
}

export async function runAssessment(input: RovoInput = {}, deps: RovoDeps = {}): Promise<unknown> {
  const caseId = readText(input.caseId ?? input.payload?.caseId)?.toLowerCase();
  if (caseId) {
    return assessExample(caseId);
  }

  const issueKey =
    readText(input.issueKey ?? input.payload?.issueKey) ?? readText(input.context?.jira?.issueKey);
  if (!issueKey) {
    return {
      readOnly: true,
      error:
        "issueKey is required: name a Jira issue such as LAND-12, or open this tool from an issue. " +
        "To try a built-in example instead, pass caseId (ajaccio or marigot).",
      exampleIds: landfallCases.map((item) => item.id),
    };
  }

  const now = (deps.now ?? (() => new Date()))();
  const result = await assessIssue((deps.client ?? asUserClient)(), issueKey, now);
  const assessmentClock = formatIsoDay(now);
  switch (result.status) {
    case "ASSESSED":
      return {
        readOnly: true,
        status: result.status,
        assessmentClock,
        issueKey: result.issue.key,
        assessment: result.assessment,
        evidenceOrigin: result.origin,
      };
    case "INCOMPLETE":
      return {
        readOnly: true,
        status: result.status,
        assessmentClock,
        issueKey: result.issue.key,
        problems: result.problems.map((problem) => problem.message),
        howToFix:
          "Add the landfall evidence to the issue: use the Landfall Desk panel form, or put lines such as " +
          "'Stop latitude: 41.9192' in the description. No verdict is given for incomplete evidence.",
      };
    default:
      return { readOnly: true, status: result.status, assessmentClock, issueKey, error: result.error };
  }
}

function assessExample(caseId: string): unknown {
  const assessment = evaluateEmbeddedCase(caseId);
  if (!assessment) {
    return {
      readOnly: true,
      error: `Unknown landfall case: ${caseId}`,
      exampleIds: landfallCases.map((item) => item.id),
      assessmentClock: EMBEDDED_ASSESSMENT_CLOCK,
    };
  }
  return {
    readOnly: true,
    status: "ASSESSED",
    example: true,
    assessmentClock: EMBEDDED_ASSESSMENT_CLOCK,
    issueKey: null,
    assessment,
  };
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
