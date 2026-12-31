// Coder-fix handoff: pushes the fix commits to the PR branch and posts the reply.
import { join } from 'node:path';
import { isAncestor, localGit, remoteCommand } from '../../shared/git.ts';
import { createGitHub, readWithRetry, requestOnce, type GitHub, type Repository } from '../../shared/github.ts';
import {
  PhaseError,
  readWorkspaceFile,
  runPhase,
  taskPullRequest,
  taskRepository,
  withRetry,
  writeWorkspaceFile,
} from '../../shared/phase.ts';

export async function handoff({
  workspace, repository, pullRequest, github,
}: {
  workspace: string;
  repository: Repository;
  pullRequest: number;
  github: GitHub;
}) {
  const checkout = join(workspace, 'repository');
  const reply = await readWorkspaceFile(workspace, 'reply.md');
  if (!reply) {
    throw new PhaseError('Reply is empty');
  }

  const { data: pr } = await readWithRetry(() => github.rest.pulls.get({
    ...repository,
    pull_number: pullRequest,
  }));
  const branch = pr.head.ref;
  if (pr.state !== 'open' || pr.head.repo?.full_name !== pr.base.repo.full_name || !branch || branch === 'main') {
    throw new PhaseError('Expected an open PR on a non-main branch of the task repository');
  }
  if (await localGit(checkout, 'branch', '--show-current') !== branch) {
    throw new PhaseError('Checkout does not match the PR head branch');
  }
  const fixHead = await localGit(checkout, 'rev-parse', 'HEAD');
  if (fixHead === pr.head.sha || !await isAncestor(checkout, pr.head.sha, fixHead)) {
    throw new PhaseError('Expected fix commits on top of the current PR head');
  }

  await withRetry(3, () => remoteCommand('git', [
    'push',
    'origin',
    `${fixHead}:refs/heads/${branch}`,
  ], { cwd: checkout }));
  await requestOnce(() => github.rest.issues.createComment({
    ...repository,
    issue_number: pullRequest,
    body: reply,
  }));
  await writeWorkspaceFile(workspace, '.fix-pushed', fixHead + '\n');
}

if (import.meta.main) {
  process.exitCode = await runPhase(async () => {
    const repository = taskRepository();
    await handoff({
      workspace: '/workspace',
      repository,
      pullRequest: taskPullRequest(repository),
      github: createGitHub(),
    });
  });
}
