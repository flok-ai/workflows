# Models and prompt caching

- Every agent step uses the provider `vercel_ai_gateway_cached`, the `agent-base` default from 0.6.0 ([agent-images#36](https://github.com/flok-ai/agent-images/pull/36)).
- `agent-base` also defaults `GOOSE_MODE=auto` and `GOOSE_TELEMETRY_ENABLED=false`. Steps set only `GOOSE_MODEL`.
- The provider file is baked into `agent-base` ([agent-images#31](https://github.com/flok-ai/agent-images/issues/31)). This repository keeps no copy.
- It turns on [Vercel AI Gateway automatic prompt caching](https://vercel.com/docs/ai-gateway/models-and-providers/automatic-caching) for the Claude models it lists.
  - Unlisted Claude models run without prompt caching.
  - OpenAI models use their own prompt caching.

## Adding a model

- Every model a workflow uses must be listed in the provider file. Otherwise Goose can fall back to a 128,000-token context limit.
- Adding one is an agent-images change and release, then a bump of `AGENT_BASE_IMAGE` in [docker-bake.hcl](../docker-bake.hcl).
- To try a model before that, mount a provider file at `/home/goose/.config/goose/custom_providers/vercel_ai_gateway_cached.json` in that run's steps. It replaces the baked file. Don't keep an override as the default.

## Turn limits

- Each step passes its limit to `goose run --max-turns`.
- A recipe's `settings.max_turns` has no effect with `goose run --recipe`.
