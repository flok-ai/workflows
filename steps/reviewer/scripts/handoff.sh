#!/bin/sh
# SKETCH. Only after work succeeded: posts the review written in work.
gh pr review "$TASK_PR_URL" --comment --body-file /workspace/review.md
