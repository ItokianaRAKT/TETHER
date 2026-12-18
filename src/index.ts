import type { Probot } from "probot";

/**
 * Entry point loaded by `probot run`.
 * Probot handles the HTTP server, webhook signature checks and GitHub App
 * authentication; this function only wires events to our handlers.
 */
export default (app: Probot): void => {
  app.on(["pull_request.opened", "pull_request.synchronize"], async (context) => {
    // Placeholder until the pipeline exists: proves the wiring works end to end.
    context.log.info(`Tether received PR #${context.payload.pull_request.number}`);
  });
};
