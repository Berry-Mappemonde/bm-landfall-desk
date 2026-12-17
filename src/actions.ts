import { kvs } from "@forge/kvs";
import { assessIssue } from "./issue-assessment";
import {
  adf,
  asUserClient,
  assertIssueId,
  assertLabel,
  chooseSubtaskType,
  jira,
  listIssueTypes,
  type JiraClient,
} from "./jira";

export interface SubtaskRecord {
  parentIssueId: string;
  issueId: string;
  issueKey: string;
  verdict: string;
  idempotencyKey: string;
}

export interface SubtaskResult {
  created: boolean;
  record: SubtaskRecord;
}

export interface SubtaskDeps {
  client?: JiraClient;
  store?: {
    get(key: string): Promise<SubtaskRecord | undefined | null>;
    set(key: string, value: SubtaskRecord): Promise<unknown>;
  };
  now?: () => Date;
}

/**
 * Creates the recommended follow-up subtask for the issue the panel is open on.
 * The verdict is recomputed here from the issue, as the current user; nothing is taken from the browser.
 * One subtask per parent issue and verdict, keyed in Forge KVS. A READY verdict has nothing to follow up.
 */
export async function createRecommendedSubtask(
  input: { parentIssueId: string },
  deps: SubtaskDeps = {},
): Promise<SubtaskResult> {
  const parentIssueId = assertIssueId(input.parentIssueId);
  const client = deps.client ?? asUserClient();
  const store = deps.store ?? {
    get: (key: string) => kvs.get<SubtaskRecord>(key),
    set: (key: string, value: SubtaskRecord) => kvs.set(key, value),
  };

  const result = await assessIssue(client, parentIssueId, (deps.now ?? (() => new Date()))());
  if (result.status === "ERROR") {
    throw new Error(result.error);
  }
  if (result.status === "INCOMPLETE") {
    throw new Error("The landfall evidence on this issue is incomplete. Complete it before creating a subtask.");
  }
  const { assessment, issue } = result;
  if (assessment.verdict === "READY") {
    throw new Error("The verdict is READY. There is nothing to follow up.");
  }

  const idempotencyKey = `bm.landfall.subtask.${parentIssueId}.${assertLabel(
    assessment.verdict.toLowerCase().replace(/_/g, "-"),
  )}`;
  const existing = await store.get(idempotencyKey);
  if (existing) {
    return { created: false, record: existing };
  }

  const projectKey = issue.projectKey;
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
        labels: ["bm-landfall-subtask", `landfall-${assessment.verdict.toLowerCase().replace(/_/g, "-")}`],
        description: adf(
          `${assessment.recommendedAction} Assessment clock ${assessment.assessmentClock}. Verdict ${assessment.verdict}. Parent ${issue.key}.`,
        ),
      },
    },
  })) as { id: string; key: string };

  const record: SubtaskRecord = {
    parentIssueId,
    issueId: created.id,
    issueKey: created.key,
    verdict: assessment.verdict,
    idempotencyKey,
  };
  await store.set(idempotencyKey, record);
  return { created: true, record };
}
