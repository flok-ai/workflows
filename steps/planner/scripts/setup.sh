#!/bin/sh
# Planner setup: runs in an init container (planner-entrypoint init),
# so the agent gets a read-only checkout. Was inline shell in workflow.yaml.
# On failure, writes the reason to /workspace/.setup-reason for run to print.
fail() {
  printf '%s\n' "$2" | tee /workspace/.setup-reason >&2
  exit "$1"
}

if ! refs=$(gh api "repos/$TASK_REPOSITORY/git/matching-refs/heads/agent/$TASK_ISSUE-" 2>/dev/null) ||
   ! branches=$(printf '%s' "$refs" | jq -er 'if type == "array" then map(.ref | sub("^refs/heads/"; "")) | join(", ") else error("Expected refs") end' 2>/dev/null); then
  fail 1 'Failed to check for existing task branches'
fi

if [ -n "$branches" ]; then
  fail 78 "Precondition failed: task branch already exists: $branches"
fi

gh repo clone "$TASK_REPOSITORY" /workspace/repository -- --branch main ||
  fail 1 'Failed to clone the planner checkout'

gh issue view "$TASK_ISSUE" --repo "$TASK_REPOSITORY" \
  --json number,title,body,comments,url > /workspace/issue.json ||
  fail 1 'Failed to fetch the planner issue'
