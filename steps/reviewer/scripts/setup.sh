#!/bin/sh
# Reviewer setup: writes the contract's inputs into /workspace.
set -eu

# shellcheck source=/dev/null
. /opt/flok/github-retry.sh

sh /opt/flok/download-plan.sh
github_retry gh issue view "$TASK_ISSUE" --repo "$TASK_REPOSITORY" \
  --json number,title,body,comments,url > /workspace/issue.json

github_retry gh pr view "$TASK_PR_URL" --json number,baseRefOid,headRefOid > /workspace/.review-pr.json
# Compare the captured commits so a push during setup cannot change the diff.
comparison=$(jq -er '.baseRefOid + "..." + .headRefOid' /workspace/.review-pr.json)
github_retry gh api -H 'Accept: application/vnd.github.diff' \
  "repos/$TASK_REPOSITORY/compare/$comparison" > /workspace/pr.diff
