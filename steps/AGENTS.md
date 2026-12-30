# AGENTS.md

## Recipes

- Turn limits go to `goose run --max-turns`. Setting a recipe's `max_turns` has no effect.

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
