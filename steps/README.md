# Steps

Each Argo workflow contains steps. There are two types of steps:

## Node steps

[foreman](foreman/README.md) and [run-reporter](run-reporter/README.md) are `WorkflowTemplates` with their own images too.

They are not agents, but rather
- TypeScript from `scripts/`
- baked into an image `FROM` the pinned Node image (`NODE_IMAGE` in [docker-bake.hcl](../docker-bake.hcl))
- with no phases, recipe or contract.

Like the agent step images, the workflows don't run them yet.

## Agent steps

Each agent step (`planner`, `coder`, `reviewer`, `coder-fix`) has its own folder and its own container image.

> [!NOTE]
> `make render-workflows` stamps the workflows version onto factory-v1's step images. Publish those images from the same clean checkout with `make push-factory-images`, then apply the step templates with `make update-all-workflows`.

### Image contents

Each image is built `FROM agent-base`, which provides the toolchain (Goose, `gh`, Git, Node). The image adds only its own step's files:

```
<step>/
├── Dockerfile
├── contract.yaml            → /opt/flok/contract.yaml
├── recipe.yaml              → /opt/flok/recipe.yaml
├── scripts/                 → /opt/flok/scripts/
│   ├── setup.sh
│   ├── work.sh
│   ├── handoff.sh
│   └── post.sh
└── workflow-template.yaml   # not in the image: workflows call it through templateRef
```

#### Shared Scripts

Every image also gets two files copied from `shared/`:
- `entrypoint.sh` as `/usr/local/bin/<step>-entrypoint`
- `report-step.ts` as `/opt/flok/report-step.ts`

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
| **Work** | agent | Goose and the model turn the inputs into outputs. No other network calls. |
| **Handoff** | code | Delivers the outputs, e.g. posts the review to GitHub. Only after work succeeds. |
| **Post** | code | Reports the step to platform-services. Always runs. |

- Only `work` is non-deterministic.
- An isolated eval runs only `work`, on frozen input files, and grades its output files. Setup, handoff and post would call GitHub and platform-services.
- Each step's `contract.yaml` names those input and output files. The eval project documents the rest.

> [!IMPORTANT]
> Only the reviewer works this way today. The planner and coder recipes still fetch, upload, clone and push inside `work`, so their work phase can't run in isolation yet.

A step ships only the phases it needs. `<step>-entrypoint run` runs them in order, as production does. `<step>-entrypoint work` runs one phase alone, as evals do.

### Step contracts

`<step>/contract.yaml` lists the files a step reads and writes in `/workspace`, and what counts as success. It's baked into the image, so an eval reads the contract of the exact image it runs. YAML style: [AGENTS.md](AGENTS.md).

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
