import type { Probot } from "probot";
import { getPullRequestFiles, getPushFiles } from "./diff.js";
import { runTether } from "./pipeline.js";

/**
 * Entry point loaded by `probot run`.
 * Probot handles the HTTP server, webhook signature checks and GitHub App
 * authentication; this file only turns each event into a pipeline `Target`.
 */
export default (app: Probot): void => {
  app.on(["pull_request.opened", "pull_request.synchronize", "pull_request.reopened"], async (context) => {
    const { owner, repo } = context.repo();
    const pr = context.payload.pull_request;
    await runTether({
      octokit: context.octokit,
      log: context.log,
      owner,
      repo,
      headSha: pr.head.sha,
      pullNumber: pr.number,
      listChangedFiles: () => getPullRequestFiles(context.octokit, owner, repo, pr.number),
    });
  });

  app.on("push", async (context) => {
    // A deleted branch has nothing to check.
    if (context.payload.deleted) return;
    const { owner, repo } = context.repo();
    await runTether({
      octokit: context.octokit,
      log: context.log,
      owner,
      repo,
      headSha: context.payload.after,
      listChangedFiles: async () => getPushFiles(context.payload.commits),
    });
  });
};
