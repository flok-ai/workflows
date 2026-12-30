#!/bin/sh
# SKETCH. Always runs.
node /opt/flok/report-step.ts "$(cat /workspace/.step-started-at)" "$1"
