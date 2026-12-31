# Reviewer Step

## Inputs & Outputs

See [contract.yaml](contract.yaml).

## Phases

| Phase | Does |
|---|---|
| setup | Downloads the plan and issue, saves the PR number and commit SHAs in `/workspace/.review-pr.json`, and downloads the diff for those commits |
| work | Goose writes `review.md` and `.review-verdict`, offline |
| handoff | Prepends a Verdict section to the posted review and attaches it to the saved head commit as a PR review comment |
| post | Reports the step |
