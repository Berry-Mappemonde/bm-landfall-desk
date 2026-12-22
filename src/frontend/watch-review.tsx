import React, { useRef, useState } from "react";
import { Button, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Text } from "@forge/react";
import { invoke } from "@forge/bridge";
import type { WatchView } from "../domain/shore-watch-live";

const strings = (items: unknown): items is string[] => Array.isArray(items) && items.length > 0 &&
  items.every(s => typeof s === "string" && s.trim().length > 0);

function validView(view: WatchView, action: string, choice?: string): boolean {
  const replay = action === "shoreWatchReplay";
  if (view?.mode !== (replay ? "DATED_REPLAY" : "LIVE") || !strings([view.signal, view.baseline])
    || !(replay ? strings(view.notes) : view.notes === undefined)
    || !strings(view.sources) || !Array.isArray(view.options) || !view.options.length
    || !view.options.every(o => o && strings([o.id, o.stopover]) && strings(o.reasons)
      && ["READY", "BLOCKED", "NEEDS_REVIEW"].includes(o.verdict)
      && (replay ? o.verdict !== "READY" && o.pricing === null : strings([o.pricing])))) return false;
  const { decision, packet, approvalRevision } = view;
  if (action !== "shoreWatchApprove") {
    return decision?.state === "PENDING" && decision.selectedCandidateId === null && packet === null
      && (approvalRevision === null || (!replay && typeof approvalRevision === "string" && /^[a-f0-9]{64}$/.test(approvalRevision)));
  }
  return decision?.state === "APPROVED" && decision.authority === "captain" && decision.selectedCandidateId === choice
    && approvalRevision === null && !!packet && view.options.some(o => o.id === choice && o.verdict === "READY" && o.stopover === packet.stopover)
    && strings([decision.approvedAt, packet.eta?.start, packet.eta?.end, packet.recheckAt, packet.invalidateOn, packet.rationale])
    && strings(packet.citations) && Array.isArray(packet.waypoints) && packet.waypoints.length >= 2
    && packet.waypoints.every(p => Number.isFinite(p?.lon) && Number.isFinite(p?.lat));
}

export function WatchReview() {
  const [view, setView] = useState<WatchView | null>(null);
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);
  const request = useRef(0);
  function close() {
    request.current++;
    setView(null);
    setNotice("");
    setLoading(false);
    setChoice(null);
  }

  async function load(action: "shoreWatchReplay" | "shoreWatchLive" | "shoreWatchApprove") {
    const selection = action === "shoreWatchApprove" && choice && view?.approvalRevision
      ? { revision: view.approvalRevision, candidateId: choice } : undefined;
    close();
    const id = request.current;
    setLoading(true);
    try {
      const reply = selection ? await invoke(action, selection) : await invoke(action);
      if (request.current !== id) return;
      const failure = reply as { status?: string; reason?: unknown };
      if (failure?.status === "UNAVAILABLE" && typeof failure.reason === "string") {
        setNotice(failure.reason);
      } else if (validView(reply as WatchView, action, selection?.candidateId)) {
        setView(reply as WatchView);
      } else {
        setNotice("The response could not be verified.");
      }
    } catch {
      if (id === request.current) setNotice("The review could not be loaded.");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }

  const packet = view?.packet;
  return (
    <Stack space="space.100">
      <Heading size="small">Shore Watch · Prototype</Heading>
      <Inline space="space.100">
        <Button onClick={() => load("shoreWatchReplay")}>MEAE · Dated replay</Button>
        <Button onClick={() => load("shoreWatchLive")}>Check test backend</Button>
        {view || notice || loading ? <Button onClick={close}>Close review</Button> : null}
      </Inline>
      {loading ? <Spinner label="Checking Shore Watch evidence" /> : null}
      {notice ? <SectionMessage appearance="warning" title="Shore Watch unavailable">
        <Text>{notice} No decision or packet. Open the dated replay separately.</Text>
      </SectionMessage> : null}
      {view ? (
        <Stack space="space.150">
          <SectionMessage appearance="information" title={view.mode === "LIVE" ? "Live test data" : "Dated replay · No live decision"}>
            <Text>{view.signal}</Text>
            {view.notes?.map((note, index) => <Text key={"note-" + index}>{note}</Text>)}
            {view.sources.map((source, index) => <Text key={index}>{source}</Text>)}
          </SectionMessage>
          <Heading size="small">Frozen plan</Heading>
          <Text>{view.baseline}</Text>
          {view.options.map(option => (
            <Stack key={option.id} space="space.050">
              <Inline space="space.100">
                <Heading size="small">{option.stopover}</Heading>
                <Lozenge appearance={option.verdict === "BLOCKED" ? "removed" : option.verdict === "READY" ? "success" : "moved"}>
                  {option.verdict}
                </Lozenge>
              </Inline>
              {option.pricing ? <Text>{option.pricing}</Text> : null}
              {option.reasons.map((reason, index) => <Text key={index}>{reason}</Text>)}
              {view.approvalRevision && option.verdict === "READY"
                ? <Button onClick={() => setChoice(option.id)}>{`Review ${option.stopover}`}</Button> : null}
            </Stack>
          ))}
          <Lozenge appearance={packet ? "success" : "inprogress"}>{view.decision.state}</Lozenge>
          <Text>The captain has final authority. This session neither saves a decision nor sends orders.</Text>
          {choice ? <Inline space="space.100">
            <Button onClick={() => load("shoreWatchApprove")}>
              {`Approve as captain · ${view.options.find(o => o.id === choice)?.stopover}`}
            </Button>
            <Button onClick={() => setChoice(null)}>Cancel</Button>
          </Inline> : null}
          {packet && view.decision.state === "APPROVED" ? (
            <Stack space="space.050">
              <Heading size="small">Decision packet · Session only</Heading>
              <Text>{packet.stopover} · Approved {view.decision.approvedAt}</Text>
              <Text>Waypoints (lon, lat) · {packet.waypoints.map(p => `(${p.lon}, ${p.lat})`).join(" → ")}</Text>
              <Text>ETA {packet.eta.start} – {packet.eta.end}</Text>
              <Text>{packet.rationale}</Text>
              {packet.citations.map((source, index) => <Text key={index}>{source}</Text>)}
              <Text>Re-check by {packet.recheckAt} · {packet.invalidateOn}</Text>
            </Stack>
          ) : null}
        </Stack>
      ) : null}
    </Stack>
  );
}
