import { advisory, assessmentClock, diversions, leg } from "./data/shore-watch";
import { receiveSignal, scoreCandidate } from "./domain/shore-watch";

/** One local replay shared by the issue panel and the explicit assess-landfall sample. */
export function shoreWatchExample() {
  const open = receiveSignal([], leg, advisory);
  const replay = receiveSignal(open, leg, advisory);
  if (replay.length !== 1) throw new Error("Expected one illustrative Shore Watch incident.");
  const incident = replay[0];
  const candidates = diversions.map(candidate => scoreCandidate(incident, candidate, assessmentClock));
  return {
    readOnly: true,
    example: true,
    issueKey: null,
    assessmentClock,
    incident,
    candidates,
    explanation: "Illustrative replay. Two deliveries produced one in-memory incident. " +
      "No live data, Jira ticket or automatic rerouting. The captain retains final authority.",
  } as const;
}

export type ShoreWatchExample = ReturnType<typeof shoreWatchExample>;
