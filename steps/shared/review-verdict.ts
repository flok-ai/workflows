// The reviewer's verdicts, shared by the step that posts a review and the step that finds it again.
export const REVIEW_VERDICT_LABELS = {
  approve: 'Approve',
  changes_requested: 'Changes requested',
} as const;

export type ReviewVerdict = keyof typeof REVIEW_VERDICT_LABELS;

export function isReviewVerdict(value: string): value is ReviewVerdict {
  return Object.hasOwn(REVIEW_VERDICT_LABELS, value);
}

// The last line of review.md, for example "Verdict: changes_requested".
export function verdictLine(verdict: ReviewVerdict) {
  return 'Verdict: ' + verdict;
}
