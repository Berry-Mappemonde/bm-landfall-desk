import {
  loadBlueIntelligence,
  type BlueIntelligenceDeps,
} from "./blue-intelligence";
import { assessReview, SAMPLE_REVIEW, tolokaExport } from "./domain/review";
import { asUserClient, type JiraClient } from "./jira";
import { loadIssueReview } from "./review-assessment";

interface ReviewInput {
  issueKey?: unknown;
  caseId?: unknown;
  payload?: { issueKey?: unknown; caseId?: unknown };
  context?: { jira?: { issueKey?: unknown } };
}

export interface ReviewRovoDeps {
  client?: () => JiraClient;
  blue?: BlueIntelligenceDeps;
}

function readText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/**
 * Read-only assess-port action for the Rovo agent and MCP tool.
 * It reports the Blue Intelligence doubtful-port review, the Rovo-first
 * routing, Toloka status and Gold state. It writes nothing and never
 * goldifies. caseId=sample-doubtful-port uses clearly labelled sample data.
 */
export async function handler(input: ReviewInput = {}): Promise<unknown> {
  return runReviewAssessment(input, { blue: {} });
}

export async function runReviewAssessment(
  input: ReviewInput = {},
  deps: ReviewRovoDeps = {},
): Promise<unknown> {
  const caseId = readText(input.caseId ?? input.payload?.caseId)?.toLowerCase();
  if (caseId) {
    if (caseId !== "sample-doubtful-port") {
      return { readOnly: true, error: `Unknown review case: ${caseId}`, exampleIds: ["sample-doubtful-port"] };
    }
    return {
      readOnly: true,
      status: "ASSESSED",
      example: true,
      sample: true,
      assessment: assessReview(SAMPLE_REVIEW),
      tolokaExport: tolokaExport(SAMPLE_REVIEW),
      blueIntelligence: await loadBlueIntelligence(
        { lat: SAMPLE_REVIEW.port.lat, lon: SAMPLE_REVIEW.port.lon },
        deps.blue,
      ),
    };
  }
  const issueKey =
    readText(input.issueKey ?? input.payload?.issueKey) ?? readText(input.context?.jira?.issueKey);
  if (!issueKey) {
    return {
      readOnly: true,
      error: "issueKey is required, or pass caseId sample-doubtful-port for the labelled sample.",
      exampleIds: ["sample-doubtful-port"],
    };
  }
  const review = await loadIssueReview((deps.client ?? asUserClient)(), issueKey);
  const blueIntelligence =
    review.status === "ASSESSED"
      ? await loadBlueIntelligence(
          { lat: review.review.port.lat, lon: review.review.port.lon },
          deps.blue,
        )
      : undefined;
  return { readOnly: true, issueKey, review, blueIntelligence };
}
