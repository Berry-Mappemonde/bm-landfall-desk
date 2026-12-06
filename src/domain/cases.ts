import raw from "../data/landfall_cases.json";
import { assessmentDate, evaluateLandfall } from "./evaluator";
import type { Assessment, LandfallCase } from "./types";

export const EMBEDDED_ASSESSMENT_CLOCK = raw.assessmentClock;
export const landfallCases = raw.cases as LandfallCase[];

export function evaluateEmbeddedCases(
  now = assessmentDate(EMBEDDED_ASSESSMENT_CLOCK),
): Assessment[] {
  return landfallCases.map((landfall) => evaluateLandfall(landfall, now));
}

export function evaluateEmbeddedCase(
  caseId: string,
  now = assessmentDate(EMBEDDED_ASSESSMENT_CLOCK),
): Assessment | undefined {
  const landfall = landfallCases.find((item) => item.id === caseId);
  return landfall ? evaluateLandfall(landfall, now) : undefined;
}
