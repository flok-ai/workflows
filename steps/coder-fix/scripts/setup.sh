#!/bin/sh
set -eu

# shellcheck source=/dev/null
. /opt/flok/steps/shared/github-retry.sh

node /opt/flok/steps/shared/download-plan.ts
github_retry gh issue view "$TASK_ISSUE" --repo "$TASK_REPOSITORY" \
  --json number,title,body,comments,url > /workspace/issue.json
github_clone "$TASK_REPOSITORY" /workspace/repository
cd /workspace/repository
github_retry gh pr checkout "$TASK_PR_URL" > /dev/null

github_retry gh pr view "$TASK_PR_URL" --json reviews --jq '
  [.reviews[] | select(
    (.author.login == "flok-ai[bot]" or .author.login == "flok-ai") and
    .state == "COMMENTED" and
    (.body | split("\n") | map(select(length > 0)) | last) == "Verdict: changes_requested"
  )] | last | .body // error("Reviewer comment not found")' > /workspace/review.md
test -s /workspace/review.md
