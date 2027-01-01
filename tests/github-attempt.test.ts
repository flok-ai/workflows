import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  githubAttempt,
  GitHubConnectionError,
} from '../steps/shared/github-attempt.ts';
import { PhaseError } from '../steps/shared/run-phase.ts';

test('githubAttempt classifies a wrapped connection refusal as a pre-send failure', async () => {
  const failure = Object.assign(new Error('SDK request failed', {
    cause: new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }),
  }), { status: 500 });

  await assert.rejects(() => githubAttempt(async () => {
    throw failure;
  }), GitHubConnectionError);
});

test('githubAttempt treats a dropped socket as transient with uncertain delivery', async () => {
  await assert.rejects(() => githubAttempt(async () => {
    throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
  }), (error) => error instanceof PhaseError &&
    error.exitCode === 75 && !(error instanceof GitHubConnectionError));
});
