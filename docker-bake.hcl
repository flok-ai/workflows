# SKETCH: not wired up. Builds one image per step.
#   docker buildx bake reviewer --load      one step, native architecture, tag "dev"
#   docker buildx bake                      every step in the default group

# Base toolchain for every agent step. Change it here only.
# ACR tags are immutable. Agent-images release v0.6.0 is tagged agent-base:0.6.0 (no "v").
variable "AGENT_BASE_IMAGE" {
  default = "aisdlctb1fcr.azurecr.io/agent-base:0.6.0"
}

# make sets it from git describe; CI sets the full SHA.
variable "REVISION" {
  default = ""
}

# Local builds use any tag; the render uses the commit.
variable "TAG" {
  default = "dev"
}

group "default" {
  targets = ["planner", "coder", "reviewer", "coder-fix"]
}

# Shared by every agent step image. Targets starting with _ are only inherited.
target "_agent-step" {
  args = {
    AGENT_BASE_IMAGE = AGENT_BASE_IMAGE
  }
  # Each image sees its own folder plus steps/shared, read through COPY --from=shared.
  contexts = {
    shared = "steps/shared"
  }
  labels = {
    "org.opencontainers.image.source"    = "https://github.com/flok-ai/workflows"
    "org.opencontainers.image.revision"  = REVISION
    "org.opencontainers.image.base.name" = AGENT_BASE_IMAGE
  }
}

target "planner" {
  inherits = ["_agent-step"]
  context  = "steps/planner"
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/planner:${TAG}"]
}

target "coder" {
  inherits = ["_agent-step"]
  context  = "steps/coder"
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/coder:${TAG}"]
}

target "reviewer" {
  inherits = ["_agent-step"]
  context  = "steps/reviewer"
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/reviewer:${TAG}"]
}

target "coder-fix" {
  inherits = ["_agent-step"]
  context  = "steps/coder-fix"
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/coder-fix:${TAG}"]
}

# Only on divergence: the copy lives in workflows/<name>/<step>/.
# target "reviewer-factory-v1" {
#   inherits = ["_agent-step"]
#   context  = "workflows/factory-v1/reviewer"
#   tags     = ["aisdlctb1fcr.azurecr.io/workflows/reviewer-factory-v1:${TAG}"]
# }
