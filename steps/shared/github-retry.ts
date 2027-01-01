import { setTimeout as sleep } from 'node:timers/promises';
import { PhaseError } from './run-phase.ts';

export type Wait = (milliseconds: number) => Promise<void>;

export function isTransientGitHubError(error: unknown) {
  return error instanceof PhaseError && error.exitCode === 75;
}

export async function githubRetry<T>(
  operation: (attempt: number) => Promise<T> | T,
  wait: Wait = sleep,
  delays: readonly number[] = [2_000, 5_000],
  shouldRetry: (error: unknown) => boolean = isTransientGitHubError,
) {
  for (const [index, delay] of delays.entries()) {
    try {
      return await operation(index + 1);
    } catch (error) {
      if (!shouldRetry(error)) {
        throw error;
      }
      console.error('GitHub request failed, retrying in ' + delay / 1000 + ' s');
      await wait(delay);
    }
  }
  return await operation(delays.length + 1);
}
