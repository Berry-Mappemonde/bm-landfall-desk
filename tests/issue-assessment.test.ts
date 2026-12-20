import { describe, expect, it } from "vitest";
import { assessmentDate } from "../src/domain/evaluator";
import { assessIssue, saveEvidence } from "../src/issue-assessment";
import { loadPanel, savePanel } from "../src/panel";
import { runAssessment } from "../src/rovo";
import { doc, fakeJira, issueResponse, propertyResponse } from "./fake-jira";

const NOW = assessmentDate("2026-12-06");

const AJACCIO_LINES = [
  "Stop latitude: 41.9192",
  "Stop longitude: 8.7386",
  "Stop zone MRGID: 5677",
];

const RECORD_LINES = [
  "Record latitude: 41.9263991",
  "Record longitude: 8.7376029",
  "Record zone MRGID: 5677",
  "Record extracted at: 2026-08-26T11:14:21Z",
  "Record validated: yes",
];

describe("assessIssue reads the current issue", () => {
  it("assesses description lines and uses the issue summary as the stop name", async () => {
    const client = fakeJira([
      issueResponse("LAND-1", { summary: "Ajaccio arrival", description: doc(...AJACCIO_LINES.slice(0, 3), ...RECORD_LINES) }),
    ]);
    const result = await assessIssue(client, "land-1", NOW);
    expect(result.status).toBe("ASSESSED");
    if (result.status === "ASSESSED") {
      expect(result.assessment.verdict).toBe("READY");
      expect(result.assessment.caseId).toBe("LAND-1");
      expect(result.assessment.name).toBe("Ajaccio arrival");
      expect(result.origin.stop_lat).toBe("description");
    }
    expect(client.calls.map((call) => call.method)).toEqual(["GET", "GET"]);
    expect(client.calls[0].path).toBe("/rest/api/3/issue/LAND-1?fields=*all&expand=names");
  });

  it("follows an edit of the issue: same key, other record position, other verdict", async () => {
    const lines = (recordLat: string) => [
      ...AJACCIO_LINES.slice(0, 3),
      ...RECORD_LINES.map((line) => (line.startsWith("Record latitude") ? `Record latitude: ${recordLat}` : line)),
    ];
    const read = async (recordLat: string) =>
      assessIssue(fakeJira([issueResponse("LAND-2", { summary: "x", description: doc(...lines(recordLat)) })]), "LAND-2", NOW);
    const near = await read("41.9263991");
    const far = await read("42.0344");
    expect(near.status === "ASSESSED" && near.assessment.verdict).toBe("READY");
    expect(far.status === "ASSESSED" && far.assessment.verdict).toBe("BLOCKED");
  });

  it("lets the saved property win over a custom field, and the custom field over the description", async () => {
    const client = fakeJira([
      issueResponse(
        "LAND-3",
        {
          summary: "x",
          customfield_1: 8.7386,
          description: doc("Stop latitude: 0", "Stop longitude: 0"),
        },
        { customfield_1: "Landfall stop longitude" },
      ),
      propertyResponse("LAND-3", { schema: "s", fields: { stop_lat: "41.9192" } }),
    ]);
    const result = await assessIssue(client, "LAND-3", NOW);
    expect(result.status).toBe("ASSESSED");
    if (result.status === "ASSESSED") {
      expect(result.fields).toMatchObject({ stop_lat: "41.9192", stop_lon: "8.7386" });
      expect(result.origin).toMatchObject({ stop_lat: "property", stop_lon: "field" });
    }
  });

  it("reports incomplete evidence instead of a verdict", async () => {
    const client = fakeJira([issueResponse("LAND-4", { summary: "Nothing here", description: null })]);
    const result = await assessIssue(client, "LAND-4", NOW);
    expect(result.status).toBe("INCOMPLETE");
    if (result.status === "INCOMPLETE") {
      expect(result.problems.map((problem) => problem.field)).toEqual(["stop_lat", "stop_lon"]);
    }
  });

  it("returns an error for an unreadable issue, a bad key, or a property failure", async () => {
    const missing = await assessIssue(fakeJira([]), "LAND-9", NOW);
    expect(missing).toMatchObject({ status: "ERROR" });
    expect(missing.status === "ERROR" && missing.error).toContain("does not exist or you cannot see it");
    const bad = await assessIssue(fakeJira([]), "not a key", NOW);
    expect(bad.status === "ERROR" && bad.error).toContain("issue key");
    const broken = await assessIssue(
      fakeJira([
        issueResponse("LAND-5", { summary: "x" }),
        (call) => (call.path.includes("/properties/") ? { status: 500 } : undefined),
      ]),
      "LAND-5",
      NOW,
    );
    expect(broken.status === "ERROR" && broken.error).toContain("500");
  });
});

describe("saveEvidence and the panel", () => {
  const values = {
    stop_lat: "18.0829",
    stop_lon: "-63.0922",
    stop_zone_mrgid: "8495",
    record_lat: "18.1993278",
    record_lon: "-63.0948151",
    record_zone_mrgid: "8412",
    record_extracted_at: "2026-08-26T10:43:01Z",
    record_validated: "yes",
  };

  it("rejects invalid values and writes nothing", async () => {
    const client = fakeJira([]);
    const saved = await saveEvidence(client, "LAND-6", { ...values, stop_lat: "north" }, NOW);
    expect(saved.ok).toBe(false);
    expect("problems" in saved && saved.problems[0].field).toBe("stop_lat");
    expect(client.calls).toHaveLength(0);
  });

  it("rejects an invalid threshold and writes nothing", async () => {
    const client = fakeJira([]);
    const saved = await saveEvidence(client, "LAND-6", { ...values, review_gap_km: "10" }, NOW);
    expect(saved.ok).toBe(false);
    expect("problems" in saved && saved.problems).toEqual([
      { field: "review_gap_km", message: "Review gap km (10) must be less than Block gap km (5)." },
    ]);
    expect(client.calls).toHaveLength(0);
  });

  it("stores only what was entered as the issue property, then assesses again", async () => {
    let stored: unknown;
    const client = fakeJira([
      (call) => {
        if (call.method === "PUT" && call.path === "/rest/api/3/issue/LAND-6/properties/bm.landfall.evidence") {
          stored = call.body;
          return { status: 200 };
        }
        return undefined;
      },
      issueResponse("LAND-6", { summary: "Marigot arrival" }),
      (call) =>
        call.method === "GET" && call.path.endsWith("/properties/bm.landfall.evidence")
          ? { status: 200, body: { value: stored } }
          : undefined,
    ]);
    const saved = await saveEvidence(client, "LAND-6", values, NOW);
    expect(saved.ok && saved.result.status).toBe("ASSESSED");
    if (saved.ok && saved.result.status === "ASSESSED") {
      expect(saved.result.assessment.verdict).toBe("BLOCKED");
      expect(saved.result.assessment.name).toBe("Marigot arrival");
    }
    expect(stored).toMatchObject({ schema: "bm-landfall-desk/evidence@1", fields: values });
    expect((stored as { fields: Record<string, string> }).fields.stop_name).toBeUndefined();
  });

  it("turns Marigot READY once the record is moved onto the stop and into its zone", async () => {
    const edited = { ...values, record_lat: "18.0829", record_lon: "-63.0922", record_zone_mrgid: "8495" };
    let stored: unknown;
    const client = fakeJira([
      (call) => (call.method === "PUT" ? ((stored = call.body), { status: 200 }) : undefined),
      issueResponse("LAND-6", { summary: "Marigot arrival" }),
      (call) => (call.path.endsWith("/properties/bm.landfall.evidence") ? { body: { value: stored } } : undefined),
    ]);
    const saved = await saveEvidence(client, "LAND-6", edited, NOW);
    expect(saved.ok && saved.result.status === "ASSESSED" && saved.result.assessment.verdict).toBe("READY");
    expect(saved.ok && saved.result.status === "ASSESSED" && saved.result.assessment.gapKmDisplay).toBe("0.0");
  });

  it("loadPanel and savePanel return the form fields, the examples and the verdict", async () => {
    const client = fakeJira([issueResponse("LAND-7", { summary: "x", description: null })]);
    const panel = await loadPanel(client, "LAND-7", NOW);
    expect(panel.result.status).toBe("INCOMPLETE");
    expect(panel.assessmentClock).toBe("2026-12-06");
    expect(panel.examples.map((example) => example.id)).toEqual([
      "ajaccio",
      "marigot",
      "la-rochelle",
      "pointe-a-pitre",
      "fort-de-france",
      "saint-pierre",
      "le-port-reunion",
      "noumea",
      "papeete",
    ]);
    expect(panel.formFields.filter((field) => field.required).map((field) => field.key)).toEqual(["stop_lat", "stop_lon"]);
    expect(panel.formFields.slice(-4)).toEqual([
      { key: "review_gap_km", label: "Review gap km", required: false },
      { key: "block_gap_km", label: "Block gap km", required: false },
      { key: "review_age_days", label: "Review age days", required: false },
      { key: "block_age_days", label: "Block age days", required: false },
    ]);
    expect(panel.defaultThresholds).toEqual({
      review_gap_km: 1,
      block_gap_km: 5,
      review_age_days: 180,
      block_age_days: 365,
    });
    const failed = await savePanel(client, "LAND-7", {}, NOW);
    expect(failed.ok).toBe(false);
    expect(!failed.ok && failed.problems.length).toBeGreaterThan(0);
  });
});

describe("the Rovo action reads the issue, read-only", () => {
  const issue = issueResponse("LAND-8", { summary: "Marigot", description: doc("Stop latitude: 18.0829", "Stop longitude: -63.0922") });

  it("uses the issue named by the model, as a read-only call, with the server clock", async () => {
    const client = fakeJira([issue]);
    const result = (await runAssessment(
      { issueKey: "land-8", context: { jira: { issueKey: "LAND-99" } } },
      { client: () => client, now: () => NOW },
    )) as { readOnly: boolean; status: string; issueKey: string; assessment: { verdict: string; reasons: Array<{ code: string }> }; assessmentClock: string };
    expect(result.readOnly).toBe(true);
    expect(result.status).toBe("ASSESSED");
    expect(result.issueKey).toBe("LAND-8");
    expect(result.assessment.verdict).toBe("NEEDS_REVIEW");
    expect(result.assessment.reasons.map((reason) => reason.code)).toEqual(["NO_OFFICIAL_RECORD"]);
    expect(result.assessmentClock).toBe("2026-12-06");
    expect(client.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("falls back to the issue the user is viewing", async () => {
    const result = (await runAssessment(
      { context: { jira: { issueKey: "LAND-8" } } },
      { client: () => fakeJira([issue]), now: () => NOW },
    )) as { status: string; issueKey: string };
    expect(result).toMatchObject({ status: "ASSESSED", issueKey: "LAND-8" });
  });

  it("ignores a model-supplied date", async () => {
    const result = (await runAssessment(
      { issueKey: "LAND-8", date: "1999-01-01", assessmentClock: "1999-01-01" } as never,
      { client: () => fakeJira([issue]), now: () => NOW },
    )) as { assessmentClock: string };
    expect(result.assessmentClock).toBe("2026-12-06");
  });

  it("says what is missing for incomplete evidence, and asks for an issue when none is given", async () => {
    const incomplete = (await runAssessment(
      { issueKey: "LAND-10" },
      { client: () => fakeJira([issueResponse("LAND-10", { summary: "x" })]), now: () => NOW },
    )) as { status: string; problems: string[]; assessment?: unknown };
    expect(incomplete.status).toBe("INCOMPLETE");
    expect(incomplete.problems[0]).toContain("Stop latitude is missing");
    expect(incomplete.assessment).toBeUndefined();

    const noIssue = (await runAssessment({}, { client: () => fakeJira([]), now: () => NOW })) as { error: string; exampleIds: string[] };
    expect(noIssue.error).toContain("issueKey is required");
    expect(noIssue.exampleIds).toContain("saint-pierre");
    expect(noIssue.exampleIds.slice(0, 2)).toEqual(["ajaccio", "marigot"]);
  });

  it("reports an unreadable issue without throwing", async () => {
    const result = (await runAssessment({ issueKey: "LAND-404" }, { client: () => fakeJira([]), now: () => NOW })) as {
      status: string;
      error: string;
    };
    expect(result.status).toBe("ERROR");
    expect(result.error).toContain("LAND-404");
  });

  it("keeps the examples working off the same logic, without touching Jira", async () => {
    const example = (await runAssessment(
      { caseId: "Marigot" },
      {
        client: () => {
          throw new Error("Jira must not be called for an example");
        },
      },
    )) as { example: boolean; assessmentClock: string; assessment: { verdict: string; gapKmDisplay: string } };
    expect(example.example).toBe(true);
    expect(example.assessmentClock).toBe("2026-12-06");
    expect(example.assessment.verdict).toBe("BLOCKED");
    expect(example.assessment.gapKmDisplay).toBe("12.9");
  });
});
