import type { Analysis } from "./analyzer/index.js";
import type { Octokit } from "./config.js";
import type { ChangedFile } from "./diff.js";

/**
 * Hidden marker that identifies Tether's own comment, so each run edits it
 * in place instead of adding a new comment on every push to the PR.
 */
export const COMMENT_MARKER = "<!-- tether-report -->";
const CHECK_NAME = "Tether";

export type Conclusion = "success" | "failure";

/** Only errors block the merge; warnings are information. */
export function conclusionOf(analysis: Analysis): Conclusion {
  return analysis.issues.some((i) => i.severity === "error") ? "failure" : "success";
}

/** The Markdown report shared by the PR comment and the Check Run summary. */
export function renderReport(analysis: Analysis, touched: ChangedFile[]): string {
  const errors = analysis.issues.filter((i) => i.severity === "error");
  const warnings = analysis.issues.filter((i) => i.severity === "warning");
  const headline =
    errors.length > 0
      ? `❌ **${errors.length} contract error(s)** between backend and frontend.`
      : `✅ **Backend and frontend contracts are consistent.**`;
  const list = (issues: Analysis["issues"]) =>
    issues.map((i) => `- ${i.message}${i.file ? ` _(${i.file})_` : ""}`).join("\n");

  return [
    COMMENT_MARKER,
    "## 🔗 Tether contract report",
    headline,
    `Checked ${analysis.calls} frontend call(s) against ${analysis.routes} backend route(s), and ${analysis.sharedTypes} shared type(s).`,
    errors.length ? `### Errors\n${list(errors)}` : "",
    warnings.length ? `### Warnings\n${list(warnings)}` : "",
    analysis.llmReview ? `### AI review\n${analysis.llmReview}` : "",
    `<details><summary>Changed contract files (${touched.length})</summary>\n\n${touched.map((f) => `- \`${f.path}\``).join("\n")}\n</details>`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Create Tether's PR comment, or update it if a previous run left one. */
export async function upsertComment(octokit: Octokit, owner: string, repo: string, issueNumber: number, body: string) {
  const comments = await octokit.paginate(octokit.rest.issues.listComments, {
    owner,
    repo,
    issue_number: issueNumber,
    per_page: 100,
  });
  // Also require a bot author, so a human quoting the marker is never overwritten.
  const existing = comments.find((c) => c.user?.type === "Bot" && c.body?.includes(COMMENT_MARKER));
  if (existing) {
    await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
  } else {
    await octokit.rest.issues.createComment({ owner, repo, issue_number: issueNumber, body });
  }
}

/**
 * Publish the verdict as a completed Check Run on the head commit.
 * Why a Check Run and not only a comment: it can be made a required status
 * in branch protection, which is what actually blocks a breaking merge.
 */
export async function publishCheckRun(
  octokit: Octokit,
  owner: string,
  repo: string,
  headSha: string,
  conclusion: Conclusion,
  title: string,
  summary: string,
) {
  await octokit.rest.checks.create({
    owner,
    repo,
    name: CHECK_NAME,
    head_sha: headSha,
    status: "completed",
    conclusion,
    // GitHub rejects summaries over 65535 characters.
    output: { title, summary: summary.slice(0, 65_000) },
  });
}
