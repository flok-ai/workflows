import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cloneRepository } from '../../shared/github-command.ts';
import { githubClient, isTransientGitHubError, repositoryParts } from '../../shared/github.ts';
import { writeIssue } from '../../shared/issue.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

const GH_READ_TIMEOUT_MS = 15_000;
const GH_READ_RETRY_DELAYS_MS = [
  2_000,
  5_000,
  10_000,
] as const;
const GH_CLONE_TIMEOUT_MS = 180_000;
const GH_CLONE_RETRY_DELAYS_MS = [2_000] as const;

const readPolicy = {
  timeoutMs: GH_READ_TIMEOUT_MS,
  retryDelaysMs: GH_READ_RETRY_DELAYS_MS,
  shouldRetry: isTransientGitHubError,
};

async function prepare<T>(action: () => Promise<T>, reason: string) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof PhaseError && error.exitCode === 75) {
      throw new PhaseError('GitHub unavailable: ' + reason, 75);
    }
    throw new PhaseError(reason[0].toUpperCase() + reason.slice(1));
  }
}

export async function plannerSetup(
  workspace: string,
  repository: string,
  issue: string,
  client?: ReturnType<typeof githubClient>,
  wait?: Parameters<typeof cloneRepository>[3],
) {
  try {
    const repo = repositoryParts(repository);
    const github = client ?? githubClient(
      undefined, undefined, wait,
    );
    if (!/^[1-9]\d*$/.test(issue)) {
      throw new PhaseError('Invalid task issue number');
    }
    const { data: refs } = await prepare(() => github.listMatchingRefs({
      ...repo,
      ref: 'heads/agent/' + issue + '-',
    }, readPolicy), 'task branch check failed');
    if (!Array.isArray(refs) || refs.some((entry) => typeof entry?.ref !== 'string')) {
      throw new PhaseError('Task branch check failed: invalid GitHub response');
    }
    if (refs.length) {
      const branches = refs.map(({ ref }) => ref.replace(/^refs\/heads\//, '')).join(', ');
      throw new PhaseError('Precondition failed: task branch already exists: ' + branches, 78);
    }

    await prepare(() => cloneRepository(
      repository, join(workspace, 'repository'), [
        '--',
        '--branch',
        'main',
      ], wait, {
        timeoutMs: GH_CLONE_TIMEOUT_MS,
        retryDelaysMs: GH_CLONE_RETRY_DELAYS_MS,
        shouldRetry: isTransientGitHubError,
      },
    ), 'planner checkout clone failed');
    await prepare(() => writeIssue(
      github, repository, issue, join(workspace, 'issue.json'), readPolicy,
    ), 'planner issue lookup failed');
  } catch (error) {
    const failure = error instanceof PhaseError ? error : new PhaseError('Planner setup failed');
    // The main container prints this file after consuming the init result.
    await writeFile(join(workspace, '.setup-reason'), failure.message + '\n').catch(() => {});
    throw failure;
  }
}

if (import.meta.main) {
  await runPhase(() => plannerSetup(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    process.env.TASK_ISSUE ?? '',
  ), 'Planner setup failed');
}
