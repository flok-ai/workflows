# SKETCH: not wired up. Builds one image per step, for linux/amd64.
#   docker buildx bake reviewer --load      one step, tag "local"
#   docker buildx bake --load               every step in the default group

# Base toolchain for every agent step. Change it here only.
# ACR tags are immutable. Agent-images release v0.6.0 is tagged agent-base:0.6.0 (no "v").
variable "AGENT_BASE_IMAGE" {
  default = "aisdlctb1fcr.azurecr.io/agent-base:0.6.0"
}

# make sets it from git describe; CI sets the full SHA.
variable "REVISION" {
  default = ""
}

# agent-base is published for linux/amd64 only, so a native build on Apple silicon finds
# no base image. Builds there run under emulation.
variable "PLATFORM" {
  default = "linux/amd64"
}

# "local" marks an image built on a laptop or in the dev container. CI and published
# images use other tags; the render uses the commit.
variable "TAG" {
  default = "local"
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
  platforms = [PLATFORM]
  # The base image carries Goose's own labels (title, version, created, …).
  # Each is overwritten here so a step image doesn't claim to be Goose.
  labels = {
    "org.opencontainers.image.created"     = timestamp()
    "org.opencontainers.image.description" = "Flok workflows agent step, built FROM agent-base"
    "org.opencontainers.image.licenses"    = "AGPL-3.0-only"
    "org.opencontainers.image.source"      = "https://github.com/flok-ai/workflows"
    "org.opencontainers.image.url"         = "https://github.com/flok-ai/workflows"
    "org.opencontainers.image.vendor"      = ""
    "org.opencontainers.image.version"     = REVISION
    "org.opencontainers.image.revision"    = REVISION
    "org.opencontainers.image.base.name"   = AGENT_BASE_IMAGE
  }
}

target "planner" {
  inherits = ["_agent-step"]
  context  = "steps/planner"
  labels = {
    "org.opencontainers.image.title" = "flok/planner"
  }
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/planner:${TAG}"]
}

target "coder" {
  inherits = ["_agent-step"]
  context  = "steps/coder"
  labels = {
    "org.opencontainers.image.title" = "flok/coder"
  }
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/coder:${TAG}"]
}

target "reviewer" {
  inherits = ["_agent-step"]
  context  = "steps/reviewer"
  labels = {
    "org.opencontainers.image.title" = "flok/reviewer"
  }
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/reviewer:${TAG}"]
}

target "coder-fix" {
  inherits = ["_agent-step"]
  context  = "steps/coder-fix"
  labels = {
    "org.opencontainers.image.title" = "flok/coder-fix"
  }
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/coder-fix:${TAG}"]
}

# Only on divergence: the copy lives in workflows/<name>/<step>/.
# target "reviewer-factory-v1" {
#   inherits = ["_agent-step"]
#   context  = "workflows/factory-v1/reviewer"
#   labels = {
#     "org.opencontainers.image.title" = "flok/reviewer-factory-v1"
#   }
#   tags     = ["aisdlctb1fcr.azurecr.io/workflows/reviewer-factory-v1:${TAG}"]
# }
