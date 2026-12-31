import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { githubCommand } from '../../shared/github-command.ts';
import { githubAttempt, githubClient, githubRetry, pullNumber, repositoryParts } from '../../shared/github.ts';
import * as flok from '../../shared/index.ts';
import { platformServices } from '../../shared/platform-services.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

type Task = {
  workspace: string;
  repository: string;
  issue: string;
  prUrl: string;
};

export async function reviewerSetup(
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
  // Keep the issue document in the shape used by the other step contracts.
  const issueJson = githubCommand('github_retry', 'gh', [
    'issue',
    'view',
    issue,
    '--repo',
    repository,
    '--json',
    'number,title,body,comments,url',
  ]);
  await writeFile(join(workspace, 'issue.json'), issueJson);

  const { data: pr } = await githubRetry(() => githubAttempt((signal) => client.rest.pulls.get({
    ...repo,
    pull_number,
    request: { signal },
  })));
  const baseRefOid = pr.base?.sha;
  const headRefOid = pr.head?.sha;
  if (pr.number !== pull_number || !baseRefOid || !headRefOid) {
    throw new PhaseError('GitHub returned incomplete pull request metadata');
  }
  await writeFile(join(workspace, '.review-pr.json'), JSON.stringify({
    number: pr.number,
    baseRefOid,
    headRefOid,
  }) + '\n');

  // Compare the captured commits so a push during setup cannot change the diff.
  const { data: diff } = await githubRetry(() => githubAttempt((signal) => client.request(
    'GET /repos/{owner}/{repo}/compare/{basehead}',
    {
      ...repo,
      basehead: baseRefOid + '...' + headRefOid,
      headers: { accept: 'application/vnd.github.diff' },
      request: { signal },
    },
  )));
  if (typeof diff !== 'string') {
    throw new PhaseError('GitHub did not return a diff');
  }
  await writeFile(join(workspace, 'pr.diff'), diff);
}

if (import.meta.main) {
  await runPhase(() => reviewerSetup({
    workspace: '/workspace',
    repository: process.env.TASK_REPOSITORY ?? '',
    issue: process.env.TASK_ISSUE ?? '',
    prUrl: process.env.TASK_PR_URL ?? '',
  }, githubClient()), 'Reviewer setup failed');
}
