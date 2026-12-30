#!/bin/sh
# Reviewer setup: writes the contract's inputs into /workspace.
sh /opt/flok/download-plan.sh || exit 1

gh issue view "$TASK_ISSUE" --repo "$TASK_REPOSITORY" \
  --json number,title,body,comments,url > /workspace/issue.json || exit 1
gh pr diff "$TASK_PR_URL" > /workspace/pr.diff
