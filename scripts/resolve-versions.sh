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

# Both Make targets resolve the agent steps in the bundle they render.
entries=$(yq -N -r --from-file scripts/select-agent-images.yq "$2")
if [ -z "$entries" ]; then
  printf '%s\n' 'No agent steps found in the workflow bundle' >&2
  exit 1
fi

printf 'workflowsVersion: "%s"\nsteps:\n' "$workflows_version"
while IFS='|' read -r step configured image tag; do
  if [ -z "$step" ]; then
    continue
  fi
  if [ "$configured" != true ] ||
    ! printf '%s\n' "$image" | grep -Eq '^[a-z0-9]+([._/-][a-z0-9]+)*$' ||
    ! printf '%s\n' "$tag" | grep -Eq '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$'; then
    printf '%s\n' "No valid image and tag configured for $step in agent-images.versions.yaml" >&2
    exit 1
  fi

  if ! digest=$(az acr repository show --name "$registry_name" --image "$image:$tag" \
    --query digest --output tsv --only-show-errors); then
    printf '%s\n' "Could not resolve $image:$tag in ACR (step $step)" >&2
    exit 1
  fi
  if ! printf '%s\n' "$digest" | grep -Eq '^sha256:[0-9a-f]{64}$'; then
    printf '%s\n' "ACR did not return a digest for $image:$tag (step $step)" >&2
    exit 1
  fi

  printf '  %s:\n    image: "%s"\n    tag: "%s"\n    digest: "%s"\n' "$step" "$image" "$tag" "$digest"
done <<EOF_ENTRIES
$entries
EOF_ENTRIES
