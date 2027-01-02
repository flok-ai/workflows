# Coder Step

## Inputs & Outputs

See [contract.yaml](contract.yaml).

## Phases

| Phase | Does |
|---|---|
| setup | Downloads and verifies the plan, fetches the issue, clones `main`, and installs npm dependencies for npm checkouts |
| work | Goose implements the plan on a local task branch, signs commits, and drafts the PR |
| handoff | Validates and pushes the task branch, opens the PR, and records `.pr-url` |
| post | Reports the step and its branch |
