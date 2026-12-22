import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import { shoreWatchExample } from "../src/shore-watch-example";

// Exercise the issue panel with the renderer already bundled with the pinned UI Kit.
const { act, create } = createRequire(require.resolve("@forge/react"))("react-test-renderer");
const { mount, invoke } = vi.hoisted(() => ({ mount: vi.fn(), invoke: vi.fn() }));
vi.mock("@forge/bridge", () => ({ invoke }));
vi.mock("@forge/react", () => ({
  default: { render: mount }, useProductContext: () => undefined,
  Button: "Button", Stack: "Stack", Inline: "Inline", Heading: "Heading", Text: "Text",
  Lozenge: "Lozenge", SectionMessage: "SectionMessage", Spinner: "Spinner",
}));

it("opens the read-only replay on request, even when the issue is unavailable", async () => {
  const replay = shoreWatchExample();
  invoke.mockRejectedValueOnce(new Error("Issue unavailable"))
    .mockRejectedValueOnce(new Error("Replay unavailable"))
    .mockResolvedValueOnce(replay);
  await import("../src/frontend/index");
  let panel: ReturnType<typeof create>;
  await act(async () => { panel = create(mount.mock.calls[0][0]); });
  const click = (children: string) => act(async () => {
    await panel.root.findByProps({ children }).props.onClick();
  });
  const content = (type: string) => panel.root.findAllByType(type)
    .flatMap((node: { children: string[] }) => node.children).join("");
  const open = "Shore Watch · Illustrative exercise";
  const close = "Close Shore Watch";

  expect(invoke.mock.calls).toEqual([["loadPanel"]]);
  expect(content("Text")).toContain("The issue could not be read");
  await click(open);
  expect(content("Text")).toContain("Close and reopen");
  expect(content("Lozenge")).toBe("");
  await click(close);
  await click(open);

  const { signal, baseline, decision } = replay.incident;
  expect(content("Heading")).toContain(baseline.planVersion);
  const text = content("Text");
  for (const value of [replay.assessmentClock, signal.source.name, signal.source.asOf,
    signal.current.level, "The captain has final authority"]) {
    expect(text).toContain(value);
  }
  for (const { candidate, verdict, reasons } of replay.candidates) {
    expect(content("Heading")).toContain(candidate.stopover);
    expect(content("Lozenge")).toContain(verdict);
    expect(text).toContain(candidate.simulation.inputVersion);
    for (const reason of reasons) expect(text).toContain(reason.detail);
  }
  expect(content("Lozenge")).toContain(decision.state);
  await click(close);
  expect(content("Lozenge")).toBe("");
  expect(invoke.mock.calls).toEqual([["loadPanel"], ["shoreWatchExample"], ["shoreWatchExample"]]);
  act(() => panel.unmount());
});
