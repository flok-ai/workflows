# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed

- Retry a GitHub command that fails on DNS resolution (`error connecting to <host>`) instead of exiting with 1.
- Fetch the planner issue title, body and comments as JSON so issues without comments still supply their requirements ([#59](https://github.com/flok-ai/workflows/issues/59)).

### Changed

- Agent step setup and handoff phases are TypeScript and call GitHub with `@octokit/rest`. `issue.json` comments carry only `author.login`, `authorAssociation`, `body`, `createdAt` and `url`. Publish new step images before applying the templates.
- Use `agent-base` 0.6.0 and its Goose defaults for provider, tool approval mode and telemetry. The agent steps no longer set `GOOSE_PROVIDER`, `GOOSE_MODE` or `GOOSE_TELEMETRY_ENABLED` ([flok-ai/agent-images#36](https://github.com/flok-ai/agent-images/pull/36)). The smoke test still overrides the provider with `vercel_ai_gateway`.
- Pin every agent image by its immutable ACR tag with `AGENT_BASE_IMAGE` in `defaults.env`, and record the workflow version and agent turn caps on each run ([#47](https://github.com/flok-ai/workflows/issues/47)). `make resolve-versions`, apply-time digests and the `ACR` variable are gone. Deploy [platform-services#110](https://github.com/flok-ai/platform-services/issues/110) first.
- Rename `initial-release` to `poc`. Platform-services records new runs with workflow type `poc`.
- One folder per workflow under `workflows/`, with shared `steps/`, `scripts/`, `recipes/` and `defaults.env` at the root. Each workflow overrides defaults in its own `values.env`. `make submit-workflow` passes only the overrides you set.
- `make update-workflow` applies only the WorkflowTemplate named by `TEMPLATE` (default `factory-v1`). `make update-all-workflows` applies every workflow, the shared steps and the shared ConfigMaps.
- The reviewer step's shell fetches and verifies the plan, issue and diff into `/workspace` and posts the review. The reviewer recipe works only on those files, so it can run on frozen inputs ([#42](https://github.com/flok-ai/workflows/issues/42)). The input and output files are a contract, documented in the README.

### Added

- `factory-v1` workflow, deployed next to `poc` with the same steps, recipes and defaults for eval comparisons. It shares repeated blocks through YAML anchors and loads `agent-env` and `agent-git-identity` ConfigMaps.
- Planner step reports a version 1 assessment (estimated minutes, kind, specification and rationale) from `/workspace/assessment.json`. A missing or invalid assessment is logged and omitted without failing the run ([#54](https://github.com/flok-ai/workflows/issues/54)). Requires [platform-services#125](https://github.com/flok-ai/platform-services/issues/125) to be deployed first.
- Report Goose stop signals for exhausted credits, turn limits, context limits, and authentication failures ([#45](https://github.com/flok-ai/workflows/issues/45)). Requires [platform-services#81](https://github.com/flok-ai/platform-services/issues/81) to be deployed first.

## [0.3.0] - 2026-12-08

`initial-release` now reviews the pull request it opens, runs one fix round when the reviewer requests changes, and reports step and workflow outcomes to platform-services.

### Added

- Review pull requests and run one `coder-fix` step when the reviewer requests changes. The workflow checks the reviewer's verdict before deciding whether to run the fix ([#29](https://github.com/flok-ai/workflows/pull/29), [#30](https://github.com/flok-ai/workflows/pull/30)).
- Upload Goose transcripts and report agent step timing, exit codes, and token usage, including prompt-cache reads and writes ([#32](https://github.com/flok-ai/workflows/pull/32)).
- Report workflow status, duration, pull request URL when available, and failure details through an Argo exit handler ([#33](https://github.com/flok-ai/workflows/pull/33)).
- Enable Vercel AI Gateway automatic prompt caching for the four listed Claude models in `initial-release`. The default Codex model retains its 400,000-token context limit. Claude prompt caching was confirmed in a live run ([#41](https://github.com/flok-ai/workflows/pull/41#issuecomment-7511612780)).

### Changed

- Replace `MODEL` in `make submit-workflow` with `PLANNER_MODEL`, `CODER_MODEL`, `REVIEWER_MODEL`, and `CODER_FIX_MODEL`. Direct Argo submissions use the corresponding lowercase workflow parameters ([#29](https://github.com/flok-ai/workflows/pull/29), [#32](https://github.com/flok-ai/workflows/pull/32)).
- Foreman registers the run in a single request. Each workflow template supplies its workflow type explicitly ([#27](https://github.com/flok-ai/workflows/pull/27), [#28](https://github.com/flok-ai/workflows/pull/28)).

### Security

- Replace HMAC credentials for platform-services with projected pod-bound ServiceAccount tokens. Deploy a compatible platform-services version before submitting workflows with these templates ([#27](https://github.com/flok-ai/workflows/pull/27)).
- Rename the target repository annotation to `flok-ai.com/repo`. The GitHub token broker must read the same annotation ([#25](https://github.com/flok-ai/workflows/pull/25)).

## [0.2.0] - 2026-11-20

Relicensed for the move to [flok](https://github.com/flok-ai).

### Changed

- License changed from MIT to the GNU Affero General Public License v3.0 only (AGPL-3.0-only). Copies, modified versions and network deployments must keep the attribution in `NOTICE`. Versions up to and including 0.1.0 remain MIT.

### Added

- `NOTICE` with the attribution term, `REUSE.toml` and `CONTRIBUTING.md`.

## [0.1.0] - 2026-11-20

Initial release: issue in, signed pull request out. `foreman → planner → coder` runs end to end on Argo Workflows.

### Added

- First Argo workflow template ([#8](https://github.com/julie-ng/ai-native-sdlc-workflows/pull/8)).
- Trusted `foreman` step: creates the run and hands each agent step a scoped HMAC token ([#9](https://github.com/julie-ng/ai-native-sdlc-workflows/pull/9)).
- `initial-release` workflow: the planner uploads a plan, the coder implements it and opens a signed pull request; each step checks its result exists, because goose can exit successfully on model errors ([#10](https://github.com/julie-ng/ai-native-sdlc-workflows/pull/10)).
- GitHub tokens from the token broker: projected ServiceAccount token and repository annotation per agent pod; pull requests are opened by the GitHub App ([#12](https://github.com/julie-ng/ai-native-sdlc-workflows/pull/12)).
- `Makefile`: `make apply` and `make submit`, rejecting an incomplete registry name up front ([#14](https://github.com/julie-ng/ai-native-sdlc-workflows/pull/14)).

### Security

- Argo's mirrored credential mounts are removed from its helper container.

[0.3.0]: https://github.com/flok-ai/workflows/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/julie-ng/ai-native-sdlc-workflows/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/julie-ng/ai-native-sdlc-workflows/releases/tag/v0.1.0
