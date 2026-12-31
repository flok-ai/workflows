# AGENTS.md

## TypeScript and JavaScript style

- Always use braces for conditional and loop bodies.
- Put properties on separate lines in multi-property objects and types; expand longer arrays for review. Preserve short, simple lists.
- Error classes, log messages and exit codes: [docs/error-naming.md](docs/error-naming.md).
- Run `npm ci` to install development tooling, `npm run lint` to check, and `npm run lint:fix` to apply ESLint style fixes. Runtime scripts remain dependency-free.

## Workflows and Kustomize

- Shared parts live at the root (`docker-bake.hcl`, `steps/`, `scripts/`); each workflow lives in `workflows/<name>/`. Wiring, values and naming rules: [workflows/AGENTS.md](workflows/AGENTS.md).
- Step folders and their contracts: [steps/AGENTS.md](steps/AGENTS.md).

## Offline checks

Run these before every commit that touches code or manifests. They need Node.js 24 with npm, `jq`, `kubectl` (with Kustomize), `yq` v4 and Argo CLI 4.1.6, plus `envsubst`.

```sh
npm ci
npm run lint
npm test
make render-workflows   # render all variants, check stamps, argo lint --offline
git diff --check
```

- [CI](.github/workflows/ci.yml) runs lint, tests, `qlty smells`, `qlty check --no-fix` and Argo offline lint on pull requests to `main`, pushes to `main` and manual runs.
- Full local qlty scan: `qlty smells --all --include-tests` and `qlty check --all --no-fix`, with [.qlty/qlty.toml](.qlty/qlty.toml).
- These checks cover code style and manifest structure only. Behaviour is verified by a run on the cluster.

## Shared instructions

Read and follow these alongside this repo’s project-specific instructions. Explicit project-specific exceptions override shared defaults; otherwise both apply.

- [Working practices](./.agents/shared/working-practices.md)
- [Communication and writing](./.agents/shared/communication.md)
- [Git & GitHub workflow](./.agents/shared/github-workflow.md)
