# Workflows

One folder per workflow. Each becomes one `WorkflowTemplate` on the cluster.

| Workflow | Status |
|---|---|
| [factory-v1](factory-v1/README.md) | Active. Agent steps run step images. |
| [poc](poc/README.md) | Frozen. See [below](#poc). |
| [agent-smoke-test](agent-smoke-test/README.md) | Checks the toolchain and credentials |

Wiring, values and naming rules: [AGENTS.md](AGENTS.md).

## factory-v1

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

- The TL;DRs aren't a step of their own. Foreman and run-reporter each ask Claude Haiku for a two-sentence summary, through the AI gateway.
- run-reporter runs after every run, including failures and deadlines.

## Dependencies

What each step calls while it runs:

| Step | platform-services | Azure Blob Storage | GitHub | AI gateway |
|---|---|---|---|---|
| foreman | registers the run | | reads the issue | issue TL;DR |
| planner | registers the plan, reports | uploads plan, transcript | checks branches, clones, reads the issue | Goose |
| coder, coder-fix | gets the plan's SAS URL, reports | downloads plan, uploads transcript | clones, pushes, opens or updates the PR | Goose |
| reviewer | gets the plan's SAS URL, reports | downloads plan, uploads transcript | reads issue and diff, posts the review | Goose |
| run-reporter | reports the run | | reads the PR | PR TL;DR |

- No step touches the database. Everything goes through platform-services.
- Blob Storage is reached only through short-lived SAS URLs that platform-services hands out.
- GitHub tokens come from the token broker. Secrets, such as the gateway key, are mounted from Key Vault when the pod starts.

## poc

The first workflow, frozen since 2026-12-30. It runs the same steps, but differently:

- Agent steps run the plain `agent-base` image, with steps inline in its `workflow.yaml`.
- Recipes and scripts are mounted from `ConfigMaps`, built from its own copies in `poc/`.

Details: [poc/README.md](poc/README.md).
