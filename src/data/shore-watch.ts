import type { Candidate, Leg, RiskSignal, Source } from "../domain/shore-watch";

// Recorded inputs for a fictional exercise only. Dates are exercise time.
// Only the quoted level names come from the MEAE legend (2026 report, p. 65).
// https://www.diplomatie.gouv.fr/files/files/fae_rapport_gouvernement_2026.pdf#page=65
export const assessmentClock = "2026-12-21T12:00:00Z";

function illustrative(name: string, asOf: string, validUntil: string): Source {
  return { name, label: "illustrative", asOf, validUntil };
}

export const leg: Leg = {
  id: "exercise-leg-07",
  planVersion: "exercise-plan-v3",
  from: "Sample Bay",
  to: "Planned Harbour",
  zones: ["Outer Passage", "East Sector"],
  eta: { start: "2026-12-22T04:00:00Z", end: "2026-12-22T08:00:00Z" },
  source: illustrative("Shore Watch exercise plan", "2026-12-20T10:00:00Z", "2026-12-24T00:00:00Z"),
};

export const advisory: RiskSignal = {
  kind: "advisory",
  zone: "East Sector",
  source: illustrative(
    "MEAE · Conseils aux voyageurs (level wording only, www.diplomatie.gouv.fr)",
    "2026-12-21T10:00:00Z", "2026-12-23T12:00:00Z",
  ),
  validity: { start: "2026-12-21T10:00:00Z", end: "2026-12-23T12:00:00Z" },
  previous: { level: "Vigilance renforcée", materialText: "Exercise scenario before the change." },
  current: { level: "Formellement déconseillé", materialText: "Simulated unrest affects the planned stopover." },
};

export const diversions: readonly Candidate[] = [
  {
    id: "divert-a",
    stopover: "East Quay",
    zone: "East Sector",
    simulation: {
      distanceNm: 76,
      eta: { start: "2026-12-22T02:00:00Z", end: "2026-12-22T06:00:00Z" },
      inputVersion: "exercise-inputs-v2",
      planVersion: "exercise-plan-v3",
      source: illustrative("Recorded exercise input A", "2026-12-21T11:00:00Z", "2026-12-23T00:00:00Z"),
    },
    evidence: {
      level: "Formellement déconseillé",
      portOfEntryVerified: true,
      source: illustrative("Exercise port and zone record A", "2026-12-21T10:30:00Z", "2026-12-23T00:00:00Z"),
    },
  },
  {
    id: "divert-b",
    stopover: "West Haven",
    zone: "West Sector",
    simulation: {
      distanceNm: 112,
      eta: { start: "2026-12-22T08:00:00Z", end: "2026-12-22T14:00:00Z" },
      inputVersion: "exercise-inputs-v2",
      planVersion: "exercise-plan-v3",
      source: illustrative("Recorded exercise input B", "2026-12-21T11:00:00Z", "2026-12-23T00:00:00Z"),
    },
    evidence: {
      level: "Vigilance normale",
      portOfEntryVerified: true,
      source: illustrative("Exercise port and zone record B", "2026-12-18T11:00:00Z", "2026-12-20T11:00:00Z"),
    },
  },
];
