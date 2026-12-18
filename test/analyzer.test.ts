import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/analyzer/index.js";

const contracts = {
  backend: [{ path: "api/users.ts", content: `router.get("/users", h); interface User { id: string }` }],
  frontend: [{ path: "web/api.ts", content: `api.get("/api/users"); api.post("/users"); interface User { id: string; name: string }` }],
};

test("combines endpoint and type issues", async () => {
  const analysis = await analyze(contracts, [], null);
  assert.equal(analysis.routes, 1);
  assert.equal(analysis.calls, 2);
  assert.equal(analysis.sharedTypes, 1);
  assert.deepEqual(analysis.issues.map((i) => i.severity), ["error", "error"]);
  assert.equal(analysis.llmReview, undefined);
});

test("keeps the static report when the LLM fails", async () => {
  const failing = (async () => { throw new Error("timeout"); }) as unknown as typeof fetch;
  const analysis = await analyze(contracts, [], { apiKey: "k", baseUrl: "u", model: "m" }, failing);
  assert.equal(analysis.issues.length, 2);
  assert.match(analysis.llmReview ?? "", /unavailable: timeout/);
});
