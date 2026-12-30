#!/bin/sh
# SKETCH. Reviewer setup: writes the contract's inputs into /workspace.
# Was fetch_review_inputs in scripts/reviewer.sh, unchanged.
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
