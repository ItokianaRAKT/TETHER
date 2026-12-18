import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, llmSettings, reviewWithLlm } from "../src/analyzer/llm.js";

test("LLM is disabled without an API key", () => {
  assert.equal(llmSettings({}), null);
  assert.deepEqual(llmSettings({ LLM_API_KEY: "k", LLM_BASE_URL: "https://api.groq.com/openai/v1/", LLM_MODEL: "m" }), {
    apiKey: "k",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "m",
  });
});

test("prompt contains the diff, findings and both sides", () => {
  const prompt = buildPrompt(
    [{ path: "api/users.ts", patch: "+router.get('/users')" }],
    { backend: [{ path: "api/users.ts", content: "BACK" }], frontend: [{ path: "web/api.ts", content: "FRONT" }] },
    [{ severity: "error", message: "boom" }],
  );
  for (const part of ["+router.get('/users')", "[error] boom", "BACK", "FRONT"]) assert.ok(prompt.includes(part), part);
});

test("calls the chat completions endpoint and returns the answer", async () => {
  let request: { url: string; body: { model: string } } | undefined;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    request = { url, body: JSON.parse(String(init.body)) };
    return Response.json({ choices: [{ message: { content: " All good. " } }] });
  }) as unknown as typeof fetch;

  const answer = await reviewWithLlm({ apiKey: "k", baseUrl: "https://llm.test/v1", model: "m" }, "p", fakeFetch);
  assert.equal(answer, "All good.");
  assert.equal(request?.url, "https://llm.test/v1/chat/completions");
  assert.equal(request?.body.model, "m");
});

test("surfaces API errors", async () => {
  const fakeFetch = (async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch;
  await assert.rejects(reviewWithLlm({ apiKey: "k", baseUrl: "u", model: "m" }, "p", fakeFetch), /429/);
});
