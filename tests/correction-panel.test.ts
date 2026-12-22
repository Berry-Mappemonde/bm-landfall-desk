import { createRequire } from "node:module";
import React from "react";
import { expect, it, vi } from "vitest";
import { propose } from "../src/domain/correction";

// Use the renderer shipped with this pinned UI Kit, with no browser or Forge runtime.
const { create, act } = createRequire(require.resolve("@forge/react"))("react-test-renderer");
const { mount, invoke, context } = vi.hoisted(() => ({
  mount: vi.fn(),
  context: { extension: { issue: { id: "42", key: "SAMPLE-42" } } },
  invoke: vi.fn(async () => ({
    result: { status: "ERROR", error: "No landfall assessment" },
    graph: { status: "UNAVAILABLE", reason: "offline" },
    review: { status: "NOT_PRESENT" },
    blueIntelligence: { status: "UNAVAILABLE", reason: "offline" },
  })),
}));
vi.mock("@forge/react", () => ({
  default: { render: mount }, useProductContext: () => context,
  Inline: "Inline", Stack: "Stack", Label: "Label", Heading: "Heading", Spinner: "Spinner",
  Button: "Button", TextArea: "TextArea", Lozenge: "Lozenge", Text: "Text", SectionMessage: "SectionMessage",
}));
vi.mock("@forge/bridge", () => ({ invoke }));

it("previews a local correction without a bridge call and discards it on issue change", async () => {
  await import("../src/frontend/index");
  const app = mount.mock.calls[0][0];
  let panel: ReturnType<typeof create>;
  await act(async () => { panel = create(app); });
  const click = (children: string) => act(() => panel.root.findByProps({ children }).props.onClick());
  const area = () => panel.root.findByProps({ id: "correction-geojson" });
  const paste = (value: string) => act(() => area().props.onChange({ target: { value } }));
  const open = () => click("Preview correction / Aperçu de la correction");
  const text = () => panel.root.findAllByType("Text").flatMap((node: { children: string[] }) => node.children).join("");
  const id = "12345678-1234-4000-8000-123456789abc";
  const geo = JSON.stringify(propose({
    lat: 16.242, lon: -61.5314, vhf: 9, justification: "Check position", source: "Sample",
  }, id, "2026-12-22T01:00:00.000Z"));

  expect(panel.root.findAllByType("TextArea")).toHaveLength(0);
  open();
  paste(geo);
  expect(text()).toContain(id);
  expect(text()).toContain("202.1 m");
  expect(text()).toContain("63.9°");
  paste(geo.replace("NEEDS_REVIEW", "APPROVED"));
  expect(text()).not.toContain(id);
  expect(text()).toContain("Paste the complete");
  click("Clear / Effacer");
  expect(area().props.value).toBe("");
  paste(geo);
  click("Close / Fermer");
  open();
  expect(area().props.value).toBe("");
  paste(geo);
  context.extension.issue = { id: "44", key: "SAMPLE-44" };
  act(() => panel.update(React.cloneElement(app, {}, React.cloneElement(app.props.children))));
  expect(panel.root.findAllByType("TextArea")).toHaveLength(0);
  expect(invoke.mock.calls).toEqual([["loadPanel"]]);
  act(() => panel.unmount());
});
