# check=skip=InvalidDefaultArgInFrom
# Only the reviewer's files: no other step's recipe or scripts.
# No default on purpose: docker-bake.hcl sets AGENT_BASE_IMAGE, the only place it is defined.
ARG AGENT_BASE_IMAGE
FROM ${AGENT_BASE_IMAGE}

# Install the locked runtime client in the image. Bake provides the root manifests.
USER 0:0
# hadolint ignore=DL3022
COPY --from=project package.json package-lock.json /opt/flok/
# Root runs the install with HOME=/home/goose from agent-base. A throwaway cache keeps
# root-owned files out of /home/goose/.npm, which the agent's npm uses as uid 1000.
RUN npm ci --omit=dev --ignore-scripts --no-audit --prefix /opt/flok --cache /tmp/npm-cache \
 && rm -rf /tmp/npm-cache
USER 1000:1000

# shared is a Bake named context (docker-bake.hcl), which hadolint cannot see.
# Keep the source layout for relative imports between phases and shared files.
# hadolint ignore=DL3022
COPY --from=shared report-step.ts post.ts platform-services.ts index.ts plans.ts run-phase.ts github.ts github-attempt.ts github-client.ts github-retry.ts issue.ts review-verdict.ts files.ts github-command.ts workspace.ts /opt/flok/steps/shared/
# hadolint ignore=DL3022
COPY --from=shared --chmod=0555 entrypoint.sh /usr/local/bin/reviewer-entrypoint
COPY recipe.yaml prompt.md contract.yaml /opt/flok/
# hadolint ignore=DL3022
COPY --from=shared summary.md /opt/flok/
COPY scripts/ /opt/flok/steps/reviewer/scripts/
