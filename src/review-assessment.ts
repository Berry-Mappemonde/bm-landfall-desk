import {
  assessReview,
  parseReview,
  REVIEW_PROPERTY_KEY,
  SAMPLE_REVIEW,
  tolokaExport,
  type BlueIntelligenceReview,
  type GoldDecision,
  type ReviewAssessment,
} from "./domain/review";
import { assertIssueRef, jira, type JiraClient } from "./jira";

export type IssueReview =
  | { status: "NOT_PRESENT"; property: typeof REVIEW_PROPERTY_KEY }
  | { status: "INCOMPLETE"; property: typeof REVIEW_PROPERTY_KEY; problems: string[] }
  | { status: "ERROR"; property: typeof REVIEW_PROPERTY_KEY; error: string }
  | (ReviewAssessment & { property: typeof REVIEW_PROPERTY_KEY; tolokaExport: Record<string, unknown> });

async function readRaw(client: JiraClient, issueRef: string): Promise<unknown> {
  const ref = assertIssueRef(issueRef);
  const response = await client.request(`/rest/api/3/issue/${ref}/properties/${REVIEW_PROPERTY_KEY}`);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Jira answered ${response.status} reading the Blue Intelligence review.`);
  return response.body && typeof response.body === "object"
    ? (response.body as { value?: unknown }).value
    : undefined;
}

async function writeReview(client: JiraClient, issueRef: string, review: BlueIntelligenceReview): Promise<void> {
  const ref = assertIssueRef(issueRef);
  await jira(client, `/rest/api/3/issue/${ref}/properties/${REVIEW_PROPERTY_KEY}`, {
    method: "PUT",
    body: review,
  });
}

export async function loadIssueReview(client: JiraClient, issueRef: string): Promise<IssueReview> {
  try {
    const raw = await readRaw(client, issueRef);
    if (raw === undefined) return { status: "NOT_PRESENT", property: REVIEW_PROPERTY_KEY };
    const parsed = parseReview(raw);
    if (!parsed.ok) return { status: "INCOMPLETE", property: REVIEW_PROPERTY_KEY, problems: parsed.problems };
    return {
      ...assessReview(parsed.review),
      property: REVIEW_PROPERTY_KEY,
      tolokaExport: tolokaExport(parsed.review),
    };
  } catch (error) {
    return {
      status: "ERROR",
      property: REVIEW_PROPERTY_KEY,
      error: error instanceof Error ? error.message : "The Blue Intelligence review could not be read.",
    };
  }
}

/** Writes the clearly labelled sample review so judges can see the loop without private data. */
export async function saveSampleReview(client: JiraClient, issueRef: string): Promise<IssueReview> {
  await writeReview(client, issueRef, SAMPLE_REVIEW);
  return loadIssueReview(client, issueRef);
}

/** Prepares the export state only. No Toloka API call, no campaign, no spend. */
export async function prepareTolokaBatch(client: JiraClient, issueRef: string): Promise<IssueReview> {
  const current = await loadIssueReview(client, issueRef);
  if (current.status !== "ASSESSED") return current;
  const review: BlueIntelligenceReview = {
    ...current.review,
    toloka: {
      ...current.review.toloka,
      status: "batch_prepared",
      batchId: current.review.toloka.batchId ?? `export-${current.review.port.id}`,
    },
  };
  await writeReview(client, issueRef, review);
  return loadIssueReview(client, issueRef);
}

/** Records a human Gold decision. Rovo and Toloka can inform it; neither can make it. */
export async function recordGoldDecision(
  client: JiraClient,
  issueRef: string,
  decision: Exclude<GoldDecision, "pending">,
  now: Date = new Date(),
): Promise<IssueReview> {
  const current = await loadIssueReview(client, issueRef);
  if (current.status !== "ASSESSED") return current;
  const review: BlueIntelligenceReview = {
    ...current.review,
    gold: {
      decision,
      decidedAt: now.toISOString(),
      decidedByRole: "human reviewer",
      note: "Recorded in the Landfall Desk panel. Rovo and Toloka did not goldify.",
    },
  };
  await writeReview(client, issueRef, review);
  return loadIssueReview(client, issueRef);
}
