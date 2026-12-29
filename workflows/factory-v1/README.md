# factory-v1

[`workflow.yaml`](workflow.yaml) is the actively developed issue-to-PR workflow. It runs the same steps as [`poc`](../poc/workflow.yaml) with the same recipes, scripts, models and image, so the two can be compared in evals before factory-v1 diverges.

## Where settings live

| Setting | Where |
|---|---|
| Model and turn limit per step, agent image | [`../../defaults.env`](../../defaults.env), overridden per workflow in [`values.env`](values.env). Copied into the template by [`replacements.yaml`](replacements.yaml); see [../AGENTS.md](../AGENTS.md). |
| `GOOSE_PROVIDER`, `GOOSE_MODE`, `GOOSE_TELEMETRY_ENABLED` | `agent-base` image defaults from 0.6.0 |
| `GH_TOKEN_BROKER_URL` | ConfigMap `agent-env` from the root `kustomization.yaml`, loaded by every agent container |
| `GIT_USER_NAME`, `GIT_USER_EMAIL` | ConfigMap `agent-git-identity` from the root `kustomization.yaml`, loaded by planner, coder and coder-fix. The reviewer never commits. |
| Recipes, `reviewer.sh`, `report-step.ts` | Shared ConfigMaps `recipes` and `agent-scripts`, from the root `recipes/` and `scripts/` |
| `runAsNonRoot`, `runAsUser`, `runAsGroup`, `seccompProfile` | Pod level, `spec.securityContext`. Containers keep only `allowPrivilegeEscalation` and `capabilities`, which Kubernetes allows only per container. |
| `executor`, `automountServiceAccountToken` | Workflow level only, also set by the controller's `workflowDefaults` |

Each step still sets its own service account, deadline, secret provider class, `wait` mount patch, outputs, recipe mount and main command, because these differ by role.

Repeated volumes, mounts and environment variables use YAML anchors. `&name` marks a block where it first appears, in the planner or coder template. `*name` later inserts a copy of that block. Anchors resolve when the file is parsed, so the rendered template contains every block in full.

## Override for a single run

Pass only the parameters that change; the rest keep their defaults.

```sh
make submit-workflow REPOSITORY=owner/repo ISSUE=n CODER_MAX_TURNS=200
```

Open item: check a generated pod to confirm that pod-level `runAsUser: 1000` also applies to Argo's `init` and `wait` containers.
