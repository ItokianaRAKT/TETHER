import type { Contracts } from "../contracts.js";
import type { ChangedFile } from "../diff.js";
import type { Issue } from "./compare.js";

/**
 * Optional second opinion from an LLM, through any OpenAI-compatible
 * `/chat/completions` endpoint (OpenAI, Groq, Mistral, a local Ollama...).
 * Why plain `fetch`: one POST does not justify an SDK dependency.
 * The review is advisory: it is shown in the report but never decides the
 * Check Run status, because a model's verdict is not deterministic.
 */
export interface LlmSettings {
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** Read settings from the environment; null disables the LLM step. */
export function llmSettings(env: NodeJS.ProcessEnv = process.env): LlmSettings | null {
  if (!env.LLM_API_KEY) return null;
  return {
    apiKey: env.LLM_API_KEY,
    baseUrl: (env.LLM_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: env.LLM_MODEL ?? "gpt-4o-mini",
  };
}

// shortcut: crude character budget instead of token counting; use a tokenizer if prompts get truncated too often.
const MAX_PROMPT_CHARS = 60_000;

const SYSTEM_PROMPT = `You review API contract consistency between a backend and a frontend.
You get the diff of a change, the current contract files of both sides, and issues found by a static checker.
Report only concrete mismatches (endpoints, HTTP methods, field names, optionality, types) the change introduces or leaves.
Answer in GitHub Markdown, at most 10 bullet points. If everything is consistent, answer exactly: "No contract issue found."`;

export function buildPrompt(diff: ChangedFile[], contracts: Contracts, issues: Issue[]): string {
  const section = (title: string, files: { path: string; content: string }[]) =>
    `## ${title}\n` + files.map((f) => `### ${f.path}\n\`\`\`ts\n${f.content}\n\`\`\``).join("\n");
  const prompt = [
    "## Diff\n" + diff.map((f) => `### ${f.path}\n\`\`\`diff\n${f.patch ?? "(no patch available)"}\n\`\`\``).join("\n"),
    "## Static checker findings\n" + (issues.map((i) => `- [${i.severity}] ${i.message}`).join("\n") || "none"),
    section("Backend contract files", contracts.backend),
    section("Frontend contract files", contracts.frontend),
  ].join("\n\n");
  return prompt.length > MAX_PROMPT_CHARS ? prompt.slice(0, MAX_PROMPT_CHARS) + "\n\n[truncated]" : prompt;
}

export async function reviewWithLlm(settings: LlmSettings, prompt: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const response = await fetchFn(`${settings.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({
      model: settings.model,
      temperature: 0,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
    }),
    // A webhook handler must not hang on a slow model.
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`LLM API answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  const json = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const content = json.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("LLM API returned an empty answer");
  return content;
}
