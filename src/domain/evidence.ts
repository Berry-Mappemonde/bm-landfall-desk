import raw from "../data/landfall_cases.json";
import {
  DEFAULT_THRESHOLDS,
  THRESHOLD_KEYS,
  THRESHOLD_LABELS,
  thresholdProblems,
  type ThresholdKey,
} from "./thresholds";
import { parseSensorState, SENSOR_FIELD_LABELS } from "./sensor";
import { readingTimeMs } from "./reading-time";
import type { LandfallCase, LandfallEvidence, SensorEvidence, Thresholds } from "./types";

/**
 * Reading landfall evidence from a Jira issue.
 *
 * The same canonical fields can come from three places on the issue. When a field is present in
 * several of them, the first of these wins:
 *   1. the issue property `bm.landfall.evidence`, written by the Landfall Desk panel form;
 *   2. an issue field (for example a custom field) whose display name is one of the labels below;
 *   3. a `Label: value` line in the issue description.
 */

export const EVIDENCE_PROPERTY_KEY = "bm.landfall.evidence";
export const EVIDENCE_PROPERTY_SCHEMA = "bm-landfall-desk/evidence@1";

export const EVIDENCE_FIELD_KEYS = [
  "stop_name",
  "stop_lat",
  "stop_lon",
  "stop_zone_mrgid",
  "stop_zone_name",
  "record_id",
  "record_name",
  "record_lat",
  "record_lon",
  "record_zone_mrgid",
  "record_zone_name",
  "record_extracted_at",
  "record_validated",
  "record_url",
  "citation_urls",
  // Optional AIS or live position. Absent means none declared (see sensor.ts).
  "sensor_name",
  "sensor_state",
  "sensor_last_reading_at",
  // Optional verdict thresholds. Absent means the default (see thresholds.ts).
  "review_gap_km",
  "block_gap_km",
  "review_age_days",
  "block_age_days",
] as const;

export type EvidenceFieldKey = (typeof EVIDENCE_FIELD_KEYS)[number];
export type EvidenceFields = Partial<Record<EvidenceFieldKey, string>>;
export type EvidenceOrigin = "property" | "field" | "description";

/** Human labels, used by the form and by the description lines the seed writes. */
export const EVIDENCE_FIELD_LABELS: Record<EvidenceFieldKey, string> = {
  stop_name: "Stop name",
  stop_lat: "Stop latitude",
  stop_lon: "Stop longitude",
  stop_zone_mrgid: "Stop zone MRGID",
  stop_zone_name: "Stop zone name",
  record_id: "Record id",
  record_name: "Record name",
  record_lat: "Record latitude",
  record_lon: "Record longitude",
  record_zone_mrgid: "Record zone MRGID",
  record_zone_name: "Record zone name",
  record_extracted_at: "Record extracted at",
  record_validated: "Record validated",
  record_url: "Record URL",
  citation_urls: "Port citation URLs",
  sensor_name: SENSOR_FIELD_LABELS.sensor_name,
  sensor_state: SENSOR_FIELD_LABELS.sensor_state,
  sensor_last_reading_at: SENSOR_FIELD_LABELS.sensor_last_reading_at,
  review_gap_km: THRESHOLD_LABELS.review_gap_km,
  block_gap_km: THRESHOLD_LABELS.block_gap_km,
  review_age_days: THRESHOLD_LABELS.review_age_days,
  block_age_days: THRESHOLD_LABELS.block_age_days,
};

const RECORD_KEYS = EVIDENCE_FIELD_KEYS.filter((key) => key.startsWith("record_"));

const EXTRA_ALIASES: Record<string, EvidenceFieldKey> = {
  stop_eez_mrgid: "stop_zone_mrgid",
  record_eez_mrgid: "record_zone_mrgid",
  extracted_at: "record_extracted_at",
  validated: "record_validated",
  stop_latitude: "stop_lat",
  stop_longitude: "stop_lon",
  record_latitude: "record_lat",
  record_longitude: "record_lon",
  sensor_status: "sensor_state",
  sensor_reading: "sensor_state",
  sensor_last_reading: "sensor_last_reading_at",
};

const ALIASES: Map<string, EvidenceFieldKey> = (() => {
  const map = new Map<string, EvidenceFieldKey>();
  for (const key of EVIDENCE_FIELD_KEYS) {
    map.set(key, key);
    map.set(normalizeLabel(EVIDENCE_FIELD_LABELS[key]), key);
  }
  for (const [alias, key] of Object.entries(EXTRA_ALIASES)) {
    map.set(alias, key);
  }
  return map;
})();

/** Lowercase, no diacritics, non-alphanumerics to `_`, and a leading `landfall_` dropped. */
export function normalizeLabel(label: string): string {
  const folded = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return folded.startsWith("landfall_") ? folded.slice("landfall_".length) : folded;
}

export function fieldKeyForLabel(label: string): EvidenceFieldKey | undefined {
  return ALIASES.get(normalizeLabel(label));
}

/** Text of a scalar JSON value, or of the common Jira shapes (option `value`, `name`, ADF). */
export function valueToText(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value.trim() === "" ? undefined : value.trim();
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.length ? valueToText(value[0]) : undefined;
  }
  if (value && typeof value === "object") {
    const record = value as { type?: unknown; value?: unknown; name?: unknown };
    if (record.type === "doc") {
      const text = adfToText(value).trim();
      return text === "" ? undefined : text;
    }
    return valueToText(record.value) ?? valueToText(record.name);
  }
  return undefined;
}

/** Plain text of an Atlassian Document Format node. Table rows become `first cell: second cell`. */
export function adfToText(node: unknown): string {
  if (typeof node === "string") {
    return node;
  }
  if (!node || typeof node !== "object") {
    return "";
  }
  const item = node as { type?: string; text?: string; attrs?: Record<string, unknown>; content?: unknown[] };
  const children = (): string[] => (Array.isArray(item.content) ? item.content.map(adfToText) : []);
  switch (item.type) {
    case "text":
      return item.text ?? "";
    case "hardBreak":
      return "\n";
    case "inlineCard":
      return typeof item.attrs?.url === "string" ? item.attrs.url : "";
    case "mention":
    case "emoji":
      return typeof item.attrs?.text === "string" ? item.attrs.text : "";
    case "paragraph":
    case "heading":
    case "codeBlock":
      return `${children().join("")}\n`;
    case "tableRow": {
      const cells = children().map((cell) => cell.replace(/\s*\n\s*/g, " ").trim());
      return `${cells[0] ?? ""}: ${cells.slice(1).join(" ")}\n`;
    }
    default:
      return children().join("");
  }
}

/** `Label: value` (or `Label = value`) lines. The first occurrence of a known label wins. */
export function fieldsFromText(text: string): EvidenceFields {
  const fields: EvidenceFields = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:[-*•]\s*)?([^:=\t]{2,60}?)\s*[:=]\s*(.+?)\s*$/.exec(line.replace(/[*`]/g, ""));
    if (!match) {
      continue;
    }
    const key = fieldKeyForLabel(match[1]);
    if (key && fields[key] === undefined) {
      fields[key] = match[2];
    }
  }
  return fields;
}

export function fieldsFromDescription(description: unknown): EvidenceFields {
  if (typeof description === "string") {
    return fieldsFromText(description);
  }
  return fieldsFromText(adfToText(description));
}

/** Reads the issue property value written by the panel: `{ schema, fields }` or a flat object. */
export function fieldsFromProperty(value: unknown): EvidenceFields {
  if (!value || typeof value !== "object") {
    return {};
  }
  const container = value as { fields?: unknown };
  const source = container.fields && typeof container.fields === "object" ? container.fields : value;
  return fieldsFromRecord(source as Record<string, unknown>);
}

/** Canonical fields from an object keyed by canonical keys or labels (form values, property). */
export function fieldsFromRecord(record: Record<string, unknown>): EvidenceFields {
  const fields: EvidenceFields = {};
  for (const [name, raw] of Object.entries(record)) {
    const key = fieldKeyForLabel(name);
    const text = valueToText(raw);
    if (key && text !== undefined && fields[key] === undefined) {
      fields[key] = text;
    }
  }
  return fields;
}

/** Issue fields whose display name is a known label, for example custom fields named `Landfall stop latitude`. */
export function fieldsFromIssueFields(
  issueFields: Record<string, unknown> | undefined,
  names: Record<string, unknown> | undefined,
): EvidenceFields {
  const fields: EvidenceFields = {};
  if (!issueFields || !names) {
    return fields;
  }
  for (const [fieldId, raw] of Object.entries(issueFields)) {
    if (fieldId === "summary" || fieldId === "description") {
      continue;
    }
    const displayName = names[fieldId];
    if (typeof displayName !== "string") {
      continue;
    }
    const key = fieldKeyForLabel(displayName);
    const text = valueToText(raw);
    if (key && text !== undefined && fields[key] === undefined) {
      fields[key] = text;
    }
  }
  return fields;
}

export interface MergedFields {
  fields: EvidenceFields;
  origin: Partial<Record<EvidenceFieldKey, EvidenceOrigin>>;
}

/** Merges field sources in priority order: a field already set by an earlier source is kept. */
export function mergeFieldSources(sources: Array<{ origin: EvidenceOrigin; fields: EvidenceFields }>): MergedFields {
  const merged: MergedFields = { fields: {}, origin: {} };
  for (const source of sources) {
    for (const key of EVIDENCE_FIELD_KEYS) {
      const value = source.fields[key];
      if (value !== undefined && merged.fields[key] === undefined) {
        merged.fields[key] = value;
        merged.origin[key] = source.origin;
      }
    }
  }
  return merged;
}

export interface EvidenceProblem {
  field: EvidenceFieldKey;
  message: string;
}

export type ParsedEvidence =
  | { ok: true; evidence: LandfallEvidence }
  | { ok: false; problems: EvidenceProblem[] };

function parseNumber(text: string): number | undefined {
  const normalized = /^[+-]?\d+,\d+$/.test(text) ? text.replace(",", ".") : text;
  return /^[+-]?\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : undefined;
}

function parseBoolean(text: string): boolean | undefined {
  const lower = text.trim().toLowerCase();
  if (["yes", "true", "oui", "y", "1"].includes(lower)) {
    return true;
  }
  if (["no", "false", "non", "n", "0"].includes(lower)) {
    return false;
  }
  return undefined;
}

/**
 * Turns merged text fields into one {@link LandfallEvidence}.
 * The stop position is required. The record is optional as a whole: with no record field at all the
 * evidence has no official record, which the evaluator rates NEEDS_REVIEW. A partly filled record is a problem.
 * The four threshold fields are each optional; a set threshold must be a positive finite number and
 * each review threshold must stay below its block threshold, defaults included.
 */
export function parseEvidence(fields: EvidenceFields, defaults: { stopName?: string } = {}): ParsedEvidence {
  const problems: EvidenceProblem[] = [];
  const need = (key: EvidenceFieldKey, message: string) => problems.push({ field: key, message });

  const coordinate = (key: EvidenceFieldKey, limit: number): number => {
    const text = fields[key];
    if (text === undefined) {
      need(key, `${EVIDENCE_FIELD_LABELS[key]} is missing.`);
      return 0;
    }
    const value = parseNumber(text);
    if (value === undefined || Math.abs(value) > limit) {
      need(key, `${EVIDENCE_FIELD_LABELS[key]} must be a number between -${limit} and ${limit}, got "${text}".`);
      return 0;
    }
    return value;
  };

  const mrgid = (key: EvidenceFieldKey, required: boolean): number | null => {
    const text = fields[key];
    if (text === undefined) {
      if (required) {
        need(key, `${EVIDENCE_FIELD_LABELS[key]} is missing.`);
      }
      return null;
    }
    if (!/^\d+$/.test(text) || Number(text) <= 0) {
      need(key, `${EVIDENCE_FIELD_LABELS[key]} must be a positive whole number, got "${text}".`);
      return null;
    }
    return Number(text);
  };

  const stopLat = coordinate("stop_lat", 90);
  const stopLon = coordinate("stop_lon", 180);
  const stopZoneMrgid = mrgid("stop_zone_mrgid", false);

  const hasRecord = RECORD_KEYS.some((key) => fields[key] !== undefined);
  let record: LandfallEvidence["record"] = null;
  if (hasRecord) {
    const lat = coordinate("record_lat", 90);
    const lon = coordinate("record_lon", 180);
    const recordMrgid = mrgid("record_zone_mrgid", true);
    let extractedAt = fields.record_extracted_at;
    if (extractedAt === undefined) {
      need("record_extracted_at", `${EVIDENCE_FIELD_LABELS.record_extracted_at} is missing.`);
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(extractedAt)) {
      extractedAt = `${extractedAt}T00:00:00Z`;
    }
    let validated = false;
    if (fields.record_validated === undefined) {
      need("record_validated", `${EVIDENCE_FIELD_LABELS.record_validated} is missing (yes or no).`);
    } else {
      const parsed = parseBoolean(fields.record_validated);
      if (parsed === undefined) {
        need("record_validated", `${EVIDENCE_FIELD_LABELS.record_validated} must be yes or no, got "${fields.record_validated}".`);
      } else {
        validated = parsed;
      }
    }
    if (!problems.length) {
      record = {
        id: fields.record_id ?? "official-record",
        name: fields.record_name ?? "Official record",
        lat,
        lon,
        mrgid: recordMrgid as number,
        zoneName: fields.record_zone_name,
        extractedAt: extractedAt as string,
        validated,
        url: fields.record_url,
      };
    }
  }

  // Threshold overrides are optional one by one; an unset threshold keeps its default.
  // They are validated even with no record, so a bad threshold is never stored or ignored.
  const thresholdOverrides: Partial<Thresholds> = {};
  const providedThresholds = new Set<ThresholdKey>();
  const invalidThresholds = new Set<ThresholdKey>();
  for (const key of THRESHOLD_KEYS) {
    const text = fields[key];
    if (text === undefined) {
      continue;
    }
    providedThresholds.add(key);
    const value = parseNumber(text);
    if (value === undefined || !Number.isFinite(value) || value <= 0) {
      invalidThresholds.add(key);
      need(key, `${EVIDENCE_FIELD_LABELS[key]} must be a positive finite number, got "${text}".`);
    } else {
      thresholdOverrides[key] = value;
    }
  }
  if (providedThresholds.size) {
    // Ordering is checked on the resolved set, so one override is also checked against the
    // default on the other side. An invalid override becomes NaN: its pair is then skipped
    // instead of being judged against a default the user did not choose, and its duplicate
    // "positive finite" problem is dropped in favour of the one above, which quotes the text.
    const resolved: Thresholds = { ...DEFAULT_THRESHOLDS, ...thresholdOverrides };
    for (const key of invalidThresholds) {
      resolved[key] = Number.NaN;
    }
    for (const problem of thresholdProblems(resolved, providedThresholds)) {
      if (!invalidThresholds.has(problem.key)) {
        need(problem.key, problem.message);
      }
    }
  }

  // The sensor is optional as a whole, like the record: any sensor field
  // makes the state required, and an unusable state or reading time is a
  // problem, never a guessed badge. It never changes the verdict.
  let sensor: SensorEvidence | undefined;
  const hasSensor =
    fields.sensor_name !== undefined ||
    fields.sensor_state !== undefined ||
    fields.sensor_last_reading_at !== undefined;
  if (hasSensor) {
    let state: SensorEvidence["state"] | undefined;
    if (fields.sensor_state === undefined) {
      need("sensor_state", `${EVIDENCE_FIELD_LABELS.sensor_state} is missing (live or muted).`);
    } else {
      state = parseSensorState(fields.sensor_state);
      if (state === undefined) {
        need(
          "sensor_state",
          `${EVIDENCE_FIELD_LABELS.sensor_state} must be live or muted, got "${fields.sensor_state}".`,
        );
      }
    }
    let lastReadingAt = fields.sensor_last_reading_at;
    if (lastReadingAt !== undefined) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(lastReadingAt)) {
        lastReadingAt = `${lastReadingAt}T00:00:00Z`;
      }
      if (!Number.isFinite(readingTimeMs(lastReadingAt))) {
        need(
          "sensor_last_reading_at",
          `${EVIDENCE_FIELD_LABELS.sensor_last_reading_at} must be an ISO instant with a time zone or a calendar day, got "${fields.sensor_last_reading_at}".`,
        );
        lastReadingAt = undefined;
      }
    }
    if (state !== undefined) {
      sensor = {
        ...(fields.sensor_name ? { name: fields.sensor_name } : {}),
        state,
        ...(lastReadingAt ? { lastReadingAt } : {}),
      };
    }
  }

  if (problems.length) {
    return { ok: false, problems };
  }
  const citations = parseCitationField(fields.citation_urls);
  return {
    ok: true,
    evidence: {
      stop: {
        name: fields.stop_name ?? defaults.stopName ?? "Route stop",
        lat: stopLat,
        lon: stopLon,
        zoneMrgid: stopZoneMrgid,
        zoneName: fields.stop_zone_name,
      },
      record,
      ...(citations.length ? { citations } : {}),
      ...(providedThresholds.size ? { thresholds: thresholdOverrides } : {}),
      ...(sensor ? { sensor } : {}),
    },
  };
}

/**
 * Background pages stored on the issue.
 * A titled entry is `URL | title`. Entries are separated by ` || `.
 * A field with no ` | ` is still read as space-separated URLs.
 */
function parseCitationField(text: string | undefined): Array<{ url: string; title?: string }> {
  if (text === undefined || text.trim() === "") {
    return [];
  }
  const pages: Array<{ url: string; title?: string }> = [];
  for (const chunk of text.split(/\s+\|\|\s+/)) {
    const separator = /\s+\|\s+/.exec(chunk);
    const head = separator ? chunk.slice(0, separator.index) : "";
    if (separator && /^https?:\/\//i.test(head.trim())) {
      const url = head.trim();
      // Only the first " | " separates the URL. A title may itself contain " | ".
      const title = chunk.slice(separator.index + separator[0].length).trim();
      pages.push(title ? { url, title } : { url });
      continue;
    }
    for (const token of chunk.split(/\s+/)) {
      const url = token.trim();
      if (/^https?:\/\//i.test(url)) {
        pages.push({ url });
      }
    }
  }
  return pages;
}

/** Inverse of {@link parseCitationField}. A title is kept beside its URL. */
function formatCitationField(pages: readonly { url: string; title?: string }[]): string {
  return pages
    .map((page) => {
      const url = page.url.trim();
      const title = page.title?.trim();
      return title ? `${url} | ${title}` : url;
    })
    .join(" || ");
}

/** Ajaccio background pages, read from supplementaryContext. Items with cite false are omitted. */
function backgroundForCase(caseId: string): Array<{ url: string; title: string }> {
  const context = raw.supplementaryContext;
  if (context.caseId !== caseId) {
    return [];
  }
  return context.items.flatMap((item) => {
    if ("cite" in item && item.cite === false) {
      return [];
    }
    return [{ url: item.url, title: item.title }];
  });
}

/** Canonical text fields of an evidence, the inverse of {@link parseEvidence}. Used to prefill the form. */
export function evidenceToFields(evidence: LandfallEvidence): EvidenceFields {
  const fields: EvidenceFields = {
    stop_name: evidence.stop.name,
    stop_lat: String(evidence.stop.lat),
    stop_lon: String(evidence.stop.lon),
  };
  if (evidence.stop.zoneMrgid !== null) {
    fields.stop_zone_mrgid = String(evidence.stop.zoneMrgid);
  }
  if (evidence.stop.zoneName) {
    fields.stop_zone_name = evidence.stop.zoneName;
  }
  const record = evidence.record;
  if (record) {
    fields.record_id = record.id;
    fields.record_name = record.name;
    fields.record_lat = String(record.lat);
    fields.record_lon = String(record.lon);
    fields.record_zone_mrgid = String(record.mrgid);
    if (record.zoneName) {
      fields.record_zone_name = record.zoneName;
    }
    fields.record_extracted_at = record.extractedAt;
    fields.record_validated = record.validated ? "yes" : "no";
    if (record.url) {
      fields.record_url = record.url;
    }
  }
  if (evidence.citations?.length) {
    fields.citation_urls = formatCitationField(evidence.citations);
  }
  if (evidence.sensor) {
    if (evidence.sensor.name) {
      fields.sensor_name = evidence.sensor.name;
    }
    fields.sensor_state = evidence.sensor.state;
    if (evidence.sensor.lastReadingAt) {
      fields.sensor_last_reading_at = evidence.sensor.lastReadingAt;
    }
  }
  // Only the overrides actually set: an absent threshold field means the default applies.
  for (const key of THRESHOLD_KEYS) {
    const value = evidence.thresholds?.[key];
    if (value !== undefined) {
      fields[key] = String(value);
    }
  }
  return fields;
}

/** The `Label: value` lines that {@link fieldsFromDescription} reads back. */
export function fieldsToDescriptionLines(fields: EvidenceFields): string[] {
  return EVIDENCE_FIELD_KEYS.filter((key) => fields[key] !== undefined).map(
    (key) => `${EVIDENCE_FIELD_LABELS[key]}: ${fields[key]}`,
  );
}

/** One built-in escale as evidence. Hidden records and the uncertainty profile are not inputs. */
export function evidenceFromCase(landfall: LandfallCase): LandfallEvidence {
  const record = landfall.primary_record;
  const citations = backgroundForCase(landfall.id);
  return {
    stop: {
      name: landfall.route_stop.name,
      lat: landfall.route_stop.lat,
      lon: landfall.route_stop.lon,
      zoneMrgid: landfall.stop_zone.mrgid,
      zoneName: landfall.stop_zone.geoname,
    },
    record: {
      id: record.id,
      name: record.name,
      lat: record.lat,
      lon: record.lon,
      mrgid: record.mrgid,
      zoneName: record.zone.geoname,
      extractedAt: record.extracted_at,
      validated: record.validated,
      url: record.source_urls[0],
    },
    ...(citations.length ? { citations } : {}),
  };
}
