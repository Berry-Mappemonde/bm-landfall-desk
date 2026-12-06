import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Button,
  Heading,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import type { Assessment, Verdict } from "../domain/types";

interface AssessmentsResponse {
  assessmentClock: string;
  assessments: Assessment[];
  supplementaryContext?: { role: string; items: Array<{ title: string; url: string }> };
}

interface SubtaskResponse {
  ok: boolean;
  created?: boolean;
  error?: string;
  record?: { issueKey: string };
}

const App = () => {
  const context = useProductContext();
  const issue = readIssue(context?.extension);
  const [data, setData] = useState<AssessmentsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingCase, setPendingCase] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke("getAssessments")
      .then((response) => {
        if (!cancelled) {
          setData(response as AssessmentsResponse);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("The assessment could not be loaded.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onCreate(caseId: string): Promise<void> {
    if (!issue?.id) {
      setNotice("Open this panel on a Jira issue to create the subtask.");
      return;
    }
    setPendingCase(caseId);
    setNotice(null);
    try {
      const response = (await invoke("createSubtask", {
        caseId,
        parentIssueId: issue.id,
      })) as SubtaskResponse;
      if (!response.ok) {
        setNotice(response.error ?? "Subtask creation failed.");
      } else if (response.created) {
        setNotice(`Subtask ${response.record?.issueKey ?? ""} created.`);
      } else {
        setNotice(`Subtask ${response.record?.issueKey ?? ""} already exists for this case.`);
      }
    } catch {
      setNotice("Subtask creation failed.");
    } finally {
      setPendingCase(null);
    }
  }

  return (
    <Stack space="space.200">
      <Heading size="medium">Landfall Desk</Heading>
      <Text>
        Embedded evidence only. Assessment clock {data?.assessmentClock ?? "…"}. No live call to a
        maritime API.
      </Text>
      {issue?.key ? <Text>Issue {issue.key}</Text> : null}
      {error ? (
        <SectionMessage appearance="error" title="Assessment unavailable">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      {!data && !error ? <Spinner /> : null}
      {data?.assessments.map((assessment) => (
        <Stack key={assessment.caseId} space="space.100">
          <Heading size="small">{assessment.name}</Heading>
          <Lozenge appearance={lozengeAppearance(assessment.verdict)}>{assessment.verdict}</Lozenge>
          <Text>{assessment.recommendedAction}</Text>
          <Text>
            Gap {assessment.gapKmDisplay === null ? "not computed" : `${assessment.gapKmDisplay} km`}.
            Age {assessment.ageDays === null ? "not computed" : `${assessment.ageDays} days`}. Stop
            MRGID {assessment.stopZoneMrgid}
            {assessment.recordMrgid === null ? "" : `, record MRGID ${assessment.recordMrgid}`}.
          </Text>
          {assessment.reasons.map((reason) => (
            <Text key={reason.code}>
              {reason.code}: {reason.detail}
            </Text>
          ))}
          {assessment.sources.map((source) => (
            <Link key={source.id} href={source.url}>
              {source.title}
            </Link>
          ))}
          <Button
            appearance="primary"
            isDisabled={pendingCase === assessment.caseId || !issue?.id}
            onClick={() => onCreate(assessment.caseId)}
          >
            {pendingCase === assessment.caseId ? "Creating…" : "Create the recommended subtask"}
          </Button>
        </Stack>
      ))}
      {data?.supplementaryContext ? (
        <Stack space="space.100">
          <Heading size="small">Supplementary context</Heading>
          <Text>{data.supplementaryContext.role}</Text>
          {data.supplementaryContext.items.map((item) => (
            <Link key={item.url} href={item.url}>
              {item.title}
            </Link>
          ))}
        </Stack>
      ) : null}
      {notice ? (
        <SectionMessage appearance="warning" title="Subtask">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

function lozengeAppearance(verdict: Verdict): "success" | "inprogress" | "removed" {
  if (verdict === "READY") {
    return "success";
  }
  if (verdict === "NEEDS_REVIEW") {
    return "inprogress";
  }
  return "removed";
}

function readIssue(extension: { [key: string]: unknown } | undefined): { id?: string; key?: string } | undefined {
  const issue = extension?.issue;
  if (!issue || typeof issue !== "object") {
    return undefined;
  }
  const record = issue as { id?: unknown; key?: unknown };
  return {
    id: typeof record.id === "string" || typeof record.id === "number" ? String(record.id) : undefined,
    key: typeof record.key === "string" ? record.key : undefined,
  };
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
