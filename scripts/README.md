# Scripts

TypeScript for the two Node steps, foreman and run-reporter, plus render helpers.

- Node 24 runs the TypeScript directly (native type stripping). No runtime npm dependencies.
- Each step's `Dockerfile` copies only the files it needs into its image, at `/opt/flok/`.

| File | Used by |
|---|---|
| `foreman.ts`, `foreman-config.ts`, `foreman-issue-context.ts` | [foreman](../steps/foreman/README.md) |
| `run-reporter.ts` | [run-reporter](../steps/run-reporter/README.md) |
| `github-context.ts`, `tldr.ts` | both |
| `render-factory-v1.sh`, `check-template-stamps.yq` | `make render-workflows` |

## Foreman

First step of every run. Registers the run with one `POST /api/runs` to platform-services.

- Sends:
  - workflow type and workflows version, stamped at render time
  - repository and issue number
  - model and turn limit for each agent step
- Outputs `run-id`.
- Deadline: 180 seconds.

### Issue TL;DR

- Fetches the issue title and body from GitHub (no comments), with a read-only broker role.
- [`tldr.ts`](tldr.ts) asks Claude Haiku 5.5 for a plain-text summary: at most two sentences and 500 characters.
  - The gateway request has no tools and pins inference to the EU.
  - Model and region are set in the foreman template.
- Registers the title, the summary, the model ID and a source hash: SHA-256 of title, newline, body.
- On failure, registration still goes ahead:
  - Broker or GitHub fails: no `issue` field.
  - Gateway fails: the title is kept, and the three TL;DR fields are null.

## Run-reporter

The workflow's `onExit` handler. Runs after every run, including failures and deadlines.

- Posts to `/api/runs/report`:
  - Argo's status and the duration in seconds
  - the coder's PR URL, or null if there's none
  - up to 50 failures, at most 2,000 characters each
- With a PR URL: adds the PR title and a TL;DR, the same way foreman does for the issue.
- HTTP 409 counts as already recorded. Other failures show in Argo.
- Deadline: 60 seconds.

## Credentials

- Foreman, run-reporter and every agent pod mount a projected ServiceAccount token at `/var/run/secrets/platform-services/token`.
  - Audience `platform-services`, 600-second expiry, refreshed by the kubelet.
  - Platform-services derives the caller's role from the ServiceAccount and links it to the Workflow ([ADR-017](https://github.com/flok-ai/flok/blob/main/architecture/decisions/017-serviceaccount-caller-authentication.md)).
- GitHub tokens come from the broker, with a second projected token (audience `token-broker`).
- The gateway key comes from Key Vault (`foreman-secrets`, `run-reporter-secrets`).
- Argo mirrors main mounts under `/mainctrfs`. Each template's `podSpecPatch` removes them from `wait`, and Azure workload identity skips `init` and `wait`.
- Logs contain only short status lines: never tokens, request or response bodies.
