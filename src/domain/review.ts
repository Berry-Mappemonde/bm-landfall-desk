import { validateReading } from "./rovo-reading";

export const REVIEW_PROPERTY_KEY = "bm.blueintelligence.review";
export const REVIEW_PROPERTY_SCHEMA = "bm.blueintelligence.review/v1";

export type ReviewVerdict = "confirmed" | "rejected" | "doubtful";
export type TolokaStatus = "not_prepared" | "batch_prepared" | "awaiting_world_run" | "verdicts_imported";
export type GoldDecision = "pending" | "confirmed" | "rejected";
export type ReaderIndependence = "independent" | "same_model" | "unknown";
export type ReviewRoute =
  | "ROVO_FIRST"
  | "TOLOKA_REVIEW"
  | "READY_FOR_GOLD"
  | "GOLD_DECIDED"
  | "NEEDS_EVIDENCE";

export interface ReviewEvidenceItem {
  title: string;
  url?: string;
  excerpt: string;
  tier?: string;
}

export interface BlueIntelligenceReview {
  schema: typeof REVIEW_PROPERTY_SCHEMA;
  sample?: boolean;
  port: { id: string; name: string; lat: number; lon: number; zoneMrgid?: number; zoneName?: string };
  tier: string;
  biVerdict: ReviewVerdict;
  doubtReasons: string[];
  evidence: ReviewEvidenceItem[];
  readerIndependence: ReaderIndependence;
  rovo?: {
    verdict: ReviewVerdict;
    rationale: string;
    citedEvidence: string[];
    missing: string[];
  };
  toloka: {
    status: TolokaStatus;
    batchId?: string;
    verdicts?: Array<{ verdict: ReviewVerdict; count: number; sample?: boolean }>;
  };
  gold: { decision: GoldDecision; decidedAt?: string; decidedByRole?: string; note?: string };
}

export interface ReviewAssessment {
  status: "ASSESSED";
  route: ReviewRoute;
  /** Null when independence is not proven: one model is never counted as two readers. */
  agreement: boolean | null;
  tolokaStatusLabel: string;
  recommendedAction: string;
  autoGold: false;
  review: BlueIntelligenceReview;
}

export type ReviewParse =
  | { ok: true; review: BlueIntelligenceReview }
  | { ok: false; problems: string[] };

export const TOLOKA_STATUS_LABELS: Record<TolokaStatus, string> = {
  not_prepared: "Not prepared",
  batch_prepared: "Batch prepared (export)",
  awaiting_world_run: "Awaiting world run",
  verdicts_imported: "Verdicts imported",
};

export const SAMPLE_REVIEW: BlueIntelligenceReview = {
  schema: REVIEW_PROPERTY_SCHEMA,
  sample: true,
  port: { id: "sample-marigot", name: "Marigot (sample doubtful port)", lat: 18.07, lon: -63.08, zoneName: "Saint-Martin" },
  tier: "T2",
  biVerdict: "rejected",
  doubtReasons: ["Sample case: the official-source excerpt and the registry position disagree on the entry point."],
  evidence: [
    {
      title: "Sample official-source excerpt",
      excerpt: "Sample data only: clearance is described for the bay, not for the exact registry point.",
      tier: "official",
    },
    {
      title: "Sample registry excerpt",
      excerpt: "Sample data only: the registry lists the port, but its point falls in the neighbouring zone.",
      tier: "registry",
    },
  ],
  readerIndependence: "independent",
  rovo: {
    verdict: "confirmed",
    rationale: "Sample Rovo-first reading: the official excerpt supports entry, while the registry point explains the zone conflict.",
    citedEvidence: ["Sample official-source excerpt", "Sample registry excerpt"],
    missing: ["A dated official page naming the exact clearance point."],
  },
  toloka: { status: "not_prepared" },
  gold: { decision: "pending" },
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(text).filter((v): v is string => Boolean(v)) : [];
}
function verdict(value: unknown): ReviewVerdict | undefined {
  return value === "confirmed" || value === "rejected" || value === "doubtful" ? value : undefined;
}
function numberIn(value: unknown, min: number, max: number): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
}

/** Strict parser for the Blue Intelligence review issue property. Missing evidence is reported, never invented. */
export function parseReview(value: unknown): ReviewParse {
  const root = record(value);
  if (!root) return { ok: false, problems: ["Blue Intelligence review property is not an object."] };
  const problems: string[] = [];
  if (root.schema !== REVIEW_PROPERTY_SCHEMA) problems.push(`Review schema must be ${REVIEW_PROPERTY_SCHEMA}.`);
  const port = record(root.port);
  const lat = numberIn(port?.lat, -90, 90);
  const lon = numberIn(port?.lon, -180, 180);
  const portId = text(port?.id);
  const portName = text(port?.name);
  if (!portId || !portName || lat === undefined || lon === undefined) {
    problems.push("Review port needs id, name, lat and lon.");
  }
  const tier = text(root.tier);
  if (!tier) problems.push("Review tier is required.");
  const biVerdict = verdict(root.biVerdict);
  if (!biVerdict) problems.push("Blue Intelligence verdict must be confirmed, rejected or doubtful.");
  const evidenceRaw = Array.isArray(root.evidence) ? root.evidence : [];
  const evidence: ReviewEvidenceItem[] = [];
  for (const item of evidenceRaw) {
    const e = record(item);
    const title = text(e?.title);
    const excerpt = text(e?.excerpt);
    if (title && excerpt) evidence.push({ title, excerpt, url: text(e?.url), tier: text(e?.tier) });
  }
  if (evidence.length === 0) problems.push("At least one cited evidence excerpt is required.");
  const independence =
    root.readerIndependence === "independent" || root.readerIndependence === "same_model"
      ? root.readerIndependence
      : "unknown";
  const reading = root.rovo == null ? undefined : validateReading(root.rovo, evidence);
  if (reading && !reading.ok) problems.push(reading.reason);
  const rovo = reading?.ok ? reading.reading : undefined;
  const tolokaRaw = record(root.toloka);
  const tolokaStatus: TolokaStatus =
    tolokaRaw?.status === "batch_prepared" ||
    tolokaRaw?.status === "awaiting_world_run" ||
    tolokaRaw?.status === "verdicts_imported"
      ? tolokaRaw.status
      : "not_prepared";
  if (root.toloka !== undefined && tolokaRaw?.status !== tolokaStatus) {
    problems.push("Unknown Toloka status. Check the saved review before preparing a batch.");
  }
  const verdictsRaw = Array.isArray(tolokaRaw?.verdicts) ? tolokaRaw.verdicts : [];
  const verdicts = verdictsRaw.flatMap((item) => {
    const v = record(item);
    const vv = verdict(v?.verdict);
    const count = typeof v?.count === "number" && Number.isInteger(v.count) && v.count >= 0 ? v.count : undefined;
    return vv && count !== undefined ? [{ verdict: vv, count, sample: v?.sample === true }] : [];
  });
  const goldRaw = record(root.gold);
  const goldDecision: GoldDecision =
    goldRaw?.decision === "confirmed" || goldRaw?.decision === "rejected" ? goldRaw.decision : "pending";
  if (root.gold !== undefined && goldRaw?.decision !== goldDecision) {
    problems.push("Unknown Gold decision. Check the saved review before continuing.");
  }
  if (problems.length > 0 || !portId || !portName || lat === undefined || lon === undefined || !tier || !biVerdict) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    review: {
      schema: REVIEW_PROPERTY_SCHEMA,
      sample: root.sample === true,
      port: {
        id: portId,
        name: portName,
        lat,
        lon,
        zoneMrgid: typeof port?.zoneMrgid === "number" ? port.zoneMrgid : undefined,
        zoneName: text(port?.zoneName),
      },
      tier,
      biVerdict,
      doubtReasons: strings(root.doubtReasons),
      evidence,
      readerIndependence: independence,
      rovo,
      toloka: { status: tolokaStatus, batchId: text(tolokaRaw?.batchId), verdicts: verdicts.length ? verdicts : undefined },
      gold: {
        decision: goldDecision,
        decidedAt: text(goldRaw?.decidedAt),
        decidedByRole: text(goldRaw?.decidedByRole),
        note: text(goldRaw?.note),
      },
    },
  };
}

/**
 * Deterministic routing for a doubtful Blue Intelligence port.
 * Rovo reads first; Toloka is only for disagreement, unproven reader
 * independence, or split human verdicts. Nothing here goldifies.
 */
export function assessReview(review: BlueIntelligenceReview): ReviewAssessment {
  const agreement =
    review.rovo && review.readerIndependence === "independent"
      ? review.rovo.verdict === review.biVerdict
      : null;
  let route: ReviewRoute;
  let recommendedAction: string;
  if (review.gold.decision !== "pending") {
    route = "GOLD_DECIDED";
    recommendedAction = `Gold decision recorded by a human: ${review.gold.decision}. Keep the Rovo and Toloka trail as audit evidence.`;
  } else if (!review.rovo) {
    route = "ROVO_FIRST";
    recommendedAction = "Ask Rovo to adjudicate first from the cited evidence, naming what is missing. Rovo never goldifies.";
  } else if (review.rovo.missing.length > 0) {
    route = "NEEDS_EVIDENCE";
    recommendedAction = `Collect the missing evidence first: ${review.rovo.missing.join("; ")}`;
  } else if (agreement !== true) {
    route = "TOLOKA_REVIEW";
    recommendedAction =
      agreement === null
        ? "Reader independence is not proven, so agreement is not counted. Prepare the Toloka export for human experts; no spend without approval after the world run."
        : "Rovo and Blue Intelligence disagree. Prepare the Toloka export for human experts; no spend without approval after the world run.";
  } else {
    route = "READY_FOR_GOLD";
    recommendedAction = "Independent Rovo and Blue Intelligence verdicts agree. A human may now record the Gold decision.";
  }
  const splitToloka =
    review.toloka.verdicts !== undefined &&
    new Set(review.toloka.verdicts.filter((v) => v.count > 0).map((v) => v.verdict)).size > 1;
  if (splitToloka && (route === "READY_FOR_GOLD" || route === "TOLOKA_REVIEW")) {
    route = "TOLOKA_REVIEW";
    recommendedAction = "Toloka verdicts are split. Resolve the disagreement with the evidence owner before recording Gold.";
  }
  if (route === "TOLOKA_REVIEW" && !splitToloka && review.toloka.status !== "not_prepared") {
    recommendedAction = {
      batch_prepared: "Export prepared. Check the batch before any external run.",
      awaiting_world_run: "Await the world run. No new export is needed.",
      verdicts_imported: "Review imported verdicts with the evidence. They cannot grant Gold.",
    }[review.toloka.status];
  }
  return {
    status: "ASSESSED",
    route,
    agreement,
    tolokaStatusLabel: TOLOKA_STATUS_LABELS[review.toloka.status],
    recommendedAction,
    autoGold: false,
    review,
  };
}

/** Export shape for a Toloka batch. Hidden controls are deliberately absent from Jira-visible fields. */
export function tolokaExport(review: BlueIntelligenceReview): Record<string, unknown> | null {
  if (review.toloka.status !== "batch_prepared" || assessReview(review).route !== "TOLOKA_REVIEW") return null;
  return {
    schema: "bm.toloka-export/v1",
    spendApproved: false,
    campaignLaunched: false,
    items: [
      {
        id: review.port.id,
        question: `Is ${review.port.name} an official port of entry?`,
        lat: review.port.lat,
        lon: review.port.lon,
        tier: review.tier,
        evidence: review.evidence,
        doubtReasons: review.doubtReasons,
      },
    ],
    note: "Prepared export only. Hidden controls stay outside Jira. No Toloka campaign is launched by this app.",
  };
}
