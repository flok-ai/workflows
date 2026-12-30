#!/bin/sh
# SKETCH. Always runs. The coder role also reports the branch.
node /opt/flok/report-step.ts "$(cat /workspace/.step-started-at)" "$1" coder
