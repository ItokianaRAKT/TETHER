import { parse } from "yaml";
import type { Context } from "probot";

/** Octokit instance already authenticated as the app installation. */
export type Octokit = Context["octokit"];

export const CONFIG_FILE = ".tether.yml";

/**
 * One side of the contract (backend or frontend).
 * `repo` is only set in multi-repo mode; `paths` are glob patterns
 * (e.g. "apps/api/src/routes/**") relative to that repository's root.
 */
export interface Side {
  repo?: string;
  ref?: string;
  paths: string[];
}

export interface TetherConfig {
  mode: "monorepo" | "multi-repo";
  backend: Side;
  frontend: Side;
}

/**
 * Parse and validate the raw YAML.
 * Why validate by hand: the file is user input (a trust boundary), and a few
 * explicit checks give clearer error messages than a schema library would add.
 */
export function parseConfig(text: string): TetherConfig {
  const raw: unknown = parse(text);
  if (!isObject(raw)) throw new Error(`${CONFIG_FILE} must be a YAML mapping`);

  const mode = raw.mode ?? "monorepo";
  if (mode !== "monorepo" && mode !== "multi-repo") {
    throw new Error(`mode must be "monorepo" or "multi-repo", got "${String(mode)}"`);
  }

  const backend = parseSide(raw.backend, "backend", mode);
  const frontend = parseSide(raw.frontend, "frontend", mode);
  return { mode, backend, frontend };
}

function parseSide(value: unknown, name: string, mode: TetherConfig["mode"]): Side {
  if (!isObject(value)) throw new Error(`${name} section is required`);

  const paths = value.paths;
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every((p) => typeof p === "string")) {
    throw new Error(`${name}.paths must be a non-empty list of strings`);
  }

  const side: Side = { paths };
  if (mode === "multi-repo") {
    if (typeof value.repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(value.repo)) {
      throw new Error(`${name}.repo must look like "owner/name" in multi-repo mode`);
    }
    side.repo = value.repo;
  }
  if (value.ref !== undefined) {
    if (typeof value.ref !== "string") throw new Error(`${name}.ref must be a string`);
    side.ref = value.ref;
  }
  return side;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read `.tether.yml` at the root of the repository, at the PR head commit so a
 * PR can change its own config. Returns null when the file does not exist:
 * the repo simply has not opted in, which is not an error.
 */
export async function loadConfig(
  octokit: Octokit,
  owner: string,
  repo: string,
  ref: string,
): Promise<TetherConfig | null> {
  const text = await readFile(octokit, owner, repo, CONFIG_FILE, ref);
  return text === null ? null : parseConfig(text);
}

/** Fetch one file's text through the Contents API; null on 404. */
export async function readFile(
  octokit: Octokit,
  owner: string,
  repo: string,
  path: string,
  ref?: string,
): Promise<string | null> {
  try {
    const { data } = await octokit.rest.repos.getContent({
      owner,
      repo,
      path,
      ...(ref ? { ref } : {}),
      // "raw" returns the file body directly instead of base64 JSON.
      mediaType: { format: "raw" },
    });
    return data as unknown as string;
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}
