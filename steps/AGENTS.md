# AGENTS.md

## Recipes

- Turn limits go to `goose run --max-turns`. Setting a recipe's `max_turns` has no effect.
  - Why: `goose run` reads a recipe's `settings` only for provider and model. The turn limit comes from `--max-turns`, then `GOOSE_MAX_TURNS`, then a default of 1000. Checked in the Goose 1.61.1 source, the version in agent-base 0.6.0.
  - Source links and the run that showed it: [workflows#37](https://github.com/flok-ai/workflows/issues/37). Open it only if you need them, for example after a Goose upgrade.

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
