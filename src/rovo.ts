import { shoreWatchExample } from "./shore-watch-example";
import { EMBEDDED_ASSESSMENT_CLOCK, evaluateExample, exampleIds } from "./domain/cases";
import { formatIsoDay } from "./domain/evaluator";
import { attachFleetVerdicts, loadGraphContext, asUserGraph, type GraphContext, type TeamworkGraphClient } from "./graph";
import { assessIssue } from "./issue-assessment";
import { asUserClient, type JiraClient } from "./jira";
import {
  loadLiveConditions,
  LIVE_CONDITIONS_SOURCE,
  type LiveConditions,
  type LiveConditionsDeps,
} from "./live-conditions";

interface RovoInput {
  issueKey?: unknown;
  caseId?: unknown;
  payload?: { issueKey?: unknown; caseId?: unknown };
  context?: { cloudId?: unknown; jira?: { issueKey?: unknown; issueId?: unknown } };
}

export interface RovoDeps {
  /** Created lazily, so an example request never touches Jira. */
  client?: () => JiraClient;
  now?: () => Date;
  /** Created lazily, so an example request never touches Teamwork Graph. */
  graph?: () => TeamworkGraphClient;
  /** Present when the caller wired the live-conditions connector (`{}` for the real fetch). */
  live?: LiveConditionsDeps;
}

/**
 * Read-only Rovo action behind the `landfall-desk-agent` agent and the `landfall-desk-mcp` rovo:mcp tool.
 *
 * Normal use: reads the Jira issue named by `issueKey`, or the issue the user is viewing
 * (`context.jira.issueKey`), as the invoking user, and assesses the evidence found on it. It writes nothing.
 * The assessment clock is the server's current UTC day. A date supplied by the model is ignored.
 *
 * `caseId` evaluates one built-in example at the bundle clock, so the PICO numbers can be
 * reproduced without an issue: `ajaccio` or `marigot` (the bundle cases), or an example
 * escale id such as `saint-pierre` or `noumea` (see `exampleIds()`).
 */
export async function handler(input: RovoInput = {}): Promise<unknown> {
  return runAssessment(input, { live: {} });
}

export async function runAssessment(input: RovoInput = {}, deps: RovoDeps = {}): Promise<unknown> {
  const caseId = readText(input.caseId ?? input.payload?.caseId)?.toLowerCase();
  if (caseId === "sample-shore-watch") return shoreWatchExample();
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
        "To try a built-in example instead, pass caseId (ajaccio, marigot, or an example escale id).",
      exampleIds: exampleIds(),
    };
  }

  const now = (deps.now ?? (() => new Date()))();
  const client = (deps.client ?? asUserClient)();
  const result = await assessIssue(client, issueKey, now);
  const assessmentClock = formatIsoDay(now);
  const issueId =
    (result.status !== "ERROR" ? result.issue.id : undefined) ||
    readText(input.context?.jira?.issueId);
  const graph = await maybeGraph(
    deps,
    client,
    now,
    readText(input.context?.cloudId),
    issueId,
    result.status !== "ERROR" ? result.issue.projectId : undefined,
    result.status !== "ERROR" ? result.issue.key : issueKey,
  );
  switch (result.status) {
    case "ASSESSED":
      return {
        readOnly: true,
        status: result.status,
        assessmentClock,
        issueKey: result.issue.key,
        assessment: result.assessment,
        evidenceOrigin: result.origin,
        graph,
        liveConditions: await liveFor(result.fields.stop_lat, result.fields.stop_lon, deps.live),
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
        graph,
      };
    default:
      return { readOnly: true, status: result.status, assessmentClock, issueKey, error: result.error, graph };
  }
}

async function maybeGraph(
  deps: RovoDeps,
  client: JiraClient,
  now: Date,
  cloudId: string | undefined,
  issueId: string | undefined,
  projectId: string | undefined,
  issueKey: string | undefined,
): Promise<GraphContext> {
  if (!cloudId || !issueId) {
    return { status: "UNAVAILABLE", reason: "Teamwork Graph was not called (no cloud id or issue id)." };
  }
  try {
    const graph = await loadGraphContext({
      graph: (deps.graph ?? asUserGraph)(),
      cloudId,
      issueId,
      projectId,
      issueKey,
      jira: client,
    });
    return attachFleetVerdicts(graph, issueKey, async (key) => {
      const assessed = await assessIssue(client, key, now);
      return {
        status: assessed.status,
        verdict: assessed.status === "ASSESSED" ? assessed.assessment.verdict : undefined,
      };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Teamwork Graph request failed.";
    return { status: "UNAVAILABLE", reason: `${message} The landfall verdict does not depend on it.` };
  }
}

function assessExample(caseId: string): unknown {
  const assessment = evaluateExample(caseId);
  if (!assessment) {
    return {
      readOnly: true,
      error: `Unknown landfall case: ${caseId}`,
      exampleIds: exampleIds(),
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
    liveConditions: {
      status: "UNAVAILABLE",
      source: LIVE_CONDITIONS_SOURCE,
      reason:
        "Live conditions are not requested for a built-in example, whose clock is pinned. " +
        "The landfall verdict does not depend on live conditions.",
    } satisfies LiveConditions,
  };
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** Live conditions beside the verdict, never inside it. See live-conditions.ts. */
async function liveFor(
  stopLat: string | undefined,
  stopLon: string | undefined,
  liveDeps: LiveConditionsDeps | undefined,
): Promise<LiveConditions> {
  if (!liveDeps) {
    return {
      status: "UNAVAILABLE",
      source: LIVE_CONDITIONS_SOURCE,
      reason:
        "Live conditions were not requested for this assessment. " +
        "The landfall verdict does not depend on live conditions.",
    };
  }
  const lat = Number((stopLat ?? "").replace(",", "."));
  const lon = Number((stopLon ?? "").replace(",", "."));
  return loadLiveConditions({ lat, lon }, liveDeps);
}
