import { generateKeyPairSync } from "node:crypto";
import { Probot, ProbotOctokit } from "probot";
import app from "../src/index.js";

export interface Call {
  method: string;
  path: string;
  body: unknown;
}

/** A route answers with a JSON value, or a string served as a raw file. */
type Route = (call: Call, query: URLSearchParams) => unknown;

/**
 * An in-memory GitHub API.
 * Why a fake fetch instead of a mocking library: Octokit accepts a `fetch`
 * option, so we can intercept every request with no extra dependency.
 * Unknown routes answer 404, like GitHub does for a missing file.
 */
export function fakeFetch(routes: Record<string, Route>, calls: Call[] = []) {
  return async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = (init?.method ?? "GET").toUpperCase();
    const path = decodeURIComponent(url.pathname);
    const call: Call = { method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);

    if (path.endsWith("/access_tokens")) {
      return Response.json({ token: "test", expires_at: new Date(Date.now() + 3_600_000).toISOString() });
    }
    const route = routes[`${method} ${path}`];
    if (!route) return Response.json({ message: "Not Found" }, { status: 404 });
    const result = route(call, url.searchParams);
    return typeof result === "string"
      ? new Response(result, { headers: { "content-type": "text/plain" } })
      : Response.json(result ?? {}, { status: method === "POST" ? 201 : 200 });
  };
}

/** An Octokit wired to the fake API, for testing modules without Probot. */
export function fakeOctokit(routes: Record<string, Route>, calls: Call[] = []) {
  const Octokit = ProbotOctokit.defaults({ retry: { enabled: false }, throttle: { enabled: false } });
  return new Octokit({ auth: "test", request: { fetch: fakeFetch(routes, calls) } });
}

/** Boot the real app (src/index.ts) against the fake API. */
export async function bootApp(routes: Record<string, Route>) {
  const calls: Call[] = [];
  const fetch = fakeFetch(routes, calls);
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const probot = new Probot({
    appId: 1,
    privateKey: privateKey.export({ type: "pkcs1", format: "pem" }).toString(),
    Octokit: ProbotOctokit.defaults({ retry: { enabled: false }, throttle: { enabled: false } }),
    request: { fetch },
    logLevel: "fatal",
  });
  await probot.load(app);
  return { probot, calls };
}

/** Minimal pull_request.opened payload; only the fields Tether reads. */
export function pullRequestEvent(owner = "acme", repo = "mono") {
  return {
    id: "1",
    name: "pull_request",
    payload: {
      action: "opened",
      installation: { id: 1 },
      repository: { name: repo, owner: { login: owner }, full_name: `${owner}/${repo}` },
      pull_request: { number: 7, head: { sha: "abc123" }, base: { sha: "base000" } },
    },
  } as unknown as Parameters<Probot["receive"]>[0];
}
