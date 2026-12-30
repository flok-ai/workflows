#!/bin/sh
# Download the single uploaded plan and verify its size and SHA-256.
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
