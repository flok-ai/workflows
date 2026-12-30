# Planner Step

## Inputs & Outputs

See [contract.yaml](contract.yaml).

## Phases

| Phase | Does |
|---|---|
| setup | Runs in an init container (`planner-entrypoint init`). Fails with 78 if an `agent/<issue>-` branch exists, then clones `main` and fetches the issue. |
| work | Goose reads the local issue and checkout and writes the plan and assessment |
| handoff | Uploads and confirms the plan, then creates `.plan-uploaded` |
| post | Reports the step and its assessment |
