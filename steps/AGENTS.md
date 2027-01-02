# AGENTS.md

Platform context, threat model and design principles: [../AGENTS.md](../AGENTS.md).

## Steps and phases

- Each step has its own pod, its own ServiceAccount, its own GitHub token and its own image. The image holds that step's own recipe, prompt, scripts and contract, plus shared files such as `summary.md`. It holds no other step's files, so a step can't see how another step works.
- Steps run in phases: `setup`, `work`, `handoff` and `post` (`steps/shared/entrypoint.sh`). Only `work` is agentic. Evals run `work` alone on frozen inputs.
- GitHub and platform-services calls live in the deterministic phases, so a model never depends on them and evals can replay `work`. Use `steps/shared/github.ts` for Octokit requests and `steps/shared/github-command.ts` for Git and GitHub CLI subprocesses.
- `work` may run installs, tests and builds in the step's own pod, as often as its model needs. Don't move checks into separate containers or steps to keep them away from secrets (see the threat model).
- Error messages and exit codes: [../docs/error-naming.md](../docs/error-naming.md).

## Recipes

- Turn limits go to `goose run --max-turns`. Setting a recipe's `max_turns` has no effect.
  - Why: `goose run` reads a recipe's `settings` only for provider and model. The turn limit comes from `--max-turns`, then `GOOSE_MAX_TURNS`, then a default of 1000. Checked in the Goose 1.61.1 source, the version in agent-base 0.6.0 and 0.7.0.
  - Source links and the run that showed it: [workflows#37](https://github.com/flok-ai/workflows/issues/37). Open it only if you need them, for example after a Goose upgrade.
- Every agent step keeps its prompt in `prompt.md` next to `recipe.yaml`:
  - `prompt: |` followed by `{% filter indent(2) %}{% include "prompt.md" %}{% endfilter %}` on the next line, indented.
  - Goose renders the recipe as a MiniJinja template before parsing the YAML. The include path is relative to the recipe file, and `indent(2)` keeps the included lines inside the block.
  - The included file is a template too: `{{`, `{%` and `{#` in it are read as template syntax. Escape them, for example with `{% raw %}`.
  - Each `prompt.md` uses a nested `{% include "summary.md" %}` for the step summary instructions in `steps/shared/summary.md`. The outer `indent(2)` also indents the nested include.
  - Copy both Markdown files next to `recipe.yaml` in the step's Dockerfile. Copy `summary.md` from the `shared` named context.
  - Checked with `goose run --recipe <file> --render-recipe` on Goose 1.61.1 (including nested includes on agent-base 0.8.0). Not in Goose's documentation, so rerun that check after a Goose upgrade.
  - Run that check inside the built step image. A source checkout fails to render, because `summary.md` is next to `recipe.yaml` only in the image:
    `docker run --rm --network none --entrypoint goose <step-image> run --recipe /opt/flok/recipe.yaml --render-recipe`

## Contracts

`steps/<step>/contract.yaml` describes a step's inputs, outputs and outcome.

- Write a long value as a folded block with `>-`, wrapped over several lines. A value is long when its line would run past about 90 characters, or when it contains `: ` or ` #`. Unquoted, `: ` starts a new key and ` #` starts a comment.
- `>` joins the lines with spaces and `-` drops the final newline, so the value is the sentence alone. Don't use `|` for prose: it keeps the line breaks and a trailing newline.
- Keep short values plain, as in `format: Markdown plan`.

```yaml
outcome:
  success: >-
    Exit code 0, `.review-verdict` holds one of its values,
    and `review.md` is not empty
```
