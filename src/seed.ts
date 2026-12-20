import { kvs } from "@forge/kvs";
import { evaluateEmbeddedCases, exampleInputs } from "./domain/cases";
import { EVIDENCE_PROPERTY_KEY, EVIDENCE_PROPERTY_SCHEMA, fieldsToDescriptionLines } from "./domain/evidence";
import {
  adf,
  asAppClient,
  assertLabel,
  assertProjectKey,
  chooseStandardType,
  findLabeledIssue,
  jira,
  listIssueTypes,
  type CreatedIssue,
} from "./jira";

interface SeedRecord {
  projectKey: string;
  caseId: string;
  issueId: string;
  issueKey: string;
}

export interface SeedResult {
  projectKey: string;
  issues: Array<SeedRecord & { created: boolean }>;
}

/**
 * Creates one demo Jira issue per PICO bundle example (Ajaccio, Marigot); the example escales
 * only prefill the panel and answer caseId, they are not seeded. Each issue carries its evidence
 * as description lines and as the `bm.landfall.evidence` issue property, so the panel and the Rovo tool
 * read it like any other issue. Running it again returns the existing issues. Uses the app identity.
 *
 * Invoke with `{ "projectKey": "LAND" }` after the app is installed. This is optional demo data: the
 * app assesses any issue that carries evidence.
 */
export async function run(event: unknown = {}): Promise<SeedResult> {
  const projectKey = assertProjectKey(readProjectKey(event));
  const client = asAppClient();
  const issueType = chooseStandardType(await listIssueTypes(client, projectKey));
  if (!issueType) {
    throw new Error(`Project ${projectKey} has no standard issue type.`);
  }

  const examples = new Map(exampleInputs().map((example) => [example.id, example]));
  const issues: SeedResult["issues"] = [];
  for (const assessment of evaluateEmbeddedCases()) {
    const label = assertLabel(`landfall-${assessment.caseId}`);
    const storageKey = `bm.landfall.seed.${projectKey}.${label}`;
    const stored = await kvs.get<SeedRecord>(storageKey);
    if (stored) {
      issues.push({ ...stored, created: false });
      continue;
    }

    const found = await findLabeledIssue(client, projectKey, label);
    const example = examples.get(assessment.caseId);
    if (!example) {
      throw new Error(`No example evidence for ${assessment.caseId}.`);
    }
    const issue = found ?? (await createIssue(projectKey, issueType.id, label, assessment.name, example.fields));
    const record: SeedRecord = {
      projectKey,
      caseId: assessment.caseId,
      issueId: issue.id,
      issueKey: issue.key,
    };
    await kvs.set(storageKey, record);
    issues.push({ ...record, created: !found });
  }

  return { projectKey, issues };
}

async function createIssue(
  projectKey: string,
  issueTypeId: string,
  label: string,
  name: string,
  fields: Record<string, string | undefined>,
): Promise<CreatedIssue> {
  const client = asAppClient();
  const created = (await jira(client, "/rest/api/3/issue", {
    method: "POST",
    body: {
      fields: {
        project: { key: projectKey },
        issuetype: { id: issueTypeId },
        summary: `BM-LANDFALL-${label.replace(/^landfall-/, "").toUpperCase()} — ${name}`,
        labels: ["bm-landfall-demo", label],
        description: adfLines(
          "Example landfall evidence. The Landfall Desk panel reads these lines and the stored issue property.",
          fieldsToDescriptionLines(fields),
        ),
      },
    },
  })) as CreatedIssue;
  await jira(client, `/rest/api/3/issue/${created.id}/properties/${EVIDENCE_PROPERTY_KEY}`, {
    method: "PUT",
    body: { schema: EVIDENCE_PROPERTY_SCHEMA, fields },
  });
  return created;
}

/** ADF with an intro paragraph and one paragraph per `Label: value` line. */
function adfLines(intro: string, lines: string[]): ReturnType<typeof adf> {
  const base = adf(intro);
  base.content.push(
    ...lines.map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })),
  );
  return base;
}

function readProjectKey(event: unknown): string {
  if (!event || typeof event !== "object") {
    throw new Error("projectKey is required.");
  }
  const record = event as { projectKey?: unknown; payload?: { projectKey?: unknown } };
  const value = record.payload?.projectKey ?? record.projectKey;
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("projectKey is required.");
  }
  return value;
}
