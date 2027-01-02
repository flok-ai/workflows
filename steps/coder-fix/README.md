# Coder-fix Step

Runs only when the reviewer requests changes.

## Inputs & Outputs

See [contract.yaml](contract.yaml).

## Phases

| Phase | Does |
|---|---|
| setup | Downloads and verifies the plan, fetches the issue, checks out the PR, installs npm dependencies for npm checkouts, and saves the review |
| work | Goose makes signed fix commits locally and drafts the reply |
| handoff | Verifies the PR branch, pushes the fixes, posts the reply, and records `.fix-pushed` |
| post | Reports the step |
