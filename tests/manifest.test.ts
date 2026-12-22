import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { handler as rovoHandler } from "../src/rovo";

interface Manifest {
  modules: {
    "jira:issuePanel": Array<{ key: string; icon?: string }>;
    action: Array<{
      key: string;
      function: string;
      actionVerb: string;
      description?: string;
      inputs?: Record<string, { type: string; required?: boolean }>;
    }>;
    "rovo:mcp": Array<{ key: string; name: string; tools: string[] }>;
    "rovo:agent": Array<{
      key: string;
      name: string;
      prompt?: string;
      conversationStarters?: string[];
      icon?: string;
      followUpPrompt?: string;
      actions: string[];
    }>;
    function: Array<{ key: string; handler: string }>;
  };
  resources: Array<{ key: string; path: string }>;
  permissions: { scopes: string[]; external?: { fetch?: { backend?: Array<{ address: string }> } } };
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
    expect(mcp.tools).toEqual(["assess-landfall", "assess-port"]);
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

  it("declares exact public egress hosts only, with no Toloka egress", () => {
    const hosts = (manifest.permissions.external?.fetch?.backend ?? []).map((entry) => entry.address).sort();
    expect(hosts).toEqual([
      "https://api.blueintelligence.online",
      "https://api.open-meteo.com",
      "https://blueintelligence.online",
      "https://challenges.cloudflare.com",
      "https://marine-api.open-meteo.com",
    ]);
  });

  it("requests Jira work, app storage, and the documented Teamwork Graph read scopes the curated queries need", () => {
    expect([...manifest.permissions.scopes].sort()).toEqual([
      "read:graph:goal:atlassian",
      "read:graph:issue-comment:jira",
      "read:graph:issue:jira",
      "read:graph:page:confluence",
      "read:graph:project:jira",
      "read:graph:team:atlassian",
      "read:graph:user:atlassian",
      "read:jira-work",
      "storage:app",
      "write:jira-work",
    ]);
  });
});

describe("manifest wiring for real issue fields", () => {
  const action = manifest.modules.action.find((a) => a.key === "assess-landfall");

  it("takes an optional issue key (the current issue when omitted) and an optional built-in example", () => {
    expect(action?.inputs?.issueKey).toMatchObject({ type: "string", required: false });
    expect(action?.inputs?.caseId).toMatchObject({ type: "string", required: false });
  });

  it("keeps the action description within the 255 characters the Forge manifest schema allows", () => {
    const description = (action?.description ?? "").replace(/\s+/g, " ").trim();
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(255);
  });

  it("resolves every function handler to an exported function under src/", () => {
    for (const fn of manifest.modules.function) {
      const dot = fn.handler.lastIndexOf(".");
      const file = fn.handler.slice(0, dot);
      const exportName = fn.handler.slice(dot + 1);
      const source = readFileSync(`src/${file}.ts`, "utf8");
      expect(source).toMatch(new RegExp(`export (async function|function|const) ${exportName}\\b`));
    }
  });

  it("makes the agent assess issues, not a fixed pair of cases", () => {
    const agent = manifest.modules["rovo:agent"][0];
    expect(agent.prompt).toContain("issue key");
    expect(agent.prompt).toContain("never pass a date");
    expect(agent.conversationStarters?.join(" ")).not.toMatch(/ajaccio|marigot/i);
  });

  it("keeps backend code out of the panel and its JSON validators", () => {
    const frontend = ["index", "watch-review"].map(file =>
      readFileSync("src/frontend/" + file + ".tsx", "utf8")).join("\n");
    const localImports = [...frontend.matchAll(/^import (type )?[^;]*from "(\.\.?\/[^"]+)";/gm)];
    expect(localImports.length).toBeGreaterThan(0);
    for (const match of localImports) {
      if (["../domain/rovo-reading", "../domain/correction", "./watch-review"].includes(match[2])) continue;
      expect(match[1], match[2]).toBe("type ");
    }
    // Only the correction parser needs a runtime dependency, the pure geodesy helpers.
    for (const file of ["rovo-reading", "correction", "geodesy"]) {
      const source = readFileSync("src/domain/" + file + ".ts", "utf8").replace(/^import type [^;]*;/gm, "");
      const checked = file === "correction"
        ? source.replace(/^import \{[^;}]+\} from "\.\/geodesy";/m, "")
        : source;
      expect(checked, file).not.toMatch(/\b(?:import|require)\b|\bexport\s+[^;]*?\sfrom\s+["']/);
    }
  });

  it("never states a land border between France and the United Kingdom", () => {
    for (const file of ["README.md", "DATA_SOURCES.md", "docs/J1_CHECKLIST.md", "manifest.yml"]) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/fronti[eè]re terrestre|land border[^.]{0,40}(FR|France)[^.]{0,20}(UK|United Kingdom)/i);
      expect(text, file).not.toMatch(/FR\/UK border/i);
    }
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

describe("manifest egress for marine context", () => {
  it("declares exactly the owner-authorized public egress hosts", () => {
    const parsed = parse(readFileSync("manifest.yml", "utf8")) as {
      permissions: { external?: { fetch?: { backend?: Array<{ address: string }> } } };
    };
    const hosts = (parsed.permissions.external?.fetch?.backend ?? []).map((entry) => entry.address);
    expect(hosts).toEqual([
      "https://api.open-meteo.com",
      "https://marine-api.open-meteo.com",
      "https://api.blueintelligence.online",
      "https://blueintelligence.online",
      "https://challenges.cloudflare.com",
    ]);
    expect(hosts.join(" ")).not.toMatch(
      /marineregions\.org|emodnet-bathymetry|noonsite|noforeignland|navily|activecaptain|cruiserswiki|doyle|imray|navoplan/i,
    );
  });
});
