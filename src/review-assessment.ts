import { parseReadingReply } from "./domain/rovo-reading";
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
  | (ReviewAssessment & { property: typeof REVIEW_PROPERTY_KEY; tolokaExport: ReturnType<typeof tolokaExport> });

async function readRaw(client: JiraClient, issueRef: string): Promise<unknown> {
  const ref = assertIssueRef(issueRef);
  const response = await client.request(`/rest/api/3/issue/${ref}/properties/${REVIEW_PROPERTY_KEY}`);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Jira answered ${response.status} reading the Blue Intelligence review.`);
  if (!response.body || typeof response.body !== "object" || !("value" in response.body) || response.body.value === undefined) {
    throw new Error("Jira returned a review property without a value.");
  }
  return response.body.value;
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

/** Only an explicit 404 means the sample slot is free. */
export async function saveSampleReview(client: JiraClient, issueRef: string): Promise<ReviewWrite> {
  if (await readRaw(client, issueRef) !== undefined) return changed();
  await writeReview(client, issueRef, SAMPLE_REVIEW);
  return loadIssueReview(client, issueRef);
}

type ReviewWrite = IssueReview | { status: "REFUSED"; reason: string };

function changed(): ReviewWrite {
  return { status: "REFUSED", reason: "This action is unavailable for the current review. Check the latest route and evidence." };
}

/**
 * Compare the displayed, parsed fields to a fresh Jira read. Only the saved
 * property supplies write data. Keep extension fields from the raw property
 * when changing one section. This is a stale-view guard, not an atomic lock.
 */
async function currentReview(client: JiraClient, issueRef: string, expected: unknown) {
  const raw = await readRaw(client, issueRef);
  const current = parseReview(raw);
  const shown = parseReview(expected);
  if (!current.ok || !shown.ok || current.review.gold.decision !== "pending" ||
      JSON.stringify(shown.review) !== JSON.stringify(current.review)) return undefined;
  return { review: current.review, raw: raw as BlueIntelligenceReview, route: assessReview(current.review).route };
}

/** Import an existing reading only after a reviewer previews it in the panel.
 * Neither the Rovo action nor this resolver invents a reading or sets independence. */
export async function saveRovoReading(
  client: JiraClient, issueRef: string, expected: unknown, reply: unknown,
): Promise<ReviewWrite> {
  const current = await currentReview(client, issueRef, expected);
  if (!current || current.review.sample || current.route !== "ROVO_FIRST") return changed();
  const parsed = parseReadingReply(reply, issueRef, current.review);
  if (!parsed.ok) return { status: "REFUSED", reason: parsed.reason };
  const updated = { ...current.raw, rovo: parsed.reading };
  await writeReview(client, issueRef, updated);
  const saved = await loadIssueReview(client, issueRef);
  if (saved.status !== "ASSESSED" || JSON.stringify(saved.review.rovo) !== JSON.stringify(parsed.reading)) {
    return { status: "REFUSED", reason: "Could not verify the saved reading. Check the latest review." };
  }
  return saved;
}

/** Prepare once. Never rewind a batch that is awaiting results or already imported. */
export async function prepareTolokaBatch(
  client: JiraClient, issueRef: string, expected: unknown,
): Promise<ReviewWrite> {
  const current = await currentReview(client, issueRef, expected);
  if (!current || current.route !== "TOLOKA_REVIEW" || current.review.toloka.status !== "not_prepared") return changed();
  const { raw, review } = current;
  await writeReview(client, issueRef, {
    ...raw,
    toloka: {
      ...raw.toloka,
      status: "batch_prepared",
      batchId: review.toloka.batchId ?? `export-${review.port.id}`,
    },
  });
  return loadIssueReview(client, issueRef);
}

/** Only the panel records decisions. A retry cannot reverse an existing decision. */
export async function recordGoldDecision(
  client: JiraClient,
  issueRef: string,
  decision: Exclude<GoldDecision, "pending">,
  now: Date,
  expected: unknown,
  note: unknown = "",
): Promise<ReviewWrite> {
  if (typeof note !== "string" || note.trim().length > 500) {
    return { status: "REFUSED", reason: "Use a decision note of at most 500 characters." };
  }
  const current = await currentReview(client, issueRef, expected);
  if (!current || current.route !== "READY_FOR_GOLD") return changed();
  await writeReview(client, issueRef, {
    ...current.raw,
    gold: {
      ...current.raw.gold,
      decision,
      decidedAt: now.toISOString(),
      decidedByRole: "human reviewer",
      note: note.trim() || "Recorded in the Landfall Desk panel by a human reviewer.",
    },
  });
  return loadIssueReview(client, issueRef);
}
