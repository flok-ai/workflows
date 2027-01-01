import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cloneRepository, githubCommand } from '../../shared/github-command.ts';
import {
  githubClient,
  githubRetry,
  isTransientGitHubError,
  pullNumber,
  repositoryParts,
} from '../../shared/github.ts';
import * as flok from '../../shared/index.ts';
import { writeIssue } from '../../shared/issue.ts';
import { platformServices } from '../../shared/platform-services.ts';
import { verdictLine } from '../../shared/review-verdict.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';

type GitHubClient = ReturnType<typeof githubClient>;
type Repo = ReturnType<typeof repositoryParts>;

const PLAN_FILE            = 'plan.md';
const ISSUE_FILE           = 'issue.json';
const REVIEW_FILE          = 'review.md';
const REPOSITORY_DIRECTORY = 'repository';

const REVIEWER_LOGINS = ['flok-ai[bot]', 'flok-ai'];
const CHANGES_REQUESTED_LAST_LINE = verdictLine('changes_requested');

const GH_READ_TIMEOUT_MS = 15_000;
const GH_READ_RETRY_DELAYS_MS = [2_000, 5_000] as const;
const GH_CLONE_TIMEOUT_MS = 180_000;
const GH_CLONE_RETRY_DELAYS_MS = [2_000] as const;
const GH_PR_CHECKOUT_RETRY_DELAYS_MS = [2_000, 5_000] as const;

const readPolicy = {
  timeoutMs: GH_READ_TIMEOUT_MS,
  retryDelaysMs: GH_READ_RETRY_DELAYS_MS,
  shouldRetry: isTransientGitHubError,
};

const clonePolicy = {
  timeoutMs: GH_CLONE_TIMEOUT_MS,
  retryDelaysMs: GH_CLONE_RETRY_DELAYS_MS,
  shouldRetry: isTransientGitHubError,
};

type Task = {
  workspace: string;
  repository: string;
  issue: string;
  prUrl: string;
};

type Review = Awaited<ReturnType<GitHubClient['listReviews']>>[number];

function lastNonEmptyLine(text: string | null | undefined) {
  return text?.split('\n').filter(Boolean).at(-1);
}

function isChangesRequestedReview({
  user, state, body,
}: Review) {
  return REVIEWER_LOGINS.includes(user?.login ?? '') &&
    state === 'COMMENTED' &&
    lastNonEmptyLine(body) === CHANGES_REQUESTED_LAST_LINE;
}

function checkoutPullRequest(checkout: string, prUrl: string) {
  return githubRetry(
    () => githubCommand(
      'gh', [
        'pr',
        'checkout',
        prUrl,
      ], checkout,
    ),
    undefined,
    GH_PR_CHECKOUT_RETRY_DELAYS_MS,
  );
}

async function findChangesRequestedReview(
  client: GitHubClient,
  repo: Repo,
  pull_number: number,
) {
  const reviews = await client.listReviews({
    ...repo,
    pull_number,
  }, readPolicy);
  const review = reviews.findLast(isChangesRequestedReview);
  if (!review?.body) {
    throw new PhaseError('Reviewer comment not found');
  }
  return review.body;
}

export async function coderFixSetup(
  {
    workspace,
    repository,
    issue,
    prUrl,
  }: Task,
  client: GitHubClient,
  planService: Parameters<typeof flok.downloadPlan>[0] = platformServices,
) {
  const repo        = repositoryParts(repository);
  const pull_number = pullNumber(repository, prUrl);
  const checkout    = join(workspace, REPOSITORY_DIRECTORY);

  await flok.downloadPlan(planService, join(workspace, PLAN_FILE));
  console.log('Plan downloaded and verified');
  await writeIssue(
    client, repository, issue, join(workspace, ISSUE_FILE), readPolicy,
  );
  await cloneRepository(
    repository, checkout, [], undefined, clonePolicy,
  );
  await checkoutPullRequest(checkout, prUrl);

  const review = await findChangesRequestedReview(
    client, repo, pull_number,
  );
  await writeFile(join(workspace, REVIEW_FILE), review);
}

if (import.meta.main) {
  await runPhase(() => coderFixSetup({
    workspace: '/workspace',
    repository: process.env.TASK_REPOSITORY ?? '',
    issue: process.env.TASK_ISSUE ?? '',
    prUrl: process.env.TASK_PR_URL ?? '',
  }, githubClient()), 'Coder-fix setup failed');
}
