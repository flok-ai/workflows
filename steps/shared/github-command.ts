import { spawnSync } from 'node:child_process';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { constants } from 'node:os';
import { join } from 'node:path';
import type { GitHubRequestPolicy } from './github-client.ts';
import { githubRetry, type Wait } from './github.ts';
import { PhaseError } from './run-phase.ts';

// GNU timeout prints this when it signals the command, so it separates a real expiry from the command's own exit 124.
const TIMEOUT_SENT_TERM_REGEX = /^timeout: sending signal TERM to command /m;
// Git and gh print the HTTP status of a rejected request. Capture 4xx codes.
const HTTP_CLIENT_ERROR_REGEX = /(?:HTTP (?:error: )?|requested URL returned error: )(4\d{2})\b/i;

export function githubCommand(
  command: 'git' | 'gh',
  args: string[],
  cwd?: string,
  timeoutMs?: number,
) {
  const clone = command === 'gh' && args[0] === 'repo' && args[1] === 'clone';
  const override = clone ? process.env.GITHUB_CLONE_TIMEOUT : process.env.GITHUB_GIT_TIMEOUT;
  const defaultTimeoutMs = timeoutMs ?? (clone ? 180_000 : 60_000);
  const timeout = override || String(defaultTimeoutMs / 1_000) + 's';
  const result = spawnSync(
    'timeout', [
      '--verbose',
      '--kill-after=1s',
      timeout,
      // Keep timeout's diagnostics and the command's stderr on separate pipes.
      'sh',
      '-c',
      'exec "$@" 2>&3 3>&-',
      'github-command',
      command,
      ...args,
    ], {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        LC_ALL: 'C',
        GH_PROMPT_DISABLED: '1',
        GIT_TERMINAL_PROMPT: '0',
      },
      stdio: [
        'ignore',
        'pipe',
        'pipe',
        'pipe',
      ],
    },
  );
  if (result.status === 0) {
    return result.stdout;
  }

  const signalCode = result.signal ? constants.signals[result.signal] : 0;
  const status = result.status ?? (signalCode ? 128 + signalCode : 1);
  if (status === 124 || status === 137) {
    const expired = TIMEOUT_SENT_TERM_REGEX.test(result.stderr ?? '');
    throw expired ? new PhaseError('GitHub temporarily unavailable', 75) : new PhaseError('GitHub request failed', status);
  }

  // Git and gh may include private URLs and response data in their stderr.
  const stderr = result.output?.[3] ?? '';
  const clientStatus = stderr.match(HTTP_CLIENT_ERROR_REGEX)?.[1];
  if (clientStatus === '408') {
    throw new PhaseError('GitHub temporarily unavailable', 75);
  }
  if (clientStatus) {
    throw new PhaseError('GitHub request returned HTTP ' + clientStatus, status);
  }
  const serverError = /(?:HTTP (?:error: )?|requested URL returned error: )5\d{2}\b/i;
  const transportError = /timed out|(?:^|[\s:])timeout(?:[\s:)]|$)|context deadline exceeded|connection (?:refused|reset)|could not resolve host|no such host|temporary failure in name resolution|couldn.t connect to server/i;
  if (serverError.test(stderr) || transportError.test(stderr)) {
    throw new PhaseError('GitHub temporarily unavailable', 75);
  }
  throw new PhaseError('GitHub request failed', status);
}

export async function cloneRepository(
  repository: string,
  destination: string,
  args: string[] = [],
  wait?: Wait,
  policy?: GitHubRequestPolicy,
) {
  await mkdir(destination, { recursive: true });
  if ((await readdir(destination)).length) {
    throw new PhaseError('GitHub clone destination is not empty');
  }
  await githubRetry(
    async (attempt) => {
      if (attempt > 1) {
        // A failed clone may leave files that would block the next attempt.
        for (const entry of await readdir(destination)) {
          await rm(join(destination, entry), {
            recursive: true,
            force: true,
          });
        }
      }
      githubCommand(
        'gh', [
          'repo',
          'clone',
          repository,
          destination,
          ...args,
        ], undefined, policy?.timeoutMs,
      );
    }, wait, policy?.retryDelaysMs ?? [2_000], policy?.shouldRetry,
  );
}

export function localGit(cwd: string, args: string[]) {
  const result = spawnSync(
    'git', args, {
      cwd,
      encoding: 'utf8',
    },
  );
  if (result.status !== 0) {
    throw new PhaseError('Could not read the task checkout', result.status || 1);
  }
  return result.stdout.trimEnd();
}
