import Resolver from "@forge/resolver";
import { shoreWatchExample } from "../shore-watch-example";
import { replayMeae, reviewShoreWatch } from "../shore-watch-review";
import { createRecommendedSubtask } from "../actions";
import { asUserGraph } from "../graph";
import { asUserClient } from "../jira";
import { loadPanel, refreshConditions, refreshMarineConditions, savePanel } from "../panel";
import { prepareTolokaBatch, recordGoldDecision, saveRovoReading, saveSampleReview } from "../review-assessment";

const resolver = new Resolver();

/**
 * The issue is read from the Forge request context (`extension.issue`), never from the browser payload,
 * and every Jira call runs as the user who opened the panel.
 */
function currentIssue(context: {
  cloudId?: unknown;
  extension?: { issue?: { id?: unknown; key?: unknown } };
}): {
  id: string;
  ref: string;
  cloudId?: string;
} {
  const issue = context.extension?.issue;
  const id = issue?.id === undefined ? "" : String(issue.id);
  const key = typeof issue?.key === "string" ? issue.key : "";
  const ref = key || id;
  if (!ref) {
    throw new Error("Open this panel on a Jira issue.");
  }
  const cloudId = typeof context.cloudId === "string" ? context.cloudId : undefined;
  return { id, ref, cloudId };
}

function graphLookup(issue: { id: string; cloudId?: string }) {
  return issue.id && issue.cloudId
    ? { graph: asUserGraph(), cloudId: issue.cloudId, issueId: issue.id }
    : undefined;
}

// A fixed replay only. It accepts no evidence, identity or clock from the browser.
resolver.define("shoreWatchExample", () => {
  try {
    return shoreWatchExample();
  } catch {
    return { error: "Shore Watch example unavailable." };
  }
});

resolver.define("shoreWatchReplay", () => replayMeae());
resolver.define("shoreWatchLive", ({ context }) => reviewShoreWatch(context, "read"));
resolver.define("shoreWatchApprove", ({ context, payload }) => reviewShoreWatch(context, "approve", payload));

resolver.define("loadPanel", async (request) => {
  const issue = currentIssue(request.context);
  return loadPanel(asUserClient(), issue.ref, new Date(), graphLookup(issue), {}, {}, {});
});

resolver.define("refreshConditions", async (request) => {
  const issue = currentIssue(request.context);
  const expected = request.payload ?? {};
  const [liveConditions, marineConditions] = await Promise.all([
    refreshConditions(asUserClient(), issue.ref, expected, {}),
    refreshMarineConditions(asUserClient(), issue.ref, expected, {}),
  ]);
  return { liveConditions, marineConditions };
});

resolver.define("saveEvidence", async (request) => {
  const issue = currentIssue(request.context);
  const raw = (request.payload as { values?: unknown } | undefined)?.values;
  const values = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  try {
    return await savePanel(asUserClient(), issue.ref, values, new Date(), graphLookup(issue), {}, {}, {});
  } catch (error) {
    const message = error instanceof Error ? error.message : "The evidence could not be saved.";
    return { ok: false as const, problems: [message] };
  }
});

resolver.define("createSubtask", async (request) => {
  try {
    const issue = currentIssue(request.context);
    const result = await createRecommendedSubtask({ parentIssueId: issue.id });
    return { ok: true as const, ...result };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Subtask creation failed.";
    return { ok: false as const, error: message };
  }
});

async function reviewResponse(
  issue: ReturnType<typeof currentIssue>,
  result: Awaited<ReturnType<typeof saveSampleReview>>,
) {
  const panel = await loadPanel(asUserClient(), issue.ref, new Date(), graphLookup(issue), {}, {}, {});
  const notice = result.status === "REFUSED" ? result.reason
    : result.status !== "ASSESSED" || panel.review.status !== "ASSESSED" ||
      JSON.stringify(result.review) !== JSON.stringify(panel.review.review)
      ? "Could not verify the change. Check the latest review before retrying."
      : undefined;
  return { panel, notice };
}

resolver.define("saveSampleReview", async (request) => {
  const issue = currentIssue(request.context);
  const result = await saveSampleReview(asUserClient(), issue.ref);
  return reviewResponse(issue, result);
});

resolver.define("saveRovoReading", async (request) => {
  const issue = currentIssue(request.context);
  const { expected, reply } = request.payload ?? {};
  const result = await saveRovoReading(asUserClient(), issue.ref, expected, reply);
  return reviewResponse(issue, result);
});

resolver.define("prepareTolokaBatch", async (request) => {
  const issue = currentIssue(request.context);
  const result = await prepareTolokaBatch(asUserClient(), issue.ref, request.payload?.expected);
  return reviewResponse(issue, result);
});

resolver.define("recordGoldDecision", async (request) => {
  const issue = currentIssue(request.context);
  const { decision, expected, note } = request.payload ?? {};
  if (decision !== "confirmed" && decision !== "rejected") {
    throw new Error("Gold decision must be confirmed or rejected.");
  }
  const result = await recordGoldDecision(asUserClient(), issue.ref, decision, new Date(), expected, note);
  return reviewResponse(issue, result);
});

export const handler = resolver.getDefinitions();
