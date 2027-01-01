import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { githubCommand, localGit } from '../../shared/github-command.ts';
import { GitHubConnectionError } from '../../shared/github-attempt.ts';
import {
  githubClient,
  githubRetry,
  isGitCommitSha,
  isTransientGitHubError,
  pullNumber,
  repositoryParts,
} from '../../shared/github.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

type GitHubClient = ReturnType<typeof githubClient>;

const MAIN_BRANCH          = 'main';
const REPOSITORY_DIRECTORY = 'repository';
const REPLY_FILE           = 'reply.md';
const FIX_PUSHED_FILE      = '.fix-pushed';

const GH_READ_TIMEOUT_MS = 15_000;
const GH_READ_RETRY_DELAYS_MS = [2_000, 5_000] as const;

// Pushing a commit the remote already has is a no-op, so a push can be repeated.
const GIT_PUSH_RETRY_DELAYS_MS = [2_000, 5_000] as const;

// A lost response can hide a successful comment, so retry only when GitHub cannot have received it.
const GH_COMMENT_POST_TIMEOUT_MS = 15_000;
const GH_COMMENT_POST_RETRY_DELAYS_MS = [30_000] as const;

const readPolicy = {
  timeoutMs: GH_READ_TIMEOUT_MS,
  retryDelaysMs: GH_READ_RETRY_DELAYS_MS,
  shouldRetry: isTransientGitHubError,
};

const postCommentPolicy = {
  timeoutMs: GH_COMMENT_POST_TIMEOUT_MS,
  retryDelaysMs: GH_COMMENT_POST_RETRY_DELAYS_MS,
  shouldRetry: (error: unknown) => error instanceof GitHubConnectionError,
};

type PullRequestResponse = Awaited<ReturnType<GitHubClient['getPullRequest']>>['data'];

function isOpenPullRequestOnTaskBranch(pr: PullRequestResponse, repository: string) {
  const head = pr.head;
  const baseRepo = pr.base?.repo;
  const isSameRepository = head?.repo && baseRepo && head.repo.id === baseRepo.id &&
    baseRepo.full_name.toLowerCase() === repository.toLowerCase();
  return pr.state === 'open' && Boolean(isSameRepository) && Boolean(head?.ref) && head.ref !== MAIN_BRANCH;
}

async function fixTarget(
  client: GitHubClient,
  repository: string,
  pull_number: number,
) {
  const { data: pr } = await client.getPullRequest({
    ...repositoryParts(repository),
    pull_number,
  }, readPolicy);
  if (!isOpenPullRequestOnTaskBranch(pr, repository)) {
    throw new PhaseError('Expected an open PR on a non-main branch of the task repository');
  }
  if (!isGitCommitSha(pr.head.sha)) {
    throw new PhaseError('Invalid pull request head commit');
  }
  return pr.head;
}

function isAncestor(
  checkout: string,
  ancestor: string,
  descendant: string,
) {
  try {
    localGit(checkout, [
      'merge-base',
      '--is-ancestor',
      ancestor,
      descendant,
    ]);
    return true;
  } catch {
    return false;
  }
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
  if (commit === prHead || !isAncestor(
    checkout, prHead, commit,
  )) {
    throw new PhaseError('Expected fix commits on top of the current PR head');
  }
  return commit;
}

function pushFixCommit(
  checkout: string,
  commit: string,
  branch: string,
) {
  return githubRetry(
    () => githubCommand(
      'git', [
        'push',
        'origin',
        commit + ':refs/heads/' + branch,
      ], checkout,
    ),
    undefined,
    GIT_PUSH_RETRY_DELAYS_MS,
  );
}

async function readReply(workspace: string) {
  const reply = await readFile(join(workspace, REPLY_FILE), 'utf8');
  if (reply === '') {
    throw new PhaseError('PR reply must be non-empty');
  }
  return reply;
}

export async function coderFixHandoff(
  workspace: string,
  repository: string,
  prUrl: string,
  client: GitHubClient,
) {
  const reply       = await readReply(workspace);
  const pull_number = pullNumber(repository, prUrl);
  const head        = await fixTarget(
    client, repository, pull_number,
  );
  const checkout    = join(workspace, REPOSITORY_DIRECTORY);
  const commit      = fixCommit(
    checkout, head.ref, head.sha,
  );

  await pushFixCommit(
    checkout, commit, head.ref,
  );
  await client.createIssueComment({
    ...repositoryParts(repository),
    issue_number: pull_number,
    body: reply,
  }, postCommentPolicy);
  await writeFile(join(workspace, FIX_PUSHED_FILE), commit + '\n');
}

if (import.meta.main) {
  await runPhase(() => coderFixHandoff(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    process.env.TASK_PR_URL ?? '',
    githubClient(),
  ), 'Coder-fix handoff failed');
}
