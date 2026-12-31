// Coder setup: the plan, the issue and a writable checkout of main.
import { join } from 'node:path';
import { cloneRepository } from '../../shared/git.ts';
import { createGitHub, type GitHub, type Repository } from '../../shared/github.ts';
import { writeIssue } from '../../shared/issue.ts';
import { runPhase, taskIssue, taskRepository } from '../../shared/phase.ts';
import { downloadPlan } from '../../shared/plan.ts';

export async function setup({
  workspace, repository, issue, github,
}: {
  workspace: string;
  repository: Repository;
  issue: number;
  github: GitHub;
}) {
  await downloadPlan({ workspace });
  await writeIssue({
    workspace,
    repository,
    issue,
    github,
  });
  await cloneRepository(repository, join(workspace, 'repository'));
}

if (import.meta.main) {
  process.exitCode = await runPhase(() => setup({
    workspace: '/workspace',
    repository: taskRepository(),
    issue: taskIssue(),
    github: createGitHub(),
  }));
}
