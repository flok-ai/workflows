// The GitHub API client for setup and handoff, with the step's own broker token.
// Reads are retried; a review or comment is posted once, since a lost response can hide a success.
import { Octokit } from '@octokit/rest';
import { GitHubUnavailableError, PhaseError, withRetry } from './phase.ts';

function ignore() {}

export type GitHub = Octokit;
export type Repository = {
  owner: string;
  repo: string;
};

// Every request, each page included, gets its own timeout. The body is read here because
// Octokit turns a failed body read into an empty result.
function boundedFetch(timeout: number) {
  return async (url: string, options: RequestInit) => {
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(timeout),
    });
    const body = await response.arrayBuffer();
    return new Response([
      204,
      205,
      304,
    ].includes(response.status) ? null : body, {
      status: response.status,
      headers: response.headers,
    });
  };
}

// agent-entrypoint exports GH_TOKEN, the same token gh and Git use.
export function createGitHub({ auth = process.env.GH_TOKEN, timeout = 15_000 } = {}): GitHub {
  return new Octokit({
    auth,
    userAgent: 'flok-workflows',
    // Octokit's own log lines can contain request URLs and response text.
    log: {
      debug: ignore,
      info: ignore,
      warn: ignore,
      error: ignore,
    },
    request: { fetch: boundedFetch(timeout) },
  });
}

// One request. HTTP 408, 5xx and failures without a response are transient.
export async function requestOnce<T>(request: () => Promise<T>) {
  try {
    return await request();
  } catch (error) {
    if ((error as Error).name !== 'HttpError') {
      throw error;
    }
    const status = (error as { response?: { status: number } }).response?.status;
    if (status === undefined || status === 408 || status >= 500) {
      throw new GitHubUnavailableError('GitHub temporarily unavailable');
    }
    // HTTP 429 fails at once: a short backoff does not honor GitHub's rate-limit reset.
    throw new PhaseError('GitHub request returned HTTP ' + status);
  }
}

export function readWithRetry<T>(request: () => Promise<T>) {
  return withRetry(3, () => requestOnce(request));
}
