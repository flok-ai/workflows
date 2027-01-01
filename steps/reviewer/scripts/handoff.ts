import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readFileWithoutTrailingNewlines } from '../../shared/files.ts';
import { GitHubConnectionError } from '../../shared/github-attempt.ts';
import { githubClient, isGitCommitSha, repositoryParts } from '../../shared/github.ts';
import { isReviewVerdict, REVIEW_VERDICT_LABELS, type ReviewVerdict } from '../../shared/review-verdict.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';
import {
  PR_SNAPSHOT_FILE,
  REVIEW_FILE,
  VERDICT_FILE,
} from './workspace-files.ts';

const GH_REVIEW_POST_TIMEOUT_MS = 15_000;
const GH_REVIEW_POST_RETRY_DELAYS_MS = [30_000] as const;

async function readVerdict(workspace: string) {
  const verdict = await readFileWithoutTrailingNewlines(join(workspace, VERDICT_FILE));
  if (!isReviewVerdict(verdict)) {
    throw new PhaseError('Invalid review verdict');
  }
  return verdict;
}

async function readPullRequest(workspace: string) {
  const pr = JSON.parse(await readFile(join(workspace, PR_SNAPSHOT_FILE), 'utf8'));
  const hasValidNumber = Number.isSafeInteger(pr?.number) && pr.number >= 1;
  const hasValidHead = isGitCommitSha(pr?.headRefOid);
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
  const reviewText  = await readFileWithoutTrailingNewlines(join(workspace, REVIEW_FILE));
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
