#!/bin/sh
set -eu

build_dir=$1
overlay=workflows/factory-v1/overlay
: "${WORKFLOWS_VERSION:?Missing workflows version}" "${COMMIT:?Missing commit}"
: "${BRANCH:?Missing branch label}" "${STATUS:?Missing workflow status}"

mkdir -p "$(dirname "$build_dir")"
mkdir "$build_dir"
cp "$overlay/name-references.yaml" "$overlay/replacements.yaml" "$build_dir/"
# The variable names are passed literally for envsubst to expand.
# shellcheck disable=SC2016
envsubst '${SUFFIX} ${STATUS} ${BRANCH} ${COMMIT} ${WORKFLOWS_VERSION}' \
  < "$overlay/kustomization.yaml.in" > "$build_dir/kustomization.yaml"
kubectl kustomize "$build_dir" > "$build_dir/manifests.yaml"

# Keep the stamped Argo parameter visibly quoted, including commit-only versions.
yq -i '(select(.kind == "WorkflowTemplate") | .spec.templates[] | select(has("steps")) |
  .steps[][] | select(.templateRef.name | test("^foreman(-|$)")) |
  .arguments.parameters[] | select(.name == "workflows-version") | .value) style="double"' \
  "$build_dir/manifests.yaml"

yq eval-all --from-file scripts/check-template-stamps.yq "$build_dir/manifests.yaml" > /dev/null
argo lint --offline "$build_dir/manifests.yaml"
