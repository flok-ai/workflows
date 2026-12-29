# Argo Workflow Templates

## factory-v0 (preview)

[`factory.v0.yaml`](factory.v0.yaml) is the successor to `initial-release`, which stays functionally as is. It is not in `kustomization.yaml` yet, so `make update-workflow` does not apply it.

### Where settings live

| Setting | Where |
|---|---|
| Model and turn limit per step | [`factory.v0.defaults.yaml`](factory.v0.defaults.yaml), copied into the workflow parameters by Kustomize using [`factory.v0.replacements.yaml`](../factory.v0.replacements.yaml) |
| `GOOSE_PROVIDER`, `GOOSE_MODE`, `GOOSE_TELEMETRY_ENABLED` | `agent-base` image defaults from 0.6.0 |
| `GH_TOKEN_BROKER_URL` | ConfigMap `agent-env`, loaded by every agent container |
| `GIT_USER_NAME`, `GIT_USER_EMAIL` | ConfigMap `agent-git-identity`, loaded by planner, coder and coder-fix. The reviewer never commits. |
| `runAsNonRoot`, `runAsUser`, `runAsGroup`, `seccompProfile` | Pod level, `spec.securityContext`. Containers keep only `allowPrivilegeEscalation` and `capabilities`, which Kubernetes allows only per container. |
| `executor`, `automountServiceAccountToken` | Workflow level only, also set by the controller's `workflowDefaults` |

Each step still sets its own service account, deadline, secret provider class, `wait` mount patch, outputs, recipe mount and main command, because these differ by role.

Repeated volumes, mounts and environment variables use YAML anchors. `&name` marks a block where it first appears, in the planner or coder template. `*name` later inserts a copy of that block. Anchors resolve when the file is parsed, so the rendered template contains every block in full.

### Override for a single run

List only the parameters that change; the rest keep their defaults.

```sh
argo submit --from workflowtemplate/factory-v0 --parameter-file try.yaml
```

### Before factory-v0 can be applied

- Generate the two ConfigMaps in `kustomization.yaml`:

  ```yaml
  - name: agent-env
    literals:
      - GH_TOKEN_BROKER_URL=http://github-broker.github-broker.svc.cluster.local/v1/github-token
  - name: agent-git-identity
    literals:
      - GIT_USER_NAME=julieio-goose
      - GIT_USER_EMAIL=me+goose@julie.io
  ```

- Add `factory.v0.yaml`, the defaults file and the replacements to the bundle.
- Pass only the overrides you set from `make submit-workflow`.
- Fail `make update-workflow` when a parameter default renders empty.
- Check a generated pod: pod-level `runAsUser: 1000` also applies to Argo's `init` and `wait` containers.
