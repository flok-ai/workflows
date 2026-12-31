// Planner setup: runs in an init container (planner-entrypoint init), so the agent gets a
// read-only checkout. On failure, writes the reason to .setup-reason for run to print.
import { join } from 'node:path';
import { cloneRepository } from '../../shared/git.ts';
import { createGitHub, readWithRetry, type GitHub, type Repository } from '../../shared/github.ts';
import { writeIssue } from '../../shared/issue.ts';
import {
  GitHubUnavailableError,
  PhaseError,
  PreconditionError,
  runPhase,
  safeMessage,
  taskIssue,
  taskRepository,
  writeWorkspaceFile,
} from '../../shared/phase.ts';

// Logs why an operation failed, then fails with a reason that names the operation.
async function attempt<T>(reason: string, operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    console.error(safeMessage(error));
    if (error instanceof GitHubUnavailableError) {
      throw new GitHubUnavailableError('GitHub unavailable: ' + reason);
    }
    throw new PhaseError(reason);
  }
}

async function prepare({
  workspace, repository, issue, github,
}: {
  workspace: string;
  repository: Repository;
  issue: number;
  github: GitHub;
}) {
  const { data: refs } = await attempt('task branch check failed', () => {
    return readWithRetry(() => github.rest.git.listMatchingRefs({
      ...repository,
      ref: `heads/agent/${issue}-`,
    }));
  });
  if (!Array.isArray(refs)) {
    throw new PhaseError('Task branch check failed: invalid GitHub response');
  }
  if (refs.length > 0) {
    const branches = refs.map(({ ref }) => ref.replace(/^refs\/heads\//, '')).join(', ');
    throw new PreconditionError('Precondition failed: task branch already exists: ' + branches);
  }

  await attempt('planner checkout clone failed', () => {
    return cloneRepository(repository, join(workspace, 'repository'));
  });
  await attempt('planner issue lookup failed', () => {
    return writeIssue({
      workspace,
      repository,
      issue,
      github,
    });
  });
}

export async function setup(inputs: {
  workspace: string;
  repository: Repository;
  issue: number;
  github: GitHub;
}) {
  try {
    await prepare(inputs);
  } catch (error) {
    await writeWorkspaceFile(inputs.workspace, '.setup-reason', safeMessage(error) + '\n');
    throw error;
  }
}

if (import.meta.main) {
  process.exitCode = await runPhase(() => setup({
    workspace: '/workspace',
    repository: taskRepository(),
    issue: taskIssue(),
    github: createGitHub(),
  }));
}
