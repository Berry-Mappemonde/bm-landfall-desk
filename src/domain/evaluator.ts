import type {
  Assessment,
  AssessmentSource,
  GeoPosition,
  LandfallCase,
  Reason,
  Verdict,
} from "./types";

/** Mean Earth radius (IUGG), kilometres. */
const EARTH_RADIUS_KM = 6371.0088;

export const RULES = {
  blockedGapKmExclusive: 5,
  reviewGapKmMinInclusive: 1,
  reviewGapKmMaxInclusive: 5,
  blockedAgeDaysExclusive: 365,
  reviewAgeMinInclusive: 180,
  reviewAgeMaxInclusive: 365,
} as const;

export function distanceKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function assessmentDate(isoDay: string): Date {
  const day = parseIsoDay(isoDay);
  if (day === null) {
    throw new Error(`assessment clock is not a calendar day: ${isoDay}`);
  }
  return new Date(day * 86_400_000);
}

export function formatIsoDay(now: Date): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Deterministic landfall assessment.
 * `now` is injected so date rules do not depend on the wall clock.
 * Comparisons use UTC calendar days.
 */
export function evaluateLandfall(landfall: LandfallCase, now: Date): Assessment {
  const clock = formatIsoDay(now);
  const nowDay = parseIsoDay(clock);
  if (nowDay === null) {
    throw new Error(`assessment clock is not a calendar day: ${clock}`);
  }

  const reasons: Reason[] = [];

  if (!landfall.officialRecordPresent || !landfall.sources.some((source) => source.official)) {
    reasons.push({
      severity: "needs_review",
      code: "no_official_record",
      detail: "No official record is present for this landfall.",
    });
  }

  if (!landfall.recordValidated) {
    reasons.push({
      severity: "needs_review",
      code: "record_not_validated",
      detail: "The record is not marked validated.",
    });
  }

  for (const source of landfall.sources) {
    if (source.zoneCode !== null && source.zoneCode !== landfall.declaredZone) {
      reasons.push({
        severity: "blocked",
        code: "zone_mismatch",
        sourceId: source.id,
        detail: `${source.id} assigns zone ${source.zoneCode}; the call is declared as ${landfall.declaredZone}.`,
      });
    }

    const sourceDay = source.sourceDate === null ? null : parseIsoDay(source.sourceDate);
    if (source.sourceDate === null || sourceDay === null) {
      reasons.push({
        severity: "needs_review",
        code: "invalid_or_future_source_date",
        sourceId: source.id,
        detail: `${source.id} has no usable source date (${source.sourceDate === null ? "missing" : source.sourceDate}).`,
      });
      continue;
    }

    const ageDays = nowDay - sourceDay;
    if (ageDays < 0) {
      reasons.push({
        severity: "needs_review",
        code: "invalid_or_future_source_date",
        sourceId: source.id,
        detail: `${source.id} is dated ${source.sourceDate}, which is after the assessment clock ${clock}.`,
      });
    } else if (ageDays > RULES.blockedAgeDaysExclusive) {
      reasons.push({
        severity: "blocked",
        code: "source_older_than_365_days",
        sourceId: source.id,
        detail: `${source.id} is ${ageDays} days old on ${clock} (source date ${source.sourceDate}).`,
      });
    } else if (
      ageDays >= RULES.reviewAgeMinInclusive &&
      ageDays <= RULES.reviewAgeMaxInclusive
    ) {
      reasons.push({
        severity: "needs_review",
        code: "source_age_180_to_365_days",
        sourceId: source.id,
        detail: `${source.id} is ${ageDays} days old on ${clock} (source date ${source.sourceDate}).`,
      });
    }
  }

  const gap = widestGap(landfall.positions);
  for (const position of landfall.positions) {
    if (position.lat === null || position.lon === null) {
      reasons.push({
        severity: "needs_review",
        code: "no_official_record",
        sourceId: position.sourceId,
        detail: `No official coordinates for ${position.label}.`,
      });
    }
  }

  if (gap) {
    const shown = gap.km.toFixed(3);
    if (gap.km > RULES.blockedGapKmExclusive) {
      reasons.push({
        severity: "blocked",
        code: "gap_over_5km",
        detail: `Gap is ${shown} km between "${gap.declared.label}" and "${gap.reference.label}".`,
      });
    } else if (
      gap.km >= RULES.reviewGapKmMinInclusive &&
      gap.km <= RULES.reviewGapKmMaxInclusive
    ) {
      reasons.push({
        severity: "needs_review",
        code: "gap_between_1_and_5km",
        detail: `Gap is ${shown} km between "${gap.declared.label}" and "${gap.reference.label}".`,
      });
    }
  }

  reasons.sort(compareReasons);
  const verdict = verdictFrom(reasons);

  const sources: AssessmentSource[] = landfall.sources.map((source) => {
    const sourceDay = source.sourceDate === null ? null : parseIsoDay(source.sourceDate);
    return {
      id: source.id,
      role: source.role,
      title: source.title,
      url: source.url,
      sourceDate: source.sourceDate,
      retrievedOn: source.retrievedOn,
      ageDays: sourceDay === null ? null : nowDay - sourceDay,
      zoneCode: source.zoneCode,
    };
  });

  return {
    caseId: landfall.id,
    name: landfall.name,
    territory: landfall.territory,
    verdict,
    assessmentClock: clock,
    gapKm: gap ? gap.km : null,
    declaredZone: landfall.declaredZone,
    reasons,
    recommendedAction: recommendedAction(verdict, reasons),
    sources,
    unverified: landfall.unverified,
  };
}

function widestGap(positions: GeoPosition[]): {
  km: number;
  declared: GeoPosition;
  reference: GeoPosition;
} | null {
  const declared = positions.filter(
    (position) => position.role === "declared" && position.lat !== null && position.lon !== null,
  );
  const reference = positions.filter(
    (position) => position.role === "reference" && position.lat !== null && position.lon !== null,
  );
  let best: { km: number; declared: GeoPosition; reference: GeoPosition } | null = null;
  for (const left of declared) {
    for (const right of reference) {
      const km = distanceKm(
        { lat: left.lat as number, lon: left.lon as number },
        { lat: right.lat as number, lon: right.lon as number },
      );
      if (!best || km > best.km) {
        best = { km, declared: left, reference: right };
      }
    }
  }
  return best;
}

function verdictFrom(reasons: Reason[]): Verdict {
  if (reasons.some((reason) => reason.severity === "blocked")) {
    return "blocked";
  }
  if (reasons.length > 0) {
    return "needs_review";
  }
  return "ready";
}

function recommendedAction(verdict: Verdict, reasons: Reason[]): string {
  const codes = new Set(reasons.map((reason) => reason.code));
  const sentences: string[] = [];
  if (verdict === "ready") {
    return "Offer this landfall for human validation. Official evidence is concordant, the positions are under 1 km apart, and every source date is fresher than 180 days.";
  }
  if (codes.has("zone_mismatch")) {
    sentences.push(
      "Do not validate while jurisdiction codes disagree. Obtain a current official statement of the call's zone.",
    );
  }
  if (codes.has("gap_over_5km")) {
    sentences.push(
      "Do not validate while the declared position and an official reference are more than 5 km apart. Resolve which place is the call.",
    );
  }
  if (codes.has("source_older_than_365_days")) {
    sentences.push(
      "Do not validate while a source is older than 365 days. Replace that document and re-run the assessment.",
    );
  }
  if (verdict === "needs_review") {
    sentences.push("Hold for human review before validation.");
  }
  if (codes.has("no_official_record")) {
    sentences.push("An official record or an official coordinate is missing.");
  }
  if (codes.has("gap_between_1_and_5km")) {
    sentences.push("Positions agree only to between 1 and 5 km. Confirm they are the same place.");
  }
  if (codes.has("source_age_180_to_365_days")) {
    sentences.push("At least one source is 180 to 365 days old. Check whether a newer official edition exists.");
  }
  if (codes.has("record_not_validated")) {
    sentences.push("The record is not marked validated.");
  }
  if (codes.has("invalid_or_future_source_date")) {
    sentences.push("A source date is missing, invalid, or in the future. Do not treat that source as fresh.");
  }
  return sentences.join(" ");
}

function compareReasons(a: Reason, b: Reason): number {
  const severity = Number(b.severity === "blocked") - Number(a.severity === "blocked");
  if (severity !== 0) {
    return severity;
  }
  if (a.code !== b.code) {
    return a.code < b.code ? -1 : 1;
  }
  return (a.sourceId ?? "").localeCompare(b.sourceId ?? "");
}

function parseIsoDay(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const utc = Date.UTC(year, month - 1, day);
  const parsed = new Date(utc);
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.floor(utc / 86_400_000);
}
