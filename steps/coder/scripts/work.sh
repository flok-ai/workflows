#!/bin/sh
# Coder work: make local commits and prepare the PR title and body.
goose run --name step --recipe /opt/flok/recipe.yaml --max-turns "$STEP_MAX_TURNS" &&
  test -s /workspace/pr-title.txt &&
  test -s /workspace/pr-body.md
