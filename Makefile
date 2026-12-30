TEMPLATE ?= factory-v1

# Per-run overrides. Only the ones you set are passed to argo submit; every other
# parameter keeps its default from defaults.env and workflows/<name>/values.env.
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

# Stamped on every run's foreman call and step image. Print it with: make workflows-version
export WORKFLOWS_VERSION := $(shell git describe --tags --always --dirty)

# Tag for step images built here. Defaults to the workflows version; IMAGE_TAG=local for a scratch build.
IMAGE_TAG ?= $(WORKFLOWS_VERSION)

.PHONY: help build-factory-images push-factory-images require-clean-checkout workflows-version render-workflows update-workflow update-all-workflows submit-workflow

help:
	@printf '%s\n' \
	  'make update-workflow [TEMPLATE=name]    Render, stamp and lint the bundle, then apply only that workflow' \
	  'make update-all-workflows               Render, stamp and lint the bundle, then apply every workflow, shared step and ConfigMap' \
	  'make build-factory-images [IMAGE_TAG=tag]  Build every factory-v1 step image locally; the tag defaults to the workflows version' \
	  'make push-factory-images                Build every factory-v1 step image and push it to ACR, tagged with the workflows version' \
	  'make workflows-version                  Print the version stamped on runs (git describe)' \
	  'make submit-workflow REPOSITORY=owner/repo ISSUE=n [PLANNER_MODEL=model] [CODER_MODEL=model] [REVIEWER_MODEL=model] [CODER_FIX_MODEL=model] [TEMPLATE=name]' \
	  '                                      Submit and watch a workflow run' \
	  'Turn limit overrides: PLANNER_MAX_TURNS, CODER_MAX_TURNS, REVIEWER_MAX_TURNS, CODER_FIX_MAX_TURNS' \
	  'TEMPLATE defaults to factory-v1. Unset overrides keep the defaults from defaults.env and values.env.'

# Builds the docker-bake.hcl default group: all six step images factory-v1 runs.
# --load keeps them in the local image store; nothing is pushed.
build-factory-images:
	@echo 'Building all factory-v1 step images, tagged $(IMAGE_TAG)'
	TAG=$(IMAGE_TAG) REVISION=$(WORKFLOWS_VERSION) \
	  docker buildx bake --load

# Builds and pushes the same images to ACR, tagged with the workflows version.
# ACR tags are immutable, so a dirty checkout is refused. Run az acr login first:
# without it the push fails.
push-factory-images: require-clean-checkout
	@echo 'Building and pushing all factory-v1 step images, tagged $(WORKFLOWS_VERSION)'
	TAG=$(WORKFLOWS_VERSION) REVISION=$(WORKFLOWS_VERSION) \
	  docker buildx bake --push

require-clean-checkout:
	@changes=$$(git status --porcelain --untracked-files=all) || exit $$?; \
	  if [ -n "$$changes" ]; then \
	    echo 'Uncommitted changes: commit or stash them (including untracked files) before pushing images or applying workflows.' >&2; \
	    exit 1; \
	  fi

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

# Applies only the $(TEMPLATE) WorkflowTemplate. Shared steps and ConfigMaps
# are left as they are; use update-all-workflows to change those.
update-workflow: require-clean-checkout render-workflows
	$(if $(wildcard workflows/$(TEMPLATE)/workflow.yaml),,$(error No workflow named '$(TEMPLATE)' in workflows/))

	yq -e \
	  'select(.kind == "WorkflowTemplate" and .metadata.name == "$(TEMPLATE)")' \
	  tmp-manifests/manifests.yaml > tmp-manifests/$(TEMPLATE).yaml

	kubectl apply \
	  -f tmp-manifests/$(TEMPLATE).yaml

# Applies every workflow, the shared steps and the shared ConfigMaps.
update-all-workflows: require-clean-checkout render-workflows
	kubectl apply \
	  -f tmp-manifests/manifests.yaml

submit-workflow:
	$(if $(strip $(REPOSITORY)),,$(error REPOSITORY is required))
	$(if $(strip $(ISSUE)),,$(error ISSUE is required))
	argo submit --from 'workflowtemplate/$(TEMPLATE)' -n agents \
	  -p repository='$(REPOSITORY)' \
	  -p issue='$(ISSUE)' \
	  $(override_args) \
	  --watch \
	  --log
