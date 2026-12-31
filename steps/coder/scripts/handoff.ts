import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { githubCommand } from '../../shared/github-command.ts';
import { githubAttempt, githubClient, githubRetry, pullNumber, repositoryParts } from '../../shared/github.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

function localGit(cwd: string, args: string[]) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new PhaseError('Could not read the task checkout', result.status || 1);
  }
  return result.stdout.trimEnd();
}

type Wait = Parameters<typeof githubRetry>[1];

async function pushTaskBranch(checkout: string, ref: string, taskHead: string, wait?: Wait) {
  const remoteHead = () => githubCommand('github_attempt', 'git', [
    'ls-remote',
    '--heads',
    'origin',
    ref,
  ], checkout).trimEnd();
  if (await githubRetry(remoteHead, wait)) {
    throw new PhaseError('Task branch already exists on origin');
  }
  await githubRetry((attempt) => {
    try {
      // An empty lease prevents overwriting a branch created after the precheck.
      githubCommand('github_attempt', 'git', [
        'push',
        '--force-with-lease=' + ref + ':',
        '-u',
        'origin',
        ref,
      ], checkout);
    } catch (error) {
      // The first push may have landed even though its response was lost.
      if (attempt === 1 || remoteHead().split(/\s/, 1)[0] !== taskHead) {
        throw error;
      }
    }
  }, wait);
}

type PullRequestInput = {
  head: string;
  base: string;
  title: string;
  body: string;
};

async function openTaskPullRequest(
  client: ReturnType<typeof githubClient>,
  repository: ReturnType<typeof repositoryParts>,
  input: PullRequestInput,
  wait?: Wait,
) {
  const { owner, repo } = repository;
  return await githubRetry(async (attempt) => {
    if (attempt > 1) {
      // Only a successful lookup without a matching PR permits another create.
      const existing = await githubAttempt(async (signal) => {
        for await (const { data } of client.paginate.iterator(client.rest.pulls.list, {
          owner,
          repo,
          state: 'open',
          head: owner + ':' + input.head,
          base: input.base,
          per_page: 100,
          request: { signal },
        })) {
          const pr = data.find((pull) => pull.head.repo?.id === pull.base.repo.id && pull.head.ref === input.head);
          if (pr) {
            return pr.html_url;
          }
        }
      });
      if (existing) {
        return existing;
      }
    }
    const { data } = await githubAttempt((signal) => client.rest.pulls.create({
      owner,
      repo,
      ...input,
      request: { signal },
    }));
    return data.html_url;
  }, wait);
}

export async function coderHandoff(
  workspace: string,
  repository: string,
  issue: string,
  client: ReturnType<typeof githubClient>,
  wait?: Wait,
) {
  const repo = repositoryParts(repository);
  const checkout = join(workspace, 'repository');
  const branch = localGit(checkout, ['branch', '--show-current']);
  if (!/^\d+$/.test(issue)) {
    throw new PhaseError('Invalid task issue number');
  }
  if (!new RegExp('^agent/' + issue + '-[a-z0-9]+(-[a-z0-9]+){1,3}$').test(branch)) {
    throw new PhaseError('Invalid task branch name');
  }
  const title = (await readFile(join(workspace, 'pr-title.txt'), 'utf8')).replace(/\n+$/, '');
  if (title === '' || title.includes('\n')) {
    throw new PhaseError('PR title must be one non-empty line');
  }
  const body = await readFile(join(workspace, 'pr-body.md'), 'utf8');
  if (body === '') {
    throw new PhaseError('PR body must be non-empty');
  }
  const taskHead = localGit(checkout, ['rev-parse', 'HEAD']);
  const mainHead = localGit(checkout, ['rev-parse', 'refs/heads/main']);
  if (taskHead === mainHead) {
    throw new PhaseError('No task commits to push');
  }

  await pushTaskBranch(checkout, 'refs/heads/' + branch, taskHead, wait);
  const url = await openTaskPullRequest(client, repo, {
    head: branch,
    base: 'main',
    title,
    body,
  }, wait);
  pullNumber(repository, url);
  await writeFile(join(workspace, '.pr-url'), url + '\n');
}

if (import.meta.main) {
  await runPhase(() => coderHandoff(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    process.env.TASK_ISSUE ?? '',
    githubClient(),
  ), 'Coder handoff failed');
}
