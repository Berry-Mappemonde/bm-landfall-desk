import escalesRaw from "../data/example_escales.json";
import raw from "../data/landfall_cases.json";
import { assessEvidence, assessmentDate, evaluateLandfall } from "./evaluator";
import { evidenceFromCase, evidenceToFields, type EvidenceFields } from "./evidence";
import type { Assessment, LandfallCase, LandfallEvidence, SensorEvidence } from "./types";

export const EMBEDDED_ASSESSMENT_CLOCK = raw.assessmentClock;
export const landfallCases = raw.cases as LandfallCase[];

/**
 * One example escale beyond the PICO bundle: a planned Berry-Mappemonde stop
 * with an illustrative port-area position and, for two of them, an example
 * sensor. No EEZ MRGID and no official record are supplied, on purpose:
 * inventing either would fake the evidence the verdict judges. Assessed
 * as-is, an escale is NEEDS_REVIEW (NO_OFFICIAL_RECORD).
 */
export interface ExampleEscale {
  id: string;
  name: string;
  territory: string;
  stop: { name: string; lat: number; lon: number };
  sensor?: SensorEvidence;
}

export const exampleEscales = escalesRaw.escales as ExampleEscale[];

/**
 * The built-in examples. Ajaccio and Marigot are the PICO bundle cases: they
 * prefill the panel form, they seed the demo issues, and they reproduce the
 * PICO numbers at the bundle clock. The example escales prefill the form and
 * answer `caseId` the same way, without seeding issues. Every other
 * assessment reads the evidence of a Jira issue.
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

/** One example escale as evidence: the stop, and its example sensor when it has one. */
export function evidenceFromEscale(escale: ExampleEscale): LandfallEvidence {
  return {
    stop: { name: escale.stop.name, lat: escale.stop.lat, lon: escale.stop.lon, zoneMrgid: null },
    record: null,
    ...(escale.sensor ? { sensor: escale.sensor } : {}),
  };
}

export function evaluateExampleEscale(
  escaleId: string,
  now = assessmentDate(EMBEDDED_ASSESSMENT_CLOCK),
): Assessment | undefined {
  const escale = exampleEscales.find((item) => item.id === escaleId);
  if (!escale) {
    return undefined;
  }
  const assessment = assessEvidence(evidenceFromEscale(escale), now, {
    id: escale.id,
    name: escale.name,
  });
  return {
    ...assessment,
    sources: [
      ...assessment.sources,
      {
        id: "example-escale",
        title: `${escale.name} — example escale (${escale.territory})`,
        detail:
          "Illustrative port-area position rounded to 3 decimals, clearly an example: " +
          "no EEZ MRGID and no official record are supplied, so the verdict is " +
          "NEEDS_REVIEW until real record evidence is entered on an issue.",
      },
    ],
  };
}

/** Any built-in example by id: a PICO bundle case first, then an example escale. */
export function evaluateExample(
  caseId: string,
  now = assessmentDate(EMBEDDED_ASSESSMENT_CLOCK),
): Assessment | undefined {
  return evaluateEmbeddedCase(caseId, now) ?? evaluateExampleEscale(caseId, now);
}

/** Every example id `caseId` accepts, bundle cases first. */
export function exampleIds(): string[] {
  return [...landfallCases.map((item) => item.id), ...exampleEscales.map((item) => item.id)];
}

export interface ExampleInput {
  id: string;
  label: string;
  /** `bundle` for the two PICO cases, `escale` for the example escales. */
  kind: "bundle" | "escale";
  fields: EvidenceFields;
}

/** Example evidence ready to prefill the form or to write on a demo issue. */
export function exampleInputs(): ExampleInput[] {
  return [
    ...landfallCases.map((landfall) => ({
      id: landfall.id,
      label: landfall.name,
      kind: "bundle" as const,
      fields: evidenceToFields(evidenceFromCase(landfall)),
    })),
    ...exampleEscales.map((escale) => ({
      id: escale.id,
      label: escale.name,
      kind: "escale" as const,
      fields: evidenceToFields(evidenceFromEscale(escale)),
    })),
  ];
}
