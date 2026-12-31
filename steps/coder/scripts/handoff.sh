#!/bin/sh
set -eu

# shellcheck source=/dev/null
. /opt/flok/github-retry.sh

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
task_head=$(git rev-parse HEAD)
main_head=$(git rev-parse refs/heads/main)
if [ "$task_head" = "$main_head" ]; then
  printf '%s\n' 'No task commits to push' >&2
  exit 1
fi

task_ref="refs/heads/$branch"
existing=$(github_retry git ls-remote --heads origin "$task_ref")
if [ -n "$existing" ]; then
  printf '%s\n' 'Task branch already exists on origin' >&2
  exit 1
fi

push_task_branch() {
  # An empty lease prevents overwriting a branch created after the precheck.
  if push_error=$(github_attempt git push --force-with-lease="$task_ref:" -u origin "$task_ref" 2>&1 > /dev/null); then
    return 0
  else
    push_status=$?
  fi

  # A previous attempt may have landed even though its response was lost.
  if [ "$1" -gt 1 ]; then
    if remote=$(github_attempt git ls-remote --heads origin "$task_ref"); then
      if [ "${remote%%[[:space:]]*}" = "$task_head" ]; then
        return 0
      fi
    else
      return "$?"
    fi
  fi
  if [ -n "$push_error" ]; then
    printf '%s\n' "$push_error" >&2
  fi
  return "$push_status"
}

create_task_pr() {
  if [ "$1" -gt 1 ]; then
    # An empty list means no matching PR. A failed lookup must not trigger
    # another create, since the first attempt could have reached GitHub.
    found=$(github_attempt gh pr list --repo "$TASK_REPOSITORY" --state open \
      --base main --head "$branch" --json url,isCrossRepository \
      --jq 'map(select(.isCrossRepository == false)) | .[0].url // empty') || return "$?"
    if [ -n "$found" ]; then
      printf '%s\n' "$found"
      return 0
    fi
  fi

  github_attempt gh pr create --repo "$TASK_REPOSITORY" --base main --head "$branch" \
    --title "$title" --body-file /workspace/pr-body.md
}

github_retry --function push_task_branch
pr_url=$(github_retry --function create_task_pr)
test -n "$pr_url"
printf '%s\n' "$pr_url" > /workspace/.pr-url
