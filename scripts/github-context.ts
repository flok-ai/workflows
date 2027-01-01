import { readFile } from 'node:fs/promises';

// The caller can log these messages without exposing upstream error details.
export class GitHubLookupError extends Error {}

async function fetchJson(
  url: string,
  init: RequestInit,
  operation: string,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(10_000);
  try {
    const response = await fetch(url, {
      ...init,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      throw new GitHubLookupError(operation + ' (HTTP ' + response.status + ') failed');
    }
    return await response.json();
  } catch (error) {
    if (error instanceof GitHubLookupError) {
      throw error;
    }
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    throw new GitHubLookupError(operation + (timeout ? ' timed out' : ' failed'));
  }
}

async function exchangeBrokerToken(brokerUrl: string, signal?: AbortSignal) {
  const token = (await readFile('/var/run/secrets/broker/token', 'utf8').catch(() => '')).trim();
  if (!token) {
    throw new GitHubLookupError('broker token mount failed');
  }

  const credentials = await fetchJson(
    brokerUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
    }, 'broker exchange', signal,
  );
  if (typeof credentials?.token !== 'string' || !credentials.token) {
    throw new GitHubLookupError('invalid broker exchange response');
  }
  return credentials.token;
}

export async function fetchGitHubContext(
  path: string,
  brokerUrl: string | undefined,
  operation: string,
  signal?: AbortSignal,
) {
  if (!brokerUrl) {
    throw new GitHubLookupError('broker configuration failed');
  }

  const token = await exchangeBrokerToken(brokerUrl, signal);
  return await fetchJson(
    'https://api.github.com/repos/' + path, {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/vnd.github+json',
      },
    }, operation, signal,
  );
}

export async function fetchGitHubIssue(
  repository: string,
  issueNumber: number,
  brokerUrl: string | undefined,
) {
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new GitHubLookupError('broker configuration failed');
  }

  const issue = await fetchGitHubContext(
    repository + '/issues/' + issueNumber, brokerUrl, 'GitHub issue lookup',
  );
  if (issue?.number !== issueNumber || issue.pull_request) {
    throw new GitHubLookupError('GitHub response did not contain the requested issue');
  }
  const { title, body } = issue;
  const hasTitle = typeof title === 'string' && title.trim().length > 0;
  const hasValidBody = body === null || typeof body === 'string';
  if (!hasTitle || !hasValidBody) {
    throw new GitHubLookupError('invalid GitHub issue response');
  }

  return {
    title: title as string,
    body: (body ?? '') as string,
  };
}
