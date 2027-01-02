# Builds one image per step.
#   docker buildx bake reviewer --load      one step for this machine's platform, tag "local"
#   docker buildx bake --load               every step in the default group
#   make publish-factory-images             linux/amd64 and linux/arm64 under one tag, pushed

# Base toolchain for every agent step. Change it here only.
# ACR tags are immutable. Agent-images release v0.8.0 is tagged agent-base:0.8.0 (no "v").
# 0.8.0 is the first agent-base published for linux/amd64 and linux/arm64.
variable "AGENT_BASE_IMAGE" {
  default = "aisdlctb1fcr.azurecr.io/agent-base:0.8.0"
}

# Base for foreman and run-reporter, which run TypeScript and no agent. Change it here only.
# Pinned by digest, as the templates pinned it before these steps had images.
variable "NODE_IMAGE" {
  default = "node:24.22.1-bookworm-slim@sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205"
}

# make sets it from git describe; CI sets the full SHA.
variable "REVISION" {
  default = ""
}

# Comma-separated platforms, for example "linux/amd64,linux/arm64". Empty builds for this
# machine's platform: linux/arm64 on Apple silicon, linux/amd64 on the cluster's nodes.
# --load takes one platform only, so local builds keep the default. Publishing sets both.
variable "PLATFORMS" {
  default = ""
}

# "local" marks an image built on a laptop or in the dev container. CI and published
# images use other tags; the render uses the commit.
variable "TAG" {
  default = "local"
}

group "default" {
  targets = ["foreman", "planner", "coder", "reviewer", "coder-fix", "run-reporter"]
}

# Shared by every agent step image. Targets starting with _ are only inherited.
target "_agent-step" {
  args = {
    AGENT_BASE_IMAGE = AGENT_BASE_IMAGE
  }
  # Each image reads shared scripts and the locked npm manifests through named contexts.
  contexts = {
    shared  = "steps/shared"
    project = "."
  }
  platforms = PLATFORMS == "" ? [] : split(",", PLATFORMS)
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

# Shared by foreman and run-reporter: TypeScript from scripts/ on the pinned Node image.
target "_node-step" {
  args = {
    NODE_IMAGE = NODE_IMAGE
  }
  # Each image copies only its own files from scripts/, read through COPY --from=scripts.
  contexts = {
    scripts = "scripts"
  }
  platforms = PLATFORMS == "" ? [] : split(",", PLATFORMS)
  labels = {
    "org.opencontainers.image.created"     = timestamp()
    "org.opencontainers.image.description" = "Flok workflows step, built FROM the pinned Node image"
    "org.opencontainers.image.licenses"    = "AGPL-3.0-only"
    "org.opencontainers.image.source"      = "https://github.com/flok-ai/workflows"
    "org.opencontainers.image.url"         = "https://github.com/flok-ai/workflows"
    "org.opencontainers.image.vendor"      = ""
    "org.opencontainers.image.version"     = REVISION
    "org.opencontainers.image.revision"    = REVISION
    "org.opencontainers.image.base.name"   = NODE_IMAGE
  }
}

target "foreman" {
  inherits = ["_node-step"]
  context  = "steps/foreman"
  labels = {
    "org.opencontainers.image.title" = "flok/foreman"
  }
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/foreman:${TAG}"]
}

target "run-reporter" {
  inherits = ["_node-step"]
  context  = "steps/run-reporter"
  labels = {
    "org.opencontainers.image.title" = "flok/run-reporter"
  }
  tags     = ["aisdlctb1fcr.azurecr.io/workflows/run-reporter:${TAG}"]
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
