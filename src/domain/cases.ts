import raw from "../data/landfall_cases.json";
import { assessmentDate, evaluateLandfall } from "./evaluator";
import { evidenceFromCase, evidenceToFields, type EvidenceFields } from "./evidence";
import type { Assessment, LandfallCase } from "./types";

export const EMBEDDED_ASSESSMENT_CLOCK = raw.assessmentClock;
export const landfallCases = raw.cases as LandfallCase[];

/**
 * The built-in examples (Ajaccio and Marigot). They are example inputs, not a code path: they
 * prefill the panel form, they seed the demo issues, and they reproduce the PICO numbers at the
 * bundle clock. Every other assessment reads the evidence of a Jira issue.
 */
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

export interface ExampleInput {
  id: string;
  label: string;
  fields: EvidenceFields;
}

/** Example evidence ready to prefill the form or to write on a demo issue. */
export function exampleInputs(): ExampleInput[] {
  return landfallCases.map((landfall) => ({
    id: landfall.id,
    label: landfall.name,
    fields: evidenceToFields(evidenceFromCase(landfall)),
  }));
}
