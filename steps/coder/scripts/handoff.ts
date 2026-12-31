// Coder handoff: validates the work, pushes the task branch and opens the PR.
import { join } from 'node:path';
import { localGit, remoteCommand } from '../../shared/git.ts';
import { createGitHub, requestOnce, type GitHub, type Repository } from '../../shared/github.ts';
import {
  PhaseError,
  readWorkspaceFile,
  runPhase,
  taskIssue,
  taskRepository,
  withRetry,
  writeWorkspaceFile,
} from '../../shared/phase.ts';

async function readTask(workspace: string, issue: number) {
  const checkout = join(workspace, 'repository');
  const branch = await localGit(checkout, 'branch', '--show-current');
  if (!new RegExp(`^agent/${issue}-[a-z0-9]+(-[a-z0-9]+){1,3}$`).test(branch)) {
    throw new PhaseError('Invalid task branch name');
  }
  const title = (await readWorkspaceFile(workspace, 'pr-title.txt')).replace(/\n+$/, '');
  if (!title || title.includes('\n')) {
    throw new PhaseError('PR title must be one non-empty line');
  }
  const body = await readWorkspaceFile(workspace, 'pr-body.md');
  if (!body) {
    throw new PhaseError('PR body is empty');
  }
  const head = await localGit(checkout, 'rev-parse', 'HEAD');
  if (head === await localGit(checkout, 'rev-parse', 'refs/heads/main')) {
    throw new PhaseError('No task commits to push');
  }
  return {
    checkout,
    branch,
    title,
    body,
    head,
  };
}

// Never overwrites a branch on origin.
async function pushTaskBranch({
  checkout, branch, head,
}: {
  checkout: string;
  branch: string;
  head: string;
}) {
  const ref = 'refs/heads/' + branch;
  const remoteHead = () => remoteCommand('git', [
    'ls-remote',
    '--heads',
    'origin',
    ref,
  ], { cwd: checkout });

  if (await withRetry(3, remoteHead)) {
    throw new PhaseError('Task branch already exists on origin');
  }
  await withRetry(3, async (attempt) => {
    try {
      // An empty lease prevents overwriting a branch created after the precheck.
      await remoteCommand('git', [
        'push',
        `--force-with-lease=${ref}:`,
        '-u',
        'origin',
        ref,
      ], { cwd: checkout });
    } catch (error) {
      // A previous attempt may have landed even though its response was lost.
      if (attempt === 1 || (await remoteHead()).split(/\s/)[0] !== head) {
        throw error;
      }
    }
  });
}

async function openPullRequest({
  repository, branch, title, body, github,
}: {
  repository: Repository;
  branch: string;
  title: string;
  body: string;
  github: GitHub;
}) {
  return withRetry(3, async (attempt) => {
    if (attempt > 1) {
      // An empty list means no matching PR. A failed lookup must not trigger
      // another create, since the first attempt could have reached GitHub.
      const { data } = await requestOnce(() => github.rest.pulls.list({
        ...repository,
        state: 'open',
        base: 'main',
        head: `${repository.owner}:${branch}`,
      }));
      const found = data.find((pr) => pr.head.repo?.full_name === pr.base.repo.full_name);
      if (found) {
        return found.html_url;
      }
    }
    const { data } = await requestOnce(() => github.rest.pulls.create({
      ...repository,
      base: 'main',
      head: branch,
      title,
      body,
    }));
    return data.html_url;
  });
}

export async function handoff({
  workspace, repository, issue, github,
}: {
  workspace: string;
  repository: Repository;
  issue: number;
  github: GitHub;
}) {
  const task = await readTask(workspace, issue);
  await pushTaskBranch(task);
  const url = await openPullRequest({
    repository,
    branch: task.branch,
    title: task.title,
    body: task.body,
    github,
  });
  if (!url) {
    throw new PhaseError('Pull request URL missing');
  }
  await writeWorkspaceFile(workspace, '.pr-url', url + '\n');
}

if (import.meta.main) {
  process.exitCode = await runPhase(() => handoff({
    workspace: '/workspace',
    repository: taskRepository(),
    issue: taskIssue(),
    github: createGitHub(),
  }));
}
