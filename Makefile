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

# A preview uses exactly seven hex characters. Normalize the branch for Kubernetes labels.
export COMMIT := $(shell git rev-parse HEAD | cut -c1-7)
BRANCH_LABEL := $(shell git branch --show-current | LC_ALL=C sed 's/[^a-zA-Z0-9._-]/-/g' | cut -c1-63 | sed 's/^[^a-zA-Z0-9]*//;s/[^a-zA-Z0-9]*$$//')
export BRANCH := $(or $(BRANCH_LABEL),detached)
BUILD_DIR := builds/$(shell date -u +%Y%m%d-%H%M%S)-$(COMMIT)
PREVIEW_TEMPLATE := factory-v1-$(COMMIT)
PREVIEW_SELECTOR := flok-ai.com/status=preview,flok-ai.com/branch=$(BRANCH)

.PHONY: help build-factory-images build-local-reviewer publish-factory-images workflows-version \
  require-clean-checkout require-production-checkout require-preview-branch \
  build-factory-v1 build-factory-v1-preview render-poc render-agent-smoke-test render-workflows \
  deploy-factory-v1 preview-factory-v1 delete-factory-v1-preview deploy-poc deploy-agent-smoke-test \
  update-all-workflows submit-workflow submit-factory-v1-preview

help:
	@printf '%s\n' \
	  'make render-workflows                   Build and lint all four renders locally' \
	  'make build-factory-v1                   Build and lint factory-v1 with production names' \
	  'make build-factory-v1-preview           Build and lint factory-v1 with preview names' \
	  'make deploy-factory-v1                  Deploy production factory-v1 from clean origin/main' \
	  'make preview-factory-v1                 Replace this branch’s factory-v1 preview' \
	  'make delete-factory-v1-preview          Delete this branch’s factory-v1 preview' \
	  'make deploy-poc                         Deploy poc and its ConfigMaps' \
	  'make deploy-agent-smoke-test            Deploy agent-smoke-test' \
	  'make update-all-workflows               Deploy factory-v1, poc and agent-smoke-test from clean origin/main' \
	  'make build-factory-images [IMAGE_TAG=tag]  Build the six factory-v1 images locally' \
	  'make build-local-reviewer               Build the reviewer image for linux/arm64, tagged local' \
	  'make publish-factory-images             Build and push the six factory-v1 images to ACR' \
	  'make workflows-version                  Print the version stamped on runs (git describe)' \
	  'make submit-workflow REPOSITORY=owner/repo ISSUE=n [TEMPLATE=name]' \
	  'make submit-factory-v1-preview REPOSITORY=owner/repo ISSUE=n' \
	  'Overrides: PLANNER_MODEL, PLANNER_MAX_TURNS, CODER_MODEL, CODER_MAX_TURNS,' \
	  '           REVIEWER_MODEL, REVIEWER_MAX_TURNS, CODER_FIX_MODEL, CODER_FIX_MAX_TURNS'

# Builds the docker-bake.hcl default group: all six step images factory-v1 runs.
# --load keeps them in the local image store; nothing is pushed.
build-factory-images:
	@echo 'Building all factory-v1 step images, tagged $(IMAGE_TAG)'
	TAG=$(IMAGE_TAG) REVISION=$(WORKFLOWS_VERSION) \
	  docker buildx bake --load

# Builds only the reviewer image, for linux/arm64 (Apple silicon), tagged "local" for evals.
# --load keeps it in the local image store; nothing is pushed.
build-local-reviewer:
	@echo 'Building the reviewer image for linux/arm64, tagged local'
	TAG=local REVISION=$(WORKFLOWS_VERSION) PLATFORMS=linux/arm64 \
	  docker buildx bake reviewer --load

# Publishes the same images: builds and pushes them to ACR, tagged with the workflows version.
# Each tag holds linux/amd64 and linux/arm64, so the cluster and Apple silicon both run natively.
# ACR tags are immutable, so a dirty checkout is refused. Run az acr login first:
# without it the push fails. Building both platforms needs a docker-container Buildx builder
# and, for the other platform, QEMU.
PUBLISH_PLATFORMS ?= linux/amd64,linux/arm64

publish-factory-images: require-clean-checkout
	@echo 'Building and pushing all factory-v1 step images for $(PUBLISH_PLATFORMS), tagged $(WORKFLOWS_VERSION)'
	TAG=$(WORKFLOWS_VERSION) REVISION=$(WORKFLOWS_VERSION) PLATFORMS=$(PUBLISH_PLATFORMS) \
	  docker buildx bake --push

require-clean-checkout:
	@changes=$$(git status --porcelain --untracked-files=all) || exit $$?; \
	  if [ -n "$$changes" ]; then \
	    echo 'Uncommitted changes: commit or stash them (including untracked files) before pushing images or applying workflows.' >&2; \
	    exit 1; \
	  fi

workflows-version:
	@echo $(WORKFLOWS_VERSION)

# Resolve the remote tip at deploy time so a stale origin/main cannot pass.
require-production-checkout: require-clean-checkout
	@echo 'Checking production checkout'
	@test "$$(git branch --show-current)" = main || { echo 'Production deploys require the main branch.' >&2; exit 1; }
	@remote_main=$$(git ls-remote --exit-code origin refs/heads/main) || exit $$?; \
	  head=$$(git rev-parse HEAD) || exit $$?; \
	  test "$$head" = "$$(echo "$$remote_main" | cut -f1)" || \
	    { echo 'Production deploys require main to match origin/main.' >&2; exit 1; }

# Local renders also work in detached checkouts, such as CI.
require-preview-branch:
	@echo 'Checking preview branch'
	@test -n "$(BRANCH_LABEL)" || { echo 'Preview management requires a branch with a valid label.' >&2; exit 1; }

# Build the factory-v1 overlay with the production resource names.
build-factory-v1:
	@echo 'Building factory-v1 in $(BUILD_DIR)/factory-v1'
	SUFFIX= STATUS=active sh scripts/render-factory-v1.sh $(BUILD_DIR)/factory-v1

# Build the factory-v1 overlay with the current commit suffix.
build-factory-v1-preview:
	@echo 'Building $(PREVIEW_TEMPLATE) in $(BUILD_DIR)/factory-v1-preview'
	SUFFIX=-$(COMMIT) STATUS=preview sh scripts/render-factory-v1.sh $(BUILD_DIR)/factory-v1-preview

# poc keeps its own manifests. Its foreman still reports the checkout version.
render-poc:
	@echo 'Rendering poc in $(BUILD_DIR)/poc'
	mkdir -p $(BUILD_DIR)/poc
	kubectl kustomize workflows/poc > $(BUILD_DIR)/poc/unstamped.yaml
	yq --from-file workflows/poc/stamp-version.yq \
	  $(BUILD_DIR)/poc/unstamped.yaml > $(BUILD_DIR)/poc/manifests.yaml
	yq eval-all --from-file scripts/check-template-stamps.yq $(BUILD_DIR)/poc/manifests.yaml > /dev/null
	argo lint --offline $(BUILD_DIR)/poc/manifests.yaml

# The smoke workflow runs its pinned agent-base image directly.
render-agent-smoke-test:
	@echo 'Rendering agent-smoke-test in $(BUILD_DIR)/agent-smoke-test'
	mkdir -p $(BUILD_DIR)/agent-smoke-test
	kubectl kustomize workflows/agent-smoke-test > $(BUILD_DIR)/agent-smoke-test/manifests.yaml
	argo lint --offline $(BUILD_DIR)/agent-smoke-test/manifests.yaml

# CI and local checks lint each rendered workflow, including the preview.
render-workflows: build-factory-v1 build-factory-v1-preview render-poc render-agent-smoke-test

# Deploy only production factory-v1 and its dependencies.
deploy-factory-v1: require-production-checkout build-factory-v1
	sh scripts/check-published-images.sh $(BUILD_DIR)/factory-v1/manifests.yaml
	@echo 'Deploying production factory-v1'
	kubectl apply -f $(BUILD_DIR)/factory-v1/manifests.yaml

# Build and lint before replacing a preview. Both labels keep the deletion scoped.
# CI publishes images only for main and tags: publish a branch's images first.
preview-factory-v1: require-clean-checkout require-preview-branch build-factory-v1-preview
	sh scripts/check-published-images.sh $(BUILD_DIR)/factory-v1-preview/manifests.yaml
	@echo 'Deploying $(PREVIEW_TEMPLATE) for $(BRANCH)'
	@owner=$$(kubectl get workflowtemplate $(PREVIEW_TEMPLATE) -n agents --ignore-not-found \
	  -o 'jsonpath={.metadata.labels.flok-ai\.com/branch}') || exit $$?; \
	  if [ -n "$$owner" ] && [ "$$owner" != "$(BRANCH)" ]; then \
	    echo 'This commit already has a preview on branch '"$$owner" >&2; \
	    exit 1; \
	  fi
	kubectl delete workflowtemplates,configmaps -n agents -l '$(PREVIEW_SELECTOR)' --ignore-not-found
	kubectl apply -f $(BUILD_DIR)/factory-v1-preview/manifests.yaml

# Delete only the preview resources for the current branch.
delete-factory-v1-preview: require-preview-branch
	@echo 'Deleting the factory-v1 preview for $(BRANCH)'
	kubectl delete workflowtemplates,configmaps -n agents -l '$(PREVIEW_SELECTOR)' --ignore-not-found

# Deploy poc's standalone render.
deploy-poc: require-clean-checkout render-poc
	@echo 'Deploying poc'
	kubectl apply -f $(BUILD_DIR)/poc/manifests.yaml

# Deploy the standalone agent-smoke-test.
deploy-agent-smoke-test: require-clean-checkout render-agent-smoke-test
	@echo 'Deploying agent-smoke-test'
	kubectl apply -f $(BUILD_DIR)/agent-smoke-test/manifests.yaml

# Render and lint all production workflows before applying any of them.
update-all-workflows: require-production-checkout build-factory-v1 render-poc render-agent-smoke-test
	sh scripts/check-published-images.sh $(BUILD_DIR)/factory-v1/manifests.yaml
	@echo 'Deploying all production workflows'
	kubectl apply -f $(BUILD_DIR)/poc/manifests.yaml
	kubectl apply -f $(BUILD_DIR)/agent-smoke-test/manifests.yaml
	kubectl apply -f $(BUILD_DIR)/factory-v1/manifests.yaml

# Submit the preview for this commit with the same overrides as submit-workflow.
submit-factory-v1-preview: override TEMPLATE = $(PREVIEW_TEMPLATE)
submit-factory-v1-preview: require-clean-checkout submit-workflow

# Submit and watch the selected WorkflowTemplate.
submit-workflow:
	$(if $(strip $(REPOSITORY)),,$(error REPOSITORY is required))
	$(if $(strip $(ISSUE)),,$(error ISSUE is required))
	argo submit --from 'workflowtemplate/$(TEMPLATE)' -n agents \
	  -p repository='$(REPOSITORY)' \
	  -p issue='$(ISSUE)' \
	  $(override_args) \
	  --watch \
	  --log
