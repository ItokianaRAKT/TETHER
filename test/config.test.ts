import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig } from "../src/config.js";

test("parses a monorepo config and defaults the mode", () => {
  const config = parseConfig(`
backend:
  paths: ["api/**"]
frontend:
  paths: ["web/**"]
`);
  assert.deepEqual(config, {
    mode: "monorepo",
    backend: { paths: ["api/**"] },
    frontend: { paths: ["web/**"] },
  });
});

test("parses a multi-repo config with refs", () => {
  const config = parseConfig(`
mode: multi-repo
backend: { repo: acme/api, paths: ["src/routes/**"] }
frontend: { repo: acme/web, ref: develop, paths: ["src/api/**"] }
`);
  assert.equal(config.backend.repo, "acme/api");
  assert.equal(config.frontend.ref, "develop");
});

test("rejects invalid configs with a clear message", () => {
  assert.throws(() => parseConfig("- a list"), /YAML mapping/);
  assert.throws(() => parseConfig("mode: other\nbackend: {paths: [a]}\nfrontend: {paths: [b]}"), /mode must be/);
  assert.throws(() => parseConfig("backend: {paths: []}\nfrontend: {paths: [b]}"), /backend.paths/);
  assert.throws(
    () => parseConfig("mode: multi-repo\nbackend: {paths: [a]}\nfrontend: {repo: a/b, paths: [b]}"),
    /backend.repo/,
  );
});
