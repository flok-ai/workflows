import type { Wait } from '../../shared/github.ts';
import { githubClient } from '../../shared/github.ts';
import * as flok from '../../shared/index.ts';
import { platformServices } from '../../shared/platform-services.ts';
import { runPhase } from '../../shared/run-phase.ts';
import { prepareWorkspace } from '../../shared/workspace.ts';

export async function coderSetup(
  workspace: string,
  repository: string,
  issue: string,
  client: ReturnType<typeof githubClient>,
  options: {
    planService?: Parameters<typeof flok.downloadPlan>[0];
    wait?: Wait;
  } = {},
) {
  await prepareWorkspace({
    workspace,
    repository,
    issue,
    client,
    planService: options.planService ?? platformServices,
    checkout: { branch: 'main' },
    installDependencies: true,
    wait: options.wait,
  });
}

if (import.meta.main) {
  await runPhase(() => coderSetup(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    process.env.TASK_ISSUE ?? '',
    githubClient(),
  ), 'Coder setup failed');
}
