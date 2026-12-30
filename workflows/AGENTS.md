# AGENTS.md

## How workflows are wired

- Run Make targets from the repository root. `make render-workflows` builds and lints production factory-v1, a factory-v1 preview, poc and agent-smoke-test. Deploy targets apply the selected renders together with their dependencies.
- `workflows/factory-v1/` is the base. It includes `../../steps`, which lists the six step templates. Agent steps get recipes and scripts from their step images, built by `docker-bake.hcl`. The frozen poc mounts its own recipes and scripts from ConfigMaps.
- poc and agent-smoke-test render from their own Kustomizations. The production factory-v1 and poc Kustomizations generate the same `agent-env` and `agent-git-identity` ConfigMaps. Keep the two sets of literals in sync.
- A Kustomization can reference another Kustomization directory. It can only read plain files, including replacement and generator inputs, from inside its own directory. Keep the default load restrictor and avoid Kustomize components.

## Values and versions

- `workflows/factory-v1/defaults.env` holds factory-v1 defaults. Its `values.env` lists overrides and merges onto the defaults with `behavior: merge`. poc and agent-smoke-test keep all their values in their own `values.env`.
- A workflow's Kustomization generates `values-<name>`. The `config.kubernetes.io/local-config` annotation keeps it off the cluster. The local `replacements.yaml` copies each value into its template.
- Keep parameter defaults as strings. Give each replacement target an existing `value: ""` (or `image: ""`, or annotation `""`). A field created with `options.create: true` can render a value like `"60"` as a number.
- The agent-base tag for step images lives in `docker-bake.hcl`. poc and agent-smoke-test set `AGENT_BASE_IMAGE` in their own `values.env` because they run agent-base directly. Pin by immutable tag.
- The generated factory-v1 overlay uses a render-only `build-version` ConfigMap to set the step image tags, including the planner setup container, and foreman's `workflows-version` argument from `git describe`. Foreman's `workflow-type` comes from the rendered WorkflowTemplate name. For poc, `make render-poc` sets foreman's version on the standalone render.

## Sharing and preview names

- Workflows share the step templates and scripts by default. A workflow with a diverging agent step can copy the step into its own folder and add a Bake target `<step>-<workflow>`. poc keeps its frozen copies.
- Production uses the plain names `factory-v1`, `planner`, `coder`, `reviewer`, `coder-fix`, `foreman` and `run-reporter`. poc keeps `poc`, `foreman-poc`, `run-reporter-poc` and its own script and recipe ConfigMaps.
- Only the generated factory-v1 preview overlay sets `nameSuffix`. Its custom name references keep `templateRef.name` and the step ConfigMap references pointed at resources with the same commit suffix. Template names within a WorkflowTemplate and image repositories stay the same.
- Factory-v1 deploys label their resources with status, normalized branch, commit and workflows version. Preview cleanup selects both `flok-ai.com/status=preview` and the branch label. poc's templates are `frozen` and agent-smoke-test is `active`.
