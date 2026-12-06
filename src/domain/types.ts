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
  url: string;
  detail: string;
}

export interface Assessment {
  caseId: string;
  name: string;
  verdict: Verdict;
  assessmentClock: string;
  /** Full haversine, compared unrounded. Null when there is no official record. */
  gapKm: number | null;
  /** Half-up to 0.1 km, one decimal. */
  gapKmDisplay: string | null;
  ageDays: number | null;
  zoneMatch: boolean | null;
  stopZoneMrgid: number;
  recordMrgid: number | null;
  reasons: Reason[];
  recommendedAction: string;
  sources: AssessmentSource[];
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
