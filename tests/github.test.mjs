import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGitHub, readWithRetry, requestOnce } from '../steps/shared/github.ts';
import { writeIssue } from '../steps/shared/issue.ts';
import { runPhase } from '../steps/shared/phase.ts';
import { api, comment, issue, repository } from './github-fixtures.mjs';
import { captureLog, mockFetch, mockSleep, workspace } from './support.mjs';

const github = () => createGitHub({
  auth: 'step-token',
  timeout: 50,
});
const getIssue = (client) => () => client.rest.issues.get({
  ...repository,
  issue_number: 7,
});

function setUp(t, reply) {
  return {
    log: captureLog(t),
    pauses: mockSleep(t),
    requests: mockFetch(t, reply),
  };
}

const failures = {
  'HTTP 408': () => new Response('private', { status: 408 }),
  'HTTP 503': () => new Response('private', { status: 503 }),
  'a refused connection': () => {
    throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED private') });
  },
  'a DNS failure': () => {
    throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND private') });
  },
  'a body that fails halfway': () => new Response(new ReadableStream({
    start(controller) {
      controller.error(new TypeError('terminated'));
    },
  }), { headers: { 'content-type': 'application/json; charset=utf-8' } }),
};

for (const [name, fail] of Object.entries(failures)) {
  test('a read retries ' + name + ' and then exits 75', async (t) => {
    const { log, pauses, requests } = setUp(t, fail);

    assert.equal(await runPhase(() => readWithRetry(getIssue(github()))), 75);
    assert.equal(requests.length, 3);
    assert.deepEqual(pauses, [2, 5]);
    assert.deepEqual(log, [
      'GitHub request failed, retrying in 2 s',
      'GitHub request failed, retrying in 5 s',
      'GitHub temporarily unavailable',
    ]);
  });

  test('a write sends one request on ' + name, async (t) => {
    const { log, pauses, requests } = setUp(t, fail);

    assert.equal(await runPhase(() => requestOnce(getIssue(github()))), 75);
    assert.equal(requests.length, 1);
    assert.deepEqual(pauses, []);
    assert.deepEqual(log, ['GitHub temporarily unavailable']);
  });
}

test('a request that hangs is cut off and treated as transient', async (t) => {
  const { requests } = setUp(t, () => undefined);
  globalThis.fetch.mock.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
    requests.push(url);
    // Keeps the process alive: AbortSignal.timeout alone does not.
    const alive = setInterval(() => {}, 1000);
    signal.addEventListener('abort', () => {
      clearInterval(alive);
      reject(signal.reason);
    });
  }));

  assert.equal(await runPhase(() => requestOnce(getIssue(github()))), 75);
  assert.equal(requests.length, 1);
});

for (const status of [401, 404, 422, 429]) {
  test(`HTTP ${status} fails at once and logs only the status`, async (t) => {
    const { log, requests } = setUp(t, () => Response.json({ message: 'timeout private' }, { status }));

    assert.equal(await runPhase(() => readWithRetry(getIssue(github()))), 1);
    assert.equal(requests.length, 1);
    assert.deepEqual(log, ['GitHub request returned HTTP ' + status]);
  });
}

test('issue.json holds the issue and every page of comments, with the step token', async (t) => {
  const nextPage = 'https://api.github.com/repositories/1/issues/7/comments?per_page=100&page=2';
  const { requests } = setUp(t, ({ url }) => {
    if (url === api + '/issues/7') {
      return Response.json({
        ...issue,
        body: null,
        user: { login: 'author' },
      });
    }
    if (url === nextPage) {
      return Response.json([comment(2)]);
    }
    return Response.json([comment(1)], { headers: { link: `<${nextPage}>; rel="next"` } });
  });
  const work = workspace(t);

  await writeIssue({
    workspace: work.directory,
    repository,
    issue: 7,
    github: github(),
  });

  assert.deepEqual(requests.map(({ url }) => url).sort(), [
    api + '/issues/7',
    api + '/issues/7/comments?per_page=100',
    nextPage,
  ].sort());
  assert.ok(requests.every(({ headers }) => headers.authorization === 'token step-token'));
  const expected = (id) => ({
    author: { login: 'someone' },
    authorAssociation: 'MEMBER',
    body: 'Comment ' + id,
    createdAt: '2026-01-01T00:00:00Z',
    url: issue.html_url + '#issuecomment-' + id,
  });
  assert.deepEqual(JSON.parse(work.read('issue.json')), {
    number: 7,
    title: 'Fix it',
    body: '',
    url: issue.html_url,
    comments: [expected(1), expected(2)],
  });
});
