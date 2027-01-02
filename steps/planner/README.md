# Planner Step

## Inputs & Outputs

See [contract.yaml](contract.yaml).

## Phases

| Phase | Does |
|---|---|
| setup | Runs in the main container. Fails with 78 if a branch starts with `agent/<issue>-`. Otherwise, saves the issue and clones `main` into a writable checkout. |
| work | Goose reads the local issue and checkout and writes the plan and assessment |
| handoff | Uploads and confirms the plan, then creates `.plan-uploaded` |
| post | Reports the step and its assessment |

The broker gives the planner a read-only GitHub token. The recipe tells the planner to leave the local checkout alone. Handoff uploads the plan to platform-services.
