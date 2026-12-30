# Workflows

Each Argo workflow is essentially plumbing. Each agent step (planner, coder, reviewer, coder-fix) is a `WorkflowTemplate` of its own, with its own image, and called by `templateRef`.

For details, see:

- Mental model: [plumbing and steps](../README.md#plumbing-and-steps) in the root README
- Step templates and images: [steps/README.md](../steps/README.md)
- Wiring, values and naming rules: [AGENTS.md](AGENTS.md)

### Current Workflows

One folder per workflow. Each becomes one `WorkflowTemplate` on the cluster.

- [factory-v1](factory-v1/README.md): active. Agent steps run step images.
- [poc](poc/README.md): frozen. See [below](#poc).
- [agent-smoke-test](agent-smoke-test/README.md): checks the toolchain and credentials

## poc

The first workflow, called `initial-release` until it was renamed on 2026-12-29. Frozen since 2026-12-30. It runs the same steps, but differently:

- Agent steps run the plain `agent-base` image, with steps inline in its `workflow.yaml`.
- Recipes and scripts are mounted from `ConfigMaps`, built from its own copies in `poc/`.

Details: [poc/README.md](poc/README.md).
