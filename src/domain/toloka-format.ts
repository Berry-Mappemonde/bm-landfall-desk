/**
 * Pure Toloka Platform API v2-beta serializers. JSONL and CSV only: the
 * platform accepts json, jsonl and csv, and reads CSV values as text. No TSV.
 *
 * Public columns only. `context_note` and internal keys are dropped before
 * upload. `evidence_url_2` is kept when it is a non-empty string. A spend
 * ceiling above 50.00 USD is refused. Nothing here fetches, and nothing here
 * imports Forge.
 */

export const TOLOKA_MAX_COST_USD = 50;

export const TOLOKA_PUBLIC_FIELDS = [
  "item_id",
  "name",
  "layer",
  "lat",
  "lon",
  "evidence_url",
  "quoted_text",
  "question",
  "confidence_level",
] as const;

export type TolokaPublicField = (typeof TOLOKA_PUBLIC_FIELDS)[number];

export type TolokaItemInput = Record<string, unknown>;

export interface TolokaPublicItem {
  item_id: string;
  name: string;
  layer: string;
  lat: string;
  lon: string;
  evidence_url: string;
  quoted_text: string;
  question: string;
  confidence_level: string;
  evidence_url_2?: string;
}

export type TolokaBudgetCheck =
  | { ok: true; maxCostUsd: number }
  | { ok: false; reason: string };

export type TolokaSerializeResult =
  | { ok: true; format: "csv" | "jsonl"; body: string; items: TolokaPublicItem[] }
  | { ok: false; reason: string };

const INTERNAL_KEY = /^(?:_|.*internal.*|.*ne-pas.*|context_note|gold|gold_answer|expected|expected_answer|is_control|hidden|correspondance|answer_key|control_answer|note)$/i;

function asText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return value;
  return "";
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** Hard ceiling: a finite `max_cost_usd` must be >= 0 and <= 50.00. */
export function checkTolokaBudget(maxCostUsd: unknown): TolokaBudgetCheck {
  if (typeof maxCostUsd !== "number" || !Number.isFinite(maxCostUsd)) {
    return { ok: false, reason: "max_cost_usd must be a finite number." };
  }
  if (maxCostUsd < 0) {
    return { ok: false, reason: "max_cost_usd must be >= 0." };
  }
  if (maxCostUsd > TOLOKA_MAX_COST_USD) {
    return { ok: false, reason: "max_cost_usd must be <= 50.00." };
  }
  return { ok: true, maxCostUsd };
}

export function isInternalTolokaKey(key: string): boolean {
  return INTERNAL_KEY.test(key);
}

/**
 * Keep the public Toloka columns. Drop `context_note` and every internal key.
 * Keep `evidence_url_2` only when it is a non-empty string.
 */
export function sanitizeTolokaItem(raw: TolokaItemInput): TolokaPublicItem {
  const item: TolokaPublicItem = {
    item_id: asText(raw.item_id),
    name: asText(raw.name),
    layer: asText(raw.layer),
    lat: asText(raw.lat),
    lon: asText(raw.lon),
    evidence_url: asText(raw.evidence_url),
    quoted_text: asText(raw.quoted_text),
    question: asText(raw.question),
    confidence_level: asText(raw.confidence_level),
  };
  const second = raw.evidence_url_2;
  if (typeof second === "string" && second.trim() !== "") {
    item.evidence_url_2 = second.trim();
  }
  return item;
}

export function sanitizeTolokaItems(items: readonly TolokaItemInput[]): TolokaPublicItem[] {
  return items.map((item) => sanitizeTolokaItem(item ?? {}));
}

function csvColumns(items: readonly TolokaPublicItem[]): string[] {
  const columns: string[] = [...TOLOKA_PUBLIC_FIELDS];
  if (items.some((item) => item.evidence_url_2)) {
    columns.splice(columns.indexOf("evidence_url") + 1, 0, "evidence_url_2");
  }
  return columns;
}

function guardBudget(maxCostUsd: unknown): TolokaSerializeResult | undefined {
  if (maxCostUsd === undefined) return undefined;
  const check = checkTolokaBudget(maxCostUsd);
  return check.ok ? undefined : { ok: false, reason: check.reason };
}

function assertNoForbiddenKeys(items: readonly TolokaPublicItem[]): string | undefined {
  for (const item of items) {
    for (const key of Object.keys(item)) {
      if (key === "context_note" || isInternalTolokaKey(key)) {
        return `Refusing to serialize forbidden key ${key}.`;
      }
    }
  }
  return undefined;
}

/** CSV for Toloka v2-beta: comma delimiter, header row, every value as text. */
export function serializeTolokaCsv(
  items: readonly TolokaItemInput[],
  maxCostUsd?: unknown,
): TolokaSerializeResult {
  const refused = guardBudget(maxCostUsd);
  if (refused) return refused;
  const publicItems = sanitizeTolokaItems(items);
  const forbidden = assertNoForbiddenKeys(publicItems);
  if (forbidden) return { ok: false, reason: forbidden };
  const columns = csvColumns(publicItems);
  const lines = [columns.join(",")];
  for (const item of publicItems) {
    const row = columns.map((column) => csvEscape(asText(item[column as keyof TolokaPublicItem])));
    lines.push(row.join(","));
  }
  return { ok: true, format: "csv", body: `${lines.join("\n")}\n`, items: publicItems };
}

/** JSONL for Toloka v2-beta: one public object per line, no trailing array wrapper. */
export function serializeTolokaJsonl(
  items: readonly TolokaItemInput[],
  maxCostUsd?: unknown,
): TolokaSerializeResult {
  const refused = guardBudget(maxCostUsd);
  if (refused) return refused;
  const publicItems = sanitizeTolokaItems(items);
  const forbidden = assertNoForbiddenKeys(publicItems);
  if (forbidden) return { ok: false, reason: forbidden };
  const body = publicItems.map((item) => JSON.stringify(item)).join("\n");
  return {
    ok: true,
    format: "jsonl",
    body: publicItems.length === 0 ? "" : `${body}\n`,
    items: publicItems,
  };
}
