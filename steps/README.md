# Steps

Each Argo workflow contains steps. There are two types of steps:

> [!NOTE]
> `make render-workflows` stamps the workflows version onto factory-v1's Node and agent step images. Publish those images from the same clean checkout with `make push-factory-images`, then apply the step templates with `make deploy-factory-v1` or `make preview-factory-v1`. The preview uses suffixed template names and the same image tags.

## Node steps

[foreman](foreman/README.md) and [run-reporter](run-reporter/README.md) are `WorkflowTemplates` with their own images too.

They are not agents, but rather
- TypeScript from `scripts/`
- baked into an image `FROM` the pinned Node image (`NODE_IMAGE` in [docker-bake.hcl](../docker-bake.hcl))
- with no phases, recipe or contract.

## Agent steps

Each agent step (`planner`, `coder`, `reviewer`, `coder-fix`) has its own folder and its own container image.

### Image contents

Each image is built `FROM agent-base`, which provides the toolchain (Goose, `gh`, Git, Node). The image adds only its own step's files:

```
<step>/
├── Dockerfile
├── contract.yaml            → /opt/flok/contract.yaml
├── recipe.yaml              → /opt/flok/recipe.yaml
├── scripts/                 → /opt/flok/steps/<step>/scripts/
│   ├── setup.ts
│   ├── work.sh
│   └── handoff.ts
└── workflow-template.yaml   # not in the image: workflows call it through templateRef
```

#### Shared Scripts

Each image installs `entrypoint.sh` as `/usr/local/bin/<step>-entrypoint` and copies the shared files it uses to `/opt/flok/steps/shared/`. The in-image layout preserves relative TypeScript imports. The entry point runs setup, handoff and post with Node and work with `sh`.

- `index.ts` exposes plan upload and download. `plans.ts` handles the signed transfer and integrity checks.
- `platform-services.ts` holds the service address and token reader used by plan transfer and step reporting. `post.ts` reads the recorded start time and calls the reporter with the role and exit status.
- `github.ts` handles Octokit API requests and retry policy. Agent-step images install `@octokit/rest` from the root lockfile. `issue.ts` writes the shared issue document in the shape used by the step contracts.
- `github-command.ts` runs Git and the GitHub CLI for clone, checkout and push. It wraps commands with GNU `timeout` and keeps command stderr separate from the timeout monitor's diagnostics.

#### Configured in workflows

Not baked in. The workflow passes these as parameters when the step runs:

- model
- turn limit
- task inputs (repository, issue, PR URL)

> [!IMPORTANT]
> **Credentials** are mounted from Key Vault at `/mnt/agent-secrets`, _never_ passed as parameters.
> The agent can read the credentials in its own pod, so review Goose logs privately.

### Phases

Every agent step runs up to four phases, in one single container:

```mermaid
flowchart LR
  setup["<strong>Setup Phase</strong><br>(deterministic)"]
  subgraph eval ["Isolated evals"]
    work["<strong>Work Phase</strong><br>(agentic)"]
  end
  handoff["<strong>Handoff Phase</strong><br>(deterministic)"]
  post["<strong>Post Phase</strong><br>(deterministic)"]
  setup -->|ok| work -->|ok| handoff --> post
  setup -. failed .-> post
  work -. failed .-> post
  style eval stroke-dasharray: 5 5
```

| Phase | Runs | Does |
|---|---|---|
| **Setup** | code | Fetches the step's inputs into `/workspace` (GitHub, platform-services) |
| **Work** | agent | Goose uses local task inputs and writes local outputs. Repository checks may use package registries. |
| **Handoff** | code | Delivers the outputs, e.g. posts the review to GitHub. Only after work succeeds. |
| **Post** | code | Reports the step to platform-services. Always runs. |

- Only `work` is non-deterministic.
- An isolated eval runs only `work`, on frozen input files, and grades its output files. Setup, handoff and post would call GitHub and platform-services.
- Each step's `contract.yaml` names those input and output files. The eval project documents the rest.

A step ships only the phases it needs. `<step>-entrypoint run` runs them in order, as production does. `<step>-entrypoint work` runs one phase alone, as evals do.

### GitHub calls

Setup and handoff retry safe GitHub calls after HTTP 408, HTTP 5xx, or a transport failure. HTTP 429 fails on the first attempt because the short backoff does not honor GitHub's rate-limit reset. Other HTTP 4xx responses also fail on the first attempt. Permanent client errors log the numeric HTTP status.

| Call | Timeout per attempt | Maximum attempts | Environment override |
| --- | --- | --- | --- |
| GitHub REST and GraphQL reads | 15 s | 4 for planner, 3 elsewhere | `GITHUB_ATTEMPT_TIMEOUT` |
| Git push, remote lookup and PR checkout | 60 s | 3 | `GITHUB_GIT_TIMEOUT` |
| Clone | 180 s | 2 | `GITHUB_CLONE_TIMEOUT` |

Planner and reviewer declare the request policies in their setup and handoff files. Planner reads wait 2, 5 and 10 seconds between attempts. Reviewer setup reads wait 2 and 5 seconds. Planner clone waits 2 seconds before its second attempt and clears the partial checkout. The reviewer can retry a review post once after 30 seconds if connecting to GitHub failed before sending the request. An ambiguous post failure stops the handoff so it cannot post a duplicate.

Other calls that retry wait 2 seconds and then 5 seconds where a third attempt is allowed. Subprocess attempts allow 1 additional second to force termination. Comment posts get one attempt. An unrecovered transient failure exits with 75 and is reported by `post`.

The default timeouts and pauses give these upper bounds for GitHub calls, including coder's recovery lookups.

| Step | GitHub calls | Pod deadline |
| --- | --- | --- |
| Planner | 524 s | 600 s |
| Reviewer | 226 s | 300 s |
| Coder | 1,008 s | 1,200 s |
| Coder-fix | 925 s | 1,080 s |

The pod deadlines also cover model work and platform-services calls. The factory-v1 workflow deadline is 3,600 seconds and covers the sequential pods, including foreman and run reporting. Recalculate both budgets before increasing any timeout override.

### Step contracts

`<step>/contract.yaml` lists what the `work` phase reads and writes in `/workspace` and what counts as success for that phase. It's baked into the image, so an eval reads the contract of the exact image it runs. YAML style: [AGENTS.md](AGENTS.md).

## How to build

Run everything **from the repository root**. Builds use [`docker-bake.hcl`](../docker-bake.hcl) and are for linux/amd64, the only platform agent-base ships.

```bash
# Auth required to pull the private base image, and to push
az acr login --name aisdlctb1fcr
```

### Build and Push all factory-v1 images

```sh
# builds all six images, tagged with the workflows version, e.g. `v0.3.0-23-g4d3ca34`
make build-factory-images

# builds and pushes all six images to ACR, with the same tag
make push-factory-images
```

- The tag is `make workflows-version`. With uncommitted changes it ends in `-dirty`.
- `make push-factory-images` refuses a dirty checkout: ACR tags are immutable, so a pushed tag has to match committed code. Commit first, including changes to the `Makefile` itself.
- `make build-factory-images IMAGE_TAG=local` builds with a scratch tag instead.

### Build specific image

To build a specific image, e.g. [reviewer](./reviewer/Dockerfile) run:

```sh
# Builds the reviewer image only, tagged `local`
REVISION=$(git describe --always --dirty) docker buildx bake reviewer --load
```
