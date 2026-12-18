import type { Context } from "probot";
import { loadConfig, type Octokit } from "./config.js";
import { analyze } from "./analyzer/index.js";
import { llmSettings } from "./analyzer/llm.js";
import { fetchContracts, type AuthForRepo } from "./contracts.js";
import { relevantFiles, type ChangedFile } from "./diff.js";
import { conclusionOf, publishCheckRun, renderReport, upsertComment } from "./reporter.js";

/**
 * Everything the pipeline needs, extracted from either a pull_request or a
 * push event. Why this shape: the steps after the webhook do not care which
 * event fired, so the event-specific code stays in index.ts.
 */
export interface Target {
  octokit: Octokit;
  log: Context["log"];
  owner: string;
  repo: string;
  headSha: string;
  /** Lazy so we only call the API once we know the repo opted in. */
  listChangedFiles: () => Promise<ChangedFile[]>;
  pullNumber?: number;
  /** Auth for a multi-repo remote side; without it the event's octokit is used. */
  authFor?: AuthForRepo;
}

export async function runTether(target: Target): Promise<void> {
  const { octokit, log, owner, repo, headSha } = target;

  // 1. Config: no `.tether.yml` means the repo did not opt in, so stay silent.
  let config;
  try {
    config = await loadConfig(octokit, owner, repo, headSha);
  } catch (error) {
    // The repo opted in but the file is broken: say so where the author looks.
    const message = `Invalid .tether.yml: ${(error as Error).message}`;
    await publishCheckRun(octokit, owner, repo, headSha, "failure", "Invalid configuration", message);
    return;
  }
  if (!config) {
    log.debug("No .tether.yml, skipping");
    return;
  }

  // 2. Diff: stop early, without any noise, when no contract path changed.
  const touched = relevantFiles(await target.listChangedFiles(), config, `${owner}/${repo}`);
  if (touched.length === 0) {
    log.debug("No contract file changed, skipping");
    return;
  }

  log.info(`Contract files changed: ${touched.map((f) => f.path).join(", ")}`);

  // 3. Analysis: compare the full contract surface of both sides.
  const contracts = await fetchContracts(octokit, config, { owner, repo, headSha }, target.authFor);
  const analysis = await analyze(contracts, touched, llmSettings());
  log.info(`Tether found ${analysis.issues.length} issue(s)`);

  // 4. Report: Check Run on the commit, plus a single living comment on PRs.
  const report = renderReport(analysis, touched);
  const conclusion = conclusionOf(analysis);
  const title = conclusion === "success" ? "Contracts are consistent" : "Contract mismatch detected";
  await publishCheckRun(octokit, owner, repo, headSha, conclusion, title, report);
  if (target.pullNumber !== undefined) {
    await upsertComment(octokit, owner, repo, target.pullNumber, report);
  }
}
