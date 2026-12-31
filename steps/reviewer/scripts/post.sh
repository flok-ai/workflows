#!/bin/sh
# Always runs.
node /opt/flok/steps/shared/report-step.ts "$(cat /workspace/.step-started-at)" "$1"
