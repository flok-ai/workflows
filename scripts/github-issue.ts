import { readFile } from 'node:fs/promises';

// The caller can log these messages without exposing upstream error details.
export class GitHubIssueError extends Error {}

async function fetchJson(url: string, init: RequestInit, operation: string) {
  try {
    const response = await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new GitHubIssueError(operation + ' (HTTP ' + response.status + ') failed');
    }
    return await response.json();
  } catch (error) {
    if (error instanceof GitHubIssueError) {
      throw error;
    }
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    throw new GitHubIssueError(operation + (timeout ? ' timed out' : ' failed'));
  }
}

async function exchangeBrokerToken(brokerUrl: string) {
  const token = (await readFile('/var/run/secrets/broker/token', 'utf8').catch(() => '')).trim();
  if (!token) {
    throw new GitHubIssueError('broker token mount failed');
  }

  const credentials = await fetchJson(brokerUrl, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token },
  }, 'broker exchange');
  if (typeof credentials?.token !== 'string' || !credentials.token) {
    throw new GitHubIssueError('invalid broker exchange response');
  }
  return credentials.token;
}

export async function fetchGitHubIssue(repository: string, issueNumber: number, brokerUrl: string | undefined) {
  if (!brokerUrl || !/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new GitHubIssueError('broker configuration failed');
  }

  const token = await exchangeBrokerToken(brokerUrl);
  const issue = await fetchJson(`https://api.github.com/repos/${repository}/issues/${issueNumber}`, {
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
    },
  }, 'GitHub issue lookup');
  if (
    issue?.number !== issueNumber || issue.pull_request ||
    typeof issue.title !== 'string' || !issue.title.trim() ||
    (issue.body !== null && typeof issue.body !== 'string')
  ) {
    throw new GitHubIssueError('invalid GitHub issue response');
  }

  return {
    title: issue.title as string,
    body: (issue.body ?? '') as string,
  };
}
