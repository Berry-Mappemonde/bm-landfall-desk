import type { Thresholds } from "./types";

/**
 * Verdict thresholds: the gap (km) and record-age (days) limits of the harbour rules.
 * An issue may override any of them (see the threshold fields in `evidence.ts`);
 * a threshold that is not set keeps the default below, which is the PICO bundle value.
 */
export const DEFAULT_THRESHOLDS = {
  review_gap_km: 1,
  block_gap_km: 5,
  review_age_days: 180,
  block_age_days: 365,
} as const satisfies Thresholds;

export const THRESHOLD_KEYS = [
  "review_gap_km",
  "block_gap_km",
  "review_age_days",
  "block_age_days",
] as const satisfies readonly (keyof Thresholds)[];

export type ThresholdKey = (typeof THRESHOLD_KEYS)[number];

/** Human labels, shared by the panel form, the description lines and the error messages. */
export const THRESHOLD_LABELS: Record<ThresholdKey, string> = {
  review_gap_km: "Review gap km",
  block_gap_km: "Block gap km",
  review_age_days: "Review age days",
  block_age_days: "Block age days",
};

export interface ThresholdProblem {
  key: ThresholdKey;
  message: string;
}

const ORDERED_PAIRS: Array<[ThresholdKey, ThresholdKey]> = [
  ["review_gap_km", "block_gap_km"],
  ["review_age_days", "block_age_days"],
];

function isUsable(value: number): boolean {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/**
 * Why a set of thresholds cannot be used, in field order. Empty when usable.
 * Every threshold must be a positive finite number, and each review threshold must
 * be below its block threshold, so the review band is never empty or inverted.
 * `provided` names the thresholds the user actually set: an ordering problem is
 * reported on the provided side of the pair when only one side was set.
 */
export function thresholdProblems(
  thresholds: Thresholds,
  provided: ReadonlySet<ThresholdKey> = new Set(THRESHOLD_KEYS),
): ThresholdProblem[] {
  const problems: ThresholdProblem[] = [];
  for (const key of THRESHOLD_KEYS) {
    if (!isUsable(thresholds[key])) {
      problems.push({
        key,
        message: `${THRESHOLD_LABELS[key]} must be a positive finite number, got ${thresholds[key]}.`,
      });
    }
  }
  for (const [review, block] of ORDERED_PAIRS) {
    if (!isUsable(thresholds[review]) || !isUsable(thresholds[block])) {
      continue;
    }
    if (thresholds[review] >= thresholds[block]) {
      problems.push({
        key: provided.has(review) || !provided.has(block) ? review : block,
        message:
          `${THRESHOLD_LABELS[review]} (${thresholds[review]}) must be less than ` +
          `${THRESHOLD_LABELS[block]} (${thresholds[block]}).`,
      });
    }
  }
  return problems;
}

/**
 * The thresholds an assessment actually uses: the user's overrides over the defaults.
 * Throws on an unusable set, so an invalid threshold never yields a verdict.
 */
export function resolveThresholds(overrides: Partial<Thresholds> = {}): Thresholds {
  const thresholds: Thresholds = { ...DEFAULT_THRESHOLDS, ...overrides };
  const problems = thresholdProblems(thresholds);
  if (problems.length) {
    throw new Error(problems.map((problem) => problem.message).join(" "));
  }
  return thresholds;
}
