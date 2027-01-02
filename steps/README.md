# Steps

Each Argo workflow contains steps. There are two types of steps:

> [!NOTE]
> `make render-workflows` stamps the workflows version onto factory-v1's Node and agent step images. Publish those images from the same clean checkout with `make publish-factory-images`, then apply the step templates with `make deploy-factory-v1` or `make preview-factory-v1`. The preview uses suffixed template names and the same image tags.

## Node steps

[foreman](foreman/README.md) and [run-reporter](run-reporter/README.md) are `WorkflowTemplates` with their own images too.

They are not agents, but rather
- TypeScript from `scripts/`
- baked into an image `FROM` the pinned Node image (`NODE_IMAGE` in [docker-bake.hcl](../docker-bake.hcl))
- with no phases, recipe or contract.

## Agent steps

Each agent step (`planner`, `coder`, `reviewer`, `coder-fix`) has its own folder and its own container image.

### Image contents

Each image is built `FROM agent-base`, which provides the toolchain (Goose, `gh`, Git, Node). The image adds its step's files and the shared files it uses.

```
<step>/
├── Dockerfile
├── contract.yaml            → /opt/flok/contract.yaml
├── recipe.yaml              → /opt/flok/recipe.yaml
├── prompt.md                → /opt/flok/prompt.md (the recipe includes it)
├── scripts/                 → /opt/flok/steps/<step>/scripts/
│   ├── setup.ts
│   ├── work.sh
│   └── handoff.ts
└── workflow-template.yaml   # not in the image: workflows call it through templateRef
shared/
└── summary.md               → /opt/flok/summary.md (prompt.md includes it)
```

#### Shared Scripts

Each image installs `entrypoint.sh` as `/usr/local/bin/<step>-entrypoint` and copies the shared files it uses to `/opt/flok/steps/shared/`. The in-image layout preserves relative TypeScript imports. The entry point runs setup, handoff and post with Node and work with `sh`.

- `index.ts` exposes plan upload and download. `plans.ts` handles the signed transfer and integrity checks.
- `platform-services.ts` holds the service address and token reader used by plan transfer and step reporting. `post.ts` reads the recorded start time and calls the reporter with the role and exit status.
- `github.ts` holds the shared GitHub helpers. `github-client.ts` is the Octokit client that takes a request policy for each call, with `github-attempt.ts` and `github-retry.ts` underneath. Agent-step images install `@octokit/rest` from the root lockfile. `issue.ts` writes the shared issue document in the shape used by the step contracts. `files.ts` reads files without their trailing newlines. `review-verdict.ts` defines the reviewer's verdicts for the reviewer and coder-fix.
- `workspace.ts` prepares inputs in order. It downloads and verifies the plan when needed, saves the issue, then checks out a branch, pull request or commit when needed. Reviewer setup captures the PR commits first so its writable checkout, diff and posted review refer to the same head. After checkout, coder, coder-fix and reviewer install dependencies when the repository root has a `package.json`. Setup skips checkouts with a root `pnpm-lock.yaml` or `yarn.lock`. It uses `npm ci` with a `package-lock.json` or `npm-shrinkwrap.json` and `npm install --no-package-lock` otherwise. Both include dev dependencies and allow lifecycle scripts.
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
| **Setup** | code | Fetches the step's inputs into `/workspace` (GitHub, platform-services) and installs npm dependencies where applicable |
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
| Fetch of a missing reviewed commit | 60 s | 2 | `GITHUB_GIT_TIMEOUT` |
| Clone | 180 s | 2 | `GITHUB_CLONE_TIMEOUT` |

GitHub request policies specify a timeout, retry delays and a retry test. Shared workspace setup owns the clone policy, and steps can override the default read policy. The GitHub client in `github-client.ts` takes a policy for each call. Reads retry on any transient failure. Writes retry only when GitHub cannot have received the request, and otherwise check what landed before repeating.

- Reads share `defaultReadPolicy` in `github-client.ts`: 15 seconds per attempt and waits of 2 and 5 seconds. Planner overrides it with a third wait of 10 seconds. The coder's PR lookup waits 2 seconds once. A clone waits 2 seconds before its second attempt and clears the partial checkout.
- Reviewer and coder-fix post their review or comment once, and again after 30 seconds only if connecting to GitHub failed before sending the request. An ambiguous failure stops the handoff so it cannot post a duplicate.
- Coder creates its PR the same way, with a 2 second delay. After any other transient failure it looks for an existing PR for the branch, and creates another only if that lookup succeeds and finds none.
- Coder pushes its branch once. After a transient failure it checks the remote head and pushes again only if the commit is not there. Coder-fix pushes to an existing branch and repeats a failed push up to two more times, because pushing a commit the remote already has changes nothing.

An unrecovered transient failure exits with 75 and is reported by `post`. Subprocess attempts allow 1 additional second to force termination.

The default timeouts and pauses give these upper bounds for GitHub calls, including coder's recovery lookups. Each applicable npm install gets one attempt under GNU `timeout`. Setup saves the command, outcome and final 200 lines (up to 64 KiB of output) in `/workspace/dependencies.log`. A failure or timeout produces one warning and setup continues. The planner skips installation, and checkouts skipped by setup have no dependency log.

| Step | GitHub calls | npm install including forced termination | Pod deadline |
| --- | --- | --- | --- |
| Planner | 524 s | — | 600 s |
| Reviewer | 714 s | 301 s | 1,201 s |
| Coder | 1,024 s | 301 s | 1,501 s |
| Coder-fix | 970 s | 301 s | 1,381 s |

The pod deadlines also cover model work and platform-services calls. The factory-v1 workflow deadline is 5,103 seconds and covers the sequential pods, including foreman and run reporting. Recalculate both budgets before increasing any timeout override.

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
make publish-factory-images
```

- The tag is `make workflows-version`. With uncommitted changes it ends in `-dirty`.
- `make publish-factory-images` refuses a dirty checkout: ACR tags are immutable, so a pushed tag has to match committed code. Commit first, including changes to the `Makefile` itself.
- `make build-factory-images IMAGE_TAG=local` builds with a scratch tag instead.
- Platforms:
  - `make build-factory-images` and `docker buildx bake --load` build for this machine's platform, so `linux/arm64` on Apple silicon. `--load` takes one platform only.
  - `make publish-factory-images` builds `linux/amd64` and `linux/arm64` and pushes both under one tag. The cluster pulls the amd64 image and Apple silicon the arm64 one. It needs a Buildx builder that can build several platforms (the `docker-container` driver, as in CI) and QEMU for the other platform.
  - `PLATFORMS=linux/amd64 docker buildx bake reviewer --load` builds one other platform, for example to match the cluster.
  - agent-base is published for both platforms from 0.8.0.

### Build specific image

To build a specific image, e.g. [reviewer](./reviewer/Dockerfile) run:

```sh
# Builds the reviewer image only, tagged `local`
REVISION=$(git describe --always --dirty) docker buildx bake reviewer --load
```

For reviewer evals on Apple silicon, `make build-local-reviewer` builds the reviewer for `linux/arm64`, tagged `local`.
