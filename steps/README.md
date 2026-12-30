# Steps

Each Argo workflow contains steps. There are two types of steps:

## Node steps

[foreman](foreman/README.md) and [run-reporter](run-reporter/README.md) are `WorkflowTemplates` with their own images too.

They are not agents, but rather
- TypeScript from `scripts/`
- baked into an image `FROM` the pinned Node image (`NODE_IMAGE` in [docker-bake.hcl](../docker-bake.hcl))
- with no phases, recipe or contract.

Like the agent step images, they aren't published yet.

## Agent steps

Each agent step (`planner`, `coder`, `reviewer`, `coder-fix`) has its own folder and its own container image.

> [!NOTE]
> Work in progress. The images build, but the workflows don't run them yet: nothing publishes them or stamps their tag.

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

Log in to the registry that hosts agent-base, then build **from the repository root** with [`docker-bake.hcl`](../docker-bake.hcl):

```bash
# Auth required to pull the private base image
az acr login --name aisdlctb1fcr

# Builds all images
REVISION=$(git describe --always --dirty) docker buildx bake --load

# Builds the reviewer image only
REVISION=$(git describe --always --dirty) docker buildx bake reviewer --load
```

Important:

- Images are tagged `local`.
- Images are built for linux/amd64, the only platform agent-base ships.
