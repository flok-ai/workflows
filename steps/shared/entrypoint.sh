#!/bin/sh
# <step>-entrypoint: the same file in every agent step image, installed under the
# step's name (planner-entrypoint, reviewer-entrypoint, …). It runs the step's phases,
# one file each in /opt/flok/step/scripts. A step ships only the phases it needs.
# A phase is <phase>.ts, run with node, or <phase>.sh.
#
#   <step>-entrypoint run        production: setup, work, handoff if work succeeded, post always
#   <step>-entrypoint init       setup in an init container: records the result for run, exits 0
#   <step>-entrypoint <phase>    one phase alone, e.g. work for evals
#
# The agent-base entrypoint wraps it: agent-entrypoint <step>-entrypoint run
set -u

phases=/opt/flok/step/scripts
result=/workspace/.setup-result   # written by init, read by run

has_phase() {
  [ -f "$phases/$1.ts" ] || [ -f "$phases/$1.sh" ]
}

run_phase() {
  if [ -f "$phases/$1.ts" ]; then
    node "$phases/$1.ts" "${2-}"
  else
    sh "$phases/$1.sh" "${2-}"
  fi
}

record_start() {
  date -u +%Y-%m-%dT%H:%M:%SZ > /workspace/.step-started-at
}

# Setup in an init container: the main container gets what setup prepared
# (e.g. a read-only checkout), and run reports the outcome even if setup failed.
init() {
  record_start
  run_phase setup
  printf '%s\n' "$?" > "$result"
  exit 0
}

run() {
  [ -f /workspace/.step-started-at ] || record_start
  # By convention, 143 means ended by SIGTERM. post always reports.
  trap 'trap "" TERM; run_phase post 143; exit 143' TERM

  if [ -f "$result" ]; then
    exit_code=$(cat "$result")
    # Show why setup failed in the main container's log, not only in the init container's (#72).
    if [ "$exit_code" != 0 ] && [ -f /workspace/.setup-reason ]; then
      cat /workspace/.setup-reason >&2
    fi
  elif has_phase setup; then
    run_phase setup
    exit_code=$?
  else
    exit_code=0
  fi

  if [ "$exit_code" = 0 ]; then
    run_phase work
    exit_code=$?
  fi
  if [ "$exit_code" = 0 ] && has_phase handoff; then
    run_phase handoff
    exit_code=$?
  fi

  run_phase post "$exit_code"
  exit "$exit_code"
}

case "${1-}" in
  run)
    run
    ;;
  init)
    init
    ;;
  setup | work | handoff | post)
    has_phase "$1" || { printf 'This step has no %s phase\n' "$1" >&2; exit 64; }
    run_phase "$1" "${2-}"
    ;;
  *)
    printf 'Usage: %s run | init | setup | work | handoff | post\n' "$0" >&2
    exit 64
    ;;
esac
