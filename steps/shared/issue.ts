import { writeFile } from 'node:fs/promises';
import { githubClient, isIssueNumber, repositoryParts } from './github.ts';
import type { GitHubRequestPolicy } from './github-client.ts';
import { PhaseError } from './run-phase.ts';

type IssueResult = {
  repository: {
    issue: {
      number: number;
      title: string;
      body: string;
      url: string;
      comments: {
        nodes: {
          author: { login: string } | null;
          minimizedReason: string | null;
          reactionGroups: { users: { totalCount: number } }[];
        }[];
      };
    } | null;
  } | null;
};

// Keep the issue document in the shape used by gh issue view and the recipes.
const issueQuery = `
  query TaskIssue($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      issue(number: $number) {
        number
        title
        body
        url
        comments(first: 100) {
          nodes {
            id
            author {
              login
              ... on User { id name }
            }
            body
            createdAt
            authorAssociation
            includesCreatedEdit
            isMinimized
            minimizedReason
            reactionGroups { content users { totalCount } }
            url
            viewerDidAuthor
          }
        }
      }
    }
  }
`;

export async function writeIssue(
  client: ReturnType<typeof githubClient>,
  repository: string,
  issue: string,
  path: string,
  policy: GitHubRequestPolicy,
) {
  const repo = repositoryParts(repository);
  const number = Number(issue);
  if (!isIssueNumber(issue) || number > 2_147_483_647) {
    throw new PhaseError('Invalid task issue number');
  }
  const variables = {
    ...repo,
    number,
  };
  const result = await client.query<IssueResult>(
    issueQuery, variables, policy,
  );
  const task = result.repository?.issue;
  if (task?.number !== number || !Array.isArray(task.comments?.nodes)) {
    throw new PhaseError('GitHub returned incomplete issue metadata');
  }
  const comments = task.comments.nodes.map((comment) => ({
    ...comment,
    author: { login: comment.author?.login ?? '' },
    minimizedReason: comment.minimizedReason ?? '',
    reactionGroups: comment.reactionGroups.filter(({ users }) => users.totalCount > 0),
  }));
  await writeFile(path, JSON.stringify({
    number: task.number,
    title: task.title,
    body: task.body,
    comments,
    url: task.url,
  }) + '\n');
}
