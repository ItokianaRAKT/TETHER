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
