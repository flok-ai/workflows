import { join } from 'node:path';
import { cloneRepository, githubCommand } from './github-command.ts';
import { defaultReadPolicy, githubRetry, isTransientGitHubError } from './github.ts';
import type { githubClient, Wait } from './github.ts';
import type { GitHubRequestPolicy } from './github-client.ts';
import { downloadPlan } from './index.ts';
import { writeIssue } from './issue.ts';
import { PhaseError } from './run-phase.ts';

const PLAN_FILE            = 'plan.md';
const ISSUE_FILE           = 'issue.json';
const REPOSITORY_DIRECTORY = 'repository';

const clonePolicy = {
  timeoutMs: 180_000,
  retryDelaysMs: [2_000],
  shouldRetry: isTransientGitHubError,
};
const PR_CHECKOUT_RETRY_DELAYS_MS = [2_000, 5_000] as const;

type WorkspaceOptions = {
  workspace: string;
  repository: string;
  issue: string;
  client: ReturnType<typeof githubClient>;
  planService?: Parameters<typeof downloadPlan>[0];
  checkout?: { branch: string } | { prUrl: string };
  readPolicy?: GitHubRequestPolicy;
  wait?: Wait;
};

async function prepareFromGitHub(operation: string, action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    if (error instanceof PhaseError) {
      throw new PhaseError(operation + ': ' + error.message, isTransientGitHubError(error) ? 75 : 1);
    }
    throw new PhaseError(operation);
  }
}

export async function prepareWorkspace({
  workspace,
  repository,
  issue,
  client,
  planService,
  checkout,
  readPolicy = defaultReadPolicy,
  wait,
}: WorkspaceOptions) {
  if (planService) {
    await downloadPlan(planService, join(workspace, PLAN_FILE));
    console.log('Plan downloaded and verified');
  }
  await prepareFromGitHub('Issue lookup failed', () => writeIssue(
    client, repository, issue, join(workspace, ISSUE_FILE), readPolicy,
  ));
  if (!checkout) {
    return;
  }

  const destination = join(workspace, REPOSITORY_DIRECTORY);
  const cloneArgs = 'branch' in checkout ? [
    '--',
    '--branch',
    checkout.branch,
  ] : [];
  await prepareFromGitHub('Repository clone failed', () => cloneRepository(
    repository, destination, cloneArgs, wait, clonePolicy,
  ));

  if ('prUrl' in checkout) {
    await prepareFromGitHub('Pull request checkout failed', () => githubRetry(
      () => githubCommand(
        'gh', [
          'pr',
          'checkout',
          checkout.prUrl,
        ], destination,
      ), wait, PR_CHECKOUT_RETRY_DELAYS_MS,
    ));
  }
}
