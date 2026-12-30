#!/bin/sh
# SKETCH. Coder work. The recipe still clones, pushes and opens the PR itself;
# moving forge operations into setup and handoff phases is separate work.
goose run --name step --recipe /opt/flok/recipe.yaml --max-turns "$STEP_MAX_TURNS" &&
  test -s /workspace/.pr-url
