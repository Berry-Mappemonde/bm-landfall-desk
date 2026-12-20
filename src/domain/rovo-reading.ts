import type { BlueIntelligenceReview } from "./review";

type Reading = NonNullable<BlueIntelligenceReview["rovo"]>;
type Result = { ok: true; reading: Reading } | { ok: false; reason: string };
const refuse = (reason: string): Result => ({ ok: false, reason });

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string" && item.trim() !== "");
}

/** Missing evidence must be explicit. A malformed list must never look like clearance. */
export function validateReading(value: unknown, evidence: BlueIntelligenceReview["evidence"]): Result {
  if (!value || typeof value !== "object" || Array.isArray(value)) return refuse("Expected a reading object.");
  const { verdict, rationale, citedEvidence, missing } = value as Record<string, unknown>;
  if (verdict !== "confirmed" && verdict !== "rejected" && verdict !== "doubtful") {
    return refuse("The reading needs a confirmed, rejected or doubtful verdict.");
  }
  if (typeof rationale !== "string" || !rationale.trim()) return refuse("The reading needs a rationale.");
  if (!stringList(missing)) return refuse("Provide missing as a list. Use [] only if nothing is missing.");
  if (!stringList(citedEvidence) || !citedEvidence.length) return refuse("Cite at least one evidence title.");
  const titles = citedEvidence.map(title => title.trim());
  if (titles.some(title => evidence.filter(item => item.title === title).length !== 1)) {
    return refuse("Each citation must match exactly one saved evidence title. Check the latest evidence.");
  }
  return {
    ok: true,
    reading: { verdict, rationale: rationale.trim(), citedEvidence: titles, missing: missing.map(item => item.trim()) },
  };
}

/** Human-mediated handoff. The envelope binds a pasted reply to its issue and port.
 * The saved v1 reading has only four fields. A paste cannot attest authorship. */
export function parseReadingReply(input: unknown, issueRef: string, review: BlueIntelligenceReview): Result {
  if (typeof input !== "string" || !input.trim()) return refuse("Paste the Rovo reply as JSON.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    return refuse("Paste the JSON object only, without Markdown or surrounding text.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return refuse("Expected one reply object.");
  const obj = parsed as Record<string, unknown>;
  const fields = ["issueKey", "portId", "verdict", "rationale", "citedEvidence", "missing"];
  if (Object.keys(obj).some(key => !fields.includes(key))) return refuse("The reply contains unexpected fields.");
  if (!issueRef || obj.issueKey !== issueRef || obj.portId !== review.port.id) {
    return refuse("The issue key or port ID does not match this review.");
  }
  return validateReading(obj, review.evidence);
}
