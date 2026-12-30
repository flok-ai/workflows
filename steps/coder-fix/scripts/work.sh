#!/bin/sh
# Coder-fix work: make local commits and prepare the reply.
goose run --name step --recipe /opt/flok/recipe.yaml --max-turns "$STEP_MAX_TURNS" &&
  test -s /workspace/reply.md
