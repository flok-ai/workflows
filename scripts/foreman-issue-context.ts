import { readFile } from 'node:fs/promises';
import { fetchGitHubIssue, GitHubIssueError } from './github-issue.ts';
import { generateTldr, TldrError } from './tldr.ts';

async function summarizeIssue(issue: Awaited<ReturnType<typeof fetchGitHubIssue>>) {
  try {
    const key = await readFile('/mnt/agent-secrets/vercel-ai-gateway-api-key', 'utf8')
      .catch(() => {
        throw new TldrError('gateway key mount failed');
      });
    return await generateTldr(issue.title, issue.body, key.trim());
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    const reason = error instanceof TldrError ? error.message : 'gateway request or response' + (timeout ? ' timed out' : ' failed');
    console.warn('Issue TL;DR unavailable: ' + reason);
    return {
      tldr: null,
      tldrModel: null,
      tldrSourceHash: null,
    };
  }
}

export async function readIssueContext(repository: string, issueNumber: number) {
  try {
    const issue = await fetchGitHubIssue(repository, issueNumber, process.env.GH_TOKEN_BROKER_URL);
    return {
      title: issue.title.slice(0, 256).toWellFormed(),
      ...await summarizeIssue(issue),
    };
  } catch (error) {
    const reason = error instanceof GitHubIssueError ? error.message : 'GitHub issue lookup failed';
    console.warn('Issue context unavailable: ' + reason);
    return undefined;
  }
}
