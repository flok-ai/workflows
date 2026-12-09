PLANNER_MODEL ?= openai/gpt-5.2-codex
CODER_MODEL ?= openai/gpt-5.2-codex
REVIEWER_MODEL ?= openai/gpt-5.2-codex
CODER_FIX_MODEL ?= openai/gpt-5.2-codex
PLANNER_MAX_TURNS ?= 60
CODER_MAX_TURNS ?= 150
REVIEWER_MAX_TURNS ?= 50
CODER_FIX_MAX_TURNS ?= 100
template ?= initial-release

bundle_initial-release := .

export ACR

.PHONY: help resolve-versions update-workflow submit-workflow

help:
	@printf '%s\n' \
	  'make resolve-versions                  Print the workflows version and each agent step image, tag, and digest' \
	  'make update-workflow [template=name]    Resolve versions, render, lint, and apply the template bundle' \
	  'make submit-workflow REPOSITORY=owner/repo ISSUE=n [PLANNER_MODEL=model] [CODER_MODEL=model] [REVIEWER_MODEL=model] [CODER_FIX_MODEL=model] [template=name]' \
	  '                                      Submit and watch a workflow run' \
	  'Turn limit overrides: PLANNER_MAX_TURNS, CODER_MAX_TURNS, REVIEWER_MAX_TURNS, CODER_FIX_MAX_TURNS' \
	  'template defaults to initial-release. Updates support the initial-release bundle.' \
	  'Set ACR to your registry host ending in .azurecr.io for resolve-versions and update-workflow.' \
	  'Each model defaults to openai/gpt-5.2-codex.'

resolve-versions:
	$(if $(bundle_$(template)),,$(error No Kustomize bundle configured for template '$(template)'))
	@work=$$(mktemp -d) && \
	  trap 'rm -rf "$$work"' EXIT && \
	  kubectl kustomize '$(bundle_$(template))' > "$$work/raw.yaml" && \
	  sh scripts/resolve-versions.sh "$$ACR" "$$work/raw.yaml" > "$$work/versions.yaml" && \
	  cat "$$work/versions.yaml"

update-workflow:
	$(if $(bundle_$(template)),,$(error No Kustomize bundle configured for template '$(template)'))
	@mkdir -p tmp-manifests && \
	  work=$$(mktemp -d) && \
	  trap 'rm -rf "$$work"' EXIT && \
	  export RESOLVED_VERSIONS="$$work/versions.yaml" && \
	  kubectl kustomize '$(bundle_$(template))' > "$$work/raw.yaml" && \
	  sh scripts/resolve-versions.sh "$$ACR" "$$work/raw.yaml" > "$$RESOLVED_VERSIONS" && \
	  yq --from-file scripts/stamp-workflows.yq "$$work/raw.yaml" > tmp-manifests/$(template)-manifests.yaml && \
	  unstamped=$$(yq --from-file scripts/check-template-stamps.yq tmp-manifests/$(template)-manifests.yaml) && \
	  { [ -z "$$unstamped" ] || { printf '%s\n' "$$unstamped" >&2; exit 1; }; }
	argo lint --offline tmp-manifests/$(template)-manifests.yaml
	kubectl apply -f tmp-manifests/$(template)-manifests.yaml

submit-workflow:
	$(if $(strip $(REPOSITORY)),,$(error REPOSITORY is required))
	$(if $(strip $(ISSUE)),,$(error ISSUE is required))
	argo submit --from 'workflowtemplate/$(template)' -n agents \
	  -p repository='$(REPOSITORY)' \
	  -p issue='$(ISSUE)' \
	  -p planner_model='$(PLANNER_MODEL)' \
	  -p coder_model='$(CODER_MODEL)' \
	  -p reviewer_model='$(REVIEWER_MODEL)' \
	  -p coder_fix_model='$(CODER_FIX_MODEL)' \
	  -p planner_max_turns='$(PLANNER_MAX_TURNS)' \
	  -p coder_max_turns='$(CODER_MAX_TURNS)' \
	  -p reviewer_max_turns='$(REVIEWER_MAX_TURNS)' \
	  -p coder_fix_max_turns='$(CODER_FIX_MAX_TURNS)' \
	  --watch --log
