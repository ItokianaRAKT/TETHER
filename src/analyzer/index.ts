import type { Contracts } from "../contracts.js";
import type { ChangedFile } from "../diff.js";
import { compareEndpoints, compareTypes, type Issue } from "./compare.js";
import { extractEndpoints, extractTypes } from "./extract.js";
import { buildPrompt, reviewWithLlm, type LlmSettings } from "./llm.js";

export type { Issue } from "./compare.js";

/** Everything the reporter needs, independent of how it gets published. */
export interface Analysis {
  routes: number;
  calls: number;
  sharedTypes: number;
  issues: Issue[];
  /** Markdown from the LLM, or a note explaining why it is missing. */
  llmReview?: string;
}

/**
 * Run the deterministic checks, then the optional LLM review.
 * Why both: the static pass is fast, free and repeatable, so it alone decides
 * pass/fail; the LLM catches what regexes cannot (renamed fields, type drift).
 */
export async function analyze(
  contracts: Contracts,
  diff: ChangedFile[],
  llm: LlmSettings | null,
  fetchFn: typeof fetch = fetch,
): Promise<Analysis> {
  const routes = contracts.backend.flatMap((f) => extractEndpoints(f.content, f.path));
  const calls = contracts.frontend.flatMap((f) => extractEndpoints(f.content, f.path));
  const types = compareTypes(
    contracts.backend.flatMap((f) => extractTypes(f.content, f.path)),
    contracts.frontend.flatMap((f) => extractTypes(f.content, f.path)),
  );
  const issues = [...compareEndpoints(routes, calls), ...types.issues];
  const analysis: Analysis = { routes: routes.length, calls: calls.length, sharedTypes: types.shared, issues };

  if (llm) {
    try {
      analysis.llmReview = await reviewWithLlm(llm, buildPrompt(diff, contracts, issues), fetchFn);
    } catch (error) {
      // A flaky LLM must never block the static report.
      analysis.llmReview = `_LLM review unavailable: ${(error as Error).message}_`;
    }
  }
  return analysis;
}
