# Workflows

One folder per workflow. Each becomes one `WorkflowTemplate` on the cluster.

| Workflow | Status |
|---|---|
| [factory-v1](factory-v1/README.md) | Active. Agent steps run step images. |
| [poc](poc/README.md) | Frozen. See [below](#poc). |
| [agent-smoke-test](agent-smoke-test/README.md) | Checks the toolchain and credentials |

A workflow is plumbing. Each agent step (planner, coder, reviewer, coder-fix) is a `WorkflowTemplate` of its own, with its own image, and workflows call it by reference (`templateRef`).

- Mental model: [plumbing and steps](../README.md#plumbing-and-steps) in the root README
- Step templates and images: [steps/README.md](../steps/README.md)
- Wiring, values and naming rules: [AGENTS.md](AGENTS.md)

## factory-v1

### Files

```
factory-v1/
├── kustomization.yaml     # adds workflow.yaml to the root bundle
├── values.env             # keys that differ from ../../defaults.env (none yet)
├── replacements.yaml      # copies each value into a parameter of workflow.yaml
└── workflow.yaml          # the plumbing: steps, order, parameters
```

How a value gets into the template:

1. The root `kustomization.yaml` merges `defaults.env` and `values.env` into `values-factory-v1`, a `ConfigMap` that exists only during rendering.
2. `replacements.yaml` copies each key into the matching `value: ""` in `workflow.yaml`.
3. `make submit-workflow` can still override any parameter for one run.

### Flow Diagram

The factory-v1 (and frozen poc) workflow:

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

- The TL;DRs aren't a step of their own. Foreman and run-reporter each ask Claude Haiku for a two-sentence summary through the AI gateway, with [tldr.ts](../scripts/tldr.ts).
- [run-reporter](../scripts/run-reporter.ts) runs after every run, including failures and deadlines.

## poc

The first workflow, called `initial-release` until it was renamed on 2026-12-29. Frozen since 2026-12-30. It runs the same steps, but differently:

- Agent steps run the plain `agent-base` image, with steps inline in its `workflow.yaml`.
- Recipes and scripts are mounted from `ConfigMaps`, built from its own copies in `poc/`.

Details: [poc/README.md](poc/README.md).
