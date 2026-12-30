#!/bin/sh
# SKETCH. Planner work: the agent writes plan.md, assessment.json and summary.md.
# The recipe still uploads the plan itself; moving that into a handoff phase is separate work.
goose run --name step --recipe /opt/flok/recipe.yaml --max-turns "$STEP_MAX_TURNS" &&
  test -f /workspace/.plan-uploaded
