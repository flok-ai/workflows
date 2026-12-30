# Workflows

Each workflow folder builds its own templates and ConfigMaps in the `agents` namespace.

## Workflow Design (factory-v1)

> [!NOTE]
> factory-v1 is the only workflow in active development.

- The workflow is plumbing: which steps run, in what order, with which parameters.
- Each agent step (planner, coder, reviewer, coder-fix) is a `WorkflowTemplate` of its own, with its own image. The workflow calls it by `templateRef`.

The factory-v1 folder is the Kustomize base. The Make targets generate production and preview overlays that set the image tags and run version from the checkout. The preview overlay adds a commit suffix and rewrites references to its own step templates and ConfigMaps. See the [deployment commands](../README.md#deploy).

[factory-v1](factory-v1/README.md) implements this design. For details, see:

- Mental model: [plumbing and steps](../README.md#plumbing-and-steps) in the root README
- Step templates and images: [steps/README.md](../steps/README.md)
- Wiring, values and naming rules: [AGENTS.md](AGENTS.md)

## Standalone workflows

### [agent-smoke-test](agent-smoke-test/README.md)

Checks the toolchain, credentials and AI gateway with one short Goose run.

### [poc](poc/README.md)

The first workflow, called `initial-release` until it was renamed on 2026-12-29. Frozen since 2026-12-30. It runs the same steps, but differently:

- Agent steps run the plain `agent-base` image, with steps inline in its `workflow.yaml`.
- Recipes and scripts are mounted from `ConfigMaps`, built from its own copies in `poc/`.
- It has its own frozen copies of foreman and run-reporter: `foreman-poc` and `run-reporter-poc`.
