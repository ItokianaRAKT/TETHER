import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMENT_MARKER, conclusionOf, renderReport, upsertComment } from "../src/reporter.js";
import type { Analysis } from "../src/analyzer/index.js";
import type { Octokit } from "../src/config.js";
import { fakeOctokit, type Call } from "./helpers.js";

const clean: Analysis = { routes: 2, calls: 1, sharedTypes: 0, issues: [] };
const broken: Analysis = {
  ...clean,
  issues: [
    { severity: "error", message: "missing route", file: "web/api.ts" },
    { severity: "warning", message: "unused field" },
  ],
  llmReview: "Looks risky.",
};

test("only errors fail the check", () => {
  assert.equal(conclusionOf(clean), "success");
  assert.equal(conclusionOf({ ...clean, issues: [{ severity: "warning", message: "w" }] }), "success");
  assert.equal(conclusionOf(broken), "failure");
});

test("report lists errors, warnings, AI review and files", () => {
  const report = renderReport(broken, [{ path: "api/users.ts" }]);
  assert.ok(report.startsWith(COMMENT_MARKER));
  for (const part of ["1 contract error", "- missing route _(web/api.ts)_", "### Warnings", "Looks risky.", "`api/users.ts`"]) {
    assert.ok(report.includes(part), part);
  }
  assert.match(renderReport(clean, []), /consistent/);
});

test("creates a comment when the bot has none yet", async () => {
  const calls: Call[] = [];
  const octokit = fakeOctokit(
    {
      "GET /repos/o/r/issues/7/comments": () => [{ id: 1, body: COMMENT_MARKER, user: { type: "User" } }],
      "POST /repos/o/r/issues/7/comments": () => ({ id: 2 }),
    },
    calls,
  ) as unknown as Octokit;
  await upsertComment(octokit, "o", "r", 7, "new");
  assert.deepEqual(calls.at(-1), { method: "POST", path: "/repos/o/r/issues/7/comments", body: { body: "new" } });
});

test("updates the bot's previous comment instead of adding one", async () => {
  const calls: Call[] = [];
  const octokit = fakeOctokit(
    {
      "GET /repos/o/r/issues/7/comments": () => [{ id: 9, body: `${COMMENT_MARKER} old`, user: { type: "Bot" } }],
      "PATCH /repos/o/r/issues/comments/9": () => ({ id: 9 }),
    },
    calls,
  ) as unknown as Octokit;
  await upsertComment(octokit, "o", "r", 7, "new");
  assert.deepEqual(calls.at(-1), { method: "PATCH", path: "/repos/o/r/issues/comments/9", body: { body: "new" } });
});
