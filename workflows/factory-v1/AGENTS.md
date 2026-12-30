# AGENTS.md

Wiring, values and naming rules for every workflow: [../AGENTS.md](../AGENTS.md).

## factory-v1

- Set only `GOOSE_MODEL` in agent steps. Provider, mode and telemetry are `agent-base` image defaults.
- Set `executor` and `automountServiceAccountToken` once at workflow level. Repeat them per template only in templates other workflows call through `templateRef`, such as `foreman` and `run-reporter`, because workflow-level settings do not travel with the reference.
- Put `runAsNonRoot`, `runAsUser`, `runAsGroup` and `seccompProfile` in `spec.securityContext`. Containers set only `allowPrivilegeEscalation` and `capabilities`.
- Load `agent-git-identity` only in steps that need a Git identity. The reviewer never commits.
- Define each YAML anchor (`&name`) at its first use, with a comment on its own line above it. Reuse it with `*name`.
- Keep `workflow.yaml` plumbing only: call each agent step through `templateRef`. Pod settings, including the image, live in `steps/<step>/workflow-template.yaml`.
- Keep [README.md](README.md) current when settings move.
