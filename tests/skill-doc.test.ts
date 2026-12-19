import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exampleInputs } from "../src/domain/cases";
import { assessmentDate } from "../src/domain/evaluator";
import { fieldsToDescriptionLines } from "../src/domain/evidence";
import { runAssessment } from "../src/rovo";
import { doc, fakeJira, issueResponse } from "./fake-jira";

/** Normalized once, so a Windows CRLF checkout reads the same as LF. */
const skill = readFileSync("SKILL.md", "utf8").replace(/\r\n/g, "\n");
const NOW = assessmentDate("2026-12-06");

/** JSON code blocks of a Markdown text, in order. */
function jsonBlocks(markdown: string = skill): unknown[] {
  return [...markdown.matchAll(/```json\n([\s\S]*?)\n```/g)].flatMap((match) => {
    try {
      return [JSON.parse(match[1])];
    } catch {
      return [];
    }
  });
}

function blockWithStatus(status: string, markdown: string = skill): unknown {
  return jsonBlocks(markdown).find((block) => (block as { status?: string; example?: boolean }).status === status && !(block as { example?: boolean }).example);
}

describe("SKILL.md matches the code", () => {
  it("has YAML front matter with a name and a description", () => {
    const front = /^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n/.exec(skill);
    expect(front?.[1]).toBe("assess-landfall");
    expect(front?.[2].length).toBeGreaterThan(40);
  });

  it("shows the real ASSESSED, INCOMPLETE and ERROR outputs of assess-landfall", async () => {
    const ajaccio = exampleInputs().find((item) => item.id === "ajaccio")!;
    const issue = await runAssessment(
      { issueKey: "LAND-12" },
      {
        client: () =>
          fakeJira([
            issueResponse("LAND-12", {
              summary: "Ajaccio arrival",
              project: { key: "LAND" },
              description: doc(...fieldsToDescriptionLines(ajaccio.fields)),
            }),
          ]),
        now: () => NOW,
      },
    );
    expect(blockWithStatus("ASSESSED")).toEqual(issue);

    const incomplete = await runAssessment(
      { issueKey: "LAND-13" },
      {
        client: () => fakeJira([issueResponse("LAND-13", { summary: "x", project: { key: "LAND" }, description: doc("Record latitude: 41.9") })]),
        now: () => NOW,
      },
    );
    expect(blockWithStatus("INCOMPLETE")).toEqual(incomplete);

    const error = await runAssessment({ issueKey: "LAND-404" }, { client: () => fakeJira([]), now: () => NOW });
    expect(blockWithStatus("ERROR")).toEqual(error);
  });

  it("reads the same from a CRLF checkout as from LF", () => {
    const crlf = skill.replace(/\n/g, "\r\n");
    const normalized = crlf.replace(/\r\n/g, "\n");
    expect(normalized).toBe(skill);
    expect(/^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n/.exec(normalized)?.[1]).toBe("assess-landfall");
    expect(blockWithStatus("ASSESSED", normalized)).toEqual(blockWithStatus("ASSESSED"));
  });

  it("does not describe rules the code no longer has", () => {
    expect(skill).not.toMatch(/port_authority|Muted Sensor|sensorStatus|Sensor reading/);
    expect(skill).not.toMatch(/Official Port Authority/);
  });
});
