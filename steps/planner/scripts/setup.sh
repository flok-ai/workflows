#!/bin/sh
# Planner setup: runs in an init container (planner-entrypoint init),
# so the agent gets a read-only checkout. Was inline shell in workflow.yaml.
# On failure, writes the reason to /workspace/.setup-reason for run to print.
# shellcheck source=/dev/null
. /opt/flok/steps/shared/github-retry.sh

fail() {
  printf '%s\n' "$2" | tee /workspace/.setup-reason >&2
  exit "$1"
}

github_setup_failed() {
  if [ "$1" -eq 75 ]; then
    fail 75 "GitHub unavailable: $2"
  fi
  fail 1 "$2"
}

refs=$(github_retry gh api "repos/$TASK_REPOSITORY/git/matching-refs/heads/agent/$TASK_ISSUE-") ||
  github_setup_failed "$?" 'task branch check failed'
branches=$(printf '%s' "$refs" | jq -er 'if type == "array" then map(.ref | sub("^refs/heads/"; "")) | join(", ") else error("Expected refs") end' 2>/dev/null) ||
  fail 1 'Task branch check failed: invalid GitHub response'

if [ -n "$branches" ]; then
  fail 78 "Precondition failed: task branch already exists: $branches"
fi

github_clone "$TASK_REPOSITORY" /workspace/repository -- --branch main ||
  github_setup_failed "$?" 'planner checkout clone failed'

github_retry gh issue view "$TASK_ISSUE" --repo "$TASK_REPOSITORY" \
  --json number,title,body,comments,url > /workspace/issue.json ||
  github_setup_failed "$?" 'planner issue lookup failed'
