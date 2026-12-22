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
  TextArea,
  useForm,
  useProductContext,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import type { Assessment, CitationAuthority, Verdict } from "../domain/types";
import { parseCorrection } from "../domain/correction";
import { parseReadingReply } from "../domain/rovo-reading";
import type { BlueIntelligenceReview } from "../domain/review";
import type { PanelState } from "../panel";
import type { ShoreWatchExample } from "../shore-watch-example";
import { WatchReview } from "./watch-review";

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
  humanVerification?: { issueKey: string };
  createdRecords?: Array<{ issueKey: string }>;
  existingRecords?: Array<{ issueKey: string }>;
}

function subtaskKeys(records: Array<{ issueKey: string }> | undefined): string {
  return (records ?? []).map((record) => record.issueKey).filter(Boolean).join(" and ");
}

function subtaskNotice(response: SubtaskResponse): string {
  const created = subtaskKeys(response.createdRecords);
  const existing = subtaskKeys(response.existingRecords);
  if (created || existing) {
    const parts: string[] = [];
    if (created) {
      parts.push(`${created.includes(" and ") ? "Subtasks" : "Subtask"} ${created} created.`);
    }
    if (existing) {
      const plural = existing.includes(" and ");
      parts.push(`${plural ? "Subtasks" : "Subtask"} ${existing} already ${plural ? "exist" : "exists"}.`);
    }
    return parts.join(" ");
  }
  if (response.created) {
    return `Subtask ${response.record?.issueKey ?? ""} created.`;
  }
  return `Subtask ${response.record?.issueKey ?? ""} already exists for this verdict.`;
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
      const response = (await invoke("refreshConditions", {
        issueId: issue.id,
        lat: fields.stop_lat,
        lon: fields.stop_lon,
      })) as {
        liveConditions?: PanelState["liveConditions"];
        marineConditions?: PanelState["marineConditions"];
      };
      const liveConditions = response.liveConditions;
      const marineConditions = response.marineConditions;
      if (!liveConditions || !("status" in liveConditions) || !marineConditions) {
        throw new Error("Missing conditions");
      }
      // Never overwrite a newer assessment or remount the draft evidence form.
      setPanel((current) => current === panel ? {
        ...panel,
        liveConditions,
        marineConditions,
      } : current);
    } catch {
      setPanel((current) => current === panel ? {
        ...panel,
        liveConditions: {
          status: "UNAVAILABLE",
          source: panel.liveConditions.source,
          reason: "Could not refresh conditions for the saved stop. Try again.",
        },
        marineConditions: {
          waves: {
            status: "UNAVAILABLE",
            source: panel.marineConditions.waves.source,
            attribution: panel.marineConditions.waves.attribution,
            reason: "Could not refresh marine conditions for the saved stop. Try again.",
          },
          depth: {
            status: "UNAVAILABLE",
            source: panel.marineConditions.depth.source,
            attribution: panel.marineConditions.depth.attribution,
            reason: "Could not refresh marine conditions for the saved stop. Try again.",
          },
          amp: {
            status: "UNAVAILABLE",
            source: panel.marineConditions.amp.source,
            attribution: panel.marineConditions.amp.attribution,
            reason: "Could not refresh marine conditions for the saved stop. Try again.",
          },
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
      } else {
        setNotice(subtaskNotice(response));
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
          <Inline space="space.200" alignBlock="start">
            <LiveConditionsCard live={panel.liveConditions} />
            <MarineConditionsCard marine={panel.marineConditions} />
          </Inline>
          <Inline space="space.100">
            <Button isDisabled={saving || refreshing} onClick={onRefresh}>
              {refreshing ? "Checking saved stop…" : panel.liveConditions.status === "AVAILABLE"
                && panel.marineConditions.waves.status === "AVAILABLE"
                && panel.marineConditions.depth.status === "AVAILABLE"
                && panel.marineConditions.amp.status === "AVAILABLE"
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
          issueRef={issue?.key || issue?.id || ""}
          onReading={(reply) => onReviewAction("saveRovoReading", { reply })}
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
            block threshold. The AIS or live position fields are optional: declare the AIS or live
            position as live or muted with its last reading time, and a muted (or long-silent)
            measurement shows the "Muted Sensor / Prediction Only" badge. The sensor never changes
            the verdict.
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

      {panel ? <WatchReview key={"watch-" + (issue?.key || issue?.id)} /> : null}
      <ShoreWatch key={issue?.key || issue?.id} />
      {panel ? <CorrectionPreview key={"correction-" + (issue?.key || issue?.id)} /> : null}
    </Stack>
  );
};

const CorrectionPreview = () => {
  // Closing the sandbox or switching issues discards the entire local preview.
  const [raw, setRaw] = useState<string | null>(null);
  if (raw === null) {
    return (
      <Inline space="space.100">
        <Button onClick={() => setRaw("")}>Preview correction / Aperçu de la correction</Button>
      </Inline>
    );
  }

  const preview = raw ? parseCorrection(raw) : null;
  const meta = preview?.metadata;
  return (
    <Stack space="space.100">
      <Heading size="small">Cartographic correction / Correction cartographique</Heading>
      <Text>
        Sandbox with fictional data. No issue link, submission or verdict change. Origin and PNG are unverified.
      </Text>
      <Text>
        Données fictives. Aucun lien au ticket, envoi ou changement de verdict. Provenance et PNG non vérifiés.
      </Text>
      <Label labelFor="correction-geojson">Paste proposal GeoJSON / Coller la proposition GeoJSON</Label>
      <TextArea id="correction-geojson" value={raw} onChange={(event) => setRaw(event.target.value)} />
      <Inline space="space.100">
        <Button isDisabled={!raw} onClick={() => setRaw("")}>Clear / Effacer</Button>
        <Button onClick={() => setRaw(null)}>Close / Fermer</Button>
      </Inline>
      {preview && meta ? (
        <Stack space="space.100">
          <Inline space="space.100">
            <Lozenge appearance="inprogress">{meta.status}</Lozenge>
            <Text>{meta.proposal_id} · {meta.created_at}</Text>
          </Inline>
          <Text>Feature / Objet · {meta.feature_id} · Base · {meta.base_version}</Text>
          {preview.features.map(({ geometry, properties }, index) => (
            <Text key={index}>
              {index === 0 ? "Before / Avant" : "After / Après"} · {properties.name} ·
              {" "}Lon {geometry.coordinates[0]}° · Lat {geometry.coordinates[1]}° · VHF {properties.vhf ?? "—"}
            </Text>
          ))}
          <Text>
            Shift / Déplacement · {meta.geometry_shift_m} m · Bearing / Relèvement ·{" "}
            {meta.bearing_deg === null ? "—" : `${meta.bearing_deg}°`}
          </Text>
          <Text>Reason / Motif · {meta.justification}</Text>
          <Text>Source · {meta.source_note}</Text>
        </Stack>
      ) : raw ? (
        <SectionMessage appearance="warning" title="Invalid proposal / Proposition invalide">
          <Text>Paste the complete GeoJSON export. Collez l’export GeoJSON complet.</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

// The replay is independent of the current issue. Only opening it calls the read-only resolver.
const ShoreWatch = () => {
  const [view, setView] = useState<"closed" | "loading" | "failed" | ShoreWatchExample>("closed");
  const request = React.useRef(0);

  async function toggle() {
    const id = ++request.current;
    if (view !== "closed") {
      setView("closed");
      return;
    }
    setView("loading");
    try {
      const replay = await invoke<ShoreWatchExample>("shoreWatchExample");
      if (id !== request.current) return;
      if (!replay || !("example" in replay) || replay.example !== true || replay.readOnly !== true || replay.issueKey !== null ||
          !replay.incident?.baseline || !replay.incident.signal || !replay.incident.decision ||
          !replay.candidates?.length || replay.candidates.some(option => !option.reasons?.length)) {
        setView("failed");
        return;
      }
      setView(replay);
    } catch {
      if (id === request.current) setView("failed");
    }
  }

  return (
    <Stack space="space.100">
      <Inline space="space.100">
        <Button onClick={toggle}>{view === "closed" ? "Shore Watch · Illustrative exercise" : "Close Shore Watch"}</Button>
      </Inline>
      {view === "loading" ? <Spinner label="Loading the Shore Watch example" /> : null}
      {view === "failed" ? (
        <SectionMessage appearance="warning" title="Shore Watch example unavailable">
          <Text>Close and reopen the prototype to retry. The issue is unchanged.</Text>
        </SectionMessage>
      ) : null}
      {typeof view === "object" ? <ShoreWatchIncident replay={view} /> : null}
    </Stack>
  );
};

const ShoreWatchIncident = ({ replay }: { replay: ShoreWatchExample }) => {
  const { baseline, signal, decision } = replay.incident;
  const source = (item: typeof signal.source) => `${item.name} · ${item.label} · ${item.asOf}`;
  const windowText = (range: typeof baseline.eta) => `${range.start} to ${range.end}`;
  return (
    <Stack space="space.150">
      <SectionMessage appearance="information" title="Shore Watch · Read-only prototype">
        <Text>Review clock · {replay.assessmentClock}. {replay.explanation}</Text>
      </SectionMessage>
      <Stack space="space.050">
        <Heading size="small">Risk signal · {signal.zone}</Heading>
        <Text>{source(signal.source)}</Text>
        <Text>“{signal.previous.level ?? "Unknown"}” → “{signal.current.level ?? "Unknown"}”</Text>
        <Text>{signal.current.materialText}</Text>
        <Text>Valid {windowText(signal.validity)}</Text>
      </Stack>
      <Stack space="space.050">
        <Heading size="small">Frozen plan · {baseline.planVersion} · {baseline.id}</Heading>
        <Text>{baseline.from} → {baseline.to} · ETA {windowText(baseline.eta)}</Text>
        <Text>{source(baseline.source)}</Text>
      </Stack>
      {replay.candidates.map(({ candidate, verdict, reasons }) => {
        const { simulation, evidence } = candidate;
        return (
          <Stack key={candidate.id} space="space.050">
            <Inline space="space.100">
              <Heading size="small">{candidate.stopover} · {candidate.zone}</Heading>
              <Lozenge appearance={lozengeAppearance(verdict)} isBold>{verdict}</Lozenge>
            </Inline>
            {reasons.map(reason => <Text key={reason.code + reason.detail}>{reason.code} · {reason.detail}</Text>)}
            <Text>{simulation.distanceNm} nautical miles · ETA {windowText(simulation.eta)}</Text>
            <Text>{source(simulation.source)} · Inputs {simulation.inputVersion}</Text>
            <Text>
              “{evidence.level ?? "Unknown"}” · Recorded entry status {evidence.portOfEntryVerified === true
                ? "verified" : evidence.portOfEntryVerified === false ? "unverified" : "unknown"}
            </Text>
            <Text>{source(evidence.source)}</Text>
          </Stack>
        );
      })}
      <Inline space="space.100">
        <Heading size="small">Lookout and captain decision</Heading>
        <Lozenge appearance="inprogress">{decision.state}</Lozenge>
      </Inline>
      <Text>The captain has final authority. No route has been selected or sent.</Text>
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

const ReadingImport = (props: {
  issueRef: string;
  review: BlueIntelligenceReview;
  saving: boolean;
  onSave: (reply: string) => Promise<void>;
}) => {
  const [reply, setReply] = useState("");
  const preview = parseReadingReply(reply, props.issueRef, props.review);
  return (
    <Stack space="space.100">
      <Text>
        Ask the Landfall Desk agent to review {props.issueRef}. Check that its reply is for
        port {props.review.port.id}. Pasting a reply does not verify its author.
      </Text>
      <Label labelFor="rovo-reply">Rovo reply (JSON only)</Label>
      <TextArea id="rovo-reply" value={reply} isDisabled={props.saving}
        onChange={(event) => setReply(event.target.value)} />
      {preview.ok ? (
        <SectionMessage appearance="information" title="Check the reading before saving">
          <Text>{preview.reading.verdict} — {preview.reading.rationale}</Text>
          <Text>Citations: {preview.reading.citedEvidence.join(", ")}</Text>
          <Text>Missing: {preview.reading.missing.join(", ") || "None listed"}</Text>
          <Text>Saving adds the reading to this issue. It does not record Gold or start a campaign.</Text>
        </SectionMessage>
      ) : reply ? <Text>{preview.reason}</Text> : null}
      <Inline space="space.100">
        <Button isDisabled={props.saving || !preview.ok} onClick={() => props.onSave(reply)}>
          Save reviewed reading
        </Button>
        <Button isDisabled={props.saving || !reply} onClick={() => setReply("")}>Clear</Button>
      </Inline>
    </Stack>
  );
};

const ReviewCard = (props: {
  issueRef: string;
  onReading: (reply: string) => Promise<void>;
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
            No doubtful-port review is saved on this issue yet. Load the labelled sample to see why
            missing evidence blocks the review.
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
            {review.review.rovo ? ` Saved reading: ${review.review.rovo.verdict}.` : " No Rovo reading has been saved."}
            {` Agreement: ${review.agreement === null ? "not proven" : review.agreement ? "yes" : "no"}.`}
          </Text>
          {review.review.doubtReasons.map((reason) => (
            <Text key={reason}>Doubt: {reason}</Text>
          ))}
          {review.review.evidence.map((item) => (
            <Text key={item.title}>{item.title}: {item.excerpt}</Text>
          ))}
          {review.review.rovo ? (
            <Stack space="space.050">
              <Text>Saved rationale: {review.review.rovo.rationale}</Text>
              <Text>Citations: {review.review.rovo.citedEvidence.join(", ")}</Text>
            </Stack>
          ) : null}
          <Text>Toloka: {review.tolokaStatusLabel}. No campaign is launched and no money is spent by this app.</Text>
          <Text>Gold: {review.review.gold.decision}. Gold is a human decision; Rovo and Toloka never goldify.</Text>
          <Text>{review.recommendedAction}</Text>
          {review.review.gold.decision !== "pending" ? (
            <Stack space="space.100">
              <Text>Recorded {review.review.gold.decidedAt ?? "(time unavailable)"} by {review.review.gold.decidedByRole ?? "reviewer"}.</Text>
              {review.review.gold.note ? <Text>{review.review.gold.note}</Text> : null}
            </Stack>
          ) : review.route === "ROVO_FIRST" && !review.review.sample && props.issueRef ? (
            <ReadingImport key={JSON.stringify([props.issueRef, review.review])}
              issueRef={props.issueRef} review={review.review} saving={props.saving} onSave={props.onReading} />
          ) : review.route === "TOLOKA_REVIEW" && review.review.toloka.status === "not_prepared" ? (
            <Button isDisabled={props.saving} onClick={() => props.onPrepareToloka()}>
              Prepare Toloka batch (export, no spend)
            </Button>
          ) : review.route !== "READY_FOR_GOLD" ? null : choice && choice.review === review ? (
            <Stack space="space.100">
              <SectionMessage appearance="warning" title="Check your decision">
                <Text>Record {choice.decision} for {review.review.port.name}? This panel cannot reverse a recorded decision.</Text>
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

const MarineConditionsCard = (props: { marine: PanelState["marineConditions"] }) => {
  const { marine } = props;
  const waves = marine.waves;
  const depth = marine.depth;
  const amp = marine.amp;
  const unavailable = [waves, depth, amp].filter((feed) => feed.status === "UNAVAILABLE");
  if (unavailable.length === 3) {
    return (
      <SectionMessage appearance="information" title="Marine conditions">
        <Text>
          {waves.status === "UNAVAILABLE"
            ? waves.reason
            : "Marine conditions are unavailable. The landfall verdict does not depend on marine conditions."}
        </Text>
      </SectionMessage>
    );
  }
  return (
    <Stack space="space.100">
      <Heading size="small">Marine conditions</Heading>
      {waves.status === "AVAILABLE" ? (
        <Stack space="space.050">
          <Text>
            Forecast for {waves.observedAt}. It was {waves.ageMinutesAtCheck} min old when checked
            at {waves.checkedAt}.
          </Text>
          <Text>
            Open-Meteo Marine waves {waves.waveHeightM} m from {waves.waveDirectionDeg}°, period{" "}
            {waves.wavePeriodS} s (stop rounded to {waves.latitude}, {waves.longitude}).
          </Text>
          <Text>{waves.attribution}</Text>
        </Stack>
      ) : (
        <Text>{waves.reason}</Text>
      )}
      {depth.status === "AVAILABLE" ? (
        <Stack space="space.050">
          <Text>
            EMODnet depth {depth.onLand || depth.depthM === null ? "on land" : `${depth.depthM} m`}
            {depth.cached ? " (cached)" : ""}.
          </Text>
          <Text>{depth.attribution}</Text>
        </Stack>
      ) : (
        <Text>{depth.reason}</Text>
      )}
      {amp.status === "AVAILABLE" ? (
        amp.areas.length ? (
          <Stack space="space.050">
            <Text>Nearby ProtectedSeas MPAs:</Text>
            {amp.areas.map((area) => (
              <Text key={area.id}>
                {area.name}
                {area.distanceKm !== undefined ? ` · ${area.distanceKm} km` : ""}
              </Text>
            ))}
            <Text>{amp.attribution}</Text>
          </Stack>
        ) : (
          <Stack space="space.050">
            <Text>No nearby ProtectedSeas MPAs were returned for this stop.</Text>
            <Text>{amp.attribution}</Text>
          </Stack>
        )
      ) : (
        <Text>{amp.reason}</Text>
      )}
      <Text>This marine context does not affect the landfall verdict.</Text>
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
  const comments = graph.comments.filter((comment) => comment.deleted !== true);
  const empty =
    comments.length === 0 &&
    graph.stopovers.length === 0 &&
    graph.pages.length === 0 &&
    graph.teams.length === 0 &&
    graph.goals.length === 0;
  if (empty) {
    return (
      <SectionMessage appearance="information" title="Teamwork Graph">
        <Text>
          No comments, sibling stopovers, linked Confluence pages, team or goal were returned for this
          work item (none linked, or a graph scope was not granted). The landfall verdict does not
          depend on this.
        </Text>
      </SectionMessage>
    );
  }
  return (
    <Stack space="space.100">
      <Heading size="small">Teamwork Graph context</Heading>
      <Text>
        Optional context from the Teamwork Graph API, as you. It does not change the landfall verdict.
      </Text>
      {graph.notes.map((note) => (
        <Text key={note}>{note}</Text>
      ))}
      <Stack space="space.100">
        <Heading size="small">Related comments (last 30 days)</Heading>
        {comments.length === 0 ? (
          <Text>No comments were returned for this work item.</Text>
        ) : (
          comments.map((comment) => {
            const author = comment.authorName ? `${comment.authorName}: ` : "";
            const label = `${author}${comment.content || comment.createdAt || comment.id}`;
            return comment.webUrl ? (
              <Link key={comment.id} href={comment.webUrl}>
                {label}
              </Link>
            ) : (
              <Text key={comment.id}>
                {comment.createdAt ? `${comment.createdAt}: ` : ""}
                {label}
              </Text>
            );
          })
        )}
        {graph.truncated ? <Text>More comments exist than the 25 shown.</Text> : null}
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Other assessed landfalls in this Jira project</Heading>
        {graph.stopovers.length === 0 ? (
          <Text>No other work item in this project had a landfall verdict within the assessment limit.</Text>
        ) : (
          graph.stopovers.map((item) => {
            const verdict = item.verdict ? ` — ${item.verdict}` : "";
            const label = `${item.key || item.id}${item.summary ? `: ${item.summary}` : ""}${verdict}`;
            return item.webUrl ? (
              <Link key={item.id} href={item.webUrl}>
                {label}
              </Link>
            ) : (
              <Text key={item.id}>{label}</Text>
            );
          })
        )}
        {graph.stopoversTruncated ? (
          <Text>Not every project work item was assessed. The graph page or the fleet limit was reached.</Text>
        ) : null}
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Linked Confluence pages</Heading>
        {graph.pages.length === 0 ? (
          <Text>No linked Confluence page was found. Documentary evidence from Confluence is absent.</Text>
        ) : (
          graph.pages.map((page) => {
            const creator = page.creatorName ? ` (created by ${page.creatorName})` : "";
            const label = `${page.title || page.webUrl || page.id}${creator}`;
            return page.webUrl ? (
              <Link key={page.id} href={page.webUrl}>
                {label}
              </Link>
            ) : (
              <Text key={page.id}>{label}</Text>
            );
          })
        )}
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Responsible team</Heading>
        {graph.teams.length === 0 ? (
          <Text>No team is linked to this Jira project.</Text>
        ) : (
          graph.teams.map((team) =>
            team.profileUrl ? (
              <Link key={team.id} href={team.profileUrl}>
                {team.displayName || team.id}
              </Link>
            ) : (
              <Text key={team.id}>{team.displayName || team.id}</Text>
            ),
          )
        )}
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Linked goals</Heading>
        {graph.goals.length === 0 ? (
          <Text>No goal is linked to this work item.</Text>
        ) : (
          graph.goals.map((goal) =>
            goal.url ? (
              <Link key={goal.id} href={goal.url}>
                {goal.name || goal.key || goal.id}
              </Link>
            ) : (
              <Text key={goal.id}>{goal.name || goal.key || goal.id}</Text>
            ),
          )
        )}
      </Stack>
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
