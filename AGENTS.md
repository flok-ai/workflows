# AGENTS.md

## Platform context

flok runs agentic software delivery as Argo Workflows on AKS. This repository holds the workflows and the steps they run.

- A run works one GitHub issue:
  - **foreman** registers the run.
  - **planner**, **coder** and **reviewer** run in order, and **coder-fix** follows if the reviewer requests changes.
  - **run-reporter** reports the outcome as the exit handler.
- Every step runs in its own pod in the `agents` namespace, with its own ServiceAccount and its own secrets.
- **platform-services** records runs, steps, transcripts and plans. Each step calls it with its own short-lived ServiceAccount token.
- **The token broker** gives each step its own GitHub token. The token is scoped to the run's repository (`flok-ai.com/repo`) with only the permissions that step's role needs (the planner's is read-only), and it expires quickly. GitHub is never reached with a personal or long-lived credential.
- **The Vercel AI Gateway** serves every model call. All agentic steps share one gateway key. The gateway enforces budget caps; runs have already stopped mid-run at the cap.
- Nothing runs on a developer's machine. The human developer deploys and runs workflows on the cluster; coding agents working on this repository have no cluster access.

## Threat model: size controls to the blast radius

- A leaked gateway key costs at most the remaining gateway budget. A leaked GitHub token is one step's own token: it works for a short time, on one repository, with that step's permissions.
- Each agent step may run untrusted code in its own pod: installs, tests, builds, scripts its model wrote. It may run checks as often as it needs, even at extra token cost.
- Don't add containers, init containers, deterministic check steps or other indirection to keep agent-run code away from these secrets. That adds loops and indirection for little gain.
- Raise a security concern only when a run can reach more than the above, for example broadly scoped credentials, production data or human identities. State the blast radius when you raise it. The gateway key is long-lived but budget-capped, and that is accepted. The GPG key is only used for signing Git commits and tags. It is not used as a credential. More: [flok principles](https://github.com/flok-ai/flok/blob/main/architecture/00-principles.md).
- Decision: [docs/decision-log.md](docs/decision-log.md), 2026-12-31, #43.

## Design principles

flok is an MVP. Use best practice where it's foundational; elsewhere, prefer what's simple and easy to follow.

- **Simplest design first.** Each added component, step, container or layer of indirection names the concrete problem it solves and what it costs.
- **Standard pattern first.** Before adding a mechanism, check whether the tool's standard pattern covers it. If the current structure needs a workaround for each new need, propose changing the structure.
- **Rules are choices, not constraints.** When an existing rule or earlier decision blocks a simple design, name it and ask the human developer whether it still applies. Don't design around it.
- **Keep the reason, not only the rule.** A decision in [docs/decision-log.md](docs/decision-log.md) holds for its reasoning. A change that keeps the reasoning is not a reversal. Read the reason before calling a change one, and record the reasoning when a decision is made.
- **Copying is fine.** A frozen or self-contained copy beats shared plumbing that's hard to follow.
- **Is it worth it?** Ask before working on anything off the critical path.
- **Plain words.** Define a term before using it, and pick terms from [docs/vocabulary.md](docs/vocabulary.md). Keep the original question in view during long design discussions.

## TypeScript and JavaScript style

- Always use braces for conditional and loop bodies.
- Align the `=` in a run of three or more consecutive single-line `const` declarations. Don't normalise the extra spaces; no lint rule enforces or forbids them.
- Prefer small, descriptively named helpers and named constants (including regexes) over inline expressions, even when the code gets longer.
- Definitions and calls with three or more parameters or arguments break after `(` and before `)` (`@stylistic/function-paren-newline`). `npm run lint:fix` applies it.
- Put properties on separate lines in multi-property objects and types; expand longer arrays for review. Preserve short, simple lists.
- Error classes, log messages and exit codes: [docs/error-naming.md](docs/error-naming.md).
- `npm run lint` also checks YAML syntax in every `.yaml`/`.yml` file, including step `contract.yaml` files. A plain value cannot start with a backtick, `@` or other YAML indicators; quote it or use `>-`.
- Run `npm ci` to install tooling, `npm run lint` to check, and `npm run lint:fix` to apply ESLint style fixes. The agent-step images install the locked `@octokit/rest` runtime dependency for their GitHub API calls.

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
