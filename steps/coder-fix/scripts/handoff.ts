import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { githubCommand, localGit } from '../../shared/github-command.ts';
import { githubAttempt, githubClient, githubRetry, pullNumber, repositoryParts } from '../../shared/github.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

async function fixTarget(
  client: ReturnType<typeof githubClient>,
  repository: string,
  pull_number: number,
) {
  const repo = repositoryParts(repository);
  const { data: pr } = await githubRetry(() => githubAttempt((signal) => client.rest.pulls.get({
    ...repo,
    pull_number,
    request: { signal },
  })));
  const head = pr.head;
  const baseRepo = pr.base?.repo;
  const sameRepository = head?.repo && baseRepo && head.repo.id === baseRepo.id &&
    baseRepo.full_name.toLowerCase() === repository.toLowerCase();
  if (pr.state !== 'open' || !sameRepository || !head?.ref || head.ref === 'main') {
    throw new PhaseError('Expected an open PR on a non-main branch of the task repository');
  }
  if (!/^[a-f\d]{40}$/i.test(head.sha)) {
    throw new PhaseError('Invalid pull request head commit');
  }
  return head;
}

function fixCommit(
  checkout: string,
  prBranch: string,
  prHead: string,
) {
  if (localGit(checkout, ['branch', '--show-current']) !== prBranch) {
    throw new PhaseError('Checkout does not match the PR head branch');
  }
  const commit = localGit(checkout, ['rev-parse', 'HEAD']);
  const expectedFix = 'Expected fix commits on top of the current PR head';
  if (commit === prHead) {
    throw new PhaseError(expectedFix);
  }
  try {
    localGit(checkout, [
      'merge-base',
      '--is-ancestor',
      prHead,
      commit,
    ]);
  } catch {
    throw new PhaseError(expectedFix);
  }
  return commit;
}

export async function coderFixHandoff(
  workspace: string,
  repository: string,
  prUrl: string,
  client: ReturnType<typeof githubClient>,
) {
  const reply = await readFile(join(workspace, 'reply.md'), 'utf8');
  if (reply === '') {
    throw new PhaseError('PR reply must be non-empty');
  }
  const pull_number = pullNumber(repository, prUrl);
  const head = await fixTarget(
    client, repository, pull_number,
  );
  const checkout = join(workspace, 'repository');
  const commit = fixCommit(
    checkout, head.ref, head.sha,
  );
  await githubRetry(() => githubCommand(
    'git', [
      'push',
      'origin',
      commit + ':refs/heads/' + head.ref,
    ], checkout,
  ));

  // A lost response can hide a successful comment. Send this write once.
  await githubAttempt((signal) => client.rest.issues.createComment({
    ...repositoryParts(repository),
    issue_number: pull_number,
    body: reply,
    request: { signal },
  }));
  await writeFile(join(workspace, '.fix-pushed'), commit + '\n');
}

if (import.meta.main) {
  await runPhase(() => coderFixHandoff(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    process.env.TASK_PR_URL ?? '',
    githubClient(),
  ), 'Coder-fix handoff failed');
}
