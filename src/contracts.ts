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

/**
 * Returns an Octokit for the installation that covers `owner/repo`.
 * Why: in multi-repo mode the remote side may belong to another installation
 * (another org, or a repo not selected in this one), which the event's
 * installation token cannot read.
 */
export type AuthForRepo = (owner: string, repo: string) => Promise<Octokit>;

// shortcut: hard cap on files per side to bound API calls and LLM prompt size; make it configurable if real repos hit it.
export const MAX_FILES_PER_SIDE = 50;

/**
 * Fetch the full contract files of both sides, not just the changed ones:
 * a backend change can only be judged against the whole frontend surface.
 */
export async function fetchContracts(
  octokit: Octokit,
  config: TetherConfig,
  origin: Origin,
  authFor?: AuthForRepo,
): Promise<Contracts> {
  const [backend, frontend] = await Promise.all([
    fetchSide(octokit, config.backend, origin, authFor),
    fetchSide(octokit, config.frontend, origin, authFor),
  ]);
  return { backend, frontend };
}

async function fetchSide(octokit: Octokit, side: Side, origin: Origin, authFor?: AuthForRepo): Promise<SourceFile[]> {
  const { client, owner, repo, ref } = await locate(octokit, side, origin, authFor);

  // One recursive tree call lists every path, so we can glob-match locally
  // instead of walking directories with one request each.
  const { data: tree } = await client.rest.git.getTree({ owner, repo, tree_sha: ref, recursive: "true" });
  const paths = tree.tree
    .filter((entry) => entry.type === "blob" && entry.path && matchesAny(entry.path, side.paths))
    .map((entry) => entry.path as string)
    .slice(0, MAX_FILES_PER_SIDE);

  const files = await Promise.all(
    paths.map(async (path) => ({ path, content: (await readFile(client, owner, repo, path, ref)) ?? "" })),
  );
  return files;
}

/**
 * Resolve which repository and commit a side should be read from.
 * - Local side (monorepo, or the multi-repo side that received the event):
 *   the event's head commit, so we see the change under review.
 * - Remote side (multi-repo): its configured `ref`, else its default branch,
 *   which is the version currently deployed against this change, read with
 *   the remote repo's own installation when `authFor` is given.
 */
async function locate(octokit: Octokit, side: Side, origin: Origin, authFor?: AuthForRepo) {
  const local = `${origin.owner}/${origin.repo}`.toLowerCase();
  if (!side.repo || side.repo.toLowerCase() === local) {
    return { client: octokit, owner: origin.owner, repo: origin.repo, ref: origin.headSha };
  }
  const [owner = "", repo = ""] = side.repo.split("/");
  const client = authFor ? await authFor(owner, repo) : octokit;
  const ref = side.ref ?? (await client.rest.repos.get({ owner, repo })).data.default_branch;
  return { client, owner, repo, ref };
}
