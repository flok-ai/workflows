# check=skip=InvalidDefaultArgInFrom
# Only the coder-fix's files: no other step's recipe or scripts.
# No defaults on purpose: docker-bake.hcl sets both images, the only place they are defined.
ARG AGENT_BASE_IMAGE
ARG NODE_IMAGE

# The setup and handoff scripts' npm dependencies, from the root lockfile.
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /opt/flok
# root and shared are Bake named contexts (docker-bake.hcl), not FROM stages, which hadolint can't see.
# hadolint ignore=DL3022
COPY --from=root package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM ${AGENT_BASE_IMAGE}

COPY --from=dependencies /opt/flok/ /opt/flok/

# hadolint ignore=DL3022
COPY --from=shared *.ts /opt/flok/shared/
# hadolint ignore=DL3022
COPY --from=shared --chmod=0555 entrypoint.sh /usr/local/bin/coder-fix-entrypoint
# hadolint ignore=DL3022
COPY --from=shared github-retry.sh /opt/flok/github-retry.sh
COPY recipe.yaml contract.yaml /opt/flok/
# Same layout as the repository, so a script's relative imports work in both.
COPY scripts/ /opt/flok/step/scripts/
