import { PhaseError } from './run-phase.ts';

export { githubAttempt } from './github-attempt.ts';
export { githubClient } from './github-client.ts';
export {
  githubRetry,
  isTransientGitHubError,
} from './github-retry.ts';
export type { Wait } from './github-retry.ts';
export { defaultReadPolicy } from './github-client.ts';

const GIT_COMMIT_SHA_REGEX = /^[a-f\d]{40}$/i;
const ISSUE_NUMBER_REGEX   = /^[1-9]\d*$/;
const REPOSITORY_REGEX     = /^[a-z\d-]+\/[a-z\d_.-]+$/i;

export function isGitCommitSha(value: unknown): value is string {
  return typeof value === 'string' && GIT_COMMIT_SHA_REGEX.test(value);
}

export function isIssueNumber(value: string) {
  return ISSUE_NUMBER_REGEX.test(value);
}

export function repositoryParts(repository: string) {
  const [owner, repo] = repository.split('/');
  if (!REPOSITORY_REGEX.test(repository)) {
    throw new PhaseError('Invalid task repository');
  }
  return {
    owner,
    repo,
  };
}

export function pullNumber(repository: string, value: string) {
  const url = URL.parse(value);
  const match = url?.pathname.match(/^\/([^/]+\/[^/]+)\/pull\/([1-9]\d*)\/?$/);
  const number = Number(match?.[2]);
  if (url?.origin !== 'https://github.com' || match?.[1].toLowerCase() !== repository.toLowerCase() ||
      !Number.isSafeInteger(number)) {
    throw new PhaseError('Expected a pull request URL for the task repository');
  }
  return number;
}
