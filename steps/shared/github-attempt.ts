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
  response?: unknown;
};

export class GitHubConnectionError extends PhaseError {
  constructor() {
    super('GitHub temporarily unavailable', 75);
  }
}

function requestSignal(timeoutMs: number) {
  const duration = process.env.GITHUB_ATTEMPT_TIMEOUT ?? String(timeoutMs);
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

export async function githubAttempt<T>(operation: (signal: AbortSignal) => Promise<T>, timeoutMs = 15_000) {
  const signal = requestSignal(timeoutMs);
  try {
    return await operation(signal);
  } catch (error) {
    if (error instanceof PhaseError) {
      throw error;
    }
    const failure = error as RequestFailure | null;
    const status = failure?.status;
    // Node fetch puts DNS and socket codes in cause. SDK wrappers may add a layer.
    const causes = [
      failure?.code,
      failure?.cause?.code,
      failure?.cause?.cause?.code,
    ];
    if (!signal.aborted && failure?.response === undefined &&
        (status === undefined || status === 500) &&
        causes.some((code) => code === 'EAI_AGAIN' || code === 'ENOTFOUND' || code === 'ECONNREFUSED' ||
          code === 'UND_ERR_CONNECT_TIMEOUT')) {
      throw new GitHubConnectionError();
    }
    if (signal.aborted || status === 408 || (status !== undefined && status >= 500 && status <= 599)) {
      throw new PhaseError('GitHub temporarily unavailable', 75);
    }
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 499) {
      throw new PhaseError('GitHub request returned HTTP ' + status);
    }
    if (causes.some((code) => code !== undefined && transportCodes.has(code))) {
      throw new PhaseError('GitHub temporarily unavailable', 75);
    }
    throw new PhaseError('GitHub request failed');
  }
}
