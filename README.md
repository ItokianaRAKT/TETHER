# Tether

> A GitHub App that catches API contract drift between your backend and your frontend before it gets merged.

When a pull request (or a push) touches your API contract files (routes, DTOs, Zod schemas, API clients), Tether reads both sides, compares them, and reports the result as a **Check Run** and a **single, always-up-to-date PR comment**.

It works for a **monorepo** (both sides in one repository) or a **multi-repo** setup (one repository per side, read through the GitHub API).

## How it works

```
webhook (pull_request / push)
  └─ src/index.ts        turn the event into a pipeline target
     └─ src/pipeline.ts  run the steps below, stop early when irrelevant
        ├─ config.ts     read and validate .tether.yml (no file: stay silent)
        ├─ diff.ts       list changed files; none under a contract path: stop
        ├─ contracts.ts  fetch every contract file of both sides
        ├─ analyzer/     extract endpoints and types, compare, optional LLM review
        └─ reporter.ts   Check Run (success / failure) + PR comment (created or updated)
```

### What is checked

| Check | Severity |
|---|---|
| A frontend call (`fetch`, `axios.get`, `api.post`, ...) has no matching backend route (`router.get`, `app.post`, ...) | error |
| A field used by a frontend type is missing in the backend type of the same name | error |
| A field is optional in the backend but required in the frontend | warning |
| A required backend field is missing in the frontend type | warning |

- Types are matched by name, ignoring `Dto`, `Schema` and `Model` suffixes: `CreateUserDto` ↔ `CreateUser` ↔ `createUserSchema`.
- Supported declarations: `interface`, object `type` aliases, `class` (DTOs) and `z.object({...})`.
- Paths are normalized (`${API_URL}/users/${id}`, `/users/:id`, `/users/{id}` → `/users/:param`), and a backend route matches the end of a frontend path, so router mount prefixes like `/api` don't cause false errors.
- **Only errors fail the Check Run.** The optional LLM review is shown in the report but never decides the status.

### Limitations

- Extraction is regex-based, not a full TypeScript AST: decorator routes (NestJS `@Get()`), computed URLs and imported/extended type members are not detected. The LLM review covers part of that gap.
- At most 50 contract files are read per side.
- Push events read changed files from the webhook payload (capped by GitHub at 2048 commits).

## Requirements

- Node.js 22.5 or later
- A GitHub account where you can create a GitHub App

## Getting started

```bash
git clone <your-fork-url> tether && cd tether
npm install
cp .env.example .env
```

### 1. Create a webhook proxy

GitHub cannot reach `localhost`, so webhooks go through [smee.io](https://smee.io):

1. Open <https://smee.io/new> and copy the channel URL.
2. Put it in `.env` as `WEBHOOK_PROXY_URL`.

Probot connects to that channel on start and forwards each event to your local server (it fetches `smee-client` on demand).

### 2. Create the GitHub App

Go to **Settings → Developer settings → GitHub Apps → New GitHub App** and fill in:

| Field | Value |
|---|---|
| Homepage URL | anything, e.g. your repository URL |
| Webhook URL | your smee.io channel URL |
| Webhook secret | any random string, also set as `WEBHOOK_SECRET` in `.env` |

**Repository permissions**

| Permission | Access | Why |
|---|---|---|
| Checks | Read and write | create the Check Run |
| Contents | Read-only | read `.tether.yml` and contract files |
| Pull requests | Read and write | list changed files, post and update the report comment |
| Metadata | Read-only | mandatory, selected automatically |

**Subscribe to events:** `Pull request`, `Push`.

Then:

1. Create the app and copy its **App ID** to `APP_ID` in `.env`.
2. Generate a **private key**, save the `.pem` file in the project folder and set `PRIVATE_KEY_PATH` (`.pem` files are git-ignored).
3. **Install** the app on the repository (or both repositories in multi-repo mode, even across organizations: each remote repo is read with its own installation's token).

### 3. Run it

```bash
npm run dev   # build, then start Probot on PORT (default 3000)
```

Open a pull request that changes a contract file in a repository with a `.tether.yml`. You should see the event in the logs, then a **Tether** check and a comment on the PR. You can also replay events from your smee.io channel page.

## Configuration

Add a `.tether.yml` at the root of the repository. Paths are glob patterns. See [`.tether.example.yml`](.tether.example.yml).

**Monorepo**

```yaml
mode: monorepo
backend:
  paths:
    - "apps/api/src/routes/**/*.ts"
    - "apps/api/src/dto/**/*.ts"
frontend:
  paths:
    - "apps/web/src/api/**/*.ts"
```

**Multi-repo**: put the same file in both repositories.

```yaml
mode: multi-repo
backend:
  repo: acme/api
  paths: ["src/routes/**/*.ts", "src/dto/**/*.ts"]
frontend:
  repo: acme/web
  ref: main          # optional, defaults to the repository's default branch
  paths: ["src/api/**/*.ts"]
```

The side that received the event is read at the head commit under review; the other side is read at its `ref`.

An invalid `.tether.yml` produces a failing Check Run that explains the problem. A repository without one is ignored.

### Environment variables

| Variable | Required | Description |
|---|---|---|
| `APP_ID` | yes | GitHub App ID |
| `PRIVATE_KEY` or `PRIVATE_KEY_PATH` | yes | GitHub App private key |
| `WEBHOOK_SECRET` | yes | must match the app's webhook secret |
| `WEBHOOK_PROXY_URL` | local dev | smee.io channel URL |
| `PORT`, `LOG_LEVEL` | no | server port (3000) and log level (`info`) |
| `LLM_API_KEY` | no | enables the AI review; leave empty to disable it |
| `LLM_BASE_URL` | no | any OpenAI-compatible API, e.g. `https://api.groq.com/openai/v1` |
| `LLM_MODEL` | no | model name, e.g. `llama-3.3-70b-versatile` |

## Development

```bash
npm test           # unit and end-to-end tests (node:test via tsx)
npm run typecheck  # strict TypeScript check of src/ and test/
npm run build      # compile to dist/
```

The end-to-end tests boot the real app with Probot and an in-memory GitHub API (`test/helpers.ts`), so they need no network or credentials.

```
src/
├── index.ts          webhook handlers (pull_request, push)
├── pipeline.ts       orchestration: config → diff → contracts → analysis → report
├── config.ts         .tether.yml loading and validation
├── diff.ts           changed files and path matching
├── contracts.ts      contract file fetching (local and remote side)
├── reporter.ts       Markdown report, PR comment upsert, Check Run
└── analyzer/
    ├── index.ts      runs the static checks and the LLM review
    ├── extract.ts    endpoints and type shapes from source text
    ├── compare.ts    comparison rules and severities
    └── llm.ts        OpenAI-compatible chat completions client
```

## Deployment

Any Node.js host works: set the environment variables (without `WEBHOOK_PROXY_URL`), run `npm ci && npm run build && npm start`, and point the GitHub App's webhook URL to `https://<your-host>/api/github/webhooks`.

To block breaking merges, make the **Tether** check required in your branch protection rules.

## License

MIT, see [LICENSE](LICENSE).
