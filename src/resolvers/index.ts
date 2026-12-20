import Resolver from "@forge/resolver";
import { createRecommendedSubtask } from "../actions";
import { asUserGraph } from "../graph";
import { asUserClient } from "../jira";
import { loadPanel, refreshConditions, savePanel } from "../panel";
import { prepareTolokaBatch, recordGoldDecision, saveSampleReview } from "../review-assessment";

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

resolver.define("loadPanel", async (request) => {
  const issue = currentIssue(request.context);
  return loadPanel(asUserClient(), issue.ref, new Date(), graphLookup(issue), {}, {});
});

resolver.define("refreshConditions", async (request) => {
  const issue = currentIssue(request.context);
  return refreshConditions(asUserClient(), issue.ref, request.payload ?? {}, {});
});

resolver.define("saveEvidence", async (request) => {
  const issue = currentIssue(request.context);
  const raw = (request.payload as { values?: unknown } | undefined)?.values;
  const values = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  try {
    return await savePanel(asUserClient(), issue.ref, values, new Date(), graphLookup(issue), {}, {});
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

async function refreshedPanel(issue: { id: string; ref: string; cloudId?: string }) {
  return loadPanel(asUserClient(), issue.ref, new Date(), graphLookup(issue), {}, {});
}

resolver.define("saveSampleReview", async (request) => {
  const issue = currentIssue(request.context);
  await saveSampleReview(asUserClient(), issue.ref);
  return refreshedPanel(issue);
});

resolver.define("prepareTolokaBatch", async (request) => {
  const issue = currentIssue(request.context);
  await prepareTolokaBatch(asUserClient(), issue.ref);
  return refreshedPanel(issue);
});

resolver.define("recordGoldDecision", async (request) => {
  const issue = currentIssue(request.context);
  const decision = (request.payload as { decision?: unknown } | undefined)?.decision;
  if (decision !== "confirmed" && decision !== "rejected") {
    throw new Error("Gold decision must be confirmed or rejected.");
  }
  await recordGoldDecision(asUserClient(), issue.ref, decision);
  return refreshedPanel(issue);
});

export const handler = resolver.getDefinitions();
