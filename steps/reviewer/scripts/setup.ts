// Reviewer setup: writes the contract's inputs into the workspace.
import { createGitHub, readWithRetry, type GitHub, type Repository } from '../../shared/github.ts';
import { writeIssue } from '../../shared/issue.ts';
import { runPhase, taskIssue, taskPullRequest, taskRepository, writeWorkspaceFile } from '../../shared/phase.ts';
import { downloadPlan } from '../../shared/plan.ts';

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

  const { data: pr } = await readWithRetry(() => github.rest.pulls.get({
    ...repository,
    pull_number: pullRequest,
  }));
  await writeWorkspaceFile(workspace, '.review-pr.json', JSON.stringify({
    number: pr.number,
    baseRefOid: pr.base.sha,
    headRefOid: pr.head.sha,
  }) + '\n');

  // Compare the captured commits so a push during setup cannot change the diff.
  const { data: diff } = await readWithRetry(() => github.rest.repos.compareCommitsWithBasehead({
    ...repository,
    basehead: `${pr.base.sha}...${pr.head.sha}`,
    mediaType: { format: 'diff' },
  }));
  await writeWorkspaceFile(workspace, 'pr.diff', diff as unknown as string);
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
