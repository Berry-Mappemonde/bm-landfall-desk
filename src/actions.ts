import { kvs } from "@forge/kvs";
import { evaluateEmbeddedCase } from "./domain/cases";
import {
  adf,
  asUserClient,
  assertIssueId,
  assertLabel,
  chooseSubtaskType,
  jira,
  listIssueTypes,
} from "./jira";

export interface SubtaskRecord {
  parentIssueId: string;
  issueId: string;
  issueKey: string;
  caseId: string;
  verdict: string;
  idempotencyKey: string;
}

export interface SubtaskResult {
  created: boolean;
  record: SubtaskRecord;
}

/**
 * Creates the recommended subtask once per parent issue and landfall case.
 * Runs as the current user. The idempotency key lives in Forge KVS.
 */
export async function createRecommendedSubtask(input: {
  parentIssueId: string;
  caseId: string;
}): Promise<SubtaskResult> {
  const parentIssueId = assertIssueId(input.parentIssueId);
  const caseId = input.caseId.trim().toLowerCase();
  const assessment = evaluateEmbeddedCase(caseId);
  if (!assessment) {
    throw new Error(`Unknown landfall case: ${caseId}`);
  }

  const idempotencyKey = `bm.landfall.subtask.${parentIssueId}.${assertLabel(caseId)}`;
  const existing = await kvs.get<SubtaskRecord>(idempotencyKey);
  if (existing) {
    return { created: false, record: existing };
  }

  const client = asUserClient();
  const parent = (await jira(client, `/rest/api/3/issue/${parentIssueId}?fields=project,summary`)) as {
    fields?: { project?: { key?: string } };
  };
  const projectKey = parent.fields?.project?.key;
  if (!projectKey) {
    throw new Error("Parent issue has no project key.");
  }

  const subtaskType = chooseSubtaskType(await listIssueTypes(client, projectKey));
  if (!subtaskType) {
    throw new Error(`Project ${projectKey} has no sub-task issue type.`);
  }

  const created = (await jira(client, "/rest/api/3/issue", {
    method: "POST",
    body: {
      fields: {
        project: { key: projectKey },
        parent: { id: parentIssueId },
        issuetype: { id: subtaskType.id },
        summary: `[Landfall ${assessment.verdict}] ${assessment.name}`,
        labels: ["bm-landfall-subtask", `landfall-${caseId}`],
        description: adf(
          `${assessment.recommendedAction} Assessment clock ${assessment.assessmentClock}. Verdict ${assessment.verdict}.`,
        ),
      },
    },
  })) as { id: string; key: string };

  const record: SubtaskRecord = {
    parentIssueId,
    issueId: created.id,
    issueKey: created.key,
    caseId,
    verdict: assessment.verdict,
    idempotencyKey,
  };
  await kvs.set(idempotencyKey, record);
  return { created: true, record };
}
