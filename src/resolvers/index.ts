import Resolver from "@forge/resolver";
import { createRecommendedSubtask } from "../actions";
import raw from "../data/landfall_cases.json";
import { EMBEDDED_ASSESSMENT_CLOCK, evaluateEmbeddedCases } from "../domain/cases";

const resolver = new Resolver();

resolver.define("getAssessments", () => ({
  assessmentClock: EMBEDDED_ASSESSMENT_CLOCK,
  assessments: evaluateEmbeddedCases(),
  supplementaryContext: raw.supplementaryContext,
}));

resolver.define("createSubtask", async (request: { payload?: { caseId?: string; parentIssueId?: string } }) => {
  const caseId = request.payload?.caseId ?? "";
  const parentIssueId = request.payload?.parentIssueId ?? "";
  try {
    const result = await createRecommendedSubtask({ parentIssueId, caseId });
    return { ok: true as const, ...result };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Subtask creation failed.";
    return { ok: false as const, error: message };
  }
});

export const handler = resolver.getDefinitions();
