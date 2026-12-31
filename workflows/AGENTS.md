# AGENTS.md

Platform context, threat model and design principles: [../AGENTS.md](../AGENTS.md). They apply here first: milestone III changes workflows a lot.

## Changing workflows

- Start from the question being answered, for example "how do I run this PR's workflow next to production?", and keep it in view. Kustomize mechanics are a means, not the topic.
- Prefer standard Kustomize: bases, overlays, generators, `nameSuffix`. Add `replacements`, render-only ConfigMaps or `yq` steps only when the standard pattern can't do it, and say why.
- A workflow that diverges gets its own copy of what diverges. Self-contained beats shared when sharing needs plumbing.
- Preview a branch with `make preview-factory-v1` and `make submit-factory-v1-preview`; production stays untouched. Previews are named `<name>-<short-sha>`. Don't use "test" in names.
- A step template change reaches the cluster only through a deploy. Runs keep the templates they were submitted with.

### Generate builds you can read

- Every render writes plain files to a gitignored build folder, `builds/<yyyymmdd>-<hhmmss>-<short-sha>/`, one subfolder per workflow. Deploys apply exactly those files.
- Look at the build folder to see what gets deployed and to debug a render: the generated overlay (`kustomization.yaml`, `replacements.yaml`, `name-references.yaml`) and the final `manifests.yaml` sit side by side.
- Prefer generating readable files over clever in-place tricks. More files are fine when each one shows a step you can inspect; a positional patch or a post-render stamp hides it. poc's `yq` stamp stays, because poc is frozen.

### No single bundle

- In the poc days, one `kubectl kustomize .` from a root Kustomization rendered everything into one file, which was linted and applied as a whole. That "single bundle" forced every workflow into one base: a preview suffix would have renamed poc and the shared `ConfigMap`s too, and Kustomize can't drop resources from a base.
- Since 2026-12-30 there's no root Kustomization. Each workflow renders on its own, and a folder of renders replaces the single file. Don't reintroduce a single bundle to save files or commands.

## How workflows are wired

- Run Make targets from the repository root. `make render-workflows` builds and lints production factory-v1, a factory-v1 preview, poc and agent-smoke-test. Deploy targets apply the selected renders together with their dependencies.
- `workflows/factory-v1/` is the base. It includes `../../steps`, which lists the six step templates. Agent steps get recipes and scripts from their step images, built by `docker-bake.hcl`. The frozen poc mounts its own recipes and scripts from ConfigMaps.
- poc and agent-smoke-test render from their own Kustomizations. poc generates `agent-env-poc` and `agent-git-identity-poc` so it can be deployed or removed independently of factory-v1.
- A Kustomization can reference another Kustomization directory. It can only read plain files, including replacement and generator inputs, from inside its own directory. Keep the default load restrictor and avoid Kustomize components.
  - Why: each Kustomization stays readable on its own, and no build needs `--load-restrictor LoadRestrictionsNone` (decision log, 2026-12-29). Components weren't needed so far. If either rule blocks a simple design, raise it.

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
