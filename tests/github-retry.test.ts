import assert from 'node:assert/strict';
import { test } from 'node:test';
import { githubRetry } from '../steps/shared/github-retry.ts';

test('githubRetry uses the supplied schedule and checks the supplied predicate', async () => {
  const retryable = new Error('retryable');
  const stop = new Error('stop');
  const attempts: number[] = [];
  const delays: number[] = [];

  await assert.rejects(githubRetry(
    (attempt) => {
      attempts.push(attempt);
      throw attempt === 1 ? retryable : stop;
    }, async (delay) => {
      delays.push(delay);
    }, [30_000, 60_000], (error) => error === retryable,
  ), stop);
  assert.deepEqual(attempts, [1, 2]);
  assert.deepEqual(delays, [30_000]);
});
