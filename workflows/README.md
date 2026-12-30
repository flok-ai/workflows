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
flowchart TD
  foreman["<strong>foreman</strong><br>registers the run<br>TL;DR of the issue"]
  planner["<strong>planner</strong><br>reads the repository<br>writes and uploads the plan"]
  coder["<strong>coder</strong><br>implements the plan<br>pushes a branch, opens the PR"]
  reviewer["<strong>reviewer</strong><br>reviews the PR against the plan<br>posts the review"]
  fix["<strong>coder-fix</strong><br>pushes one round of fixes"]
  reporter["<strong>run-reporter</strong> (onExit)<br>reports the outcome<br>TL;DR of the PR"]
  foreman --> planner --> coder --> reviewer
  reviewer -->|changes_requested| fix
  reviewer -->|approve| reporter
  fix --> reporter
```

The same workflow in Mermaid's [agentflow](https://mermaid.js.org/syntax/agentflow.html) syntax (trial):

```mermaid
agentflow TB
  foreman["<strong>foreman</strong><br>registers the run"]@{ shape: task }
  tldr["Issue and PR TL;DR<br>Claude Haiku"]@{ shape: tool }
  flow agents["Agent steps"]
    planner["<strong>planner</strong><br>writes and uploads the plan"]@{ shape: task }
    coder["<strong>coder</strong><br>implements the plan, opens the PR"]@{ shape: task }
    reviewer["<strong>reviewer</strong><br>reviews the PR against the plan"]@{ shape: task }
    verdict["Verdict?"]@{ shape: decision }
    fix["<strong>coder-fix</strong><br>pushes one round of fixes"]@{ shape: task }
    planner --> coder --> reviewer --> verdict
    verdict -- changes_requested --> fix
  end
  reporter["<strong>run-reporter</strong> (onExit)<br>reports the outcome"]@{ shape: action }
  foreman --> planner
  verdict -- approve --> reporter
  fix --> reporter
  foreman -.- tldr
  reporter -.- tldr
```

- The TL;DRs aren't a step of their own. Foreman and run-reporter each ask Claude Haiku for a two-sentence summary, through the AI gateway.
- run-reporter runs after every run, including failures and deadlines.

## Dependencies

What each step calls while it runs:

```mermaid
flowchart LR
  subgraph steps ["Steps"]
    foreman
    agents["planner, coder,<br>reviewer, coder-fix"]
    reporter["run-reporter"]
  end
  ps["platform-services"]
  db[("database")]
  blob["Azure Blob Storage"]
  gh["GitHub"]
  gw["Vercel AI Gateway"]
  foreman & agents & reporter --> ps
  foreman & agents & reporter --> gh
  foreman & agents & reporter --> gw
  agents -->|SAS URL from platform-services| blob
  ps --> db
```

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
