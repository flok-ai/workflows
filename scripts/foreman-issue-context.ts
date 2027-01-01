import { fetchGitHubIssue, GitHubLookupError } from './github-context.ts';
import { summarizeContext } from './tldr.ts';

export async function readIssueContext(repository: string, issueNumber: number) {
  try {
    const issue = await fetchGitHubIssue(
      repository, issueNumber, process.env.GH_TOKEN_BROKER_URL,
    );
    return {
      title: issue.title.slice(0, 256).toWellFormed(),
      ...await summarizeContext(
        issue.title, issue.body, 'Issue',
      ),
    };
  } catch (error) {
    const reason = error instanceof GitHubLookupError ? error.message : 'GitHub issue lookup failed';
    console.warn('Issue context unavailable: ' + reason);
    return undefined;
  }
}
