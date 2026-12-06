import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { handler as rovoHandler } from "../src/rovo";

interface Manifest {
  modules: {
    "jira:issuePanel": Array<{ key: string; icon?: string }>;
    action: Array<{ key: string; function: string; actionVerb: string }>;
    "rovo:mcp": Array<{ key: string; name: string; tools: string[] }>;
    "rovo:agent": Array<{
      key: string;
      name: string;
      icon?: string;
      followUpPrompt?: string;
      actions: string[];
    }>;
    function: Array<{ key: string; handler: string }>;
  };
  resources: Array<{ key: string; path: string }>;
  permissions: { scopes: string[] };
  app: { rovo?: { tag: string; description: string; keywords: string[] } };
}

const manifest = parse(readFileSync("manifest.yml", "utf8")) as Manifest;

describe("manifest.yml", () => {
  it("has no duplicate module key (Forge requires one namespace for module keys)", () => {
    const keys = Object.values(manifest.modules).flatMap((list) => list.map((m) => m.key));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("exposes only read-only GET actions through exactly one rovo:mcp module", () => {
    expect(manifest.modules["rovo:mcp"]).toHaveLength(1);
    const mcp = manifest.modules["rovo:mcp"][0];
    expect(mcp.name.length).toBeLessThanOrEqual(30);
    expect(mcp.tools).toEqual(["assess-landfall"]);
    for (const tool of mcp.tools) {
      const action = manifest.modules.action.find((a) => a.key === tool);
      expect(action?.actionVerb).toBe("GET");
      expect(manifest.modules.function.some((f) => f.key === action?.function)).toBe(true);
    }
  });

  it("declares app.rovo within the documented limits", () => {
    const rovo = manifest.app.rovo;
    expect(rovo).toBeDefined();
    expect(rovo!.tag.length).toBeLessThanOrEqual(8);
    expect(rovo!.description.length).toBeLessThanOrEqual(100);
    expect(rovo!.keywords.join("").length).toBeLessThanOrEqual(50);
  });

  it("keeps the agent and the issue panel icons resolvable, and the agent action in the MCP tools", () => {
    const agent = manifest.modules["rovo:agent"][0];
    expect(agent.name.length).toBeLessThanOrEqual(30);
    expect(agent.followUpPrompt).toBeTruthy();
    const panel = manifest.modules["jira:issuePanel"][0];
    for (const icon of [agent.icon, panel.icon]) {
      const match = /^resource:([^;]+);(.+)$/.exec(icon ?? "");
      expect(match).not.toBeNull();
      const resource = manifest.resources.find((r) => r.key === match![1]);
      expect(resource).toBeDefined();
      expect(existsSync(`${resource!.path}/${match![2]}`)).toBe(true);
    }
    expect(agent.actions).toEqual(manifest.modules["rovo:mcp"][0].tools);
  });

  it("requests no scope beyond Jira work and app storage", () => {
    expect([...manifest.permissions.scopes].sort()).toEqual(["read:jira-work", "storage:app", "write:jira-work"]);
  });
});

describe("assess-landfall handler (the rovo:mcp tool)", () => {
  it("returns a read-only verdict for each embedded case", async () => {
    const ajaccio = (await rovoHandler({ caseId: "ajaccio" })) as { readOnly: boolean; assessment: { verdict: string } };
    const marigot = (await rovoHandler({ caseId: "marigot" })) as { readOnly: boolean; assessment: { verdict: string } };
    expect(ajaccio.readOnly).toBe(true);
    expect(ajaccio.assessment.verdict).toBe("READY");
    expect(marigot.assessment.verdict).toBe("BLOCKED");
  });

  it("reports an unknown case without throwing", async () => {
    const result = (await rovoHandler({ caseId: "nowhere" })) as { readOnly: boolean; error: string };
    expect(result.readOnly).toBe(true);
    expect(result.error).toContain("Unknown landfall case");
  });
});
