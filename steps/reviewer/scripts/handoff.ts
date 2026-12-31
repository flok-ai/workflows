import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { githubAttempt, githubClient, repositoryParts } from '../../shared/github.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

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

  // A lost response can hide a successful review. Send this write once.
  await githubAttempt((signal) => client.rest.pulls.createReview({
    ...repo,
    pull_number: pr.number,
    commit_id: pr.headRefOid,
    event: 'COMMENT',
    body,
    request: { signal },
  }));
}

if (import.meta.main) {
  await runPhase(() => reviewerHandoff(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    githubClient(),
  ), 'Reviewer handoff failed');
}
