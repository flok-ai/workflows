#!/bin/sh
# Always runs.
node /opt/flok/shared/report-step.ts "$(cat /workspace/.step-started-at)" "$1"
