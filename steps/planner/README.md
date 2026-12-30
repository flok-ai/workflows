# Planner Step

## Inputs & Outputs

See [contract.yaml](contract.yaml).

## Phases

| Phase | Does |
|---|---|
| setup | Runs in an init container (`planner-entrypoint init`). Fails with 78 if an `agent/<issue>-` branch exists, then clones `main`. |
| work | Goose writes and uploads the plan |
| post | Reports the step and its assessment |
