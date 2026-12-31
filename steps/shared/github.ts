import { Octokit } from '@octokit/rest';
import { setTimeout as sleep } from 'node:timers/promises';
import { PhaseError } from './run-phase.ts';

const transportCodes = new Set([
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

type RequestFailure = {
  status?: number;
  code?: string;
  cause?: RequestFailure;
};

export function githubClient(token = process.env.GH_TOKEN, requestFetch = fetch) {
  if (!token) {
    throw new PhaseError('GitHub token unavailable');
  }
  return new Octokit({
    auth: token,
    log: { error: () => {} },
    request: { fetch: requestFetch },
  });
}

export function repositoryParts(repository: string) {
  const [owner, repo] = repository.split('/');
  if (!/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(repository)) {
    throw new PhaseError('Invalid task repository');
  }
  return {
    owner,
    repo,
  };
}

export function pullNumber(repository: string, value: string) {
  const url = URL.parse(value);
  const match = url?.pathname.match(/^\/([^/]+\/[^/]+)\/pull\/([1-9]\d*)\/?$/);
  const number = Number(match?.[2]);
  if (url?.origin !== 'https://github.com' || match?.[1].toLowerCase() !== repository.toLowerCase() ||
      !Number.isSafeInteger(number)) {
    throw new PhaseError('Expected a pull request URL for the task repository');
  }
  return number;
}

function requestSignal() {
  const duration = process.env.GITHUB_ATTEMPT_TIMEOUT ?? '15s';
  const match = duration.match(/^(\d+(?:\.\d*)?|\.\d+)([smhd]?)$/);
  const multipliers = {
    '': 1000,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  if (!match) {
    throw new PhaseError('Invalid GitHub attempt timeout');
  }
  const milliseconds = Math.ceil(Number(match[1]) * multipliers[match[2] as keyof typeof multipliers]);
  if (milliseconds > 2_147_483_647) {
    throw new PhaseError('Invalid GitHub attempt timeout');
  }
  return milliseconds === 0 ? new AbortController().signal : AbortSignal.timeout(milliseconds);
}

export async function githubAttempt<T>(operation: (signal: AbortSignal) => Promise<T>) {
  const signal = requestSignal();
  try {
    return await operation(signal);
  } catch (error) {
    if (error instanceof PhaseError) {
      throw error;
    }
    const failure = error as RequestFailure | null;
    const status = failure?.status;
    if (signal.aborted || status === 408 || (status !== undefined && status >= 500 && status <= 599)) {
      throw new PhaseError('GitHub temporarily unavailable', 75);
    }
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 499) {
      throw new PhaseError('GitHub request returned HTTP ' + status);
    }
    // Node fetch puts DNS and socket codes in cause. SDK wrappers may add a layer.
    const causes = [
      failure?.code,
      failure?.cause?.code,
      failure?.cause?.cause?.code,
    ];
    if (causes.some((code) => code !== undefined && transportCodes.has(code))) {
      throw new PhaseError('GitHub temporarily unavailable', 75);
    }
    throw new PhaseError('GitHub request failed');
  }
}

export async function githubRetry<T>(
  operation: (attempt: number) => Promise<T> | T,
  wait: (milliseconds: number) => Promise<void> = sleep,
  maxAttempts = 3,
) {
  const delays = [2000, 5000].slice(0, maxAttempts - 1);
  for (const [index, delay] of delays.entries()) {
    try {
      return await operation(index + 1);
    } catch (error) {
      if (!(error instanceof PhaseError) || error.exitCode !== 75) {
        throw error;
      }
      console.error('GitHub request failed, retrying in ' + delay / 1000 + ' s');
      await wait(delay);
    }
  }
  return await operation(delays.length + 1);
}
