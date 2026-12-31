// Reviewer handoff, only after work succeeded: posts the review written in work.
import { createGitHub, requestOnce, type GitHub, type Repository } from '../../shared/github.ts';
import { PhaseError, readWorkspaceFile, runPhase, taskRepository } from '../../shared/phase.ts';

const verdictLabels = new Map([['approve', 'Approve'], ['changes_requested', 'Changes requested']]);

export async function handoff({
  workspace, repository, github,
}: {
  workspace: string;
  repository: Repository;
  github: GitHub;
}) {
  const verdict = verdictLabels.get((await readWorkspaceFile(workspace, '.review-verdict')).replace(/\n+$/, ''));
  if (!verdict) {
    throw new PhaseError('Invalid review verdict');
  }
  const pr = JSON.parse(await readWorkspaceFile(workspace, '.review-pr.json'));
  const review = await readWorkspaceFile(workspace, 'review.md');
  const body = `## Verdict\n\n${verdict}, reviewed at ${pr.headRefOid}\n\n${review}`;

  await requestOnce(() => github.rest.pulls.createReview({
    ...repository,
    pull_number: pr.number,
    commit_id: pr.headRefOid,
    event: 'COMMENT',
    body: body.replace(/\n+$/, ''),
  }));
}

if (import.meta.main) {
  process.exitCode = await runPhase(() => handoff({
    workspace: '/workspace',
    repository: taskRepository(),
    github: createGitHub(),
  }));
}
