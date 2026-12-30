#!/bin/sh
# SKETCH. Always runs: reports the step to platform-services. $1 is the exit code.
node /opt/flok/report-step.ts "$(cat /workspace/.step-started-at)" "$1" planner
