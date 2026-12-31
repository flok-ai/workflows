#!/bin/sh
set -eu

# shellcheck source=/dev/null
. /opt/flok/steps/shared/github-retry.sh

node /opt/flok/steps/shared/download-plan.ts
github_retry gh issue view "$TASK_ISSUE" --repo "$TASK_REPOSITORY" \
  --json number,title,body,comments,url > /workspace/issue.json
github_clone "$TASK_REPOSITORY" /workspace/repository -- --branch main
