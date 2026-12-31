# factory-v1

[`workflow.yaml`](workflow.yaml) is the actively developed issue-to-PR workflow. It is plumbing only: each agent step runs its step image through `templateRef` to [`steps/<step>/workflow-template.yaml`](../../steps/README.md).

## Files

```
factory-v1/
├── kustomization.yaml     # includes workflow.yaml, steps and ConfigMaps
├── defaults.env            # model and turn limit defaults
├── values.env              # overrides to those defaults
├── overlay/                # template and rules for generated builds
├── replacements.yaml      # copies each value into a parameter of workflow.yaml
└── workflow.yaml          # the plumbing: steps, order, parameters
```

How a value gets into the template:

1. The local `kustomization.yaml` merges `defaults.env` and `values.env` into `values-factory-v1`, a `ConfigMap` that exists only during rendering.
2. `replacements.yaml` copies each key into the matching `value: ""` in `workflow.yaml`.
3. `make submit-workflow` can still override any parameter for one run.

## The Research, Plan, Implement (RPI) Pattern

This workflow implements the [Research, Plan, Implement (RPI) Pattern](https://goose-docs.ai/docs/tutorials/rpi/) first introduced by [HumanLayer](https://github.com/humanlayer/advanced-context-engineering-for-coding-agents/blob/main/ace-fca.md).

### Flow Diagram

This diagram illustrates the factory-v1 and poc workflows as of 2026.12.31:

```mermaid
agentflow TB
  flow foreman["<strong>foreman</strong>"]
    summarize_issue["Summarize the issue"]@{ shape: tool }
    register["Register the run"]@{ shape: task }
    summarize_issue --> register
  end
  flow agents["Agent steps"]
    planner["<strong>planner</strong>"]@{ shape: task }
    coder["<strong>coder</strong>"]@{ shape: task }
    reviewer["<strong>reviewer</strong>"]@{ shape: task }
    verdict["Verdict?"]@{ shape: decision }
    fix["<strong>coder-fix</strong>"]@{ shape: task }
    planner --> coder --> reviewer --> verdict
    verdict -- changes_requested --> fix
  end
  flow reporter["<strong>run-reporter</strong> (onExit)"]
    summarize_pr["Summarize the PR"]@{ shape: tool }
    report["Report the run"]@{ shape: task }
    summarize_pr --> report
  end
  register --> planner
  verdict -- approve --> summarize_pr
  fix --> summarize_pr
```

- The TL;DRs aren't a step of their own. Foreman and run-reporter each ask Claude Haiku for a two-sentence summary through the AI gateway, with [tldr.ts](../../scripts/tldr.ts).
- [run-reporter](../../scripts/run-reporter.ts) runs after every run, including failures and deadlines.
- The workflow is under active development and does not yet include all features of the RPI pattern.

## Where settings live

| Setting | Where |
|---|---|
| Model and turn limit per step | [`defaults.env`](defaults.env), overridden in [`values.env`](values.env). Copied into the template by [`replacements.yaml`](replacements.yaml); see [../AGENTS.md](../AGENTS.md). |
| Recipes, phase scripts, contracts | Baked into each step image from `steps/<step>/` |
| Image, ServiceAccount, secret mounts, deadline, security context | Each step's `workflow-template.yaml` |
| `GOOSE_PROVIDER`, `GOOSE_MODE`, `GOOSE_TELEMETRY_ENABLED` | `agent-base` image defaults from 0.6.0 |
| `GH_TOKEN_BROKER_URL` | `ConfigMap` `agent-env` from the local `kustomization.yaml`, loaded by every agent container |
| `GIT_USER_NAME`, `GIT_USER_EMAIL` | `ConfigMap` `agent-git-identity`, loaded by planner, coder and coder-fix. The reviewer never commits. |

`executor` and `automountServiceAccountToken` are set at workflow level and again in every step template, because workflow-level settings don't travel with `templateRef`.

## Override for a single run

Pass only the parameters that change; the rest keep their defaults.

```sh
make submit-workflow REPOSITORY=owner/repo ISSUE=n CODER_MAX_TURNS=200
```

Open item: check a generated pod to confirm that pod-level `runAsUser: 1000` also applies to Argo's `init` and `wait` containers.
