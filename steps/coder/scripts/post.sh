#!/bin/sh
# Always runs. The coder role also reports the branch.
node /opt/flok/shared/report-step.ts "$(cat /workspace/.step-started-at)" "$1" coder
