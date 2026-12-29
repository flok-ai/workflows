template ?= factory-v1

# Per-run overrides. Only the ones you set are passed to argo submit; every other
# parameter keeps its default from defaults.env and workflows/<template>/values.env.
override_params = \
  PLANNER_MODEL \
  PLANNER_MAX_TURNS \
  CODER_MODEL \
  CODER_MAX_TURNS \
  REVIEWER_MODEL \
  REVIEWER_MAX_TURNS \
  CODER_FIX_MODEL \
  CODER_FIX_MAX_TURNS
# PLANNER_MAX_TURNS=80 becomes -p planner_max_turns='80'.
override_args = $(strip $(foreach v,$(override_params),$(if $(strip $($(v))),-p $(shell echo $(v) | tr A-Z a-z)='$($(v))')))

# Stamped on every run's foreman call. Print it with: make workflows-version
export WORKFLOWS_VERSION := $(shell git describe --tags --always --dirty)

.PHONY: help workflows-version render-workflows update-workflow update-all-workflows submit-workflow

help:
	@printf '%s\n' \
	  'make update-workflow [template=name]    Render, stamp and lint the bundle, then apply only that workflow' \
	  'make update-all-workflows               Render, stamp and lint the bundle, then apply every workflow, shared step and ConfigMap' \
	  'make workflows-version                  Print the version stamped on runs (git describe)' \
	  'make submit-workflow REPOSITORY=owner/repo ISSUE=n [PLANNER_MODEL=model] [CODER_MODEL=model] [REVIEWER_MODEL=model] [CODER_FIX_MODEL=model] [template=name]' \
	  '                                      Submit and watch a workflow run' \
	  'Turn limit overrides: PLANNER_MAX_TURNS, CODER_MAX_TURNS, REVIEWER_MAX_TURNS, CODER_FIX_MAX_TURNS' \
	  'template defaults to factory-v1. Unset overrides keep the defaults from defaults.env and values.env.'

workflows-version:
	@echo $(WORKFLOWS_VERSION)

# Renders, stamps, checks and lints the whole root bundle into tmp-manifests/manifests.yaml.
# Each line runs in its own shell and make stops at the first failure.
render-workflows:
	$(if $(strip $(WORKFLOWS_VERSION)),,$(error WORKFLOWS_VERSION is empty; is git describe working?))
	mkdir -p tmp-manifests

	kubectl kustomize . > tmp-manifests/unstamped.yaml

	yq \
	  --from-file scripts/stamp-workflows.yq \
	  tmp-manifests/unstamped.yaml > tmp-manifests/manifests.yaml

	yq eval-all \
	  --from-file scripts/check-template-stamps.yq \
	  tmp-manifests/manifests.yaml > /dev/null

	argo lint \
	  --offline \
	  tmp-manifests/manifests.yaml

# Applies only the $(template) WorkflowTemplate. Shared steps and ConfigMaps
# are left as they are; use update-all-workflows to change those.
update-workflow: render-workflows
	$(if $(wildcard workflows/$(template)/workflow.yaml),,$(error No workflow named '$(template)' in workflows/))

	yq -e \
	  'select(.kind == "WorkflowTemplate" and .metadata.name == "$(template)")' \
	  tmp-manifests/manifests.yaml > tmp-manifests/$(template).yaml

	kubectl apply \
	  -f tmp-manifests/$(template).yaml

# Applies every workflow, the shared steps and the shared ConfigMaps.
update-all-workflows: render-workflows
	kubectl apply \
	  -f tmp-manifests/manifests.yaml

submit-workflow:
	$(if $(strip $(REPOSITORY)),,$(error REPOSITORY is required))
	$(if $(strip $(ISSUE)),,$(error ISSUE is required))
	argo submit --from 'workflowtemplate/$(template)' -n agents \
	  -p repository='$(REPOSITORY)' \
	  -p issue='$(ISSUE)' \
	  $(override_args) \
	  --watch \
	  --log
