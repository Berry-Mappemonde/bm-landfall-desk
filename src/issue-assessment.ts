import { assessEvidence } from "./domain/evaluator";
import {
  EVIDENCE_PROPERTY_KEY,
  EVIDENCE_PROPERTY_SCHEMA,
  evidenceToFields,
  fieldsFromDescription,
  fieldsFromIssueFields,
  fieldsFromProperty,
  fieldsFromRecord,
  mergeFieldSources,
  parseEvidence,
  type EvidenceFieldKey,
  type EvidenceFields,
  type EvidenceOrigin,
  type EvidenceProblem,
} from "./domain/evidence";
import type { Assessment } from "./domain/types";
import { assertIssueRef, jira, type JiraClient } from "./jira";

export interface IssueSummary {
  id: string;
  key: string;
  summary: string;
  projectKey?: string;
  projectId?: string;
}

export type IssueAssessment =
  | {
      status: "ASSESSED";
      issue: IssueSummary;
      assessment: Assessment;
      fields: EvidenceFields;
      origin: Partial<Record<EvidenceFieldKey, EvidenceOrigin>>;
    }
  | {
      status: "INCOMPLETE";
      issue: IssueSummary;
      problems: EvidenceProblem[];
      fields: EvidenceFields;
      origin: Partial<Record<EvidenceFieldKey, EvidenceOrigin>>;
    }
  | { status: "ERROR"; error: string };

interface IssuePayload {
  id?: string;
  key?: string;
  names?: Record<string, unknown>;
  fields?: Record<string, unknown>;
}

/**
 * Reads the CURRENT issue (as the calling user) and assesses the landfall evidence found on it:
 * summary, description lines, fields whose display name is a known label, and the issue property
 * written by the panel form. Nothing is written.
 *
 * Jira calls: GET /rest/api/3/issue/{issueIdOrKey}?fields=*all&expand=names and
 * GET /rest/api/3/issue/{issueIdOrKey}/properties/bm.landfall.evidence (404 means no property).
 */
export async function assessIssue(client: JiraClient, issueRef: string, now: Date): Promise<IssueAssessment> {
  let ref: string;
  try {
    ref = assertIssueRef(issueRef);
  } catch (error) {
    return { status: "ERROR", error: error instanceof Error ? error.message : "Invalid issue." };
  }

  const issueResponse = await client.request(
    `/rest/api/3/issue/${ref}?fields=*all&expand=names`,
  );
  if (!issueResponse.ok || !issueResponse.body || typeof issueResponse.body !== "object") {
    const hint =
      issueResponse.status === 404
        ? "The issue does not exist or you cannot see it."
        : `Jira answered ${issueResponse.status}.`;
    return { status: "ERROR", error: `Could not read issue ${ref}. ${hint}` };
  }
  const payload = issueResponse.body as IssuePayload;
  const summaryField = payload.fields?.summary;
  const issue: IssueSummary = {
    id: String(payload.id ?? ""),
    key: String(payload.key ?? ref),
    summary: typeof summaryField === "string" ? summaryField : "",
    projectKey: (payload.fields?.project as { key?: string } | undefined)?.key,
    projectId: readProjectId(payload.fields?.project),
  };

  const propertyResponse = await client.request(`/rest/api/3/issue/${ref}/properties/${EVIDENCE_PROPERTY_KEY}`);
  if (!propertyResponse.ok && propertyResponse.status !== 404) {
    return {
      status: "ERROR",
      error: `Could not read the ${EVIDENCE_PROPERTY_KEY} property of ${issue.key}. Jira answered ${propertyResponse.status}.`,
    };
  }
  const propertyValue =
    propertyResponse.ok && propertyResponse.body && typeof propertyResponse.body === "object"
      ? (propertyResponse.body as { value?: unknown }).value
      : undefined;

  const merged = mergeFieldSources([
    { origin: "property", fields: fieldsFromProperty(propertyValue) },
    { origin: "field", fields: fieldsFromIssueFields(payload.fields, payload.names) },
    { origin: "description", fields: fieldsFromDescription(payload.fields?.description) },
  ]);

  const parsed = parseEvidence(merged.fields, { stopName: issue.summary || undefined });
  if (!parsed.ok) {
    return { status: "INCOMPLETE", issue, problems: parsed.problems, fields: merged.fields, origin: merged.origin };
  }
  return {
    status: "ASSESSED",
    issue,
    assessment: assessEvidence(parsed.evidence, now, { id: issue.key, name: parsed.evidence.stop.name }),
    fields: merged.fields,
    origin: merged.origin,
  };
}

export type SaveEvidenceResult =
  | { ok: true; result: IssueAssessment }
  | { ok: false; problems: EvidenceProblem[] }
  | { ok: false; error: string };

/**
 * Validates form values, stores them as the issue property (as the calling user, who needs the
 * Edit issues permission), then assesses the issue again. Invalid values are never stored.
 */
export async function saveEvidence(
  client: JiraClient,
  issueRef: string,
  values: Record<string, unknown>,
  now: Date,
): Promise<SaveEvidenceResult> {
  let ref: string;
  try {
    ref = assertIssueRef(issueRef);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Invalid issue." };
  }

  const fields = fieldsFromRecord(values);
  const parsed = parseEvidence(fields);
  if (!parsed.ok) {
    return { ok: false, problems: parsed.problems };
  }

  // Store only what the user entered: a defaulted stop name (the issue summary) or record id stays a default.
  const stored = evidenceToFields(parsed.evidence);
  for (const key of ["stop_name", "record_id", "record_name"] as const) {
    if (fields[key] === undefined) {
      delete stored[key];
    }
  }
  await jira(client, `/rest/api/3/issue/${ref}/properties/${EVIDENCE_PROPERTY_KEY}`, {
    method: "PUT",
    body: { schema: EVIDENCE_PROPERTY_SCHEMA, fields: stored },
  });
  return { ok: true, result: await assessIssue(client, ref, now) };
}

function readProjectId(project: unknown): string | undefined {
  if (!project || typeof project !== "object") {
    return undefined;
  }
  const id = (project as { id?: unknown }).id;
  if (typeof id === "number" && Number.isFinite(id)) {
    return String(id);
  }
  if (typeof id === "string" && /^[0-9]+$/.test(id.trim())) {
    return id.trim();
  }
  return undefined;
}
