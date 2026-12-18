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
