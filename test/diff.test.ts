import { test } from "node:test";
import assert from "node:assert/strict";
import { getPushFiles, relevantFiles } from "../src/diff.js";
import type { TetherConfig } from "../src/config.js";

const files = (...names: string[]) => names.map((path) => ({ path }));
const paths = (list: { path: string }[]) => list.map((f) => f.path);

const monorepo: TetherConfig = {
  mode: "monorepo",
  backend: { paths: ["api/src/routes/**"] },
  frontend: { paths: ["web/src/api/**"] },
};

const multiRepo: TetherConfig = {
  mode: "multi-repo",
  backend: { repo: "acme/api", paths: ["src/routes/**"] },
  frontend: { repo: "acme/web", paths: ["src/api/**"] },
};

test("monorepo: keeps only files under either side", () => {
  const changed = files("api/src/routes/users.ts", "web/src/api/client.ts", "README.md", "web/src/App.tsx");
  assert.deepEqual(paths(relevantFiles(changed, monorepo, "acme/mono")), [
    "api/src/routes/users.ts",
    "web/src/api/client.ts",
  ]);
});

test("monorepo: unrelated changes yield nothing", () => {
  assert.deepEqual(relevantFiles(files("docs/x.md"), monorepo, "acme/mono"), []);
});

test("multi-repo: only the local side's paths count", () => {
  const changed = files("src/routes/users.ts", "src/api/client.ts");
  assert.deepEqual(paths(relevantFiles(changed, multiRepo, "Acme/API")), ["src/routes/users.ts"]);
  assert.deepEqual(paths(relevantFiles(changed, multiRepo, "acme/web")), ["src/api/client.ts"]);
  assert.deepEqual(relevantFiles(changed, multiRepo, "acme/other"), []);
});

test("push: merges and dedupes files across commits", () => {
  const pushed = getPushFiles([
    { added: ["a.ts"], modified: ["b.ts"], removed: [] },
    { modified: ["a.ts"], removed: ["c.ts"] },
  ]);
  assert.deepEqual(paths(pushed).sort(), ["a.ts", "b.ts", "c.ts"]);
});
