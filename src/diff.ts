import { matchesGlob } from "node:path";
import type { Octokit, Side, TetherConfig } from "./config.js";

/** A changed file; `patch` is the unified diff, absent for push events and binary files. */
export interface ChangedFile {
  path: string;
  patch?: string;
}

/**
 * List every file touched by a pull request.
 * Why paginate: the endpoint returns 30 files per page by default, and a
 * contract change hidden on page 2 must not be missed.
 */
export async function getPullRequestFiles(
  octokit: Octokit,
  owner: string,
  repo: string,
  pullNumber: number,
): Promise<ChangedFile[]> {
  const files = await octokit.paginate(octokit.rest.pulls.listFiles, {
    owner,
    repo,
    pull_number: pullNumber,
    per_page: 100,
  });
  // A renamed file touches both its old and its new path.
  return files.flatMap((f) => {
    const file: ChangedFile = f.patch ? { path: f.filename, patch: f.patch } : { path: f.filename };
    return f.previous_filename ? [file, { path: f.previous_filename }] : [file];
  });
}

/**
 * List every file touched by a push, from the webhook payload itself.
 * shortcut: GitHub caps the payload at 2048 commits; switch to the Compare API if pushes get that large.
 */
export function getPushFiles(
  commits: ReadonlyArray<{ added?: string[]; modified?: string[]; removed?: string[] }>,
): ChangedFile[] {
  const files = commits.flatMap((c) => [...(c.added ?? []), ...(c.modified ?? []), ...(c.removed ?? [])]);
  return [...new Set(files)].map((path) => ({ path }));
}

/**
 * Which sides of the contract live in the repository that sent the event.
 * In monorepo mode both do; in multi-repo mode only the side whose `repo`
 * matches, because changes in the other repo are not part of this diff.
 */
export function localSides(config: TetherConfig, fullName: string): Side[] {
  const sides = [config.backend, config.frontend];
  if (config.mode === "monorepo") return sides;
  return sides.filter((side) => side.repo?.toLowerCase() === fullName.toLowerCase());
}

export function matchesAny(file: string, patterns: string[]): boolean {
  return patterns.some((pattern) => matchesGlob(file, pattern));
}

/**
 * The changed files that touch a contract path. An empty result means the
 * event is irrelevant and Tether should stop without posting anything.
 */
export function relevantFiles(changed: ChangedFile[], config: TetherConfig, fullName: string): ChangedFile[] {
  const patterns = localSides(config, fullName).flatMap((side) => side.paths);
  return changed.filter((file) => matchesAny(file.path, patterns));
}
