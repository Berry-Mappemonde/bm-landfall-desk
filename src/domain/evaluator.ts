import catalogue from "../data/landfall_cases.json";
import { normalizedCitationUrl, publisherHost, rankPortCitations } from "./citations";
import { evidenceFromCase } from "./evidence";
import type {
  Assessment,
  AssessmentSource,
  Evaluation,
  EvaluatorInput,
  LandfallCase,
  LandfallEvidence,
  Reason,
  ReasonCode,
  Verdict,
  VerdictSource,
} from "./types";

/** Same radius as bm-harbor-spatial (`earth_radius_km` in the bundle). */
export const EARTH_RADIUS_KM = 6371.0;

export const DEFAULT_THRESHOLDS = {
  review_gap_km: 1,
  block_gap_km: 5,
  review_age_days: 180,
  block_age_days: 365,
} as const;

export const REASON_ORDER: ReasonCode[] = [
  "ZONE_MISMATCH",
  "GAP_OVER_LIMIT",
  "SOURCE_EXPIRED",
  "NOT_VALIDATED",
  "GAP_REVIEW",
  "SOURCE_AGING",
  "NO_OFFICIAL_RECORD",
  "SOURCE_DATE_INVALID",
];

const BLOCKING = new Set<ReasonCode>(["ZONE_MISMATCH", "GAP_OVER_LIMIT", "SOURCE_EXPIRED"]);

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const DAY_MS = 86_400_000;

export function haversineKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const rad = Math.PI / 180;
  const la1 = a.lat * rad;
  const la2 = b.lat * rad;
  const dla = la2 - la1;
  const dlo = (b.lon - a.lon) * rad;
  const h = Math.sin(dla / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dlo / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

/** Half-up to 0.1 km for a non-negative gap. Same expression as the PICO evaluator. */
export function formatGapKm(gap: number): string {
  return (Math.round(gap * 10) / 10).toFixed(1);
}

export function assessmentDate(isoDay: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDay)) {
    throw new Error(`assessment clock is not a calendar day: ${isoDay}`);
  }
  const parsed = Date.parse(`${isoDay}T00:00:00Z`);
  if (!Number.isFinite(parsed)) {
    throw new Error(`assessment clock is not a calendar day: ${isoDay}`);
  }
  return new Date(parsed);
}

export function formatIsoDay(now: Date): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function utcDay(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

/** Whole UTC calendar days from the UTC date of extractedAt to referenceDate (YYYY-MM-DD). */
export function ageDays(extractedAt: string, referenceDate: string): number | null {
  if (!ISO_UTC.test(extractedAt) || !/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) {
    return null;
  }
  const extracted = Date.parse(extractedAt);
  const reference = Date.parse(`${referenceDate}T00:00:00Z`);
  if (!Number.isFinite(extracted) || !Number.isFinite(reference)) {
    return null;
  }
  return utcDay(reference) - utcDay(extracted);
}

/**
 * PICO harbour evaluation.
 * Gap and age are compared unrounded. A supplied `gap_km` replaces the haversine.
 * No official record skips gap, age, and zone checks.
 */
export function evaluateHarbor(input: EvaluatorInput): Evaluation {
  const record = input.primary_record;
  if (!record) {
    return {
      verdict: "NEEDS_REVIEW",
      reasons: ["NO_OFFICIAL_RECORD"],
      gap_km: null,
      gap_km_display: null,
      age_days: null,
      zone_match: null,
    };
  }

  const hit = new Set<ReasonCode>();
  const zoneMatch = input.stop_zone_mrgid !== null && input.stop_zone_mrgid === record.mrgid;
  if (!zoneMatch) {
    hit.add("ZONE_MISMATCH");
  }

  const gap = typeof input.gap_km === "number" ? input.gap_km : haversineKm(input.route_stop, record);
  if (gap > input.thresholds.block_gap_km) {
    hit.add("GAP_OVER_LIMIT");
  } else if (gap >= input.thresholds.review_gap_km) {
    hit.add("GAP_REVIEW");
  }

  const age = ageDays(record.extracted_at, input.reference_date);
  if (age === null || age < 0) {
    hit.add("SOURCE_DATE_INVALID");
  } else if (age > input.thresholds.block_age_days) {
    hit.add("SOURCE_EXPIRED");
  } else if (age >= input.thresholds.review_age_days) {
    hit.add("SOURCE_AGING");
  }

  if (!record.validated) {
    hit.add("NOT_VALIDATED");
  }

  const reasons = REASON_ORDER.filter((code) => hit.has(code));
  const verdict: Verdict = reasons.some((code) => BLOCKING.has(code))
    ? "BLOCKED"
    : reasons.length
      ? "NEEDS_REVIEW"
      : "READY";
  return {
    verdict,
    reasons,
    gap_km: gap,
    gap_km_display: formatGapKm(gap),
    age_days: age,
    zone_match: zoneMatch,
  };
}

/** Evaluates one built-in escale. Hidden records and the uncertainty profile are ignored. */
export function evaluateLandfall(landfall: LandfallCase, now: Date): Assessment {
  return {
    ...assessEvidence(evidenceFromCase(landfall), now, { id: landfall.id, name: landfall.name }),
    sources: caseSources(landfall),
  };
}

/**
 * Evaluates any landfall evidence: the fields of a Jira issue, the panel form, or a built-in example.
 * `now` supplies the assessment clock (UTC calendar day). The rules are the PICO harbour rules.
 */
export function assessEvidence(
  evidence: LandfallEvidence,
  now: Date,
  subject: { id: string; name?: string },
): Assessment {
  const assessmentClock = formatIsoDay(now);
  const evaluation = evaluateHarbor({
    reference_date: assessmentClock,
    thresholds: { ...DEFAULT_THRESHOLDS },
    route_stop: { lat: evidence.stop.lat, lon: evidence.stop.lon },
    stop_zone_mrgid: evidence.stop.zoneMrgid,
    primary_record: evidence.record
      ? {
          lon: evidence.record.lon,
          lat: evidence.record.lat,
          validated: evidence.record.validated,
          mrgid: evidence.record.mrgid,
          extracted_at: evidence.record.extractedAt,
        }
      : null,
  });

  const reasons: Reason[] = evaluation.reasons.map((code) => ({
    code,
    detail: reasonDetail(code, evidence, evaluation, assessmentClock),
  }));

  return {
    caseId: subject.id,
    name: subject.name ?? evidence.stop.name,
    verdict: evaluation.verdict,
    assessmentClock,
    gapKm: evaluation.gap_km,
    gapKmDisplay: evaluation.gap_km_display,
    ageDays: evaluation.age_days,
    zoneMatch: evaluation.zone_match,
    stopZoneMrgid: evidence.stop.zoneMrgid,
    recordMrgid: evidence.record ? evidence.record.mrgid : null,
    reasons,
    recommendedAction: recommendedAction(evaluation.verdict, evaluation.reasons),
    sources: evidenceSources(evidence),
    verdictSource: verdictSourceOf(evidence),
    citations: rankPortCitations(backgroundPages(evidence)),
  };
}

function zoneLabel(mrgid: number | null, name: string | undefined): string {
  const base = `MRGID ${mrgid === null ? "unknown" : mrgid}`;
  return name ? `${base} (${name})` : base;
}

function reasonDetail(
  code: ReasonCode,
  evidence: LandfallEvidence,
  evaluation: Evaluation,
  assessmentClock: string,
): string {
  const record = evidence.record;
  if (!record) {
    return code === "NO_OFFICIAL_RECORD" ? "No primary official record is present." : code;
  }
  switch (code) {
    case "ZONE_MISMATCH":
      return `Stop zone ${zoneLabel(evidence.stop.zoneMrgid, evidence.stop.zoneName)} does not equal record ${zoneLabel(record.mrgid, record.zoneName)}.`;
    case "GAP_OVER_LIMIT":
      return `Unrounded gap is ${evaluation.gap_km} km between ${evidence.stop.name} and ${record.name}, shown as ${evaluation.gap_km_display} km, which is over 5 km.`;
    case "SOURCE_EXPIRED":
      return `${record.id} extracted_at ${record.extractedAt} is ${evaluation.age_days} days before ${assessmentClock}.`;
    case "NOT_VALIDATED":
      return `${record.id} is not validated.`;
    case "GAP_REVIEW":
      return `Unrounded gap is ${evaluation.gap_km} km between ${evidence.stop.name} and ${record.name}, shown as ${evaluation.gap_km_display} km, which is from 1 km through 5 km.`;
    case "SOURCE_AGING":
      return `${record.id} extracted_at ${record.extractedAt} is ${evaluation.age_days} days before ${assessmentClock}.`;
    case "NO_OFFICIAL_RECORD":
      return "No primary official record is present.";
    case "SOURCE_DATE_INVALID":
      return `${record.id} extracted_at ${record.extractedAt} is not a usable instant on or before ${assessmentClock}.`;
    default:
      return code;
  }
}

function recommendedAction(verdict: Verdict, reasons: ReasonCode[]): string {
  if (verdict === "READY") {
    return "Offer this landfall for human validation. The stop and the validated record share an EEZ, the unrounded gap is under 1 km, and the record is fresher than 180 days.";
  }
  const sentences: string[] = [];
  if (reasons.includes("ZONE_MISMATCH")) {
    sentences.push("Do not validate while the stop EEZ and the record EEZ differ.");
  }
  if (reasons.includes("GAP_OVER_LIMIT")) {
    sentences.push("Do not validate while the route stop and the official record are more than 5 km apart.");
  }
  if (reasons.includes("SOURCE_EXPIRED")) {
    sentences.push("Do not validate while the record is older than 365 days. Replace it and re-run the assessment.");
  }
  if (verdict === "NEEDS_REVIEW") {
    sentences.push("Hold for human review before validation.");
  }
  if (reasons.includes("NOT_VALIDATED")) {
    sentences.push("The record is not marked validated.");
  }
  if (reasons.includes("GAP_REVIEW")) {
    sentences.push("The unrounded gap is between 1 and 5 km. Confirm both positions are the same call.");
  }
  if (reasons.includes("SOURCE_AGING")) {
    sentences.push("The record is 180 to 365 days old. Check whether a newer official extract exists.");
  }
  if (reasons.includes("NO_OFFICIAL_RECORD")) {
    sentences.push("No official record is present.");
  }
  if (reasons.includes("SOURCE_DATE_INVALID")) {
    sentences.push("The record date is missing, unparsable, or after the reference date.");
  }
  return sentences.join(" ");
}

/** The record URL, when it is a page we can cite. It is not mixed into the background list. */
function verdictSourceOf(evidence: LandfallEvidence): VerdictSource | null {
  const record = evidence.record;
  const url = normalizedCitationUrl(record?.url ?? "");
  if (!record || !url) {
    return null;
  }
  const title = record.name.trim();
  const host = publisherHost(url).replace(/^www\./, "");
  return { url, title: title ? title : url, host };
}

/** Background pages only. The verdict source is omitted so it is not shown twice. */
function backgroundPages(evidence: LandfallEvidence): Array<{ url: string; title?: string }> {
  const source = verdictSourceOf(evidence)?.url;
  return (evidence.citations ?? []).filter((page) => normalizedCitationUrl(page.url) !== source);
}

/** Sources of evidence read from a Jira issue: the entered values, with the record URL when one was given. */
function evidenceSources(evidence: LandfallEvidence): AssessmentSource[] {
  const sources: AssessmentSource[] = [
    {
      id: "route-stop",
      title: `Route stop ${evidence.stop.name}`,
      detail: `lat ${evidence.stop.lat}, lon ${evidence.stop.lon}; zone ${zoneLabel(evidence.stop.zoneMrgid, evidence.stop.zoneName)}`,
    },
  ];
  const record = evidence.record;
  if (record) {
    sources.push({
      id: record.id,
      title: `${record.name} (official record)`,
      ...(normalizedCitationUrl(record.url ?? "") ? { url: normalizedCitationUrl(record.url ?? "") } : {}),
      detail: `id ${record.id}; lat ${record.lat}, lon ${record.lon}; extracted_at ${record.extractedAt}; validated ${record.validated}; zone ${zoneLabel(record.mrgid, record.zoneName)}`,
    });
  }
  return sources;
}

function catalogueRepo(id: string): string {
  const source = catalogue.sources.find((item) => item.id === id);
  return source?.repo ?? "";
}

function caseSources(landfall: LandfallCase): AssessmentSource[] {
  const record = landfall.primary_record;
  const recordUrl = record.source_urls[0] ?? catalogueRepo("bi-port-records");
  return [
    {
      id: "naviguide-route",
      title: `${landfall.route_stop.name} — ${landfall.route_stop.source}`,
      url: catalogueRepo("naviguide-route"),
      detail: `lat ${landfall.route_stop.lat}, lon ${landfall.route_stop.lon}`,
    },
    {
      id: record.id,
      title: `${record.name} — ${record.source}`,
      url: recordUrl,
      detail: `id ${record.id}; lat ${record.lat}, lon ${record.lon}; extracted_at ${record.extracted_at}; validated ${record.validated}; MRGID ${record.mrgid} ${record.zone.geoname}`,
    },
    {
      id: "marine-regions-eez-v12",
      title: `Stop zone ${landfall.stop_zone.geoname}`,
      url: catalogueRepo("marine-regions-eez-v12"),
      detail: `MRGID ${landfall.stop_zone.mrgid}; match_method ${landfall.stop_zone.match_method}; boundary_distance_deg ${landfall.stop_zone.boundary_distance_deg}`,
    },
  ];
}
