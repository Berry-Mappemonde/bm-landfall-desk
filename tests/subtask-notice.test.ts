import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

interface SubtaskNoticeResponse {
  created?: boolean;
  record?: { issueKey: string };
  createdRecords?: Array<{ issueKey: string }>;
  existingRecords?: Array<{ issueKey: string }>;
}

function loadPanelNotice(): (response: SubtaskNoticeResponse) => string {
  const frontend = readFileSync("src/frontend/index.tsx", "utf8");
  const start = frontend.indexOf("function subtaskKeys(");
  const end = frontend.indexOf("const App = () => {");
  if (start < 0 || end < 0 || end <= start) {
    throw new Error("The panel notice helpers are missing from src/frontend/index.tsx.");
  }
  const compiled = ts.transpileModule(frontend.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function(`${compiled}; return subtaskNotice;`)() as (response: SubtaskNoticeResponse) => string;
}

describe("panel subtask notice", () => {
  const subtaskNotice = loadPanelNotice();

  it("names both newly created subtasks", () => {
    expect(
      subtaskNotice({
        created: true,
        record: { issueKey: "LAND-21" },
        createdRecords: [{ issueKey: "LAND-21" }, { issueKey: "LAND-22" }],
        existingRecords: [],
      }),
    ).toBe("Subtasks LAND-21 and LAND-22 created.");
  });

  it("does not present a pre-existing verdict subtask as newly created", () => {
    const notice = subtaskNotice({
      created: true,
      record: { issueKey: "LAND-99" },
      createdRecords: [{ issueKey: "LAND-21" }],
      existingRecords: [{ issueKey: "LAND-99" }],
    });
    expect(notice).toBe("Subtask LAND-21 created. Subtask LAND-99 already exists.");
    expect(notice).not.toContain("LAND-99 created");
  });

  it("names both subtasks when they already existed", () => {
    expect(
      subtaskNotice({
        created: false,
        record: { issueKey: "LAND-21" },
        createdRecords: [],
        existingRecords: [{ issueKey: "LAND-21" }, { issueKey: "LAND-22" }],
      }),
    ).toBe("Subtasks LAND-21 and LAND-22 already exist.");
  });
});
