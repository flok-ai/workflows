import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readFileWithoutTrailingNewlines } from '../../shared/files.ts';
import { githubCommand, localGit } from '../../shared/github-command.ts';
import { githubAttempt, githubClient, githubRetry, pullNumber, repositoryParts } from '../../shared/github.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

type Wait = Parameters<typeof githubRetry>[1];

const MAIN_BRANCH          = 'main';
const REPOSITORY_DIRECTORY = 'repository';
const PR_TITLE_FILE        = 'pr-title.txt';
const PR_BODY_FILE         = 'pr-body.md';
const PR_URL_FILE          = '.pr-url';

const ISSUE_NUMBER_REGEX = /^\d+$/;
const WHITESPACE_REGEX   = /\s/;

function isIssueNumber(issue: string) {
  return ISSUE_NUMBER_REGEX.test(issue);
}

// Task branches look like agent/<issue>-<two to four lowercase words>.
function isTaskBranchName(branch: string, issue: string) {
  const taskBranchRegex = new RegExp('^agent/' + issue + '-[a-z0-9]+(-[a-z0-9]+){1,3}$');
  return taskBranchRegex.test(branch);
}

// `git ls-remote` prints "<commit>\t<ref>".
function commitOfLsRemoteLine(line: string) {
  return line.split(WHITESPACE_REGEX, 1)[0];
}

async function readPullRequestTitle(workspace: string) {
  const title = await readFileWithoutTrailingNewlines(join(workspace, PR_TITLE_FILE));
  if (title === '' || title.includes('\n')) {
    throw new PhaseError('PR title must be one non-empty line');
  }
  return title;
}

async function readPullRequestBody(workspace: string) {
  const body = await readFile(join(workspace, PR_BODY_FILE), 'utf8');
  if (body === '') {
    throw new PhaseError('PR body must be non-empty');
  }
  return body;
}

async function pushTaskBranch(
  checkout: string,
  ref: string,
  taskHead: string,
  wait?: Wait,
) {
  const remoteHead = () => githubCommand(
    'git', [
      'ls-remote',
      '--heads',
      'origin',
      ref,
    ], checkout,
  ).trimEnd();
  if (await githubRetry(remoteHead, wait)) {
    throw new PhaseError('Task branch already exists on origin');
  }
  await githubRetry((attempt) => {
    try {
      // An empty lease prevents overwriting a branch created after the precheck.
      githubCommand(
        'git', [
          'push',
          '--force-with-lease=' + ref + ':',
          '-u',
          'origin',
          ref,
        ], checkout,
      );
    } catch (error) {
      // The first push may have landed even though its response was lost.
      if (attempt === 1 || commitOfLsRemoteLine(remoteHead()) !== taskHead) {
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
  if (!isIssueNumber(issue)) {
    throw new PhaseError('Invalid task issue number');
  }
  const repo     = repositoryParts(repository);
  const checkout = join(workspace, REPOSITORY_DIRECTORY);
  const branch   = localGit(checkout, ['branch', '--show-current']);
  if (!isTaskBranchName(branch, issue)) {
    throw new PhaseError('Invalid task branch name');
  }
  const title    = await readPullRequestTitle(workspace);
  const body     = await readPullRequestBody(workspace);
  const taskHead = localGit(checkout, ['rev-parse', 'HEAD']);
  const mainHead = localGit(checkout, ['rev-parse', 'refs/heads/' + MAIN_BRANCH]);
  if (taskHead === mainHead) {
    throw new PhaseError('No task commits to push');
  }

  await pushTaskBranch(
    checkout, 'refs/heads/' + branch, taskHead, wait,
  );
  const url = await openTaskPullRequest(
    client, repo, {
      head: branch,
      base: MAIN_BRANCH,
      title,
      body,
    }, wait,
  );
  pullNumber(repository, url);
  await writeFile(join(workspace, PR_URL_FILE), url + '\n');
}

if (import.meta.main) {
  await runPhase(() => coderHandoff(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    process.env.TASK_ISSUE ?? '',
    githubClient(),
  ), 'Coder handoff failed');
}
