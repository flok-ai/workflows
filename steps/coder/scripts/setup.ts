import { join } from 'node:path';
import { cloneRepository } from '../../shared/github-command.ts';
import { githubClient, githubRetry } from '../../shared/github.ts';
import * as flok from '../../shared/index.ts';
import { writeIssue } from '../../shared/issue.ts';
import { platformServices } from '../../shared/platform-services.ts';
import { runPhase } from '../../shared/run-phase.ts';

const PLAN_FILE            = 'plan.md';
const ISSUE_FILE           = 'issue.json';
const REPOSITORY_DIRECTORY = 'repository';

export async function coderSetup(
  workspace: string,
  repository: string,
  issue: string,
  client: ReturnType<typeof githubClient>,
  options: {
    planService?: Parameters<typeof flok.downloadPlan>[0];
    wait?: Parameters<typeof githubRetry>[1];
  } = {},
) {
  await flok.downloadPlan(options.planService ?? platformServices, join(workspace, PLAN_FILE));
  console.log('Plan downloaded and verified');
  await writeIssue(
    client, repository, issue, join(workspace, ISSUE_FILE), options.wait,
  );
  await cloneRepository(
    repository, join(workspace, REPOSITORY_DIRECTORY), [
      '--',
      '--branch',
      'main',
    ], options.wait,
  );
}

if (import.meta.main) {
  await runPhase(() => coderSetup(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    process.env.TASK_ISSUE ?? '',
    githubClient(),
  ), 'Coder setup failed');
}
