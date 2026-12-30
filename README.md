# [flok](https://github.com/flok-ai) workflows

Argo `WorkflowTemplates` that take a GitHub issue to a pull request with AI agents.

## Mental model

### Workflow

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
- `foreman` and `run-reporter` are ConfigMap-based: [scripts/README.md](scripts/README.md).
- The four agent steps are image-based: [steps/README.md](steps/README.md).

### Phases

Every agent step runs up to four phases, in one container:

```mermaid
flowchart LR
  setup["setup<br>code"]
  subgraph eval ["isolated eval"]
    work["work<br>agent"]
  end
  handoff["handoff<br>code"]
  post["post<br>code"]
  setup -->|ok| work -->|ok| handoff --> post
  setup -. failed .-> post
  work -. failed .-> post
```

| Phase | Runs | Does |
|---|---|---|
| setup | code | Fetches the step's inputs into `/workspace` (GitHub, platform-services) |
| work | agent | Goose and the model turn the inputs into outputs. No other network calls. |
| handoff | code | Delivers the outputs, e.g. posts the review to GitHub. Only after work succeeds. |
| post | code | Reports the step to platform-services. Always runs. |

- Only `work` is non-deterministic.
- An isolated eval runs only `work`, on frozen input files, and grades its output files. Setup, handoff and post would call GitHub and platform-services.
- Each step's `contract.yaml` names those input and output files. The eval project documents the rest.

> [!IMPORTANT]
> Only the reviewer works this way today. The planner and coder recipes still fetch, upload, clone and push inside `work`, so their work phase can't run in isolation yet.

### Plumbing and steps

- `workflows/<name>/workflow.yaml` is plumbing: which steps run, in what order, with which parameters.
- `steps/<step>/workflow-template.yaml` is how a step's pod runs: image, ServiceAccount, secret mounts, deadline. Workflows call it through `templateRef`.
- Consequence: `make update-workflow` applies only the plumbing. A change to a step template needs `make update-all-workflows`.
- [`poc`](workflows/poc/README.md) works differently: its steps are inline, and it mounts recipes and scripts from `ConfigMaps`.

### Versions

Three version numbers, all different:

- **agent-base tag:** the toolchain (Goose, `gh`, Git, Node, the model provider), released from [agent-images](https://github.com/flok-ai/agent-images). Pinned in [docker-bake.hcl](docker-bake.hcl). Git release `v0.6.0` is image tag `agent-base:0.6.0`, without the `v`.
- **Workflows version:** `git describe --tags --always --dirty` of this repository. Stamped on foreman at render time and stored with every run. Print it with `make workflows-version`.
- **Step image tag:** one image per agent step, tagged with this repository's commit. Local builds are tagged `local`.

### Local and published images

- **Local:** built with Docker Bake on a laptop or in the dev container, tagged `local`. For evals and debugging. Never pushed.
- **Published:** built by GitHub CI or by hand, tagged with the commit, pushed to ACR. The cluster pulls these.

> [!NOTE]
> Not wired up yet: nothing publishes step images, and the render doesn't stamp their tag.

### Divergence

Workflows share every step by default. When one diverges, only that step is copied into `workflows/<name>/<step>/`, with its own image. It hasn't happened yet.

## Repository

| Path | Holds |
|---|---|
| [defaults.env](defaults.env) | Model and turn limit per agent step, for every workflow |
| [docker-bake.hcl](docker-bake.hcl) | Step image builds and the agent-base tag |
| [steps/](steps/README.md) | One folder per agent step, plus the foreman and run-reporter templates |
| [scripts/](scripts/README.md) | TypeScript for foreman and run-reporter, render helpers |
| `workflows/<name>/` | One folder per workflow: [factory-v1](workflows/factory-v1/README.md), [poc](workflows/poc/README.md), [agent-smoke-test](workflows/agent-smoke-test/README.md) |
| [docs/](docs/) | [Decision log](docs/decision-log.md), [models and prompt caching](docs/models-and-prompt-caching.md) |

## Deploy

Needs `kubectl`, `argo` and Mike Farah `yq` v4.

```sh
make update-workflow TEMPLATE=poc   # one workflow; TEMPLATE defaults to factory-v1
make update-all-workflows           # every workflow, shared step and ConfigMap
```

- Both render the whole bundle, stamp the workflows version and lint before applying.
- `make update-workflow` applies only that workflow's `WorkflowTemplate`.
- `make update-all-workflows` applies everything. Use it on a new cluster, and when a shared part changed: a step, a script or `defaults.env`.

| Setting | Where |
|---|---|
| Model and turn limit | [defaults.env](defaults.env); `workflows/<name>/values.env` for keys that differ in one workflow |
| How values reach each template | `workflows/<name>/replacements.yaml`; see [workflows/AGENTS.md](workflows/AGENTS.md) |
| One run only | `make submit-workflow` variables such as `CODER_MAX_TURNS` |

## Submit a run

```sh
make submit-workflow REPOSITORY=julie-ng/aks-architect-ai ISSUE='<real-issue-number>'
```

- `TEMPLATE` defaults to `factory-v1`. Set `TEMPLATE=poc` for the other workflow.
- The target repository needs `main` and the flok GitHub App installed.
  - The App pushes task branches and opens pull requests.
  - `julieio-goose` authors and signs commits, so its public signing key must be registered. It needs no push access.
- Make passes only the overrides you set:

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
| `reviewer_max_turns` | `50` | `REVIEWER_MAX_TURNS` |
| `coder_fix_max_turns` | `100` | `CODER_FIX_MAX_TURNS` |

## License

[flok](https://github.com/flok-ai) workflows is licensed under the [GNU Affero General Public License v3.0 only](./LICENSE) (AGPL-3.0-only). Copies, modified versions and network deployments must keep the attribution described in [NOTICE](./NOTICE).

Versions up to and including v0.1.0 were released under the MIT License.
