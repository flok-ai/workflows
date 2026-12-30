#!/bin/sh
# SKETCH. Coder-fix work: one fix round after changes were requested.
goose run --name step --recipe /opt/flok/recipe.yaml --max-turns "$STEP_MAX_TURNS" &&
  test -s /workspace/.fix-pushed
