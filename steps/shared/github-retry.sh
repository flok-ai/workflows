#!/bin/sh
# Source this file in setup and handoff. Keep command output out of logs on
# failure: Git and gh can include credential URLs or API response bodies.

github_attempt() (
  output=$(mktemp -d) || exit "$?"
  trap 'rm -rf -- "$output"' EXIT

  if LC_ALL=C GH_PROMPT_DISABLED=1 GIT_TERMINAL_PROMPT=0 \
    timeout --kill-after=1s "${GITHUB_ATTEMPT_TIMEOUT:-15s}" "$@" \
    > "$output/stdout" 2> "$output/stderr"; then
    cat "$output/stdout"
    exit "$?"
  else
    status=$?
  fi

  # GNU timeout returns 124 on expiry, or 137 if it has to send SIGKILL.
  case "$status" in
    124|137) exit 75 ;;
  esac

  # An explicit client error takes precedence over transport words in its text.
  http_error='HTTP ([Ee]rror: )?|requested URL returned error: '
  if LC_ALL=C grep -Eiq "($http_error)4[0-9]{2}([^0-9]|$)" "$output/stderr"; then
    exit "$status"
  fi
  transient_network='timed out|(^|[[:space:]:])timeout([[:space:]:)]|$)|context deadline exceeded|connection (refused|reset)'
  transient_dns='could not resolve host|no such host|temporary failure in name resolution'
  if LC_ALL=C grep -Eiq "($http_error)5[0-9]{2}([^0-9]|$)|$transient_network|$transient_dns|couldn.t connect to server" "$output/stderr"; then
    exit 75
  fi
  exit "$status"
)

github_failed() {
  if [ "$1" -eq 75 ]; then
    printf '%s\n' 'GitHub temporarily unavailable' >&2
  else
    printf '%s\n' 'GitHub request failed' >&2
  fi
  return "$1"
}

github_once() {
  github_attempt "$@" || github_failed "$?"
}

github_retry_command() {
  shift # Only retry callbacks use the attempt number.
  github_attempt "$@"
}

github_retry() (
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
    if [ "$status" -ne 75 ] || [ "$delay" -eq 0 ]; then
      github_failed "$status"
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
  GITHUB_ATTEMPT_TIMEOUT=30s github_attempt gh repo clone "$repository" "$destination" "$@" > /dev/null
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
  github_retry --function github_clone_attempt "$@"
)
