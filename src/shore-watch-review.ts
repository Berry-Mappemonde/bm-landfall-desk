import { getAppContext } from "@forge/api";
import { createHash } from "node:crypto";
import { env } from "node:process";
import recorded from "./data/meae-colombia-2026-12-22.json";
import { compareMeae, isSha256 } from "./domain/meae";
import { reviewLive, type WatchView } from "./domain/shore-watch-live";
import { fetchShoreWatch } from "./shore-watch-client";

type Result = WatchView | { status: "UNAVAILABLE"; reason: string };
const unavailable = (reason: string): Result => ({ status: "UNAVAILABLE", reason });

/** One observation, no prior level, arrival window, port evidence or simulation. */
export function replayMeae(): Result {
  const { page, selectedLink, quote, security } = recorded;
  if (compareMeae(null, page, page.fetchedAt) !== "BASELINE") return unavailable("Invalid MEAE snapshot.");
  const alert = page.items.find(item => item.link === selectedLink);
  if (!alert) return unavailable("Recorded notice missing.");
  const missing = ["Entry unverified.", "No diversion estimate, ETA window or waypoints.",
    "No qualified zone and time match. One observation cannot establish a change."];
  return {
    mode: "DATED_REPLAY",
    signal: `${alert.country} · ${alert.title} · ${alert.date} · “${quote}” No port level stated in this notice.`,
    sources: [
      `${page.attribution} · ${selectedLink} · fetched ${page.fetchedAtToronto} (Toronto) / ${page.fetchedAt}`,
      `${security.zone} · “${security.heading}” · ${security.date} · ${security.url} · fetched ${security.fetchedAt}. Regional guidance only. Check exceptions.`,
    ],
    baseline: "Scenario only · Pacific v1 · Manta → Buenaventura · No vessel plan or ETA supplied.",
    options: [
      { id: "keep", stopover: "Buenaventura · keep", verdict: "BLOCKED", reasons: missing, pricing: null },
      { id: "divert", stopover: "Balboa · divert", verdict: "BLOCKED", reasons: missing, pricing: null },
    ],
    decision: { state: "PENDING", selectedCandidateId: null }, packet: null, approvalRevision: null,
  };
}

interface ReviewContext {
  accountId?: string;
  cloudId?: string;
  extension?: { issue?: { key?: string } };
}

/** Read-only prototype. Approval generates a one-session packet without writing or sending it. */
export async function reviewShoreWatch(context: ReviewContext, request: "read" | "approve", payload?: unknown): Promise<Result> {
  try {
    const { environmentType, moduleKey } = getAppContext();
    const key = context.extension?.issue?.key;
    if (!["DEVELOPMENT", "STAGING"].includes(environmentType) || moduleKey !== "landfall-desk-panel"
      || !context.accountId?.trim() || !context.cloudId || context.cloudId !== env.SHORE_WATCH_TEST_CLOUD
      || !key || key !== env.SHORE_WATCH_TEST_ISSUE || key.toUpperCase() === "BMLT-2") {
      return unavailable("Live review is restricted to the configured non-production test issue.");
    }
    const captain = context.accountId === env.SHORE_WATCH_CAPTAIN_ACCOUNT;
    let approval;
    if (request === "approve") {
      const choice = payload as Record<string, unknown> | undefined;
      if (!captain || !choice || !isSha256(choice.revision) || typeof choice.candidateId !== "string" ||
        Object.keys(choice).length !== 2) return unavailable("Captain confirmation required.");
      approval = { revision: choice.revision, candidateId: choice.candidateId };
    }
    const reply = await fetchShoreWatch();
    if (reply.status !== "OK") return reply;
    const revision = createHash("sha256").update(JSON.stringify(reply.data)).digest("hex");
    return reviewLive(reply.data, new Date().toISOString(), revision, captain, approval)
      ?? unavailable("Invalid, changed or ineligible diversion. Reload and review the latest evidence.");
  } catch {
    return unavailable("Shore Watch could not verify the review context or response.");
  }
}
