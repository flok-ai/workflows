#!/bin/sh
# Only after work succeeded: posts the review written in work.
set -eu

# shellcheck source=/dev/null
. /opt/flok/github-retry.sh

case "$(cat /workspace/.review-verdict)" in
  approve) verdict=Approve ;;
  changes_requested) verdict='Changes requested' ;;
  *) printf '%s\n' 'Invalid review verdict' >&2; exit 1 ;;
esac

pr_number=$(jq -er '.number' /workspace/.review-pr.json)
reviewed_commit=$(jq -er '.headRefOid' /workspace/.review-pr.json)
body=$(printf '## Verdict\n\n%s, reviewed at %s\n\n' "$verdict" "$reviewed_commit" &&
  cat /workspace/review.md)

github_once gh api --silent --method POST "repos/$TASK_REPOSITORY/pulls/$pr_number/reviews" \
  -f event=COMMENT -f commit_id="$reviewed_commit" -f body="$body"
