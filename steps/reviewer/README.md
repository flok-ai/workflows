# Reviewer Step

## Inputs & Outputs

See [contract.yaml](contract.yaml).

## Phases

| Phase | Does |
|---|---|
| setup | Downloads the plan, the issue and the PR diff |
| work | Goose writes `review.md` and `.review-verdict`, offline |
| handoff | Posts `review.md` as a PR review comment |
| post | Reports the step |
