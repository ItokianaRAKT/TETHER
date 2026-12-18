import type { Context, Probot } from "probot";
import type { Octokit } from "./config.js";
import type { AuthForRepo } from "./contracts.js";
import { getPullRequestFiles, getPushFiles } from "./diff.js";
import { runTether } from "./pipeline.js";

/**
 * Entry point loaded by `probot run`.
 * Probot handles the HTTP server, webhook signature checks and GitHub App
 * authentication; this file only turns each event into a pipeline `Target`.
 */
/**
 * Resolve the installation of a multi-repo remote side, which may live in
 * another org. Fallback: if the app is not installed there (or the lookup
 * fails), read it with the event's token, which still works for public repos
 * and repos of the same installation; the warning says why if that fails too.
 */
function remoteAuth(app: Probot, context: { octokit: Octokit; log: Context["log"] }): AuthForRepo {
  return async (owner, repo) => {
    try {
      const { data } = await (await app.auth()).rest.apps.getRepoInstallation({ owner, repo });
      return (await app.auth(data.id)) as Octokit;
    } catch (error) {
      context.log.warn(`No installation found for ${owner}/${repo} (${(error as Error).message}); using the event's token`);
      return context.octokit;
    }
  };
}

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
      authFor: remoteAuth(app, context),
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
      authFor: remoteAuth(app, context),
    });
  });
};
