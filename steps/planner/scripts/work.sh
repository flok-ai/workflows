#!/bin/sh
# Planner work: the agent writes plan.md, assessment.json and summary.md.
goose run --name step --recipe /opt/flok/recipe.yaml --max-turns "$STEP_MAX_TURNS" &&
  test -s /workspace/plan.md
