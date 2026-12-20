import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  TOLOKA_MAX_COST_USD,
  checkTolokaBudget,
  sanitizeTolokaItem,
  serializeTolokaCsv,
  serializeTolokaJsonl,
} from "../src/domain/toloka-format";

const ITEM = {
  item_id: "bm-01",
  name: "Port of Example",
  layer: "poe",
  lat: 41.9192,
  lon: 8.7386,
  evidence_url: "https://example.org/notice",
  evidence_url_2: "https://example.org/notice-en",
  quoted_text: "Official notice, with a comma",
  question: "Is this link the right evidence for this object?",
  confidence_level: "doubtful",
  context_note: "internal hint, never upload",
  correspondance: "gold-key",
  gold_answer: "yes",
  _internal: "secret-row",
};

describe("Toloka v2-beta CSV and JSONL serializers", () => {
  it("strips context_note and internal keys, and keeps evidence_url_2 when present", () => {
    const clean = sanitizeTolokaItem(ITEM);
    expect(clean).toEqual({
      item_id: "bm-01",
      name: "Port of Example",
      layer: "poe",
      lat: "41.9192",
      lon: "8.7386",
      evidence_url: "https://example.org/notice",
      evidence_url_2: "https://example.org/notice-en",
      quoted_text: "Official notice, with a comma",
      question: "Is this link the right evidence for this object?",
      confidence_level: "doubtful",
    });
    expect(JSON.stringify(clean)).not.toContain("context_note");
    expect(JSON.stringify(clean)).not.toContain("gold-key");
    const withoutSecond = sanitizeTolokaItem({ ...ITEM, evidence_url_2: "  " });
    expect(withoutSecond.evidence_url_2).toBeUndefined();
  });

  it("writes CSV with a comma delimiter, a header, quoted text, and no TSV", () => {
    const csv = serializeTolokaCsv([ITEM, { ...ITEM, item_id: "bm-02", evidence_url_2: "" }], 50);
    expect(csv.ok).toBe(true);
    if (!csv.ok) return;
    expect(csv.format).toBe("csv");
    expect(csv.body.startsWith("item_id,name,layer,lat,lon,evidence_url,evidence_url_2,")).toBe(true);
    expect(csv.body).toContain('"Official notice, with a comma"');
    expect(csv.body).not.toContain("\t");
    expect(csv.body).not.toContain("context_note");
    expect(csv.body).not.toContain("internal hint");
    expect(csv.body).not.toContain("gold-key");
    const lines = csv.body.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[2].split(",").length).toBeGreaterThan(8);
  });

  it("writes JSONL as one public object per line, omitting empty evidence_url_2", () => {
    const jsonl = serializeTolokaJsonl(
      [ITEM, { ...ITEM, item_id: "bm-02", evidence_url_2: undefined, context_note: "drop me" }],
      49.23,
    );
    expect(jsonl.ok).toBe(true);
    if (!jsonl.ok) return;
    expect(jsonl.format).toBe("jsonl");
    const lines = jsonl.body.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]) as Record<string, unknown>;
    const second = JSON.parse(lines[1]) as Record<string, unknown>;
    expect(first.evidence_url_2).toBe("https://example.org/notice-en");
    expect(second.evidence_url_2).toBeUndefined();
    expect(first).not.toHaveProperty("context_note");
    expect(second).not.toHaveProperty("context_note");
    expect(jsonl.body).not.toContain("drop me");
    expect(jsonl.body.includes("\t")).toBe(false);
  });

  it("refuses a budget above 50.00 and accepts 50.00", () => {
    expect(TOLOKA_MAX_COST_USD).toBe(50);
    expect(checkTolokaBudget(50)).toEqual({ ok: true, maxCostUsd: 50 });
    expect(checkTolokaBudget(50.0)).toEqual({ ok: true, maxCostUsd: 50 });
    expect(checkTolokaBudget(50.01).ok).toBe(false);
    expect(checkTolokaBudget(50.01)).toMatchObject({ reason: expect.stringContaining("50.00") });
    expect(serializeTolokaCsv([ITEM], 50.01).ok).toBe(false);
    expect(serializeTolokaJsonl([ITEM], 51).ok).toBe(false);
    expect(serializeTolokaCsv([ITEM], 50).ok).toBe(true);
    expect(serializeTolokaCsv([ITEM], undefined).ok).toBe(false);
    expect(serializeTolokaJsonl([ITEM], undefined).ok).toBe(false);
    expect(checkTolokaBudget("50").ok).toBe(false);
    expect(checkTolokaBudget(Number.NaN).ok).toBe(false);
    expect(checkTolokaBudget(undefined).ok).toBe(false);
  });

  it("stays copyable: no Forge import and no fetch in the domain serializer", () => {
    const text = readFileSync("src/domain/toloka-format.ts", "utf8");
    expect(text).not.toMatch(/@forge\//);
    expect(text).not.toMatch(/\bfetch\s*\(/);
    expect(text).not.toMatch(/delimiter:\s*["']\\t["']|toTsv|serializeTolokaTsv|\.tsv\b/);
    for (const match of text.matchAll(/from\s+["']([^"']+)["']/g)) {
      expect(match[1].startsWith("./") || match[1].startsWith("../data/")).toBe(true);
    }
  });
});
