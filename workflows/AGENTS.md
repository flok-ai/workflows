# AGENTS.md

## How workflows are wired

- Render and apply only from the repository root: `kubectl kustomize .`, `make update-workflow` or `make update-all-workflows`. `make update-workflow` applies only one WorkflowTemplate; changes to shared steps (including `steps/<step>/workflow-template.yaml`), scripts or ConfigMaps need `make update-all-workflows`. A workflow folder rendered alone keeps its `""` placeholders, which looks valid and is wrong.
- The root `kustomization.yaml` bundles the shared parts (the step templates in `steps/`, `agent-env`, `agent-git-identity`) and each `workflows/<name>/` folder.
- Agent steps get their recipe and scripts from their step image, built by `docker-bake.hcl` from `steps/<step>/`. Only `poc` still mounts them from ConfigMaps.
- A kustomization reads files only inside its own folder. A workflow generates ConfigMaps from its own files in its own `kustomization.yaml`, as `poc` does. The root generates only shared ConfigMaps.
- Do not use `--load-restrictor LoadRestrictionsNone`, Kustomize components or `nameSuffix`. Don't use a mechanism that is broader than the problem.

## Values

- `defaults.env` at the root holds the defaults for every workflow. `workflows/<name>/values.env` lists only the keys that differ for that workflow.
- The root builds a render-only ConfigMap `values-<name>` from `defaults.env`, then merges `values.env` on top (`behavior: merge`). The `config.kubernetes.io/local-config` annotation keeps it off the cluster.
- `workflows/<name>/replacements.yaml` copies each key into WorkflowTemplate `<name>`. The root lists it under `replacements`.
- Every value is a string. Turn limits reach containers as `STEP_MAX_TURNS`, Kubernetes accepts only strings as environment variable values, and Argo's full CRD schema types parameter `value` as a string.
- Give every replacement target an existing `value: ""` (or `image: ""`, or annotation `""`). A value created with `options.create: true` loses its quotes, so `"60"` renders as the number `60`.
- The agent-base tag lives in `docker-bake.hcl` for step images. Only `poc` and `agent-smoke-test` still set `AGENT_BASE_IMAGE` in their `values.env`: it sets their agent container images, and in `poc` its `agent-base:<tag>` part sets `flok-ai.com/agent-image`. Pin by tag; ACR tags are immutable.
- Add a parameter or a workflow in all three places: `defaults.env`, the root generators, and the workflow's `replacements.yaml`.
- Kustomize cannot run commands. `make render-workflows` stamps foreman's `workflows-version` and the step image tags from `git describe` after Kustomize (`scripts/stamp-workflows.yq`). Keep `workflow-type` a literal equal to the WorkflowTemplate name.

## Sharing and divergence

- Workflows change together by default. A change to `steps/foreman/`, `steps/run-reporter/` or `scripts/` reaches every workflow except the frozen `poc`, which has its own copies. A change to `defaults.env` or an agent step in `steps/<step>/` reaches every workflow except the frozen `poc`.
- When a workflow's agent step diverges, copy only that step folder into `workflows/<name>/<step>/` and add a Bake target `<step>-<name>` (see the commented example in `docker-bake.hcl`). The others keep the shared step.
- A diverging ConfigMap file is copied into `workflows/<name>/` and generated as a new ConfigMap from that folder's `kustomization.yaml`.
- A deprecated workflow is frozen by copying its files into its folder, as `poc` is.

## Names on the cluster

Names are explicit, with no generated suffix or hash. A workflow-specific copy is named `<thing>-<workflow>`.

| Repository | Cluster (namespace `agents`) |
|---|---|
| `steps/<step>/workflow-template.yaml` | WorkflowTemplate `<step>`, running image `workflows/<step>`, for all six steps including `foreman` and `run-reporter` |
| `workflows/<name>/workflow.yaml` | WorkflowTemplate `<name>` |
| `workflows/poc/recipes/`, `workflows/poc/scripts/` | ConfigMaps `recipes-poc`, `agent-scripts-poc`, `foreman-scripts-poc`, `run-reporter-scripts-poc` |
| `workflows/poc/foreman.yaml`, `workflows/poc/run-reporter.yaml` | WorkflowTemplates `foreman-poc`, `run-reporter-poc` |
| root `kustomization.yaml` literals | ConfigMaps `agent-env`, `agent-git-identity` |
| `workflows/<name>/<step>/` copied after divergence | WorkflowTemplate and image `<step>-<name>`, for example `reviewer-factory-v1` |
| `workflows/<name>/<file>` copied after divergence | ConfigMap `<thing>-<name>` |
| `defaults.env` + `workflows/<name>/values.env` | none: `values-<name>` exists only during rendering |

- Applying replaces shared ConfigMaps for every workflow at once. Pods read them when they start, so steps of a run in progress that start after an apply use the new content.
