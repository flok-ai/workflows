# AGENTS.md

## How workflows are wired

- Render and apply only from the repository root: `kubectl kustomize .`, `make update-workflow` or `make update-all-workflows`. `make update-workflow` applies only one WorkflowTemplate; changes to shared steps, recipes, scripts or ConfigMaps need `make update-all-workflows`. A workflow folder rendered alone keeps its `""` placeholders, which looks valid and is wrong.
- The root `kustomization.yaml` bundles the shared parts (`steps/`, `scripts/`, `recipes/`, `agent-env`, `agent-git-identity`) and each `workflows/<name>/` folder.
- A kustomization reads files only inside its own folder. Shared files live at the root, and the root generates their ConfigMaps.
- Do not use `--load-restrictor LoadRestrictionsNone`, Kustomize components or `nameSuffix`. Don't use a mechanism that is broader than the problem.

## Values

- `defaults.env` at the root holds the defaults for every workflow. `workflows/<name>/values.env` lists only the keys that differ for that workflow.
- The root builds a render-only ConfigMap `values-<name>` from `defaults.env`, then merges `values.env` on top (`behavior: merge`). The `config.kubernetes.io/local-config` annotation keeps it off the cluster.
- `workflows/<name>/replacements.yaml` copies each key into WorkflowTemplate `<name>`. The root lists it under `replacements`.
- Every value is a string. Turn limits reach containers as `STEP_MAX_TURNS`, Kubernetes accepts only strings as environment variable values, and Argo's full CRD schema types parameter `value` as a string.
- Give every replacement target an existing `value: ""` (or `image: ""`, or annotation `""`). A value created with `options.create: true` loses its quotes, so `"60"` renders as the number `60`.
- `AGENT_BASE_IMAGE` sets every agent container and init container image, and its `agent-base:<tag>` part sets `flok-ai.com/agent-image`. Pin by tag; ACR tags are immutable.
- Add a parameter or a workflow in all three places: `defaults.env`, the root generators, and the workflow's `replacements.yaml`.
- Kustomize cannot run commands. `make update-workflow` sets foreman's `workflows-version` from `git describe` after rendering (`scripts/stamp-workflows.yq`). Keep `workflow-type` a literal equal to the WorkflowTemplate name.

## Sharing and divergence

- Workflows change together by default. A change to `defaults.env`, `recipes/` or `scripts/` reaches every workflow.
- When a workflow diverges, copy only the diverging file into `workflows/<name>/` and generate it as a new ConfigMap from the root. The workflow then mounts that ConfigMap; the others keep the shared one.
- A deprecated workflow is frozen the same way: its files are copied into its folder.

## Names on the cluster

Names are explicit, with no generated suffix or hash. A workflow-specific copy is named `<thing>-<workflow>`.

| Repository | Cluster (namespace `agents`) |
|---|---|
| `steps/foreman.yaml`, `steps/run-reporter.yaml` | WorkflowTemplates `foreman`, `run-reporter` |
| `workflows/<name>/workflow.yaml` | WorkflowTemplate `<name>` |
| `scripts/` | ConfigMaps `foreman-scripts`, `run-reporter-scripts`, `agent-scripts` |
| `recipes/` | ConfigMap `recipes` |
| root `kustomization.yaml` literals | ConfigMaps `agent-env`, `agent-git-identity` |
| `workflows/<name>/<file>` copied after divergence | ConfigMap `<thing>-<name>`, for example `recipes-factory-v1` |
| `defaults.env` + `workflows/<name>/values.env` | none: `values-<name>` exists only during rendering |

- Applying replaces shared ConfigMaps for every workflow at once. Pods read them when they start, so steps of a run in progress that start after an apply use the new content.
