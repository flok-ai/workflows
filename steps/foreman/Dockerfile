# check=skip=InvalidDefaultArgInFrom
# Foreman: registers the run with platform-services. Node only, no agent.
# No default on purpose: docker-bake.hcl sets NODE_IMAGE, the only place it is defined.
ARG NODE_IMAGE
FROM ${NODE_IMAGE}

# scripts is a Bake named context (docker-bake.hcl), not a FROM stage, which hadolint can't see.
# hadolint ignore=DL3022
COPY --from=scripts foreman.ts foreman-config.ts foreman-issue-context.ts github-context.ts tldr.ts platform-request-error.ts /opt/flok/
# Numeric, like runAsUser and runAsGroup in workflow-template.yaml: the image's node user.
USER 1000:1000
