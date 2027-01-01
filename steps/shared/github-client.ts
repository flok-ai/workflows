import { Octokit, type RestEndpointMethodTypes } from '@octokit/rest';
import { githubAttempt } from './github-attempt.ts';
import { githubRetry } from './github-retry.ts';
import { PhaseError } from './run-phase.ts';

// Require explicit policies during the refactor so recurring defaults can emerge at the call sites.
export type GitHubRequestPolicy = {
  timeoutMs: number;
  retryDelaysMs: readonly number[];
  shouldRetry: (error: unknown) => boolean;
};

export function githubClient(
  token = process.env.GH_TOKEN,
  requestFetch = fetch,
  wait?: Parameters<typeof githubRetry>[1],
) {
  if (!token) {
    throw new PhaseError('GitHub token unavailable');
  }
  const octokit = new Octokit({
    auth: token,
    log: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    },
    request: { fetch: requestFetch },
  });

  function run<T>(request: (signal: AbortSignal) => Promise<T>,
    policy: GitHubRequestPolicy) {
    return githubRetry(
      () => githubAttempt(request, policy.timeoutMs),
      wait,
      policy.retryDelaysMs,
      policy.shouldRetry,
    );
  }

  return Object.assign(octokit, {
    listMatchingRefs(params: RestEndpointMethodTypes['git']['listMatchingRefs']['parameters'], policy: GitHubRequestPolicy) {
      return run((signal) => octokit.rest.git.listMatchingRefs({
        ...params,
        request: { signal },
      }), policy);
    },
    getPullRequest(params: RestEndpointMethodTypes['pulls']['get']['parameters'], policy: GitHubRequestPolicy) {
      return run((signal) => octokit.rest.pulls.get({
        ...params,
        request: { signal },
      }), policy);
    },
    compareCommits({
      base, head, ...params
    }: RestEndpointMethodTypes['repos']['compareCommits']['parameters'], policy: GitHubRequestPolicy) {
      return run((signal) => octokit.request('GET /repos/{owner}/{repo}/compare/{basehead}', {
        ...params,
        basehead: base + '...' + head,
        headers: { accept: 'application/vnd.github.diff' },
        request: { signal },
      }), policy);
    },
    createReview(params: RestEndpointMethodTypes['pulls']['createReview']['parameters'], policy: GitHubRequestPolicy) {
      return run((signal) => octokit.rest.pulls.createReview({
        ...params,
        request: {
          signal,
          redirect: 'error',
        },
      }), policy);
    },
    listReviews(params: RestEndpointMethodTypes['pulls']['listReviews']['parameters'], policy: GitHubRequestPolicy) {
      return run((signal) => octokit.paginate(octokit.rest.pulls.listReviews, {
        ...params,
        per_page: 100,
        request: { signal },
      }), policy);
    },
    createIssueComment(params: RestEndpointMethodTypes['issues']['createComment']['parameters'], policy: GitHubRequestPolicy) {
      return run((signal) => octokit.rest.issues.createComment({
        ...params,
        request: {
          signal,
          redirect: 'error',
        },
      }), policy);
    },
    listPullRequests(params: RestEndpointMethodTypes['pulls']['list']['parameters'], policy: GitHubRequestPolicy) {
      return run((signal) => octokit.paginate(octokit.rest.pulls.list, {
        ...params,
        per_page: 100,
        request: { signal },
      }), policy);
    },
    createPullRequest(params: RestEndpointMethodTypes['pulls']['create']['parameters'], policy: GitHubRequestPolicy) {
      return run((signal) => octokit.rest.pulls.create({
        ...params,
        request: {
          signal,
          redirect: 'error',
        },
      }), policy);
    },
    query<T>(
      query: string,
      variables: Parameters<typeof octokit.graphql>[1],
      policy: GitHubRequestPolicy,
    ) {
      return run((signal) => octokit.graphql<T>(query, {
        ...variables,
        request: { signal },
      }), policy);
    },
  });
}
