#!/bin/sh
# Register, upload, and confirm the plan before marking it delivered.
set -eu

base=http://platform-services.platform.svc.cluster.local
size=$(stat -c %s /workspace/plan.md)
test "$size" -gt 0
test "$size" -le 1000000
hash=$(sha256sum /workspace/plan.md)
hash=${hash%% *}
token=$(cat /var/run/secrets/platform-services/token)
registered=$(curl --fail --silent -X POST "$base/api/artifacts" \
  -H "Authorization: Bearer $token" \
  -H 'Content-Type: application/json' \
  -d '{"name":"plan","contentType":"text/markdown"}')
id=$(printf '%s' "$registered" | jq -er '.id')
upload_url=$(printf '%s' "$registered" | jq -er '.upload.url')
curl --fail --silent -X PUT "$upload_url" \
  -H 'x-ms-blob-type: BlockBlob' -H 'Content-Type: text/markdown' \
  --data-binary @/workspace/plan.md -o /dev/null
report=$(jq -n --argjson size "$size" --arg hash "$hash" \
  '{state:"uploaded",sizeBytes:$size,sha256:$hash}')
completed=$(curl --fail --silent -X PUT "$base/api/artifacts/$id" \
  -H "Authorization: Bearer $token" \
  -H 'Content-Type: application/json' -d "$report")
printf '%s' "$completed" | jq -e '.state == "uploaded"' > /dev/null
printf 'Plan uploaded and reported\n'
touch /workspace/.plan-uploaded
