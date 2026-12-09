#!/bin/sh
set -eu

registry=$1
registry_name=${registry%.azurecr.io}
if [ "$registry" = "$registry_name" ] || ! printf '%s\n' "$registry_name" | grep -Eq '^[a-z0-9]+$'; then
  printf '%s\n' 'ACR must be a registry host ending in .azurecr.io' >&2
  exit 1
fi

workflows_version=$(git describe --tags --always --dirty)
if ! printf '%s\n' "$workflows_version" | grep -Eq '^[0-9A-Za-z][0-9A-Za-z._+-]{0,99}$'; then
  printf '%s\n' 'Git version does not match the platform-services version format' >&2
  exit 1
fi

release=$(cat agent-image-version)
if ! printf '%s\n' "$release" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'; then
  printf '%s\n' 'agent-image-version must contain a v-prefixed release version' >&2
  exit 1
fi
# The agent-images release workflow strips the Git tag's v prefix in ACR.
tag=${release#v}

digest=$(az acr repository show --name "$registry_name" --image "agent-base:$tag" \
  --query digest --output tsv --only-show-errors)
if ! printf '%s\n' "$digest" | grep -Eq '^sha256:[0-9a-f]{64}$'; then
  printf '%s\n' "ACR did not return a digest for agent-base:$tag" >&2
  exit 1
fi

printf '%s %s %s\n' "$workflows_version" "$tag" "$digest"
