import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  defaultReadPolicy,
  githubClient,
  pullNumber,
  repositoryParts,
} from '../../shared/github.ts';
import * as flok from '../../shared/index.ts';
import { platformServices } from '../../shared/platform-services.ts';
import { verdictLine } from '../../shared/review-verdict.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';
import { prepareWorkspace } from '../../shared/workspace.ts';

type GitHubClient = ReturnType<typeof githubClient>;
type Repo = ReturnType<typeof repositoryParts>;

const REVIEW_FILE = 'review.md';
const REVIEWER_LOGINS = ['flok-ai[bot]', 'flok-ai'];
const CHANGES_REQUESTED_LAST_LINE = verdictLine('changes_requested');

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

async function findChangesRequestedReview(
  client: GitHubClient,
  repo: Repo,
  pull_number: number,
) {
  const reviews = await client.listReviews({
    ...repo,
    pull_number,
  }, defaultReadPolicy);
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

  await prepareWorkspace({
    workspace,
    repository,
    issue,
    client,
    planService,
    checkout: { prUrl },
    installDependencies: true,
  });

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
