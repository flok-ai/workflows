#!/bin/sh
set -eu

sh /opt/flok/download-plan.sh
gh issue view "$TASK_ISSUE" --repo "$TASK_REPOSITORY" \
  --json number,title,body,comments,url > /workspace/issue.json
gh repo clone "$TASK_REPOSITORY" /workspace/repository
cd /workspace/repository
gh pr checkout "$TASK_PR_URL"

gh pr view "$TASK_PR_URL" --json reviews --jq '
  [.reviews[] | select(
    (.author.login == "flok-ai[bot]" or .author.login == "flok-ai") and
    .state == "COMMENTED" and
    (.body | split("\n") | map(select(length > 0)) | last) == "Verdict: changes_requested"
  )] | last | .body // error("Reviewer comment not found")' > /workspace/review.md
test -s /workspace/review.md
