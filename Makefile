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

.PHONY: help update-workflow submit-workflow

help:
	@printf '%s\n' \
	  'make update-workflow [template=name]    Render, lint, and apply the template bundle' \
	  'make submit-workflow REPOSITORY=owner/repo ISSUE=n [PLANNER_MODEL=model] [CODER_MODEL=model] [REVIEWER_MODEL=model] [CODER_FIX_MODEL=model] [template=name]' \
	  '                                      Submit and watch a workflow run' \
	  'Turn limit overrides: PLANNER_MAX_TURNS, CODER_MAX_TURNS, REVIEWER_MAX_TURNS, CODER_FIX_MAX_TURNS' \
	  'template defaults to initial-release. Updates support the initial-release bundle.' \
	  'Set ACR to your registry host ending in .azurecr.io. Each model defaults to openai/gpt-5.2-codex.'

update-workflow:
	$(if $(bundle_$(template)),,$(error No Kustomize bundle configured for template '$(template)'))
	mkdir -p tmp-manifests && kubectl kustomize '$(bundle_$(template))' > tmp-manifests/$(template)-manifests.yaml
	argo lint --offline tmp-manifests/$(template)-manifests.yaml
	kubectl apply -f tmp-manifests/$(template)-manifests.yaml

submit-workflow:
	$(if $(strip $(REPOSITORY)),,$(error REPOSITORY is required))
	$(if $(strip $(ISSUE)),,$(error ISSUE is required))
	$(if $(strip $(ACR)),,$(error ACR is required))
	$(if $(filter-out .azurecr.io,$(filter %.azurecr.io,$(ACR))),,$(error ACR must be a registry host ending in .azurecr.io))
	argo submit --from 'workflowtemplate/$(template)' -n agents \
	  -p acr='$(ACR)' \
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
