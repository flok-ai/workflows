#!/bin/sh
set -eu

sh /opt/flok/download-plan.sh
gh issue view "$TASK_ISSUE" --repo "$TASK_REPOSITORY" \
  --json number,title,body,comments,url > /workspace/issue.json
gh repo clone "$TASK_REPOSITORY" /workspace/repository -- --branch main
