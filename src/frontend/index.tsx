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

  const [reviewNotice, setReviewNotice] = useState<string | null>(null);

  async function onReviewAction(name: string, payload?: Record<string, unknown>): Promise<void> {
    setSaving(true);
    setReviewNotice(null);
    try {
      const expected = panel?.review.status === "ASSESSED" ? panel.review.review : undefined;
      const response = (await invoke(name, { ...payload, expected })) as { panel: PanelState; notice?: string };
      // Only replace the review and its context. Keep the landfall draft and assessment together.
      setPanel((current) => current && ({
        ...current, review: response.panel.review, blueIntelligence: response.panel.blueIntelligence,
      }));
      setReviewNotice(response.notice ?? null);
    } catch {
      setReviewNotice("Unable to verify this change. Reload the review before trying again.");
    } finally {
      setSaving(false);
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

      {reviewNotice ? (
        <SectionMessage appearance="warning" title="Check the current review">
          <Text>{reviewNotice}</Text>
        </SectionMessage>
      ) : null}
      {panel ? (
        <ReviewCard
          panel={panel}
          saving={saving}
          onSample={() => onReviewAction("saveSampleReview")}
          onPrepareToloka={() => onReviewAction("prepareTolokaBatch")}
          onGold={(decision, note) => onReviewAction("recordGoldDecision", { decision, note })}
        />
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
            block threshold. The sensor fields are optional: declare the local sensor as live or
            muted with its last reading time, and a muted (or long-silent) sensor shows the
            "Muted Sensor / Prediction Only" badge. The sensor never changes the verdict.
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
          Sensor{assessment.sensor.name ? ` ${assessment.sensor.name}` : ""}: {assessment.sensor.state}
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
      {assessment.verdict !== "READY" ? (
        <Button appearance="primary" isDisabled={props.pendingSubtask} onClick={() => props.onCreateSubtask()}>
          {props.pendingSubtask ? "Creating…" : "Create the recommended subtask"}
        </Button>
      ) : null}
    </Stack>
  );
};

const ReviewCard = (props: {
  panel: PanelState;
  saving: boolean;
  onSample: () => Promise<void>;
  onPrepareToloka: () => Promise<void>;
  onGold: (decision: "confirmed" | "rejected", note: string) => Promise<void>;
}) => {
  const { review, blueIntelligence } = props.panel;
  const [choice, setChoice] = useState<{
    review: PanelState["review"];
    decision: "confirmed" | "rejected";
    note: string;
  } | null>(null);
  return (
    <Stack space="space.100">
      <Heading size="small">Blue Intelligence review</Heading>
      {review.status === "NOT_PRESENT" ? (
        <Stack space="space.100">
          <Text>
            No doubtful-port review is saved on this issue yet. Load the labelled sample to see the
            Rovo-first, Toloka and Gold loop without private data.
          </Text>
          <Button isDisabled={props.saving} onClick={() => props.onSample()}>
            Load sample Blue Intelligence review
          </Button>
        </Stack>
      ) : null}
      {review.status === "INCOMPLETE" ? (
        <SectionMessage appearance="warning" title="Blue Intelligence review incomplete">
          {review.problems.map((problem) => (
            <Text key={problem}>{problem}</Text>
          ))}
        </SectionMessage>
      ) : null}
      {review.status === "ERROR" ? (
        <SectionMessage appearance="error" title="Blue Intelligence review unavailable">
          <Text>{review.error}</Text>
        </SectionMessage>
      ) : null}
      {review.status === "ASSESSED" ? (
        <Stack space="space.100">
          <Inline space="space.100">
            <Text>{review.review.port.name}</Text>
            <Lozenge appearance="inprogress" isBold>{review.route}</Lozenge>
            {review.review.sample ? <Lozenge appearance="moved" isBold>Sample data</Lozenge> : null}
          </Inline>
          <Text>
            Tier {review.review.tier}. Blue Intelligence: {review.review.biVerdict}.
            {review.review.rovo ? ` Rovo first: ${review.review.rovo.verdict}.` : " Rovo has not read this case yet."}
            {` Agreement: ${review.agreement === null ? "not proven" : review.agreement ? "yes" : "no"}.`}
          </Text>
          {review.review.doubtReasons.map((reason) => (
            <Text key={reason}>Doubt: {reason}</Text>
          ))}
          {review.review.evidence.map((item) => (
            <Text key={item.title}>{item.title}: {item.excerpt}</Text>
          ))}
          {review.review.rovo ? <Text>Rovo rationale: {review.review.rovo.rationale}</Text> : null}
          <Text>Toloka: {review.tolokaStatusLabel}. No campaign is launched and no money is spent by this app.</Text>
          <Text>Gold: {review.review.gold.decision}. Gold is a human decision; Rovo and Toloka never goldify.</Text>
          <Text>{review.recommendedAction}</Text>
          {review.review.gold.decision !== "pending" ? (
            <Stack space="space.100">
              <Text>Recorded {review.review.gold.decidedAt ?? "(time unavailable)"} by {review.review.gold.decidedByRole ?? "reviewer"}.</Text>
              {review.review.gold.note ? <Text>{review.review.gold.note}</Text> : null}
            </Stack>
          ) : choice && choice.review === review ? (
            <Stack space="space.100">
              <SectionMessage appearance="warning" title="Check your decision">
                <Text>Record {choice.decision} for {review.review.port.name}? This panel cannot reverse a recorded decision.</Text>
                {review.review.rovo?.missing.map((item) => <Text key={item}>Still missing: {item}</Text>)}
              </SectionMessage>
              <Label labelFor="decision-note">Why this decision? (optional, 500 characters)</Label>
              <Textfield id="decision-note" value={choice.note}
                onChange={(event) => setChoice({ ...choice, note: event.target.value })} />
              {choice.note.length > 500 ? <Text>Shorten the note by {choice.note.length - 500} characters.</Text> : null}
              <Inline space="space.100">
                <Button appearance="primary" isDisabled={props.saving || choice.note.length > 500}
                  onClick={() => props.onGold(choice.decision, choice.note)}>
                  Record {choice.decision}
                </Button>
                <Button isDisabled={props.saving} onClick={() => setChoice(null)}>Cancel</Button>
              </Inline>
            </Stack>
          ) : (
            <Inline space="space.100">
              {review.review.toloka.status === "not_prepared" ? (
                <Button isDisabled={props.saving} onClick={() => props.onPrepareToloka()}>
                  Prepare Toloka batch (export, no spend)
                </Button>
              ) : null}
              <Button isDisabled={props.saving} onClick={() => setChoice({ review, decision: "confirmed", note: "" })}>
                Confirm Gold
              </Button>
              <Button isDisabled={props.saving} onClick={() => setChoice({ review, decision: "rejected", note: "" })}>
                Reject Gold
              </Button>
            </Inline>
          )}
        </Stack>
      ) : null}
      {blueIntelligence.status === "AVAILABLE" ? (
        <Stack space="space.100">
          <Heading size="small">Nearby ports of entry</Heading>
          <Text>{blueIntelligence.detail}</Text>
          {blueIntelligence.nearbyPorts.length ? (
            <Text>Closest first. Distances are approximate, measured from the rounded query point. Zone comparisons use Marine Regions IDs.</Text>
          ) : <Text>No ports returned within 100 km. This does not rule out an entry point.</Text>}
          {blueIntelligence.excludedRows > 0 ? (
            <Text>Skipped {blueIntelligence.excludedRows} duplicate or unusable results.</Text>
          ) : null}
          {blueIntelligence.nearbyPorts.map((port) => (
            <Stack key={JSON.stringify([port.name, port.lat, port.lon])} space="space.050">
              <Inline space="space.100">
                <Text>{port.name}{port.countryIso2 ? ` (${port.countryIso2})` : ""}</Text>
                <Lozenge appearance={port.zoneMatch === "different" ? "inprogress" : "default"}>
                  {port.zoneMatch === "same" ? "Same zone" : port.zoneMatch === "different" ? "Different zone" : "Zone unverified"}
                </Lozenge>
              </Inline>
              <Text>
                {port.approximateKm < 0.1 ? "Under 0.1" : port.approximateKm.toFixed(1)} km
                {port.mrgid ? ` · MRGID ${port.mrgid}` : ""}
              </Text>
            </Stack>
          ))}
          {blueIntelligence.attribution ? <Text>{blueIntelligence.attribution}</Text> : null}
        </Stack>
      ) : (
        <Text>{blueIntelligence.reason}</Text>
      )}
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
