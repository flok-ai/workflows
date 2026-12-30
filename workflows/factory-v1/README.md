# factory-v1

[`workflow.yaml`](workflow.yaml) is the actively developed issue-to-PR workflow. It is plumbing only: each agent step runs its step image through `templateRef` to [`steps/<step>/workflow-template.yaml`](../../steps/README.md).

[`workflow.inline.yaml`](workflow.inline.yaml) is the same workflow with the steps inline, kept for comparison and not rendered.

## Where settings live

| Setting | Where |
|---|---|
| Model and turn limit per step | [`../../defaults.env`](../../defaults.env), overridden per workflow in [`values.env`](values.env). Copied into the template by [`replacements.yaml`](replacements.yaml); see [../AGENTS.md](../AGENTS.md). |
| Recipes, phase scripts, contracts | Baked into each step image from `steps/<step>/` |
| Image, ServiceAccount, secret mounts, deadline, security context | Each step's `workflow-template.yaml` |
| `GOOSE_PROVIDER`, `GOOSE_MODE`, `GOOSE_TELEMETRY_ENABLED` | `agent-base` image defaults from 0.6.0 |
| `GH_TOKEN_BROKER_URL` | `ConfigMap` `agent-env` from the root `kustomization.yaml`, loaded by every agent container |
| `GIT_USER_NAME`, `GIT_USER_EMAIL` | `ConfigMap` `agent-git-identity`, loaded by planner, coder and coder-fix. The reviewer never commits. |

`executor` and `automountServiceAccountToken` are set at workflow level and again in every step template, because workflow-level settings don't travel with `templateRef`.

## Override for a single run

Pass only the parameters that change; the rest keep their defaults.

```sh
make submit-workflow REPOSITORY=owner/repo ISSUE=n CODER_MAX_TURNS=200
```

Open item: check a generated pod to confirm that pod-level `runAsUser: 1000` also applies to Argo's `init` and `wait` containers.
