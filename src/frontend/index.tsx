import React, { useEffect, useState } from "react";
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Form,
  FormFooter,
  FormSection,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  useForm,
  useProductContext,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import type { Assessment, CitationAuthority, Verdict } from "../domain/types";
import type { PanelState } from "../panel";

type FormValues = Record<string, string>;

/** The rank class in words, so a rank is not read as a list number. */
const AUTHORITY_LABEL: Record<CitationAuthority, string> = {
  public_authority: "Public authority",
  hydrographic_service: "Hydrographic service",
  other: "Other source",
};

interface SaveResponse {
  ok: boolean;
  problems?: string[];
  panel?: PanelState;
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
  const [panel, setPanel] = useState<PanelState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingSubtask, setPendingSubtask] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // The form is re-created (new key) whenever its starting values change: after a load or an example.
  const [seed, setSeed] = useState<{ key: number; values: FormValues }>({ key: 0, values: {} });

  useEffect(() => {
    let cancelled = false;
    // The resolver reads the issue from the Forge request context and calls Jira as the current user.
    invoke("loadPanel")
      .then((response) => {
        if (cancelled) {
          return;
        }
        const state = response as PanelState;
        setPanel(state);
        setSeed({ key: 1, values: fieldsOf(state) });
      })
      .catch(() => {
        if (!cancelled) {
          setError("The issue could not be read.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onRefresh(): Promise<void> {
    if (saving || refreshing || panel?.result.status !== "ASSESSED") return;
    const { issue, fields } = panel.result;
    setRefreshing(true);
    try {
      const response = await invoke<PanelState["liveConditions"]>("refreshConditions", {
        issueId: issue.id,
        lat: fields.stop_lat,
        lon: fields.stop_lon,
      });
      if (!("status" in response)) throw new Error("Missing conditions");
      // Never overwrite a newer assessment or remount the draft evidence form.
      setPanel((current) => current === panel ? { ...panel, liveConditions: response } : current);
    } catch {
      setPanel((current) => current === panel ? {
        ...panel,
        liveConditions: {
          status: "UNAVAILABLE",
          source: panel.liveConditions.source,
          reason: "Could not refresh conditions for the saved stop. Try again.",
        },
      } : current);
    } finally {
      setRefreshing(false);
    }
  }

  async function onSave(values: FormValues): Promise<void> {
    setSaving(true);
    setProblems([]);
    setNotice(null);
    try {
      const response = (await invoke("saveEvidence", { values })) as SaveResponse;
      if (response.ok && response.panel) {
        setPanel(response.panel);
        setNotice("Evidence saved on the issue and assessed again.");
      } else {
        setProblems(response.problems ?? ["The evidence could not be saved."]);
      }
    } catch {
      setProblems(["The evidence could not be saved."]);
    } finally {
      setSaving(false);
    }
  }

  async function onCreateSubtask(): Promise<void> {
    setPendingSubtask(true);
    setNotice(null);
    try {
      const response = (await invoke("createSubtask")) as SubtaskResponse;
      if (!response.ok) {
        setNotice(response.error ?? "Subtask creation failed.");
      } else if (response.created) {
        setNotice(`Subtask ${response.record?.issueKey ?? ""} created.`);
      } else {
        setNotice(`Subtask ${response.record?.issueKey ?? ""} already exists for this verdict.`);
      }
    } catch {
      setNotice("Subtask creation failed.");
    } finally {
      setPendingSubtask(false);
    }
  }

  const result = panel?.result;

  return (
    <Stack space="space.200">
      <Heading size="medium">Landfall Desk</Heading>
      <Text>
        Landfall readiness for {issue?.key ?? "this issue"}, from the evidence on the issue. Assessment
        clock {panel?.assessmentClock ?? "…"} (UTC).
      </Text>
      {error ? (
        <SectionMessage appearance="error" title="Assessment unavailable">
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}
      {!panel && !error ? <Spinner label="Reading the issue" /> : null}

      {result?.status === "ERROR" ? (
        <SectionMessage appearance="error" title="Issue unreadable">
          <Text>{result.error}</Text>
        </SectionMessage>
      ) : null}

      {result?.status === "INCOMPLETE" ? (
        <SectionMessage appearance="warning" title="No verdict yet: the evidence is incomplete">
          {result.problems.map((problem) => (
            <Text key={problem.field}>{problem.message}</Text>
          ))}
          <Text>Complete the form below, or use an example.</Text>
        </SectionMessage>
      ) : null}

      {result?.status === "ASSESSED" ? (
        <AssessmentCard
          assessment={result.assessment}
          origin={result.origin}
          pendingSubtask={pendingSubtask}
          onCreateSubtask={onCreateSubtask}
        />
      ) : null}

      {panel && result?.status === "ASSESSED" ? (
        <Stack space="space.100">
          <LiveConditionsCard live={panel.liveConditions} />
          <Inline space="space.100">
            <Button isDisabled={saving || refreshing} onClick={onRefresh}>
              {refreshing ? "Checking saved stop…" : panel.liveConditions.status === "AVAILABLE"
                ? "Refresh conditions" : "Retry conditions"}
            </Button>
          </Inline>
          <Text>Uses the saved stop. Unsaved edits stay in the form.</Text>
        </Stack>
      ) : null}

      {panel ? <GraphContextCard graph={panel.graph} /> : null}

      {panel && result?.status !== "ERROR" ? (
        <Stack space="space.100">
          <Heading size="small">Landfall evidence</Heading>
          <Text>
            Saved on this issue as the {panel.evidenceProperty} issue property. Without a saved
            property, the panel reads description lines such as "Stop latitude: 41.9192" and fields named
            like the labels below. The four threshold fields are optional: leave one blank to keep its
            default (review gap {panel.defaultThresholds.review_gap_km} km, block gap{" "}
            {panel.defaultThresholds.block_gap_km} km, review age{" "}
            {panel.defaultThresholds.review_age_days} days, block age{" "}
            {panel.defaultThresholds.block_age_days} days). Each review threshold must stay below its
            block threshold. The AIS or live position fields are optional: declare the AIS or live
            position as live or muted with its last reading time, and a muted (or long-silent) AIS
            or live position shows the "Muted AIS or live position / Prediction Only" badge. The
            AIS or live position never changes the verdict.
          </Text>
          <Inline space="space.100">
            {panel.examples.map((example) => (
              <Button
                key={example.id}
                onClick={() => {
                  setProblems([]);
                  setSeed((current) => ({ key: current.key + 1, values: example.fields as FormValues }));
                }}
              >
                Prefill: {example.label}{example.kind === "escale" ? " (example escale)" : ""}
              </Button>
            ))}
          </Inline>
          {problems.length ? (
            <SectionMessage appearance="error" title="Evidence not saved">
              {problems.map((problem) => (
                <Text key={problem}>{problem}</Text>
              ))}
            </SectionMessage>
          ) : null}
          <EvidenceForm key={seed.key} panel={panel} initial={seed.values} saving={saving} onSave={onSave} />
        </Stack>
      ) : null}

      {notice ? (
        <SectionMessage appearance="information" title="Landfall Desk">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

const EvidenceForm = (props: {
  panel: PanelState;
  initial: FormValues;
  saving: boolean;
  onSave: (values: FormValues) => Promise<void>;
}) => {
  const { handleSubmit, register, getFieldId } = useForm<FormValues>({ defaultValues: props.initial });
  return (
    <Form onSubmit={handleSubmit((values: FormValues) => props.onSave(values))}>
      <FormSection>
        {props.panel.formFields.map((field) => (
          <Box key={field.key}>
            <Label labelFor={getFieldId(field.key)}>
              {field.label}
              {field.required ? " *" : ""}
            </Label>
            <Textfield {...register(field.key)} />
          </Box>
        ))}
      </FormSection>
      <FormFooter>
        <ButtonGroup>
          <Button type="submit" appearance="primary" isDisabled={props.saving}>
            {props.saving ? "Saving…" : "Save evidence and assess"}
          </Button>
        </ButtonGroup>
      </FormFooter>
    </Form>
  );
};

const AssessmentCard = (props: {
  assessment: Assessment;
  origin: Record<string, string | undefined>;
  pendingSubtask: boolean;
  onCreateSubtask: () => Promise<void>;
}) => {
  const { assessment } = props;
  const origins = summariseOrigins(props.origin);
  return (
    <Stack space="space.100">
      <Inline space="space.100">
        <Heading size="small">{assessment.name}</Heading>
        <Lozenge appearance={lozengeAppearance(assessment.verdict)} isBold>
          {assessment.verdict}
        </Lozenge>
        {assessment.sensor.badge ? (
          <Lozenge appearance="moved" isBold>
            {assessment.sensor.badge}
          </Lozenge>
        ) : null}
      </Inline>
      {assessment.sensor.declaredState ? (
        <Text>
          AIS or live position{assessment.sensor.name ? ` ${assessment.sensor.name}` : ""}: {assessment.sensor.state}
          {assessment.sensor.lastReadingAt
            ? `, last reading ${assessment.sensor.lastReadingAt}`
            : ", no last reading recorded"}
          . {assessment.sensor.detail}
        </Text>
      ) : null}
      {assessment.gapKmDisplay ? <Text>Gap {assessment.gapKmDisplay} km</Text> : null}
      {assessment.ageDays !== null ? <Text>Record age {assessment.ageDays} days</Text> : null}
      <Text>
        Thresholds used: review gap {assessment.thresholds.review_gap_km} km, block gap{" "}
        {assessment.thresholds.block_gap_km} km, review age {assessment.thresholds.review_age_days}{" "}
        days, block age {assessment.thresholds.block_age_days} days.
      </Text>
      {origins ? <Text>Evidence read from: {origins}.</Text> : null}
      <Text>{assessment.recommendedAction}</Text>
      {assessment.reasons.map((reason) => (
        <Text key={reason.code}>
          {reason.code}: {reason.detail}
        </Text>
      ))}
      {assessment.verdictSource ? (
        <Stack space="space.100">
          <Text>Source used for this verdict</Text>
          <Link href={assessment.verdictSource.url}>
            {`${assessment.verdictSource.title}, official record (${assessment.verdictSource.host})`}
          </Link>
        </Stack>
      ) : null}
      {assessment.citations.length ? (
        <Stack space="space.100">
          <Text>
            Background pages (not used for this verdict). Sorted from the web address only: public-authority host (gov, mil, gouv), then national hydrographic service, then other sources.
          </Text>
          {assessment.citations.map((citation) => (
            <Link key={citation.url} href={citation.url}>
              {`${AUTHORITY_LABEL[citation.authority]} · ${citation.title}`}
            </Link>
          ))}
        </Stack>
      ) : null}
      {assessment.sources.map((source) =>
        source.url && source.url !== assessment.verdictSource?.url ? (
          <Link key={source.id} href={source.url}>
            {source.title}
          </Link>
        ) : (
          <Text key={source.id}>
            {source.title}: {source.detail}
          </Text>
        ),
      )}
      {assessment.verdict !== "READY" || assessment.sensor.muted ? (
        <Button appearance="primary" isDisabled={props.pendingSubtask} onClick={() => props.onCreateSubtask()}>
          {props.pendingSubtask
            ? "Creating…"
            : assessment.sensor.muted && assessment.verdict === "READY"
              ? "Create the human verification subtask"
              : "Create the recommended subtask"}
        </Button>
      ) : null}
    </Stack>
  );
};

const LiveConditionsCard = (props: { live: PanelState["liveConditions"] }) => {
  const { live } = props;
  if (live.status === "UNAVAILABLE") {
    return (
      <SectionMessage appearance="information" title="Live conditions">
        <Text>{live.reason}</Text>
      </SectionMessage>
    );
  }
  return (
    <Stack space="space.100">
      <Heading size="small">Weather model ({live.source})</Heading>
      <Text>
        Forecast for {live.observedAt}. It was {live.ageMinutesAtCheck} min old when checked
        at {live.checkedAt}.
      </Text>
      <Text>
        Wind {live.windSpeedKmh} km/h from {live.windDirectionDeg}°, gusts {live.windGustsKmh}{" "}
        km/h, {live.temperatureC} °C (stop rounded to {live.latitude}, {live.longitude}).
        This forecast does not affect the landfall verdict.
      </Text>
    </Stack>
  );
};

const GraphContextCard = (props: { graph: PanelState["graph"] }) => {
  const { graph } = props;
  if (graph.status === "UNAVAILABLE") {
    return (
      <SectionMessage appearance="information" title="Teamwork Graph">
        <Text>
          Related comments from the Teamwork Graph API are unavailable: {graph.reason} The landfall
          verdict above does not depend on this.
        </Text>
      </SectionMessage>
    );
  }
  if (graph.comments.length === 0) {
    return (
      <SectionMessage appearance="information" title="Teamwork Graph">
        <Text>
          No comments were returned for this work item (none in the last 30 days, or a graph scope
          was not granted). The landfall verdict does not depend on this.
        </Text>
      </SectionMessage>
    );
  }
  return (
    <Stack space="space.100">
      <Heading size="small">Related comments (Teamwork Graph, last 30 days)</Heading>
      <Text>
        Optional context from the Teamwork Graph API, as you. It does not change the landfall verdict.
        {graph.truncated ? " More comments exist than the 25 shown." : ""}
      </Text>
      {graph.comments
        .filter((comment) => comment.deleted !== true)
        .map((comment) =>
          comment.webUrl ? (
            <Link key={comment.id} href={comment.webUrl}>
              {comment.content || comment.createdAt || comment.id}
            </Link>
          ) : (
            <Text key={comment.id}>
              {comment.createdAt ? `${comment.createdAt}: ` : ""}
              {comment.content}
            </Text>
          ),
        )}
    </Stack>
  );
};

function fieldsOf(state: PanelState): FormValues {
  return "fields" in state.result ? ({ ...state.result.fields } as FormValues) : {};
}

function summariseOrigins(origin: Record<string, string | undefined>): string {
  const counts = new Map<string, number>();
  for (const value of Object.values(origin)) {
    if (value) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  const names: Record<string, string> = {
    property: "the saved evidence property",
    field: "issue fields",
    description: "the description",
  };
  return [...counts.entries()].map(([value, count]) => `${count} from ${names[value] ?? value}`).join(", ");
}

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
