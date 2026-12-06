import { kvs } from "@forge/kvs";
import { EMBEDDED_ASSESSMENT_CLOCK, evaluateEmbeddedCases } from "./domain/cases";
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
  assessmentClock: string;
  issues: Array<SeedRecord & { created: boolean }>;
}

/**
 * Creates one Jira issue per embedded landfall case.
 * Running it again returns the existing issues. Uses the app identity, not a user.
 *
 * Invoke with `{ "projectKey": "LAND" }` after the app is installed.
 */
export async function run(event: unknown = {}): Promise<SeedResult> {
  const projectKey = assertProjectKey(readProjectKey(event));
  const client = asAppClient();
  const issueType = chooseStandardType(await listIssueTypes(client, projectKey));
  if (!issueType) {
    throw new Error(`Project ${projectKey} has no standard issue type.`);
  }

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
    const issue = found ?? (await createIssue(projectKey, issueType.id, label, assessment));
    const record: SeedRecord = {
      projectKey,
      caseId: assessment.caseId,
      issueId: issue.id,
      issueKey: issue.key,
    };
    await kvs.set(storageKey, record);
    issues.push({ ...record, created: !found });
  }

  return { projectKey, assessmentClock: EMBEDDED_ASSESSMENT_CLOCK, issues };
}

async function createIssue(
  projectKey: string,
  issueTypeId: string,
  label: string,
  assessment: { caseId: string; name: string; verdict: string; recommendedAction: string },
): Promise<CreatedIssue> {
  const created = (await jira(asAppClient(), "/rest/api/3/issue", {
    method: "POST",
    body: {
      fields: {
        project: { key: projectKey },
        issuetype: { id: issueTypeId },
        summary: `BM-LANDFALL-${assessment.caseId.toUpperCase()} — ${assessment.name}`,
        labels: ["bm-landfall-demo", label],
        description: adf(
          `${assessment.recommendedAction} Verdict ${assessment.verdict}. Assessment clock ${EMBEDDED_ASSESSMENT_CLOCK}. Embedded evidence only; no live external call.`,
        ),
      },
    },
  })) as CreatedIssue;
  return created;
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
