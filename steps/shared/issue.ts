// Writes issue.json, the issue input of every step's work phase.
import { readWithRetry, type GitHub, type Repository } from './github.ts';
import { writeWorkspaceFile } from './phase.ts';

export async function writeIssue({
  workspace, repository, issue, github,
}: {
  workspace: string;
  repository: Repository;
  issue: number;
  github: GitHub;
}) {
  const request = {
    ...repository,
    issue_number: issue,
  };
  // Wait for both, so no request is left retrying after the phase has failed.
  const [details, comments] = await Promise.allSettled([
    readWithRetry(() => github.rest.issues.get(request)),
    readWithRetry(() => github.paginate(github.rest.issues.listComments, {
      ...request,
      per_page: 100,
    })),
  ]);
  if (details.status === 'rejected') {
    throw details.reason;
  }
  if (comments.status === 'rejected') {
    throw comments.reason;
  }

  const { data } = details.value;
  await writeWorkspaceFile(workspace, 'issue.json', JSON.stringify({
    number: data.number,
    title: data.title,
    body: data.body ?? '',
    url: data.html_url,
    comments: comments.value.map((comment) => ({
      author: { login: comment.user?.login ?? '' },
      authorAssociation: comment.author_association,
      body: comment.body ?? '',
      createdAt: comment.created_at,
      url: comment.html_url,
    })),
  }) + '\n');
}
