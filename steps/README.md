# Steps

Each Argo workflow contains steps. There are two types of steps:

## ConfigMap-based steps (legacy)

[foreman.yaml](foreman.yaml) and [run-reporter.yaml](run-reporter.yaml) are `WorkflowTemplates`.

They are not agents, but rather
- TypeScript from `scripts/`
- uses pinned Node image,
- mounted from `ConfigMaps`.

They predate step images. They will be converted to images too.

## Image-based steps (default)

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

The phases are `setup`, `work`, `handoff` and `post`, and a step ships only the ones it needs. `<step>-entrypoint run` runs them in order, as production does. `<step>-entrypoint work` runs one phase alone, as evals do.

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
