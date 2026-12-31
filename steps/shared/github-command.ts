import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PhaseError } from './run-phase.ts';

const retryScript = fileURLToPath(new URL('./github-retry.sh', import.meta.url));

export function githubCommand(
  mode: 'github_attempt' | 'github_retry',
  command: 'git' | 'gh',
  args: string[],
  cwd?: string,
) {
  const result = spawnSync('sh', [
    '-c',
    '. "$1"; shift; "$@"',
    'github-command',
    retryScript,
    mode,
    command,
    ...args,
  ], {
    cwd,
    encoding: 'utf8',
  });
  if (mode === 'github_retry' && result.stderr) {
    // The CLI prints the terminal error. Forward progress from the shell helper.
    for (const line of result.stderr.match(/^GitHub request failed, retrying in [25] s$/gm) ?? []) {
      console.error(line);
    }
  }
  if (result.status === 0) {
    return result.stdout;
  }
  const statusLine = result.stderr?.match(/^GitHub request returned HTTP 4\d{2}$/m)?.[0];
  throw new PhaseError(
    result.status === 75 ? 'GitHub temporarily unavailable' : statusLine ?? 'GitHub request failed',
    result.status || 1,
  );
}
