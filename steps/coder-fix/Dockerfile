# check=skip=InvalidDefaultArgInFrom
# SKETCH. Only the coder-fix's files: no other step's recipe or scripts.
# No default on purpose: docker-bake.hcl sets AGENT_BASE_IMAGE, the only place it is defined.
ARG AGENT_BASE_IMAGE
FROM ${AGENT_BASE_IMAGE}

COPY --from=shared report-step.ts /opt/flok/report-step.ts
COPY --from=shared --chmod=0555 entrypoint.sh /usr/local/bin/coder-fix-entrypoint
COPY recipe.yaml contract.yaml /opt/flok/
COPY scripts/ /opt/flok/scripts/
