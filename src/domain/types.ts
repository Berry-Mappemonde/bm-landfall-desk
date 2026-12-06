export type Verdict = "ready" | "needs_review" | "blocked";

export type ReasonSeverity = "blocked" | "needs_review";

export type ReasonCode =
  | "zone_mismatch"
  | "gap_over_5km"
  | "source_older_than_365_days"
  | "no_official_record"
  | "gap_between_1_and_5km"
  | "source_age_180_to_365_days"
  | "record_not_validated"
  | "invalid_or_future_source_date";

export type SourceRole =
  | "harbour_master"
  | "port_authority"
  | "arrival_formalities"
  | "eez"
  | "regulatory"
  | "position"
  | "admin_seat";

export interface EvidenceSource {
  id: string;
  role: SourceRole;
  title: string;
  url: string;
  publisher: string;
  /** Day the artefact was read, YYYY-MM-DD. */
  retrievedOn: string;
  /**
   * Day of the artefact itself, YYYY-MM-DD.
   * Null when the artefact states no date and none was observed.
   */
  sourceDate: string | null;
  dateMethod: string;
  official: boolean;
  /** Jurisdiction code this source assigns to the call, or null if it makes none. */
  zoneCode: string | null;
  licence: string;
  statement: string;
}

export interface GeoPosition {
  id: string;
  role: "declared" | "reference";
  label: string;
  lat: number | null;
  lon: number | null;
  sourceId: string;
  geocoderQuery: string | null;
  geocoderScore: number | null;
  geocoderType: string | null;
}

export interface LandfallCase {
  id: string;
  name: string;
  territory: string;
  summary: string;
  declaredZone: string;
  officialRecordPresent: boolean;
  recordValidated: boolean;
  positions: GeoPosition[];
  sources: EvidenceSource[];
  /** Facts that were checked and left unresolved. They do not invent a value. */
  unverified: string[];
}

export interface Reason {
  severity: ReasonSeverity;
  code: ReasonCode;
  detail: string;
  sourceId?: string;
}

export interface AssessmentSource {
  id: string;
  role: SourceRole;
  title: string;
  url: string;
  sourceDate: string | null;
  retrievedOn: string;
  ageDays: number | null;
  zoneCode: string | null;
}

export interface Assessment {
  caseId: string;
  name: string;
  territory: string;
  verdict: Verdict;
  assessmentClock: string;
  gapKm: number | null;
  declaredZone: string;
  reasons: Reason[];
  recommendedAction: string;
  sources: AssessmentSource[];
  unverified: string[];
}
