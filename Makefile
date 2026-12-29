PLANNER_MODEL ?= openai/gpt-5.2-codex
CODER_MODEL ?= openai/gpt-5.2-codex
REVIEWER_MODEL ?= openai/gpt-5.2-codex
CODER_FIX_MODEL ?= openai/gpt-5.2-codex
PLANNER_MAX_TURNS ?= 60
CODER_MAX_TURNS ?= 150
REVIEWER_MAX_TURNS ?= 50
CODER_FIX_MAX_TURNS ?= 100
template ?= factory-v1

.PHONY: help update-workflow submit-workflow

help:
	@printf '%s\n' \
	  'make update-workflow                    Render, stamp, lint, and apply every workflow and shared step' \
	  'make submit-workflow REPOSITORY=owner/repo ISSUE=n [PLANNER_MODEL=model] [CODER_MODEL=model] [REVIEWER_MODEL=model] [CODER_FIX_MODEL=model] [template=name]' \
	  '                                      Submit and watch a workflow run' \
	  'Turn limit overrides: PLANNER_MAX_TURNS, CODER_MAX_TURNS, REVIEWER_MAX_TURNS, CODER_FIX_MAX_TURNS' \
	  'template defaults to factory-v1.' \
	  'Each model defaults to openai/gpt-5.2-codex.'

# Renders the root bundle, then sets each foreman call's workflows-version from git describe.
update-workflow:
	@mkdir -p tmp-manifests && \
	  work=$$(mktemp -d) && \
	  trap 'rm -rf "$$work"' EXIT && \
	  export WORKFLOWS_VERSION=$$(git describe --tags --always --dirty) && \
	  kubectl kustomize . > "$$work/raw.yaml" && \
	  yq --from-file scripts/stamp-workflows.yq "$$work/raw.yaml" > tmp-manifests/manifests.yaml && \
	  unstamped=$$(yq --from-file scripts/check-template-stamps.yq tmp-manifests/manifests.yaml) && \
	  { [ -z "$$unstamped" ] || { printf '%s\n' "$$unstamped" >&2; exit 1; }; }
	argo lint --offline tmp-manifests/manifests.yaml
	kubectl apply -f tmp-manifests/manifests.yaml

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
