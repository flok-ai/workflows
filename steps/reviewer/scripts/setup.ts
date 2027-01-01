import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { githubClient, isTransientGitHubError, pullNumber, repositoryParts } from '../../shared/github.ts';
import * as flok from '../../shared/index.ts';
import { writeIssue } from '../../shared/issue.ts';
import { platformServices } from '../../shared/platform-services.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

const GH_READ_TIMEOUT_MS = 15_000;
const GH_READ_RETRY_DELAYS_MS = [2_000, 5_000] as const;

const readPolicy = {
  timeoutMs: GH_READ_TIMEOUT_MS,
  retryDelaysMs: GH_READ_RETRY_DELAYS_MS,
  shouldRetry: isTransientGitHubError,
};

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
  await writeIssue(
    client, repository, issue, join(workspace, 'issue.json'), readPolicy,
  );

  const { data: pr } = await client.getPullRequest({
    ...repo,
    pull_number,
  }, readPolicy);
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
  const { data: diff } = await client.compareCommits({
    ...repo,
    base: baseRefOid,
    head: headRefOid,
  }, readPolicy);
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
