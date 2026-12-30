#!/bin/sh
set -eu

cd /workspace/repository
branch=$(git branch --show-current)
case "$TASK_ISSUE" in
  ''|*[!0-9]*) printf '%s\n' 'Invalid task issue number' >&2; exit 1 ;;
esac
if ! printf '%s\n' "$branch" | grep -Eq "^agent/$TASK_ISSUE-[a-z0-9]+(-[a-z0-9]+){1,3}$"; then
  printf '%s\n' 'Invalid task branch name' >&2
  exit 1
fi
title=$(cat /workspace/pr-title.txt)
case "$title" in
  ''|*'
'*) printf '%s\n' 'PR title must be one non-empty line' >&2; exit 1 ;;
esac
test -s /workspace/pr-body.md
if [ "$(git rev-parse HEAD)" = "$(git rev-parse refs/heads/main)" ]; then
  printf '%s\n' 'No task commits to push' >&2
  exit 1
fi
existing=$(git ls-remote --heads origin "refs/heads/$branch")
if [ -n "$existing" ]; then
  printf '%s\n' 'Task branch already exists on origin' >&2
  exit 1
fi
# An empty lease requires the remote branch to be absent, even if it appeared
# after the check above. It cannot replace an existing remote commit.
git push --force-with-lease="refs/heads/$branch:" -u origin "refs/heads/$branch"

gh pr create --repo "$TASK_REPOSITORY" --base main --head "$branch" \
  --title "$title" --body-file /workspace/pr-body.md
pr_url=$(gh pr view "$branch" --repo "$TASK_REPOSITORY" --json url -q .url)
test -n "$pr_url"
printf '%s\n' "$pr_url" > /workspace/.pr-url
