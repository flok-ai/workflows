# poc

The first issue-to-PR workflow, formerly `initial-release`. Frozen since 2026-12-30: it keeps working, but doesn't change.

> [!NOTE]
> `poc` runs every agent step on the plain `agent-base` image and mounts its recipes and scripts from `ConfigMaps` at run time. [`factory-v1`](../factory-v1/) uses step images instead; see [steps/README.md](../../steps/README.md).

## What's frozen

- [values.env](values.env) pins every value, including `AGENT_BASE_IMAGE`, so changes to `defaults.env` don't reach it.
- [recipes/](recipes/) → `ConfigMap` `recipes-poc`
- [scripts/](scripts/) (`report-step.ts`, `reviewer.sh`) → `ConfigMap` `agent-scripts-poc`
- [foreman.yaml](foreman.yaml), [run-reporter.yaml](run-reporter.yaml) → `WorkflowTemplates` `foreman-poc`, `run-reporter-poc`, on the pinned Node image
  - their TypeScript in [scripts/](scripts/) → `ConfigMaps` `foreman-scripts-poc`, `run-reporter-scripts-poc`
- Shared with other workflows: `agent-env`, `agent-git-identity`

The frozen copies keep `poc` deployable from this repository, for example on a recreated cluster, while the shared steps change.

## Agent execution

- Each container runs Goose through the image entrypoint and `sh -c`, in `/workspace`, so Goose output reaches the step log.
- Each recipe is mounted as a single file with `subPath`. Goose refuses the `ConfigMap` symlink (`Too many levels of symbolic links`, run `initial-release-7nzh4`).
- After Goose exits 0, the shell requires the step's result file:

| Step | Result file |
|---|---|
| planner | `.plan-uploaded` |
| coder | `.pr-url` |
| reviewer | `.review-verdict` (`approve` or `changes_requested`) and a non-empty `review.md` |
| coder-fix | `.fix-pushed` (the pushed commit SHA) |

- The model writes these markers, so they catch failed or aborted runs, not faked completion. Goose once exited 0 after a gateway 401 (run `initial-release-wdwq9`).

### Planner

- An init container checks for `agent/<issue>-` branches, then clones `main`.
  - A matching branch skips Goose and exits `78`.
  - A failed lookup or clone skips Goose and exits `1`.
- The agent gets the checkout read-only at `/workspace/repository`. `GIT_OPTIONAL_LOCKS=0` lets `git status` skip index writes.
- The recipe fetches the issue, writes `plan.md` and `assessment.json`, and uploads the plan.

### Coder

- The recipe downloads and verifies the plan (size and SHA-256), clones, creates `agent/<issue>-<short-name>`, implements, runs checks, pushes signed commits and opens the PR.
- A failed run can leave a remote branch or PR. Inspect it before submitting again.

### Reviewer

- [`reviewer.sh`](scripts/reviewer.sh) fetches the inputs before Goose and posts the review after it, so the recipe works on local files only.
- Inputs: `plan.md` (verified), `issue.json`, `pr.diff` (can be empty)
- Outputs: `review.md`, `.review-verdict`
- Argo uses `.review-verdict` to decide whether coder-fix runs.

### Coder-fix

- Runs only for `changes_requested`, with the coder's ServiceAccount and its own model.
- Checks out the same PR, pushes signed fixes to its branch and replies on the PR.

## Step report

[`report-step.ts`](scripts/report-step.ts) runs after Goose in every agent step, including on failure:

- exports the Goose session `step` and uploads it as the `transcript` artifact
- reports start and finish times, exit code, token usage and the Goose stop signal
- sends `summary.md`, trimmed and capped; missing or empty becomes null
- coder only: the branch. Planner only: the assessment.
- on `TERM` at a time limit, a shell trap reports exit code `143`, with 4 seconds per operation to fit the grace period

## Deadlines

| | Seconds |
|---|---|
| planner, reviewer | 300 each |
| coder, coder-fix | 540 each |
| workflow, including startup | 1020 |

Workflows are kept for one hour after they finish.
