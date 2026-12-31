// GitHub and platform-services responses shared by the phase tests.
import { createHash } from 'node:crypto';
import { platformUrl } from './support.mjs';

export const repository = {
  owner: 'example',
  repo: 'repo',
};
export const api = 'https://api.github.com/repos/example/repo';
export const planText = '# Plan\n';

const signedUrl = 'https://blob.example/plan?signature=private';

// Answers the three requests of a plan download. Returns undefined for any other request.
export function planReply({ url }) {
  if (url === platformUrl + '/artifacts') {
    return Response.json({
      artifacts: [{
        id: 'plan',
        name: 'plan',
        state: 'uploaded',
        sizeBytes: Buffer.byteLength(planText),
        sha256: createHash('sha256').update(planText).digest('hex'),
      }],
    });
  }
  if (url === platformUrl + '/artifacts/plan/sas') {
    return Response.json({ url: signedUrl });
  }
  if (url === signedUrl) {
    return new Response(planText);
  }
}

export const issue = {
  number: 7,
  title: 'Fix it',
  body: 'Details',
  html_url: 'https://github.com/example/repo/issues/7',
};

export function comment(id) {
  return {
    user: {
      login: 'someone',
      id: 1,
    },
    author_association: 'MEMBER',
    body: 'Comment ' + id,
    created_at: '2026-01-01T00:00:00Z',
    html_url: issue.html_url + '#issuecomment-' + id,
    reactions: {},
  };
}

export function issueReply({ url }) {
  if (url === api + '/issues/7') {
    return Response.json(issue);
  }
  if (url === api + '/issues/7/comments?per_page=100') {
    return Response.json([comment(1)]);
  }
}
