export type Verdict = "READY" | "NEEDS_REVIEW" | "BLOCKED";

export type ReasonCode =
  | "ZONE_MISMATCH"
  | "GAP_OVER_LIMIT"
  | "SOURCE_EXPIRED"
  | "NOT_VALIDATED"
  | "GAP_REVIEW"
  | "SOURCE_AGING"
  | "NO_OFFICIAL_RECORD"
  | "SOURCE_DATE_INVALID";

export interface LonLat {
  lon: number;
  lat: number;
}

export interface RouteStop extends LonLat {
  name: string;
  source: string;
}

export interface ZoneRef {
  geoname: string;
  iso2: string;
  mrgid: number;
  name: string;
  sovereign: string;
}

export interface StopZone extends ZoneRef {
  boundary_distance_deg: number;
  match_method: string;
}

export interface PortRecord extends LonLat {
  city: string;
  extracted_at: string;
  id: string;
  mrgid: number;
  name: string;
  source: string;
  source_urls: string[];
  validated: boolean;
  zone: ZoneRef;
  zone_name: string;
  hidden_reason?: string;
}

export interface UncertaintyProfile {
  assigned_by: string;
  halo_rule: string;
  id: string;
  sigma_xy_m: { max: number; min: number; typical: number };
}

/** One escale copied from the PICO bundle. Hidden records and the uncertainty profile are stored and are not verdict inputs. */
export interface LandfallCase {
  id: string;
  name: string;
  build_check: { gap_km_unrounded: number };
  route_stop: RouteStop;
  stop_zone: StopZone;
  primary_record: PortRecord;
  hidden_records: PortRecord[];
  uncertainty_profile: UncertaintyProfile;
}

export interface Reason {
  code: ReasonCode;
  detail: string;
}

export interface AssessmentSource {
  id: string;
  title: string;
  /** Absent when the evidence entered on a Jira issue carries no URL. */
  url?: string;
  detail: string;
}

/** 1 public-authority host (gov, mil, gouv), 2 national hydrographic service, 3 other sources. */
export type CitationRank = 1 | 2 | 3;

export type CitationAuthority = "public_authority" | "hydrographic_service" | "other";

/** A clickable background page. Rank is the web-address class, not a quality score and not a verdict input. */
export interface PortCitation {
  url: string;
  title: string;
  rank: CitationRank;
  authority: CitationAuthority;
}

/** The record page the verdict used. Shown before background pages. */
export interface VerdictSource {
  url: string;
  title: string;
  /** Web host of the record page, without `www.`, so the reader sees where the link goes. */
  host: string;
}

/** The AIS or live position declared on the issue, when one is declared. Never a verdict input. */
export interface SensorEvidence {
  name?: string;
  state: "live" | "muted";
  /** ISO instant of the last reading, when recorded. */
  lastReadingAt?: string;
}

/**
 * How the sensor stands at assessment time. `state` is the effective state:
 * a sensor declared live but silent for over 24 hours counts as muted.
 * `badge` is "Muted AIS or live position / Prediction Only" exactly when `muted` is true.
 */
export interface SensorStatus {
  name: string | null;
  declaredState: "live" | "muted" | null;
  state: "live" | "muted" | "unknown";
  muted: boolean;
  badge: string | null;
  /** Declared live, but the last reading is older than the staleness limit. */
  stale: boolean;
  lastReadingAt: string | null;
  lastReadingAgeHours: number | null;
  detail: string;
}

export interface Assessment {
  caseId: string;
  name: string;
  verdict: Verdict;
  assessmentClock: string;
  /** AIS or live position standing and, when muted, the prediction-only badge. Does not change the verdict. */
  sensor: SensorStatus;
  /** The gap and age thresholds this verdict was computed with, defaults included. */
  thresholds: Thresholds;
  /** Full haversine, compared unrounded. Null when there is no official record. */
  gapKm: number | null;
  /** Half-up to 0.1 km, one decimal. */
  gapKmDisplay: string | null;
  ageDays: number | null;
  zoneMatch: boolean | null;
  /** Null when the stop zone is unknown. An unknown stop zone with a record present is a ZONE_MISMATCH. */
  stopZoneMrgid: number | null;
  recordMrgid: number | null;
  reasons: Reason[];
  recommendedAction: string;
  sources: AssessmentSource[];
  /** Record URL used for this verdict. Null when the record has no citable URL. */
  verdictSource: VerdictSource | null;
  /** Background pages, not used for the verdict. Sorted by authority. */
  citations: PortCitation[];
}

export interface Thresholds {
  review_gap_km: number;
  block_gap_km: number;
  review_age_days: number;
  block_age_days: number;
}

export interface EvaluatorRecord extends LonLat {
  validated: boolean;
  mrgid: number;
  extracted_at: string;
}

export interface EvaluatorInput {
  reference_date: string;
  thresholds: Thresholds;
  route_stop: LonLat;
  stop_zone_mrgid: number | null;
  primary_record: EvaluatorRecord | null;
  /** When set, used instead of the haversine so a boundary is the same on every platform. */
  gap_km?: number;
}

export interface Evaluation {
  verdict: Verdict;
  reasons: ReasonCode[];
  gap_km: number | null;
  gap_km_display: string | null;
  age_days: number | null;
  zone_match: boolean | null;
}

/**
 * The inputs of one landfall assessment, whatever their origin: the fields of a Jira issue,
 * the form of the issue panel, or one of the built-in examples.
 */
export interface LandfallEvidence {
  stop: {
    name: string;
    lat: number;
    lon: number;
    /** Marine Regions MRGID of the zone the stop falls in. Null when not provided. */
    zoneMrgid: number | null;
    zoneName?: string;
  };
  /** Null when no official record is provided. The verdict is then NEEDS_REVIEW (NO_OFFICIAL_RECORD). */
  record: null | {
    id: string;
    name: string;
    lat: number;
    lon: number;
    mrgid: number;
    zoneName?: string;
    extractedAt: string;
    validated: boolean;
    url?: string;
  };
  /** Extra port pages entered on the issue. The record URL is cited separately. */
  citations?: Array<{ url: string; title?: string }>;
  /**
   * Threshold overrides entered on the issue. Only the thresholds actually set are present;
   * an absent threshold keeps its default (`DEFAULT_THRESHOLDS` in `thresholds.ts`).
   */
  thresholds?: Partial<Thresholds>;
  /** The declared AIS or live position, when the issue carries one. Absent means none declared. */
  sensor?: SensorEvidence;
}
