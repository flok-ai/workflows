import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GitHubConnectionError } from '../../shared/github-attempt.ts';
import { githubClient, repositoryParts } from '../../shared/github.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

const GH_REVIEW_POST_TIMEOUT_MS = 15_000;
const GH_REVIEW_POST_RETRY_DELAYS_MS = [30_000] as const;

export async function reviewerHandoff(
  workspace: string,
  repository: string,
  client: ReturnType<typeof githubClient>,
) {
  const verdict = (await readFile(join(workspace, '.review-verdict'), 'utf8')).replace(/\n+$/, '');
  const labels = {
    approve: 'Approve',
    changes_requested: 'Changes requested',
  } as const;
  if (verdict !== 'approve' && verdict !== 'changes_requested') {
    throw new PhaseError('Invalid review verdict');
  }
  const pr = JSON.parse(await readFile(join(workspace, '.review-pr.json'), 'utf8'));
  if (!Number.isSafeInteger(pr?.number) || pr.number < 1 ||
      typeof pr.headRefOid !== 'string' || !/^[a-f\d]{40}$/i.test(pr.headRefOid)) {
    throw new PhaseError('Invalid saved pull request metadata');
  }
  const review = (await readFile(join(workspace, 'review.md'), 'utf8')).replace(/\n+$/, '');
  const body = '## Verdict\n\n' + labels[verdict] + ', reviewed at ' + pr.headRefOid + '\n\n' + review;
  const repo = repositoryParts(repository);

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
