import { getAppContext } from "@forge/api";
import { createHash } from "node:crypto";
import { env } from "node:process";
import plan from "./data/leg-cayenne-papeete-2027.json";
import recorded from "./data/meae-colombia-2026-12-22.json";
import { compareMeae, isSha256 } from "./domain/meae";
import { reviewLive, type WatchView } from "./domain/shore-watch-live";
import { fetchShoreWatch } from "./shore-watch-client";

type Result = WatchView | { status: "UNAVAILABLE"; reason: string };
const unavailable = (reason: string): Result => ({ status: "UNAVAILABLE", reason });

const COLOMBIA_MRGID = 8426;
const PANAMA_MRGID = 8423;

/** One observation beside one recorded leg. It never decides whether the notice applies to the voyage. */
export function replayMeae(): Result {
  const { page, selectedLink, quote } = recorded;
  if (compareMeae(null, page, page.fetchedAt) !== "BASELINE") return unavailable("Invalid MEAE snapshot.");
  const alert = page.items.find(item => item.link === selectedLink);
  if (!alert) return unavailable("Recorded notice missing.");
  const { leg, zones, source } = plan;
  const crosses = (mrgid: number) => zones.some(zone => zone.mrgid === mrgid);
  if (!crosses(COLOMBIA_MRGID)) return unavailable("The recorded leg does not cross Colombia's zone.");
  if (!crosses(PANAMA_MRGID)) return unavailable("The recorded leg does not cross Panama's zone.");
  const undecided = ["The lookout has not decided whether the notice applies.", "One observation cannot establish a change in the advice."];
  return {
    mode: "DATED_REPLAY",
    signal: `${alert.country} · ${alert.title} · ${alert.date} · “${quote}” No port level stated in this notice.`,
    notes: [
      "This notice is about security in Colombia. On this leg the boat crosses Colombia's maritime zone but does not stop there. "
        + "Crossing the zone does not prove that the notice applies. The lookout must decide.",
      "The notice is dated December 2026 and the leg runs from August to October 2027. Check it again before departure.",
    ],
    sources: [
      `${page.attribution} · ${selectedLink} · fetched ${page.fetchedAtToronto} (Toronto) / ${page.fetchedAt}`,
      `Plan and route · ${source.repository} · commit ${source.commit} · recorded ${plan.recordedAt}`,
      `Zones · ${source.zoneAttribution} · simplified geometry`,
    ],
    baseline: `Official 2027 plan · ${leg.from} → ${leg.to} · planned ${leg.departIso.slice(0, 10)} to `
      + `${leg.arriveIso.slice(0, 10)} (UTC) · ${leg.distanceNm.toLocaleString("en-US")} NM. ${source.dateNote} `
      + `Crosses ${zones.length} maritime zones, including Colombia and Panama.`,
    options: [
      { id: "keep", stopover: "Keep the plan: Papeete", verdict: "BLOCKED", pricing: null,
        reasons: ["Entry at Papeete unverified.", ...undecided] },
      { id: "divert", stopover: "Stop at Balboa", verdict: "BLOCKED", pricing: null,
        reasons: ["Entry at Balboa unverified.", "No distance, ETA or route to Balboa has been estimated.", ...undecided] },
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
