# SKETCH. Only the coder-fix's files: no other step's recipe or scripts.
ARG AGENT_BASE_IMAGE
FROM ${AGENT_BASE_IMAGE}

COPY --from=shared report-step.ts /opt/flok/report-step.ts
COPY --from=shared --chmod=0555 entrypoint.sh /usr/local/bin/coder-fix-entrypoint
COPY recipe.yaml contract.yaml /opt/flok/
COPY scripts/ /opt/flok/scripts/
