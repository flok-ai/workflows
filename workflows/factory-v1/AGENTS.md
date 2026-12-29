# AGENTS.md

## Workflow parameter values

- Quote numeric parameter values, such as `maxTurns: "60"`. Turn limits reach each step's container as the environment variable `STEP_MAX_TURNS`, and Kubernetes accepts only strings as environment variable values.
- Argo's full CRD schema also types parameter `value` as a string; the minimal CRD accepts any type. Keep values strings so templates apply under either CRD.
- When Kustomize replacements fill a parameter, give the target an existing `value: ""`. A value created with `options.create: true` loses its quotes, so `"60"` renders as the number `60`.

## factory-v0

- Put step defaults in `factory.v0.defaults.yaml`, with a matching rule in `../factory.v0.replacements.yaml`. Keep the replacements file outside `templates/`: it is a bare list, which `argo lint templates/` reports as invalid.
- Set only `GOOSE_MODEL` in agent steps. Provider, mode and telemetry are `agent-base` image defaults.
- Set `executor` and `automountServiceAccountToken` once at workflow level. Repeat them per template only in templates other workflows call through `templateRef`, such as `foreman` and `run-reporter`, because workflow-level settings do not travel with the reference.
- Put `runAsNonRoot`, `runAsUser`, `runAsGroup` and `seccompProfile` in `spec.securityContext`. Containers set only `allowPrivilegeEscalation` and `capabilities`.
- Load `agent-git-identity` only in steps that need a Git identity. The reviewer never commits.
- Define each YAML anchor (`&name`) at its first use, with a comment on its own line above it. Reuse it with `*name`.
- Keep one template per agent step. `make update-workflow` pins each agent image by template name.
- Keep [README.md](README.md) current when settings move.
