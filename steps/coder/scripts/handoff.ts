import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFileWithoutTrailingNewlines } from '../../shared/files.ts';
import { GitHubConnectionError } from '../../shared/github-attempt.ts';
import { githubCommand, localGit } from '../../shared/github-command.ts';
import { githubClient, githubRetry, isTransientGitHubError, pullNumber, repositoryParts } from '../../shared/github.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

type Wait = Parameters<typeof githubRetry>[1];
type GitHubClient = ReturnType<typeof githubClient>;
type Repo = ReturnType<typeof repositoryParts>;

// A push is never repeated blindly. It waits, then checks whether the first one landed.
const GIT_READ_RETRY_DELAYS_MS = [2_000, 5_000] as const;
const GIT_PUSH_RETRY_DELAY_MS  = 2_000;

// Creating a PR is retried only when GitHub cannot have received the request.
const GH_PR_CREATE_TIMEOUT_MS      = 15_000;
const GH_PR_CREATE_RETRY_DELAYS_MS = [2_000] as const;
const GH_PR_LOOKUP_TIMEOUT_MS      = 15_000;
const GH_PR_LOOKUP_RETRY_DELAYS_MS = [2_000] as const;

const createPullRequestPolicy = {
  timeoutMs: GH_PR_CREATE_TIMEOUT_MS,
  retryDelaysMs: GH_PR_CREATE_RETRY_DELAYS_MS,
  shouldRetry: (error: unknown) => error instanceof GitHubConnectionError,
};

const lookupPullRequestPolicy = {
  timeoutMs: GH_PR_LOOKUP_TIMEOUT_MS,
  retryDelaysMs: GH_PR_LOOKUP_RETRY_DELAYS_MS,
  shouldRetry: isTransientGitHubError,
};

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

function remoteBranchLine(
  checkout: string, ref: string, wait?: Wait,
) {
  return githubRetry(
    () => githubCommand(
      'git', [
        'ls-remote',
        '--heads',
        'origin',
        ref,
      ], checkout,
    ).trimEnd(),
    wait,
    GIT_READ_RETRY_DELAYS_MS,
  );
}

function pushNewBranch(checkout: string, ref: string) {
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
}

async function pushTaskBranch(
  checkout: string,
  ref: string,
  taskHead: string,
  wait: Wait = sleep,
) {
  if (await remoteBranchLine(
    checkout, ref, wait,
  )) {
    throw new PhaseError('Task branch already exists on origin');
  }
  try {
    pushNewBranch(checkout, ref);
    return;
  } catch (error) {
    if (!isTransientGitHubError(error)) {
      throw error;
    }
  }
  // The first push may have landed even though its response was lost.
  const remoteLine = await remoteBranchLine(
    checkout, ref, wait,
  );
  if (commitOfLsRemoteLine(remoteLine) === taskHead) {
    return;
  }
  await wait(GIT_PUSH_RETRY_DELAY_MS);
  pushNewBranch(checkout, ref);
}

type PullRequestInput = {
  head: string;
  base: string;
  title: string;
  body: string;
};

async function createPullRequest(
  client: GitHubClient,
  repository: Repo,
  input: PullRequestInput,
) {
  const { data } = await client.createPullRequest({
    ...repository,
    ...input,
  }, createPullRequestPolicy);
  return data.html_url;
}

async function findOpenPullRequestUrl(
  client: GitHubClient,
  repository: Repo,
  input: PullRequestInput,
) {
  const pulls = await client.listPullRequests({
    ...repository,
    state: 'open',
    head: repository.owner + ':' + input.head,
    base: input.base,
  }, lookupPullRequestPolicy);
  const pull = pulls.find((candidate) => {
    return candidate.head.repo?.id === candidate.base.repo.id && candidate.head.ref === input.head;
  });
  return pull?.html_url;
}

async function openTaskPullRequest(
  client: GitHubClient,
  repository: Repo,
  input: PullRequestInput,
) {
  try {
    return await createPullRequest(
      client, repository, input,
    );
  } catch (error) {
    if (!isTransientGitHubError(error)) {
      throw error;
    }
  }
  // GitHub may have created the PR even though its response was lost.
  // Only a successful lookup without a matching PR permits another create.
  const existingUrl = await findOpenPullRequestUrl(
    client, repository, input,
  );
  return existingUrl ?? await createPullRequest(
    client, repository, input,
  );
}

export async function coderHandoff(
  workspace: string,
  repository: string,
  issue: string,
  client: GitHubClient,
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
    },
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
