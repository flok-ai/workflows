import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GitHubConnectionError } from '../../shared/github-attempt.ts';
import { githubClient, repositoryParts } from '../../shared/github.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

const GH_REVIEW_POST_TIMEOUT_MS = 15_000;
const GH_REVIEW_POST_RETRY_DELAYS_MS = [30_000] as const;

const REVIEW_VERDICT_LABELS = {
  approve: 'Approve',
  changes_requested: 'Changes requested',
} as const;

type ReviewVerdict = keyof typeof REVIEW_VERDICT_LABELS;

const TRAILING_NEWLINES_REGEX = /\n+$/;
const GIT_COMMIT_SHA_REGEX = /^[a-f\d]{40}$/i;

async function readFileWithoutTrailingNewlines(path: string) {
  const content = await readFile(path, 'utf8');
  return content.replace(TRAILING_NEWLINES_REGEX, '');
}

function isReviewVerdict(value: string): value is ReviewVerdict {
  return Object.hasOwn(REVIEW_VERDICT_LABELS, value);
}

async function readVerdict(workspace: string) {
  const verdict = await readFileWithoutTrailingNewlines(join(workspace, '.review-verdict'));
  if (!isReviewVerdict(verdict)) {
    throw new PhaseError('Invalid review verdict');
  }
  return verdict;
}

async function readPullRequest(workspace: string) {
  const pr = JSON.parse(await readFile(join(workspace, '.review-pr.json'), 'utf8'));
  const hasValidNumber = Number.isSafeInteger(pr?.number) && pr.number >= 1;
  const hasValidHead = typeof pr?.headRefOid === 'string' && GIT_COMMIT_SHA_REGEX.test(pr.headRefOid);
  if (!hasValidNumber || !hasValidHead) {
    throw new PhaseError('Invalid saved pull request metadata');
  }
  return pr as {
    number: number;
    headRefOid: string;
  };
}

function createReviewBody(
  verdict: ReviewVerdict,
  headCommit: string,
  reviewText: string,
) {
  return '## Verdict\n\n' + REVIEW_VERDICT_LABELS[verdict] + ', reviewed at ' + headCommit + '\n\n' + reviewText;
}

export async function reviewerHandoff(
  workspace: string,
  repository: string,
  client: ReturnType<typeof githubClient>,
) {
  const verdict     = await readVerdict(workspace);
  const pr          = await readPullRequest(workspace);
  const reviewText  = await readFileWithoutTrailingNewlines(join(workspace, 'review.md'));
  const body        = createReviewBody(
    verdict, pr.headRefOid, reviewText,
  );
  const repo        = repositoryParts(repository);

  // Retry connection failures before GitHub could receive the review.
  await client.createReview({
    ...repo,
    pull_number: pr.number,
    commit_id: pr.headRefOid,
    event: 'COMMENT',
    body,
  }, {
    timeoutMs: GH_REVIEW_POST_TIMEOUT_MS,
    retryDelaysMs: GH_REVIEW_POST_RETRY_DELAYS_MS,
    shouldRetry: (error) => error instanceof GitHubConnectionError,
  });
}

if (import.meta.main) {
  await runPhase(() => reviewerHandoff(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    githubClient(),
  ), 'Reviewer handoff failed');
}
