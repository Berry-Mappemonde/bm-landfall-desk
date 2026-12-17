import { kvs } from "@forge/kvs";
import { MUTED_SENSOR_BADGE, needsHumanVerification } from "./domain/citations";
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
  /** True when this click created at least one subtask. */
  created: boolean;
  record: SubtaskRecord;
  /** True only when this click created the verdict follow-up. */
  verdictCreated: boolean;
  /** True only when this click created the human-verification subtask. */
  verificationCreated: boolean;
  /** Set when a muted sensor has a human-verification subtask, including when it is the only one. */
  verification?: SubtaskRecord;
}

export interface SubtaskDeps {
  client?: JiraClient;
  store?: {
    get(key: string): Promise<SubtaskRecord | undefined | null>;
    set(key: string, value: SubtaskRecord): Promise<unknown>;
  };
  now?: () => Date;
}

interface StoredSubtask {
  parentIssueId: string;
  projectKey: string;
  subtaskTypeId: string;
  idempotencyKey: string;
  summary: string;
  labels: string[];
  description: string;
  verdict: string;
}

async function ensureSubtask(
  client: JiraClient,
  store: NonNullable<SubtaskDeps["store"]>,
  spec: StoredSubtask,
): Promise<{ created: boolean; record: SubtaskRecord }> {
  const existing = await store.get(spec.idempotencyKey);
  if (existing) {
    return { created: false, record: existing };
  }
  const created = (await jira(client, "/rest/api/3/issue", {
    method: "POST",
    body: {
      fields: {
        project: { key: spec.projectKey },
        parent: { id: spec.parentIssueId },
        issuetype: { id: spec.subtaskTypeId },
        summary: spec.summary,
        labels: spec.labels,
        description: adf(spec.description),
      },
    },
  })) as { id: string; key: string };
  const record: SubtaskRecord = {
    parentIssueId: spec.parentIssueId,
    issueId: created.id,
    issueKey: created.key,
    verdict: spec.verdict,
    idempotencyKey: spec.idempotencyKey,
  };
  await store.set(spec.idempotencyKey, record);
  return { created: true, record };
}

/**
 * Creates the recommended follow-up subtask for the issue the panel is open on.
 * The verdict is recomputed here from the issue, as the current user; nothing is taken from the browser.
 * One verdict subtask per parent issue and verdict, keyed in Forge KVS.
 * A READY verdict has nothing to follow up unless the sensor is muted.
 * A sensor reading field with no usable reading also creates one human-verification subtask per parent issue.
 * An issue with no sensor field gets no verification subtask.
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
  const muted = needsHumanVerification(assessment.sensor);
  if (assessment.verdict === "READY" && !muted) {
    throw new Error("The verdict is READY. There is nothing to follow up.");
  }

  const projectKey = issue.projectKey;
  if (!projectKey) {
    throw new Error("Parent issue has no project key.");
  }

  const subtaskType = chooseSubtaskType(await listIssueTypes(client, projectKey));
  if (!subtaskType) {
    throw new Error(`Project ${projectKey} has no sub-task issue type.`);
  }

  const verdictLabel = assertLabel(assessment.verdict.toLowerCase().replace(/_/g, "-"));
  let verdictCreated = false;
  let verdictRecord: SubtaskRecord | undefined;
  if (assessment.verdict !== "READY") {
    const followUp = await ensureSubtask(client, store, {
      parentIssueId,
      projectKey,
      subtaskTypeId: subtaskType.id,
      idempotencyKey: `bm.landfall.subtask.${parentIssueId}.${verdictLabel}`,
      summary: `[Landfall ${assessment.verdict}] ${assessment.name}`,
      labels: ["bm-landfall-subtask", `landfall-${verdictLabel}`],
      description: `${assessment.recommendedAction} Assessment clock ${assessment.assessmentClock}. Verdict ${assessment.verdict}. Parent ${issue.key}.`,
      verdict: assessment.verdict,
    });
    verdictCreated = followUp.created;
    verdictRecord = followUp.record;
  }

  let verificationCreated = false;
  let verification: SubtaskRecord | undefined;
  if (muted) {
    const check = await ensureSubtask(client, store, {
      parentIssueId,
      projectKey,
      subtaskTypeId: subtaskType.id,
      idempotencyKey: `bm.landfall.subtask.${parentIssueId}.${assertLabel("human-verification")}`,
      summary: `[Landfall human verification] ${assessment.name}`,
      labels: ["bm-landfall-subtask", "landfall-human-verification"],
      description: `${MUTED_SENSOR_BADGE}. The Sensor reading field on this issue has no usable reading (a number with a unit, a UTC time and a source), so a person must verify this landfall. Assessment clock ${assessment.assessmentClock}. Verdict ${assessment.verdict}. Parent ${issue.key}.`,
      verdict: "HUMAN_VERIFICATION",
    });
    verificationCreated = check.created;
    verification = check.record;
  }

  const record = verdictRecord ?? verification;
  if (!record) {
    throw new Error("The verdict is READY. There is nothing to follow up.");
  }
  return {
    created: verdictCreated || verificationCreated,
    verdictCreated,
    verificationCreated,
    record,
    ...(verification ? { verification } : {}),
  };
}
