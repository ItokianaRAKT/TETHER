import { test } from "node:test";
import assert from "node:assert/strict";
import { bootApp, pullRequestEvent } from "./helpers.js";

const CONFIG = `
backend: { paths: ["api/**"] }
frontend: { paths: ["web/**"] }
`;

test("stays silent when the repo has no .tether.yml", async () => {
  const { probot, calls } = await bootApp({});
  await probot.receive(pullRequestEvent());
  assert.deepEqual(
    calls.map((c) => c.path).filter((p) => !p.endsWith("access_tokens")),
    ["/repos/acme/mono/contents/.tether.yml"],
  );
});

test("stops before analysis when no contract path changed", async () => {
  const { probot, calls } = await bootApp({
    "GET /repos/acme/mono/contents/.tether.yml": () => CONFIG,
    "GET /repos/acme/mono/pulls/7/files": () => [{ filename: "README.md" }],
  });
  await probot.receive(pullRequestEvent());
  assert.ok(calls.some((c) => c.path === "/repos/acme/mono/pulls/7/files"));
  assert.ok(calls.every((c) => c.method === "GET" || c.path.endsWith("access_tokens")));
});

test("reports a contract mismatch as a failing check and a PR comment", async () => {
  const { probot, calls } = await bootApp({
    "GET /repos/acme/mono/contents/.tether.yml": () => CONFIG,
    "GET /repos/acme/mono/pulls/7/files": () => [{ filename: "web/api.ts", patch: "+api.delete('/users/1')" }],
    "GET /repos/acme/mono/git/trees/abc123": () => ({
      tree: [
        { path: "api/routes.ts", type: "blob" },
        { path: "web/api.ts", type: "blob" },
      ],
    }),
    "GET /repos/acme/mono/contents/api/routes.ts": () => `router.get("/users", list);`,
    "GET /repos/acme/mono/contents/web/api.ts": () => `api.get("/users"); api.delete(\`/users/\${id}\`);`,
    "GET /repos/acme/mono/issues/7/comments": () => [],
    "POST /repos/acme/mono/check-runs": () => ({ id: 1 }),
    "POST /repos/acme/mono/issues/7/comments": () => ({ id: 2 }),
  });
  await probot.receive(pullRequestEvent());

  const check = calls.find((c) => c.path === "/repos/acme/mono/check-runs")?.body as {
    conclusion: string;
    head_sha: string;
    output: { summary: string };
  };
  assert.equal(check.conclusion, "failure");
  assert.equal(check.head_sha, "abc123");
  assert.match(check.output.summary, /DELETE \/users\/:param/);
  const comment = calls.find((c) => c.method === "POST" && c.path.endsWith("/comments"))?.body as { body: string };
  assert.match(comment.body, /tether-report/);
});

test("reports an invalid config as a failing check", async () => {
  const { probot, calls } = await bootApp({
    "GET /repos/acme/mono/contents/.tether.yml": () => "mode: nope",
    "POST /repos/acme/mono/check-runs": () => ({ id: 1 }),
  });
  await probot.receive(pullRequestEvent());
  const check = calls.find((c) => c.path === "/repos/acme/mono/check-runs")?.body as { conclusion: string; output: { summary: string } };
  assert.equal(check.conclusion, "failure");
  assert.match(check.output.summary, /Invalid .tether.yml/);
});

const MULTI = `
mode: multi-repo
backend: { repo: acme/mono, paths: ["api/**"] }
frontend: { repo: other-org/web, paths: ["src/**"] }
`;

/** Multi-repo PR on acme/mono whose frontend lives in another org. */
function multiRepoRoutes(extra: Record<string, () => unknown> = {}) {
  return {
    "GET /repos/acme/mono/contents/.tether.yml": () => MULTI,
    "GET /repos/acme/mono/pulls/7/files": () => [{ filename: "api/routes.ts" }],
    "GET /repos/acme/mono/git/trees/abc123": () => ({ tree: [{ path: "api/routes.ts", type: "blob" }] }),
    "GET /repos/acme/mono/contents/api/routes.ts": () => `router.get("/users", list);`,
    "GET /repos/other-org/web": () => ({ default_branch: "main" }),
    "GET /repos/other-org/web/git/trees/main": () => ({ tree: [{ path: "src/api.ts", type: "blob" }] }),
    "GET /repos/other-org/web/contents/src/api.ts": () => `api.get("/users");`,
    "GET /repos/acme/mono/issues/7/comments": () => [],
    "POST /repos/acme/mono/check-runs": () => ({ id: 1 }),
    "POST /repos/acme/mono/issues/7/comments": () => ({ id: 2 }),
    ...extra,
  };
}

test("multi-repo: reads a remote repo with its own installation's token", async () => {
  const { probot, calls } = await bootApp(multiRepoRoutes({ "GET /repos/other-org/web/installation": () => ({ id: 2 }) }));
  await probot.receive(pullRequestEvent());
  assert.ok(calls.some((c) => c.path === "/app/installations/2/access_tokens"));
  const check = calls.find((c) => c.path === "/repos/acme/mono/check-runs")?.body as { conclusion: string };
  assert.equal(check.conclusion, "success");
});

test("multi-repo: falls back to the event's token when the remote repo has no installation", async () => {
  const { probot, calls } = await bootApp(multiRepoRoutes());
  await probot.receive(pullRequestEvent());
  assert.ok(calls.some((c) => c.path === "/repos/other-org/web/installation"));
  assert.ok(!calls.some((c) => c.path === "/app/installations/2/access_tokens"));
  const check = calls.find((c) => c.path === "/repos/acme/mono/check-runs")?.body as { conclusion: string };
  assert.equal(check.conclusion, "success");
});
