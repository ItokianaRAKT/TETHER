import { readFile, type Octokit, type Side, type TetherConfig } from "./config.js";
import { matchesAny } from "./diff.js";

export interface SourceFile {
  path: string;
  content: string;
}

export interface Contracts {
  backend: SourceFile[];
  frontend: SourceFile[];
}

/** Where the event happened: the local side is read at this commit. */
export interface Origin {
  owner: string;
  repo: string;
  headSha: string;
}

// shortcut: hard cap on files per side to bound API calls and LLM prompt size; make it configurable if real repos hit it.
export const MAX_FILES_PER_SIDE = 50;

/**
 * Fetch the full contract files of both sides, not just the changed ones:
 * a backend change can only be judged against the whole frontend surface.
 */
export async function fetchContracts(octokit: Octokit, config: TetherConfig, origin: Origin): Promise<Contracts> {
  const [backend, frontend] = await Promise.all([
    fetchSide(octokit, config.backend, origin),
    fetchSide(octokit, config.frontend, origin),
  ]);
  return { backend, frontend };
}

async function fetchSide(octokit: Octokit, side: Side, origin: Origin): Promise<SourceFile[]> {
  const { owner, repo, ref } = await locate(octokit, side, origin);

  // One recursive tree call lists every path, so we can glob-match locally
  // instead of walking directories with one request each.
  const { data: tree } = await octokit.rest.git.getTree({ owner, repo, tree_sha: ref, recursive: "true" });
  const paths = tree.tree
    .filter((entry) => entry.type === "blob" && entry.path && matchesAny(entry.path, side.paths))
    .map((entry) => entry.path as string)
    .slice(0, MAX_FILES_PER_SIDE);

  const files = await Promise.all(
    paths.map(async (path) => ({ path, content: (await readFile(octokit, owner, repo, path, ref)) ?? "" })),
  );
  return files;
}

/**
 * Resolve which repository and commit a side should be read from.
 * - Local side (monorepo, or the multi-repo side that received the event):
 *   the event's head commit, so we see the change under review.
 * - Remote side (multi-repo): its configured `ref`, else its default branch,
 *   which is the version currently deployed against this change.
 */
async function locate(octokit: Octokit, side: Side, origin: Origin) {
  const local = `${origin.owner}/${origin.repo}`.toLowerCase();
  if (!side.repo || side.repo.toLowerCase() === local) {
    return { owner: origin.owner, repo: origin.repo, ref: origin.headSha };
  }
  const [owner = "", repo = ""] = side.repo.split("/");
  const ref = side.ref ?? (await octokit.rest.repos.get({ owner, repo })).data.default_branch;
  return { owner, repo, ref };
}
