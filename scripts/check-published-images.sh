#!/bin/sh
# Checks that every step image a render references is published in ACR, before a deploy
# applies templates that would otherwise fail with ImagePullBackOff.
#   sh scripts/check-published-images.sh <manifests.yaml>
# Only images under /workflows/ are checked: the step images this repository publishes.
set -eu

manifests=$1
images=$(yq -N '.. | select(tag == "!!map" and has("image")) | .image' "$manifests" |
  grep '/workflows/' | sort -u)

missing=
for image in $images; do
  if output=$(docker buildx imagetools inspect "$image" 2>&1); then
    continue
  fi
  case "$output" in
    *': not found'*)
      missing="$missing
  $image" ;;
    *'401 Unauthorized'* | *'unauthorized'*)
      echo "Container registry sign-in required: run az acr login --name ${image%%.*}" >&2
      exit 1 ;;
    *)
      echo "Container registry lookup failed: $image" >&2
      exit 1 ;;
  esac
done

if [ -n "$missing" ]; then
  echo "Step images not published:$missing" >&2
  echo 'Publish them from this commit first: make publish-factory-images' >&2
  exit 1
fi
echo "Step images published: $(echo "$images" | wc -l | tr -d ' ')"
