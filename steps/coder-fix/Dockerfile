# check=skip=InvalidDefaultArgInFrom
# Only the coder-fix's files: no other step's recipe or scripts.
# No default on purpose: docker-bake.hcl sets AGENT_BASE_IMAGE, the only place it is defined.
ARG AGENT_BASE_IMAGE
FROM ${AGENT_BASE_IMAGE}

# shared is a Bake named context (docker-bake.hcl), which hadolint cannot see.
# Keep the source layout for relative imports between phases and shared files.
# hadolint ignore=DL3022
COPY --from=shared report-step.ts platform-services.ts github-retry.sh index.ts plans.ts run-phase.ts download-plan.ts /opt/flok/steps/shared/
# hadolint ignore=DL3022
COPY --from=shared --chmod=0555 entrypoint.sh /usr/local/bin/coder-fix-entrypoint
COPY recipe.yaml contract.yaml /opt/flok/
COPY scripts/ /opt/flok/steps/coder-fix/scripts/
