# Vocabulary

Which term to use for what, in code, docs, issues and conversations. flok builds on Argo and Kubernetes, which use some of the same terms for other things. When a term is taken, the table says how to refer to the other meaning.

## Runs and workflows

| Term | Definition | Not to be confused with |
| --- | --- | --- |
| **workflow** | A flok workflow: a folder in `workflows/` (`factory-v1`, `poc`, `agent-smoke-test`) and the `WorkflowTemplate` it deploys. | Argo's `Workflow` resource, which is one execution. Write `WorkflowTemplate` or `Workflow` in backticks when you mean the resource. |
| **run** | One execution of a workflow on one GitHub issue. Argo creates it as a `Workflow` (for example `factory-v1-nb99c`); platform-services gives it a run ID. | "workflow" for an execution. Say "run", or "Argo `Workflow`" for the resource. |
| **workflow type** | platform-services' name for the workflow a run came from: the rendered `WorkflowTemplate` name, for example `factory-v1` or `factory-v1-9ada3a8`. | |
| **production** | The deployed workflow with plain names (`factory-v1`, `planner`, …), label `flok-ai.com/status=active`. | |
| **preview** | A branch's copy of factory-v1 next to production, named `<name>-<short-sha>`, label `flok-ai.com/status=preview`. | "test". Don't use "test" in names; only `agent-smoke-test` has it. |
| **frozen** | A copy kept unchanged on purpose: `poc` and its `-poc` templates and `ConfigMap`s, label `flok-ai.com/status=frozen`. | |

## Steps and phases

flok's hierarchy is **workflow > step > phase**.

| Term | Definition | Not to be confused with |
| --- | --- | --- |
| **step** | One unit of a workflow, in its own pod: `foreman`, `planner`, `coder`, `reviewer`, `coder-fix`, `run-reporter`. | Argo's `steps:` field (the list of lists in `workflow.yaml`) and Argo's step nodes. Write "Argo `steps`" for those. |
| **agent step** | A step whose work phase runs a model through Goose: `planner`, `coder`, `reviewer`, `coder-fix`. | |
| **Node step** | A step that runs TypeScript from `scripts/`, with no model: `foreman`, `run-reporter`. | |
| **step template** | `steps/<step>/workflow-template.yaml`, a `WorkflowTemplate` a workflow calls through `templateRef`. | An "Argo template": one entry under `spec.templates`. Say "Argo template" for that. |
| **phase** | A part of an agent step: `setup`, `work`, `handoff`, `post`, run by `<step>-entrypoint` in one container. | Argo's node `phase` field and the Kubernetes pod `phase` (`Pending`, `Running`, `Succeeded`, `Failed`). Write "Argo node phase" or "pod phase" when you mean those. Accepted because flok users never see Argo. |
| **agentic** | Runs a model: only the `work` phase. | |
| **deterministic** | Runs scripts only: `setup`, `handoff`, `post`, and the Node steps. All GitHub and platform-services calls happen here. | |

## Agents

| Term | Definition | Not to be confused with |
| --- | --- | --- |
| **agent step**, **the step's model** | The model working inside a step's `work` phase. | |
| **coding agent** | An AI agent working on this repository (writing code, opening PRs). `AGENTS.md` files are written for it. | The agent steps. Say "coding agent" when it isn't clear from context. |
| **recipe** | `steps/<step>/recipe.yaml`, the Goose recipe. It includes the step's instructions to its model from `prompt.md` next to it. | |
| **contract** | `steps/<step>/contract.yaml`: what `work` reads and writes in `/workspace` and what counts as success. | |

## Images and versions

| Term | Definition |
| --- | --- |
| **agent-base** | The toolchain image from agent-images (Goose, Node, `gh`, `git`, `agent-entrypoint`). Agent step images build `FROM` it. |
| **step image** | The image built for a step by `docker-bake.hcl`. It contains the step's scripts and the shared files it uses. Each agent step image also contains its recipe, `prompt.md`, contract, and the shared `summary.md`. |
| **workflows version** | `git describe --tags --always` of this repository, for example `v0.3.0-28-g5e81c1e`. It's the step image tag and foreman's `workflows-version`. |
| **agent-base tag** | The agent-base version a step image builds on, set in `docker-bake.hcl`. |

## Building and deploying

| Term | Definition | Avoid |
| --- | --- | --- |
| **render** | Turn the Kustomizations into plain manifests, on your machine or in CI, without touching the cluster (`make render-workflows`). | |
| **build folder** | One render's output, kept for inspection: `builds/<yyyymmdd>-<hhmmss>-<short-sha>/`, gitignored. | "bundle": the single rendered file from the poc days is retired. |
| **deploy** | Apply a render to the cluster (`make deploy-factory-v1`, `make preview-factory-v1`). | |
| **base**, **overlay** | Standard Kustomize: factory-v1's folder is the base, and generated overlays in the build folder add the preview suffix and version. | "family", "shape", "variant" for workflows. Say "workflow". |

## Reporting and evals

| Term | Definition |
| --- | --- |
| **step report** | What `post` sends to platform-services: exit code, timestamps, usage, stop signal, summary. |
| **run report** | What `run-reporter` sends at the end of a run. |
| **exit code** | A step's outcome as a number. Convention: [error-naming.md](error-naming.md#exit-codes). |
| **step failure cause** | platform-services' name for why a step failed, derived from the exit code or stop signal, for example `precondition_failed`, `upstream_unavailable`, `unclassified`. |
| **stop signal** | Why Goose stopped, detected from the transcript: `turn_limit_reached`, `credits_exhausted`, `context_exceeded`, `auth_failed`. |
| **transcript** | The Goose session export of a `work` phase, uploaded as an artifact. |
| **artifact** | A file registered with platform-services and stored in Blob Storage: transcripts and plans. |
| **eval** | A run scored for quality in flok-ai/evals. An **isolated eval** runs only a step's `work` phase on frozen inputs. |

## Task terms

| Term | Definition |
| --- | --- |
| **task issue**, **task repository** | The GitHub issue a run works on and its repository (`TASK_ISSUE`, `TASK_REPOSITORY`). |
| **task branch** | The coder's branch, `agent/<issue>-<slug>`. A leftover task branch fails the planner's precondition (exit 78). |

## Adding a term

- Check this page and Argo's and Kubernetes' use of the term first.
- Prefer plain words over a new coinage. Add a new term here in the same change that introduces it.
- Sources: the step contract handoff (2026-12-29, `workflow > step > phase`) and the 2026-12-30 naming discussion (previews, no "test", no "bundle").
