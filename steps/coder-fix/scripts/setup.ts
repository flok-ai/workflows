// Coder-fix setup: the plan, the issue, the PR branch and the review that asked for changes.
import { join } from 'node:path';
import { checkoutPullRequest, cloneRepository } from '../../shared/git.ts';
import { createGitHub, readWithRetry, type GitHub, type Repository } from '../../shared/github.ts';
import { writeIssue } from '../../shared/issue.ts';
import {
  PhaseError,
  runPhase,
  taskIssue,
  taskPullRequest,
  taskRepository,
  writeWorkspaceFile,
} from '../../shared/phase.ts';
import { downloadPlan } from '../../shared/plan.ts';

// The GitHub App that posts the review.
const reviewerLogins = ['flok-ai[bot]', 'flok-ai'];

export async function setup({
  workspace, repository, issue, pullRequest, github,
}: {
  workspace: string;
  repository: Repository;
  issue: number;
  pullRequest: number;
  github: GitHub;
}) {
  await downloadPlan({ workspace });
  await writeIssue({
    workspace,
    repository,
    issue,
    github,
  });
  const checkout = join(workspace, 'repository');
  await cloneRepository(repository, checkout);
  await checkoutPullRequest(checkout, `https://github.com/${repository.owner}/${repository.repo}/pull/${pullRequest}`);

  const reviews = await readWithRetry(() => github.paginate(github.rest.pulls.listReviews, {
    ...repository,
    pull_number: pullRequest,
    per_page: 100,
  }));
  const review = reviews.findLast((candidate) => {
    return reviewerLogins.includes(candidate.user?.login ?? '') &&
      candidate.state === 'COMMENTED' &&
      candidate.body.split('\n').filter(Boolean).at(-1) === 'Verdict: changes_requested';
  });
  if (!review) {
    throw new PhaseError('Reviewer comment not found');
  }
  await writeWorkspaceFile(workspace, 'review.md', review.body + '\n');
}

if (import.meta.main) {
  process.exitCode = await runPhase(async () => {
    const repository = taskRepository();
    await setup({
      workspace: '/workspace',
      repository,
      issue: taskIssue(),
      pullRequest: taskPullRequest(repository),
      github: createGitHub(),
    });
  });
}
