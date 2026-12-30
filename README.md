# [flok](https://github.com/flok-ai) workflows

Argo `WorkflowTemplates` that take a GitHub issue to a pull request with AI agents. Each agent step runs its own container image, with its Goose recipe and the scripts it needs baked in.

## Repository

This project is organized as follows:

```
.
├── defaults.env         # model and turn limit per agent step, for every workflow
├── docker-bake.hcl      # step image builds and the agent-base tag
├── docs/                # decision log, models and prompt caching
├── scripts/             # TypeScript for foreman and run-reporter, render helpers
├── steps/               # one folder per agent step, plus foreman and run-reporter
│   ├── planner/
│   ├── coder/
│   ├── reviewer/
│   └── coder-fix/
└── workflows/           # one folder per workflow
    ├── factory-v1/
    ├── poc/
    └── agent-smoke-test/
```

`scripts/`, `steps/` and every step and workflow folder have their own README.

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
- `foreman` and `run-reporter` are ConfigMap-based: [scripts/README.md](scripts/README.md).
- The four agent steps are image-based: [steps/README.md](steps/README.md).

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

### Plumbing and steps

- `workflows/<name>/workflow.yaml` is plumbing: which steps run, in what order, with which parameters.
- `steps/<step>/workflow-template.yaml` is how a step's pod runs: image, ServiceAccount, secret mounts, deadline. Workflows call it through `templateRef`.
- Consequence: `make update-workflow` applies only the plumbing. A change to a step template needs `make update-all-workflows`.

> [!IMPORTANT]
> Legacy [`poc` workflow](workflows/poc/README.md) works differently: its steps are inline, and it mounts recipes and scripts from `ConfigMaps`.

### Versioning

There are three version numbers, all different.

#### Container Images

1. **[agent-base](https://github.com/flok-ai/agent-images) tag:** the toolchain (Goose, `gh`, Git, Node, the model provider).
   - Pinned in [docker-bake.hcl](docker-bake.hcl).
   - Git release `v0.6.0` – prefixed with a `v`
   - Image tag `agent-base:0.6.0` – _without_ the `v` prefix
2. **[Step image](./steps/) tag:** one image per agent step
   - Tagged with this repository's commit
   - Local builds (used for evals) are tagged `local`

> [!NOTE]
> Builds and publishes not wired up yet. Renders do not yet stamp their tags.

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
| `reviewer_max_turns` | `50` | `REVIEWER_MAX_TURNS` |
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
