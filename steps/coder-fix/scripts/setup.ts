import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cloneRepository, githubCommand } from '../../shared/github-command.ts';
import { githubAttempt, githubClient, githubRetry, pullNumber, repositoryParts } from '../../shared/github.ts';
import * as flok from '../../shared/index.ts';
import { writeIssue } from '../../shared/issue.ts';
import { platformServices } from '../../shared/platform-services.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

type Task = {
  workspace: string;
  repository: string;
  issue: string;
  prUrl: string;
};

export async function coderFixSetup(
  {
    workspace,
    repository,
    issue,
    prUrl,
  }: Task,
  client: ReturnType<typeof githubClient>,
  planService: Parameters<typeof flok.downloadPlan>[0] = platformServices,
) {
  const repo = repositoryParts(repository);
  const pull_number = pullNumber(repository, prUrl);
  await flok.downloadPlan(planService, join(workspace, 'plan.md'));
  console.log('Plan downloaded and verified');
  await writeIssue(
    client, repository, issue, join(workspace, 'issue.json'),
  );
  const checkout = join(workspace, 'repository');
  await cloneRepository(repository, checkout);
  await githubRetry(() => githubCommand(
    'gh', [
      'pr',
      'checkout',
      prUrl,
    ], checkout,
  ));

  const reviews = await githubRetry(() => githubAttempt((signal) => client.paginate(client.rest.pulls.listReviews, {
    ...repo,
    pull_number,
    per_page: 100,
    request: { signal },
  })));
  const reviewers = ['flok-ai[bot]', 'flok-ai'];
  const review = reviews.findLast(({
    user, state, body,
  }) =>
    reviewers.includes(user?.login ?? '') &&
    state === 'COMMENTED' &&
    body?.split('\n').filter(Boolean).at(-1) === 'Verdict: changes_requested');
  if (!review?.body) {
    throw new PhaseError('Reviewer comment not found');
  }
  await writeFile(join(workspace, 'review.md'), review.body);
}

if (import.meta.main) {
  await runPhase(() => coderFixSetup({
    workspace: '/workspace',
    repository: process.env.TASK_REPOSITORY ?? '',
    issue: process.env.TASK_ISSUE ?? '',
    prUrl: process.env.TASK_PR_URL ?? '',
  }, githubClient()), 'Coder-fix setup failed');
}
