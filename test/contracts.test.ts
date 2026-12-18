import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchContracts } from "../src/contracts.js";
import { fakeOctokit } from "./helpers.js";
import type { Octokit } from "../src/config.js";

const tree = (...paths: string[]) => () => ({ tree: paths.map((path) => ({ path, type: "blob" })) });

test("monorepo: reads both sides at the head commit, filtered by glob", async () => {
  const octokit = fakeOctokit({
    "GET /repos/acme/mono/git/trees/abc": tree("api/users.ts", "web/client.ts", "docs/x.md"),
    "GET /repos/acme/mono/contents/api/users.ts": () => "back",
    "GET /repos/acme/mono/contents/web/client.ts": () => "front",
  }) as unknown as Octokit;

  const contracts = await fetchContracts(
    octokit,
    { mode: "monorepo", backend: { paths: ["api/**"] }, frontend: { paths: ["web/**"] } },
    { owner: "acme", repo: "mono", headSha: "abc" },
  );
  assert.deepEqual(contracts, {
    backend: [{ path: "api/users.ts", content: "back" }],
    frontend: [{ path: "web/client.ts", content: "front" }],
  });
});

test("multi-repo: reads the remote side at its default branch", async () => {
  const octokit = fakeOctokit({
    "GET /repos/acme/api/git/trees/abc": tree("src/routes.ts"),
    "GET /repos/acme/api/contents/src/routes.ts": () => "back",
    "GET /repos/acme/web": () => ({ default_branch: "main" }),
    "GET /repos/acme/web/git/trees/main": tree("src/api.ts"),
    "GET /repos/acme/web/contents/src/api.ts": (_call, query) => (query.get("ref") === "main" ? "front" : "wrong"),
  }) as unknown as Octokit;

  const contracts = await fetchContracts(
    octokit,
    {
      mode: "multi-repo",
      backend: { repo: "acme/api", paths: ["src/**"] },
      frontend: { repo: "acme/web", paths: ["src/**"] },
    },
    { owner: "acme", repo: "api", headSha: "abc" },
  );
  assert.equal(contracts.backend[0]?.content, "back");
  assert.equal(contracts.frontend[0]?.content, "front");
});

test("multi-repo: reads the remote side with the client authFor resolves", async () => {
  // The event's installation cannot see acme-front/web: only the resolved client can.
  const event = fakeOctokit({
    "GET /repos/acme/api/git/trees/abc": tree("src/routes.ts"),
    "GET /repos/acme/api/contents/src/routes.ts": () => "back",
  }) as unknown as Octokit;
  const remote = fakeOctokit({
    "GET /repos/acme-front/web": () => ({ default_branch: "main" }),
    "GET /repos/acme-front/web/git/trees/main": tree("src/api.ts"),
    "GET /repos/acme-front/web/contents/src/api.ts": () => "front",
  }) as unknown as Octokit;
  const asked: string[] = [];

  const contracts = await fetchContracts(
    event,
    {
      mode: "multi-repo",
      backend: { repo: "acme/api", paths: ["src/**"] },
      frontend: { repo: "acme-front/web", paths: ["src/**"] },
    },
    { owner: "acme", repo: "api", headSha: "abc" },
    async (owner, repo) => (asked.push(`${owner}/${repo}`), remote),
  );
  assert.deepEqual(asked, ["acme-front/web"]);
  assert.equal(contracts.backend[0]?.content, "back");
  assert.equal(contracts.frontend[0]?.content, "front");
});
