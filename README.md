# [flok](https://github.com/flok-ai) workflows

## Deploying workflow templates

> [!IMPORTANT]
> Deploy [platform-services#110](https://github.com/flok-ai/platform-services/issues/110) before applying this bundle. The older create-run API rejects the new foreman fields.

Install `kubectl`, `argo`, and Mike Farah `yq` v4 for rendering and applying.

```sh
make update-workflow TEMPLATE=poc   # one workflow; TEMPLATE defaults to factory-v1
make update-all-workflows           # every workflow, shared step and ConfigMap
```

Both targets render the whole root bundle: every workflow in `workflows/`, the shared steps in `steps/`, and the recipe and script ConfigMaps. They set the foreman's workflows version from `git describe --tags --always --dirty` and check that stamp before linting.

- `make update-workflow` then applies only that workflow's WorkflowTemplate. Other workflows, the shared steps and the shared ConfigMaps stay as they are on the cluster.
- `make update-all-workflows` applies everything. Use it for the first apply on a cluster and when a shared part changed: a recipe, a step, a script or `defaults.env`. Values from `defaults.env` are copied into each WorkflowTemplate, so `make update-workflow` brings a new value to that one workflow only.

| Setting | Where |
|---|---|
| Agent image, model and turn limit per step | [`defaults.env`](defaults.env) for every workflow; `workflows/<name>/values.env` for keys that differ in one workflow |
| How values reach each template | `workflows/<name>/replacements.yaml`; see [workflows/AGENTS.md](workflows/AGENTS.md) |
| One run only | `make submit-workflow` variables such as `CODER_MAX_TURNS` |

`AGENT_BASE_IMAGE` pins every agent container by tag, as in `aisdlctb1fcr.azurecr.io/agent-base:0.6.0`. ACR tags are immutable. The same value sets each agent pod's `flok-ai.com/agent-image` annotation to `agent-base:<tag>`.

> [!IMPORTANT]
> Agent-images Git release tags use a `v` prefix, as in `v0.4.0`. ACR image tags use the bare version, as in `agent-base:0.4.0`. Use the ACR tag in `defaults.env`.

To bump the image, update `AGENT_BASE_IMAGE` in a PR and run `make update-all-workflows` from merged `main`. Then submit one run and check that the viewer shows the workflows version, turn caps, declared image, and the image ID of the tag.

## Templates

### `agent-smoke-test`

[`workflows/agent-smoke-test/workflow.yaml`](workflows/agent-smoke-test/workflow.yaml) runs the `agent-base` image as ServiceAccount `planner`. Its secrets are mounted from Key Vault through the `planner-secrets` SecretProviderClass. It executes the image's `smoke-test` recipe with goose against the real model, to check that the image, Argo, workload identity, Key Vault and the AI gateway work together.

The [workflow bundle](#deploying-workflow-templates) applies the smoke test template.

Start a run:

```sh
argo submit --from workflowtemplate/agent-smoke-test -n agents \
  -p model=openai/gpt-5.2-codex \
  --watch --log
```

| Parameter | Default | Description |
| --- | --- | --- |
| `model` | `openai/gpt-5.2-codex` | Vercel AI Gateway model ID passed as `GOOSE_MODEL` |

The run succeeds when the step log shows the model's report of the smoke test output. Secrets are never passed as parameters: the image entrypoint reads them from `/mnt/agent-secrets`.

### `foreman`

[`steps/foreman.yaml`](steps/foreman.yaml) registers the run with one `POST /api/runs`. It sends the stamped workflow type and workflows version, the repository and issue number, and the model and turn cap for each of the four agent steps. Platform-services uses each pod’s model annotation for cost calculations. The script logs the returned run ID and exposes it as the `run-id` output parameter.

The rendered caller passes `workflow-type` and `workflows-version` as literals to `templateRef: {name: foreman, template: foreman}`. The repository, issue, models and turn caps come from workflow parameters. The template-level identity, mount and deadline travel with the reference. Node 24 runs [`scripts/foreman.ts`](scripts/foreman.ts) from a ConfigMap with native type stripping and no runtime npm dependencies.

#### Issue TL;DR

Foreman uses its read-only broker role to fetch the issue title and body from GitHub without comments. It calls [`scripts/tldr.ts`](scripts/tldr.ts) and registers the title with a plain-text summary capped at two sentences and 500 characters. The gateway request exposes no tools and pins Claude Haiku 5.5 inference to the EU. The model and region are configured in the Foreman template. The source hash is SHA-256 over the original title, a newline, and the original body.

Deploy [github-broker#49](https://github.com/flok-ai/github-broker/issues/49), [infrastructure#79](https://github.com/flok-ai/infrastructure/issues/79) and [platform-services#117](https://github.com/flok-ai/platform-services/issues/117) before applying the template. Foreman uses the `token-broker` audience and the `foreman-secrets` CSI class, which supplies the gateway key. The template keeps the credential mounts in `main` and excludes `init` and `wait` from Azure workload identity injection.

A broker or GitHub failure leaves the optional `issue` field absent. A gateway failure preserves the title and sets the three TL;DR fields to null. Foreman logs the reason and continues registration in both cases.

Live verification is pending. On a normal issue, confirm the registered title, TL;DR, model ID and source hash, and verify EU inference in the gateway logs. With the gateway request failing, confirm the same registration still succeeds with null TL;DR fields and the workflow continues. Check the generated Foreman pod for credential placement without reading values.

#### Platform-services credentials

Foreman and each agent pod mount a projected ServiceAccount token at `/var/run/secrets/platform-services/token` with a 600-second expiry and the `platform-services` audience. Kubelet refreshes the projection and callers read it on each platform-services request. Platform-services authenticates the pod, derives its role from the ServiceAccount, and associates it with the Workflow that owns the pod. Foreman registers the run before the agent steps start. See [ADR-017](https://github.com/flok-ai/flok/blob/main/architecture/decisions/017-serviceaccount-caller-authentication.md).

Argo mirrors main mounts under `/mainctrfs`. Each template’s `podSpecPatch` removes the mirrored platform-services mount from `wait`. The executor retains its own Kubernetes API identity. All agent pods use a separate audience, `token-broker`, to obtain their GitHub installation tokens.

Coordinate deployment and template application with the [ADR-017 cutover](https://github.com/flok-ai/flok/issues/41). Submit workflows only after platform-services and the templates have both switched.

### `poc` and `factory-v1`: issue to PR

[`workflows/poc/workflow.yaml`](workflows/poc/workflow.yaml), formerly `initial-release`, and [`workflows/factory-v1/workflow.yaml`](workflows/factory-v1/workflow.yaml) run the same steps with the same recipes, scripts, models and image, so evals can compare them before factory-v1 diverges. Platform-services records each under its own workflow type. Each workflow runs the reusable `foreman/foreman` step, then planner, coder, reviewer and, when the reviewer requests changes, one coder-fix pod. Requires the deployed platform-services run API, the reviewer CSI class (`reviewer-secrets`), the [planner/coder CSI classes](https://github.com/flok-ai/infrastructure#planner-and-coder-secret-mounts-18-26), and the published [agent-base runtime entrypoint](https://github.com/flok-ai/agent-images#runtime-secrets-and-git-setup). The target repository must have `main` and the flok GitHub App installed. The App pushes task branches and opens pull requests. The `julieio-goose` account authors and signs commits, so its public signing key must be registered. The account needs no push access. The configured email, `me+goose@julie.io`, matches the verified email on that account's public GPG key (checked 2026-11-11).

```mermaid
flowchart LR
  foreman --> planner --> coder --> reviewer
  reviewer -->|approve| outcome["Workflow outcome"]
  reviewer -->|changes_requested| fix["coder-fix"]
  fix --> outcome
  foreman & planner & coder & reviewer & fix -. failure .-> outcome
  outcome --> reporter["run-reporter onExit"]
```

Run from this repository root. After applying the [workflow bundle](#deploying-workflow-templates), start a run with `make submit-workflow`. The `TEMPLATE` variable defaults to `factory-v1`; set `TEMPLATE=poc` for the other workflow.

```sh
make submit-workflow REPOSITORY=julie-ng/aks-architect-ai ISSUE='<real-issue-number>'
```

Defaults come from [`defaults.env`](defaults.env) and the workflow's `values.env`. Make passes only the overrides you set.

| Parameter | Default | Description |
| --- | --- | --- |
| `repository` | required | GitHub `owner/name`; target branch is `main` |
| `issue` | required | Positive issue number in that repository |
| `planner_model` | `openai/gpt-5.2-codex` | Planner model. Set with `PLANNER_MODEL` in Make. |
| `coder_model` | `openai/gpt-5.2-codex` | Coder model. Set with `CODER_MODEL` in Make. |
| `reviewer_model` | `openai/gpt-5.2-codex` | Reviewer model. Set with `REVIEWER_MODEL` in Make. |
| `coder_fix_model` | `openai/gpt-5.2-codex` | Coder-fix model. Set with `CODER_FIX_MODEL` in Make. |
| `planner_max_turns` | `60` | Planner Goose turn limit. Set with `PLANNER_MAX_TURNS` in Make. |
| `coder_max_turns` | `150` | Coder Goose turn limit. Set with `CODER_MAX_TURNS` in Make. |
| `reviewer_max_turns` | `50` | Reviewer Goose turn limit. Set with `REVIEWER_MAX_TURNS` in Make. |
| `coder_fix_max_turns` | `100` | Coder-fix Goose turn limit. Set with `CODER_FIX_MAX_TURNS` in Make. |

Each step passes its limit to `goose run --max-turns`. Recipe `settings.max_turns` has no effect with `goose run --recipe`.

#### Prompt caching

All four agent steps use `vercel_ai_gateway_cached`, the `agent-base` default provider from 0.6.0 ([flok-ai/agent-images#36](https://github.com/flok-ai/agent-images/pull/36)). The image also defaults `GOOSE_MODE=auto` and `GOOSE_TELEMETRY_ENABLED=false`, so steps set only `GOOSE_MODEL`. The provider definition is baked into `agent-base` from 0.5.0 ([flok-ai/agent-images#31](https://github.com/flok-ai/agent-images/issues/31)); this repository no longer keeps a copy. It enables [Vercel AI Gateway automatic prompt caching](https://vercel.com/docs/ai-gateway/models-and-providers/automatic-caching) for the Claude models it lists. Unlisted Claude models still run without prompt caching. OpenAI models continue to use their native prompt caching.

Every model used by the workflows must be declared in that file, or goose can fall back to a 128,000-token context limit. Adding a model is an agent-images change and release, then a bump of `AGENT_BASE_IMAGE` in `defaults.env`. To try a model before that, mount a provider file at `/home/goose/.config/goose/custom_providers/vercel_ai_gateway_cached.json` in the steps of that run; it replaces the baked file. Do not keep an override as the default.

Live validation is pending. With a low gateway spend limit, run a workflow using one listed Claude model for a step that makes multiple model calls. Check the step transcript for cache writes on the first call and cache reads on later calls. Confirm both totals are positive in the corresponding `steps` row. Run with the default `openai/gpt-5.2-codex` models and confirm the workflow completes and still reports cache reads. Check the resolved 400,000-token context limit in the Goose logs if available. On a comparable long run, check that Goose keeps as much history before compaction as it did with the built-in provider.

#### Agent execution

All agent containers run Goose through the image entrypoint and `sh -c`, starting in `/workspace`, so Goose and tool output reach the step logs. After Goose exits successfully, the shell requires the step’s result file and checks the reviewer’s verdict against the two allowed values.

The planner init container uses the step’s broker identity to check for existing branches and clone `main` into a dedicated volume. The planner mounts that volume read-only at `/workspace/repository`. The rest of `/workspace` stays writable for outputs. `GIT_OPTIONAL_LOCKS=0` lets commands such as `git status` skip optional index writes.

[`recipes/planner.yaml`](recipes/planner.yaml) fetches the issue title, body and comments as JSON, reads the checkout and applicable instructions, and writes `/workspace/plan.md` for the coder to implement in its own checkout. It registers `plan`, uploads it to the returned SAS URL using `curl`, and reports its size and SHA-256. It must confirm the API response has state `uploaded` before creating `/workspace/.plan-uploaded` as the final command of its upload block.

[`recipes/coder.yaml`](recipes/coder.yaml) downloads and verifies the plan before cloning. It selects exactly one uploaded plan from the artifact list, gets its download SAS, and checks downloaded size/SHA-256 against that metadata. It then clones the repository, creates `agent/<issue>-<short-name>` from `main`, implements, runs repository checks, signs commits, pushes, and creates a PR linking the issue. It confirms the PR with `gh pr view` and writes its URL to `/workspace/.pr-url` for the reviewer and fix steps; the human reviews the changes, checks and GitHub **Verified** status. These markers guard against failed or aborted runs, including Goose exiting zero after an AI gateway 401 (observed in `initial-release-wdwq9`). The model writes them, so they do not prove the model has not faked completion; the coder’s plan integrity check and human PR review cover that. A failed run can leave a remote branch or PR; inspect it before submitting again.

The reviewer step runs [`scripts/reviewer.sh`](scripts/reviewer.sh) from the agent-scripts ConfigMap. It downloads and verifies the plan, fetches the issue with comments and fetches the PR diff before launching Goose. [`recipes/reviewer.yaml`](recipes/reviewer.yaml) reads and writes these files in `/workspace`.

| File | Direction | Format |
| --- | --- | --- |
| `plan.md` | Input | Plan Markdown, verified against the uploaded artifact's size and SHA-256 by the workflow shell. |
| `issue.json` | Input | JSON from `gh issue view --json number,title,body,comments,url`, including a `comments` array. |
| `pr.diff` | Input | Unified diff from `gh pr diff`. It can be empty. |
| `review.md` | Output | Review Markdown ending with `Verdict: approve` or `Verdict: changes_requested` on its own line. |
| `.review-verdict` | Output | Exactly `approve` or `changes_requested`, with no trailing newline. |
| `summary.md` | Output | Four-part Markdown step summary, at most 1,500 characters. Missing or empty summaries are reported as null. |

The workflow shell posts one GitHub comment review using `review.md` after Goose succeeds and the output files pass its checks. Argo uses `.review-verdict` to decide whether to run coder-fix. For local evaluations, populate the input files, set the gateway credentials and provider configuration, and run `goose run --recipe /recipes/reviewer.yaml` in the agent-base image from `/workspace`. The recipe needs only the local inputs and model access.

[Workflows#36](https://github.com/flok-ai/workflows/issues/36) defines the future `/workspace/review.json` output with a verdict and per-criterion judgments. It will accompany the two existing outputs once review artifact storage is available.

[`recipes/coder-fix.yaml`](recipes/coder-fix.yaml) runs only for `changes_requested`. It downloads and verifies the plan, checks out the same PR, addresses in-scope findings, pushes signed commits to the existing branch, and replies on the PR. Its result file `/workspace/.fix-pushed` contains the pushed commit SHA. The pod uses the coder ServiceAccount and its own model, with its own projected tokens and step record.

Before cloning, the planner checks GitHub for branches with the exact `agent/<issue>-` prefix. A match skips Goose and reports exit code `78`. A failed lookup or clone skips Goose and reports exit code `1`. Before pushing, the coder checks that its branch suffix contains two to four lowercase alphanumeric words joined by hyphens.

Each agent pod sets `flok-ai.com/model` to its configured model and runs one Goose session named `step`. [`scripts/report-step.ts`](scripts/report-step.ts) exports it as JSON, uploads it as a `transcript` artifact, and reports the step’s start and finish times, exit code, token usage, and the Goose stop signal to platform-services. Each recipe (including coder-fix) writes a Markdown summary to `/workspace/summary.md` with four `##` headings in this order: What happened, Unclear or unresolved, Challenges or surprises, and Check next. It uses bullets for unresolved items, challenges and transcript or PR pointers, and stays within 1,500 characters including Markdown. The reporter trims and caps that file before sending it as `summary`; missing, unreadable or empty summaries become null without failing the step. Only the coder invocation sends `branch`, read after Goose exits with `git branch --show-current` in `/workspace/repository`, including on failure before PR creation. A missing checkout or detached HEAD produces null. Other roles omit `branch` because the API rejects it from non-coder roles. Deploy [platform-services#117](https://github.com/flok-ai/platform-services/issues/117) before using these fields. The planner recipe also writes `/workspace/assessment.json` (version 1: `kind`, `estimatedMinutes`, `specification`, `rationale`), the minutes an experienced engineer new to the repository would need, following [ADR-020](https://github.com/flok-ai/flok/blob/main/architecture/decisions/020-task-size-estimates.md). Only the planner invocation (role `planner`) sends it as `assessment`; platform-services derives the size bucket. A rationale over 1,000 characters is cut to 1,000 and logged. A missing or invalid file is logged as `Assessment omitted: <reason>` and left out of the report without failing the step. Deploy [platform-services#125](https://github.com/flok-ai/platform-services/issues/125) first, because it rejects any `size` field.

A failed export sends null usage and a null stop signal. An upload failure still allows a report. Each platform-services request reads the projected token again. The script logs short status lines without request or response details, and the shell preserves the step’s exit code.

When Argo sends `TERM` at a time limit, the shell trap attempts the same export and report with exit code `143` during the default termination grace period. The termination path allows four seconds per operation to fit the grace period. Other exits allow up to 60 seconds per operation.

All agent pods use UID/GID 1000, independent `emptyDir` workspaces with `fsGroup: 1000`, and the image entrypoint for GitHub/AI credentials and coder signing. GitHub access comes from the token broker: the entrypoint exchanges the pod's projected `broker-token` ServiceAccount token (main container only, removed from `wait` by the pod patch) for an installation token scoped by ServiceAccount and the `flok-ai.com/repo` annotation. The App (`flok-ai[bot]`) opens PRs, and `julieio-goose` authors and signs commits. The mounted PAT is ignored while `GH_TOKEN_BROKER_URL` is set. Each recipe uses a single-file `subPath` mount because Goose refused the ConfigMap symlink in run `initial-release-7nzh4` (`Too many levels of symbolic links`). SubPath mounts do not receive ConfigMap updates in running pods; each workflow run creates fresh pods. Each role mounts its own CSI credentials and the two projected tokens. The pod patch removes the mirrored CSI and token mounts from `wait`, and Azure identity injection skips `init` and `wait`.

Each agent can read its own platform-services token, broker-issued `GH_TOKEN`, AI gateway key and, until infrastructure#38 removes it, the mounted PAT under `/mnt/agent-secrets`. Recipes read the platform-services token inline in `curl` and prohibit echoing or storing credentials, shell tracing, verbose curl output, and printing API responses or SAS URLs. The model can read credentials in its own pod, so review Goose logs privately during the human acceptance run. Model sessions and task files are not exported as Argo artifacts.

Deadlines are 180 seconds for foreman, 300 each for planner and reviewer, 540 each for coder and coder-fix, and 1020 for the workflow including startup. The workflow ends after the reviewer approves or after one fix round. The human developer reviews the PR. Workflows are retained for one hour after completion for inspection, then garbage collected. Stable ConfigMap names require reapplying between runs, never during one.

#### Run outcome

[`steps/run-reporter.yaml`](steps/run-reporter.yaml) runs as the `onExit` handler after the workflow entrypoint finishes, including when an agent fails or the workflow reaches its deadline. It has its own 60-second pod deadline and uses the `run-reporter` ServiceAccount with a projected platform-services token. The trusted Node 24 container uses its read-only GitHub broker role and the gateway key from the `run-reporter-secrets` CSI class. The credential mounts are in `main`, and Azure workload identity injection skips `init` and `wait`.

[`scripts/run-reporter.ts`](scripts/run-reporter.ts) posts Argo’s status, duration in seconds, the coder’s global PR URL and up to 50 failures to `/api/runs/report`. It limits each failure message to 2,000 characters. A missing coder output becomes a null PR URL. The reporter treats HTTP 409 as already recorded and surfaces other failures in Argo. Its logs contain only short status lines.

With a PR URL, the reporter fetches the PR title and body from GitHub and uses the same EU-pinned Claude Haiku 5.5 configuration as Foreman. It adds `pullRequest` with the title, a TL;DR of at most two sentences and 500 characters, the model ID, and the SHA-256 hash of the original title, newline, and body. If the gateway fails, the reporter keeps the title and sends null for the three TL;DR fields. If the lookup fails or the run has no PR URL, it omits `pullRequest`. The report retains Argo’s status and failures in each case.

Deploy [github-broker#49](https://github.com/flok-ai/github-broker/issues/49), [infrastructure#79](https://github.com/flok-ai/infrastructure/issues/79) and [platform-services#117](https://github.com/flok-ai/platform-services/issues/117) before applying the reporter template. Live verification is pending. Confirm the title, summary, model and hash on a run with a PR, including when the reviewer fails. Repeat with the gateway unreachable and confirm the title and run outcome still arrive. Inspect the reporter pod’s broker and CSI mounts alongside the agent pod checks below.

Human acceptance on a real test issue (not performed by these offline checks):

1. After deploying platform-services#117, confirm each step stores a summary of at most 1,500 characters with the four `##` headings in the documented order and Check next pointing to the transcript or PR, never `/workspace` files. Interrupt a step before it writes a summary and confirm a null summary is accepted. Fail a coder after it pushes but before it creates a PR, and confirm the run still stores its branch.
2. Confirm the planner reports a successful upload, the coder reports a verified download, and Goose reports a PR URL; inspect that PR and its changes. Confirm every implementation commit shows **Verified** by `julieio-goose`, and the PR links the original issue. Do not merge automatically.
3. Inspect generated pod identities, projected token audiences, CSI classes and container mounts without reading credential values.

   ```sh
   WF=<workflow-name>
   kubectl get pod -n agents -l "workflows.argoproj.io/workflow=$WF" -o json |
     jq '.items[] | {name: .metadata.name, sa: .spec.serviceAccountName, automount: .spec.automountServiceAccountToken, volumes: [.spec.volumes[] | {name, audiences: [.projected.sources[]?.serviceAccountToken.audience | select(. != null)], csiClass: .csi.volumeAttributes.secretProviderClass}], containers: [(.spec.initContainers[]?, .spec.containers[]) | {name, volumeMounts}]}'
   ```

   Confirm that each `main` container mounts its platform-services token and that `init` and `wait` have no copy. For all agent pods, also check the role-specific CSI class, broker token mount, and Azure identity placement. Recheck after Argo upgrades.
3. Confirm the reviewer log reports a verified plan download and the PR has one comment review by `flok-ai[bot]` with a verdict. Exercise both verdicts. For `changes_requested`, confirm the same PR receives signed (**Verified**) fix commits and a reply. For `approve`, confirm Argo skips coder-fix.
4. Confirm that the full run succeeds and check for legacy `hmac-*` Secret names using `kubectl get secrets -n agents -o name`. Review the logs and Workflow outputs privately for credential leakage. Record results in the [cutover issue](https://github.com/flok-ai/flok/issues/41).

5. With [platform-services#56](https://github.com/flok-ai/platform-services/issues/56) deployed, verify that every executed agent step has a transcript and a report with its model, tokens and cost. Confirm the PR branch follows `agent/<issue>-<short-name>`. Temporarily lower the coder step’s time limit and confirm that it still uploads the transcript and reports `143` (`timed_out`). Repeat with an existing task branch and confirm that Goose is skipped and the planner reports `78` (`precondition_failed`). Check the logs for credential and SAS URL leakage.

6. After deploying the [run report endpoint](https://github.com/flok-ai/platform-services/issues/57) and [ServiceAccount](https://github.com/flok-ai/infrastructure/issues/60), confirm that a successful run records `Succeeded`, duration, the PR URL and an empty failure list. Reuse an issue with an existing task branch to exercise the planner precondition and confirm `Failed`, a null PR URL, the planner failure and cause `precondition_failed`. Also confirm null PR URLs when the planner fails for another reason or the coder fails before writing its output. Check that the reporter logs contain no tokens or response bodies.

The projected-token flow, generated-pod mounts, review paths, step reporting and run reporting are pending human verification on the cluster.

## Offline checks

Requires Node.js 24/npm for linting, kubectl (with Kustomize), and Argo CLI 4.1.6. The human cluster checks above also use jq. ESLint dependencies are development tooling only; the foreman runtime still needs no npm packages.

```sh
npm ci
npm run lint
npm test
kubectl kustomize . > /tmp/manifests.yaml
argo lint --offline /tmp/manifests.yaml
git diff --check
```

[CI](.github/workflows/ci.yml) runs `npm run lint`, `npm test`, and Argo 4.1.6 offline lint on the rendered Kustomize bundle for pull requests to `main`, pushes to `main`, and manual runs.

Use `npm run lint:fix` to apply style fixes. [`eslint.config.mjs`](eslint.config.mjs) requires braces for every conditional/loop body, one property per line in multi-property objects and TypeScript types, and one element per line in arrays with three or more elements or multiline elements. Short lists stay compact.

CI runs `qlty smells` and `qlty check --no-fix` against the event's base commit. For a full local scan, run `qlty smells --all --include-tests` and `qlty check --all --no-fix` with the [repository configuration](.qlty/qlty.toml). Run ESLint through `npm run lint` and validate the Argo templates with the offline commands above.

ESLint checks code style; Argo lint and rendering check manifest structure only. The human developer’s cluster run verifies run registration, artifact transfers, credential mounts and the absence of per-role Secrets.

## Decision log

| Date | Decision and reasoning |
| --- | --- |
| 2026-12-29 | Organize the repository as Kustomize variants: shared `steps/`, `scripts/`, `recipes/` and `defaults.env` at the root, one folder per workflow. `initial-release` becomes `poc`, and `factory-v1` runs alongside it for eval comparisons. Workflows share everything until one diverges; then only the diverging file is copied into its folder. The root merges `defaults.env` and each `values.env`, so no build needs `--load-restrictor LoadRestrictionsNone`. Agent images are pinned by immutable ACR tag instead of an apply-time digest. |
| 2026-12-17 | #67: Clone in a planner init container using the same pinned image and broker authentication. The main container gets a read-only checkout and reports preparation failures before invoking Goose. Live verification is pending for mount enforcement, read-only Git commands, artifact uploads and the planner transcript. |
| 2026-12-17 | #55: Enrich the final report with PR context in the exit handler so it is available after a reviewer failure. Give the broker, GitHub and gateway requests a shared 20-second deadline to leave time for the platform report. Live credential placement and reporting remain unverified. |
| 2026-12-17 | #52: Use a tool-free gateway request for issue summaries with the configured Haiku 5.5 model pinned to the EU. Read GitHub over its issue REST endpoint to keep Foreman on the existing dependency-free Node image. Omit unreadable issue context because the platform API accepts an optional object. Preserve the title when only the summary fails. Live routing and pod credential placement remain unverified. |
| 2026-12-15 | #61: Give all four summary prompts identical headings, bullets and a fixed order so the viewer is easier to scan. Keep the 1,500-character budget and interrupted-step updates; point readers to persistent transcripts or PRs. Live model compliance remains a cluster check. |
| 2026-12-14 | #53: Read optional summary files and coder branch in the existing post-agent reporter, including failure and TERM paths. Give coder-fix the same summary outline because it also reports a step, but omit its branch to respect the coder-only API contract. Capture summaries during work so interrupted agents can leave context; a missing summary remains null. Offline checks cover reporting; stored fields and model compliance require a cluster run after platform-services#117. |
| 2026-11-11 | Deliver the foreman script through a Kustomize-generated ConfigMap for the initial release, keeping one script source. This is packaging, not an architecture decision. |
| 2026-11-11 | For the trusted foreman, use dependency-free TypeScript on the shared Node 24 image pin, per human review preference: native fetch and type stripping replace shell, jq, curl and kubectl plumbing. |
| 2026-11-11 | Remove Argo's mirrored credential mounts with a pod patch and skip Azure token injection into executor containers to keep foreman credentials in main. Checked against 4.1.6 source; generated pod verification remains human-run. |
| 2026-11-11 | Name the reusable WorkflowTemplate `foreman` for #7, and remove mock tests per human review: the developer’s cluster run is the behavioral verification. |
| 2026-11-11 | Add ESLint with Stylistic rules per human preference: require braces and expand object properties and longer arrays for review. `npm run lint` checks; `npm run lint:fix` applies fixes. Tooling is development-only. |
| 2026-11-11 | PR #10 human review: run Goose directly and put cloning, branching and curl artifact transfers in ConfigMap-delivered recipes. Remove planner/coder wrappers and their post-checks so output reaches logs and prompt changes need no matching code changes. The trusted foreman remains TypeScript. Packaging is an initial-release choice; baked skills remain open under parent ADR-010/013. |
| 2026-11-11 | Accept planner/coder access to their own HMAC token alongside the PAT and gateway key for the initial release: its authority is limited to allowed plan artifacts in one run for 15 minutes. Keep separate pods/role mounts and prompt rules against disclosure. Download first in the coder; the human reviews the PR and Verified commits. If transfer reliability proves inadequate, consider a small shell-callable CLI helper later. |
| 2026-11-11 | Human dry-run: mount each role recipe as a single file with subPath instead of the whole recipes ConfigMap directory: Goose refused the symlinked recipe with OS error 40 in initial-release-7nzh4. Running pods do not receive ConfigMap updates through subPath; new runs create fresh pods. |
| 2026-11-11 | Human run initial-release-wdwq9: Goose exited zero after an AI gateway 401, so require model-written upload/PR markers after Goose exits. These guard against failed or aborted runs, not fabricated completion; retain plan integrity checking and human PR review. |
| 2026-11-19 | #11: planner and coder get GitHub tokens from the token broker, not the shared PAT. Each main container mounts a 10-minute ServiceAccount token (audience `token-broker`) at `/var/run/secrets/broker`, sets `GH_TOKEN_BROKER_URL`, and the pod carries the `ai-native-sdlc/repository` annotation; the broker picks the scope from the ServiceAccount and that annotation. PRs are now opened by the App (`julieio-ai-sdlc[bot]`) while commits stay authored and signed by `julieio-goose`. The PAT remains mounted until infrastructure removes it; the entrypoint ignores it when the broker URL is set. The broker mount is removed from `wait` by the pod patch. Generated-pod, Verified and log checks are human-run. |
| 2026-11-22 | #24 renames the planner and coder pod annotation to `flok-ai.com/repo` to use the shared flok Kubernetes prefix. The annotation still takes its value from the `repository` workflow parameter. Deploy the broker and apply the templates in the same cutover before submitting another workflow. |
| 2026-11-29 | #26 and ADR-017 supersede the HMAC credential flow above. Project separate pod-bound tokens for platform-services and the GitHub broker. Foreman registers the run in one call, and platform-services associates agent calls with the run and pod. Coordinate the hard switch through flok#41. |
| 2026-11-29 | The workflow type is a literal foreman argument in each template, not Argo's `workflows.argoproj.io/workflow-template` label. Argo keeps Workflow labels as flat keys, so the expression `{{=workflow.labels['…']}}` stayed unresolved and platform-services rejected the registration with `400` (run `initial-release-mhqbj`). A literal step argument isn't a Workflow parameter, so submitters can't change it. Foreman now rejects a type that doesn't match platform-services' pattern. |
| 2026-11-29 | #20: The shared GitHub App posts a comment review and returns its verdict in a file. One coder-fix pod runs for `changes_requested` with its own credential and step record. Planner, coder and reviewer have separate model parameters, and the fix pod uses the coder model. The existing time limits stay in place, with reviewer and coder-fix inheriting the planner and coder limits respectively. |
| 2026-11-30 | #21: Report from the agent pod after the result check and on `TERM`, so platform-services receives the outcome and usage while the shell preserves the exit code. Use the pod annotation for cost and retain Foreman’s model summary. |
| 2026-11-30 | #22: Use a trusted Argo exit handler for the run outcome, so reporting can run after an agent failure or deadline. The coder publishes its PR URL as a global output, and the reporter uses null when planning or coding stops before producing it. |
| 2026-12-10 | #42: Move reviewer input fetching and comment posting into the workflow shell so the production recipe can be evaluated on frozen files. Offline checks cover the shell flow with mocked commands. A live cluster run and a local agent-base model run remain unverified. |
| 2026-12-15 | #59: Fetch planner issue details with explicit JSON fields so non-terminal output includes the title and body even when there are no comments. Shell-side prefetching remains follow-up work. |

## License

[flok](https://github.com/flok-ai) workflows is licensed under the [GNU Affero General Public License v3.0 only](./LICENSE) (AGPL-3.0-only). Copies, modified versions and network deployments must keep the attribution described in [NOTICE](./NOTICE).

Versions up to and including v0.1.0 were released under the MIT License.
