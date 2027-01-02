# Reviewer Step

## Inputs & Outputs

See [contract.yaml](contract.yaml).

## Phases

| Phase | Does |
|---|---|
| setup | Saves the PR number and commit SHAs in `/workspace/.review-pr.json`, downloads the plan and issue, checks out the captured head into `/workspace/repository`, installs npm dependencies for npm checkouts, and downloads the diff for the captured commits |
| work | Goose reads the checkout and diff, runs repository checks in the reviewer pod, then writes `review.md` and `.review-verdict` |
| handoff | Prepends a Verdict section to the posted review and attaches it to the saved head commit as a PR review comment |
| post | Reports the step |
