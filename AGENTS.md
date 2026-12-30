# AGENTS.md

## TypeScript and JavaScript style

- Always use braces for conditional and loop bodies.
- Put properties on separate lines in multi-property objects and types; expand longer arrays for review. Preserve short, simple lists.
- Run `npm ci` to install development tooling, `npm run lint` to check, and `npm run lint:fix` to apply ESLint style fixes. Runtime scripts remain dependency-free.

## Workflows and Kustomize

- Shared parts live at the root (`defaults.env`, `steps/`, `scripts/`, `recipes/`); each workflow lives in `workflows/<name>/`. Wiring, values and naming rules: [workflows/AGENTS.md](workflows/AGENTS.md).
- Step folders and their contracts: [steps/AGENTS.md](steps/AGENTS.md).

## Shared instructions

Read and follow these alongside this repo’s project-specific instructions. Explicit project-specific exceptions override shared defaults; otherwise both apply.

- [Working practices](./.agents/shared/working-practices.md)
- [Communication and writing](./.agents/shared/communication.md)
- [Git & GitHub workflow](./.agents/shared/github-workflow.md)
