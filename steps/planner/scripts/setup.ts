import { defaultReadPolicy, githubClient, isIssueNumber, repositoryParts } from '../../shared/github.ts';
import type { GitHubRequestPolicy } from '../../shared/github-client.ts';
import type { Wait } from '../../shared/github.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';
import { prepareWorkspace } from '../../shared/workspace.ts';

const GH_READ_RETRY_DELAYS_MS = [
  2_000,
  5_000,
  10_000,
] as const;
const BRANCH_REF_PREFIX_REGEX = /^refs\/heads\//;

// Planner reads use three retries, including a final wait of 10 seconds.
const readPolicy: GitHubRequestPolicy = {
  ...defaultReadPolicy,
  retryDelaysMs: GH_READ_RETRY_DELAYS_MS,
};

async function checkTaskBranches(
  github: ReturnType<typeof githubClient>, repo: ReturnType<typeof repositoryParts>, issue: string,
) {
  try {
    return await github.listMatchingRefs({
      ...repo,
      ref: taskBranchPrefix(issue),
    }, readPolicy);
  } catch (error) {
    if (error instanceof PhaseError && error.exitCode === 75) {
      throw new PhaseError('GitHub unavailable: task branch check failed', 75);
    }
    throw new PhaseError('Task branch check failed');
  }
}

// The ref prefix for every branch an agent creates for this issue.
function taskBranchPrefix(issue: string) {
  return 'heads/agent/' + issue + '-';
}

function isListOfRefs(refs: unknown): refs is { ref: string }[] {
  return Array.isArray(refs) && refs.every((entry) => typeof entry?.ref === 'string');
}

function toBranchNames(refs: { ref: string }[]) {
  return refs.map(({ ref }) => ref.replace(BRANCH_REF_PREFIX_REGEX, ''));
}

export async function plannerSetup(
  workspace: string,
  repository: string,
  issue: string,
  client?: ReturnType<typeof githubClient>,
  wait?: Wait,
) {
  const repo = repositoryParts(repository);
  const github = client ?? githubClient(
    undefined, undefined, wait,
  );
  if (!isIssueNumber(issue)) {
    throw new PhaseError('Invalid task issue number');
  }
  const { data: refs } = await checkTaskBranches(
    github, repo, issue,
  );
  if (!isListOfRefs(refs)) {
    throw new PhaseError('Task branch check failed: invalid GitHub response');
  }
  if (refs.length) {
    const branches = toBranchNames(refs).join(', ');
    throw new PhaseError('Precondition failed: task branch already exists: ' + branches, 78);
  }

  try {
    await prepareWorkspace({
      workspace,
      repository,
      issue,
      client: github,
      checkout: { branch: 'main' },
      readPolicy,
      wait,
    });
  } catch (error) {
    // Planner preparation reports 75 for transient GitHub failures and 1 for other failures.
    if (error instanceof PhaseError && error.exitCode !== 75) {
      throw new PhaseError(error.message);
    }
    throw error;
  }
}

if (import.meta.main) {
  await runPhase(() => plannerSetup(
    '/workspace',
    process.env.TASK_REPOSITORY ?? '',
    process.env.TASK_ISSUE ?? '',
  ), 'Planner setup failed');
}
