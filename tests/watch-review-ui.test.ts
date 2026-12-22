import { createRequire } from "node:module";
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { reviewLive } from "../src/domain/shore-watch-live";
import { replayMeae } from "../src/shore-watch-review";
import { WatchReview } from "../src/frontend/watch-review";

const { create, act } = createRequire(require.resolve("@forge/react"))("react-test-renderer");
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@forge/react", () => ({
  Button: "Button", Heading: "Heading", Inline: "Inline", Lozenge: "Lozenge",
  SectionMessage: "SectionMessage", Spinner: "Spinner", Stack: "Stack", Text: "Text",
}));
vi.mock("@forge/bridge", () => ({ invoke }));
vi.mock("@forge/api", () => ({ getAppContext: () => ({ environmentType: "DEVELOPMENT", moduleKey: "landfall-desk-panel" }) }));

afterEach(() => {
  invoke.mockReset();
});

const hash = (digit: string) => digit.repeat(64);
const revision = hash("b");
const clock = "2026-12-22T18:00:00Z";

function liveView(captain: boolean, approval?: { revision: string; candidateId: string }) {
  const times = { asOf: "2026-12-22T16:00:00Z", fetchedAt: "2026-12-22T17:00:00Z", validUntil: "2026-12-24T00:00:00Z" };
  const source = (host: string, path: string, name: string) => ({
    label: "live" as const, name, attribution: "Test attribution",
    url: `https://${host}${path}`, sha256: hash("a"), ...times,
  });
  return reviewLive({
    schemaVersion: 1,
    lookoutReviewedAt: "2026-12-22T17:30:00Z",
    // Illustrative leg for these synthetic inputs. Not in the official plan.
    baseline: {
      id: "leg-1", planVersion: "pacific-v1", from: "Manta", to: "Buenaventura",
      zones: ["East Sector", "West Sector"],
      eta: { start: "2026-12-23T04:00:00Z", end: "2026-12-23T08:00:00Z" },
      source: source("api.blueintelligence.online", "/v1/plan", "Blue Intelligence plan"),
    },
    signal: {
      kind: "advisory", zone: "East Sector",
      validity: { start: "2026-12-22T16:00:00Z", end: "2026-12-24T00:00:00Z" },
      previous: { level: "Vigilance renforcée", materialText: "Prior advisory text." },
      current: { level: "Formellement déconseillé", materialText: "Updated advisory text." },
      source: {
        ...source("www.diplomatie.gouv.fr", "/fr/information-par-pays/colombie/dernieres-minutes-et-alertes", "MEAE"),
        url: "https://www.diplomatie.gouv.fr/fr/information-par-pays/colombie/dernieres-minutes-et-alertes#dernieres_minutes-11152",
      },
    },
    candidates: [{
      id: "divert", stopover: "Balboa", zone: "West Sector",
      simulation: {
        candidateId: "divert", distanceNm: 180,
        eta: { start: "2026-12-23T06:00:00Z", end: "2026-12-23T10:00:00Z" },
        inputVersion: "sim-v1", planVersion: "pacific-v1",
        waypoints: [{ lon: -79.5, lat: 8.9 }, { lon: -79.56, lat: 8.95 }],
        assumptions: "Recorded exercise assumptions",
        source: source("api.naviguide.fr", "/v1/estimate", "NAVIGUIDE estimate"),
      },
      evidence: {
        candidateId: "divert", level: "Vigilance normale", portOfEntryVerified: true,
        source: source("api.blueintelligence.online", "/v1/port", "Blue Intelligence port"),
      },
    }],
  }, clock, revision, captain, approval);
}

it("replays the dated MEAE notice, reviews a test divert and closes the session", async () => {
  const replay = replayMeae();
  const pending = liveView(true);
  const approved = liveView(true, { revision, candidateId: "divert" });
  invoke.mockResolvedValueOnce(replay).mockResolvedValueOnce(pending).mockResolvedValueOnce(approved);

  let panel: ReturnType<typeof create>;
  await act(async () => { panel = create(React.createElement(WatchReview)); });
  const click = (children: string) => act(async () => {
    await panel.root.findByProps({ children }).props.onClick();
  });
  const text = () => panel.root.findAllByType("Text").flatMap((node: { children: string[] }) => node.children).join("");
  const headings = () => panel.root.findAllByType("Heading").flatMap((node: { children: string[] }) => node.children).join("");
  const buttons = () => panel.root.findAllByType("Button").map((node: { props: { children: string } }) => node.props.children);

  expect(buttons()).toEqual(["MEAE · Dated replay", "Check test backend"]);
  await click("MEAE · Dated replay");
  expect(invoke).toHaveBeenCalledWith("shoreWatchReplay");
  expect(text()).toContain("Le risque d’attentat demeure très élevé.");
  expect(text()).toContain("Crossing the zone does not prove that the notice applies. The lookout must decide.");
  expect(text()).toContain("Check it again before departure.");
  expect(headings()).toContain("Keep the plan: Papeete");
  expect(headings()).toContain("Stop at Balboa");
  expect(panel.root.findAllByType("Lozenge").map((node: { children: string[] }) => node.children.join(""))).toEqual(
    expect.arrayContaining(["BLOCKED", "PENDING"]),
  );
  expect(buttons()).toContain("Close review");

  await click("Check test backend");
  expect(invoke).toHaveBeenCalledWith("shoreWatchLive");
  expect(headings()).toContain("Balboa");
  expect(buttons()).toContain("Review Balboa");
  await click("Review Balboa");
  expect(buttons()).toContain("Approve as captain · Balboa");
  await click("Approve as captain · Balboa");
  expect(invoke).toHaveBeenCalledWith("shoreWatchApprove", { revision, candidateId: "divert" });
  expect(headings()).toContain("Decision packet · Session only");
  expect(text()).toContain("Balboa");

  await click("Close review");
  expect(text()).not.toContain("Decision packet · Session only");
  expect(buttons()).toEqual(["MEAE · Dated replay", "Check test backend"]);
  act(() => panel.unmount());
});

it("refuses a replay without its notes on relevance", async () => {
  invoke.mockResolvedValueOnce({ ...replayMeae(), notes: undefined });
  let panel: ReturnType<typeof create>;
  await act(async () => { panel = create(React.createElement(WatchReview)); });
  await act(async () => {
    await panel.root.findByProps({ children: "MEAE · Dated replay" }).props.onClick();
  });
  const text = panel.root.findAllByType("Text").flatMap((node: { children: string[] }) => node.children).join("");
  expect(text).toContain("The response could not be verified.");
  expect(text).not.toContain("Le risque d’attentat");
  act(() => panel.unmount());
});

it("shows the unavailable warning and never opens a packet", async () => {
  invoke.mockResolvedValueOnce({ status: "UNAVAILABLE", reason: "Live review is restricted to the configured non-production test issue." });
  let panel: ReturnType<typeof create>;
  await act(async () => { panel = create(React.createElement(WatchReview)); });
  await act(async () => {
    await panel.root.findByProps({ children: "Check test backend" }).props.onClick();
  });
  const warning = panel.root.findByType("SectionMessage");
  expect(warning.props).toMatchObject({ appearance: "warning", title: "Shore Watch unavailable" });
  const text = panel.root.findAllByType("Text").flatMap((node: { children: string[] }) => node.children).join("");
  expect(text).toContain("Live review is restricted to the configured non-production test issue.");
  expect(text).toContain("No decision or packet.");
  expect(text).not.toContain("Decision packet");
  act(() => panel.unmount());
});
