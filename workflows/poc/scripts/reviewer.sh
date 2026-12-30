#!/bin/sh

started_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
# By convention, 143 means ended by SIGTERM.
trap 'trap "" TERM; node /scripts/report-step.ts "$started_at" 143; exit 143' TERM
fetch_review_inputs() (
  base=http://platform-services.platform.svc.cluster.local
  token=$(cat /var/run/secrets/platform-services/token) || exit 1
  listed=$(curl --fail --silent --show-error "$base/api/artifacts" \
    -H "Authorization: Bearer $token") || exit 1
  plan=$(printf '%s' "$listed" | jq -ce \
    '[.artifacts[] | select(.name == "plan" and .state == "uploaded")] |
     if length == 1 then .[0] else error("Expected one uploaded plan") end') || exit 1
  id=$(printf '%s' "$plan" | jq -er '.id') || exit 1
  expected_size=$(printf '%s' "$plan" | jq -er '.sizeBytes') || exit 1
  expected_hash=$(printf '%s' "$plan" | jq -er '.sha256') || exit 1
  sas=$(curl --fail --silent --show-error "$base/api/artifacts/$id/sas" \
    -H "Authorization: Bearer $token") || exit 1
  download_url=$(printf '%s' "$sas" | jq -er '.url') || exit 1
  # Keep the signed download URL out of error logs.
  curl --fail --silent -o /workspace/plan.md "$download_url" ||
    { printf '%s\n' 'Plan download failed' >&2; exit 1; }
  actual_size=$(stat -c %s /workspace/plan.md) || exit 1
  actual_hash=$(sha256sum /workspace/plan.md) || exit 1
  if [ "$actual_size" != "$expected_size" ] ||
     [ "${actual_hash%% *}" != "$expected_hash" ]; then
    printf '%s\n' 'Plan integrity check failed' >&2
    exit 1
  fi
  printf '%s\n' 'Plan downloaded and verified'

  gh issue view "$TASK_ISSUE" --repo "$TASK_REPOSITORY" \
    --json number,title,body,comments,url > /workspace/issue.json || exit 1
  gh pr diff "$TASK_PR_URL" > /workspace/pr.diff
)

# Compare the complete verdict file so only the two exact values pass.
fetch_review_inputs &&
  goose run --name step --recipe /recipes/reviewer.yaml --max-turns "$STEP_MAX_TURNS" &&
  (printf %s approve | cmp -s /workspace/.review-verdict - ||
   printf %s changes_requested | cmp -s /workspace/.review-verdict -) &&
  test -s /workspace/review.md &&
  gh pr review "$TASK_PR_URL" --comment --body-file /workspace/review.md
exit_code=$?
node /scripts/report-step.ts "$started_at" "$exit_code"
exit "$exit_code"
