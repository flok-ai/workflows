#!/bin/sh
# SKETCH. Reviewer work: reads only the files setup wrote; never posts to GitHub.
# Evals run this phase alone: reviewer-entrypoint work
# Compare the complete verdict file so only the two exact values pass.
goose run --name step --recipe /opt/flok/recipe.yaml --max-turns "$STEP_MAX_TURNS" &&
  { printf %s approve | cmp -s /workspace/.review-verdict - ||
    printf %s changes_requested | cmp -s /workspace/.review-verdict -; } &&
  test -s /workspace/review.md
