import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GitHubConnectionError } from '../steps/shared/github-attempt.ts';
import { githubClient } from '../steps/shared/github-client.ts';

test('githubClient waits for the configured delay and uses a fresh signal for the retry', async () => {
  const signals: Array<AbortSignal | undefined | null> = [];
  const delays: number[] = [];
  const github = githubClient(
    'ghs_fixture', async (_url, init) => {
      signals.push(init?.signal);
      if (signals.length === 1) {
        throw new TypeError('fetch failed', { cause: { code: 'EAI_AGAIN' } });
      }
      return Response.json({ id: 1 }, { status: 201 });
    }, async (delay) => {
      delays.push(delay);
    },
  );

  const result = await github.createReview({
    owner: 'example',
    repo: 'repo',
    pull_number: 1,
    event: 'COMMENT',
    body: 'Review text',
  }, {
    timeoutMs: 15_000,
    retryDelaysMs: [30_000],
    shouldRetry: (error) => error instanceof GitHubConnectionError,
  });

  assert.equal(result.data.id, 1);
  assert.deepEqual(delays, [30_000]);
  assert.equal(signals.length, 2);
  assert.ok(signals[0] instanceof AbortSignal);
  assert.ok(signals[1] instanceof AbortSignal);
  assert.notEqual(signals[0], signals[1]);
});

test('githubClient lists every page of pull requests under one policy', async () => {
  const pages: string[] = [];
  const github = githubClient('ghs_fixture', async (url) => {
    const page = new URL(String(url)).searchParams.get('page') ?? '1';
    pages.push(page);
    return Response.json([{ number: Number(page) }],
      page === '1' ? { headers: { link: '<https://api.github.com/repositories/1/pulls?page=2>; rel="next"' } } : {});
  });

  const pulls = await github.listPullRequests({
    owner: 'example',
    repo: 'repo',
    state: 'open',
  }, {
    timeoutMs: 15_000,
    retryDelaysMs: [],
    shouldRetry: () => false,
  });

  assert.deepEqual(pulls.map((pull) => pull.number), [1, 2]);
  assert.deepEqual(pages, ['1', '2']);
});
