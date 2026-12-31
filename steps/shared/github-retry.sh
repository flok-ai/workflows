#!/bin/sh
# Source this file in setup and handoff. Keep command output out of logs on
# failure: Git and gh can include credential URLs or API response bodies.

github_attempt() (
  output=$(mktemp -d) || exit "$?"
  trap 'rm -rf -- "$output"' EXIT

  case "$1 ${2-} ${3-}" in
    'gh repo clone') duration=${GITHUB_CLONE_TIMEOUT:-180s} ;;
    git\ *|'gh pr checkout') duration=${GITHUB_GIT_TIMEOUT:-60s} ;;
    *) duration=${GITHUB_ATTEMPT_TIMEOUT:-15s} ;;
  esac

  # Capture the monitor's diagnostics separately from the command's stderr.
  : > "$output/stderr"
  # The inner shell expands its own arguments.
  # shellcheck disable=SC2016
  if LC_ALL=C GH_PROMPT_DISABLED=1 GIT_TERMINAL_PROMPT=0 \
    timeout --verbose --kill-after=1s "$duration" \
    sh -c 'stderr=$1; shift; exec "$@" 2>"$stderr"' github-command "$output/stderr" "$@" \
    > "$output/stdout" 2> "$output/timeout"; then
    cat "$output/stdout"
    exit "$?"
  else
    status=$?
  fi

  # A child can exit with the same status as timeout. Only the monitor's
  # signal diagnostic confirms expiration.
  case "$status" in
    124|137)
      if grep -q '^timeout: sending signal TERM to command ' "$output/timeout"; then
        exit 75
      fi
      printf '%s\n' 'GitHub request failed' >&2
      exit "$status"
      ;;
  esac

  # Extract only the numeric client status. It takes precedence over
  # transport words in the response.
  http_error='HTTP ([Ee]rror: )?|requested URL returned error: '
  client_status=$(LC_ALL=C grep -Eio "($http_error)4[0-9]{2}([^0-9]|$)" "$output/stderr" |
    sed -nE '1s/[^0-9]*([0-9]{3}).*/\1/p')
  case "$client_status" in
    408) exit 75 ;;
    4[0-9][0-9])
      printf 'GitHub request returned HTTP %s\n' "$client_status" >&2
      exit "$status"
      ;;
  esac

  transient_network='timed out|(^|[[:space:]:])timeout([[:space:]:)]|$)|context deadline exceeded|connection (refused|reset)'
  transient_dns='could not resolve host|no such host|temporary failure in name resolution|error connecting to '
  if LC_ALL=C grep -Eiq "($http_error)5[0-9]{2}([^0-9]|$)|$transient_network|$transient_dns|couldn.t connect to server" "$output/stderr"; then
    exit 75
  fi
  printf '%s\n' 'GitHub request failed' >&2
  exit "$status"
)

github_finish() {
  if [ "$1" -eq 75 ]; then
    printf '%s\n' 'GitHub temporarily unavailable' >&2
  fi
  return "$1"
}

github_once() {
  github_attempt "$@" || github_finish "$?"
}

github_retry_command() {
  shift # Only retry callbacks use the attempt number.
  github_attempt "$@"
}

github_retry() (
  max_attempts=3
  if [ "$1" = --attempts ]; then
    max_attempts=$2
    shift 2
  fi

  # A shell function can prepare or reconcile a retry. It must use
  # github_attempt for each network command to retain the timeout and status.
  if [ "$1" = --function ]; then
    shift
  else
    set -- github_retry_command "$@"
  fi

  attempt_command=$1
  shift
  attempt_number=1
  for delay in 2 5 0; do
    if "$attempt_command" "$attempt_number" "$@"; then
      exit 0
    else
      status=$?
    fi
    if [ "$status" -ne 75 ] || [ "$attempt_number" -eq "$max_attempts" ]; then
      github_finish "$status"
      exit "$status"
    fi
    printf 'GitHub request failed, retrying in %s s\n' "$delay" >&2
    sleep "$delay"
    attempt_number=$((attempt_number + 1))
  done
)

github_clone_attempt() {
  if [ "$1" -gt 1 ]; then
    # Planner's destination is a volume mount. Keep the directory itself.
    find "$destination" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} + || return "$?"
  fi
  shift
  github_attempt gh repo clone "$repository" "$destination" "$@" > /dev/null
}

github_clone() (
  repository=$1
  destination=$2
  shift 2

  # Before allowing retry cleanup, check that this step owns an empty checkout.
  mkdir -p -- "$destination" || exit "$?"
  existing=$(find "$destination" -mindepth 1 -maxdepth 1 -print -quit) || exit "$?"
  if [ -n "$existing" ]; then
    printf '%s\n' 'GitHub clone destination is not empty' >&2
    exit 1
  fi
  github_retry --attempts 2 --function github_clone_attempt "$@"
)
