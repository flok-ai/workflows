# [flok](https://github.com/flok-ai) workflows

Argo `WorkflowTemplates` that take a GitHub issue to a pull request with AI agents. Each agent step runs its own container image, with its Goose recipe and the scripts it needs baked in.

## Repository

This project is organized as follows:

```
.
├── docker-bake.hcl      # step image builds and the agent-base tag
├── docs/                # decision log
├── scripts/             # TypeScript for foreman and run-reporter, render helpers
├── steps/               # one folder per step
│   ├── planner/
│   ├── coder/
│   ├── reviewer/
│   └── coder-fix/
└── workflows/           # one folder per workflow
    ├── factory-v1/
    ├── poc/
    └── agent-smoke-test/
```

`docs/`, `scripts/`, `steps/` and every step and workflow folder have their own README.

## Mental model

### Workflow

_(snapshot of 30 December 2026)_

```mermaid
flowchart LR
  foreman --> planner --> coder --> reviewer
  reviewer -->|approve| outcome["Workflow outcome"]
  reviewer -->|changes_requested| fix["coder-fix"]
  fix --> outcome
  foreman & planner & coder & reviewer & fix -. failure .-> outcome
  outcome --> reporter["run-reporter onExit"]
```

- Each box is a step, and each step runs in its own pod.
- Every step has its own image: [steps/README.md](steps/README.md).
- `foreman` and `run-reporter` run TypeScript on Node: [scripts/README.md](scripts/README.md). The other four are agents.

### Phases

Agent steps run in phases: setup, work, handoff, post. Isolated evals run only the work phase. See [steps/README.md](steps/README.md#phases).

### Plumbing and steps

- `workflows/<name>/workflow.yaml` is plumbing: which steps run, in what order, with which parameters.
- `steps/<step>/workflow-template.yaml` is how a step's pod runs: image, ServiceAccount, secret mounts, deadline. Workflows call it through `templateRef`.
- The factory-v1 base includes the workflow, its six step templates and its ConfigMaps. The generated overlay names and versions these resources together.

> [!IMPORTANT]
> Legacy [`poc` workflow](workflows/poc/README.md) works differently: its steps are inline, and it mounts recipes and scripts from `ConfigMaps`.

### Versioning

There are three version numbers, all different.

#### Container Images

1. **[agent-base](https://github.com/flok-ai/agent-images) tag:** the toolchain (Goose, `gh`, Git, Node, the model provider).
   - Pinned in [docker-bake.hcl](docker-bake.hcl).
   - Git release `v0.6.0` – prefixed with a `v`
   - Image tag `agent-base:0.6.0` – _without_ the `v` prefix
2. **[Step image](./steps/) tag:** one image per step
   - Agent steps build `FROM` agent-base. Foreman and run-reporter build `FROM` the Node image pinned by digest in [docker-bake.hcl](docker-bake.hcl).
   - Tagged with the workflows version
   - Local builds (used for evals) are tagged `local`

> [!NOTE]
> `make build-factory-images` builds the step images locally. `make publish-factory-images` publishes them with the same tag that `make render-workflows` stamps into the templates.

#### Workflows

3. **Workflows version:** `git describe --tags --always --dirty` of this repository. Stamped on foreman at render time and stored with every run.

Print it with `make workflows-version`, e.g.

```bash
$ make workflows-version
v0.3.0-38-gc7e0166-dirty
```

### Divergence

Workflows share every step by default. When one diverges, only that step is copied into `workflows/<name>/<step>/`, with its own image. It hasn't happened yet.

## Deploy

Use `kubectl` with Kustomize, `argo`, Mike Farah `yq` v4 and `envsubst`. Run Make targets from the repository root. They write the rendered manifests under `builds/<yyyymmdd>-<hhmmss>-<short-sha>/` in UTC. `make render-workflows` renders and lints all variants locally, including from a dirty checkout.

### Production

```sh
make deploy-factory-v1      # factory-v1, its steps and ConfigMaps
make deploy-poc             # poc, its frozen steps and ConfigMaps
make deploy-agent-smoke-test
make update-all-workflows   # all three workflows
```

- Deploys require a clean checkout. `deploy-factory-v1` and `update-all-workflows` also require `main` to match GitHub's `origin/main`.
- Before deploying factory-v1, publish its step images from the same commit with `make publish-factory-images`. Both production and preview use the same image tag for that commit.
- `deploy-factory-v1`, `update-all-workflows` and `preview-factory-v1` check that every step image in the render is published before they apply anything. A missing image stops the deploy with a list of what's missing. The check needs `az acr login`.
- [publish.yml](.github/workflows/publish.yml) publishes the same images on every push to `main` and every `v*.*.*` tag, using the `production` environment: secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` and variable `AZURE_ACR_NAME`. ACR tags are immutable, so re-running a job for an already published version fails.

### Branch preview

```sh
make publish-factory-images
make preview-factory-v1
make submit-factory-v1-preview REPOSITORY=owner/repo ISSUE=n
make delete-factory-v1-preview
```

- A preview works from any clean branch, including `main`, and runs in `agents`. The top-level template, its six step templates and its ConfigMaps get the same seven-character commit suffix.
- CI publishes images only for `main` and version tags, so publish a branch's images yourself before its preview.
- `make preview-factory-v1` renders and lints the new preview, checks that its images are published, then removes that branch’s previous preview before applying the new one. The branch and preview status labels scope both replacement and deletion.
- Preview names identify a commit. If two branches point to the same commit, its preview belongs to the branch that deployed it first. Branch names must produce distinct labels after normalization and truncation to 63 characters.

| Setting | Where |
|---|---|
| Model and turn limits | [factory-v1 defaults](workflows/factory-v1/defaults.env) and its local `values.env` |
| How values reach each template | `workflows/<name>/replacements.yaml` |
| One run | Make variables such as `CODER_MAX_TURNS` |

## Submit a run

```sh
make submit-workflow \
  REPOSITORY=julie-ng/aks-architect-ai \
  ISSUE='<real-issue-number>'
```

- `TEMPLATE` defaults to `factory-v1`. Set `TEMPLATE=poc` for the other workflow.
- The target repository needs `main` and the flok GitHub App installed.
  - The App pushes task branches and opens pull requests.
  - `julieio-goose` authors and signs commits, so its public signing key must be registered. It needs no push access.

### Defaults

`make` passes only the overrides you set.

| Parameter | Default | Make variable |
|---|---|---|
| `repository` | required | `REPOSITORY` |
| `issue` | required | `ISSUE` |
| `planner_model` | `openai/gpt-5.2-codex` | `PLANNER_MODEL` |
| `coder_model` | `openai/gpt-5.2-codex` | `CODER_MODEL` |
| `reviewer_model` | `openai/gpt-5.2-codex` | `REVIEWER_MODEL` |
| `coder_fix_model` | `openai/gpt-5.2-codex` | `CODER_FIX_MODEL` |
| `planner_max_turns` | `60` | `PLANNER_MAX_TURNS` |
| `coder_max_turns` | `150` | `CODER_MAX_TURNS` |
| `reviewer_max_turns` | `100` | `REVIEWER_MAX_TURNS` |
| `coder_fix_max_turns` | `100` | `CODER_FIX_MAX_TURNS` |

Override example:

```sh
make submit-workflow \
  REPOSITORY=julie-ng/aks-architect-ai \
  ISSUE='<real-issue-number>' \
  PLANNER_MODEL=anthropic/claude-opus-5.5
```

## License

[flok](https://github.com/flok-ai) workflows is licensed under the [GNU Affero General Public License v3.0 only](./LICENSE) (AGPL-3.0-only). Copies, modified versions and network deployments must keep the attribution described in [NOTICE](./NOTICE).

Versions up to and including v0.1.0 were released under the MIT License.
