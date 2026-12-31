#!/bin/sh
set -eu

# shellcheck source=/dev/null
. /opt/flok/steps/shared/github-retry.sh

cd /workspace/repository
test -s /workspace/reply.md
pr=$(github_retry gh pr view "$TASK_PR_URL" --json url,state,isCrossRepository,headRefName,headRefOid)
pr_branch=$(printf '%s' "$pr" | jq -er --arg repo "$TASK_REPOSITORY" '
  select(.state == "OPEN" and .isCrossRepository == false) |
  select(.url | ascii_downcase | startswith("https://github.com/" + ($repo | ascii_downcase) + "/pull/")) |
  .headRefName | select(length > 0 and . != "main")
') || { printf '%s\n' 'Expected an open PR on a non-main branch of the task repository' >&2; exit 1; }

if [ "$(git branch --show-current)" != "$pr_branch" ]; then
  printf '%s\n' 'Checkout does not match the PR head branch' >&2
  exit 1
fi
pr_head=$(printf '%s' "$pr" | jq -er '.headRefOid')
fix_head=$(git rev-parse HEAD)
if [ "$fix_head" = "$pr_head" ] || ! git merge-base --is-ancestor "$pr_head" "$fix_head"; then
  printf '%s\n' 'Expected fix commits on top of the current PR head' >&2
  exit 1
fi
github_retry git push origin "$fix_head:refs/heads/$pr_branch" > /dev/null
github_once gh pr comment "$TASK_PR_URL" --body-file /workspace/reply.md > /dev/null
printf '%s\n' "$fix_head" > /workspace/.fix-pushed
