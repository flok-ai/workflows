# agent-smoke-test

Checks that the image, Argo, workload identity, Key Vault and the AI gateway work together.

- Runs the plain `agent-base` image's `smoke-test` recipe with Goose against the real model.
- ServiceAccount `planner`. Secrets are mounted from Key Vault through `planner-secrets`.
- The image tag is pinned in [values.env](values.env).

```sh
argo submit --from workflowtemplate/agent-smoke-test -n agents \
  -p model=openai/gpt-5.2-codex \
  --watch --log
```

| Parameter | Default | Description |
|---|---|---|
| `model` | `openai/gpt-5.2-codex` | Vercel AI Gateway model ID, passed as `GOOSE_MODEL` |

The run succeeds when the step log shows the model's report of the smoke test output.
