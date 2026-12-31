# check=skip=InvalidDefaultArgInFrom
# Only the coder-fix's files: no other step's recipe or scripts.
# No default on purpose: docker-bake.hcl sets AGENT_BASE_IMAGE, the only place it is defined.
ARG AGENT_BASE_IMAGE
FROM ${AGENT_BASE_IMAGE}

# shared is a Bake named context (docker-bake.hcl), not a FROM stage, which hadolint can't see.
# hadolint ignore=DL3022
COPY --from=shared report-step.ts /opt/flok/report-step.ts
# hadolint ignore=DL3022
COPY --from=shared --chmod=0555 entrypoint.sh /usr/local/bin/coder-fix-entrypoint
# hadolint ignore=DL3022
COPY --from=shared download-plan.sh /opt/flok/download-plan.sh
# hadolint ignore=DL3022
COPY --from=shared github-retry.sh /opt/flok/github-retry.sh
COPY recipe.yaml contract.yaml /opt/flok/
COPY scripts/ /opt/flok/scripts/
